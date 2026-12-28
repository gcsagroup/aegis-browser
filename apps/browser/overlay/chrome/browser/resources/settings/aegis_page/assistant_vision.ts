// Copyright 2026 GCSA
// Public snapshots from LocalVisionService; Native and Host own jobs and config.
type VisionPhase = 'not-installed'|'checking'|'downloading'|'verifying'|'cancelling'|'installed'|'loading'|'ready'|'busy'|'error';
interface VisionState {
  kind: 'aegis-local-vision-state'; revision: number; enabled: boolean; phase: VisionPhase; installed: boolean;
  jobId?: string; progress?: {receivedBytes: number; totalBytes: number}; error?: {code: string; message: string};
  package: {id: string; name: string; downloadBytes: number};
}
type VisionRequest = {op: 'vision-state'}|{op: 'vision-cancel'; jobId: string}|{op: 'vision-enable'; enabled: boolean; revision: number; downloadIfMissing?: true};
type VisionEnvelope = {id: string; request: VisionRequest}|{id: string; cancel: true};
interface VisionResponse {ok: boolean; vision?: unknown; code?: string; error?: string;}
const phases = new Set<VisionPhase>(['not-installed','checking','downloading','verifying','cancelling','installed','loading','ready','busy','error']);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const short = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

function readState(value: unknown): VisionState|undefined {
  if (!object(value)) return;
  const {kind, revision, enabled, installed, phase, package: modelPackage, jobId, progress, error} = value;
  if (kind !== 'aegis-local-vision-state' || !count(revision) ||
      typeof enabled !== 'boolean' || typeof installed !== 'boolean' || !phases.has(phase as VisionPhase) ||
      !object(modelPackage) || !short(modelPackage['id'], 160) || !short(modelPackage['name'], 160) ||
      !count(modelPackage['downloadBytes']) || !modelPackage['downloadBytes'] ||
      jobId !== undefined && !short(jobId, 160)) return;
  if (progress !== undefined && (!object(progress) || !count(progress['receivedBytes']) ||
      !count(progress['totalBytes']) || progress['totalBytes'] > 0 && progress['receivedBytes'] > progress['totalBytes'])) return;
  if (error !== undefined && (!object(error) || !short(error['code'], 80) || typeof error['message'] !== 'string')) return;
  return value as unknown as VisionState;
}
type Translate = (cn: string, tw: string, en: string) => string;
function errorText(t: Translate, code?: string): string {
  // Do not render unknown exceptions, file paths, endpoints, or credentials.
  const messages: Record<string, string> = {
    INVALID_REQUEST: t('请求无效，请重新读取设置后再试。', '請求無效，請重新載入設定後再試。', 'Invalid request. Reload your settings and try again.'),
    CONFLICT: t('设置已在其他页面更改，请重新读取后再试。', '設定已在其他頁面變更，請重新載入後再試。', 'Settings changed on another page. Reload and try again.'),
    NOT_INSTALLED: t('请先下载并校验本地模型。', '請先下載並驗證本機模型。', 'Download and verify the local model first.'),
    BUSY: t('本地视觉辅助正在处理其他请求，请稍后再试。', '本機視覺輔助正在處理其他請求，請稍後再試。', 'Local vision is busy. Try again later.'),
    CANCELLED: t('下载已取消。', '下載已取消。', 'Download cancelled.'),
    DOWNLOAD_FAILED: t('下载未完成，请检查网络后重试。', '下載未完成，請檢查網路後重試。', 'Download incomplete. Check your connection and try again.'),
    INTEGRITY: t('本地文件校验未通过，请重新下载。', '本機檔案驗證失敗，請重新下載。', 'Local files failed verification. Download again.'),
    UNSUPPORTED: t('此设备暂不支持本地视觉辅助。', '此裝置暫不支援本機視覺輔助。', 'Local vision is unavailable on this device.'),
    RUNTIME_FAILED: t('本地视觉辅助上次未能启动，可再次尝试。', '上次無法啟動本機視覺輔助，請重試。', 'Local vision failed to start. Try again.'),
    TIMEOUT: t('本地视觉辅助上次响应超时，可再次尝试。', '上次本機視覺輔助回應逾時，請重試。', 'Local vision timed out. Try again.'),
    STORAGE: t('无法保存本地模型，请检查磁盘空间和权限。', '無法儲存本機模型，請檢查磁碟空間與權限。', 'Cannot save the local model. Check disk space and permissions.'),
    EMPTY_RESPONSE: t('本地视觉辅助上次未返回内容，可再次尝试。', '上次本機視覺輔助未傳回內容，請重試。', 'Local vision returned no results. Try again.'),
    DEPENDENCY_MISSING: t('本地视觉运行组件不完整，请更新 Aegis；已下载的模型可保留。', '本機視覺元件不完整，請更新 Aegis。已下載的模型可保留。', 'Update Aegis to restore local vision components. Your downloaded models are kept.'),
  };
  return messages[code || ''] || t('本地视觉辅助暂不可用，请重新读取设置后再试。', '本機視覺輔助暫時無法使用，請重新載入設定後再試。', 'Local vision unavailable. Reload settings and try again.');
}
function bytes(value: number): string {
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)} GB`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)} MB`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)} KB`;
  return `${value} B`;
}

export function initializeAssistantVision(root: ShadowRoot, request: (value: VisionEnvelope) => Promise<VisionResponse>, unsupported?: () => void, t: Translate = cn => cn): () => void {
  const doc = root.ownerDocument, win = doc.defaultView!;
  const element = <T extends HTMLElement>(id: string): T => {
    const node = root.querySelector<T>('#assistant-vision-' + id);
    if (!node) throw Error('本地视觉设置控件缺失');
    return node;
  };
  const section = element('section'), toggle = element<HTMLInputElement>('enabled'), status = element('status'), error = element('error');
  const cancelDownload = element<HTMLButtonElement>('cancel-download'), retry = element<HTMLButtonElement>('retry');
  const progress = element<HTMLProgressElement>('progress'), received = element('received');
  const dialog = element<HTMLDialogElement>('dialog'), confirm = element<HTMLButtonElement>('confirm'), dismiss = element<HTMLButtonElement>('dismiss');
  const title = element('title').querySelector('label');
  if (title) title.textContent = t('本地视觉辅助', '本機視覺輔助', 'Local vision');
  toggle.setAttribute('aria-label', t('启用本地视觉辅助', '啟用本機視覺輔助', 'Enable local vision'));
  element('description').textContent = t(
      '当前模型不支持图片时，使用本机模型辅助查看网页截图。',
      '目前的模型不支援圖片時，使用本機模型協助查看網頁截圖。',
      'Use a local model to analyze screenshots when the current model cannot process images.');
  cancelDownload.textContent = t('取消下载', '取消下載', 'Cancel download');
  progress.setAttribute('aria-label', t('本地视觉模型下载进度', '本機視覺模型下載進度', 'Local vision download progress'));
  element('dialog-title').textContent = t('下载本地视觉辅助？', '下載本機視覺輔助？', 'Download local vision?');
  element('prefix').textContent = t('下载 ', '下載 ', 'Download ');
  element('component').textContent = t(' 及运行组件，', ' 與執行元件，', ' and its runtime. ');
  element('disclosure').textContent = t(
      '模型在本机运行，分析结果可能发送给当前主模型服务。',
      '模型在本機執行，分析結果可能傳送至目前的主要模型服務。',
      'The model runs locally. Analysis results may be sent to your primary model service.');
  dismiss.textContent = t('取消', '取消', 'Cancel');
  confirm.textContent = t('下载并开启', '下載並啟用', 'Download and enable');
  const listeners = new win.AbortController();
  let state: VisionState|undefined, disposed = false, generation = 0, timer: number|undefined, failure = '';
  let completionTitle: {before: string; notice: string}|undefined;
  let pending: {id: string; generation: number; op: VisionRequest['op']; write: boolean; enabled?: boolean}|undefined;
  const text = (node: HTMLElement, value: string) => { if (node.textContent !== value) node.textContent = value; };
  const installing = () => !!state && ['checking','downloading','verifying','cancelling'].includes(state.phase);
  const watchingDownload = () => installing() && !!state?.jobId;
  function clearCompletionTitle() {
    if (completionTitle && doc.title === completionTitle.notice) doc.title = completionTitle.before;
    completionTitle = undefined;
  }
  const retryDownloadAvailable = () => !!state && !state.installed && !installing()
      && (state.enabled || state.phase === 'error' && state.error?.code !== 'CANCELLED');
  function clearPoll() { if (timer !== undefined) win.clearTimeout(timer); timer = undefined; }
  function schedule() {
    clearPoll();
    if (disposed || pending || failure || dialog.open || doc.visibilityState === 'hidden' && !watchingDownload()) return;
    timer = win.setTimeout(() => {timer = undefined; void run({op: 'vision-state'});},
        installing() || state?.phase === 'loading' || state?.phase === 'busy' ? 1000 : 3000);
  }
  function render() {
    if (disposed) return;
    const writing = !!pending?.write;
    section.setAttribute('aria-busy', String(writing || !state && !!pending));
    toggle.checked = pending?.op === 'vision-enable' ? pending.enabled! : state?.enabled === true;
    toggle.disabled = writing || !state || !state.enabled && (installing() || !!failure);
    toggle.setAttribute('aria-checked', String(toggle.checked));
    const messages: Record<VisionPhase, string> = {
      'not-installed': state?.enabled ? t('下载未完成。', '下載未完成。', 'Download incomplete.') : t('尚未下载，开启时下载。', '尚未下載，啟用時下載。', 'The model will download when enabled.'), checking: t('正在检查本地文件…', '正在檢查本機檔案…', 'Checking local files…'), downloading: t('正在下载…', '正在下載…', 'Downloading…'),
      verifying: t('正在校验本地文件…', '正在驗證本機檔案…', 'Verifying local files…'), cancelling: t('正在取消下载…', '正在取消下載…', 'Cancelling download…'), installed: state?.enabled ? t('已开启，使用时在本机加载模型。', '已啟用，使用時在本機載入模型。', 'Enabled. The model loads locally when needed.') : t('已下载，尚未开启。', '已下載，尚未啟用。', 'Downloaded and disabled.'),
      loading: t('正在加载本地模型…', '正在載入本機模型…', 'Loading local model…'), ready: state?.enabled ? t('已开启。', '已啟用。', 'Enabled.') : t('已关闭。', '已關閉。', 'Disabled.'), busy: t('正在分析网页截图…', '正在分析網頁截圖…', 'Analyzing screenshot…'),
      error: !state?.installed ? t('下载未完成。', '下載未完成。', 'Download incomplete.') : state.enabled ? t('暂不可用。', '暫時無法使用。', 'Temporarily unavailable.') : t('已下载，尚未开启。', '已下載，尚未啟用。', 'Downloaded and disabled.'),
    };
    text(status, pending?.op === 'vision-enable' ? pending.enabled ? t('正在开启…', '正在啟用…', 'Enabling…') : t('正在关闭…', '正在關閉…', 'Disabling…')
        : pending?.op === 'vision-cancel' ? t('正在取消下载…', '正在取消下載…', 'Cancelling download…') : state ? messages[state.phase] : failure ? t('无法读取当前状态。', '無法讀取目前狀態。', 'Cannot read the current status.') : t('正在读取设置…', '正在讀取設定…', 'Loading settings…'));
    const detail = failure || (state?.error ? errorText(t, state.error.code) : '');
    text(error, detail); error.hidden = !detail;
    const canCancel = !!state?.jobId && installing();
    cancelDownload.hidden = !canCancel; cancelDownload.disabled = writing || state?.phase === 'cancelling';
    const retryDownload = retryDownloadAvailable();
    retry.hidden = !failure && !retryDownload; retry.disabled = writing;
    text(retry, !failure && retryDownload ? t('重试下载', '重試下載', 'Retry download') : t('重试', '重試', 'Retry'));
    confirm.disabled = writing || !state || !!failure;
    const amount = state?.progress;
    progress.hidden = state?.phase !== 'downloading' || !amount;
    received.hidden = !amount || !installing();
    if (amount) {
      text(received, amount.totalBytes ? `${bytes(amount.receivedBytes)} / ${bytes(amount.totalBytes)}` : t('已下载 ', '已下載 ', 'Downloaded ') + bytes(amount.receivedBytes));
      if (amount.totalBytes) {progress.max = amount.totalBytes; progress.value = amount.receivedBytes;}
      else {progress.removeAttribute('value'); progress.removeAttribute('max');}
    }
    if (state) {
      text(element('package'), state.package.name);
      text(element('size'), t('约 ', '約 ', 'About ') + `${(state.package.downloadBytes / 1_000_000_000).toFixed(1)} GB`);
    }
  }
  function retirePending() {
    const old = pending; pending = undefined; ++generation;
    if (old) void request({id: old.id, cancel: true}).catch(() => {});
  }
  async function run(body: VisionRequest) {
    if (disposed) return;
    const write = body.op !== 'vision-state';
    if (pending) {
      if (!write || pending.write) return;
      retirePending();  // User actions supersede an old status poll only.
    }
    clearPoll();
    const owner = ++generation;
    const ownsRequest = () => !disposed && pending?.generation === owner;
    pending = {id: 'vision-' + crypto.randomUUID(), generation: owner, op: body.op, write,
      ...body.op === 'vision-enable' ? {enabled: body.enabled} : {}};
    failure = ''; render();
    try {
      const result = await request({id: pending.id, request: body});
      if (!ownsRequest()) return;
      if (body.op === 'vision-state' && !state && !result.ok && result.code === 'UNSUPPORTED' && unsupported) {
        listeners.abort();
        disposed = true;
        unsupported();
        return;
      }
      const next = result.ok ? readState(result.vision) : undefined;
      if (!next) { failure = errorText(t, result.code); return; }
      if (watchingDownload() && state?.phase !== 'cancelling' && next.installed && !next.jobId && !next.error &&
          doc.visibilityState === 'hidden' && !completionTitle) {
        const before = doc.title, notice = `${t('视觉模型已下载', '視覺模型已下載', 'Vision model downloaded')} · ${before}`;
        completionTitle = {before, notice}; doc.title = notice;
      }
      state = next;
    } catch {
      if (ownsRequest()) failure = errorText(t);
    } finally {
      if (ownsRequest()) {pending = undefined; render(); schedule();}
    }
  }
  function openDownload() {
    if (disposed || !state || pending?.write || installing() || state.installed || failure) return;
    clearPoll();
    if (!dialog.open) dialog.showModal();
  }
  toggle.addEventListener('change', () => {
    if (!state || toggle.disabled || pending?.write) {render(); return;}
    if (toggle.checked && !state.installed) {render();openDownload();return;}
    void run({op: 'vision-enable', enabled: toggle.checked, revision: state.revision});
  }, {signal: listeners.signal});
  cancelDownload.addEventListener('click', () => {
    if (state?.jobId && !pending?.write) void run({op: 'vision-cancel', jobId: state.jobId});
  }, {signal: listeners.signal});
  retry.addEventListener('click', () => {
    if (!failure && retryDownloadAvailable()) openDownload();
    else void run({op: 'vision-state'});
  }, {signal: listeners.signal});
  dismiss.addEventListener('click', () => {dialog.close();}, {signal: listeners.signal});
  confirm.addEventListener('click', () => {
    if (disposed || !dialog.open || pending?.write || !state || failure) return;
    dialog.close(); void run({op: 'vision-enable', enabled: true, revision: state.revision, downloadIfMissing: true});
  }, {signal: listeners.signal});
  dialog.addEventListener('close', schedule, {signal: listeners.signal});
  doc.addEventListener('visibilitychange', () => {
    clearPoll();
    if (doc.visibilityState === 'hidden') {
      if (watchingDownload()) schedule();
      else if (pending && !pending.write) {retirePending(); render();}
    } else {clearCompletionTitle(); void run({op: 'vision-state'});}
  }, {signal: listeners.signal});
  render(); void run({op: 'vision-state'});
  return () => {
    if (disposed) return;
    disposed = true; clearPoll(); clearCompletionTitle(); listeners.abort(); retirePending();
    if (dialog.open) dialog.close();
  };
}
