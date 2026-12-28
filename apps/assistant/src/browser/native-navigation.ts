import {NativeChannel, NativeChannelError} from './native-channel.ts';
import {browserPreparationCancelled, type BrowserExecutionOptions} from './actions.ts';
import {conversationViewStamp} from './conversation-view.ts';
import {parseWorkspaceCurrentSource, type WorkspaceCurrentSource} from './workspace.ts';
import type {WorkspaceScreenshotMethod} from './workspace-screenshot.ts';
import {browserNavigationDisplayUrl, browserNavigationIdentity as identity, readBrowserNavigationReceipt,
  type BrowserNavigationReceipt} from './navigation.ts';

export interface NativeNavigationOwner {
  readonly contextId: string; readonly surfaceId: string; readonly sessionId: string; readonly requestId: string;
  readonly sourceId: string; readonly sourceStamp: string; readonly expectedSelectionStamp: string;
  readonly purpose?: never;
}
export interface NativeConversationRequestOwner {
  readonly contextId: string; readonly surfaceId: string; readonly sessionId: string; readonly requestId: string;
  readonly purpose: 'conversation-view'; readonly viewStamp: string;
  readonly currentSource?: Readonly<Pick<NativeNavigationOwner,'sourceId'|'sourceStamp'|'expectedSelectionStamp'>>;
}
type NativeRequestOwner = NativeNavigationOwner | NativeConversationRequestOwner;
/** Private result of one RPC; it never becomes a public tool receipt or a reusable grant. */
export interface NativeNavigationResult {
  readonly receipt: BrowserNavigationReceipt;
  /** Actual current-tab commit, not a read grant or viewport verification. */
  readonly readback?: {readonly url: string; readonly targetStamp: string};
  readonly continuation?: {
    readonly changeKind: 'same-document' | 'new-document';
    readonly oldDocumentId: string; readonly newDocumentId: string; readonly permissionRevision: number;
    readonly url: string; readonly targetStamp: string;
  };
}
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []) =>
  required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const tokenValid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const failure = () => new NativeChannelError('protocol-error');

/** Validate a private Native reply and expose only browser-operation evidence. */
function project(value: unknown, owner: NativeNavigationOwner, operation: 'navigate' | 'activate', requestedTarget?: string,
  target?: 'current' | 'new', version: 1 | 2 | 3 = 1): NativeNavigationResult {
  if (!object(value) || !exact(value, ['operation', 'dispatch', 'navigation', 'presentation'], ['targetId', 'targetStamp', 'createdTabId', 'cuContinuation'])
    || value.operation !== operation || !object(value.navigation) || !exact(value.navigation, ['status'], ['url'])
    || !object(value.presentation) || !exact(value.presentation, ['status'])
    || (value.targetId === undefined) !== (value.targetStamp === undefined)
    || value.targetId !== undefined && (!identity(value.targetId) || !identity(value.targetStamp))
    || value.createdTabId !== undefined && !identity(value.createdTabId)) throw failure();
  let displayUrl: string | undefined;
  if (value.navigation.url !== undefined) {
    if (typeof value.navigation.url !== 'string') throw failure();
    displayUrl = browserNavigationDisplayUrl(value.navigation.url); if (!displayUrl) throw failure();
  }
  const result = readBrowserNavigationReceipt({kind: 'aegis-browser-navigation', operation, sourceId: owner.sourceId,
    dispatch: value.dispatch, ...value.targetId !== undefined ? {targetId: value.targetId} : {},
    ...value.createdTabId !== undefined ? {createdTabId: value.createdTabId} : {},
    navigation: {status: value.navigation.status, ...displayUrl !== undefined ? {displayUrl} : {}}, presentation: value.presentation});
  if (!result || result.navigation.status==='download'&&version<3 || operation === 'activate' && result.targetId !== undefined && result.targetId !== requestedTarget
    || operation === 'navigate' && target === 'current' && (result.targetId !== undefined && result.targetId !== owner.sourceId || result.createdTabId !== undefined)
    || operation === 'navigate' && target === 'new' && (result.navigation.status === 'committed' || result.presentation.status === 'shown')
      && (!result.createdTabId || result.createdTabId !== result.targetId || result.targetId === owner.sourceId)) throw failure();
  let readback: NativeNavigationResult['readback'];
  if (version >= 2 && operation === 'navigate' && target === 'current' && result.dispatch === 'dispatched'
    && result.navigation.status === 'committed' && result.presentation.status === 'shown'
    && result.targetId === owner.sourceId && typeof value.navigation.url === 'string' && identity(value.targetStamp)) {
    const url = new URL(value.navigation.url);
    if (!url.username && !url.password && !/[\u0000-\u001f\u007f]/.test(value.navigation.url))
      readback = Object.freeze({url: value.navigation.url, targetStamp: value.targetStamp});
  }
  if (value.cuContinuation === undefined) return {receipt: result, ...readback ? {readback} : {}};
  const proof = value.cuContinuation;
  if (version < 2 || operation !== 'navigate' || target !== 'current' || result.dispatch !== 'dispatched'
    || result.navigation.status !== 'committed' || result.presentation.status !== 'shown'
    || result.targetId !== owner.sourceId || result.createdTabId !== undefined
    || !object(proof) || !exact(proof, ['changeKind', 'oldDocumentId', 'newDocumentId', 'permissionRevision'])
    || proof.changeKind !== 'same-document' && proof.changeKind !== 'new-document'
    || !identity(proof.oldDocumentId) || !identity(proof.newDocumentId)
    || !Number.isSafeInteger(proof.permissionRevision) || Number(proof.permissionRevision) < 0
    || (proof.changeKind === 'same-document') !== (proof.oldDocumentId === proof.newDocumentId)
    || typeof value.navigation.url !== 'string' || !identity(value.targetStamp)) throw failure();
  const url = new URL(value.navigation.url);
  if (url.username || url.password || /[\u0000-\u001f\u007f]/.test(value.navigation.url)) throw failure();
  return {receipt: result, ...readback ? {readback} : {}, continuation: Object.freeze({changeKind: proof.changeKind as 'same-document' | 'new-document',
    oldDocumentId: proof.oldDocumentId, newDocumentId: proof.newDocumentId, permissionRevision: Number(proof.permissionRevision),
    url: value.navigation.url, targetStamp: value.targetStamp})};
}

/** One request's browser navigation lease, independent of the DOM CU runner. */
export class NativeBrowserNavigation<Owner extends NativeRequestOwner = NativeNavigationOwner> {
  readonly lifetime = new AbortController();
  readonly createdIds = new Set<string>();
  readonly ready: Promise<void>;
  private token?: string;
  private ended = false;
  private endConfirmed = false;
  private bindRefused = false;
  private ending?: Promise<void>;
  private conditionalEnd?: {readonly epoch:string; attempt?:Promise<boolean>};
  private handoffUsed = false;
  private invoked = false;
  private currentReadTarget?: NativeNavigationResult['readback'];
  // Completed effect for task-end sharing, never a live read/CU grant.
  private currentCommit?: NativeNavigationResult['readback'];
  private frozenCurrentSource?: WorkspaceCurrentSource;
  private readonly creationRecovery = new AbortController();
  readonly creationSignal: AbortSignal;
  get wasUsed(): boolean {return this.invoked;}
  private readonly abortOwner: () => void;
  constructor(private readonly channel: NativeChannel, readonly owner: Owner,
    private readonly parentSignal: AbortSignal, admissionSignal: AbortSignal | undefined,
    private readonly isCurrent: () => boolean, private readonly version: 1 | 2 | 3 = 1) {
    // Normal input end does not retract an actual creation. Explicit withdrawal
    // and owner loss still retire the automatic handoff, even after end().
    this.creationSignal = AbortSignal.any([parentSignal, this.creationRecovery.signal]);
    this.abortOwner = () => {void this.end().catch(() => {});};
    parentSignal.addEventListener('abort', this.abortOwner, {once: true});
    this.ready = this.bind(admissionSignal);
    // A lifecycle listener can retire a pending bind before its caller awaits it.
    void this.ready.catch(() => {});
  }
  private async bind(admissionSignal?: AbortSignal): Promise<void> {
    const signal = AbortSignal.any([this.parentSignal, this.lifetime.signal, ...admissionSignal ? [admissionSignal] : []]);
    try {
      const raw = await this.channel.request('context/navigation-bind', this.owner, signal);
      const owner: NativeRequestOwner = this.owner;
      // A recognizable token is sufficient for exact tuple cleanup, never for
      // admission. Reject every malformed ACK below, but do not leak its lease.
      if (object(raw) && tokenValid(raw.token)) this.token = raw.token;
      if (!object(raw) || !tokenValid(raw.token) || (owner.purpose === 'conversation-view'
        ? !exact(raw, ['token', 'purpose', 'viewStamp', ...owner.currentSource ? ['currentSource'] : []]) || raw.purpose !== owner.purpose
          || !conversationViewStamp(raw.viewStamp) || raw.viewStamp !== owner.viewStamp
        : !exact(raw, ['token', 'sourceId', 'sourceStamp']) || raw.sourceId !== owner.sourceId || raw.sourceStamp !== owner.sourceStamp)) throw failure();
      if (owner.purpose === 'conversation-view' && owner.currentSource) {
        const source = parseWorkspaceCurrentSource(raw.currentSource);
        const page=source && 'page' in source ? source.page : undefined;
        if (!source || page && (page.targetId !== owner.currentSource.sourceId
          || page.targetStamp !== owner.currentSource.sourceStamp)) throw failure();
        this.frozenCurrentSource = source;
      }
      this.token = raw.token;
      signal.throwIfAborted();
      if (this.ended || !this.isCurrent()) throw new NativeChannelError('canceled');
    } catch (error) {
      this.ended = true; this.lifetime.abort(error);
      if (!this.token && error instanceof NativeChannelError && error.delivery !== undefined) this.bindRefused = true;
      if (this.token) await this.endToken(this.token).catch(() => {});
      this.parentSignal.removeEventListener('abort', this.abortOwner); throw error;
    }
  }
  available(): boolean {return !this.ended && !this.parentSignal.aborted && !this.lifetime.signal.aborted && !!this.token;}
  currentSource(): WorkspaceCurrentSource | undefined {return this.frozenCurrentSource;}
  /** Native End ACK or loss of the actual parent scope permits record eviction.
   * A local abort alone does not prove Native released the request. */
  releaseConfirmed(): boolean {return this.bindRefused || this.endConfirmed || this.parentSignal.aborted;}
  private sourceOwner(): NativeNavigationOwner {
    const owner: NativeRequestOwner = this.owner;
    if (owner.purpose === 'conversation-view') throw new NativeChannelError('unavailable');
    return owner;
  }
  readbackTarget(): NativeNavigationResult['readback'] {
    if (!this.available() || !this.isCurrent()) this.currentReadTarget = undefined;
    return this.currentReadTarget;
  }
  sharingCommit(): NativeNavigationResult['readback'] {
    return !this.creationSignal.aborted && this.isCurrent() ? this.currentCommit : undefined;
  }
  retireTaskCreation(): void {this.creationRecovery.abort(new NativeChannelError('canceled'));}
  async workspace(query: Readonly<Record<string, unknown>>, caller: AbortSignal): Promise<unknown> {
    if (this.owner.purpose !== 'conversation-view') throw new NativeChannelError('scope-mismatch');
    await this.ready;
    const signal = AbortSignal.any([caller, this.parentSignal, this.lifetime.signal]); signal.throwIfAborted();
    if (!this.available() || !this.isCurrent()) throw new NativeChannelError('canceled');
    // Unlike the source navigation flow, one unknown/failed operation does not
    // revoke the View lease. Formal End and owner loss still retire it.
    return this.channel.request('context/workspace', {...query, ...this.payload(this.token!)}, signal);
  }
  /** Exact screenshot transport only; the private View token never leaves this lease. */
  async workspaceScreenshot(method:WorkspaceScreenshotMethod,query:Readonly<Record<string,unknown>>,caller:AbortSignal):Promise<unknown>{
    if(this.owner.purpose!=='conversation-view'||!['context/workspace-screenshot-begin','context/workspace-screenshot-status',
      'context/workspace-screenshot-read','context/workspace-screenshot-release'].includes(method))throw new NativeChannelError('scope-mismatch');
    await this.ready;
    if(!this.token)throw new NativeChannelError('unavailable');
    // Cleanup uses only its original owner and an independent short deadline.
    // It cannot read pixels or resurrect a retired View.
    if(method==='context/workspace-screenshot-release')return this.channel.request(method,{...query,...this.payload(this.token)},caller);
    const signal=AbortSignal.any([caller,this.parentSignal,this.lifetime.signal]);signal.throwIfAborted();
    if(!this.available()||!this.isCurrent())throw new NativeChannelError('canceled');
    const result=await this.channel.request(method,{...query,...this.payload(this.token)},signal);
    signal.throwIfAborted();if(!this.available()||!this.isCurrent())throw new NativeChannelError('canceled');
    return result;
  }
  async tabCommand(query:Readonly<Record<string,unknown>>,caller:AbortSignal,stopInput?:()=>Promise<void>):Promise<unknown>{
    this.sourceOwner();
    await this.ready;
    const signal=AbortSignal.any([caller,this.parentSignal,this.lifetime.signal]);signal.throwIfAborted();
    if(!this.available()||!this.isCurrent())throw new NativeChannelError('canceled');
    await stopInput?.();signal.throwIfAborted();
    if(!this.available()||!this.isCurrent())throw new NativeChannelError('canceled');
    this.invoked=true;
    this.currentCommit = undefined;
    // The result has its own command contract. A close/download is never a
    // navigation receipt, read grant, or reason to replay an unknown effect.
    return this.channel.request('context/tab-command',{...this.payload(this.token!),...query},signal);
  }
  private payload(token: string) {const {contextId, surfaceId, sessionId, requestId} = this.owner;
    return {contextId, surfaceId, sessionId, requestId, token};}
  async navigate(request: {signal: AbortSignal; sourceId?: string; url: string; target?: 'current' | 'new'}, stopInput?: () => Promise<void>, options?: BrowserExecutionOptions): Promise<NativeNavigationResult> {
    const owner = this.sourceOwner();
    if (request.sourceId !== undefined && request.sourceId !== owner.sourceId) throw new NativeChannelError('scope-mismatch');
    let url: URL;
    try {url = new URL(request.url);} catch {throw failure();}
    if (request.url.length > 4096 || /[\u0000-\u001f\u007f]/.test(request.url)
      || !['http:', 'https:'].includes(url.protocol) || url.username || url.password
      || request.target !== undefined && request.target !== 'current' && request.target !== 'new') throw failure();
    return this.run(request.signal, {operation: 'navigate', sourceId: owner.sourceId, url: url.href, target: request.target ?? 'current'},
      'navigate', undefined, request.target ?? 'current', stopInput, options);
  }
  async activate(signal: AbortSignal, targetId: string, targetStamp: string, createdOnly: boolean, stopInput?: () => Promise<void>, options?: BrowserExecutionOptions): Promise<BrowserNavigationReceipt> {
    this.sourceOwner();
    options?.preparationSignal?.throwIfAborted();
    if (!identity(targetId) || !identity(targetStamp)) throw failure();
    if (createdOnly) {
      if (this.handoffUsed) throw new NativeChannelError('canceled');
      this.handoffUsed = true;
    }
    return (await this.run(signal, {operation: 'activate', targetId, targetStamp, createdOnly}, 'activate', targetId, undefined, stopInput, options)).receipt;
  }
  private async run(caller: AbortSignal, query: object, operation: 'navigate' | 'activate', requestedTarget?: string,
    target?: 'current' | 'new', stopInput?: () => Promise<void>, options?: BrowserExecutionOptions): Promise<NativeNavigationResult> {
    const owner = this.sourceOwner();
    this.currentReadTarget = undefined;
    options?.preparationSignal?.throwIfAborted();
    await this.ready;
    const signal = AbortSignal.any([caller, this.parentSignal, this.lifetime.signal]); signal.throwIfAborted();
    if (!this.available() || !this.isCurrent()) throw new NativeChannelError('canceled');
    try {
      options?.preparationSignal?.throwIfAborted();
      // Retire the original CU only after this command passed preflight.
      await stopInput?.();
      options?.preparationSignal?.throwIfAborted();
      signal.throwIfAborted(); if (!this.available() || !this.isCurrent()) throw new NativeChannelError('canceled');
      this.invoked = true;
      this.currentCommit = undefined;
      const raw = await this.channel.request('context/navigation', {...this.payload(this.token!), ...query}, signal);
      signal.throwIfAborted(); if (!this.isCurrent()) throw new NativeChannelError('canceled');
      const result = project(raw, owner, operation, requestedTarget, target, this.version);
      this.currentReadTarget = result.readback;
      this.currentCommit = result.readback;
      if (operation === 'navigate' && target === 'new' && result.receipt.createdTabId) this.createdIds.add(result.receipt.createdTabId);
      if (result.receipt.dispatch !== 'dispatched' || result.receipt.navigation.status === 'unknown' || result.receipt.navigation.status === 'error'
        || result.receipt.navigation.status!=='download'&&result.receipt.presentation.status !== 'shown') void this.end().catch(() => {});
      return result;
    } catch (error) {
      if (!browserPreparationCancelled(error, caller, options)) void this.end().catch(() => {});
      throw error;
    }
  }
  private async endToken(token: string, expectedControlEpoch?: string): Promise<void> {
    const raw = await this.channel.request('context/navigation-end', {...this.payload(token),
      ...expectedControlEpoch ? {expectedControlEpoch} : {}},
      AbortSignal.timeout(this.owner.purpose === 'conversation-view' ? 16_000 : 2000));
    if (!object(raw) || !exact(raw, ['ended']) || raw.ended !== true) throw failure();
    this.endConfirmed = true;
  }
  async endIfControl(epoch: string): Promise<boolean> {
    if (this.owner.purpose !== 'conversation-view' || !identity(epoch)) throw failure();
    if (this.ending) {await this.ending; return true;}
    const previous=this.conditionalEnd;
    if(previous?.attempt){
      const ended=await previous.attempt;
      return ended||previous.epoch===epoch?ended:this.endIfControl(epoch);
    }
    const pending:{readonly epoch:string;attempt?:Promise<boolean>}=this.conditionalEnd={epoch};
    const attempt=(async()=>{
      let attempted=false;
      try{
        await this.ready;
        if(!this.token)throw failure();
        attempted=true;
        await this.endToken(this.token,epoch);
      }catch(error){
        const changed=error instanceof NativeChannelError&&error.code==='control-changed';
        if(this.conditionalEnd===pending&&(!attempted||changed
          ||error instanceof NativeChannelError&&error.delivery==='not-dispatched'))this.conditionalEnd=undefined;
        if(changed)return false;
        throw error;
      }
      if(this.conditionalEnd===pending)this.conditionalEnd=undefined;
      // The strict ACK also makes end() local: it cannot issue an unconditional
      // End or reuse a new request's control epoch after a lost reply.
      await this.end();return true;
    })();
    pending.attempt=attempt;
    try{return await attempt;}
    finally{if(this.conditionalEnd===pending)pending.attempt=undefined;}
  }
  /** Reconfirm only an already attempted conditional End. Native checks the
   * original tuple/token/epoch and still waits for its real input-stop ACK. */
  async confirmPendingControlEnd():Promise<void>{
    const pending=this.conditionalEnd;
    if(pending)await this.endIfControl(pending.epoch);
  }
  end(): Promise<void> {
    this.currentReadTarget = undefined;
    if (this.ending) return this.ending;
    this.ended = true; this.lifetime.abort(new NativeChannelError('canceled'));
    this.parentSignal.removeEventListener('abort', this.abortOwner);
    return this.ending = (async () => {await this.ready.catch(() => {}); if (this.token && !this.endConfirmed) await this.endToken(this.token);})();
  }
}
