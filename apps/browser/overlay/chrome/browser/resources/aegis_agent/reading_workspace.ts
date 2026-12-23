// Copyright 2026 GCSA
// 只渲染原生返回的文本；网页内容不得作为 HTML 或操作指令执行。
import {loadTimeData} from '//resources/js/load_time_data.js';
import type {BrowserProxy} from './browser_proxy.js';
import {LocalAiClient} from './local_ai_client.js';
import {LanguagePacks, packText} from './language_packs.js';

interface ReadingRecord {
  id: string; url: string; title: string; kind: string; page: number;
  text: string; note: string; quote: string; group: string;
  paragraphs: string[]; translation: string[]; language: string;
  archived: boolean; created: string; readPage?: boolean;
}
interface ReadingState {
  method?: string; translated?: boolean; limited?: boolean;
  reading?: Array<[string, string]>;
  aiBlocked?: 'forms'|'protected'|'length'|'settings';
  records?: ReadingRecord[]; revision?: string;
  tabsTruncated?: boolean;
  tabs?: Array<{id: number, title: string, url: string, current?: boolean, pdf?: boolean}>;
  draft?: ReadingRecord; canTranslate?: boolean;
  destination?: string; model?: string;
  minimEnabled?: boolean; phishlangEnabled?: boolean;
  researchParagraphs?: string[];
}
const label = (key: string) => loadTimeData.getString('reading' + key);
function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById('reading-' + id) as T;
}
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = ''):
    HTMLElementTagNameMap[K] {
  const result = document.createElement(tag);
  if (tag === 'select') result.className = 'aegis-select';
  result.textContent = text;
  return result;
}
export function matchesReading(record: ReadingRecord, query: string): boolean {
  // 上限为 128 条，不建立额外的明文索引。
  return [record.title, record.url, record.text, record.note, record.quote,
          record.group, ...record.translation].join('\n').toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase());
}
export function translationWarnings(source: string, translation: string): string[] {
  // 只提示可疑差异，不判断译文正确性，也不按规则改写数字或单位。
  const normalize = (text: string) => text.normalize('NFKC').replaceAll('−', '-');
  const numbers = (text: string) => (normalize(text).match(
      /(?<!\d)[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][+-]?\d+)?/gu) || [])
      .map(value => value.replaceAll(',', '').replace(/^\+/, '')
          .replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')).sort().join('|');
  const warnings = [];
  if (numbers(source) !== numbers(translation)) warnings.push('NumberWarning');
  const units = [
    /%|\bpercent\b|百分之/iu,
    /\b(?:CNY|RMB|yuan)\b|人民币|人民幣|\d\s*元/iu,
    /\$|\b(?:USD|dollars?)\b|美元/iu,
    /€|\b(?:EUR|euros?)\b|欧元|歐元/iu,
    /°\s*C\b|摄氏|攝氏|\bcelsius\b/iu,
    /°\s*F\b|华氏|華氏|\bfahrenheit\b/iu,
    // B 与 b 含义不同，数据容量标记保留大小写。
    /\bGB\b|\d\s*GB\b/u, /\bMB\b|\d\s*MB\b/u, /\bKB\b|\d\s*KB\b/u,
    /\bGb\b|\d\s*Gb\b/u, /\bMb\b|\d\s*Mb\b/u, /\bKb\b|\d\s*Kb\b/u,
    /\bkg\b|\d\s*kg\b|千克|公斤/iu,
    /\bcm\b|\d\s*cm\b|厘米|公分|\bcentimet(?:er|re)s?\b/iu,
    /\bmm\b|\d\s*mm\b|毫米|\bmillimet(?:er|re)s?\b/iu,
    /\bmL\b|\d\s*mL\b|毫升|\bmillilit(?:er|re)s?\b/iu,
    /\bkm\/h\b|每小时\s*\d*\s*(?:公里|千米)|千米\/小时/iu,
    /\bfps\b|frames? per second|帧每秒|幀每秒|每秒\s*\d*\s*[帧幀]/iu,
  ];
  if (/\d/u.test(source + translation) && units.some(unit =>
      unit.test(normalize(source)) !== unit.test(normalize(translation)))) warnings.push('UnitWarning');
  // 两个字段都不超过 12 时，不替用户决定月/日顺序。
  if (/\b(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|1[0-2])\/\d{4}\b/u.test(normalize(source))) {
    warnings.push('DateWarning');
  }
  return warnings;
}
// 只在英译简中且年龄关系唯一时消除“以下”歧义。遇到范围、否定或数字不符保留译文。
function clarifyChildAge(source: string, text: string): string {
  const age = source.match(/(?:^|[.!?]\s+)(?:children|kids)\s+under\s+([1-9]\d?)(?=\s+(?:enter|travel|ride|stay|pay|receive|get|visit|eat|can|may|are)\b)/i);
  if (!age || /\b(?:no|not|never|unless|except|without|exclude\w*|only|or|nor|between)\b|n['’]t\b/i.test(source) ||
      /[不未禁非除無无限]|以下含|及以下/.test(text)) return text;
  const numbers = source.replace(/[$£€¥]\s*\d+[.,]\d+|[$£€¥]\s*\d+/g, '').match(/\d+/g);
  if (numbers?.length !== 1 || numbers[0] !== age[1] ||
      text.match(/[岁歲]/g)?.length !== 1) return text;
  const boundary = /(^|[。！？；，]\s*)([1-9]\d?)\s*岁\s*以下的?(?=儿童|孩子|孩童|小童)/u;
  const match = text.match(boundary);
  if (!match || match[2] !== age[1]) return text;
  return text.replace(boundary, '$1未满$2岁的');
}

// 仅处理线下导览中的明确设施名。文件、网络和否定语境沿用原译。
function clarifyAccessibleRoute(source: string, translated: string): string {
  if (!/\b(?:entrance|museum|visitors?|lifts?|elevators?|wheelchairs?|restrooms?|exhibit|audio guide)\b/i.test(source) ||
      /\b(?:no|not|never|without|except|server|network|online|website|download|file|login)\b|n['’]t\b/i.test(source)) {
    return translated;
  }
  if (/\baccessible route maps?\b/i.test(source)) {
    translated = translated.replace(/可(?:访问|进入)的?路线图/g, '无障碍路线图');
  }
  if (/\baccessible exits?\b/i.test(source)) {
    translated = translated.replace(/可(?:访问|进入)的?出口/g, '无障碍出口');
  }
  return translated;
}

function localTranslation(direction: string, source: string, text: string): string {
  return direction === 'en-zh' ? clarifyAccessibleRoute(source, clarifyChildAge(source, text)) : text;
}

export class ReadingWorkspace {
  private records: ReadingRecord[] = [];
  private revision = '';
  private selected = new Set<number>();
  private busy = false;
  private destination = '';
  private model = '';
  private current = 0;
  private pdf = new Set<number>();
  private canTranslate = false;
  private local = new LocalAiClient();
  private localBusy = false;
  private settingsLoaded = false;
  private minimEnabled = false;
  private phishlangEnabled = false;
  private packs: LanguagePacks;
  private edits = new Map<string, Record<string, string>>();
  private localDirections = new Map<string, string>();
  constructor(private proxy: BrowserProxy) {
    // 侧栏不能直接导航到内部页面。仅传递工具标识，地址由浏览器决定。
    const tools: Record<string, string> = {
      '#aegis-settings-link, #setup-action': 'ai', '#script-draft-link': 'scripts',
      '#enhancement-link': 'enhancements', '#markdown-link': 'markdown',
      '.reading-experiment-link': 'reading',
    };
    for (const [selector, tool] of Object.entries(tools)) {
      for (const link of document.querySelectorAll<HTMLAnchorElement>(selector)) {
        link.onclick = event => {
          event.preventDefault();
          void this.proxy.handler.readingCommand(JSON.stringify({op: 'open_tool', tool}));
        };
      }
    }
    this.packs = new LanguagePacks(element('language-packs'), routes => {
      for (const status of document.querySelectorAll<HTMLElement>('[data-missing-route]')) {
        if (routes.has(status.dataset['missingRoute'] || '')) {
          status.textContent = '';
          delete status.dataset['missingRoute'];
        }
      }
    });
    void this.describeExperiments();
    const newTab = element('new-tab');
    newTab.textContent = packText('在新标签页打开阅读库', 'Open library in a new tab', '在新分頁開啟閱讀庫');
    newTab.hidden = loadTimeData.getBoolean('isAndroid');
    newTab.onclick = () => {
      void this.proxy.handler.readingCommand(JSON.stringify({op: 'open_tool', tool: 'reading', newTab: true}));
    };
    element('tools').textContent = packText('分屏与标签管理', 'Split view and tabs', '分割畫面與分頁管理');
    element('filter-title').textContent = packText('搜索与筛选', 'Search and filter', '搜尋與篩選');
    if (document.body.classList.contains('central-settings')) {
      element<HTMLDetailsElement>('manage').open = false;
      element<HTMLDetailsElement>('filter').open = false;
      element('recent').hidden = false;
      element('recent').textContent = packText('最近阅读', 'Recently read', '最近閱讀');
      const file = element<HTMLButtonElement>('file');
      file.hidden = false;
      file.textContent = packText('打开文件', 'Open file', '開啟檔案');
      file.onclick = async () => {
        const response = await this.proxy.handler.readingCommand(JSON.stringify({op: 'open_tool', tool: 'file'}));
        element('status').textContent = response.error ? label('Error') :
            packText('打开后回到这里，刷新并选中该文件。', 'Return here after opening the file. Refresh and select it.',
                     '開啟後回到這裡，重新整理並選取該檔案。');
      };
    }
    element('refresh').addEventListener('click', () => void this.refresh());
    element('search').addEventListener('input', () => this.renderRecords());
    element('archived').addEventListener('change', () => this.renderRecords());
    element('notes-label').textContent = packText('仅看有批注的资料', 'Annotated items only', '只看有註記的資料');
    element('notes').addEventListener('change', () => { this.renderRecords(); });
    element('group').addEventListener('input', () => this.updateButtons());
    for (const op of ['stash', 'split', 'capture', 'restore']) {
      element(op).addEventListener('click', () => {
        void this.run({op, tabs: [...this.selected], tab: [...this.selected][0],
          page: Number(element<HTMLInputElement>('page').value),
          group: element<HTMLInputElement>('group').value.trim()});
      });
    }
    element('research-settings').addEventListener('toggle', () => {
      if (element<HTMLDetailsElement>('research-settings').open) { void this.refresh(); void this.verifyExperiments(); }
    });
    for (const name of ['minim', 'phishlang']) {
      element(name).addEventListener('change', () => {
        this.local.cancel();
        void this.run({op: 'research_settings',
          minim: element<HTMLInputElement>('minim').checked,
          phishlang: element<HTMLInputElement>('phishlang').checked}).then(ok => {
            element('research-settings-status').textContent = label(ok ? 'SettingsSaved' : 'Error');
          });
      });
    }
    window.addEventListener('pagehide', () => this.local.cancel());
    this.updateButtons();
  }
  private pageLocal = new LocalAiClient();

  private methodPicker(settings: boolean) {
    const select = node('select');
    const title = settings ?
        packText('默认网页翻译方式', 'Default page translation', '預設網頁翻譯方式') :
        packText('翻译方式', 'Translation method', '翻譯方式');
    select.setAttribute('aria-label', title);
    const methods: Record<string, string> = {
      local: label('LocalTranslate'), model: label('Translate'),
      google: packText('Google 翻译', 'Google Translate', 'Google 翻譯'),
    };
    if (settings) methods['ask'] = packText('每次询问', 'Ask every time', '每次詢問');
    for (const [value, name] of Object.entries(methods)) {
      const option = node('option', name);
      option.value = value;
      select.append(option);
    }
    return select;
  }

  async initializePageMethod() {
    const picker = this.methodPicker(true);
    const row = node('label', picker.getAttribute('aria-label') || '');
    const status = node('span');
    status.setAttribute('role', 'status');
    row.append(picker, status);
    element('language-packs').before(row);
    const update = async (method?: string) => {
      picker.disabled = true;
      try {
        const reply = await this.proxy.handler.readingCommand(
            JSON.stringify({op: 'page_method', method}));
        if (reply.error) throw Error(reply.error);
        picker.value = JSON.parse(reply.result).method;
        status.textContent = method ? packText('已保存', 'Saved', '已儲存') : '';
      } catch {
        status.textContent = label('Error');
      } finally {
        picker.disabled = false;
      }
    };
    picker.onchange = () => void update(picker.value);
    await update();
  }

  private async pageCommand(request: Record<string, unknown>): Promise<ReadingState> {
    const reply = await this.proxy.handler.readingCommand('page:' + JSON.stringify(request));
    if (reply.error) throw Error(reply.error);
    return JSON.parse(reply.result);
  }

  // 单次输入沿用阅读语言包的上限。所有批次完成且文档仍匹配才一起应用。
  private async translateNodes(lines: string[], direction: string, status: HTMLElement) {
    const result: string[] = [];
    const encoder = new TextEncoder();
    while (result.length < lines.length) {
      const paragraphs: string[] = [];
      let bytes = 0;
      for (const line of lines.slice(result.length, result.length + 128)) {
        bytes += encoder.encode(line).length + 1;
        if (bytes > 32768) break;
        paragraphs.push(line);
      }
      if (!paragraphs.length) throw Error('invalid_input');
      const batch = await this.pageLocal.run({op: 'translate', direction, paragraphs},
          progress => { this.localProgress(status, progress); });
      if (batch.translations?.length !== paragraphs.length) throw Error('invalid_result');
      result.push(...batch.translations.map((text, index) =>
          localTranslation(direction, paragraphs.at(index) ?? '', text)));
    }
    return result;
  }

  async showPageTranslation(active: boolean) {
    this.pageLocal.cancel();
    document.getElementById('page-translation')?.remove();
    if (!active) return;
    const card = node('section');
    card.className = 'card';
    card.id = 'page-translation';
    const title = node('h2', packText('翻译网页', 'Translate page', '翻譯網頁'));
    const close = node('button', document.body.classList.contains('reading-workspace-only') ?
        packText('返回阅读库', 'Back to library', '返回閱讀庫') :
        packText('返回助手', 'Back to assistant', '返回助手'));
    let awaitingModel = false;
    close.onclick = () => {
      this.pageLocal.cancel();
      card.remove();
      if (awaitingModel) {
        const message = node('p', packText('已关闭翻译，模型服务可能已收到请求。',
            'Closed. The model service may have received your request.',
            '已關閉翻譯，模型服務可能已收到請求。'));
        message.setAttribute('role', 'status');
        message.className = 'translation-dismissed';
        document.querySelector('.translation-dismissed')?.remove();
        document.body.append(message);
        window.setTimeout(() => { message.remove(); }, 6500);
      }
    };
    const heading = node('div');
    heading.className = 'section-heading';
    heading.append(title, close);
    const status = node('p', label('Busy'));
    status.setAttribute('role', 'status');
    const choices = node('div');
    card.append(heading, choices, status);
    const main = document.querySelector('main');
    if (!main) return;
    main.prepend(card);
    card.scrollIntoView({block: 'start'});
    try {
      const state = await this.pageCommand({op: 'capture'});
      const record = state.draft;
      if (!record || !card.isConnected) throw Error('tabs_changed');
      const id = record.id;
      const host = node('p', new URL(record.url).host);
      host.className = 'help';
      heading.after(host);
      const translatedTitle = title.textContent;
      const offerRestore = (openReader = false) => {
        title.textContent = translatedTitle;
        status.textContent = packText('已在原网页显示译文。', 'The translation is on the page.', '已在原網頁顯示譯文。');
        const restore = node('button', packText('显示原文', 'Show original', '顯示原文'));
        restore.setAttribute('aria-pressed', 'false');
        restore.onclick = async () => {
          restore.disabled = true;
          try {
            await this.pageCommand({op: 'restore', id});
            choices.replaceChildren();
            status.textContent = packText('已恢复原文。', 'Original restored.', '已還原原文。');
          } catch {
            status.textContent = label('TextUnavailable');
          }
        };
        const read = node('button', packText('阅读此页', 'Read this page', '閱讀此頁'));
        const compare = node('button', packText('对照原文', 'Compare original', '對照原文'));
        compare.className = 'primary';
        const readText = async (originalFirst: boolean) => {
          read.disabled = compare.disabled = true;
          try {
            // 复用本次翻译的原文与译文。核对当前文档后只在本机切换，不改动网页或阅读库。
            const {reading} = await this.pageCommand({op: 'read', id});
            if (!read.isConnected) return;
            if (!reading?.length) throw Error('tabs_changed');
            const toggle = node('button');
            const back = node('button', packText('返回翻译', 'Back to translation', '返回翻譯'));
            const article = node('article');
            article.dir = 'auto';
            article.tabIndex = 0;
            let original = originalFirst;
            const renderText = () => {
              const position = article.scrollTop / Math.max(1, article.scrollHeight - article.clientHeight);
              toggle.textContent = original ? packText('查看译文', 'View translation', '查看譯文') :
                  packText('查看原文', 'View original', '查看原文');
              article.replaceChildren(...reading.map(pair => node('p', pair[original ? 0 : 1])));
              article.scrollTop = position * (article.scrollHeight - article.clientHeight);
            };
            toggle.onclick = () => { original = !original; renderText(); };
            back.onclick = () => { offerRestore(); };
            title.textContent = originalFirst ? compare.textContent : read.textContent;
            choices.replaceChildren(toggle, back, article);
            status.textContent = '';
            renderText();
            article.focus();
          } catch {
            status.textContent = label('TextUnavailable');
            read.disabled = compare.disabled = false;
          }
        };
        read.onclick = () => { void readText(false); };
        compare.onclick = () => { void readText(true); };
        const library = node('button', packText('打开阅读库', 'Open reading library', '開啟閱讀庫'));
        library.onclick = async () => {
          try {
            const input = document.querySelector<HTMLTextAreaElement>('#question-input');
            const goal = document.querySelector<HTMLTextAreaElement>('#goal');
            const keepDraft = Boolean(input?.value || goal?.value);
            await this.pageCommand({op: 'open_tool', tool: 'reading', id, closeEmpty: !keepDraft});
            if (keepDraft) {
              card.remove();
              const notice = document.getElementById('question-notice');
              if (notice) notice.textContent = packText('已保留草稿，请重新选择来源。',
                  'Draft saved. Select a source again.', '已保留草稿，請重新選擇來源。');
            }
          } catch {
            status.textContent = label('Error');
          }
        };
        choices.replaceChildren(compare, read, restore, library);
        if (openReader) void readText(false);
        card.scrollIntoView({block: 'nearest'});
      };
      if (state.translated) { offerRestore(record.readPage); return; }
      if (state.limited) host.append(packText(' · 仅翻译页面前段', ' · First part only', ' · 僅翻譯頁面前段'));
      const picker = this.methodPicker(false);
      // “每次询问”只在设置中出现。翻译卡不预选，等用户选择一种翻译方式。
      picker.value = state.method || 'local';
      const direction = node('select');
      direction.setAttribute('aria-label', label('Direction'));
      const target = node('select');
      target.setAttribute('aria-label', label('Language'));
      for (const [value, text] of Object.entries({'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English'})) {
        const option = node('option', text); option.value = value; target.append(option);
      }
      const field = (select: HTMLSelectElement) => {
        const row = node('label', select.getAttribute('aria-label') || '');
        row.append(select);
        return row;
      };
      const localDirection = field(direction);
      localDirection.append(node('small', packText('在本机处理，不发送网页正文。',
          'Processed on this device. No page text is sent.', '在本機處理，不傳送網頁正文。')));
      const modelTarget = field(target);
      const preview = node('p', record.text);
      preview.className = 'translation-preview';
      const count = record.paragraphs.length;
      const consent = node('label', packText(
          `同意将以上 ${count} 段正文发送给 ${state.model}（${state.destination}）`,
          `Send the ${count} text segments above to ${state.model} (${state.destination})`,
          `同意將以上 ${count} 段正文傳送給 ${state.model}（${state.destination}）`));
      consent.className = 'page-consent';
      const checked = node('input'); checked.type = 'checkbox'; consent.prepend(checked);
      const start = node('button');
      start.className = 'primary';
      const cancel = node('button', label('Cancel'));
      cancel.onclick = () => { this.pageLocal.cancel(); };
      cancel.hidden = true;
      const settings = node('a', label('ManagePacks'));
      settings.href = 'chrome://settings/aegisReading';
      settings.target = '_blank';
      settings.rel = 'noopener';
      const configure = node('a', packText('打开 AI 与模型设置', 'Open AI and model settings', '開啟 AI 與模型設定'));
      configure.href = 'chrome://settings/aegisAi';
      configure.target = '_blank';
      configure.rel = 'noopener';
      const openSettings = (link: HTMLAnchorElement, tool: string) => {
        link.onclick = async event => {
          event.preventDefault();
          try {
            await this.pageCommand({op: 'open_tool', tool, id});
          } catch {
            status.textContent = label('TextUnavailable');
          }
        };
      };
      openSettings(settings, 'packs');
      openSettings(configure, 'ai');
      const explain = () => {
        switch (state.aiBlocked) {
          case 'forms':
            return packText('此页含表单、输入框或嵌入内容，AI 翻译已暂停。未发送任何内容，可改用本机翻译。',
                'This page contains a form, input or embedded frame. Nothing was sent. Try on-device translation.',
                '此頁含表單、輸入框或嵌入內容，AI 翻譯已暫停。未傳送任何內容，可改用本機翻譯。');
          case 'length':
            return packText('正文过长，未发送给 AI。可改用本机翻译。', 'Too long to send to AI. Try on-device translation.',
                '正文過長，未傳送給 AI。可改用本機翻譯。');
          case 'settings':
            return packText('请先启用 AI 并配置模型。尚未发送任何内容。', 'Enable AI and configure a model first. Nothing was sent.',
                '請先啟用 AI 並設定模型。尚未傳送任何內容。');
          default:
            return packText('此页内容受保护，未发送给 AI。可改用本机翻译。', 'Protected content was not sent to AI. Try on-device translation.',
                '此頁內容受保護，未傳送給 AI。可改用本機翻譯。');
        }
      };
      const render = () => {
        const method = picker.value;
        checked.checked = false;
        localDirection.hidden = settings.hidden = method !== 'local';
        modelTarget.hidden = preview.hidden = consent.hidden = method !== 'model' || !state.canTranslate;
        configure.hidden = method !== 'model' || state.aiBlocked !== 'settings';
        start.hidden = !method || (method === 'model' && !state.canTranslate);
        start.disabled = !method || method === 'model' || (method === 'local' && !direction.value);
        start.textContent = method === 'google' ? packText('打开 Google 翻译', 'Open Google Translate', '開啟 Google 翻譯') :
            method === 'model' ? packText('确认发送并翻译', 'Confirm and translate', '確認傳送並翻譯') :
            packText('在原网页翻译', 'Translate in place', '在原網頁翻譯');
        status.textContent = !method ? packText('请选择翻译方式', 'Choose a method', '請選擇翻譯方式') :
            method === 'model' && !state.canTranslate ? explain() : '';
      };
      checked.onchange = () => { start.disabled = !checked.checked; };
      picker.onchange = target.onchange = render;
      start.onclick = async () => {
        const method = picker.value;
        if (!method || (method === 'model' && (!checked.checked || !state.canTranslate))) return;
        start.disabled = picker.disabled = direction.disabled = target.disabled = checked.disabled = true;
        cancel.hidden = method !== 'local';
        status.textContent = label('Busy');
        try {
          if (method === 'google') {
            await this.pageCommand({op: 'google', id});
            card.remove();
            return;
          }
          awaitingModel = method === 'model';
          let translation = method === 'local' ?
              await this.translateNodes(record.paragraphs, direction.value, status) :
              (await this.pageCommand({op: 'translate', id, language: target.value,
                destination: state.destination, model: state.model})).draft?.translation;
          awaitingModel = false;
          if (!card.isConnected) return;
          if (method === 'model' && target.value === 'zh-CN') {
            translation = translation?.map((line, i) => clarifyChildAge(record.paragraphs.at(i) ?? '', line));
          }
          await this.pageCommand({op: 'apply', id, translation});
          offerRestore();
        } catch (error) {
          awaitingModel = false;
          picker.disabled = direction.disabled = target.disabled = checked.disabled = false;
          cancel.hidden = true;
          render();
          status.textContent = error instanceof Error && error.message === 'tabs_changed' ?
              packText('网页已更改，请重新选择“翻译网页”。', 'The page changed. Start again.', '網頁已變更，請重新選擇「翻譯網頁」。') :
              error instanceof Error && error.message === 'translation_unchanged' ?
              packText('译文与原文相同，网页未改动。请检查目标语言或更换翻译方式。', 'The translation matches the original. Check the target language or try another method.', '譯文與原文相同，網頁未改動。請檢查目標語言或更換翻譯方式。') :
              method === 'model' && error instanceof Error && error.message === 'translation_incomplete' ?
              packText('未能读取完整译文，已保留原文。请重试或改选其他翻译方式。',
                       'The model returned no usable translation. The page is unchanged. Try again or choose another method.',
                       '未能讀取完整譯文，已保留原文。請重試或改選其他翻譯方式。') :
              error instanceof Error && error.message === 'google_translation_unconfigured' ?
              packText('当前版本未配置 Google 翻译的 API 密钥。请改选本机翻译或 AI 翻译。',
                       'Google Translate has no API key configured. Choose on-device translation or AI translation.',
                       '目前版本未設定 Google 翻譯的 API 金鑰。請改選本機翻譯或 AI 翻譯。') :
              method === 'google' ?
              packText('Google 翻译在此页面暂不可用，请检查网络或改选其他方式。',
                       'Google Translate is unavailable on this page. Check the connection or choose another method.',
                       'Google 翻譯在此頁面暫時無法使用，請檢查網路或改選其他方式。') :
              method === 'local' ? this.localError(error) : label('TranslationUnavailable');
        }
      };
      const showOptions = async () => {
        title.textContent = translatedTitle;
        choices.replaceChildren(field(picker), localDirection, settings, modelTarget, preview,
                                consent, configure, start, cancel);
        render();
        await this.packs.fillDirections(direction, record.text);
        if (picker.value === 'local') start.disabled = !direction.value;
      };
      if (record.readPage) {
        title.textContent = packText('阅读此页', 'Read this page', '閱讀此頁');
        const article = node('article');
        article.dir = 'auto';
        article.tabIndex = 0;
        article.append(...record.paragraphs.map(line => node('p', line)));
        const translate = node('button', translatedTitle || '');
        translate.onclick = () => { void showOptions(); };
        choices.replaceChildren(translate, article);
        status.textContent = packText('临时阅读 · 未保存', 'Temporary reading · not saved', '暫時閱讀 · 未儲存');
        article.focus();
      } else {
        await showOptions();
      }
    } catch {
      status.textContent = label('TextUnavailable');
    }
  }

  private async describeExperiments() {
    element('minim-description').textContent = packText('按阅读目标评估段落的必要性与敏感性。仅提供人工参考，不删除或改写正文。', 'Scores paragraph relevance and sensitivity for a reading goal. For human review; it does not remove or rewrite text.', '依閱讀目標評估段落的必要性與敏感性。僅供人工參考，不刪除或改寫正文。');
    element('phishlang-description').textContent = packText('对提取的文字给出钓鱼风险参考。不是网页安全结论，不自动拦截页面。', 'Estimates phishing risk from extracted text. It is not a website safety verdict and never automatically blocks pages.', '對擷取的文字提供釣魚風險參考。並非網頁安全結論，不自動攔截頁面。');
    for (const link of document.querySelectorAll('.reading-experiment-link')) link.textContent = packText('前往阅读工作区手动分析', 'Open the reading workspace to analyze manually', '前往閱讀工作區手動分析');
    try {
      const response = await fetch('./local_ai/research_manifest.json');
      if (!response.ok) throw Error('unavailable');
      const manifest = await response.json() as Partial<Record<string, {bundled?: boolean}>>;
      for (const [name, resource] of [['minim', manifest['minim']], ['phishlang', manifest['phishlang']]] as const) element(name + '-resource').textContent = resource?.bundled === false ?
        packText('当前版本未包含模型资源；分发许可尚未确认，因此无法运行。开关只保存手动使用偏好，不会下载或启动分析。', 'This build does not include the model because distribution rights are unconfirmed. The toggle saves a preference only; it does not download or run analysis.', '目前版本未包含模型資源；分發許可尚未確認，因此無法執行。開關僅儲存手動使用偏好，不會下載或啟動分析。') :
        packText('模型清单已载入；手动分析时仍需校验资源。开启不会自动分析，关闭不会删除已有结果。', 'The model manifest is loaded; assets are verified when analysis is requested. Enabling does not run analysis; disabling preserves results.', '模型清單已載入；手動分析時仍需校驗資源。開啟不會自動分析，關閉不會刪除既有結果。');
    } catch { for (const name of ['minim', 'phishlang']) element(name + '-resource').textContent = packText('无法读取资源状态，请重新打开本页。', 'Cannot read resource status. Reopen this page.', '無法讀取資源狀態，請重新開啟本頁。'); }
  }
  private async verifyExperiments() {
    try {
      const response = await fetch('./local_ai/research_manifest.json');
      if (!response.ok) throw Error();
      const manifest = await response.json();
      const assetResponse = await fetch('./local_ai/asset_manifest.json');
      const assets = assetResponse.ok ? await assetResponse.json() : {files: {}};
      for (const [name, resource] of [['minim', manifest.minim], ['phishlang', manifest.phishlang]] as const) {
        if (resource?.bundled === false) continue;
        const files = name === 'minim' ? [['minim-mlp.json', manifest.minim.weights_sha256]] : [['phishlang.onnx', manifest.phishlang.onnx_sha256], ['phishlang-vocab.txt', assets.files['phishlang-vocab.txt']?.sha256]];
        element(name + '-resource').textContent = packText('正在校验本机资源…', 'Verifying local resources…', '正在校驗本機資源…');
        try {
          for (const [file, hash] of files) {
            const resource = await fetch('./local_ai/' + file); if (!resource.ok || !hash) throw Error();
            const digest = await crypto.subtle.digest('SHA-256', await resource.arrayBuffer());
            if (Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') !== hash) throw Error();
          }
          element(name + '-resource').textContent = packText('本机资源校验通过；开启后可前往阅读工作区手动使用。', 'Local resources verified. Enable and open the reading workspace to use them manually.', '本機資源校驗通過；開啟後可前往閱讀工作區手動使用。');
        } catch { element(name + '-resource').textContent = packText('资源缺失或校验失败，当前不可用。请安装包含有效资源的版本。', 'Resources are missing or invalid. Install a build with verified resources.', '資源缺失或校驗失敗，目前無法使用。請安裝包含有效資源的版本。'); }
      }
    } catch { /* 清单读取错误由基础说明保留，绝不将未知状态标为就绪。 */ }
  }
  async refresh(translationTab = 0) {
    // 地址中的编号仅用于预选。用户确认后才提取，原生仍会核对标签和网址。
    if (!await this.run({op: 'list'}, translationTab) || !translationTab) return;
    if (!this.selected.has(translationTab)) {
      element('status').textContent = label('TextUnavailable');
      return;
    }
    element('status').textContent = packText(
        '请核对所选网页，点击读取后可选择本机翻译或 AI 翻译。',
        'Check the selected page, then read it to choose on-device or AI translation.',
        '請核對所選網頁，點選讀取後可選擇本機翻譯或 AI 翻譯。');
  }
  private updateButtons() {
    const count = this.selected.size, busy = this.busy || this.localBusy;
    element<HTMLButtonElement>('stash').disabled = busy || count < 1 ||
        count > 16 || !element<HTMLInputElement>('group').value.trim();
    element<HTMLButtonElement>('split').disabled = busy || count !== 2;
    element<HTMLButtonElement>('capture').disabled = busy || count !== 1;
    if (document.body.classList.contains('central-settings')) {
      const first = [...this.selected][0] || 0;
      element('pdf').hidden = count !== 1 || !this.pdf.has(first);
      element('capture').textContent = count === 1 && first === this.current ?
          packText('从当前页开始', 'Read current page', '從目前網頁開始') :
          packText('读取所选页', 'Read selected page', '讀取選取頁面');
    }
    element<HTMLButtonElement>('restore').disabled = busy ||
        !element<HTMLInputElement>('group').value.trim();
    element<HTMLButtonElement>('refresh').disabled = busy;
    element<HTMLInputElement>('minim').disabled = busy || !this.settingsLoaded;
    element<HTMLInputElement>('phishlang').disabled = busy || !this.settingsLoaded;
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-local-translate]')) button.disabled = busy;
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-local-research]')) {
      button.disabled = busy || (!this.minimEnabled && !this.phishlangEnabled);
    }
  }
  private localError(error: unknown): string {
    const key = error instanceof Error ? error.message : '';
    const messages: Record<string, string> = {
      cancelled: 'Cancelled', package_missing_or_corrupt: 'PackMissing',
      package_corrupt: 'PackCorrupt', download_failed: 'DownloadFailed',
      storage_full: 'PackStorage', storage_unavailable: 'PackStorage',
      research_text_too_long: 'ResearchTooLong', research_disabled: 'ResearchDisabled',
      research_model_not_distributed: 'ResearchNotDistributed',
    };
    return label(messages[key] || 'LocalError');
  }
  private localProgress(target: HTMLElement, message: string) {
    const [kind, value = ''] = message.split(':');
    target.textContent = label(kind === 'download' ? 'Downloading' : kind === 'translate' ? 'Translating' : 'Analyzing') + ' ' + value + (kind === 'download' ? '%' : '');
  }
  private async run(request: Record<string, unknown>, translationTab = 0): Promise<boolean> {
    if (this.busy || this.localBusy) return false;
    this.busy = true;
    this.updateButtons();
    element('status').textContent = label('Busy');
    try {
      const reply = await this.proxy.handler.readingCommand(
          JSON.stringify({...request, revision: this.revision}));
      if (reply.error) {
        const messages: Record<string, string> = {
          library_changed: 'Changed', tabs_changed: 'TextUnavailable',
          page_text_unavailable: 'TextUnavailable',
          translation_unavailable: 'TranslationUnavailable',
          translation_incomplete: 'TranslationUnavailable',
          library_full_or_invalid: 'Full', invalid_selection: 'Selection',
          secure_storage_unavailable: 'Storage', stored_library_unreadable: 'Storage',
        };
        element('status').textContent = label(messages[reply.error] || 'Error');
        return false;
      }
      const state = JSON.parse(reply.result) as ReadingState;
      if (['save', 'update', 'translate_local'].includes(String(request['op']))) {
        this.edits.delete(String(request['id']));
      }
      if (state.minimEnabled !== undefined && state.phishlangEnabled !== undefined) this.settingsLoaded = true;
      if (state.minimEnabled !== undefined) this.minimEnabled = state.minimEnabled;
      if (state.phishlangEnabled !== undefined) this.phishlangEnabled = state.phishlangEnabled;
      element<HTMLInputElement>('minim').checked = this.minimEnabled;
      element<HTMLInputElement>('phishlang').checked = this.phishlangEnabled;
      if (state.revision !== undefined) this.revision = state.revision;
      if (state.records) {
        this.records = state.records;
        const ids = new Set(this.records.map(record => record.id));
        for (const id of this.edits.keys()) if (!ids.has(id)) this.edits.delete(id);
        this.renderRecords();
      }
      if (state.tabs) {
        this.selected.clear();
        this.pdf.clear();
        this.current = state.tabs.find(tab => tab.current)?.id || 0;
        const desktop = document.body.classList.contains('central-settings');
        const selected = desktop && !translationTab ?
            this.current || (state.tabs[0]?.current === false ? state.tabs[0].id : 0) : 0;
        element('tabs').replaceChildren();
        if (state.tabsTruncated) {
          element('tabs').append(node('p', packText(
              '仅显示最近使用的 100 个网页。要选择其他网页，请先切换到该页，再回来刷新列表。',
              'Showing the 100 most recently used pages. To include another page, switch to it, then return and refresh the list.',
              '僅顯示最近使用的 100 個網頁。若要選擇其他網頁，請先切換到該頁，再回來重新整理清單。')));
        }
        for (const tab of state.tabs) {
          const row = node('label');
          const check = node('input');
          check.type = 'checkbox';
          if (tab.pdf) this.pdf.add(tab.id);
          if (tab.id === selected || (translationTab && tab.id === translationTab && /^https?:/.test(tab.url))) {
            check.checked = true;
            this.selected.add(tab.id);
          }
          check.addEventListener('change', () => {
            if (check.checked) this.selected.add(tab.id);
            else this.selected.delete(tab.id);
            this.updateButtons();
          });
          const text = node('span', tab.title + '\n' + tab.url);
          if (desktop) {
            const place = /^https?:/.test(tab.url) ? new URL(tab.url).host : 'PDF';
            text.textContent = (tab.title || place) + '\n' + place;
            text.title = tab.url;
          }
          row.append(check, text);
          element('tabs').append(row);
        }
      }
      if (state.canTranslate !== undefined) this.canTranslate = state.canTranslate;
      if (state.destination !== undefined) this.destination = state.destination;
      if (state.model !== undefined) this.model = state.model;
      if (state.draft) {
        // 翻译完成后保留尚未保存的批注。
        const note = document.getElementById('reading-draft-note') as HTMLTextAreaElement|null;
        const quote = document.getElementById('reading-draft-quote') as HTMLTextAreaElement|null;
        if (request['op'] === 'translate') {
          state.draft.note = note?.value || '';
          state.draft.quote = quote?.value || '';
          state.draft.group = (document.getElementById('reading-draft-group') as HTMLTextAreaElement|null)?.value || '';
        }
        element('draft').replaceChildren(this.editor(state.draft, true));
      }
      element('status').textContent = request['op'] === 'list' ? '' : label('Done');
      return true;
    } catch {
      element('status').textContent = label('Error');
      return false;
    } finally {
      this.busy = false;
      this.updateButtons();
    }
  }
  private renderRecords() {
    const opened = new Set([...element('records').querySelectorAll<HTMLDetailsElement>('details[open]')].map(item => item.dataset['id']));
    const query = element<HTMLInputElement>('search').value;
    const archived = element<HTMLInputElement>('archived').checked;
    const notes = element<HTMLInputElement>('notes').checked;
    const matching = this.records.filter(r => r.archived === archived &&
        (!notes || !!(r.note.trim() || r.quote.trim())) && matchesReading(r, query));
    element('found').textContent = matching.length + ' / ' + this.records.length;
    element('records').replaceChildren();
    if (!matching.length) {
      const empty = !this.records.length && !query.trim() && !archived && !notes;
      element('records').append(node('p', empty ?
          packText('还没有保存的资料', 'No saved items yet', '還沒有儲存的資料') : label('Empty')));
    }
    for (const record of matching.slice().reverse()) {
      const details = node('details');
      details.className = 'reading-entry';
      details.dataset['id'] = record.id;
      const heading = node('summary', record.title || record.url);
      const markers = [
        record.group,
        record.kind === 'pdf' ? 'PDF · ' + record.page : '',
        record.note || record.quote ? label('Note') : '',
      ].filter(Boolean);
      if (markers.length) heading.append(node('small', markers.join(' · ')));
      details.append(heading);
      // 惰性展开，避免同时创建所有正文节点。
      details.addEventListener('toggle', () => {
        if (details.open && details.childElementCount === 1)
          details.append(this.editor(record, false));
      });
      element('records').append(details);
      if (opened.has(record.id)) { details.open = true; details.append(this.editor(record, false)); }
    }
  }
  private editor(record: ReadingRecord, draft: boolean): HTMLElement {
    const section = node('section');
    section.className = 'reading-editor';
    section.append(node('h3', record.title), node('p', record.url +
        (record.kind === 'pdf' ? ' · PDF ' + record.page : '')));
    const original = node('div');
    original.className = 'reading-original';
    const originalText = node('pre');
    const position = record.quote ? record.text.indexOf(record.quote) : -1;
    if (position >= 0) {
      originalText.append(document.createTextNode(record.text.slice(0, position)),
          node('mark', record.quote),
          document.createTextNode(record.text.slice(position + record.quote.length)));
    } else originalText.textContent = record.text;
    original.append(node('h4', label('Original')), originalText);
    section.append(original);
    if (record.translation.length) {
      section.append(node('p', label('TranslationCaution')));
      const pairs = node('div');
      pairs.className = 'reading-pairs';
      pairs.append(node('h4', label('Original')), node('h4', label('Translation')));
      record.paragraphs.forEach((paragraph, index) => {
        const translated = record.translation[index] || '';
        const target = node('div');
        target.append(node('p', translated));
        for (const warning of translationWarnings(paragraph, translated)) {
          const message = node('p', label(warning));
          message.className = 'reading-translation-warning';
          target.append(message);
        }
        pairs.append(node('p', paragraph), target);
      });
      const compare = node('button');
      compare.type = 'button';
      compare.className = 'reading-compare';
      compare.setAttribute('aria-expanded', 'true');
      compare.textContent = packText('收起双语对照', 'Hide translation', '收合雙語對照');
      compare.addEventListener('click', () => {
        pairs.hidden = !pairs.hidden;
        compare.setAttribute('aria-expanded', String(!pairs.hidden));
        compare.textContent = pairs.hidden ?
            packText('查看双语对照', 'Compare translation', '檢視雙語對照') :
            packText('收起双语对照', 'Hide translation', '收合雙語對照');
      });
      section.append(compare, pairs);
    }
    const field = (name: string, value: string, limit: number) => {
      const wrapper = node('label', label(name));
      const input = node('textarea');
      input.value = (draft ? undefined : this.edits.get(record.id)?.[name]) ?? value;
      if (!draft) input.addEventListener('input', () => {
        const edits = this.edits.get(record.id) || {};
        edits[name] = input.value;
        this.edits.set(record.id, edits);
      });
      input.maxLength = limit;
      input.rows = name === 'Note' ? 3 : 2;
      if (draft) input.id = 'reading-draft-' + name.toLowerCase();
      wrapper.append(input); section.append(wrapper);
      return input;
    };
    const quote = field('Quote', record.quote, 2048);
    const note = field('Note', record.note, 4096);
    const group = field('Group', record.group || element<HTMLInputElement>('group').value, 128);
    if (record.text && record.paragraphs.length) {
      const controls = node('div'); controls.className = 'reading-local-controls';
      controls.append(node('strong', label('LocalTranslate')), node('p', label('LocalHelp')), node('p', packText('方向仅作建议，请确认原文与目标语言；无法可靠识别时请手动选择。', 'Confirm the source and target languages; select manually when detection is uncertain.', '方向僅作建議，請確認原文與目標語言；無法可靠識別時請手動選擇。')));
      const direction = node('select');
      const directionKey = draft ? 'draft' : record.id;
      void this.packs.fillDirections(direction, record.text, this.localDirections.get(directionKey));
      direction.addEventListener('change', () => {
        this.localDirections.set(directionKey, direction.value);
        if (status.dataset['missingRoute']) {
          delete status.dataset['missingRoute'];
          status.textContent = '';
        }
      });
      const directionLabel = node('label', label('Direction')); directionLabel.append(direction); controls.append(directionLabel);
      const status = node('p'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
      const translate = node('button', label('LocalTranslate')); translate.type = 'button'; translate.dataset['localTranslate'] = '';
      translate.disabled = this.busy || this.localBusy;
      const cancel = node('button', label('Cancel')); cancel.type = 'button'; cancel.disabled = true;
      cancel.addEventListener('click', () => this.local.cancel());
      const settings = node('button', label('ManagePacks')); settings.type = 'button';
      settings.addEventListener('click', () => {
        element<HTMLDetailsElement>('ai-settings').open = true;
        void this.packs.showRoute(direction.value);
      });
      translate.addEventListener('click', async () => {
        if (this.localBusy || this.busy) return;
        this.localDirections.set(directionKey, direction.value);
        direction.disabled = true;
        this.localBusy = true; this.updateButtons(); cancel.disabled = false;
        delete status.dataset['missingRoute'];
        status.textContent = label('Busy');
        try {
          const result = await this.local.run({op: 'translate', direction: direction.value, paragraphs: record.paragraphs}, text => this.localProgress(status, text));
          if (!Array.isArray(result.translations) || !result.language) throw new Error('invalid_result');
          this.localBusy = false;
          const ok = await this.run({op: 'translate_local', id: record.id, draft, language: result.language,
            translation: result.translations.map((line: string, i: number) =>
                localTranslation(direction.value, record.paragraphs.at(i) ?? '', line)),
            quote: quote.value, note: note.value, group: group.value});
          if (!ok) status.textContent = element('status').textContent;
        } catch (error) {
          status.textContent = this.localError(error);
          if (error instanceof Error && error.message === 'package_missing_or_corrupt') {
            status.dataset['missingRoute'] = direction.value;
          }
        }
        finally { this.localBusy = false; cancel.disabled = true; direction.disabled = false; this.updateButtons(); }
      });
      controls.append(translate, settings, cancel, status);
      if (!draft) controls.append(node('p', label('TranslationSaved')));
      const goalLabel = node('label', label('ResearchGoal'));
      const goal = node('select');
      for (const [value, title] of [['read_post', 'ReadArticle'], ['read_email', 'ReadEmail'],
        ['read_slack_message', 'ReadMessage'], ['read_reviews', 'ReadReviews']]) {
        const option = node('option', label(title!)); option.value = value!; goal.append(option);
      }
      goalLabel.append(goal); controls.append(goalLabel);
      const research = node('button', label('Analyze')); research.type = 'button'; research.dataset['localResearch'] = '';
      research.disabled = this.busy || this.localBusy || (!this.minimEnabled && !this.phishlangEnabled);
      const results = node('pre'); results.className = 'reading-research-results';
      research.addEventListener('click', async () => {
        if (this.localBusy || this.busy || (!this.minimEnabled && !this.phishlangEnabled)) return;
        this.localBusy = true; this.updateButtons(); cancel.disabled = false; results.textContent = '';
        delete status.dataset['missingRoute'];
        try {
          const reply = await this.proxy.handler.readingCommand(JSON.stringify({op: 'research_input', id: record.id, draft}));
          if (reply.error) throw new Error(reply.error);
          const state = JSON.parse(reply.result) as ReadingState;
          const result = await this.local.run({op: 'research', minim: state.minimEnabled,
            phishlang: state.phishlangEnabled, paragraphs: state.researchParagraphs, goal: goal.value}, text => this.localProgress(status, text));
          const lines = [label('ResearchWarning')];
          if (result.phishlang) lines.push('PhishLang: ' + result.phishlang.score.toFixed(4) +
            ' · ' + label(result.phishlang.flagged ? 'ResearchFlagged' : 'ResearchUnflagged') +
            ' · ' + result.phishlang.windows + ' ' + label('ResearchWindows'));
          if (result.minim) {
            lines.push('MINIM · ' + label('MinimOption'));
            for (const row of result.minim) lines.push((row.index + 1) + ': ' + label('Necessity') + ' ' + row.necessity.toFixed(2) +
              ' / ' + label('Sensitivity') + ' ' + row.sensitivity.toFixed(2) + ' · ' + label('Recommendation_' + row.recommendation));
          }
          results.textContent = lines.join('\n'); status.textContent = label('Done');
        } catch (error) { status.textContent = this.localError(error); }
        finally { this.localBusy = false; cancel.disabled = true; this.updateButtons(); }
      });
      controls.append(research, results); section.append(controls);
    }
    const button = (name: string, action: () => void) => {
      const result = node('button', label(name));
      result.type = 'button'; result.addEventListener('click', action);
      section.append(result); return result;
    };
    button('QuoteSelection', () => {
      const selection = window.getSelection();
      const text = selection?.toString() || '';
      if (selection?.anchorNode && original.contains(selection.anchorNode) &&
          text && text.length <= 2048 && record.text.includes(text)) {
        quote.value = text;
        quote.dispatchEvent(new Event('input'));
      }
    });
    const save = (archived = record.archived) => this.run({
      op: draft ? 'save' : 'update', id: record.id,
      quote: quote.value, note: note.value, group: group.value, archived});
    button('Save', () => void save());
    if (!draft) {
      button(record.archived ? 'Unarchive' : 'Archive', () => void save(!record.archived));
      if (!record.archived) button('Open', () => void this.run({op: 'open', id: record.id}));
    } else {
      const targetLabel = node('label', label('Language'));
      const target = node('select');
      for (const [value, title] of [['zh-CN', '简体中文'], ['zh-TW', '繁體中文'], ['en', 'English']]) {
        const option = node('option', title); option.value = value!; target.append(option);
      }
      targetLabel.append(target); section.append(targetLabel);
      const consent = node('label', label('Consent') + '\n' + this.destination + ' · ' + this.model);
      const checked = node('input'); checked.type = 'checkbox'; consent.prepend(checked);
      section.append(consent);
      const translate = button('Translate', () => {
        if (checked.checked && this.canTranslate) {
          void this.run({op: 'translate', id: record.id, language: target.value,
            destination: this.destination, model: this.model});
        }
      });
      translate.disabled = true;
      checked.addEventListener('change', () => {
        translate.disabled = !checked.checked || !this.canTranslate;
      });
      if (!this.canTranslate) section.append(node('p', label('TranslationUnavailable')));
    }
    return section;
  }
}
