import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import type { ISessions, SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import { finishStartup, startupStep } from '../src/client/startup.ts';
import { AssistantUiError, formatUiError, knownSubmissionRefusal, imageInputRefusal } from '../src/client/error-notice.ts';
import { createModelPicker } from '../src/client/model-picker.ts';
import { createArchiveConfirmation } from '../src/client/conversation-settings.ts';
import { installDialogSupport } from './support/dialog.ts';

const privateText = 'Bearer SYNTHETIC_PRIVATE_CANARY; https://company.invalid/private; C:\\private\\company.json';
const privatePattern = /SYNTHETIC_PRIVATE_CANARY|company\.invalid|C:\\private|Bearer/;
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); await new Promise<void>(resolve => setImmediate(resolve)); };

test('unknown startup failures keep a safe phase/code without reflecting arbitrary diagnostics', async () => {
  const error = Object.assign(new Error(privateText), { code: 'gateway/internal' });
  await assert.rejects(finishStartup(async () => { throw error; }), failure => {
    assert.ok(failure instanceof Error); assert.doesNotMatch(failure.message, privatePattern);
    assert.match(failure.message, /重新打开|重试|连接/);
    assert.equal((failure as Error & { code: string }).code, 'STARTUP_FAILED');
    assert.equal((failure as Error & { phase: string }).phase, 'startup');
    assert.equal((failure as Error & { remoteCode: string }).remoteCode, 'gateway/internal');
    assert.doesNotMatch(JSON.stringify(failure), privatePattern);
    return true;
  });
});

test('explicit startup boundaries retain safe status facts and recreate their fixed messages', async () => {
  const failure = new AssistantUiError('STARTUP_HTTP_FAILED', { httpStatus: 503, remoteCode: 'gateway/internal' });
  failure.message = privateText;
  await assert.rejects(finishStartup(() => startupStep('STARTUP_CLIENT_UNAVAILABLE', async () => { throw failure; })), error => {
    assert.ok(error instanceof AssistantUiError); assert.equal(error.code, 'STARTUP_HTTP_FAILED');
    assert.equal(error.phase, 'startup-bootstrap'); assert.equal(error.httpStatus, 503); assert.equal(error.remoteCode, 'gateway/internal');
    assert.doesNotMatch(error.message + JSON.stringify(error), privatePattern); return true;
  });
  const unknown = new AssistantUiError('STARTUP_FAILED', { httpStatus: 999, remoteCode: privateText });
  assert.equal(unknown.httpStatus, undefined); assert.equal(unknown.remoteCode, undefined);
  assert.doesNotMatch(JSON.stringify(unknown), privatePattern);
});

test('继承的属性名或外部错误码不能覆盖固定提示', () => {
  const fallback = new AssistantUiError('STARTUP_FAILED');
  for (const code of ['__proto__', 'constructor', 'toString', privateText]) {
    // @ts-expect-error 模拟未经过类型检查的外部错误码。
    const error = new AssistantUiError(code);
    assert.equal(error.code, fallback.code);
    assert.equal(error.phase, fallback.phase);
    assert.equal(error.localizedMessage, fallback.localizedMessage);
    assert.equal(formatUiError(error), formatUiError(fallback));
  }
});

test('visible error formatting keeps stable codes and observed HTTP status without exposing raw fields', () => {
  const error = new AssistantUiError('STARTUP_CONNECTION_EXPIRED', { httpStatus: 403, remoteCode: 'gateway/forbidden' });
  const original = error.message; error.message = privateText;
  const text = formatUiError(error);
  assert.ok(text.startsWith(original)); assert.match(text, /STARTUP_CONNECTION_EXPIRED/); assert.match(text, /HTTP 403/);
  assert.doesNotMatch(text, privatePattern);
  const unknown = new AssistantUiError('ARCHIVE_UNCONFIRMED', { httpStatus: 999, remoteCode: privateText });
  assert.match(formatUiError(unknown), /ARCHIVE_UNCONFIRMED/); assert.doesNotMatch(formatUiError(unknown), /HTTP|Bearer/);
  assert.equal(unknown.message, '归档结果暂时无法确认，请先检查历史列表；若会话仍在运行，请停止后再重试。');
});

function pickerFixture(errorCode: string) {
  const dom = new JSDOM('<body><button id="model"><span></span></button><div id="panel" hidden></div><input id="input"></body>');
  let selection = { provider: 'fixture-only', model: 'old' }, attempts = 0, releases = 0;
  const listeners = new Set<() => void>(), notices: string[] = [];
  const face = { getSnapshot: () => ({ next: selection, lastUsed: selection }), subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; } };
  const binding = { sessionId: 'fixture-A', session: { getSnapshot:()=>({running:false,pendingSubmissions:[]}),projections: { faceOf: (key:string) => key==='inbox'?{getSnapshot:()=>({'next-step':[],'next-turn':[]})}:face } }, ctx: { remote: { models: {
    catalog: async () => ({ ok: true, value: { default: selection, routableProviders: ['fixture-only'], failures: [], groups: [
      { id: 'fixture-only', name: 'fixture', models: [{ id: 'old', name: '原模型' }, { id: 'new', name: '备选模型' }] },
    ] } }),
  }, session: {
    selectModel: async () => { attempts++; return { ok: false, error: { code: errorCode, message: privateText, details: {} } }; },
  } } } } as unknown as SessionBinding;
  const sessions = { retain: () => ({ ready: Promise.resolve(binding), release() { releases++; } }) } as unknown as ISessions;
  const button = dom.window.document.getElementById('model') as HTMLButtonElement, panel = dom.window.document.getElementById('panel')!;
  const picker = createModelPicker({ catalog: () => binding.ctx.remote.models.catalog(), button, panel, sessions, busy: () => false, available: () => true, changed() {}, opened() {} });
  return { picker, dom, binding, button, notices, get attempts() { return attempts; }, get releases() { return releases; },
    async apply() { picker.bind(binding); await settle(); button.click(); panel.querySelector<HTMLButtonElement>('[data-model-key="fixture-only/new"]')!.click(); await settle();assert.equal(attempts,0,'selection is local until the caller prepares a send');try{await picker.applySelection(binding);}catch(error){assert.ok(error instanceof AssistantUiError);notices.push(formatUiError(error));}await settle(); },
    confirm() { selection = { provider: 'fixture-only', model: 'new' }; for (const fn of [...listeners]) fn(); },
    dispose() { picker.dispose(); dom.window.close(); } };
}

test('known model refusals give safe actionable feedback and retain the official refusal lifecycle', async () => {
  const h = pickerFixture('session/model-unavailable');
  try {
    await h.apply(); assert.equal(h.attempts, 1); assert.equal(h.releases, 1);
    assert.equal(h.picker.pending('fixture-A'), false); assert.equal(h.button.disabled, false);
    assert.doesNotMatch(h.notices.join('\n'), privatePattern); assert.match(h.notices.at(-1)!, /模型|设置/);
    assert.match(h.notices.at(-1)!, /MODEL_SELECTION_REJECTED/);
    assert.match(h.notices.at(-1)!, /未被接受|不可用/); assert.doesNotMatch(h.notices.at(-1)!, /已切换|切换成功/);
  } finally { h.dispose(); }
});

test('uncertain model selection stays pending until its official projection confirms it, without replay', async () => {
  const h = pickerFixture('gateway/internal');
  try {
    await h.apply(); assert.equal(h.attempts, 1); assert.equal(h.releases, 0);
    assert.equal(h.picker.pending('fixture-A'), true);
    assert.doesNotMatch(h.notices.join('\n'), privatePattern); assert.match(h.notices.at(-1)!, /尚未确认/);
    assert.match(h.notices.at(-1)!, /MODEL_SELECTION_UNCONFIRMED/);
    assert.doesNotMatch(h.notices.at(-1)!, /未被接受|没有更改|已切换|切换成功/);
    h.confirm(); assert.equal(h.picker.pending('fixture-A'), false); assert.equal(h.releases, 1); assert.equal(h.attempts, 1);
    assert.equal(h.button.disabled, false);
  } finally { h.dispose(); }
});

test('an early model transport failure retires wait feedback without releasing an unknown selection', async()=>{
  const h=pickerFixture('gateway/internal'),active=new Set<number>();
  const set=h.dom.window.setTimeout.bind(h.dom.window),clear=h.dom.window.clearTimeout.bind(h.dom.window);
  h.dom.window.setTimeout=((...args:Parameters<typeof set>)=>{const id=set(...args);if(Number(args[1])>=10000)active.add(id);return id;}) as typeof h.dom.window.setTimeout;
  h.dom.window.clearTimeout=(id?:number)=>{if(id!==undefined)active.delete(id);clear(id);};
  try{
    await h.apply();assert.equal(h.picker.pending('fixture-A'),true);assert.equal(h.releases,0);
    assert.equal(active.size,0,'neither soft nor hard feedback can replace this earlier error');
    assert.equal(h.picker.pendingNotice('fixture-A'),undefined);assert.match(h.notices.at(-1)!,/MODEL_SELECTION_UNCONFIRMED/);
    h.confirm();assert.equal(h.picker.pending('fixture-A'),false);assert.equal(h.releases,1);assert.equal(h.attempts,1);
  }finally{h.dispose();}
});

test('archive rejection hides raw carrier diagnostics and leaves a manual recovery control', async () => {
  const dom = new JSDOM('<body></body>'); installDialogSupport(dom.window);
  let attempts = 0;
  const archive = createArchiveConfirmation(dom.window.document, async () => { attempts++; throw new Error(privateText); });
  try {
    archive.open('fixture-A', 'fixture title');
    const confirm = dom.window.document.querySelector<HTMLButtonElement>('dialog .dialog-primary')!;
    confirm.click(); await settle();
    const notice = dom.window.document.querySelector('[role="status"]')!.textContent!;
    assert.doesNotMatch(notice, privatePattern); assert.match(notice, /归档|确认|重试/);
    assert.match(notice, /ARCHIVE_UNCONFIRMED/);
    assert.equal(confirm.disabled, false); assert.equal(attempts, 1);
    assert.equal(dom.window.document.querySelector<HTMLDialogElement>('dialog')!.open, true);
  } finally { archive.dispose(); dom.window.close(); }
});


test('a formal image capability refusal is actionable without reflecting provider details or reclassifying unrelated failures',()=>{
  const formal={code:'session/attachment-invalid',message:privateText,details:{reason:'MODEL_DOES_NOT_SUPPORT_IMAGES',model:privateText,cause:privateText}};
  const notice=knownSubmissionRefusal(formal);assert.ok(notice);assert.match(notice,/图片|图像/);assert.match(notice,/换用|移除/);assert.match(notice,/草稿已保留/);assert.doesNotMatch(notice,privatePattern);
  for(const unknown of [undefined,null,42,privateText,[],{...formal,code:'gateway/internal'},{...formal,details:{}},{...formal,details:{reason:'IMAGE_TOO_LARGE'}},{...formal,details:[formal.details]},new Error('Model x does not support image input.')])assert.equal(knownSubmissionRefusal(unknown),undefined);
  const badCode=Object.defineProperty({},'code',{get(){throw Error(privateText);}});
  const badDetails={code:formal.code,details:Object.defineProperty({},'reason',{get(){throw Error(privateText);}})};
  assert.equal(knownSubmissionRefusal(badCode),undefined);assert.equal(knownSubmissionRefusal(badDetails),undefined);
  for(const reason of ['LOCAL_VISION_DISABLED','LOCAL_VISION_UNAVAILABLE','LOCAL_VISION_FAILED']){
    const refusal=imageInputRefusal({...formal,details:{reason}});assert.ok(refusal?.settings);assert.match(refusal.message,/草稿已保留/);assert.doesNotMatch(refusal.message,privatePattern);
    if(reason==='LOCAL_VISION_UNAVAILABLE')assert.doesNotMatch(refusal.message,/开启/,'already enabled but unavailable is not presented as disabled');
  }
});
