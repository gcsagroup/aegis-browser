// Copyright 2026 GCSA
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {JSDOM} from 'jsdom';
import ts from 'typescript';
import {patchedResources} from './patch-resources.mjs';

const java = 'chrome/android/java/src/org/chromium/chrome/browser/';
const catalogPath = java + 'settings/AegisSettingsCatalog.java';
const detailPath = java + 'settings/AegisSettings.java';
const welcomePath = java + 'signin/AegisWelcomeLogin.java';
const welcomePage = java + 'signin/AegisWelcomePage.java';
const welcomeLayout = 'chrome/browser/ui/android/signin/java/res/layout/aegis_welcome.xml';
const browserLoginPath = 'chrome/browser/ui/webui/aegis/link_browser_login.cc';
const avatarPath = 'chrome/browser/ui/android/toolbar/java/src/org/chromium/chrome/browser/' +
    'toolbar/signin_button/AegisLinkAvatar.java';
const downloadsPath = java + 'download/AegisTorrentActivity.java';
const settingsPath = 'chrome/browser/resources/aegis/mobile_settings.ts';
const files = patchedResources('patches-android',
    [catalogPath, settingsPath, downloadsPath, avatarPath, detailPath, welcomePath, browserLoginPath,
      welcomePage, welcomeLayout],
    '-unify-mobile-settings-and-handle-unloaded-tabs-252.patch');
const source = readFileSync(new URL('../../patches-android/0445-android-unified-settings-and-assistant.patch',
    import.meta.url), 'utf8');
const added = source.split('\n').filter(row => row.startsWith('+') && !row.startsWith('+++ '))
    .map(row => row.slice(1)).join('\n');

function evaluate(w, code) {
  w.exports = {};
  w.eval(ts.transpileModule(code, {
    compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS},
  }).outputText);
}

test('Android 原生目录与原生搜索共用九类路由，私密网页不能用普通窗口的指纹入口', () => {
  const catalog = files.get(catalogPath);
  for (const title of ['账号与同步', '浏览与外观', '隐私与网站权限', '网络与代理', 'AI 与模型',
    '脚本与网站增强', '下载与存储', '阅读与文件', '关于与支持']) {
    assert.equal(catalog.split('"' + title + '"').length, 2);
  }
  assert.match(catalog, /添加磁力链接.*磁力,magnet,BT[\s\S]+BT 下载偏好.*磁力,magnet,BT/);
  assert.match(catalog, /严格指纹,嚴格指紋/);
  assert.match(catalog, /category\.setExpanded\(key\.equals\(mExpanded\)\)/);
  assert.match(catalog, /tab\.isIncognito\(\)[\s\S]+EXTRA_SITE_FINGERPRINT, true/);
  assert.match(catalog, /密钥,密鑰,金鑰,API key/);
  assert.match(catalog, /OCR,图片识字,圖片識字/);
  assert.match(catalog, /setKeywords\(item\[4\]/);
});

test('浏览器头像只订阅 Link 资料，旧的登录搜索结果也指向同一账号页', () => {
  // 还原最终补丁，防止只改了设置标题，实际账号入口仍读取设备身份或跳转到旧的登录项。
  const catalog = files.get(catalogPath);
  const avatar = files.get(avatarPath);
  assert.match(catalog, /\{"account", "Aegis Link 账号与同步", "Aegis Link account and sync"/);
  assert.doesNotMatch(catalog, /"sign_in google_services/);
  assert.match(catalog, /MainSettings\.PREF_SIGN_IN\.equals\(key\)\) return open\(context, "account"\)/);
  assert.match(avatar, /profile\.isOffTheRecord\(\)[\s\S]*?return;[\s\S]*?UserPrefs\.get\(profile\)/);
  assert.match(avatar, /!tab\.isOffTheRecord\(\)/);
  for (const [key, pref] of [['EMAIL', 'email'], ['DISPLAY_NAME', 'display_name']]) {
    assert.ok(avatar.includes(key + ' = "aegis.link.' + pref + '"'));
    assert.ok(avatar.includes('mRegistrar.addObserver(' + key + ','));
  }
  assert.match(avatar, /if \(email\.isEmpty\(\)\) \{\s*publish\(""\);\s*return;/);
  // 登录后仍使用同一账号图标。姓名保留在读屏文本中，不能另画首字母。
  assert.match(avatar, /R\.drawable\.ic_account_circle_24dp/);
  assert.doesNotMatch(avatar, /RoundedIconGenerator|generateIconForText|BitmapDrawable/);
  assert.match(avatar, /mRegistrar\.destroy\(\)/);
  assert.doesNotMatch(avatar, /IdentityServicesProvider|AccountPickerBottomSheet|SigninManager/);
});

test('首次安装沿用桌面三语选择，设备身份变化、跳过和策略限制均不能发起 Link 登录', () => {
  // Chromium 自带的首启类仅以增量补丁交付。逐项比对桌面文案，并检查首启委托和策略分支。
  const patch = readFileSync(new URL(
      '../../patches-android/0527-android-link-first-run.patch', import.meta.url), 'utf8');
  const changes = patch.split(/\r?\n/).filter(line => /^\+[^+]/.test(line))
      .map(line => line.slice(1)).join('\n').replace(/"\s*\+\s*"/g, '');
  const desktop = readFileSync(new URL(
      '../../overlay/chrome/browser/resources/aegis/account.js', import.meta.url), 'utf8');
  for (const key of ['welcomeTitle', 'intro', 'welcomeLogin', 'skip', 'offline']) {
    const variants = desktop.split(key + ': [')[1].split(']')[0].match(/"[^"]+"/g);
    assert.equal(variants.length, 3);
    for (const variant of variants) assert.ok(changes.includes(variant), variant);
  }
  assert.match(changes, /if \(!\(delegate instanceof AegisWelcome\)\)/);
  assert.match(changes, /getChildAccountStatusSupplier[\s\S]*isForcedSigninPolicyEnabled[\s\S]*showAegisWelcome/);
  assert.match(changes, /!mConfig.shouldDisableSignin && UserPrefs.get\(profile\).getBoolean\(Pref.SIGNIN_ALLOWED\)/);
  assert.match(changes, /getFooterString\(!mAllowMetricsAndCrashUploading\)/);
  assert.match(changes, /mDelegate.acceptTermsOfService\(mAllowMetricsAndCrashUploading\);\s+mWelcome.openAegisLink\(\);/);
  assert.match(changes, /if \(mWelcome != null\) \{\s*mDelegate.advanceToNextPage\(\);\s*return;/);
  assert.doesNotMatch(changes, /createAddAccountIntent|mDelegate.addAccount\(|getPrimaryAccountInfo\(/);
});

test('首启重排保留原始图标与条款，登录工具栏返回不依赖网页内容', () => {
  // 核对队列重放后的原生布局，保证宽屏、禁用登录和来源展示都由宿主处理。
  const layout = files.get(welcomeLayout);
  const page = files.get(welcomePage);
  const host = files.get(welcomePath);
  assert.match(layout, /android:id="@\+id\/fre_icon"[^>]*android:scaleType="fitCenter"[^>]*android:src="@drawable\/fre_product_logo"/);
  assert.match(layout, /@layout\/fullscreen_signin_bottom_group_view/);
  assert.match(layout, /@\+id\/signin_fre_footer/);
  // 冷启动的等待画面已经使用完整插画和标题，状态未确认前不能出现可操作账号控件。
  assert.match(page, /void bindWaiting[\s\S]*styleBody\(view\);[\s\S]*title.setText\(welcome\);/);
  assert.match(page, /if \(child != title\) child.setVisibility\(View.GONE\);/);
  const initial = readFileSync(new URL(
      '../../patches-android/0529-android-link-welcome-and-lan.patch', import.meta.url), 'utf8');
  assert.match(initial, /WelcomeState.WAITING\) \{[\s\S]*page.bindWaiting\(welcome, getWelcomeText\(\).title\(\)\)/);
  assert.match(initial, /mWelcomeState != WelcomeState.LINK \|\| !isResumed\(\)/);
  // 原生过渡只用于受管的居中布局，不要把普通欢迎页的图标从整幅插画中单独移走。
  assert.match(initial, /state == WelcomeState.MANAGED && mFragmentView.isLaidOut\(\) && useCenteredLayout\(\)[\s\S]*TransitionManager.beginDelayedTransition[\s\S]*R.transition.fullscreen_signin_transition/);
  assert.doesNotMatch(initial, /^diff --git .*\.(?:png|webp|svg)$/m);
  assert.match(page, /wide \? LinearLayout.HORIZONTAL : LinearLayout.VERTICAL/);
  assert.match(page, /if \(canLogin\) \{\s*addBenefits\(options\);/);
  assert.match(host, /back.setImageResource\(R.drawable.btn_back\);/);
  assert.match(host, /back.setOnClickListener\(v -> cancel.run\(\)\);/);
  assert.match(host, /loadProgressChanged\(float progress\)/);
  assert.match(host, /if \(!handle.hasCommitted\(\)\) return;\s*mOrigin.setText\(handle.getUrl\(\).getOrigin\(\).getSpec\(\)\)/);
  assert.doesNotMatch(host, /android.R.string.cancel|new Button\(|getTitle\(\)|localhost/);
});

test('登录或跳过后不会再显示独立的 Google 账号推荐卡和第二次同步提示', () => {
  // 新标签页会独立装配账号推荐卡，仅修改欢迎页或临时抑制推荐无法覆盖冷启动。
  const patch = readFileSync(new URL(
      '../../patches-android/0528-android-link-first-run-promos.patch', import.meta.url), 'utf8');
  assert.match(patch, /^-\s+initializeSigninPromoCoordinator\(\);/m);
  assert.match(patch, /^-\s+new NtpSigninPromoCoordinator\(/m);
  assert.doesNotMatch(patch, /^\+.*(?:NtpSigninPromoCoordinator|initializeSigninPromoCoordinator)/m);
  assert.match(patch, /!isChild && !ForcedSigninController.isForcedSigninPolicyEnabled\(\)\) return false;/);
});

test('首启登录只能由临时普通窗口发起，拒绝回执、取消及销毁后不推进首启', () => {
  // 成功地址仅触发核验。只有当前门户的 session 被接受才能向首启回报成功。
  const login = files.get(browserLoginPath);
  const host = files.get(welcomePath);
  assert.match(login, /JNI_AegisWelcomeLogin_Start[\s\S]*IsOffTheRecord\(\)[\s\S]*IsInitialNavigation\(\)/);
  // 0535 起首启与账号页共用支持同步的登录入口，片段本身不代表核验成功。
  assert.match(login, /constexpr char kEntry\[\] = "\/login\/browser#aegis-sync";/);
  assert.match(login, /PortalRequest\("\/api\/v1\/auth\/session"\)/);
  assert.match(login, /GetLastCommittedURL\(\) != receipt[\s\S]*AcceptSession\(profile, \*data\)[\s\S]*RequestBackgroundSync\(profile\);\s*std::move\(welcome_\).Run\(true\)/);
  assert.equal(login.match(/std::move\(welcome_\).Run\(true\)/g).length, 1);
  // 首启和头像共用一次已验证的回执。仅展示门户不能初始化同步开关。
  assert.match(login, /AcceptSession\(profile, \*data\)\) \{[\s\S]*InitializeSyncDefaultsAfterLogin\(profile, \*id\);[\s\S]*if \(welcome_\)/);
  assert.equal(login.match(/InitializeSyncDefaultsAfterLogin\(/g).length, 1);
  assert.match(login, /void ShowRecovery\(\)[\s\S]*std::move\(welcome_\).Run\(false\);\s*return;/);
  assert.match(host, /handleOnBackPressed\(\) \{\s*cancel.run\(\);/);
  assert.match(host, /if \(!mDestroyed\) mResult.onResult\(verified\);/);
  assert.match(host, /mBack.remove\(\);[\s\S]*mWebView.destroy\(\);\s*mContents.destroy\(\);/);
  assert.doesNotMatch(host, /reportResult\(true\)|getLastCommittedUrl|AccountManager|loadUrl\(/);
});

test('冷启动恢复新标签页时刷新头像，登录完成后返回原生入口', () => {
  // 工具栏样式可能晚于原生标签就绪。只在登录回到固定详情后结束页面内返回，
  // 门户注册和验证码等中间页面仍能按原有历史逐步退回。
  const fix = readFileSync(new URL(
      '../../patches-android/0526-android-link-avatar-navigation.patch', import.meta.url), 'utf8');
  assert.match(fix, /notifyNtpStartedLoading\(\);[\s\S]*?mToolbar\.updateButtonVisibility\(\);/);
  assert.match(fix, /isNtpVisualState\(mVisualState\) \|\| super\.isShowingNtp\(\)/);
  const back = files.get(detailPath).split('private void updateBackState()')[1].split('@Override')[0];
  assert.match(back, /!mDetailTitle\.isEmpty\(\) && "chrome:\/\/aegis\/#account"\.equals\(url\.getSpec\(\)\)/);
  assert.match(back, /mCanGoBack\.set\(false\);\s+return;[\s\S]*getNavigationController\(\)\.canGoBack\(\)/);
});

test('设置原生详情单标题和返回，账号请求只在账号或网络页激活，搜索可定位原模型表单', t => {
  const dom = new JSDOM('<html lang="zh-TW"><main><header class="page-header"><h1></h1>' +
    '<p class="subtitle"></p></header><section class="modules"><label><input id="privacy-ai"></label></section>' +
    '<section id="browser-agent-section"><h2></h2></section>' +
    '<section class="privacy"><input id="model-api-key"><button id="summarize"></button><p id="privacy-result"></p></section>' +
    '<section id="account-quota-settings"><p id="summary"></p><div id="websiteAcceleration"></div></section>' +
    '<section id="image-ocr-settings"><select id="image-ocr-mode"></select></section></main></html>',
    {url: 'https://aegis.test/?native=1#model-api-key', runScripts: 'outside-only'});
  const w = dom.window;
  t.after(() => w.close());
  w.scrollTo = () => {};
  const $ = selector => w.document.querySelector(selector);
  evaluate(w, files.get(settingsPath));
  const account = [];
  const apiKey = $('#model-api-key');
  w.exports.initializeMobileSettings(() => assert.fail('打开设置不应自动启动助手'), {
    accountQuotaAvailable: true, onAccountActiveChange: value => account.push(value),
  });
  assert.equal($('.mobile-settings-back').hidden, true);
  assert.equal($('.mobile-settings-nav').hidden, true);
  assert.equal($('.page-header').hidden, true);
  assert.equal($('#mobile-ai').firstElementChild.id, 'browser-agent-section');
  assert.equal(w.document.activeElement, apiKey);
  assert.equal($('#browser-agent-section').hidden, true);
  assert.equal($('#privacy-ai').closest('label').hidden, true);
  assert.equal($('#mobile-ai #privacy-ai').id, 'privacy-ai');
  assert.equal($('#browser-agent-section #summarize').id, 'summarize');
  apiKey.value = 'fixture';
  for (const hash of ['network', 'quota', 'image-ocr-settings', 'ai', 'model-api-key']) {
    w.history.replaceState(null, '', '#' + hash);
    w.dispatchEvent(new w.Event('hashchange'));
    assert.equal(w.document.querySelectorAll('article:not([hidden])').length, 1);
    if (hash === 'ai') {
      assert.equal($('#browser-agent-section').hidden, false);
      assert.equal($('#privacy-ai').closest('label').hidden, false);
    }
    if (hash === 'image-ocr-settings') assert.equal(w.document.activeElement.id, 'image-ocr-mode');
  }
  assert.deepEqual(account, [true, false]);
  assert.equal($('#model-api-key'), apiKey);
  assert.equal(apiKey.value, 'fixture');
});

test('Android 助手原样接收面板草稿，不能自动提交或刷新重放', t => {
  const sheet = java + 'aegis/AegisAgentBottomSheetCoordinator.java';
  const agent = 'chrome/browser/resources/aegis_agent/agent.ts';
  const current = patchedResources('patches-android', [sheet, agent],
      'add-browser-agent-side-panel-and-entry-po.patch');
  assert.match(current.get(sheet), /open\.accept\(draft\.value\.isEmpty\(\) \? "history" : "question"\)/);
  assert.match(current.get(sheet), /launcher\.launch\("question"\.equals\(destination\) \? draft\.value : ""/);
  assert.match(current.get(sheet), /encodedFragment\("draft=" \+ Uri\.encode\(goal\)\)/);

  const dom = new JSDOM('', {url: 'https://agent.test/', runScripts: 'outside-only'});
  const w = dom.window;
  t.after(() => w.close());
  w.loadTimeData = {getBoolean: key => key === 'isAndroid'};
  const code = current.get(agent);
  const start = code.indexOf('function consumeLaunchRequest()');
  const end = code.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start);
  evaluate(w, code.slice(start, end + 2) + '\nexport {consumeLaunchRequest};');
  const read = w.exports.consumeLaunchRequest;
  for (const draft of ['  草稿 & ?#% +📎  ', '  草稿\n快捷操作\n', '   ', '', '长'.repeat(4097)]) {
    w.history.replaceState(null, '', '?goal=other&autostart=1#draft=' + encodeURIComponent(draft));
    const request = read();
    assert.equal(request.goal, draft.slice(0, 4096));
    assert.equal(request.autoStart, false);
    assert.equal(w.location.href, 'https://agent.test/');
    assert.equal(read().goal, '');
  }
});

test('工作区模板追加、替换、撤销和超长保护都不发送，编辑后旧撤销失效', t => {
  const dom = new JSDOM('<html lang="zh-CN"><main><textarea maxlength="18"></textarea></main></html>',
    {runScripts: 'outside-only'});
  const w = dom.window;
  t.after(() => w.close());
  const input = w.document.querySelector('textarea');
  const part = added.slice(added.indexOf('function mobileCopy('), added.indexOf('function reviewTransfer('));
  evaluate(w, part + '\nexport {applyTemplate};');
  const command = text => [...w.document.querySelectorAll('button')].find(el => el.textContent === text);
  input.value = '原稿';
  w.exports.applyTemplate(input, '总结网页');
  assert.equal(input.value, '原稿\n总结网页');
  command('改为替换').click();
  assert.equal(input.value, '总结网页');
  command('撤销').click();
  assert.equal(input.value, '原稿');
  w.exports.applyTemplate(input, 'x'.repeat(20));
  assert.equal(input.value, '原稿');
  w.exports.applyTemplate(input, '新模板');
  input.value = '手动修改';
  input.dispatchEvent(new w.Event('input'));
  assert.equal(command('撤销'), undefined);
});

test('Android 下载偏好不会创建任务，导出后显示系统名称并保留来源隔离', () => {
  const activity = files.get(downloadsPath);
  const prefs = activity.slice(activity.indexOf('private void savePreferences('),
      activity.indexOf('private void confirmStart('));
  for (const key of ['down', 'up', 'cap', 'dht', 'pex']) assert.ok(prefs.includes('"' + key + '"'));
  assert.doesNotMatch(prefs, /AegisTorrentEngine|\.start\(/);
  assert.match(activity, /OpenableColumns\.DISPLAY_NAME/);
  assert.match(activity, /getDocumentId\(uri\)/);
  assert.match(activity, /getMimeTypeFromExtension/);
  assert.match(added, /WeakHashMap<Tab, Draft>/);
  assert.match(added, /draft\.previous = original/);
  assert.match(added, /getWindowVisibleDisplayFrame\(display\)/);
  assert.match(added, /if \(!view\.isAttachedToWindow\(\)\) return/);
});

test('Android 助手需分别确认模型资料与网页操作，检测过期响应和旧端点密钥失效', () => {
  assert.match(added, /!loadTimeData\.getBoolean\('isAndroid'\).*autostart/);
  assert.match(added, /if \(!reviewTransfer\(snapshot,/);
  assert.match(added, /确认执行 .* 项操作/);
  assert.match(added, /last_error_ = "Browser Agent is disabled"/);
  assert.match(added, /if \(attempt !== modelDetection\) return/);
  assert.match(added, /model-base-url.*input[\s\S]*model-api-key.*value = ''/);
  assert.match(added, /model-check-cancel/);
});

test('Android 原生账号、网络、额度各自保留定位，传给 Link 的地址沿用原先授权边界', t => {
  for (const route of ['account', 'network', 'quota']) {
    const dom = new JSDOM('<html lang="zh-CN"><main><header class="page-header"><h1></h1>' +
        '<p class="subtitle"></p></header><section id="account-quota-settings"><div id="summary"></div>' +
        '<div id="websiteAcceleration"></div></section></main></html>',
        {url: 'https://aegis.test/?native=1#' + route, runScripts: 'outside-only'});
    const w = dom.window;
    t.after(() => w.close());
    evaluate(w, files.get(settingsPath));
    const requests = [];
    w.exports.initializeMobileSettings(async () => {}, {
      accountQuotaAvailable: true, onAccountActiveChange: value => requests.push([value, w.location.href]),
    });
    assert.deepEqual(requests, [[true, 'https://aegis.test/#account']]);
    assert.equal(w.document.querySelector('main').dataset.detail, route);
  }
});

test('原生登录只恢复一次分区，直接进入和登录回流都只有一个标题和返回入口', t => {
  const dom = new JSDOM('<html lang="zh-CN"><body></body></html>',
      {url: 'https://aegis.test/?native=1#network', runScripts: 'outside-only'});
  const w = dom.window;
  t.after(() => w.close());
  evaluate(w, files.get(settingsPath));
  // 门户回执在同一标签重建设置页，URL 已被原生限制在 #account。
  function loadPage() {
    w.document.body.innerHTML = '<main><header class="page-header"><h1></h1><p class="subtitle"></p></header>' +
        '<section id="account-quota-settings"><button id="login"></button>' +
        '<div id="websiteAcceleration"></div></section></main>';
    w.exports.initializeMobileSettings(async () => {}, {accountQuotaAvailable: true});
    assert.equal(w.location.href, 'https://aegis.test/#account');
    return w.document.querySelector('main');
  }
  loadPage().querySelector('#login').click();
  const back = loadPage();
  assert.equal(back.dataset.detail, 'network');
  assert.equal(back.querySelector('header').hidden, true);
  const regular = loadPage();
  assert.equal(regular.dataset.detail, 'account');
  assert.equal(regular.querySelector('header').hidden, true);
  assert.equal(regular.querySelector('.mobile-settings-back').hidden, true);
  // 直接打开没有详情参数，标题必须来自原生目录，不读取第三方页面的标题。
  const detail = files.get(detailPath);
  assert.match(detail, /"chrome:\/\/aegis\/#account".equals\(mWebContents.getLastCommittedUrl\(\).getSpec\(\)\)[\s\S]*AegisSettingsCatalog.accountTitle/);
  assert.match(detail, /handle.hasCommitted\(\) && isResumed\(\)\) updatePageTitle\(\)/);
});

const followup = readFileSync(new URL('../../patches-android/0447-android-settings-task-and-source-review.patch',
    import.meta.url), 'utf8');
const updates = followup.split('\n').filter(row => row.startsWith('+') && !row.startsWith('+++ '))
    .map(row => row.slice(1)).join('\n');

test('Android 新标签与主菜单复用授权路径，城市联动在确认前不写值', () => {
  assert.match(followup, /ntp\/NewTabPage\.java/);
  assert.equal(updates.split('AegisAgentBottomSheetCoordinator.destination(').length, 3);
  assert.doesNotMatch(updates, /autostart/);
  assert.match(updates, /preview\(list\.get\(i\), panel != null\)/);
  assert.match(updates, /languageLabel\(r\.lang\)[\s\S]+r\.zone[\s\S]+setPositiveButton\(R.string.aegis_region_apply, \(d, i\) -> apply\(r, quickCity\)\)/);
  assert.match(updates, /sourceUrl\.equals\(tab\.getUrl\(\).getSpec\(\)\)/);
});

test('Android 任务筛选按待确认与监控暂停状态分组，不启动任务', t => {
  const dom = new JSDOM('<html lang="zh-CN"><main><section id="disabled-banner"></section>' +
    '<section id="saved-research-list"></section></main></html>', {runScripts: 'outside-only'});
  const w = dom.window;
  t.after(() => w.close());
  const path = 'chrome/browser/resources/aegis_agent/agent.ts';
  const current = patchedResources('patches-android', [path],
      '0060-feat-aegis-add-browser-agent-side-panel-and-entry-po.patch').get(path);
  const code = current.slice(current.indexOf('function mobileTasks()'), current.indexOf('function presentMobileTask('));
  const helpers = current.slice(current.indexOf('function mobileCopy('), current.indexOf('function applyTemplate('));
  const setup = 'const launchParameters=new URLSearchParams("view=history");' +
    'const element=id=>document.getElementById(id);const option=(v,t)=>new Option(t,v);' +
    'const scheduledTaskStatus=()=>"";const snapshot={taskId:"1",goal:"当前请求",state:"awaiting_task_consent",' +
    'monitors:[{paused:true,origin:"https://fixture.test",interval:"hourly"}]};';
  evaluate(w, helpers + '\n' + setup + '\n' + code + '\nmobileTasks();renderTaskEntries(snapshot);');
  const filter = w.document.getElementById('task-filter');
  const list = w.document.getElementById('task-entries');
  assert.match(list.textContent, /待确认 · 当前请求/);
  assert.match(list.textContent, /已暂停 · https:\/\/fixture.test/);
  filter.value = 'waiting';
  filter.dispatchEvent(new w.Event('change'));
  assert.doesNotMatch(list.textContent, /fixture.test/);
  filter.value = 'finished';
  filter.dispatchEvent(new w.Event('change'));
  assert.match(list.textContent, /暂无任务/);
  const panel = w.document.getElementById('mobile-tasks');
  assert.equal(panel.open, true);
  panel.lastElementChild.click();
  assert.equal(panel.open, false);
  assert.equal(w.document.activeElement, panel.querySelector('summary'));
});

test('Android 的 Markdown 搜索打开实际本机查看器，网站复制与选取规则独立', () => {
  const catalog = files.get(catalogPath);
  assert.match(catalog, /"markdown", "Markdown 与本机文件"/);
  assert.match(catalog, /if \("markdown"\.equals\(route\)\)[\s\S]+chrome:\/\/aegis\/files\.html[\s\S]+IntentHandler\.startActivityForTrustedIntent/);
  assert.match(catalog, /case "site-rules" -> "chrome:\/\/aegis\/enhancements\.html#rules=1"/);
  assert.doesNotMatch(catalog, /Markdown 与站点例外/);
});

test('Android 助手、任务页与设置共用已保存模型判定，横屏输入保留同行主操作', () => {
  const fix = readFileSync(new URL(
      '../../patches-android/0455-android-agent-configuration-and-compact-layout.patch',
      import.meta.url), 'utf8').split('\n').filter(line => line.startsWith('+')).join('\n');
  assert.match(fix, /ReadExplicitAgentModelDestination\(profile\)/);
  assert.match(fix, /entry.enabled && entry.authorized && entry.supports_tool_calls/);
  assert.match(fix, /AegisAgentService::HasConfiguredModel\(profile_\)/);
  assert.match(fix, /AegisAgentService::HasConfiguredModel\(profile\)/);
  assert.match(fix, /isModelConfigured\(tab.getProfile\(\)\)/);
  assert.match(fix, /IME_FLAG_NO_EXTRACT_UI[\s\S]+IME_FLAG_NO_FULLSCREEN/);
  assert.match(fix, /composer.setOrientation\(inline/);
  assert.match(fix, /goal.after\(element\('plan-button'\)\)/);
  assert.match(fix, /#mobile-tasks\[open\]/);
  assert.match(fix, /BT 下载请使用普通标签页/);
  assert.match(fix, /aegis-file-locale/);
  assert.match(fix, /max-height: 480px/);
});

test('Android 更新错误采用受控资源编号，菜单和更新提示配备简繁翻译', () => {
  const change = readFileSync(new URL(
      '../../patches-android/0458-android-localization-script-privacy-and-rotation.patch',
      import.meta.url), 'utf8');
  const additions = change.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++ '))
      .map(line => line.slice(1)).join('\n');
  assert.match(additions, /@StringRes final int messageId/);
  assert.match(additions, /failure\.messageId\s*:\s*R\.string\.aegis_update_retry/);
  assert.doesNotMatch(additions, /error\.getMessage\(\)|packText\(/);
  for (const [, name] of additions.matchAll(/R\.string\.aegis_update_([a-z_]+)/g)) {
    assert.ok(additions.includes('name="IDS_AEGIS_UPDATE_' + name.toUpperCase() + '"'), name);
  }
  for (const phrase of ['整页截图', '整頁截圖', '识别图片文字', '辨識圖片文字',
    '检查 Aegis 更新', '檢查 Aegis 更新', 'Check for Aegis updates']) {
    assert.ok(additions.includes(phrase), phrase);
  }
  assert.match(additions, /width > 0 && window\.getAttributes\(\)\.width != width/);
  assert.match(additions, /if \(isAttachedToWindow\(\)\) redraw\.run\(\)/);
});

test('Android 横屏盾牌共用底栏留白，宽短窗口合并页签并保留可滚动容器', () => {
  const additions = readFileSync(new URL(
      '../../patches-android/0464-android-site-sheet-toolbar-clearance.patch',
      import.meta.url), 'utf8').split('\n').filter(line => line.startsWith('+'))
      .map(line => line.slice(1)).join('\n');
  assert.match(additions, /params.y = siteToolbarClearance\(container\)/);
  assert.match(additions, /isSitePanel\(\)[\s\S]+systemBars\(\)[\s\S]+displayCutout\(\)[\s\S]+ime\(\)/);
  assert.match(additions, /getRootView\(\).getHeight\(\) - bars.top - bars.bottom/);
  assert.match(additions, /Math.min\(height, safe\)/);
  assert.match(additions, /Math.max\(0, height - siteToolbarClearance\(containerView\)\)/);
  assert.match(additions, /MeasureSpec.makeMeasureSpec\(limit, MeasureSpec.AT_MOST\)/);
  assert.match(additions, /compact = shortWindow\(\) && [^;]+screenWidthDp >= 640/);
  assert.match(additions, /if \(compact\) bar.addView\(tabs,[\s\S]+if \(!compact\) addView\(tabs\)/);
  // 444 实测 2400×1080、密度 3、标准和 130% 字号。安全区上下各 72px，底栏从 840 起。
  const reserve = Number(additions.match(/return Math.round\((\d+) \* view.getResources/)[1]) * 3;
  for (const height of [798, 832]) {
    const measured = Math.min(height, 1080 - 2 * 72 - reserve);
    assert.ok(72 + measured <= 840 - 24);
    assert.ok(measured >= 4 * 48 * 3);
  }
});

test('Android 工具栏翻译沿用网页菜单的默认方式、原文恢复和发送确认', () => {
  const toolbar = readFileSync(new URL(
      '../../patches-android/0503-android-toolbar-page-translation.patch', import.meta.url), 'utf8');
  const catalog = files.get(catalogPath);
  const changes = toolbar.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++'))
      .map(line => line.slice(1).trim()).join(' ');
  assert.ok(changes.includes('translateTab(tab);'));
  assert.ok(changes.includes('!tab.isOffTheRecord()) { AegisSettingsCatalog.choosePageTranslation( browser, tab, () -> super.translateTab(tab))'));
  const methods = catalog.slice(catalog.indexOf('private static String[] methods('),
      catalog.indexOf('private static int method()'));
  assert.deepEqual(Array.from(methods.matchAll(/"([^"]+)"/g), m => m[1]), [
    '本机翻译', 'AI 翻译', 'Google 翻译',
    'Translate on this device', 'AI translation', 'Google Translate',
    '本機翻譯', 'AI 翻譯', 'Google 翻譯',
  ]);
  assert.equal(catalog.split('.setSingleChoiceItems(names, method(),').length - 1, 2);
  assert.match(catalog, /getInt\(TRANSLATION_METHOD, 1\)/);
  assert.match(catalog, /value >= 1 && value <= 3 \? value - 1 : 0/);
  assert.match(catalog, /putInt\(TRANSLATION_METHOD, choice \+ 1\)/);
  const page = catalog.slice(catalog.indexOf('void choosePageTranslation('));
  assert.doesNotMatch(page, /putInt\(TRANSLATION_METHOD,/);
  assert.match(page, /choice != 2[\s\S]*translatePage\(browser, tab, contents, choice == 1\)/);
  assert.match(page, /hasGoogleTranslationKey\(\)[\s\S]*当前版本未配置 Google 翻译的 API 密钥/);
  assert.match(catalog, /aegisPageTranslation\?\.restore\(\)/);
  assert.match(catalog, /setPositiveButton[\s\S]*current\.getAsBoolean\(\) && TranslateUtils\.canTranslateCurrentTab\(tab\)[\s\S]*google\.run\(\)/);
});

test('Android 监控暂停时完成、恢复后再删除，以当前监控状态更新摘要', t => {
  const dom = new JSDOM('<html lang="zh-CN"></html>', {runScripts: 'outside-only'});
  t.after(() => dom.window.close());
  const path = 'chrome/browser/resources/aegis_agent/agent.ts';
  const src = patchedResources('patches-android', [path],
      '0060-feat-aegis-add-browser-agent-side-panel-and-entry-po.patch').get(path);
  const functions = src.slice(src.indexOf('function scheduledTaskStatus('), src.indexOf('function statusTone(')) +
    src.slice(src.indexOf('function renderResult('), src.indexOf('function renderDownloadEvidence('));
  evaluate(dom.window, `
    const nodes = new Map();
    function element(id) {
      if (!nodes.has(id)) nodes.set(id, document.createElement('div'));
      return nodes.get(id);
    }
    const loadTimeData = {getString: key => key};
    const busy = false, mobileCopy = zh => zh;
    ${functions}
    window.summary = next => {
      renderResult(next);
      return element('result-summary').textContent;
    };
  `);
  const task = {
    taskId: 'local', mode: 'automate', state: 'completed', resultOutcome: 'completed',
    resultSummary: '发生变动时将发送提醒', resultSources: [], unfinishedItems: [],
    plan: {steps: [{toolName: 'monitor.create'}]}, monitors: [],
  };
  const summary = dom.window.summary;
  const current = {taskId: 'local', paused: true};
  assert.equal(summary({...task, monitors: [current]}), 'automationPausedHelp');
  assert.equal(summary({...task, monitors: [{...current, paused: false}]}), 'automationScheduledHelp');
  assert.match(summary(task), /当前没有运行中的监控/);
  assert.match(summary({...task, monitors: [{taskId: 'other'}]}), /当前没有运行中的监控/);
  assert.match(summary({...task, plan: null, resultOutcome: 'monitoring'}), /当前没有运行中的监控/);
  for (const update of [{plan: null}, {plan: {steps: [{toolName: 'page.observe'}]}},
    {mode: 'act'}, {resultOutcome: 'partial'}, {unfinishedItems: ['尚未核对']}]) {
    assert.equal(summary({...task, ...update}), task.resultSummary);
  }
});

test('Android 首个原生启动任务允许处理焦点，正常完成与超时共用恢复路径', () => {
  const root = new URL('../../patches-android/', import.meta.url);
  // Windows 检出也按 Linux 构建时的补丁文件名匹配。
  const queue = readFileSync(new URL('series', root), 'utf8').trim().split(/\r?\n/);
  const changes = queue.filter(name => name.endsWith('-startup-focus.patch'))
      .map(name => readFileSync(new URL(name, root), 'utf8')).join('\n');
  const hunks = changes.split('\n@@');
  const start = hunks.find(hunk => hunk.includes('int ChromeBrowserMainPartsAndroid::PreCreateThreads()'));
  assert.ok(start);
  assert.ok(start.includes('result_code == content::RESULT_CODE_NORMAL_EXIT &&'));
  assert.ok(start.includes('!AfterStartupTaskUtils::IsBrowserStartupComplete()'));
  const yieldCall = 'base::android::YieldToLooperChecker::GetInstance().SetStartupRunning';
  assert.ok(start.includes(yieldCall + '(true);'));
  const finish = hunks.find(hunk =>
    hunk.includes('void SetBrowserStartupIsComplete(StartupIsCompleteReason reason)'));
  assert.ok(finish);
  const reset = finish.indexOf(yieldCall + '(false);');
  assert.ok(reset >= 0 && reset < finish.indexOf('GetStartupCompleteFlag().Set();'));
});
