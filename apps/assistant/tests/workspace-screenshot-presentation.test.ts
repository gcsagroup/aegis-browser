import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readWorkspaceScreenshotPresentation} from '../src/browser/workspace-screenshot.ts';

const base={operation:'screenshot',targetId:'owned-page',targetStamp:'owned-stamp',sourceId:'owned-page',documentId:'owned-document',url:'https://example.test/work',capturedAt:'2026-12-11T00:00:00.000Z',kind:'local-observation'};
const observation={text:'The visible form has a name field.',packageId:'verified-package',elapsedMs:1,screenshotAttachmentId:'sha256:'+ 'a'.repeat(64),captureSha256:'b'.repeat(64)};
const receipt={...base,visualObservation:observation};
const legacyContent=[{type:'text',text:JSON.stringify(receipt)}];
const summary={...base,interpretation:'辅助描述，不是可下载图片。',visualObservation:{text:observation.text}};
const content=[{type:'text',text:JSON.stringify(summary)}];
const meta={kind:'aegis-workspace-screenshot-result',version:1,receipt};

test('description-only workspace screenshot keeps its display target through original receipt metadata',()=>{
  assert.deepEqual(readWorkspaceScreenshotPresentation(summary,content,meta),{targetId:base.targetId,targetStamp:base.targetStamp});
  assert.equal(readWorkspaceScreenshotPresentation(summary,content),undefined,'a model-facing summary cannot replace original display evidence');
  assert.deepEqual(readWorkspaceScreenshotPresentation(receipt,legacyContent),{targetId:base.targetId,targetStamp:base.targetStamp},'already persisted original receipts remain readable');
});

test('screenshot display metadata cannot change the page or the description and cannot revive invalid proof',()=>{
  for(const invalid of [
    {...meta,version:2},
    {...meta,extra:true},
    {...meta,receipt:{...receipt,targetId:'other-page',sourceId:'other-page'}},
    {...meta,receipt:{...receipt,visualObservation:{...observation,text:'a different observation'}}},
    {...meta,receipt:{...receipt,visualObservation:{...observation,screenshotAttachmentId:'not-an-attachment'}}},
  ])assert.equal(readWorkspaceScreenshotPresentation(summary,content,invalid),undefined);
  assert.equal(readWorkspaceScreenshotPresentation(receipt,legacyContent,{...meta,version:2}),undefined,'invalid new metadata must not fall back to optimistic legacy text');
});
