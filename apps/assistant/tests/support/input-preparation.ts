import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import type {TestContext} from 'node:test';
import {WorkpageObserver} from '../../src/browser/workpage-observer.ts';
import type {WorkspacePage} from '../../src/browser/workspace.ts';
import {conversationNative} from './conversation-native.ts';

// Exercise the real Native client up to the private input ticket. A successful
// Playwright execution needs a real Page and is covered by browser scenarios.
export function inputPreparation(t: TestContext, page: WorkspacePage,
    options: NonNullable<Parameters<typeof conversationNative>[0]>) {
  const epoch = randomUUID(), sessionId = randomUUID().replaceAll('-', ''), targetId = randomUUID();
  const effects: string[] = [];
  let value = '';
  // Deterministic external Page boundary for transport tests. Exercise the
  // real sender and the finish-input acknowledgement, not browser geometry.
  const cdp = {
    async send(method:string) {
      switch (method) {
        case 'Page.getFrameTree': return {frameTree:{frame:{id:'main'}}};
        case 'Page.createIsolatedWorld': return {executionContextId:1};
        case 'DOM.resolveNode': return {object:{objectId:'control'}};
        case 'Runtime.callFunctionOn': return {result:{value:':nth-child(1)'}};
        case 'DOM.describeNode': return {node:{backendNodeId:2}};
        default: assert.fail(method);
      }
    },
    async detach() {}
  };
  const externalPage = {
    url:()=>page.url, on() {}, off() {},
    context:()=>({newCDPSession:async()=>cdp}),
    locator:()=>({elementHandle:async()=>({
      _connection:{toImpl:()=>({_objectId:'control',_context:{delegate:{_client:cdp}}})},
      evaluate:async (...args:unknown[])=>args.length===1?{x:10,y:10}:true,
      fill:async (text:string)=>{effects.push('fill'); value=text;},
      inputValue:async()=>value
    })}),
    mouse:{async move(){},async down(){effects.push('down');},async up(){effects.push('up');}}
  };
  const h = conversationNative({...options, workspaceControlVersion: 1,
    catalogReply(_payload, fact) {
      return {...fact, tabs: [...fact.tabs as unknown[], {tabId: page.targetId, targetId,
        navigationStamp: page.targetStamp, url: page.url, title: page.title, documentId: page.documentId,
        creation: {kind: 'existing', userInitiated: false}, bindingSessionId: null, sharedSessionIds: []}]};
    },
    workspaceReply(p) {
      if (p.operation === 'control') return {version: 1, operation: 'control', phase: 'assistant', epoch};
      if (p.operation === 'list') return {version: 1, operation: 'list', selectionStamp: 'selection', pages: [page]};
      if (p.operation === 'finish-input') {
        assert.equal(p.playwrightSession, sessionId);
        assert.equal(p.controlEpoch, epoch);
      }
      if (p.operation === 'action') {
        assert.equal(p.controlEpoch, epoch);
        if (['click','fill'].includes(p.query.operation)) assert.equal(p.playwrightSession, sessionId);
        if (p.query.operation === 'click') assert.equal(p.clickProtocol, 1);
        else assert.ok(!Object.hasOwn(p, 'clickProtocol'));
      }
      return options.workspaceReply!(p);
    }
  });
  t.mock.method(WorkpageObserver.prototype, 'input', async function(this: WorkpageObserver, id:string, url:string, signal:AbortSignal) {
    signal.throwIfAborted();
    assert.equal(id, targetId);
    assert.equal(url, page.url);
    return {sessionId, page:externalPage, dispose: async () => this['transport']?.close()};
  });
  return {...h, epoch, effects};
}
