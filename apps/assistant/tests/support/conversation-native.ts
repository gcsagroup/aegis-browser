import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createNativeFixture} from './native.ts';
import type {NativeConversationView} from '../../src/browser/conversation-view.ts';

/** Controlled Native protocol facts only; not a real browser or model test. */
export function conversationNative(options: {timeoutMs?: number; requestOwnerVersion?: number;
  conversationLifecycleVersion?:1;
  quoteSharingVersion?:1;
  catalogReply?: (payload:Record<string,any>,fact:Record<string,unknown>)=>unknown;
  linkedReadSupported?:boolean;
  linkedViewReadVersion?:number;
  pageReply?: (payload:Record<string,any>)=>unknown;
  workspaceVersion?: number;
  workspaceActionsVersion?: number;
  workspaceHoverVersion?: number;
  workspaceClickTabCreationVersion?: number;
  workspaceScreenshotVersion?: number;
  workspaceScreenshotReply?: (method:string,payload:Record<string,any>)=>unknown;
  workspaceDownloadsVersion?: number;
  workspaceControlVersion?: number;
  workspaceCurrentSourceVersion?: number;
  workspacePreviewVersion?: number;
  workspacePreviewReply?: (payload: Record<string, any>) => unknown;
  tabCommandReply?: (payload: Record<string, any>) => unknown;
  workspaceReply?: (payload: Record<string, any>) => unknown;
  bindReply?: (reply: Record<string, unknown>, payload: Record<string, any>) => unknown;
  endReply?: () => unknown;
  captureReply?: (method: string, payload: Record<string, any>) => unknown;
  beforeEnd?: (payload: Record<string, any>) => void;
  selectRefusal?: (payload: Record<string, any>) => string | undefined;
} = {}) {
  const views = new Map<string, NativeConversationView>();
  const leases = new Map<string, {token: string; ended: boolean; purpose: string; stamp?: string; sid: string}>();
  const fact = (surface: string) => {
    if(options.conversationLifecycleVersion===1)return native.conversationFact(surface);
    let value = views.get(surface);
    if (!value) {value = {sessionId: null, stamp: randomUUID()}; views.set(surface, value);}
    return value;
  };
  const native = createNativeFixture({tabCommandReply: options.tabCommandReply, timeoutMs:options.timeoutMs, conversationViewVersion: 1, requestOwnerVersion: options.requestOwnerVersion ?? 1,
    conversationLifecycleVersion:options.conversationLifecycleVersion,
    quoteSharingVersion:options.quoteSharingVersion,
    catalogReply:options.catalogReply,
    linkedReadSupported:options.linkedReadSupported,linkedViewReadVersion:options.linkedViewReadVersion,pageReply:options.pageReply,
    verifyReference(payload,requireLease){
      const view=fact(payload.originSurfaceId);
      if(view.sessionId!==payload.sessionId||view.stamp!==payload.originViewStamp)throw Error('stale-document');
      if(requireLease){const lease=leases.get(payload.requestId);
        if(!lease||lease.ended||lease.sid!==payload.sessionId||lease.purpose!=='conversation-view'||lease.stamp!==view.stamp)throw Error('scope-mismatch');}
    },
    captureReply: options.captureReply,
    workspaceVersion: options.workspaceVersion,
    workspaceActionsVersion: options.workspaceActionsVersion,
    workspaceHoverVersion: options.workspaceHoverVersion,
    workspaceClickTabCreationVersion: options.workspaceClickTabCreationVersion,
    workspaceScreenshotVersion: options.workspaceScreenshotVersion,
    workspaceScreenshotReply(method,payload){
      const lease=leases.get(payload.requestId);
      if(!lease||lease.sid!==payload.sessionId||lease.purpose!=='conversation-view'||lease.token!==payload.token
        ||lease.ended&&method!=='context/workspace-screenshot-release')throw Error('scope-mismatch');
      assert.ok(options.workspaceScreenshotReply);return options.workspaceScreenshotReply(method,payload);
    },
    workspaceDownloadsVersion: options.workspaceDownloadsVersion,
    workspaceControlVersion: options.workspaceControlVersion,
    workspaceCurrentSourceVersion: options.workspaceCurrentSourceVersion,
    workspacePreviewVersion: options.workspacePreviewVersion,
    workspacePreviewReply(payload) {
      const view = fact(payload.surfaceId);
      if (view.sessionId !== payload.sessionId || view.stamp !== payload.viewStamp) throw Error('stale-document');
      assert.ok(options.workspacePreviewReply); return options.workspacePreviewReply(payload);
    },
    workspaceReply(payload) {
      const lease = leases.get(payload.requestId);
      if (!lease || lease.ended || lease.purpose !== 'conversation-view' || lease.sid !== payload.sessionId || lease.token !== payload.token)
        throw Error('scope-mismatch');
      assert.ok(options.workspaceReply); return options.workspaceReply(payload);
    },
    navigationVersion: 3, actionsVersion: 1,
    ...options.conversationLifecycleVersion===1?{}:{conversationViewReply(payload:Record<string,any>) {
      const current = fact(payload.surfaceId);
      if (payload.operation === 'state') return current;
      assert.equal(payload.operation, 'select');
      if (payload.expectedStamp !== current.stamp) throw Error('stale-document');
      const refusal = options.selectRefusal?.(payload);
      if (refusal) throw Error(refusal);
      if (current.sessionId !== payload.sessionId) {
        views.set(payload.surfaceId, {sessionId: payload.sessionId, stamp: randomUUID()});
      }
      return fact(payload.surfaceId);
    }},
    navigationReply(method, payload) {
      if (method === 'context/navigation-end') {
        const lease = leases.get(payload.requestId);
        assert.ok(lease);
        assert.equal(lease?.token, payload.token); assert.equal(lease.sid, payload.sessionId);
        options.beforeEnd?.(payload);
        lease.ended = true; return options.endReply ? options.endReply() : {ended: true};
      }
      assert.equal(method, 'context/navigation-bind', 'this fixture does not perform browser operations');
      const purpose = payload.purpose ?? 'source-bound';
      if (purpose === 'conversation-view') {
        const current = fact(payload.surfaceId);
        if (current.stamp !== payload.viewStamp || current.sessionId !== payload.sessionId) throw Error('stale-document');
      }
      const prior = leases.get(payload.requestId);
      if (prior && (prior.ended || prior.purpose !== purpose || prior.sid !== payload.sessionId || prior.stamp !== payload.viewStamp)) throw Error('scope-mismatch');
      const lease = prior ?? {token: randomUUID(), ended: false, purpose, sid: payload.sessionId, stamp: payload.viewStamp};
      leases.set(payload.requestId, lease);
      const reply = purpose === 'conversation-view' ? {token: lease.token, purpose, viewStamp: payload.viewStamp}
        : {token: lease.token, sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
      return options.bindReply ? options.bindReply(reply, payload) : reply;
    },
  });
  return {native, leases, fact, replace(surface: string, sessionId: string) {
    if(options.conversationLifecycleVersion===1)native.chooseConversation(surface,sessionId);
    else views.set(surface, {sessionId, stamp: randomUUID()});}};
}
