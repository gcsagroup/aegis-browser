import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { randomBytes, randomUUID } from 'node:crypto';
import { NativeBrowserClient } from '../../src/browser/native-client.ts';
import type { BrowserDocument } from '../../src/browser/context.ts';
import type { BrowserSelection } from '../../src/browser/selection.ts';
import type { NativeTabRecord } from '../../src/browser/session-contract.ts';
import { normalizeBrowserLink } from '../../src/browser/links.ts';
import { NATIVE_PAGE_READ_VERSION } from '../../src/browser/page-read.ts';
import { NATIVE_ACTION_VERSION } from '../../src/browser/actions.ts';
import type { ActionPermissionState } from '../../src/browser/action-permission.ts';
import type {BrowserPreparationObserver} from '../../src/browser/preparation-diagnostics.ts';

type Packet = { kind: string; id: string; method: string; payload: Record<string, any>; ok?: boolean; result?: unknown; error?: string };
type QuoteIntent = BrowserSelection & { sharingDenied: boolean; sharingSpent: boolean };
type Tab = { record: NativeTabRecord; text: string; truncated: boolean; linkedStamp: string; selectedText?: string; quotes?: Map<string, QuoteIntent> };
type Grant = { revision: number; tabIds: readonly string[]; documents: readonly BrowserDocument[]; referenceStamps: Map<string,string> };
type WindowContext = { contextId: string; windowId: string; revision: number; selectionStamp: string; conversationSessionId: string | null; activeTabId: string | null; tabs: Map<string, Tab>; grants: Map<string, Grant>; manualVersions: Map<string,number> };
type Gate = { entered: ReturnType<typeof Promise.withResolvers<void>>; release: ReturnType<typeof Promise.withResolvers<void>> };
type ActionPermission = { allowed: boolean; revision: number; scope: ActionPermissionState['scope'] };
const same = (a: BrowserDocument, b: BrowserDocument) => a.profileId === b.profileId && a.windowId === b.windowId
  && a.tabId === b.tabId && a.documentId === b.documentId && a.url === b.url;

/** Real v2 framed bytes with synthetic native facts. No browser/Profile/model access. */
export function createNativeFixture(options: { timeoutMs?: number; selectionSupported?: boolean;
  showWorkspaceLink?: (payload: Record<string, unknown>) => {tabId:string};
  onPreparationFact?: BrowserPreparationObserver;
  pageReadVersion?: number | null;
  linkedReadSupported?: boolean;
  linkedViewReadVersion?: number;
  verifyReference?: (payload: Record<string,any>, requireLease:boolean) => void;
  linkedActionSupported?: boolean;
  actionsVersion?: number;
  navigationVersion?: number;
  navigationSharingVersion?: number;
  conversationViewVersion?: number;
  conversationLifecycleVersion?: number;
  quoteSharingVersion?: number;
  createdTabSharingVersion?: number;
  requestOwnerVersion?: number;
  workspaceVersion?: number;
  workspaceActionsVersion?: number;
  workspaceHoverVersion?: number;
  workspaceClickTabCreationVersion?: number;
  workspaceScreenshotVersion?: number;
  workspaceDownloadsVersion?: number;
  workspaceControlVersion?: number;
  workspaceCurrentSourceVersion?: number;
  workspacePreviewVersion?: number;
  workspacePreviewReply?: (payload: Record<string, any>) => unknown;
  workspaceReply?: (payload: Record<string, any>) => unknown;
  conversationViewReply?: (payload: Record<string, any>) => unknown;
  catalogReply?: (payload:Record<string,any>,fact:Record<string,unknown>) => unknown;
  tabCommandReply?: (payload:Record<string,any>)=>unknown;
  downloadStatusReply?: (payload:Record<string,any>)=>unknown;
  navigationReply?: (method: string, payload: Record<string, any>) => unknown;
  /** Test-only preexisting Native permission. Default false. */
  preauthorizedActions?: boolean;
  /** Overrides the receipt after controlled Native permission facts commit. */
  permissionReply?: (payload: Record<string, any>, state: ActionPermissionState) => unknown;
  onPermission?: (payload: Record<string, any>) => void;
  captureReply?: (method: string, payload: Record<string, any>) => unknown;
  screenshotVersion?: number;
  screenshotReply?: (method: string, payload: Record<string, any>) => unknown;
  workspaceScreenshotReply?: (method:string,payload:Record<string,any>)=>unknown;
  actionReply?: (method: string, payload: Record<string, any>) => unknown;
  onReadFailure?: (payload: Record<string, any>) => void;
  pageReply?: (payload: Record<string, any>) => unknown } = {}) {
  const input = new PassThrough(); const output = new PassThrough();
  const contexts = new Map<string, WindowContext>();
  const actionPermissions = new Map<string, ActionPermission>();
  // RID is an internal Native grant fact, never part of the public state reply.
  const taskActionOwners = new Map<string, string>();
  const surfaces = new Map<string, { token: string; context: WindowContext; visible: boolean; linkedStamp: string; conversationStamp:string }>();
  const opens = new Map<string, { resolve: () => void; reject: (error: unknown) => void }>();
  const requests: Packet[] = []; const packets: Packet[] = [];
  let buffer = Buffer.alloc(0); let contextSerial = 0; let tabSerial = 0; let pinsFailures = 0; let catalogFailures = 0;
  let shareGate: Gate | undefined; let readGate: Gate | undefined; let readTarget: string | undefined; let catalogGate: Gate | undefined;
  let firstCatalogGate: Gate | undefined;
  let linkedReadReplyGate: Gate | undefined;
  let referenceScopeReplyGate: Gate | undefined;
  let linkedScopeGate: Gate | undefined;
  let rebindGate: Gate | undefined; let rebindReplyGate: Gate | undefined;
  let linkGate: Gate | undefined; let linkReplyGate: Gate | undefined;
  let conversationViewReplyGate: Gate | undefined;
  let selectionGate: Gate | undefined;
  let selectionFailures = 0;
  let quoteAckFailures = 0;
  let pinsAckFailure: (() => void) | undefined;
  let nextReadError: 'unsupported-page' | 'protocol-error' | 'stale-document' | 'page-loading' | undefined;
  const send = (value: unknown) => {
    const data = Buffer.from(JSON.stringify(value)); const bytes = Buffer.alloc(data.length + 4);
    bytes.writeUInt32LE(data.length); data.copy(bytes, 4); if (!input.destroyed) input.write(bytes);
  };
  const changed = (context: WindowContext) => { ++context.revision; send({ version: 2, kind: 'event', method: 'context/changed', payload: { contextId: context.contextId, revision: context.revision } }); };
  const window = (windowId = 'fixture-window'): WindowContext => {
    let context = contexts.get(windowId);
    if (!context) { context = { contextId: `context-${++contextSerial}`, windowId, revision: 0, selectionStamp: randomUUID(), conversationSessionId:null, activeTabId: null, tabs: new Map(), grants: new Map(), manualVersions:new Map() }; contexts.set(windowId, context); }
    return context;
  };
  const addTab = (data: { tabId?: string; windowId?: string; url?: string; title?: string; documentId?: string | null;
    text?: string; truncated?: boolean; creation?: NativeTabRecord['creation']; bindingSessionId?: string | null; sharedSessionIds?: readonly string[]; activate?: boolean } = {}) => {
    const context = window(data.windowId); const tabId = data.tabId ?? `tab-${++tabSerial}`;
    assert.equal(context.tabs.has(tabId), false);
    let creation = data.creation ?? { kind: 'independent' as const, userInitiated: true };
    if (creation.kind === 'user-link' && creation.sourceTabId && creation.sourceSessionId === undefined) {
      const sourceSessionId = context.tabs.get(creation.sourceTabId)?.record.bindingSessionId;
      if (sourceSessionId) creation = { ...creation, sourceSessionId };
    }
    const tab: Tab = { record: { tabId, url: data.url ?? `https://example.test/${tabId}`, title: data.title ?? `页面 ${tabId}`,
      documentId: data.documentId === undefined ? `document-${tabId}` : data.documentId, creation,
      bindingSessionId: data.bindingSessionId ?? null, sharedSessionIds: data.sharedSessionIds ?? [] },
      text: data.text ?? `CONTROLLED-PAGE-${tabId}`, truncated: data.truncated ?? false, linkedStamp: randomUUID() };
    context.tabs.set(tabId, tab); if (data.activate || context.activeTabId === null) context.activeTabId = tabId;
    changed(context); return { tabId, tab, context };
  };
  const find = (tabId: string, windowId = 'fixture-window') => {
    const context = window(windowId); const tab = context.tabs.get(tabId); assert.ok(tab, 'fixture tab exists'); return { context, tab };
  };
  const document = (context: WindowContext, tab: Tab): BrowserDocument => {
    assert.notEqual(tab.record.documentId, null);
    return { profileId: 'fixture-profile', windowId: context.windowId, tabId: tab.record.tabId,
      documentId: tab.record.documentId!, url: tab.record.url, title: tab.record.title };
  };
  const conversationFact = (id:string) => {const surface=surfaces.get(id);assert.ok(surface);
    return {sessionId:surface.context.conversationSessionId,stamp:surface.conversationStamp};};
  const chooseConversation = (id:string,sid:string) => {
    const surface=surfaces.get(id);assert.ok(surface);const context=surface.context;
    if(context.conversationSessionId!==sid){context.conversationSessionId=sid;
      for(const row of surfaces.values())if(row.context===context)row.conversationStamp=randomUUID();
      changed(context);}
    return conversationFact(id);
  };
  const respond = (packet: Packet) => {
    const context = [...contexts.values()].find(value => value.contextId === packet.payload.contextId);
    if (!context) throw new Error('fixture window context missing');
    requests.push(packet);
    if (packet.method === 'context/conversation-view') {
      assert.equal(options.conversationViewVersion, 1);
      if(options.conversationLifecycleVersion===1&&!options.conversationViewReply){
        const p=packet.payload, before=conversationFact(p.surfaceId);
        assert.equal(surfaces.get(p.surfaceId)?.context,context);
        if(p.operation==='state'){assert.deepEqual(Object.keys(p).sort(),['contextId','operation','surfaceId']);return before;}
        if(p.expectedStamp!==before.stamp)throw Error('stale-document');
        if(p.operation==='select')return chooseConversation(p.surfaceId,p.sessionId);
        assert.equal(p.operation,'seed');assert.equal(context.grants.has(p.sessionId),false);
        assert.notEqual(before.sessionId,p.sessionId);
        const source=p.currentSource,tab=source&&context.tabs.get(source.sourceId);
        const matched=tab&&context.activeTabId===source.sourceId&&context.selectionStamp===source.expectedSelectionStamp
          &&tab.linkedStamp===source.sourceStamp;
        const seededTabId=matched?tab.record.tabId:null;
        context.grants.set(p.sessionId,{revision:1,tabIds:seededTabId?[seededTabId]:[],
          documents:matched&&tab.record.documentId?[document(context,tab)]:[],referenceStamps:new Map(seededTabId?[[seededTabId,randomUUID()]]:[])});
        if(matched)tab.record={...tab.record,sharedSessionIds:[...tab.record.sharedSessionIds,p.sessionId]};
        return {...chooseConversation(p.surfaceId,p.sessionId),seededTabId};
      }
      assert.ok(options.conversationViewReply, 'view routing needs an explicit Native fixture');
      return options.conversationViewReply(packet.payload);
    }
    if(packet.method==='context/download-status'){
      assert.equal(options.navigationVersion,3,'source-independent download status is a v3 contract');
      assert.ok(options.downloadStatusReply,'download status needs an explicit Native fixture');
      return options.downloadStatusReply(packet.payload);
    }
    if(packet.method==='context/tab-command'){
      assert.ok(options.tabCommandReply,'browser commands need an explicit Native fixture');
      return options.tabCommandReply(packet.payload);
    }
    if (packet.method === 'context/catalog') {
      if (catalogFailures > 0) { --catalogFailures; throw new Error('controlled catalog failure'); }
      if (packet.payload.revision !== undefined) assert.equal(packet.payload.revision, context.revision, 'stale catalog');
      const cursor = packet.payload.cursor ?? 0; const tabs = [...context.tabs.values()].map(tab => ({ ...structuredClone(tab.record),
        navigationStamp: tab.linkedStamp,
        ...options.captureReply ? { captureDocument: document(context, tab) } : {} }));
      const result = { revision: context.revision, activeTabId: context.activeTabId, selectionStamp: context.selectionStamp, tabs: tabs.slice(cursor, cursor + 32), nextCursor: cursor + 32 < tabs.length ? cursor + 32 : null,
        ...options.conversationLifecycleVersion===1?{conversationSessionId:context.conversationSessionId}:{},
        ...options.captureReply ? { captureSupported: true, captureMultiSupported: true } : {},
        ...options.selectionSupported !== false ? { selectionSupported: true, pendingSelectionIds: [...(context.tabs.get(context.activeTabId ?? '')?.quotes?.values() ?? [])]
          .filter(quote => { const tab = context.tabs.get(quote.document.tabId)!; return same(quote.document, document(context, tab)) && quote.sessionId === (tab.record.bindingSessionId ?? ''); }).map(quote => quote.selectionId) } : {} };
      return options.catalogReply ? options.catalogReply(packet.payload,result) : result;
    }
    if (packet.method === 'context/bind') {
      const tab = context.tabs.get(String(packet.payload.tabId)); assert.ok(tab);
      if (tab.record.bindingSessionId !== null && tab.record.bindingSessionId !== packet.payload.sessionId) {
        throw new Error('stale-document');
      }
      for (const [id, quote] of tab.quotes ?? []) if (!quote.sessionId) tab.quotes!.set(id, { ...quote, sessionId: packet.payload.sessionId });
      if (tab.record.bindingSessionId !== packet.payload.sessionId) { tab.record = { ...tab.record, bindingSessionId: packet.payload.sessionId }; changed(context); }
      return { sessionId: packet.payload.sessionId };
    }
    if (packet.method === 'context/workspace') {
      assert.equal(options.workspaceVersion, 1); assert.ok(options.workspaceReply); return options.workspaceReply(packet.payload);
    }
    if (packet.method === 'context/workspace-preview') {
      assert.equal(options.workspacePreviewVersion, 1); assert.ok(options.workspacePreviewReply);
      return options.workspacePreviewReply(packet.payload);
    }
    if (packet.method === 'context/navigation-bind' || packet.method === 'context/navigation' || packet.method === 'context/navigation-end') {
      assert.ok([1,2,3].includes(options.navigationVersion??0), 'navigation uses an explicitly supported Native owner'); assert.ok(options.navigationReply, 'navigation has a controlled Native owner');
      return options.navigationReply(packet.method, packet.payload);
    }
    const sid = String(packet.payload.sessionId);
    if (packet.method === 'context/action-permission') {
      options.onPermission?.(packet.payload);
      const surface = surfaces.get(packet.payload.surfaceId);
      assert.ok(surface && surface.context === context, 'Native permission requires the actual originating surface');
      let state = actionPermissions.get(sid);
      if (!state) { state = { allowed: options.preauthorizedActions === true, revision: options.preauthorizedActions ? 1 : 0,
        scope: options.preauthorizedActions ? 'session' : 'none' }; actionPermissions.set(sid, state); }
      if (packet.payload.operation === 'revoke') { state.allowed = false; state.scope = 'none'; state.revision++; taskActionOwners.delete(sid); }
      else if (packet.payload.operation === 'grant') {
        assert.ok(packet.payload.scope === 'task' || packet.payload.scope === 'session', 'grant duration is explicit');
        assert.ok(typeof packet.payload.requestId === 'string' && packet.payload.requestId.length > 0, 'grant has an exact RID');
        if (packet.payload.revision !== state.revision || context.grants.get(sid)?.revision !== packet.payload.readRevision) throw new Error('stale-document');
        state.allowed = true; state.scope = packet.payload.scope; state.revision++;
        if (state.scope === 'task') taskActionOwners.set(sid, packet.payload.requestId); else taskActionOwners.delete(sid);
      } else assert.equal(packet.payload.operation, 'state');
      if (options.permissionReply) return options.permissionReply(packet.payload, { ...state });
      return { ...state };
    }
    if (packet.method === 'context/action-end') {
      const state = actionPermissions.get(sid);
      if (state?.scope === 'task' && taskActionOwners.get(sid) === packet.payload.requestId) {
        state.allowed = false; state.scope = 'none'; state.revision++; taskActionOwners.delete(sid);
      }
      // A grant can commit before begin/its receipt. Retirement precedes even
      // custom failed or delayed stop replies and cannot clear another RID.
      return options.actionReply ? options.actionReply(packet.method, packet.payload) : { inputStopped: true };
    }
    if (packet.method === 'context/action-begin' || packet.method === 'context/action') {
      const state = actionPermissions.get(sid);
      if (!state?.allowed || state.revision !== packet.payload.permissionRevision
        || state.scope === 'task' && taskActionOwners.get(sid) !== packet.payload.requestId) throw new Error('not-shared');
    }
    if (packet.method.startsWith('context/action') && options.actionReply) return options.actionReply(packet.method, packet.payload);
    if (packet.method.startsWith('context/capture-') && options.captureReply) return options.captureReply(packet.method, packet.payload);
    if (packet.method.startsWith('context/screenshot-') && options.screenshotReply) return options.screenshotReply(packet.method, packet.payload);
    if (packet.method.startsWith('context/workspace-screenshot-') && options.workspaceScreenshotReply) return options.workspaceScreenshotReply(packet.method, packet.payload);
    if (packet.method === 'context/selection' || packet.method === 'context/ack-selection') {
      const tab = context.tabs.get(String(packet.payload.document.tabId)); assert.ok(tab);
      assert.equal(context.activeTabId, tab.record.tabId); assert.equal(tab.record.bindingSessionId, sid);
      assert.ok(same(document(context, tab), packet.payload.document));
      if (packet.method === 'context/ack-selection') {
        if (quoteAckFailures > 0) { --quoteAckFailures; throw new Error('controlled ack before commit failure'); }
        const quote = tab.quotes?.get(packet.payload.intentId);
        if (quote) { assert.equal(quote.sessionId, sid); tab.quotes!.delete(quote.selectionId); changed(context); }
        return { accepted: true };
      }
      if (selectionFailures > 0) { --selectionFailures; throw new Error('timeout'); }
      if (packet.payload.intentId) {
        const quote = tab.quotes?.get(packet.payload.intentId); assert.ok(quote && quote.sessionId === sid && same(quote.document, document(context, tab)));
        if (quote.text.length > 8000) throw new Error('selection-too-large');
        const {sharingDenied, sharingSpent, ...text} = quote;
        return text;
      }
      if (!tab.selectedText) throw new Error('no-selection');
      return { selectionId: randomUUID(), sessionId: sid, document: document(context, tab), capturedAt: new Date().toISOString(), text: tab.selectedText };
    }
    if (packet.method === 'context/open-branch') {
      assert.deepEqual(Object.keys(packet.payload).sort(), ['catalogRevision','contextId','document','expectedSessionId','sessionId','tabId']);
      const tab=context.tabs.get(String(packet.payload.tabId));assert.ok(tab);
      if(context.revision!==packet.payload.catalogRevision||context.activeTabId!==tab.record.tabId
        ||tab.record.bindingSessionId!==packet.payload.expectedSessionId)throw new Error('controlled stale branch');
      if(packet.payload.document===null)assert.equal(tab.record.documentId,null);else assert.ok(same(document(context,tab),packet.payload.document));
      const previous=String(packet.payload.expectedSessionId),old=context.grants.get(previous);
      assert.notEqual(sid,previous);assert.equal(context.grants.has(sid),false);
      context.grants.delete(previous);
      if(old)context.grants.set(sid,{revision:old.revision+1,tabIds:[...old.tabIds],documents:structuredClone(old.documents),
        referenceStamps:new Map(old.tabIds.map(id=>[id,randomUUID()]))});
      for(const target of context.tabs.values())target.record={...target.record,
        bindingSessionId:target.record.bindingSessionId===previous?sid:target.record.bindingSessionId,
        sharedSessionIds:target.record.sharedSessionIds.map(id=>id===previous?sid:id)};
      changed(context);return{sessionId:sid};
    }
    if (packet.method === 'context/rebind' || packet.method === 'context/open-session') {
      const history = packet.method === 'context/open-session';
      assert.deepEqual(Object.keys(packet.payload).sort(), ['catalogRevision', 'contextId', 'document', 'expectedSessionId', 'sessionId', 'tabId']);
      const tab = context.tabs.get(String(packet.payload.tabId)); assert.ok(tab);
      assert.equal(context.revision, packet.payload.catalogRevision);
      assert.equal(context.activeTabId, tab.record.tabId);
      assert.equal(tab.record.bindingSessionId, packet.payload.expectedSessionId);
      assert.notEqual(sid, packet.payload.expectedSessionId); if (!history) assert.equal(context.grants.has(sid), false);
      if (packet.payload.document === null) assert.equal(tab.record.documentId, null);
      else assert.ok(same(document(context, tab), packet.payload.document));
      const old = context.grants.get(packet.payload.expectedSessionId);
      if (old) {
        if (old.tabIds.includes(tab.record.tabId)) {
          old.tabIds = old.tabIds.filter(id => id !== tab.record.tabId);
          old.referenceStamps.delete(tab.record.tabId);
          old.documents = old.documents.filter(doc => doc.tabId !== tab.record.tabId); ++old.revision;
        }
        if (!old.tabIds.length) context.grants.delete(packet.payload.expectedSessionId);
      }
      if (!history) context.grants.set(sid, { revision: 1, tabIds: [tab.record.tabId],
        documents: packet.payload.document === null ? [] : [structuredClone(packet.payload.document)],
        referenceStamps:new Map([[tab.record.tabId,randomUUID()]]) });
      tab.record = { ...tab.record, bindingSessionId: sid,
        sharedSessionIds: [...tab.record.sharedSessionIds.filter(id => id !== packet.payload.expectedSessionId), ...history ? [] : [sid]] };
      changed(context); return history ? { tabId: tab.record.tabId } : { sessionId: sid };
    }
    if (packet.method === 'context/open-link') {
      if ('viewStamp' in packet.payload && options.showWorkspaceLink) return options.showWorkspaceLink(packet.payload);
      assert.deepEqual(Object.keys(packet.payload).sort(), ['contextId', 'sessionId', 'sourceTabId', 'url']);
      const source = context.tabs.get(String(packet.payload.sourceTabId));
      assert.ok(source); assert.equal(context.activeTabId, source.record.tabId);
      assert.equal(source.record.bindingSessionId, sid);
      assert.equal(normalizeBrowserLink(packet.payload.url), packet.payload.url);
      const tab = addTab({ windowId: context.windowId, url: packet.payload.url, activate: true,
        creation: { kind: 'user-link', userInitiated: true, sourceTabId: source.record.tabId, sourceSessionId: sid } });
      return { tabId: tab.tabId };
    }
    if (packet.method === 'context/pins') {
      if (pinsFailures > 0) { --pinsFailures; throw new Error('controlled pins failure before mutation'); }
      assert.ok(Array.isArray(packet.payload.tabIds) && packet.payload.tabIds.length <= 10);
      assert.equal(new Set(packet.payload.tabIds).size, packet.payload.tabIds.length);
      for (const id of packet.payload.tabIds) assert.ok(context.tabs.has(id));
      if (packet.payload.expectedNavigation) {
        assert.equal(options.navigationSharingVersion, 1);
        const {tabId, stamp} = packet.payload.expectedNavigation;
        const tab = context.tabs.get(tabId);
        if (!packet.payload.tabIds.includes(tabId) || !tab || tab.linkedStamp !== stamp || tab.record.bindingSessionId !== sid)
          throw new Error('stale-document');
      }
      for (const doc of packet.payload.documents) {
        assert.equal(Object.keys(doc).length, 6); assert.ok(packet.payload.tabIds.includes(doc.tabId));
        const tab = context.tabs.get(doc.tabId); assert.ok(tab); assert.ok(same(doc, document(context, tab)));
      }
      const prior = context.grants.get(sid); const docs = packet.payload.documents as BrowserDocument[];
      const intent = packet.payload.sharingIntent;
      let quote: QuoteIntent | undefined;
      if (intent) {
        assert.equal(options.quoteSharingVersion, 1);
        assert.equal(packet.payload.expectedRevision, undefined);
        assert.equal(packet.payload.expectedNavigation, undefined);
        assert.equal(packet.payload.observation, undefined);
        if (intent.kind === 'manual') {
          assert.ok(Number.isInteger(intent.version) && intent.version > 0 && intent.version <= 0x7fff_ffff);
          if (intent.version <= (context.manualVersions.get(sid) ?? 0))
            return {intentApplied:false,...prior ? {revision:prior.revision} : {}};
          if (!context.manualVersions.has(sid) && context.manualVersions.size >= 1024) throw new Error('unavailable');
        } else if (intent.kind === 'quote') {
          const tab = context.tabs.get(intent.document.tabId);
          quote = tab?.quotes?.get(intent.intentId);
          if (!quote || quote.sessionId !== sid || !same(quote.document, intent.document) ||
              !same(intent.document, document(context, tab!))) throw new Error('stale-document');
          const permitted = new Set([...(prior?.tabIds ?? []), intent.document.tabId]);
          if (packet.payload.tabIds.length !== permitted.size || packet.payload.tabIds.some((id:string)=>!permitted.has(id)))
            throw new Error('scope-mismatch');
          if (!docs.some(doc=>same(doc,intent.document))) throw new Error('stale-document');
          for (const id of permitted) {
            if(id === intent.document.tabId) continue;
            const before=prior?.documents.find(doc=>doc.tabId === id), after=docs.find(doc=>doc.tabId === id);
            if(!!before !== !!after || before && !same(before,after!)) throw new Error('stale-document');
          }
          if (quote.sharingDenied || quote.sharingSpent) throw new Error('quote-sharing-retired');
        } else assert.fail('unknown sharing intent');
      }
      const identical = prior && JSON.stringify(prior.tabIds) === JSON.stringify(packet.payload.tabIds)
        && prior.documents.length === docs.length && prior.documents.every((doc, index) => same(doc, docs[index]!));
      if ('expectedRevision' in packet.payload) {
        if (!identical || prior.revision !== packet.payload.expectedRevision) throw new Error('stale-document');
        return { revision: prior.revision };
      }
      const grant = { revision: identical ? prior.revision : (prior?.revision ?? 0) + 1, tabIds: [...packet.payload.tabIds], documents: docs.map(doc => ({ ...doc })),
        referenceStamps:new Map<string,string>((packet.payload.tabIds as string[]).map(id=>[id,prior?.referenceStamps.get(id)??randomUUID()])) };
      if (quote) quote.sharingSpent = true;
      if (intent?.kind === 'manual') {
        context.manualVersions.set(sid,intent.version);
        for (const tab of context.tabs.values()) if (!grant.tabIds.includes(tab.record.tabId))
          for (const quote of tab.quotes?.values() ?? [])
            if (!quote.sessionId || quote.sessionId === sid) quote.sharingDenied = true;
      }
      context.grants.set(sid, grant);
      let replicaChanged = false;
      for (const tab of context.tabs.values()) {
        const ids = new Set(tab.record.sharedSessionIds); const had = ids.has(sid);
        if (grant.tabIds.includes(tab.record.tabId)) ids.add(sid); else ids.delete(sid);
        if (had !== ids.has(sid)) { tab.record = { ...tab.record, sharedSessionIds: [...ids] }; replicaChanged = true; }
      }
      if (replicaChanged) changed(context);
      if (pinsAckFailure) {
        const afterCommit = pinsAckFailure; pinsAckFailure = undefined;
        afterCommit(); throw new Error('timeout');
      }
      return { revision: grant.revision, ...intent?.kind === 'manual' ? {intentApplied:true} : {} };
    }
    if (packet.method === 'context/read-linked-scope' || packet.method==='context/reference-scope') {
      assert.ok(options.linkedReadSupported);
      const origin = surfaces.get(packet.payload.originSurfaceId);
      assert.ok(origin?.visible && origin.context === context);
      const reference=packet.method==='context/reference-scope';
      if(reference){assert.ok([1,2,3].includes(options.linkedViewReadVersion!));assert.ok(options.verifyReference);options.verifyReference(packet.payload,false);}
      else {assert.equal(context.tabs.get(context.activeTabId ?? '')?.record.bindingSessionId, sid);
        assert.equal(context.tabs.get(packet.payload.originTabId)?.record.bindingSessionId, sid);}
      const grants = packet.payload.sources.map(({ contextId, document: expected }: { contextId: string; document: BrowserDocument }) => {
        const target = [...contexts.values()].find(candidate => candidate.contextId === contextId);
        assert.ok(target && (target !== context || reference && [2,3].includes(options.linkedViewReadVersion!)));
        const grant = target.grants.get(sid);
        assert.ok(grant);
        const tab = target.tabs.get(expected.tabId);
        assert.ok(tab && grant.tabIds.includes(expected.tabId));
        assert.ok(same(document(target, tab), expected));
        const targetStamp=reference&&options.linkedViewReadVersion===3
          ? tab.linkedStamp+'-'+grant.referenceStamps.get(expected.tabId)! : tab.linkedStamp;
        return { contextId, tabId: expected.tabId, documentId: expected.documentId, url: expected.url, revision: grant.revision, targetStamp };
      });
      const proof = { originStamp: reference?packet.payload.originViewStamp:origin.linkedStamp, requestId: packet.payload.requestId, sessionId: sid, grants,...reference?{purpose:'conversation-reference'}:{} };
      if (packet.payload.expected) assert.deepEqual(proof, packet.payload.expected);
      return proof;
    }
    if(packet.method==='context/reference-read'){
      assert.ok([1,2,3].includes(options.linkedViewReadVersion!));assert.ok(options.verifyReference);options.verifyReference(packet.payload,true);
      const source=surfaces.get(String(packet.payload.originSurfaceId));assert.ok(source?.visible&&(source.context!==context||[2,3].includes(options.linkedViewReadVersion!)));
      assert.equal(packet.payload.originStamp,packet.payload.originViewStamp);
    } else if (packet.method === 'context/read-linked') {
      assert.ok(options.linkedReadSupported);
      const surface = surfaces.get(String(packet.payload.originSurfaceId));
      const origin = surface?.context;
      if (!surface?.visible || !origin || origin === context
        || origin.tabs.get(origin.activeTabId ?? '')?.record.bindingSessionId !== sid
        || origin.tabs.get(String(packet.payload.originTabId))?.record.bindingSessionId !== sid) throw new Error('scope-mismatch');
      if (packet.payload.originStamp !== surface.linkedStamp) throw new Error('stale-document');
    } else if (packet.method !== 'context/read-created') {
      assert.equal(packet.method, 'context/read');
    }
    const grant = context.grants.get(sid);
    if (!grant || packet.payload.revision !== grant.revision) throw new Error('stale-document');
    const tab = context.tabs.get(String(packet.payload.document.tabId)); assert.ok(tab);
    if (packet.method === 'context/read-linked' || packet.method==='context/reference-read') {
      assert.ok(grant.tabIds.includes(tab.record.tabId));
      assert.equal(packet.payload.targetStamp, packet.method==='context/reference-read'&&options.linkedViewReadVersion===3
        ? tab.linkedStamp+'-'+grant.referenceStamps.get(tab.record.tabId)! : tab.linkedStamp);
    } else if (packet.method === 'context/read-created') {
      const state = actionPermissions.get(sid);
      assert.ok(state?.allowed && state.revision === packet.payload.permissionRevision);
      assert.ok(state.scope === 'session' || taskActionOwners.get(sid) === packet.payload.requestId);
      assert.equal(tab.record.creation.kind, 'assistant-task');
      assert.equal(tab.record.creation.sourceSessionId, sid);
      assert.ok(!grant.tabIds.includes(tab.record.tabId));
    } else assert.ok(grant.documents.some(doc => same(doc, packet.payload.document)));
    assert.ok(same(document(context, tab), packet.payload.document));
    if (nextReadError) { const code = nextReadError; nextReadError = undefined; throw new Error(code); }
    if (packet.payload.query && options.pageReply) return { version: 1, sessionId: sid, ...document(context, tab),
      capturedAt: new Date().toISOString(), truncated: true, ...options.pageReply(packet.payload) as object };
    return { version: 1, sessionId: sid, ...document(context, tab), text: tab.text,
      capturedAt: new Date().toISOString(), truncated: tab.truncated };
  };
  output.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4 && buffer.length >= buffer.readUInt32LE() + 4) {
      const length = buffer.readUInt32LE(); const packet = JSON.parse(buffer.subarray(4, length + 4).toString('utf8')) as Packet;
      buffer = buffer.subarray(4 + length); packets.push(packet);
      if (packet.kind === 'response') {
        const pending = opens.get(packet.id); opens.delete(packet.id);
        if (packet.ok) pending?.resolve(); else pending?.reject(new Error('fixture registration refused'));
      } else if (packet.kind === 'request') {
        void Promise.resolve().then(async () => {
          const reading = ['context/read', 'context/read-linked', 'context/read-created'].includes(packet.method!);
          const verifyLinked = ['context/read-linked-scope','context/reference-scope'].includes(packet.method!) && !!packet.payload.expected;
          const gate = packet.method === 'context/selection' ? selectionGate : packet.method === 'context/pins' ? shareGate : reading && (!readTarget || packet.payload.document.tabId === readTarget) ? readGate
            : ['context/rebind','context/open-session','context/open-branch'].includes(packet.method) ? rebindGate : packet.method === 'context/catalog' ? packet.payload.cursor ? catalogGate : firstCatalogGate
            : packet.method === 'context/open-link' ? linkGate : verifyLinked ? linkedScopeGate : undefined;
          if (gate) { if (packet.method === 'context/selection') selectionGate = undefined; else if (packet.method === 'context/pins') shareGate = undefined; else if (reading) { readGate = undefined; readTarget = undefined; }
            else if (packet.method === 'context/open-link') linkGate = undefined; else if (['context/rebind','context/open-session','context/open-branch'].includes(packet.method)) rebindGate = undefined;
            else if (verifyLinked) linkedScopeGate = undefined; else if (packet.method === 'context/catalog' && !packet.payload.cursor) firstCatalogGate = undefined; else catalogGate = undefined;
            gate.entered.resolve(); await gate.release.promise; }
          const result = respond(packet);
          const replyGate = packet.method === 'context/conversation-view' && ['select','seed'].includes(packet.payload.operation) ? conversationViewReplyGate
            : packet.method === 'context/open-link' ? linkReplyGate
            : ['context/rebind','context/open-session','context/open-branch'].includes(packet.method) ? rebindReplyGate
            : ['context/read-linked','context/reference-read'].includes(packet.method) ? linkedReadReplyGate
            : packet.method === 'context/reference-scope' && !packet.payload.expected ? referenceScopeReplyGate : undefined;
          if (replyGate) {
            if (packet.method === 'context/conversation-view') conversationViewReplyGate = undefined;
            else if (['context/read-linked','context/reference-read'].includes(packet.method)) linkedReadReplyGate = undefined;
            else if (packet.method === 'context/reference-scope') referenceScopeReplyGate = undefined;
            else if (['context/rebind','context/open-session','context/open-branch'].includes(packet.method)) rebindReplyGate = undefined;
            else linkReplyGate = undefined;
            replyGate.entered.resolve(); await replyGate.release.promise;
          }
          return result;
        }).then(result => send({ version: 2, kind: 'response', id: packet.id, ok: true, result }),
          error => {
            send({ version: 2, kind: 'response', id: packet.id, ok: false,
              error: error instanceof Error && ['unavailable', 'no-selection', 'selection-too-large', 'busy', 'timeout', 'canceled', 'unsupported-page', 'page-loading', 'protocol-error',
                'observation-required', 'control-changed', 'invalid-target', 'foreground-required', 'range-exhausted', 'scope-mismatch',
                'submission-unavailable', 'tab-close-requires-background', 'quote-sharing-retired'].includes(error.message) ? error.message : 'stale-document' });
            if (packet.method === 'context/read') options.onReadFailure?.(packet.payload);
          });
      }
    }
  });
  const browser = new NativeBrowserClient({ input, output, timeoutMs: options.timeoutMs, onPreparationFact: options.onPreparationFact });
  const pause = (kind: 'share' | 'read' | 'catalog' | 'catalog-first' | 'link' | 'link-reply' | 'rebind' | 'rebind-reply' | 'selection' | 'linked-read-reply' | 'linked-scope' | 'conversation-view-reply' | 'reference-scope-reply') => {
    const gate = { entered: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() };
    if (kind === 'conversation-view-reply') conversationViewReplyGate = gate;
    else if (kind === 'selection') selectionGate = gate; else if (kind === 'share') shareGate = gate; else if (kind === 'read') readGate = gate; else if (kind === 'catalog') catalogGate = gate; else if (kind === 'catalog-first') firstCatalogGate = gate;
    else if (kind === 'linked-read-reply') linkedReadReplyGate = gate;
    else if (kind === 'reference-scope-reply') referenceScopeReplyGate = gate;
    else if (kind === 'linked-scope') linkedScopeGate = gate;
    else if (kind === 'link') linkGate = gate; else if (kind === 'rebind') rebindGate = gate; else if (kind === 'rebind-reply') rebindReplyGate = gate; else linkReplyGate = gate;
    return { entered: gate.entered.promise, resume: () => gate.release.resolve() };
  };
  return { browser, input, output, requests, packets, contexts, surfaces, addTab, conversationFact, chooseConversation,
    selectText(tabId: string, text: string, windowId = 'fixture-window') { find(tabId, windowId).tab.selectedText = text; },
    offerSelection(tabId: string, windowId = 'fixture-window') {
      const { context, tab } = find(tabId, windowId); assert.ok(tab.selectedText);
      const quote = { selectionId: randomUUID(), sessionId: tab.record.bindingSessionId ?? '', document: document(context, tab), capturedAt: new Date().toISOString(), text: tab.selectedText, sharingDenied: false, sharingSpent: false };
      (tab.quotes ??= new Map()).set(quote.selectionId, quote); changed(context); return quote.selectionId;
    },
    pauseNextSelection: () => pause('selection'),
    failNextSelection(count = 1) { selectionFailures = count; },
    failNextQuoteAck(count = 1) { quoteAckFailures = count; },
    failNextPins(count = 1) { pinsFailures = count; },
    /** Controlled Native commit succeeds, then its acknowledgement is lost. */
    failNextPinsAck(afterCommit: () => void) { pinsAckFailure = afterCommit; },
    failNextCatalog(count = 1) { catalogFailures = count; },
    emitChanged(count = 1, windowId = 'fixture-window') { const context = window(windowId); for (let i = 0; i < count; i++) changed(context); },
    pauseNextShare: () => pause('share'), pauseNextRead: (tabId?: string) => { readTarget = tabId; return pause('read'); }, pauseNextCatalogPage: () => pause('catalog'),
    pauseNextCatalog: () => pause('catalog-first'),
    pauseNextLinkedReadReply: () => pause('linked-read-reply'),
    pauseNextReferenceScopeReply: () => pause('reference-scope-reply'),
    pauseNextLinkedScope: () => pause('linked-scope'),
    pauseNextConversationViewReply: () => pause('conversation-view-reply'),
    failNextRead(code: NonNullable<typeof nextReadError>) { nextReadError = code; },
    pauseNextRebind: () => pause('rebind'), pauseNextRebindReply: () => pause('rebind-reply'),
    pauseNextLink: () => pause('link'), pauseNextLinkReply: () => pause('link-reply'),
    activate(tabId: string, windowId = 'fixture-window') { const { context } = find(tabId, windowId); context.activeTabId = tabId; context.selectionStamp = randomUUID(); changed(context); },
    navigate(tabId: string, data: { url?: string; title?: string; documentId?: string | null; text?: string; truncated?: boolean }, windowId = 'fixture-window') {
      const { context, tab } = find(tabId, windowId);
      const before = tab.record;
      tab.record = { ...tab.record, url: data.url ?? tab.record.url, title: data.title ?? tab.record.title,
        documentId: data.documentId === undefined ? `document-${tabId}-${++tabSerial}` : data.documentId };
      // A physical navigation advances its epoch even for PDF reloads whose
      // public document identity remains null at the same URL.
      tab.linkedStamp = randomUUID();
      if (tab.record.url !== before.url || tab.record.documentId !== before.documentId) {
        if (options.linkedReadSupported) for (const grant of context.grants.values()) grant.documents = grant.documents.filter(doc => doc.tabId !== tabId);
      }
      if (data.text !== undefined) tab.text = data.text; if (data.truncated !== undefined) tab.truncated = data.truncated; changed(context);
    },
    closeTab(tabId: string, windowId = 'fixture-window') { const { context } = find(tabId, windowId); context.tabs.delete(tabId);
      if (context.activeTabId === tabId) context.activeTabId = context.tabs.keys().next().value ?? null; changed(context); },
    async open(id: string = randomUUID(), windowId = 'fixture-window') {
      const context = window(windowId);
      if (!context.tabs.size) addTab({ tabId: `tab-${id}`, windowId, creation: { kind: 'existing', userInitiated: null }, activate: true });
      const token = randomBytes(32).toString('hex'); surfaces.set(id, { token, context, visible: true, linkedStamp: randomUUID(),conversationStamp:randomUUID() });
      const requestId = randomUUID(); const opened = new Promise<void>((resolve, reject) => opens.set(requestId, { resolve, reject }));
      send({ version: 2, kind: 'request', id: requestId, method: 'surface/open', payload: { surfaceId: id, capability: token,
        ...options.pageReply || options.linkedReadSupported ? { pageReadSupported: true,
          ...options.pageReadVersion === null ? {} : { pageReadVersion: options.pageReadVersion ?? NATIVE_PAGE_READ_VERSION } } : {},
        ...options.linkedReadSupported ? { linkedReadSupported: true } : {},
        ...options.linkedViewReadVersion?{linkedViewReadVersion:options.linkedViewReadVersion}:{},
        ...options.linkedActionSupported ? { linkedActionSupported: true } : {},
        branchVersion:1,
        ...options.conversationViewVersion === undefined ? {} : {conversationViewVersion: options.conversationViewVersion},
        ...options.conversationLifecycleVersion === undefined ? {} : {conversationLifecycleVersion:options.conversationLifecycleVersion},
        ...options.quoteSharingVersion === undefined ? {} : {quoteSharingVersion:options.quoteSharingVersion},
        ...options.createdTabSharingVersion === undefined ? {} : {createdTabSharingVersion:options.createdTabSharingVersion},
        ...options.requestOwnerVersion === undefined ? {} : {requestOwnerVersion: options.requestOwnerVersion},
        ...options.workspaceVersion === undefined ? {} : {workspaceVersion: options.workspaceVersion},
        ...options.workspaceActionsVersion === undefined ? {} : {workspaceActionsVersion: options.workspaceActionsVersion},
        ...options.workspaceHoverVersion === undefined ? {} : {workspaceHoverVersion: options.workspaceHoverVersion},
        ...options.workspaceClickTabCreationVersion === undefined ? {} : {workspaceClickTabCreationVersion: options.workspaceClickTabCreationVersion},
        ...options.workspaceScreenshotVersion === undefined ? {} : {workspaceScreenshotVersion: options.workspaceScreenshotVersion},
        ...options.workspaceDownloadsVersion === undefined ? {} : {workspaceDownloadsVersion: options.workspaceDownloadsVersion},
        ...options.workspaceControlVersion === undefined ? {} : {workspaceControlVersion: options.workspaceControlVersion},
        ...options.workspaceCurrentSourceVersion === undefined ? {} : {workspaceCurrentSourceVersion: options.workspaceCurrentSourceVersion},
        ...options.workspacePreviewVersion === undefined ? {} : {workspacePreviewVersion: options.workspacePreviewVersion},
        ...options.screenshotVersion === undefined ? {} : {screenshotVersion:options.screenshotVersion},
        ...options.tabCommandReply?{tabCommandVersion:1}: {},
        ...options.navigationVersion !== undefined ? {navigationVersion: options.navigationVersion} : {},
        ...options.navigationSharingVersion !== undefined ? {navigationSharingVersion: options.navigationSharingVersion} : {},
        ...options.actionReply ? { actionsVersion: options.actionsVersion ?? NATIVE_ACTION_VERSION } : {},
        contextId: context.contextId, scope: { profileId: 'fixture-profile', windowId } } }); await opened;
      return { id, token, contextId: context.contextId, windowId, tabId: context.activeTabId!, surface: context.tabs.get(context.activeTabId!)! };
    },
    setSurfaceVisible(id: string, visible: boolean) {
      const surface = surfaces.get(id)!;
      if (!visible && surface.visible) surface.linkedStamp = randomUUID();
      surface.visible = visible;
    },
    closeSurface(id: string) { send({ version: 2, kind: 'event', method: 'surface/closed', payload: { surfaceId: id } }); surfaces.delete(id); },
    interruptActions(contextId: string, sessionId: string, requestId: string) {
      send({ version: 2, kind: 'event', method: 'context/action-interrupted', payload: { contextId, sessionId, requestId } });
    },
    closeContext(windowId = 'fixture-window') { const context = contexts.get(windowId); if (!context) return;
      send({ version: 2, kind: 'event', method: 'context/closed', payload: { contextId: context.contextId } }); contexts.delete(windowId);
      for (const [id, surface] of surfaces) if (surface.context === context) surfaces.delete(id); },
    async close() { referenceScopeReplyGate?.release.resolve(); conversationViewReplyGate?.release.resolve(); rebindGate?.release.resolve(); rebindReplyGate?.release.resolve(); shareGate?.release.resolve(); readGate?.release.resolve(); catalogGate?.release.resolve(); firstCatalogGate?.release.resolve(); linkGate?.release.resolve(); linkReplyGate?.release.resolve(); linkedReadReplyGate?.release.resolve(); linkedScopeGate?.release.resolve(); await browser.close();
      for (const pending of opens.values()) pending.reject(new Error('fixture disposed')); opens.clear(); },
  };
}
