// Copyright 2026 GCSA
// 原生设置分区外壳。嵌入页只可通过当前窗口和路由对应的消息桥访问本机功能。
import 'chrome://resources/cr_elements/cr_icon/cr_icon.js';
import '../icons.html.js';
import '../downloads_page/downloads_page.js';
import '../settings_page/settings_section.js';
import type {WebUiListener} from 'chrome://resources/js/cr.js';
import {addWebUiListener, removeWebUiListener, sendWithPromise} from 'chrome://resources/js/cr.js';
import {flush, PolymerElement} from 'chrome://resources/polymer/v3_0/polymer/polymer_bundled.min.js';
import {loadTimeData} from '../i18n_setup.js';
import {getSettingsCatalog} from '../route.js';
import {Router} from '../router.js';
import {localized, matchingSettings} from './settings_catalog.js';
import type {SettingsEntry} from './settings_catalog.js';
import type {SearchResult} from '../search_settings.js';
import {getTemplate} from './aegis_page.html.js';
import {initializeAssistantModels} from './assistant_models.js';
import {initializeAssistantVision} from './assistant_vision.js';
// <if expr="is_macosx or is_win">
import {startAccessUsage} from './access_account_usage.js';
// </if>

type ReadingPreferences = {theme: string, family: string, font: number, spacing: number, width: number};
type SiteRule = {origin: string, menu: boolean, copy: boolean, debug: boolean, subdomains: boolean, disabled: boolean};
type State = {tabs?: Array<{id: string, title: string, url: string}>, error?: string, readingPreferences?: ReadingPreferences, markdownSites?: Record<string, boolean>, sites?: SiteRule[]};
const defaultReading: ReadingPreferences = {theme: 'system', family: 'sans', font: 17, spacing: 180, width: 820};

const text = (cn: string, tw: string, en: string) =>
    localized(loadTimeData.getString('aegisLocale'), cn, tw, en);
const hasRoute = (path: string) => !!Router.getInstance().getRouteForPath(path);

/** 在原生设置外壳内展示 Aegis 分区，按当前分区管理表单和嵌入页面。 */
export class SettingsAegisPageElement extends PolymerElement {
  static get is() { return 'settings-aegis-page'; }
  static get template() { return getTemplate(); }
  static get properties() {
    return {
      mode: {type: String},
      entries_: {type: Array, value: () => []},
      searching_: {type: Boolean, value: false},
      assistantRuntime_: {type: Boolean, value: () => loadTimeData.getBoolean('aegisAssistantRuntime')},
      agentAvailable_: {type: Boolean, value: () => loadTimeData.getBoolean('aegisAgentAvailable')},
      readingAvailable_: {type: Boolean, value: () => loadTimeData.getBoolean('aegisReadingAvailable')},
      privacyUrl_: {type: String, value: () => 'chrome://aegis/?settings=privacy' +
          (location.hash === '#fingerprint' ? '#fingerprint' : '')},
      aiUrl_: {type: String, value: () => 'chrome://aegis/?settings=ai' +
          (loadTimeData.getBoolean('aegisAssistantRuntime') ? '&service=questions' : '') +
          (location.hash === '#enable' ? '#enable' : '')},
      agentUrl_: {type: String, value: () => 'chrome-untrusted://aegis-agent/?settings=1' +
          (location.hash === '#api-key' ? '#api-key' : '')},
      showFingerprintHint_: {type: Boolean, value: () => location.hash === '#fingerprint'},
      fingerprintHint_: {type: String, value: () => text(
          '这里设置全局默认值。打开目标网站，点地址栏旁的盾牌，在隐私保护中选择“跟随全局”“本站固定”“每次启动随机”或“本站关闭”。',
          '這裡設定全域預設值。開啟目標網站，點網址列旁的盾牌，在隱私保護中選擇「跟隨全域」「本站固定」「每次啟動隨機」或「本站關閉」。',
          'Set the global default here. For a specific site, open the shield beside its address. Under Privacy, choose Use global setting, Fixed for this site, New sample each launch or Off for this site.')},
      hasSystem_: {type: Boolean, value: () => hasRoute('/system')},
      hasPrivacy_: {type: Boolean, value: () => hasRoute('/privacy')},
      hasCookies_: {type: Boolean, value: () => hasRoute('/cookies')},
      hasSites_: {type: Boolean, value: () => hasRoute('/content/all')},
      hasPdf_: {type: Boolean, value: () => hasRoute('/content/pdfDocuments')},
      hasExtensions_: {type: Boolean, value: () => getSettingsCatalog().some(item => item.id === 'extensionsLink')},
      accountTitle_: {type: String, value: () => text('账号与同步', '帳號與同步', 'Account and sync')},
      visionTitle_: {type: String, value: () => text('本地视觉辅助', '本機視覺輔助', 'Local vision')},
      visionUnavailable_: {type: String, value: () => text(
          '此设备不支持本地视觉辅助。', '此裝置不支援本機視覺輔助。', 'Local vision is unavailable on this device.')},
      experimentsUnavailable_: {type: String, value: () => text('当前助手模式不提供这些实验功能。',
          '目前的助手模式不提供這些實驗功能。', 'These experiments are unavailable in this assistant mode.')},
      needsSignin_: {type: Boolean, value: false},
      signinFailed_: {type: Boolean, value: false},
    };
  }
  declare mode: string;
  declare protected entries_: SettingsEntry[];
  declare protected searching_: boolean;
  declare protected assistantRuntime_: boolean;
  declare protected agentAvailable_: boolean;
  declare protected readingAvailable_: boolean;
  declare protected privacyUrl_: string;
  declare protected aiUrl_: string;
  declare protected agentUrl_: string;
  declare protected showFingerprintHint_: boolean;
  declare protected fingerprintHint_: string;
  declare protected hasSystem_: boolean;
  declare protected hasPrivacy_: boolean;
  declare protected hasCookies_: boolean;
  declare protected hasSites_: boolean;
  declare protected hasPdf_: boolean;
  declare protected hasExtensions_: boolean;
  declare protected accountTitle_: string;
  declare protected visionTitle_: string;
  declare protected visionUnavailable_: string;
  declare protected experimentsUnavailable_: string;
  declare protected needsSignin_: boolean;
  declare protected signinFailed_: boolean;
  private statusListener_: WebUiListener|undefined;
  private translate_: (value: string) => string = value => value;
  private cleanup_: (() => void)|undefined;
  private pageLoad_: AbortController|null = null;
  private focusServiceKey_: (() => void)|undefined;
  private anchorFrame_: number|undefined;
  // <if expr="is_macosx or is_win">
  private usageCleanup_: (() => void)|undefined;
  // </if>
  private state_: State = {};
  private readingSave_: Promise<void> = Promise.resolve();
  private readingSequence_ = 0;
  private editingRule_: SiteRule|null = null;
  private formDirty_ = false;
  private readingDirty_ = false;
  private frameDirty_ = new Set<Window>();
  private savesPending_ = 0;
  private routeGuard_ = (event: Event) => {
    if (!this.formDirty_ && !this.readingDirty_ && !this.frameDirty_.size && !this.savesPending_) return;
    if (this.savesPending_) { event.preventDefault(); this.message_(this.translate_('正在保存，请完成后再离开。')); return; }
    if (!confirm(this.translate_('尚有未保存的修改。放弃修改并离开此分类？'))) event.preventDefault();
    else { this.formDirty_ = false; this.readingDirty_ = false; this.frameDirty_.clear(); }
  };
  private beforeUnload_ = (event: BeforeUnloadEvent) => {
    if (this.formDirty_ || this.readingDirty_ || this.frameDirty_.size || this.savesPending_) { event.preventDefault(); event.returnValue = ''; }
  };
  protected isMode_(mode: string, expected: string): boolean { return mode === expected; }
  protected isAccountMode_(mode: string): boolean { return mode === 'link' || mode === 'proxy'; }
  protected showUsage_(mode: string, searching: boolean) {
    return !searching && loadTimeData.getBoolean('aegisLinkAvailable') &&
        (mode === 'network' || mode === 'proxy');
  }
  protected backPath_(mode: string): string {
    // 路由历史记录的是进入详情的设置页，刷新后也保留原入口。
    const previous = history.state;
    if (typeof previous === 'string' && previous !== location.pathname && hasRoute(previous)) {
      if (mode !== 'privacy' || !['/', '/aegis'].includes(location.pathname) ||
          !['/', '/aegis', '/aegisPrivacy'].includes(previous)) return previous;
    }
    if (mode === 'ocr') return '/aegisReading';
    if (mode === 'tools' || mode === 'experiments') return '/aegisAi';
    if (mode === 'enhancements') return '/aegisScripts';
    if (mode === 'downloads') return '/downloads';
    if (mode === 'gestures') return '/appearance';
    return '';
  }
  protected backTitle_(mode: string): string {
    const destination = this.backPath_(mode);
    return getSettingsCatalog().find(entry => entry.path === destination)?.title ||
        Router.getInstance().getRouteForPath(destination)?.title || loadTimeData.getString('settings');
  }
  protected pageTitle_(mode: string): string {
    if (mode === 'home') return text('搜索结果', '搜尋結果', 'Search results');
    const path = new Map([
      ['link', '/aegisLink'], ['network', '/aegisNetwork'], ['proxy', '/aegisProxy'],
      ['scripts', '/aegisScripts'], ['enhancements', '/aegisEnhancements'],
      ['privacy', '/aegisPrivacy'], ['reading', '/aegisReading'],
    ]).get(mode);
    const current = getSettingsCatalog().find(item => item.path === path);
    if (current) return current.title;
    const titles = new Map([
      ['ai', 'aegisAiTitle'], ['experiments', 'aegisExperimentsTitle'],
      ['downloads', 'aegisDownloadsTitle'], ['tools', 'aegisToolsTitle'], ['enhancements', 'aegisEnhancementsTitle'],
      ['ocr', 'aegisOcrTitle'], ['scripts', 'aegisScriptsTitle'], ['proxy', 'aegisProxyTitle'],
      ['reading', 'aegisReadingTitle'], ['gestures', 'aegisGesturesTitle'], ['privacy', 'aegisPrivacyTitle'],
    ]);
    return loadTimeData.getString(titles.get(mode) || 'aegisEnhancementsTitle');
  }
  override ready() {
    super.ready();
    // 仅注册一次，使后续 dom-if 创建的入口也使用设置路由。
    this.addEventListener('click', this.onSettingsLinkClick_);
  }
  private onSettingsLinkClick_(event: MouseEvent) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey ||
        event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.composedPath().find((node): node is HTMLAnchorElement =>
        node instanceof HTMLAnchorElement && node.getRootNode() === this.shadowRoot);
    // 只接管本组件指向当前设置页的路由。其他 WebUI、新标签页和下载沿用链接行为。
    if (!link || !link.getAttribute('href')?.startsWith('/') ||
        link.protocol !== location.protocol || link.host !== location.host ||
        (link.target && link.target !== '_self') || link.hasAttribute('download')) return;
    const router = Router.getInstance();
    const route = router.getRouteForPath(link.pathname);
    if (!route) return;
    event.preventDefault();
    if (link.classList.contains('settings-back') && history.state === link.pathname) {
      history.back();
      return;
    }
    router.navigateTo(route, new URLSearchParams(link.search), true, link.hash);
  }
  override connectedCallback() {
    super.connectedCallback();
    const load = new AbortController();
    this.pageLoad_ = load;
    // 地址栏直接更改片段与路由内部 pushState 都不会重新挂载正在编辑的分区。
    for (const event of ['hashchange', 'aegis-settings-anchor']) {
      window.addEventListener(event, () => { this.revealAnchor_(); }, {signal: load.signal});
    }
    window.addEventListener('message', this.onFrameMessage_);
    window.addEventListener('beforeunload', this.beforeUnload_);
    window.addEventListener('aegis-settings-before-route', this.routeGuard_);
    this.addEventListener('aegis-form-dirty', event => { this.formDirty_ = !!(event as CustomEvent).detail; }, {signal: load.signal});
    this.statusListener_ = addWebUiListener('aegis-status-changed', (status: unknown) => {
      this.shadowRoot?.querySelector<HTMLIFrameElement>('.legacy-frame')
          ?.contentWindow?.postMessage({type: 'aegis-settings-status', status}, 'chrome://aegis');
    });
    queueMicrotask(async () => {
      if (load.signal.aborted) return;
      flush();
      for (const frame of this.checkedRoot_().querySelectorAll<HTMLIFrameElement>('iframe')) {
        this.watchFrame_(frame, load.signal);
      }
      await this.prepareContent_(load.signal);
      // <if expr="is_macosx or is_win">
      if (this.pageLoad_ !== load || !this.showUsage_(this.mode, this.searching_) || this.element_('feature-content').inert) return;
      const usage = this.shadowRoot?.querySelector<HTMLElement>('#access-account-usage');
      if (usage) this.usageCleanup_ = startAccessUsage(usage,
          () => sendWithPromise('getAccessAccountSnapshot'),
          () => sendWithPromise('getCurrentAccessAccount'),
          visible => chrome.send('setAccessAccountUsageVisible', [visible]),
          () => this.isConnected && this.showUsage_(this.mode, this.searching_) &&
              usage.checkVisibility({checkVisibilityCSS: true}));
      // </if>
    });
  }
  override disconnectedCallback() {
    this.pageLoad_?.abort();
    this.pageLoad_ = null;
    if (this.anchorFrame_ !== undefined) window.cancelAnimationFrame(this.anchorFrame_);
    this.anchorFrame_ = undefined;
    this.focusServiceKey_ = undefined;
    // <if expr="is_macosx or is_win">
    this.usageCleanup_?.();
    // </if>
    if (this.statusListener_) removeWebUiListener(this.statusListener_);
    window.removeEventListener('message', this.onFrameMessage_);
    window.removeEventListener('beforeunload', this.beforeUnload_);
    window.removeEventListener('aegis-settings-before-route', this.routeGuard_);
    this.cleanup_?.();
    this.cleanup_ = undefined;
    this.statusListener_ = undefined;
    super.disconnectedCallback();
  }
  // 账号页只为尚未建立通信的子文档兜底。会话请求发出后由账号页自行恢复，不重载表单。
  private watchAccountFrame_(frame: HTMLIFrameElement, signal: AbortSignal) {
    // 原生账号桥严格匹配提交地址。空查询在 location.search 中不可见，但 GURL 保留问号。
    // 只规范当前账号页的空查询，保留历史状态和锚点，不扩大带参数页面的权限。
    if (this.mode !== 'link' || location.pathname !== '/aegisLink') return;
    if (!location.search && location.href.split('#', 1)[0]?.endsWith('?')) {
      history.replaceState(history.state, '', location.pathname + location.hash);
    }
    const container = frame.parentElement;
    if (!container) return;
    const status = container.querySelector('[role="status"]');
    if (status) status.textContent = text('正在加载账号与同步设置…', '正在載入帳號與同步設定…',
                                         'Loading account and sync settings…');
    const check = () => {
      if (signal.aborted || !frame.isConnected || frame.hasAttribute('data-account-started') ||
          location.pathname !== '/aegisLink' || location.search) return;
      if (!document.hidden) {
        // 只更换未启动的内部文档，不能重载整个设置标签或重复提交用户操作。
        frame.remove();
        container.prepend(frame);
      }
      timer = window.setTimeout(check, 30000);
    };
    let timer = window.setTimeout(check, 20000);
    signal.addEventListener('abort', () => {
      window.clearTimeout(timer);
    }, {once: true});
  }

  private watchFrame_(frame: HTMLIFrameElement, signal: AbortSignal) {
    // 账号页单独管理静默重连，不能同时启动普通设置页的超时提示。
    if (frame.id === 'account-frame') {
      this.watchAccountFrame_(frame, signal);
      return;
    }
    const notice = frame.parentElement?.querySelector<HTMLElement>('.frame-state');
    const message = notice?.querySelector('span');
    const retry = notice?.querySelector('button');
    if (!notice || !message || !retry) throw Error('Missing frame status controls');
    let timer: number|undefined;
    const wait = () => {
      window.clearTimeout(timer);
      retry.hidden = true;
      message.textContent = frame.title + ' · ' + text('正在读取…', '正在讀取…', 'Loading…');
      timer = window.setTimeout(() => {
        if (signal.aborted || frame.hasAttribute('data-first-layout')) return;
        message.textContent = frame.title + ' · ' + text('读取超时', '讀取逾時', 'Loading timed out');
        retry.hidden = false;
      }, 8000);
    };
    retry.onclick = () => {
      const source = frame.contentWindow;
      if (source && this.frameDirty_.has(source)) {
        if (!confirm(this.translate_('尚有未保存的修改。放弃修改并离开此分类？'))) return;
        this.frameDirty_.delete(source);
      }
      // 换掉旧窗口，超时前启动的异步请求不能把回复投递到新文档。
      frame.remove();
      notice.before(frame);
      wait();
    };
    signal.addEventListener('abort', () => {
      window.clearTimeout(timer);
      retry.onclick = null;
    }, {once: true});
    wait();
  }

  // 子框架没有 chrome.send 通道；只为当前受信任子页转发固定接口。
  private onFrameMessage_ = (event: MessageEvent) => {
    for (const frame of this.shadowRoot?.querySelectorAll<HTMLIFrameElement>('iframe') || []) {
      const origin = frame.classList.contains('agent-frame') ? 'chrome-untrusted://aegis-agent' : 'chrome://aegis';
      const source = frame.contentWindow;
      if (!source || event.source !== source || event.origin !== origin) continue;
      if (frame.id === 'account-frame' && event.data?.type === 'aegis-link-request') {
        const [reply] = event.ports;
        if (reply && this.isConnected && frame.isConnected &&
            this.mode === 'link' && location.pathname === '/aegisLink') {
          void this.forwardAccountRequest_(frame, reply, event.data);
        }
        return;
      }
      // 会话暂不可用时遮住旧账号表单，待重新核验后的有效布局再展示。
      if (frame.id === 'account-frame' && event.data?.type === 'aegis-link-pending') {
        frame.removeAttribute('data-first-layout');
        return;
      }
      // 账号框架只可请求自己的接口和更新布局，不能借用其他设置分区的桥接。
      if (frame.id === 'account-frame' && event.data?.type !== 'aegis-settings-height') return;
      if (event.data?.type === 'aegis-settings-dirty') {
        if (event.data.dirty === true) this.frameDirty_.add(source);
        else if (event.data.dirty === false) this.frameDirty_.delete(source);
        return;
      }
      if (event.data?.type === 'aegis-settings-request' && origin === 'chrome://aegis') {
        void this.forwardRequest_(frame, event.data);
        return;
      }
      if (event.data?.type !== 'aegis-settings-height') continue;
      const height = event.data.height;
      if (typeof height === 'number' && Number.isFinite(height) && height > 0) {
        frame.style.height = Math.max(320, Math.min(24000, Math.ceil(height))) + 'px';
        // 来源和窗口均已核对，首个有效尺寸与正文显示在同一次布局生效。
        const first = !frame.hasAttribute('data-first-layout');
        frame.setAttribute('data-first-layout', '');
        // 模型框架可能先于它上方的开关框架返回。第二个框架就绪时按真实位置再定位。
        if (first && this.isConnected && location.hash) this.focusFrame_();
      }
    }
  };
  // 应答端口属于发起请求的文档。页面离开后丢弃结果，后续导航不能接收原账号的数据。
  private async forwardAccountRequest_(frame: HTMLIFrameElement, reply: MessagePort,
      data: {action?: unknown, input?: unknown}) {
    // 重试会复用 iframe 元素，但浏览上下文已经更换。旧会话的结果也不能切换父页登录卡。
    const source = frame.contentWindow;
    const respond = (message: {result?: unknown, error?: string}) => {
      if (this.isConnected && frame.isConnected && source === frame.contentWindow &&
          this.mode === 'link' && location.pathname === '/aegisLink') {
        if (data.action === 'session') this.needsSignin_ = message.error === 'signin';
        reply.postMessage(message);
      }
    };
    try {
      if (location.search || typeof data.action !== 'string' || !data.input || typeof data.input !== 'object' ||
          Array.isArray(data.input) ||
          !['session', 'openSignout', 'requestSync', 'passwordSync'].includes(data.action)) {
        throw Error('unavailable');
      }
      // 无效消息不能停掉启动检查。仅在允许转交原生的会话请求到达后交接恢复职责。
      if (data.action === 'session') frame.setAttribute('data-account-started', '');
      const result = await sendWithPromise('aegisLinkAccount', data.action, data.input);
      respond({result});
    } catch (error) {
      respond({error: error instanceof Error ? error.message : String(error)});
    } finally {
      reply.close();
    }
  }
  private async forwardRequest_(frame: HTMLIFrameElement, data: {id?: unknown, method?: unknown, args?: unknown}) {
    const {id, method, args} = data;
    if (typeof id !== 'string' || !/^settings-\d+$/.test(id) || typeof method !== 'string' || !Array.isArray(args)) return;
    const signatures = new Map<string, string[]>(Object.entries({
      getStatus: [], setModuleEnabled: ['string', 'boolean'],
      getImageOcrSettings: [], saveImageOcrSettings: ['string', 'string'],
      // <if expr="is_macosx or is_win">
      getCurrentAccessAccount: [],
      // </if>
      openBrowserAgent: [], updateFilterLists: [], summarizeActiveTab: [],
      completePreparedSummary: ['string', 'object'], cancelPreparedSummary: ['string'],
      setModelSettings: ['string', 'string', 'string', 'string', 'boolean'],
      listModels: ['string', 'string', 'string'], parseMetalink: ['string'],
      startMetalinkDownload: ['string'], parseTorrent: ['string'],
      parseMagnet: ['string'], startTorrent: ['string', 'array', 'object', 'boolean'],
      getTorrentStatus: ['string'], controlTorrent: ['string', 'string'],
    }));
    const signature = signatures.get(method);
    const valid = signature && args.length === signature.length && signature.every((kind, i) => {
      const value = args.at(i);
      return kind === 'array' ? Array.isArray(value) : kind === 'object' ?
        value !== null && typeof value === 'object' && !Array.isArray(value) : typeof value === kind;
    });
    const source = frame.contentWindow;
    const reply = (response: object) => {
      if (this.isConnected && frame.isConnected && source === frame.contentWindow) {
        source?.postMessage({type: 'aegis-settings-response', id, ...response}, 'chrome://aegis');
      }
    };
    if (!valid) { reply({error: '设置请求无效'}); return; }
    try { reply({result: await sendWithPromise(method, ...args)}); }
    catch (error) { reply({error: String(error)}); }
  }
  private checkedRoot_(): ShadowRoot {
    const root = this.shadowRoot;
    if (!root) throw Error('设置视图尚未创建');
    return root;
  }
  private element_<T extends HTMLElement = HTMLElement>(id: string): T {
    const value = this.checkedRoot_().querySelector<T>('#' + id);
    if (!value) throw Error('设置控件不可用：' + id);
    return value;
  }
  private message_(value: string) {
    const target = this.shadowRoot?.querySelector('#result, #notice, #status');
    if (target) target.textContent = value;
  }
  private async request_(request: object): Promise<State> {
    ++this.savesPending_;
    try {
      const result = await sendWithPromise<State>('aegisEnhancements', request);
      if (result.error) throw Error(result.error);
      return result;
    } finally { --this.savesPending_; }
  }
  searchContents(query: string): Promise<SearchResult> {
    // 不搜索私有草稿、密钥、脚本正文或用户历史。可搜索性不依赖 iframe 加载情况。
    const needle = query.trim();
    if (this.mode === 'home') {
      this.searching_ = !!needle;
      this.entries_ = needle ? matchingSettings(getSettingsCatalog(), needle) : [];
      flush();
    }
    return Promise.resolve({canceled: false,
      matchCount: this.mode === 'home' && needle ? this.entries_.length : 0,
      wasClearSearch: !query});
  }
  protected reloadPage_() { location.reload(); }

  /** 账号和代理共用独立的登录标签，切回时保留原详情页。 */
  protected async onSigninClick_(event: Event) {
    const button = event.currentTarget as HTMLButtonElement;
    if (!this.needsSignin_ || button.disabled) return;
    button.disabled = true;
    this.signinFailed_ = false;
    try {
      await sendWithPromise('aegisLinkAccount', 'login', {});
    } catch {
      this.signinFailed_ = true;
    } finally {
      button.disabled = false;
    }
  }

  /** 影子树中的外链样式不会阻止首次绘制。只等待本分区实际使用的样式和初次读取。 */
  private async prepareContent_(signal: AbortSignal) {
    const content = this.element_('feature-content');
    content.inert = true;
    this.element_('load-retry').hidden = true;
    this.element_('load-message').textContent = this.translate_('正在读取设置…');
    const styleLoads = Array.from(this.checkedRoot_().querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))
        .filter(link => !link.sheet)
        .map(link => new Promise<void>((resolve, reject) => {
          link.addEventListener('load', () => resolve(), {once: true, signal});
          link.addEventListener('error', () => reject(new Error(link.href)), {once: true, signal});
        }));
    let timeout: number|undefined;
    try {
      await Promise.race([
        Promise.all([...styleLoads, this.initialize_(signal)]),
        new Promise<never>((_, reject) => {
          timeout = window.setTimeout(() => { reject(Error('设置读取超时')); }, 15000);
        }),
      ]);
      if (signal.aborted) return;
      content.inert = false;
      // 等列表和样式就绪再定位，避免加载结束时重新启用已锁定的来源选择框。
      if (this.mode === 'enhancements' && location.pathname === '/aegisEnhancements') {
        this.openRuleTab_();
      }
      if (this.isConnected) this.revealAnchor_();
    } catch {
      if (signal.aborted) return;
      // 账号表单的样式和会话独立于外壳。外壳资源异常时也交由内嵌表单恢复，
      // 不让通用的整页重载按钮覆盖已核验的账号或代替登录操作。
      if (this.mode === 'link') {
        content.inert = false;
        return;
      }
      this.element_('load-message').textContent = this.translate_('配置读取失败。请重试后再修改。');
      this.element_('load-retry').hidden = false;
    } finally {
      window.clearTimeout(timeout);
    }
  }
  // 子页先回报真实高度，外层再滚到该分区。每次只向正确来源发送固定的聚焦目标。
  private focusFrame_() {
    if (this.element_('feature-content').inert) return;
    const target = location.hash.slice(1);
    const agent = this.mode === 'ai' && !this.assistantRuntime_ && target === 'api-key';
    const legacy = this.mode === 'privacy' && target === 'fingerprint' ||
        this.mode === 'ai' && target === 'enable';
    if (!agent && !legacy) return;
    const frame = this.checkedRoot_().querySelector<HTMLIFrameElement>(
        agent ? 'iframe.agent-frame' : 'iframe.legacy-frame');
    if (!frame?.hasAttribute('data-first-layout')) return;
    if (this.anchorFrame_ !== undefined) window.cancelAnimationFrame(this.anchorFrame_);
    this.anchorFrame_ = window.requestAnimationFrame(() => {
      this.anchorFrame_ = undefined;
      if (!frame.isConnected || location.hash !== '#' + target) return;
      if (agent) frame.scrollIntoView({block: 'start'});
      else this.scrollIntoView({block: 'start'});
      frame.contentWindow?.postMessage({type: 'aegis-settings-focus', target},
          agent ? 'chrome-untrusted://aegis-agent' : 'chrome://aegis');
    });
  }

  private revealAnchor_() {
    if (!this.isConnected || this.element_('feature-content').inert) return;
    if (this.mode === 'privacy') {
      this.showFingerprintHint_ = location.hash === '#fingerprint';
      this.focusFrame_();
    } else if (this.mode === 'ai' && (!this.assistantRuntime_ || location.hash === '#enable')) {
      this.focusFrame_();
    } else if (this.mode === 'ai' && location.hash === '#api-key') {
      this.focusServiceKey_?.();
    } else if (this.mode === 'ai' && location.hash === '#vision') {
      const panel = this.element_<HTMLDetailsElement>('vision-panel');
      if (!panel.hidden) {
        panel.open = true;
        panel.scrollIntoView({block: 'nearest'});
      }
    } else if (this.mode === 'downloads') {
      this.checkedRoot_().querySelector('settings-downloads-page')?.focusPreference();
    } else if (this.mode === 'reading') {
      const fragment = new URLSearchParams(location.hash.slice(1));
      const params = new URLSearchParams(location.search);
      const site = fragment.get('site') || fragment.get('origin') || fragment.get('markdown') ||
          params.get('site') || params.get('origin');
      if (site || location.hash === '#markdown' || location.hash === '#markdown-sites') {
        const filter = this.input_('markdown-search');
        filter.value = site?.slice(0, 512) || '';
        this.renderMarkdownSites_();
        filter.focus();
        filter.scrollIntoView({block: 'center'});
      }
    } else if (this.mode === 'scripts') {
      const options = new URLSearchParams(location.hash.slice(1));
      if (!options.has('ai-write') && options.get('writer') !== 'ai') return;
      const editor = this.element_('editor');
      // 已在编辑的脚本不重新初始化。仅在从列表新建时采用明确指定的目标标签。
      if (editor.hidden) {
        if (options.has('tab')) {
          const tabs = this.element_<HTMLSelectElement>('tabs');
          const id = options.get('tab');
          tabs.value = id && [...tabs.options].some(option => option.value === id) ? id : '';
          tabs.dispatchEvent(new Event('change'));
        }
        this.element_('new-ai').click();
      }
      if (!editor.hidden) {
        this.element_<HTMLDetailsElement>('ai-editor').open = true;
        const goal = this.element_('goal');
        goal.focus({preventScroll: true});
        goal.scrollIntoView({block: 'center'});
      }
    }
  }

  private async initialize_(signal: AbortSignal) {
    const i18nModule = await import('/' + 'aegis/enhancements_shared/i18n.js');
    void i18nModule;
    if (signal.aborted) return;
    const i18n = (globalThis as unknown as {AegisI18n: {t: (value: string) => string, translate: (root: ShadowRoot) => void, setLocale: (value: string) => void}}).AegisI18n;
    i18n.setLocale(loadTimeData.getString('aegisLocale'));
    this.translate_ = i18n.t;
    i18n.translate(this.checkedRoot_());
    if (this.mode === 'ai' && this.assistantRuntime_) {
      const root = this.checkedRoot_();
      const panel = this.element_<HTMLDetailsElement>('vision-panel');
      let stopVision: (() => void)|undefined;
      const stopModels = initializeAssistantModels(root,
          value => sendWithPromise('aegisAssistantModels', value),
          value => { this.formDirty_ = value; }, () => {
            if (signal.aborted || stopVision) return;
            panel.hidden = false;
            stopVision = initializeAssistantVision(root,
                value => sendWithPromise('aegisAssistantModels', value), () => {
                  panel.hidden = true;
                  this.element_('vision-unavailable').hidden = location.hash !== '#vision';
                }, text);
            if (location.hash === '#vision') {
              panel.open = true;
              panel.scrollIntoView({block: 'nearest'});
            }
          }, text);
      this.focusServiceKey_ = stopModels.focusKey;
      this.cleanup_ = () => { stopModels(); stopVision?.(); };
    } else if (this.mode === 'scripts' || this.mode === 'proxy') {
      // 路由卸载会撤销事件订阅、轮询和过期回包，返回时重新读取本次会话。
      if (this.mode === 'scripts') {
        const scripts = await import('/' + 'aegis/enhancements.js');
        if (!signal.aborted) await scripts.initializeEnhancements(this.element_('enhancement-root'), signal);
      } else {
        const proxy = await import('/' + 'aegis/proxy.js');
        if (!signal.aborted) await proxy.initializeProxy(this.element_('proxy-root'), signal,
            (required: boolean) => { this.needsSignin_ = required; },
            loadTimeData.getString('aegisLocale'));
      }
    } else if (this.mode === 'gestures') {
      const module = await import('/' + 'aegis/gestures.js');
      if (signal.aborted) return;
      await new Promise<void>(resolve => {
        this.cleanup_ = module.initializeGestures(this.shadowRoot, resolve);
      });
    } else if (this.mode === 'reading' || this.mode === 'enhancements') {
      const controls = [...this.element_('feature-content').querySelectorAll<HTMLInputElement>('input, select, button')];
      controls.forEach(control => control.disabled = true);
      try {
        // 首次读取允许随时离页，只有写入操作启用保存中的导航保护。
        const state = await sendWithPromise<State>('aegisEnhancements', {op: 'state'});
        if (signal.aborted) return;
        if (state.error) throw Error(state.error);
        this.state_ = state;
        if (this.mode === 'reading') this.initializeReading_();
        else this.initializeRules_();
        this.message_('');
      } finally {
        if (!signal.aborted) controls.forEach(control => control.disabled = false);
      }
    }
  }
  private status_(id: string, text: string) { this.element_(id).textContent = this.translate_(text); }
  private input_(id: string): HTMLInputElement { return this.element_<HTMLInputElement>(id); }
  private button_(label: string, action: (button: HTMLButtonElement) => Promise<void>|void) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = this.translate_(label);
    button.onclick = async () => {
      button.disabled = true;
      try { await action(button); } catch (error) { this.message_(String(error)); }
      finally { button.disabled = false; }
    };
    return button;
  }
  private source_(value: string): string {
    let url: URL;
    try { url = new URL(value); } catch { throw Error(this.translate_('请输入完整网站地址，例如 https://example.com。')); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error(this.translate_('仅支持不含账号密码的 HTTP/HTTPS 网站。'));
    return url.origin;
  }
  private initializeReading_() {
    const prefs = this.state_.readingPreferences || defaultReading;
    for (const [key, value] of [['theme', prefs.theme], ['family', prefs.family], ['font', prefs.font], ['spacing', prefs.spacing], ['width', prefs.width]] as const) {
      const control = this.input_('reading-' + key); control.value = String(value);
      control.onchange = () => { this.previewReading_(); void this.saveReading_(); };
    }
    this.element_('preview-link').onclick = event => { event.preventDefault(); };
    this.element_('reading-retry').onclick = () => void this.saveReading_();
    this.element_('reading-reset').onclick = () => {
      for (const [key, value] of Object.entries(defaultReading)) this.input_('reading-' + key).value = String(value);
      this.previewReading_(); void this.saveReading_();
    };
    this.element_('markdown-add').onclick = () => { this.element_('markdown-form').hidden = false; this.input_('markdown-origin').focus(); };
    this.element_('markdown-cancel').onclick = () => { this.element_('markdown-form').hidden = true; this.formDirty_ = false; };
    this.input_('markdown-origin').oninput = () => {
      this.formDirty_ = true;
      try { this.status_('markdown-scope', this.source_(this.input_('markdown-origin').value)); } catch { this.status_('markdown-scope', '路径不参与匹配，子域名需分别添加。'); }
    };
    this.input_('markdown-search').oninput = () => { this.renderMarkdownSites_(); };
    this.element_<HTMLFormElement>('markdown-form').onsubmit = event => {
      event.preventDefault(); void this.addMarkdownSite_();
    };
    this.previewReading_(); this.renderMarkdownSites_();
  }
  private previewReading_() {
    const preview = this.element_('reading-preview');
    const theme = this.input_('reading-theme').value;
    preview.style.colorScheme = theme === 'system' ? 'light dark' : theme;
    preview.style.background = theme === 'dark' ? '#202124' : theme === 'light' ? '#ffffff' : 'light-dark(#ffffff, #202124)';
    preview.style.color = theme === 'dark' ? '#e8eaed' : theme === 'light' ? '#202124' : 'light-dark(#202124, #e8eaed)';
    preview.style.fontFamily = this.input_('reading-family').value === 'serif' ? 'Georgia, "Noto Serif CJK SC", serif' : 'system-ui, sans-serif';
    const font = Number(this.input_('reading-font').value);
    if (font >= 12 && font <= 28) preview.style.fontSize = font + 'px';
    preview.style.lineHeight = String(Number(this.input_('reading-spacing').value) / 100);
    // 样文按可用宽度等比例呈现宽／标准／窄的差异。
    preview.style.maxWidth = ({'680': '75%', '820': '88%', '1100': '100%'} as Record<string, string>)[this.input_('reading-width').value] || '100%';
  }
  private async saveReading_() {
    const sequence = ++this.readingSequence_;
    this.readingDirty_ = true;
    const read = (key: string) => this.input_('reading-' + key).value;
    const preferences = {theme: read('theme'), family: read('family'), font: Number(read('font')), spacing: Number(read('spacing')), width: Number(read('width'))};
    if (!Number.isInteger(preferences.font) || preferences.font < 12 || preferences.font > 28) {
      this.status_('reading-status', '字号必须是 12–28 之间的整数；尚未保存。'); return;
    }
    this.status_('reading-status', '正在保存…'); this.element_('reading-retry').hidden = true;
    this.readingSave_ = this.readingSave_.then(async () => {
      try {
        this.state_ = await this.request_({op: 'reading-preferences', preferences, expected: this.state_.readingPreferences || null});
        if (sequence === this.readingSequence_) { this.readingDirty_ = false; this.status_('reading-status', '已保存，新打开的文档使用此外观。'); }
      } catch (error) {
        if (sequence === this.readingSequence_) { this.status_('reading-status', String(error)); this.element_('reading-retry').hidden = false; }
      }
    });
    await this.readingSave_;
  }
  private async addMarkdownSite_() {
    const form = this.element_<HTMLFormElement>('markdown-form');
    if (!form.reportValidity()) return;
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (!button) throw Error('缺少阅读设置保存按钮');
    button.disabled = true; this.input_('markdown-origin').disabled = true;
    try {
      const origin = this.source_(this.input_('markdown-origin').value);
      const expected = new Map(Object.entries(this.state_.markdownSites || {})).get(origin) ?? null;
      this.state_ = await this.request_({op: 'markdown-site', origin, enabled: true, expected});
      this.formDirty_ = false; form.hidden = true; this.input_('markdown-origin').value = '';
      this.input_('markdown-search').value = ''; this.renderMarkdownSites_();
      this.status_('markdown-status', '已保存，下次访问 Markdown 原文时生效。');
    } catch (error) { this.status_('markdown-error', String(error)); }
    finally { button.disabled = false; this.input_('markdown-origin').disabled = false; }
  }
  private renderMarkdownSites_() {
    const list = this.element_('markdown-sites'); list.replaceChildren();
    const query = this.input_('markdown-search').value.trim().toLocaleLowerCase();
    for (const [origin, enabled] of Object.entries(this.state_.markdownSites || {})) {
      if (!origin.toLocaleLowerCase().includes(query)) continue;
      const row = document.createElement('div'); row.className = 'managed-row';
      const title = document.createElement('span'); title.textContent = origin;
      const toggle = this.savedSwitch_(enabled, this.translate_('自动预览') + ' ' + origin, async checked => {
        this.state_ = await this.request_({op: 'markdown-site', origin, enabled: checked, expected: enabled});
        this.status_('markdown-status', '已保存，下次访问 Markdown 原文时生效。'); this.renderMarkdownSites_();
      }, error => this.status_('markdown-status', error));
      const remove = this.button_('移除', async () => {
        if (!confirm(this.translate_('移除这个网站的自动预览记录？') + '\n' + origin)) return;
        this.state_ = await this.request_({op: 'markdown-site-remove', origin, expected: enabled});
        this.renderMarkdownSites_(); this.status_('markdown-status', '网站预览记录已移除。');
      });
      row.append(title, toggle, remove); list.append(row);
    }
    if (!list.childElementCount) list.textContent = this.translate_(query ? '没有匹配的网站。' : '尚未添加网站。点击“添加网站”开启 Markdown 自动预览。');
  }
  private initializeRules_() {
    const tabs = this.element_<HTMLSelectElement>('rule-tab');
    for (const tab of this.state_.tabs || []) {
      if (!URL.canParse(tab.url)) continue;
      const option = document.createElement('option'); option.value = tab.url;
      option.textContent = (tab.title || tab.url).slice(0, 80) + ' · ' + new URL(tab.url).host; tabs.append(option);
    }
    tabs.onchange = () => { if (!tabs.value) return; this.input_('rule-origin').value = tabs.value; this.formDirty_ = true; this.ruleScope_(); };
    this.element_('rule-new').onclick = () => { this.editRule_(null); };
    this.element_('rule-cancel').onclick = () => { this.element_('rule-editor').hidden = true; this.formDirty_ = false; };
    this.input_('rule-search').oninput = () => { this.renderRules_(); };
    this.element_('rule-editor').oninput = () => {
      this.formDirty_ = true;
      this.ruleScope_();
    };
    this.element_<HTMLFormElement>('rule-editor').onsubmit = event => { event.preventDefault(); void this.saveRule_(); };
    this.renderRules_();
  }
  private openRuleTab_() {
    // 片段只接受本资料中仍打开的标签标识，不把传入的文字直接当作网址。
    const ids = new URLSearchParams(location.hash.slice(1)).getAll('tab');
    if (this.formDirty_ || ids.length !== 1 || !ids[0]) return;
    const tab = this.state_.tabs?.find(item => item.id === ids[0]);
    if (!tab) return;
    let origin: string;
    try { origin = this.source_(tab.url); } catch { return; }
    const rule = this.state_.sites?.find(item => item.origin === origin) || null;
    this.editRule_(rule);
    this.element_<HTMLSelectElement>('rule-tab').value = tab.url;
    if (!rule) {
      this.input_('rule-origin').value = origin;
      this.ruleScope_();
    }
  }
  private ruleScope_() {
    this.element_('rule-inherited').hidden = true;
    try {
      const origin = this.source_(this.input_('rule-origin').value), url = new URL(origin);
      const inherited = (this.state_.sites || []).filter(rule => {
        const parent = new URL(rule.origin);
        return rule.subdomains && !rule.disabled && parent.protocol === url.protocol && parent.port === url.port && url.hostname.endsWith('.' + parent.hostname);
      }).sort((a, b) => b.origin.length - a.origin.length).at(0);
      this.status_('rule-scope', origin);
      if (inherited && !this.state_.sites?.some(rule => rule.origin === origin)) {
        this.element_('rule-scope').append(' · ' + this.translate_('当前继承自：') + inherited.origin + this.translate_('；保存后将建立当前网站的独立规则。'));
        this.element_('rule-inherited').hidden = false;
        this.element_('rule-inherited').onclick = () => { this.editRule_(inherited); };
      }
    } catch { this.status_('rule-scope', '保存前请检查完整网站地址。'); }
  }
  private editRule_(rule: SiteRule|null) {
    if (this.formDirty_ && !confirm(this.translate_('放弃尚未保存的网站规则修改？'))) return;
    this.editingRule_ = rule; this.formDirty_ = false;
    this.element_('rule-editor').hidden = false;
    this.status_('rule-title', rule ? '编辑网站规则' : '添加网站');
    this.status_('rule-error', ''); this.status_('rule-scope', rule?.origin || '路径不参与匹配。');
    this.input_('rule-origin').value = rule?.origin || '';
    this.input_('rule-origin').readOnly = !!rule;
    this.element_<HTMLSelectElement>('rule-tab').disabled = !!rule;
    this.element_<HTMLSelectElement>('rule-tab').value = '';
    this.element_('rule-inherited').hidden = true;
    for (const [key, value] of [['menu', rule?.menu], ['copy', rule?.copy], ['debug', rule?.debug], ['subdomains', rule?.subdomains], ['disabled', rule?.disabled]] as const) this.input_('rule-' + key).checked = value || false;
    this.input_('rule-origin').focus();
  }
  private async saveRule_() {
    if (!this.element_<HTMLFormElement>('rule-editor').reportValidity()) return;
    const controls = [...this.element_('rule-editor').querySelectorAll<HTMLInputElement>('input, select, button')];
    controls.forEach(control => control.disabled = true);
    try {
      const rule: SiteRule = {
        origin: this.source_(this.input_('rule-origin').value),
        menu: this.input_('rule-menu').checked, copy: this.input_('rule-copy').checked,
        debug: this.input_('rule-debug').checked, subdomains: this.input_('rule-subdomains').checked,
        disabled: this.input_('rule-disabled').checked,
      };
      const old = this.state_.sites?.find(item => item.origin === rule.origin) || null;
      if (!this.editingRule_ && old) { this.formDirty_ = false; this.editRule_(old); this.status_('rule-error', '此网站已存在，请编辑原规则。'); return; }
      this.state_ = await this.request_({op: 'site-save', rule, expected: this.editingRule_});
      this.formDirty_ = false; this.element_('rule-editor').hidden = true; this.renderRules_();
      this.message_(this.translate_('已保存，重新加载对应网页后生效。'));
    } catch (error) { this.status_('rule-error', String(error)); }
    finally { controls.forEach(control => control.disabled = false); this.element_<HTMLSelectElement>('rule-tab').disabled = !!this.editingRule_; }
  }
  private renderRules_() {
    const list = this.element_('rules'); list.replaceChildren();
    // 最后一条规则删除后清除旧筛选；搜索无结果时仍保留输入框。
    const sites = this.state_.sites || [];
    const search = this.input_('rule-search');
    this.element_('rule-filters').hidden = sites.length === 0;
    if (!sites.length) search.value = '';
    const query = search.value.trim().toLocaleLowerCase();
    for (const rule of sites) {
      if (!rule.origin.toLocaleLowerCase().includes(query)) continue;
      const row = document.createElement('div'); row.className = 'managed-row';
      const title = document.createElement('span'); title.textContent = rule.origin;
      const detail = document.createElement('small');
      const labels = rule.disabled ? ['已停用'] : [rule.menu ? '恢复右键' : '', rule.copy ? '选取和复制' : '', rule.debug ? '调试兼容' : '', rule.subdomains ? '含子域名' : ''].filter(Boolean);
      detail.textContent = labels.map(value => this.translate_(value)).join(' · ') || this.translate_('未启用增强选项'); title.append(detail);
      const toggle = this.savedSwitch_(!rule.disabled, this.translate_('网站规则') + ' ' + rule.origin, async checked => {
        this.state_ = await this.request_({op: 'site-save', rule: {...rule, disabled: !checked}, expected: rule});
        this.renderRules_(); this.message_(this.translate_('已保存，重新加载对应网页后生效。'));
      }, error => this.message_(error));
      row.append(title, toggle, this.button_('编辑', () => { this.editRule_(rule); }), this.button_('移除', async () => {
        if (!confirm(this.translate_('移除此网站规则？不会删除用户脚本，也不会刷新网页。') + '\n' + rule.origin)) return;
        this.state_ = await this.request_({op: 'site-remove', origin: rule.origin, expected: rule}); this.renderRules_();
      }));
      list.append(row);
    }
    list.classList.toggle('settings-empty', !list.childElementCount);
    if (!list.childElementCount) list.textContent = this.translate_(query ? '没有匹配的网站。' : '尚未添加网站规则');
  }
  /** 每个网站单独保存开关。保存期间禁止重复提交，冲突或失败时显示先前读回的状态。 */
  private savedSwitch_(saved: boolean, label: string, save: (checked: boolean) => Promise<void>,
      showError: (message: string) => void): HTMLInputElement {
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-label', label);
    toggle.checked = saved;
    toggle.onchange = async () => {
      toggle.disabled = true;
      try { await save(toggle.checked); }
      catch (error) { toggle.checked = saved; showError(String(error)); }
      finally { toggle.disabled = false; }
    };
    return toggle;
  }

}
customElements.define(SettingsAegisPageElement.is, SettingsAegisPageElement);
