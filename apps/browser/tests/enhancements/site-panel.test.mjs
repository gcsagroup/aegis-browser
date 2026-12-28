// Copyright 2026 GCSA
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {patchedResources} from './patch-resources.mjs';

const root = new URL('../../../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8').replaceAll('\r\n', '\n');
const toolbar = 'chrome/browser/ui/views/toolbar';
const desktop = read('apps/browser/overlay/' + toolbar + '/aegis_toolbar_button.cc');
const presets = read('apps/browser/overlay/chrome/browser/aegis/aegis_city_presets.h');
const cities = presets.match(/kPrivacyCities\[\] = \{([\s\S]*?)\};/)[1];
const ids = ['device', ...Array.from(cities.matchAll(/\{"([a-z_]+)",/g), m => m[1])];

function panelPatch(dir, name) {
  const base = 'apps/browser/' + dir + '/';
  const file = read(base + 'series').split('\n').find(line => line.includes(name) && line.endsWith('.patch'));
  assert.ok(file, base + 'series 缺少 ' + name);
  return read(base + file);
}

const android = panelPatch('patches-android', 'site-shield-panel');

test('14 个城市使用相同的地区语言，区分六个英语地区', () => {
  const locales = {
    shanghai: 'zh-CN', taipei: 'zh-TW', tokyo: 'ja-JP', seoul: 'ko-KR',
    singapore: 'en-SG', london: 'en-GB', paris: 'fr-FR', berlin: 'de-DE',
    cairo: 'en-EG', johannesburg: 'en-ZA', new_york: 'en-US', los_angeles: 'en-US',
    mexico_city: 'es-MX', sydney: 'en-AU',
  };
  const cpp = source => Object.fromEntries(Array.from(
    source.matchAll(/\{"([a-z_]+)",[^{}]+?"([a-z]{2}-[A-Z]{2})",/g), m => [m[1], m[2]]));
  assert.deepEqual(cpp(cities), locales);
  const languages = read('apps/browser/overlay/chrome/browser/aegis/aegis_service.h');
  for (const tag of new Set(Object.values(locales))) assert.ok(languages.includes('{"' + tag + '"'), tag);
  const ios = read('apps/ios/BrowserKit/BrowserPreferences.swift');
  assert.deepEqual(Object.fromEntries(Array.from(
    ios.matchAll(/\.init\(id: "([a-z_]+)", regionName: .*?language: "([^"]+)"/g),
    m => [m[1], m[2]])), locales);
  assert.deepEqual(cpp(read('apps/browser/overlay/chrome/browser/android/site_settings/chrome_site_settings_delegate.cc')), locales);
  // Android 安装包使用独立的补丁队列，城市语言数组和插画共用城市顺序。
  const patch = panelPatch('patches-android', 'regional-city-language-tags');
  const tags = Array.from(patch.matchAll(/^[+ ] +<item>([a-z]{2}-[A-Z]{2})<\/item>$/gm), m => m[1]);
  assert.deepEqual(tags, ids.slice(1).map(id => locales[id]));
});

function pngHashes(patch) {
  const entries = patch.matchAll(/^diff --git a\/(\S+\.png) b\/\1\nnew file mode \d+\nindex 0{40}\.\.([a-f0-9]{40})\nGIT binary patch$/gm);
  return new Map(Array.from(entries, ([, path, sha]) => [path, sha]));
}

test('桌面和 Android 补丁中的 30 张日夜插图与共享 PNG 的 Git 对象一致', () => {
  const folder = new URL('assets/site-panel/', root);
  const header = read('apps/browser/overlay/' + toolbar + '/aegis_city_art.h');
  const desktopPng = pngHashes(panelPatch('patches', 'site-panel-and-actions'));
  const androidPng = pngHashes(android);
  assert.equal(ids.length, 15);
  assert.deepEqual(Array.from(android.matchAll(/<item>@drawable\/aegis_panel_([a-z_]+)<\/item>/g), m => m[1]), ids);
  const files = ids.flatMap(id => [id + '-light.png', id + '-dark.png']);
  assert.deepEqual(readdirSync(folder).filter(f => f.endsWith('.png')).sort(), files.sort());
  for (const file of files) {
    const [id, theme] = file.split('-');
    const png = readFileSync(new URL(file, folder));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [728, 228], file);
    const sha = createHash('sha1').update('blob ' + png.length + '\0').update(png).digest('hex');
    const drawable = theme === 'dark.png' ? 'drawable-night-nodpi' : 'drawable-nodpi';
    const resource = 'java/res/' + drawable + '/aegis_panel_' + id + '.png';
    assert.ok(header.includes('#embed "site-panel/' + file + '"'), file);
    assert.equal(desktopPng.get(toolbar + '/site-panel/' + file), sha, file);
    assert.ok(android.includes('"' + resource + '"'), resource);
    assert.equal(androidPng.get('components/browser_ui/site_settings/android/' + resource), sha, resource);
  }
});

test('iOS 打包共享目录，按城市和外观读取对应的插图', () => {
  assert.match(read('apps/ios/project.yml'), /path: \.\.\/\.\.\/assets\/site-panel\s+type: folder\s+buildPhase: resources/);
  const project = read('apps/ios/Aegis.xcodeproj/project.pbxproj');
  assert.ok(project.includes('path = "../../assets/site-panel"'));
  assert.ok(project.includes('/* site-panel in Resources */,'));
  const preferences = read('apps/ios/BrowserKit/BrowserPreferences.swift');
  const iosIds = Array.from(preferences.matchAll(/\.init\(id: "([a-z_]+)", regionName:/g), m => m[1]);
  assert.deepEqual(iosIds.sort(), ids.slice(1).sort());
  const controls = read('apps/ios/AegisApp/SiteEnvironmentControls.swift');
  assert.ok(controls.includes('"site-panel/" + (city?.id ?? "device") + (colorScheme == .dark ? "-dark" : "-light")'));
  assert.ok(controls.includes('UIImage(named: scene)'));
});

// 将检查限定在入口回调内，助手页面本身仍允许用户主动提交。
function checkAssistant(callback, open) {
  assert.ok(callback, '未找到站点面板的助手回调');
  assert.match(callback, open);
  assert.doesNotMatch(callback, /\b\w*(?:send|submit|startTask|runAgent|summarize|capturePage)\w*\s*\(/i);
}

test('桌面面板直达 UserJS，AI 按钮仅打开助手侧栏', () => {
  assert.match(desktop, /auto scripts = base::BindRepeating\(&AegisPageBubble::OpenSettings,\s*weak_\.GetWeakPtr\(\), true, std::string\(\)\)/);
  assert.match(desktop, /scripts\s*\? "chrome:\/\/aegis\/enhancements\.html#tab="/);
  assert.ok(read('apps/browser/overlay/chrome/browser/resources/aegis/enhancements.js')
    .includes('location.replace("chrome://settings/aegisScripts" + location.hash)'));
  const shortcuts = desktop.slice(desktop.indexOf('  void AppendShortcuts('), desktop.indexOf('  static std::u16string LanguageLabel('));
  assert.match(shortcuts, /"AI 助手"\),\s*base::BindRepeating\(&AegisPageBubble::OpenAssistant,/);
  assert.match(shortcuts, /"UserJS", std::move\(scripts\)/);
  assert.match(shortcuts, /"本站设置"[^;]+&AegisPageBubble::OpenManager/);
  checkAssistant(desktop.match(/^([ \t]+)void OpenAssistant\(\) \{([\s\S]*?)^\1\}/m)?.[2],
    /chrome::ExecuteCommand\(browser, IDC_SHOW_AEGIS_AGENT\)/);
});

test('iOS 面板直达 UserJS，AI 按钮仅打开助手页面', () => {
  const panel = read('apps/ios/AegisApp/WebsiteEnhancementsView.swift');
  assert.match(panel, /Button\(action: openAssistant\) \{\s*Label\("AI 助手"/);
  assert.match(panel, /Button \{ open\(\.scripts\) \} label: \{\s*Label \{ Text\(verbatim: "UserJS"\)/);
  assert.match(panel, /case \.settings:\s*Group \{\s*if [^{]+\{\s*SitePreferenceEditor\(preferences: tab\.preferences, url: url\)/);
  const view = read('apps/ios/AegisApp/AegisRootView.swift');
  assert.match(view, /case \.website\(\.scripts\): WebsiteEnhancementsView\(\)/);
  checkAssistant(view.match(/open: \{ presentation\.request\(\.website\(\$0\)\) \}\) \{([\s\S]*?)\n\s*\}/)?.[1],
    /presentation\.request\(\.assistant\)/);
  assert.match(view, /case \.assistant: PageAssistantView\(\)/);
});

test('桌面三页签共用独立底栏，隐私项及增强动作全部可达', () => {
  const tabs = desktop.slice(desktop.indexOf('  void AppendSiteTabs('), desktop.indexOf('  void SiteRow('));
  assert.deepEqual(Array.from(tabs.matchAll(/\btab\("([^"]*)",/g), m => m[1]), ['', 'proxy', 'tools']);
  assert.ok(tabs.includes('ax::mojom::Role::kTabList'));
  const privacy = desktop.slice(desktop.indexOf('  void AppendSiteEnvironment('), desktop.indexOf('  void SaveSiteFingerprint('));
  for (const field of ['city', 'language', 'zone', 'location', 'ua']) {
    assert.ok(privacy.includes('lower_section_ == "' + field + '"'), field);
  }
  assert.ok(privacy.includes('AddSiteFingerprintControl(parent, true)'));
  assert.match(privacy, /AddSiteFingerprintControl\(parent, true\);[\s\S]*IsFingerprintGuardDisabledForHost\(address_\)[\s\S]*本站电池读取保护已关闭[\s\S]*跟随全局[\s\S]*网页电池信息跟随本站指纹防护/);
  for (const label of ['跟随全局', '本站固定', '每次启动随机', '本站关闭']) assert.ok(privacy.includes(label));
  for (const label of ['原文阅读', '新建脚本', 'AI 编写', '本页脚本']) assert.ok(desktop.includes(label));
  assert.ok(desktop.includes('new&writer=ai'));
  assert.ok(desktop.includes('适用于所有普通标签页'));
  assert.ok(desktop.includes('AppendShortcuts(footer_)'));
});

test('桌面盾牌语言卡片显示完整地区码，提示和读屏保留语言全名', () => {
  const card = desktop.slice(desktop.indexOf('auto* locale = CityRow('),
                             desktop.indexOf('field(kScheduleIcon'));
  // 卡片读取已解析的有效语言。用主机单独设置会丢掉从主域继承的地区码。
  assert.ok(card.includes('const auto tag = service->SiteContentLanguage(address_);'));
  assert.ok(card.includes('const auto language_code = LanguageLabel(tag);'));
  assert.match(card, /language = display \+ u" · " \+ language_code;[\s\S]*language, "language", language_code\);/);
  assert.ok(card.includes('PanelText(labels, compact.empty() ? value : compact, 14, true)'));
  assert.ok(card.includes('AddAction(locale, title + u" · " + value, Section(key))'));
  assert.ok(card.includes('button->SetTooltipText(title + u" · " + value)'));
  const label = desktop.slice(desktop.indexOf('static std::u16string LanguageLabel('),
                              desktop.indexOf('static std::u16string ZoneName('));
  assert.match(label, /tag\.empty\(\) \? Copy\(u"跟随浏览器", u"Browser default", u"跟隨瀏覽器"\)\s*: base::UTF8ToUTF16\(tag\)/);
});

test('桌面代理日志确认期间只预览即将导出的快照，区分清理与导出失败', () => {
  const view = desktop.slice(desktop.indexOf('  void AppendCoreLogs('),
      desktop.indexOf('  void ConfirmCoreLogShare('));
  const send = desktop.slice(desktop.indexOf('  void ConfirmCoreLogShare('),
      desktop.indexOf('  void AppendSiteProxySection('));
  const proxy = desktop.slice(desktop.indexOf('AppendProxyRoute(panel_);'));
  const win64 = proxy.slice(0, proxy.indexOf('#else'));
  assert.match(win64, /#if BUILDFLAG\(IS_WIN\) && defined\(ARCH_CPU_X86_64\)/);
  assert.match(win64, /if \(auto\* controller = AccessBubble\(\)\)\s*AppendCoreLogs\(panel_, controller\)/);
  assert.ok(view.indexOf('if (!controller->CanViewCoreLogs()) return;') >= 0);
  assert.ok(view.indexOf('if (!controller->CanViewCoreLogs()) return;') < view.indexOf('Button(parent'));
  assert.match(desktop, /PaintQuota\(\);\s*#endif\s*#if BUILDFLAG\(IS_MAC\) \|\| BUILDFLAG\(IS_WIN\)[^#]*log_disk_status_ != access->core_logs\(\)->disk_status\(\)/);
  // 日志级别变更、重新过滤或清除会撤销旧快照。单纯追加不会更改版本。
  assert.match(view, /latest\.empty\(\) \|\| log_share_confirmation_->second != version\)\) \{\s*log_share_confirmation_\.reset\(\)/);
  assert.match(view, /const std::string& text = log_share_confirmation_ \?\s*log_share_confirmation_->first : latest;/);
  assert.match(view, /SplitStringPiece\(\s*text, "\\n"/);
  assert.match(view, /std::minmax_element\(lines\.begin\(\), lines\.end\(\)\)/);
  assert.match(view, /NumberToString16\(lines\.size\(\)\)[\s\S]*压缩前[\s\S]*NumberToString16\(text\.size\(\)\)/);
  assert.match(view, /UTF8ToUTF16\(text\)\)->SetSelectable\(true\)/);
  assert.match(view, /log_share_confirmation_\.emplace\(std::move\(preview\), version\);\s*self->RefreshSoon\(\);\s*}, base::Unretained\(this\), text, version/);
  assert.match(send, /std::exchange\(log_share_confirmation_, std::nullopt\)[\s\S]*ShareCoreLogs\(source_\.get\(\), std::move\(preview\), version/);
  assert.doesNotMatch(send, /ViewSnapshot\(/);
  for (const text of ['目标域名、IP 和端口', '目標網域、IP 和連接埠', 'Destination domains, IP addresses and ports',
    '正在删除磁盘记录', '暂无日志', '磁盘操作失败', '已清除当前模式的历史日志']) {
    assert.ok(view.includes(text), text);
  }
  assert.match(view, /if \(log_clear_requested_ && log_disk_status_ == DiskStatus::kReady\)/);
  assert.match(send, /kCleanupFailed[\s\S]*未能删除临时压缩日志[\s\S]*#if BUILDFLAG\(IS_WIN\)[\s\S]*未能导出日志[\s\S]*#else[\s\S]*未能分享日志/);
});

test('Android 面板的 AI 按钮仅打开助手输入框', () => {
  const java = android.replace(/^\+/gm, '');
  const controls = panelPatch('patches-android', 'site-controls-tabs').replace(/^\+/gm, '');
  assert.match(controls, /R\.string\.aegis_panel_assistant,\s*ai, actions::assistant\)/);
  checkAssistant(java.match(/^([ \t]+)public void assistant\(\) \{([\s\S]*?)^\1\}/m)?.[2],
    /activity\.onMenuOrKeyboardAction\(\s*R\.id\.aegis_agent_menu_id,[^;]*false, null, null\)/);
});

test('Android 盾牌的时区、位置来源和 UA 独立显示，位置快捷入口不提交高级草稿', () => {
  const path = 'components/browser_ui/site_settings/android/java/src/org/chromium/components/browser_ui/site_settings/SiteRegionSettings.java';
  const java = patchedResources('patches-android', [path], '-integrate-validated-site-settings.patch').get(path);
  const row = java.split('private void addPrivacyRow()')[1].split('private void siteLocation(')[0];
  assert.equal(row.match(/panel\.controls\(\)/g)?.length, 1);
  assert.match(row, /if \(timeZone != null\).*?aegis_region_zone.*?if \(location != null\).*?aegis_region_loc.*?if \(agent != null\).*?aegis_site_ua/s);
  assert.match(row, /delegate\.getSiteLocation\(site\)/);
  const shortcut = java.split('private void siteLocation(')[1].split('private void userAgent(')[0];
  assert.match(shortcut, /SiteLocationDialog\.show.*?validLocation\(value\).*?delegate\.setSiteLocation\(site, value\).*?readApplied\(\).*?reloadPending = true;.*?refresh\(\)/s);
  assert.doesNotMatch(shortcut, /applySiteRegion|setSiteFingerprintMode|[pP]ermission/);
  const draft = java.split('private void locationDialog()')[1].split('private void apply(')[0];
  assert.match(draft, /draft\.location = value/);
  assert.doesNotMatch(draft, /setSiteLocation|reloadPending/);
});

test('Android 隐私菜单使用真实指纹模式，保留原站点设置和历史起点关闭', () => {
  const controls = panelPatch('patches-android', 'site-controls-tabs').split('\n')
    .filter(line => line.startsWith('+')).map(line => line.slice(1)).join('\n');
  assert.match(controls, /aegis_panel_privacy, R\.string\.aegis_panel_proxy,\s*R\.string\.aegis_panel_tools/);
  assert.ok(controls.includes('delegate.getSiteFingerprintMode(site)'));
  assert.ok(controls.includes('R.array.aegis_site_fingerprint_choices'));
  assert.ok(controls.includes('actions::allSettings'));
  assert.ok(controls.includes('SingleWebsiteSettings.createFragmentArgsForSite'));
  const scripts = panelPatch('patches-android', 'android-userjs');
  assert.match(scripts, /[+] +ink, actions::scripts/);
  assert.match(scripts, /[+] +panel\.footer\(actions\);/);
  // 回调可达还要求每个快捷按钮实际加入底栏。
  assert.match(scripts, /[+] +button\(cell, s\(title\), click\);\n +parent\.addView\(cell, new LayoutParams\(0, -2, 1\)\);/);
  assert.match(controls, /closeAtHistoryStart\(Tab tab\)[^}]*tab\.canGoBack\(\)/);
  // 显示关闭键和真正关闭时都要重查历史，避免把用户输入的首页当成新标签占位页。
  assert.equal(controls.split('BackButtonCoordinator.onlyInitialNtpBefore(tab)').length - 1, 2);
  assert.ok(controls.includes('getLastCommittedEntryIndex() != 1'));
  assert.ok(controls.includes('UrlUtilities.isNtpUrl(first.getUrl())'));
  assert.ok(controls.includes('PageTransition.FROM_ADDRESS_BAR | PageTransition.HOME_PAGE'));
  assert.match(controls, /model\.getCount\(\) == 1[^}]*TabCreatorUtil\.launchNtp/);
  assert.ok(controls.includes('TabClosureParams.closeTab(tab).allowUndo(true)'));
});

test('桌面私密窗口不把标签或脚本标识放入普通资料的设置地址', () => {
  const open = desktop.slice(desktop.indexOf('  void OpenSettings('), desktop.indexOf('  void Reload('));
  assert.ok(open.includes('IsOffTheRecord()'));
  const branch = open.match(/if \(private_window\) \{([\s\S]*?)\} else \{/)[1];
  assert.ok(branch.includes('chrome://settings/aegisScripts'));
  assert.ok(branch.includes('chrome://settings/aegisEnhancements'));
  assert.doesNotMatch(branch, /tab_|address_|#tab=/);
  assert.match(branch, /script == "new" \|\| script == "new&writer=ai"/);
});
