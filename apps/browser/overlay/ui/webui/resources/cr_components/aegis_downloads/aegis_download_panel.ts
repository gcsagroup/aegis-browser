// Copyright 2026 GCSA

// 模板直接创建 cr-toggle，加载面板时须先注册该元素。
import '//resources/cr_elements/cr_toggle/cr_toggle.js';

import type {CrToggleElement} from '//resources/cr_elements/cr_toggle/cr_toggle.js';
import {loadTimeData} from '//resources/js/load_time_data.js';
import type {PropertyValues} from '//resources/lit/v3_0/lit.rollup.js';
import {CrLitElement} from '//resources/lit/v3_0/lit.rollup.js';

import {getCss} from './aegis_download_panel.css.js';
import {getHtml} from './aegis_download_panel.html.js';

interface AegisStatus {
  profileAvailable?: boolean;
  torrentDisclosureAcknowledged?: boolean;
  torrentTaskId?: string;
  torrentSupported?: boolean;
  magnetPreview?: string;
}

interface MetalinkPreview {
  ok: boolean;
  error?: string;
  requestId?: string;
  fileName?: string;
  fileSize?: number;
  hashAlgorithm?: string;
  hashHex?: string;
  mirrorOrigins?: string[];
}

interface TorrentFile {
  index: number;
  path: string;
  size: number;
}

interface TorrentPreview {
  defaultDhtEnabled?: boolean;
  defaultPexEnabled?: boolean;
  defaultDownloadLimitKib?: number;
  defaultUploadLimitKib?: number;
  ok: boolean;
  error?: string;
  requestId?: string;
  name?: string;
  totalSize?: number;
  hasV1?: boolean;
  hasV2?: boolean;
  trackerCount?: number;
  files?: TorrentFile[];
}

interface TorrentStatus {
  found: boolean;
  error?: string;
  name?: string;
  state?: string;
  totalBytes?: number;
  completedBytes?: number;
  progressPpm?: number;
  downloadRate?: number;
  uploadRate?: number;
  peers?: number;
  seeds?: number;
  paused?: boolean;
  finished?: boolean;
}

interface TorrentStartResult {
  ok: boolean;
  error?: string;
  taskId?: string;
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) {
    return '—';
  }
  if (value < 1024) {
    return `${value} B`;
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KiB`;
  }
  if (value < 1024 * 1024 * 1024) {
    return `${(value / (1024 * 1024)).toFixed(1)} MiB`;
  }
  return `${(value / (1024 * 1024 * 1024)).toFixed(1)} GiB`;
}

function fileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('error', () => reject(reader.error), {once: true});
    reader.addEventListener('load', () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('torrent read failed'));
        return;
      }
      const comma = reader.result.indexOf(',');
      resolve(comma >= 0 ? reader.result.slice(comma + 1) : '');
    }, {once: true});
    reader.readAsDataURL(file);
  });
}

type DownloadRequest = <T>(message: string, ...args: unknown[]) => Promise<T>;

export class AegisDownloadPanelElement extends CrLitElement {
  static get is() {
    return 'aegis-download-panel';
  }

  static override get styles() {
    return getCss();
  }

  override render() {
    return getHtml.bind(this)();
  }

  static override get properties() {
    return {
      expanded_: {type: Boolean},
      working_: {type: Boolean},
      previewText_: {type: String},
      errorDetails_: {type: String},
      previewKind_: {type: String},
      previewFiles_: {type: Array},
      requestId_: {type: String},
      taskId_: {type: String},
      taskStatus_: {type: Object},
      profileAvailable_: {type: Boolean},
      torrentSupported_: {type: Boolean},
      disclosureAcknowledged_: {type: Boolean},
      controlPending_: {type: Boolean},
      torrentDhtDefault_: {type: Boolean},
      torrentPexDefault_: {type: Boolean},
      torrentDownloadLimitDefault_: {type: Number},
      torrentUploadLimitDefault_: {type: Number},
    };
  }

  protected accessor expanded_ = false;
  protected accessor working_ = false;
  protected accessor previewText_ = '';
  protected accessor errorDetails_ = '';
  protected accessor previewKind_: ''|'metalink'|'torrent' = '';
  protected accessor previewFiles_: TorrentFile[] = [];
  protected accessor requestId_ = '';
  protected accessor taskId_ = '';
  protected accessor taskStatus_: TorrentStatus|null = null;
  protected accessor profileAvailable_ = false;
  protected accessor torrentSupported_ = false;
  protected accessor disclosureAcknowledged_ = false;
  protected accessor controlPending_ = false;
  protected accessor torrentDhtDefault_ =
      loadTimeData.getBoolean('aegisTorrentDhtDefault');
  protected accessor torrentPexDefault_ =
      loadTimeData.getBoolean('aegisTorrentPexDefault');
  protected accessor torrentDownloadLimitDefault_ =
      loadTimeData.getInteger('aegisTorrentDownloadLimitKibDefault');
  protected accessor torrentUploadLimitDefault_ =
      loadTimeData.getInteger('aegisTorrentUploadLimitKibDefault');

  // 共享面板只处理界面；宿主页面提供资料受限的浏览器通信入口。
  private requestReady_ = false;
  private transferVisible_ = false;
  private readonly handleSource_ = () => {
    if (!this.isConnected || !this.profileAvailable_ || this.working_ ||
        location.hostname !== 'downloads') return;
    const hash = location.hash;
    if (hash !== '#magnet' && hash !== '#torrent' && hash !== '#metalink') return;
    if (hash !== '#metalink' && !this.torrentSupported_) return;
    // 深链接仅定位，不从地址栏导入内容、不选择文件、不开始传输。
    this.expanded_ = true;
    void this.updateComplete.then(() => {
      if (location.hash !== hash || !this.isConnected || !this.expanded_) return;
      this.shadowRoot.querySelector<HTMLElement>(
          hash === '#magnet' ? '#magnet' : '#descriptor')?.focus();
    });
  };

  private request_: DownloadRequest = () =>
      Promise.reject(new Error('download page is not connected'));

  setRequestHandler(handler: DownloadRequest) {
    this.request_ = handler;
    this.requestReady_ = true;
    if (this.isConnected) {
      void this.restoreTask_();
    }
  }

  private selectedFiles_ = new Set<number>();
  private pollTimer_ = 0;
  private readonly visibilityListener_ = () => {
    window.clearTimeout(this.pollTimer_);
    if (!document.hidden && this.taskId_) {
      void this.refreshTask_();
    }
  };

  override connectedCallback() {
    super.connectedCallback();
    document.addEventListener('visibilitychange', this.visibilityListener_);
    window.addEventListener('hashchange', this.handleSource_);
    if (this.requestReady_) {
      void this.restoreTask_();
    }
  }

  override disconnectedCallback() {
    window.clearTimeout(this.pollTimer_);
    document.removeEventListener('visibilitychange', this.visibilityListener_);
    window.removeEventListener('hashchange', this.handleSource_);
    super.disconnectedCallback();
  }

  override updated(changed: PropertyValues<this>) {
    super.updated(changed);
    const visible = !!(this.taskId_ || this.taskStatus_ || this.expanded_);
    if (visible !== this.transferVisible_) {
      this.transferVisible_ = visible;
      this.dispatchEvent(new CustomEvent('transfer-visibility', {detail: visible}));
    }
  }

  protected readonly onOpenDownloadsFolderClick_ = () => {
    this.dispatchEvent(new CustomEvent('transfer-folder'));
  };

  protected inDownloads_(): boolean {
    return location.hostname === 'downloads';
  }

  protected isZh_(): boolean {
    return document.documentElement.lang.startsWith('zh');
  }

  private errorText_(error: unknown): string {
    const detail = String(error).replace(/^Error:\s*/, '');
    const locale = document.documentElement.lang;
    if (!locale.startsWith('zh') || /[\u3400-\u9fff]/.test(detail)) {
      return detail;
    }
    const tw = /^zh-(?:TW|HK|Hant)/i.test(locale);
    if (detail.includes('Metalink download has no available public mirror')) {
      return tw ? '沒有可用的公開鏡像地址，下載未開始。請檢查網路或更換描述檔案。' :
                  '没有可用的公开镜像地址，下载未开始。请检查网络或更换描述文件。';
    }
    if (detail.includes('Metalink download start timed out')) {
      return tw ? '建立下載工作逾時，請檢查網路後重試。' :
                  '创建下载任务超时，请检查网络后重试。';
    }
    if (detail.includes('magnet link is invalid or too large')) {
      return tw ? '磁力連結無效或過長，請檢查後重試。' :
                  '磁力链接无效或过长，请检查后重试。';
    }
    return tw ? '無法完成此操作，請重試或展開技術詳情查看原因。' :
                '无法完成此操作，请重试或展开技术详情查看原因。';
  }

  private formatPreviewError_(error: unknown): string {
    this.errorDetails_ = String(error).replace(/^Error:\s*/, '');
    // 解析器返回固定诊断。普通提示按界面语言展示，技术详情保留原文。
    const reasons = new Map<string, [string, string, string]>([
      ['invalid info-hash', [
        '磁力链接中的文件哈希无效，请检查链接是否完整。',
        '磁力連結中的檔案雜湊無效，請檢查連結是否完整。',
        'The magnet link has an invalid info hash. Check that the link is complete.']],
      ['torrent service disconnected', [
        '无法连接种子服务。请重试，若仍失败，请检查安装目录是否允许沙箱读取和执行程序。',
        '無法連線至種子服務。請重試，若仍失敗，請檢查安裝目錄是否允許沙箱讀取和執行程式。',
        'Cannot connect to the torrent service. Retry, then check that the sandbox can read and run files in the installation folder.']],
      ['不是 RFC 5854 Metalink 文档', [
        '请选择符合 RFC 5854 的 Metalink 文件。',
        '請選擇符合 RFC 5854 的 Metalink 檔案。',
        'Choose a Metalink file that follows RFC 5854.']],
      ['第一版只接受恰好一个 file', [
        '请选择只包含一个文件的 Metalink 描述文件。',
        '請選擇只包含一個檔案的 Metalink 描述檔。',
        'Choose a Metalink document that lists exactly one file.']],
      ['文件名不安全', [
        '文件名不安全，请更换描述文件。',
        '檔案名稱不安全，請更換描述檔。',
        'The file name is unsafe. Choose another Metalink document.']],
      ['文件大小无效或超过 2 TiB', [
        '文件大小无效或超过 2 TiB，请更换描述文件。',
        '檔案大小無效或超過 2 TiB，請更換描述檔。',
        'The file size is invalid or exceeds 2 TiB. Choose another Metalink document.']],
      ['缺少有效的 SHA-256 或 SHA-512', [
        '请选择带有有效 SHA-256 或 SHA-512 校验值的描述文件。',
        '請選擇具有有效 SHA-256 或 SHA-512 校驗值的描述檔。',
        'Choose a document with a valid SHA-256 or SHA-512 checksum.']],
      ['没有可用的公开 HTTP(S) 镜像', [
        '未找到可用的公开 HTTP(S) 镜像，请更换描述文件。',
        '找不到可用的公開 HTTP(S) 鏡像，請更換描述檔。',
        'No public HTTP(S) mirror is available. Choose another Metalink document.']],
      ['Metalink XML 解析失败', [
        '无法解析 Metalink 文件，请检查 XML 格式。',
        '無法解析 Metalink 檔案，請檢查 XML 格式。',
        'Could not read the Metalink file. Check the XML format.']],
      ['Metalink 文档为空或超过 1 MiB', [
        '描述文件为空或超过 1 MiB，请更换文件。',
        '描述檔為空或超過 1 MiB，請更換檔案。',
        'The Metalink document is empty or exceeds 1 MiB. Choose another file.']],
    ]);
    const locale = document.documentElement.lang;
    const reason = reasons.get(this.errorDetails_);
    if (reason) {
      return reason[!locale.startsWith('zh') ? 2 : /^zh-(?:TW|HK|Hant)/i.test(locale) ? 1 : 0];
    }
    if (!locale.startsWith('zh') && /[\u3400-\u9fff]/.test(this.errorDetails_)) {
      return 'Could not complete the download request. See technical details and try again.';
    }
    return this.errorText_(error);
  }

  protected onToggleClick_() {
    if (!this.profileAvailable_) {
      return;
    }
    this.expanded_ = !this.expanded_;
    if (!this.expanded_) {
      this.resetPreview_();
    }
  }

  private descriptor_(): HTMLInputElement|null {
    return this.shadowRoot.querySelector<HTMLInputElement>('#descriptor');
  }

  private descriptorPrompt_(): string {
    const locale = document.documentElement.lang;
    if (!locale.startsWith('zh')) {
      return this.torrentSupported_ ?
          'Choose a .meta4, .metalink, or .torrent file, or paste a Magnet link.' :
          'Choose a .meta4 or .metalink file.';
    }
    const traditional = /^zh-(?:TW|HK|Hant)/i.test(locale);
    if (this.torrentSupported_) {
      return traditional ? '請選擇 .meta4、.metalink 或 .torrent 檔案，或貼上磁力連結。' :
                           '请选择 .meta4、.metalink 或 .torrent 文件，或粘贴磁力链接。';
    }
    return traditional ? '請選擇 .meta4 或 .metalink 檔案。' :
                         '请选择 .meta4 或 .metalink 文件。';
  }

  protected onDescriptorChange_() {
    if (this.descriptor_()?.files?.length) {
      const magnet =
          this.shadowRoot.querySelector<HTMLTextAreaElement>('#magnet');
      if (magnet) {
        magnet.value = '';
      }
    }
    this.resetPreview_();
  }

  protected onMagnetInput_(event: Event) {
    const input = event.target as HTMLTextAreaElement;
    if (input.value.trim()) {
      const descriptor = this.descriptor_();
      if (descriptor) {
        descriptor.value = '';
      }
    }
    this.resetPreview_();
  }

  private previewRevision_ = 0;

  private resetPreview_() {
    ++this.previewRevision_;
    this.requestId_ = '';
    this.previewKind_ = '';
    this.previewText_ = '';
    this.errorDetails_ = '';
    this.previewFiles_ = [];
    this.selectedFiles_.clear();
    this.requestUpdate();
  }

  protected async onInspectClick_() {
    const zh = document.documentElement.lang.startsWith('zh');
    if (!this.profileAvailable_) {
      this.previewText_ = zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '當前瀏覽器配置不支援 Aegis。' : '当前浏览器配置不支持 Aegis。') :
                               'Aegis is unavailable for this browser profile.';
      return;
    }
    const file = this.descriptor_()?.files?.item(0) || null;
    const magnet =
        this.shadowRoot.querySelector<HTMLTextAreaElement>('#magnet')
            ?.value.trim() ||
        '';
    this.resetPreview_();
    const revision = this.previewRevision_;
    this.working_ = true;
    try {
      if (magnet) {
        if (!this.torrentSupported_) {
          throw new Error(zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '此平臺不支援 種子與磁力連結。' : '此平台不支持 种子与磁力链接。') :
                              'Torrent and magnet downloads are unavailable on this platform.');
        }
        const preview: TorrentPreview =
            await this.request_('parseMagnet', magnet);
        this.setTorrentPreview_(preview, zh);
      } else if (file) {
        const name = file.name.toLowerCase();
        if (name.endsWith('.torrent')) {
          if (!this.torrentSupported_) {
            throw new Error(zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '此平臺不支援 種子與磁力連結。' : '此平台不支持 种子与磁力链接。') :
                                'Torrent and magnet downloads are unavailable on this platform.');
          }
          if (file.size > 4 * 1024 * 1024) {
            throw new Error(
                zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? 'Torrent 後設資料超過 4 MiB。' : 'Torrent 元数据超过 4 MiB。') :
                     'Torrent metadata exceeds 4 MiB.');
          }
          const preview: TorrentPreview =
              await this.request_('parseTorrent', await fileAsBase64(file));
          this.setTorrentPreview_(preview, zh);
        } else if (name.endsWith('.meta4') || name.endsWith('.metalink')) {
          if (file.size > 1024 * 1024) {
            throw new Error(
                zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? 'Metalink 檔案超過 1 MiB。' : 'Metalink 文件超过 1 MiB。') : 'Metalink exceeds 1 MiB.');
          }
          const preview: MetalinkPreview =
              await this.request_('parseMetalink', await file.text());
          this.setMetalinkPreview_(preview, zh);
        } else {
          throw new Error(this.descriptorPrompt_());
        }
      } else {
        throw new Error(this.descriptorPrompt_());
      }
    } catch (error) {
      this.previewText_ = this.formatPreviewError_(error);
    } finally {
      // 解析期间输入发生变化，旧的名称、文件及下载凭据必须一起丢弃。
      if (revision !== this.previewRevision_) {
        this.resetPreview_();
      }
      this.working_ = false;
    }
  }

  private setMetalinkPreview_(preview: MetalinkPreview, zh: boolean) {
    if (!preview.ok) {
      this.previewText_ = this.formatPreviewError_(preview.error || 'invalid Metalink');
      return;
    }
    this.previewKind_ = 'metalink';
    this.requestId_ = preview.requestId || '';
    this.previewText_ = [
      `${zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '檔案：' : '文件：') : 'File: '}${preview.fileName || '—'}`,
      `${zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '大小：' : '大小：') : 'Size: '}${formatBytes(preview.fileSize ?? -1)}`,
      `${zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '校驗：' : '校验：') : 'Integrity: '}${
          (preview.hashAlgorithm ||
           '').toUpperCase()} ${preview.hashHex || ''}`,
      zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '映象來源（隱藏路徑與查詢引數）：' : '镜像来源（隐藏路径与查询参数）：') :
           'Mirror origins (paths and queries hidden):',
      ...(preview.mirrorOrigins || []).map(origin => `• ${origin}`),
    ].join('\n');
  }

  private setTorrentPreview_(preview: TorrentPreview, zh: boolean) {
    if (!preview.ok) {
      this.previewText_ = this.formatPreviewError_(preview.error || 'invalid torrent');
      return;
    }
    this.torrentDhtDefault_ = preview.defaultDhtEnabled ?? this.torrentDhtDefault_;
    this.torrentPexDefault_ = preview.defaultPexEnabled ?? this.torrentPexDefault_;
    this.torrentDownloadLimitDefault_ =
        preview.defaultDownloadLimitKib ?? this.torrentDownloadLimitDefault_;
    this.torrentUploadLimitDefault_ =
        preview.defaultUploadLimitKib ?? this.torrentUploadLimitDefault_;
    const versions = [
      preview.hasV1 ? 'v1' : '', preview.hasV2 ? 'v2' : ''
    ].filter(Boolean).join(' + ');
    this.previewKind_ = 'torrent';
    this.requestId_ = preview.requestId || '';
    this.previewFiles_ = preview.files || [];
    this.selectedFiles_ = new Set(this.previewFiles_.map(file => file.index));
    this.previewText_ = [
      `${zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '名稱：' : '名称：') : 'Name: '}${preview.name || '—'}`,
      `${zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '大小：' : '大小：') : 'Size: '}${
          preview.totalSize ? formatBytes(preview.totalSize) :
                              (zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '等待後設資料' : '等待元数据') : 'waiting for metadata')}`,
      `${zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '協議：' : '协议：') : 'Protocol: '}${versions || '—'}`,
      `${
          zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? 'Tracker 數量（地址不顯示）：' : 'Tracker 数量（地址不显示）：') :
               'Tracker count (addresses hidden): '}${
          preview.trackerCount || 0}`,
      `${zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '檔案數：' : '文件数：') : 'Files: '}${this.previewFiles_.length}`,
    ].join('\n');
  }

  /** 点击选项文字与点击原生开关等效，开关自身的点击只处理一次。 */
  protected onProtocolOptionClick_(event: MouseEvent) {
    const toggle = (event.currentTarget as HTMLElement).querySelector('cr-toggle');
    if (toggle && !event.composedPath().includes(toggle)) {
      toggle.click();
    }
  }

  protected onFileSelectionChange_(event: Event) {
    const input = event.target as HTMLInputElement;
    const index = Number(input.dataset['fileIndex']);
    if (!Number.isInteger(index) || index < 0) {
      return;
    }
    if (input.checked) {
      this.selectedFiles_.add(index);
    } else {
      this.selectedFiles_.delete(index);
    }
  }

  protected async onStartMetalinkClick_() {
    if (!this.requestId_) {
      return;
    }
    const zh = document.documentElement.lang.startsWith('zh');
    this.working_ = true;
    const requestId = this.requestId_;
    this.requestId_ = '';
    this.errorDetails_ = '';
    this.previewText_ = zh ?
        (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ?
             '正在檢查鏡像並建立下載工作…' : '正在检查镜像并创建下载任务…') :
        'Checking mirrors and creating the download task…';
    try {
      const result: {ok: boolean, error?: string} =
          await this.request_('startMetalinkDownload', requestId);
      this.previewText_ = result.ok ?
          (zh ?
               (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '已新增到瀏覽器下載列表；完成後自動校驗雜湊並在需要時切換映象。' : '已添加到浏览器下载列表；完成后自动校验散列并在需要时切换镜像。') :
               'Added to the browser download list. Integrity and mirror failover are automatic.') :
          this.formatPreviewError_(result.error || 'download start failed');
    } catch (error) {
      this.previewText_ = this.formatPreviewError_(error);
    } finally {
      this.working_ = false;
    }
  }

  private readLimit_(id: string): number|null {
    const value = Number(
        this.shadowRoot.querySelector<HTMLInputElement>(`#${id}`)?.value);
    return Number.isInteger(value) && value >= 0 && value <= 1000000 ? value :
                                                                       null;
  }

  protected async onStartTorrentClick_() {
    if (!this.requestId_) {
      return;
    }
    const zh = document.documentElement.lang.startsWith('zh');
    const downloadLimit = this.readLimit_('download-limit');
    const uploadLimit = this.readLimit_('upload-limit');
    const disclosure =
        this.shadowRoot.querySelector<HTMLInputElement>('#disclosure')
            ?.checked === true;
    if (this.previewFiles_.length && !this.selectedFiles_.size) {
      this.previewText_ =
          zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '請至少選擇一個檔案。' : '请至少选择一个文件。') : 'Select at least one file.';
      return;
    }
    if (downloadLimit === null || uploadLimit === null) {
      this.previewText_ = zh ?
          (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '速度上限必須是 0–1000000 的整數。' : '速度上限必须是 0–1000000 的整数。') :
          'Rate limits must be integers from 0 to 1000000.';
      return;
    }
    if (!disclosure) {
      this.previewText_ = zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '開始前請確認 BT 網路隱私說明。' : '开始前请确认 BT 网络隐私说明。') :
                               'Acknowledge the BT privacy disclosure first.';
      return;
    }
    this.working_ = true;
    const requestId = this.requestId_;
    this.requestId_ = '';
    try {
      const result: TorrentStartResult = await this.request_(
          'startTorrent', requestId, [...this.selectedFiles_], {
            enableDht: this.shadowRoot.querySelector<CrToggleElement>('#dht')
                           ?.checked === true,
            enablePex: this.shadowRoot.querySelector<CrToggleElement>('#pex')
                           ?.checked === true,
            downloadLimitKib: downloadLimit,
            uploadLimitKib: uploadLimit,
          },
          disclosure);
      if (!result.ok || !result.taskId) {
        this.previewText_ = this.formatPreviewError_(result.error || 'torrent start failed');
        return;
      }
      this.taskId_ = result.taskId;
      this.disclosureAcknowledged_ = true;
      this.expanded_ = false;
      await this.refreshTask_();
    } catch (error) {
      this.previewText_ = this.formatPreviewError_(error);
    } finally {
      this.working_ = false;
    }
  }

  private isMagnetPage_(): boolean {
    return this.inDownloads_() && location.hash === '#magnet';
  }

  private async restoreTask_() {
    try {
      const status: AegisStatus = await this.request_('getStatus');
      this.profileAvailable_ = status.profileAvailable === true;
      this.torrentSupported_ =
          this.profileAvailable_ && status.torrentSupported === true;
      if (!this.profileAvailable_) {
        this.expanded_ = false;
        this.resetPreview_();
        return;
      }
      this.handleSource_();
      // 仅消费浏览器为本次导航交付的内容，沿用手动预览的解析及确认流程。
      if (this.torrentSupported_ && this.isMagnetPage_() && status.magnetPreview) {
        await this.updateComplete;
        const input = this.shadowRoot.querySelector<HTMLTextAreaElement>('#magnet');
        if (this.isConnected && input && !input.value && !this.working_ &&
            this.isMagnetPage_() && !this.descriptor_()?.files?.length) {
          input.value = status.magnetPreview;
          await this.onInspectClick_();
        }
      }
      this.disclosureAcknowledged_ =
          status.torrentDisclosureAcknowledged === true;
      if (this.torrentSupported_ && status.torrentTaskId) {
        this.taskId_ = status.torrentTaskId;
        await this.refreshTask_();
      }
    } catch {
      // The ordinary downloads list remains usable if Aegis is unavailable.
    }
  }

  private schedulePoll_() {
    window.clearTimeout(this.pollTimer_);
    if (!this.taskId_ || document.hidden || this.controlPending_) {
      return;
    }
    this.pollTimer_ = window.setTimeout(() => void this.refreshTask_(), 2000);
  }

  private async refreshTask_() {
    if (!this.taskId_ || this.controlPending_) {
      return;
    }
    const requestedId = this.taskId_;
    try {
      const status: TorrentStatus =
          await this.request_('getTorrentStatus', requestedId);
      if (requestedId !== this.taskId_) {
        return;
      }
      this.taskStatus_ = status;
      if (status.found && !status.finished) {
        this.schedulePoll_();
      }
    } catch (error) {
      if (requestedId !== this.taskId_) return;
      this.taskStatus_ = {found: false, error: String(error)};
    }
  }

  protected async controlTask_(action: 'pause'|'resume'|'cancel') {
    if (!this.taskId_ || this.controlPending_) {
      return;
    }
    this.controlPending_ = true;
    window.clearTimeout(this.pollTimer_);
    try {
      const result: {ok: boolean} =
          await this.request_('controlTorrent', this.taskId_, action);
      if (result.ok && action === 'cancel') {
        this.taskId_ = '';
        this.taskStatus_ = null;
        return;
      }
    } catch (error) {
      this.taskStatus_ = {found: false, error: String(error)};
    } finally {
      this.controlPending_ = false;
    }
    if (this.taskId_) {
      await this.refreshTask_();
    }
  }

  protected onPauseClick_() {
    void this.controlTask_('pause');
  }

  protected onResumeClick_() {
    void this.controlTask_('resume');
  }

  protected onCancelClick_() {
    void this.controlTask_('cancel');
  }

  protected formatBytes_(value: number): string {
    return formatBytes(value);
  }

  protected formatTaskStatus_(zh: boolean, status: TorrentStatus|null): string {
    if (!status) {
      return zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '正在讀取任務狀態…' : '正在读取任务状态…') : 'Loading task status…';
    }
    if (!status.found) {
      return (status.error ? this.errorText_(status.error) : '') || (zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '任務不可用。' : '任务不可用。') : 'Task unavailable.');
    }
    const labels: Record<string, [string, string, string]> = {
      checking: ['校验文件', 'Checking files', '校驗檔案'],
      metadata: ['获取元数据', 'Fetching metadata', '獲取後設資料'],
      downloading: ['下载中', 'Downloading', '下載中'],
      finished: ['已完成', 'Finished', '已完成'],
      seeding: ['已完成并停止做种', 'Complete; seeding stopped', '已完成並停止做種'],
      resuming: ['恢复中', 'Resuming', '恢復中'],
    };
    const state = status.state || '—';
    const label = labels[state]?.[zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? 2 : 0) : 1] || state;
    return [
      `${zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '狀態：' : '状态：') : 'State: '}${label}`,
      `${formatBytes(status.completedBytes || 0)} / ${
          formatBytes(status.totalBytes || 0)} · ${
          ((status.progressPpm || 0) / 10000).toFixed(1)}%`,
      `${zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '下載：' : '下载：') : 'Down: '}${
          formatBytes(status.downloadRate || 0)}/s · ${zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '上傳：' : '上传：') : 'Up: '}${
          formatBytes(status.uploadRate || 0)}/s`,
      `${zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '節點：' : '节点：') : 'Peers: '}${status.peers || 0} · ${
          zh ? (/^zh-(?:TW|HK|Hant)/i.test(document.documentElement.lang) ? '種子：' : '种子：') : 'Seeds: '}${status.seeds || 0}`,
      status.error ? this.errorText_(status.error) : '',
    ].filter(Boolean)
        .join('\n');
  }
}

customElements.define(AegisDownloadPanelElement.is, AegisDownloadPanelElement);

declare global {
  interface HTMLElementTagNameMap {
    'aegis-download-panel': AegisDownloadPanelElement;
  }
}
