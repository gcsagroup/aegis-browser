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
function errorText(code?: string): string {
  // Do not render unknown exceptions, file paths, endpoints, or credentials.
  const messages: Record<string, string> = {
    INVALID_REQUEST: '请求无效，请重新读取设置后再试。',
    CONFLICT: '设置已在其他页面更改，请重新读取后再试。',
    NOT_INSTALLED: '请先下载并校验本地模型。',
    BUSY: '本地视觉辅助正在处理其他请求，请稍后再试。',
    CANCELLED: '下载已取消。',
    DOWNLOAD_FAILED: '下载未完成，请检查网络后重试。',
    INTEGRITY: '本地文件校验未通过，请重新下载。',
    UNSUPPORTED: '此设备暂不支持本地视觉辅助。',
    RUNTIME_FAILED: '本地视觉辅助上次未能启动，可再次尝试。',
    DEPENDENCY_MISSING: '本地视觉运行组件不完整，请更新 Aegis；已下载的模型可保留。',
    TIMEOUT: '本地视觉辅助上次响应超时，可再次尝试。',
    STORAGE: '无法保存本地模型，请检查磁盘空间和权限。',
    EMPTY_RESPONSE: '本地视觉辅助上次未返回内容，可再次尝试。',
  };
  return messages[code || ''] || '本地视觉辅助暂不可用，请重新读取设置后再试。';
}
function bytes(value: number): string {
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)} GB`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)} MB`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)} KB`;
  return `${value} B`;
}

export function initializeAssistantVision(root: ShadowRoot, request: (value: VisionEnvelope) => Promise<VisionResponse>): () => void {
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
      'not-installed': state?.enabled ? '下载未完成。' : '尚未下载，开启时下载。', checking: '正在检查本地文件…', downloading: '正在下载…',
      verifying: '正在校验本地文件…', cancelling: '正在取消下载…', installed: state?.enabled ? '已开启，使用时在本机加载模型。' : '已下载，尚未开启。',
      loading: '正在加载本地模型…', ready: state?.enabled ? '已开启。' : '已关闭。', busy: '正在分析网页截图…',
      error: !state?.installed ? '下载未完成。' : state.enabled ? '暂不可用。' : '已下载，尚未开启。',
    };
    text(status, pending?.op === 'vision-enable' ? pending.enabled ? '正在开启…' : '正在关闭…'
        : pending?.op === 'vision-cancel' ? '正在取消下载…' : state ? messages[state.phase] : failure ? '无法读取当前状态。' : '正在读取设置…');
    const detail = failure || (state?.error ? errorText(state.error.code) : '');
    text(error, detail); error.hidden = !detail;
    const canCancel = !!state?.jobId && installing();
    cancelDownload.hidden = !canCancel; cancelDownload.disabled = writing || state?.phase === 'cancelling';
    const retryDownload = retryDownloadAvailable();
    retry.hidden = !failure && !retryDownload; retry.disabled = writing;
    text(retry, !failure && retryDownload ? '重试下载' : '重试');
    confirm.disabled = writing || !state || !!failure;
    const amount = state?.progress;
    progress.hidden = state?.phase !== 'downloading' || !amount;
    received.hidden = !amount || !installing();
    if (amount) {
      text(received, amount.totalBytes ? `${bytes(amount.receivedBytes)} / ${bytes(amount.totalBytes)}` : `已下载 ${bytes(amount.receivedBytes)}`);
      if (amount.totalBytes) {progress.max = amount.totalBytes; progress.value = amount.receivedBytes;}
      else {progress.removeAttribute('value'); progress.removeAttribute('max');}
    }
    if (state) {
      text(element('package'), state.package.name);
      text(element('size'), `约 ${(state.package.downloadBytes / 1_000_000_000).toFixed(1)} GB`);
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
    pending = {id: 'vision-' + crypto.randomUUID(), generation: owner, op: body.op, write,
      ...body.op === 'vision-enable' ? {enabled: body.enabled} : {}};
    failure = ''; render();
    try {
      const result = await request({id: pending.id, request: body});
      if (disposed || pending?.generation !== owner) return;
      const next = result.ok ? readState(result.vision) : undefined;
      if (!next) { failure = errorText(result.code); return; }
      if (watchingDownload() && state?.phase !== 'cancelling' && next.installed && !next.jobId && !next.error &&
          doc.visibilityState === 'hidden' && !completionTitle) {
        const before = doc.title, notice = `视觉模型已下载 · ${before}`;
        completionTitle = {before, notice}; doc.title = notice;
      }
      state = next;
    } catch {
      if (!disposed && pending?.generation === owner) failure = errorText();
    } finally {
      if (!disposed && pending?.generation === owner) {pending = undefined; render(); schedule();}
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
