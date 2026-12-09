import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setImmediate as tick} from 'node:timers/promises';
import {JSDOM} from 'jsdom';
import {createSettingsMenu} from '../src/client/conversation-settings.ts';

test('fixed settings navigation consumes its originating menu immediately, coalesces and never closes a later menu', async t => {
  const dom = new JSDOM('<body><section id="menu"><button id="configure">打开 Aegis 设置</button><button id="revoke"></button><p id="status"></p></section></body>');
  t.after(() => dom.window.close()); const d=dom.window.document;
  const panel=d.querySelector<HTMLElement>('#menu')!,configure=d.querySelector<HTMLButtonElement>('#configure')!,revoke=d.querySelector<HTMLButtonElement>('#revoke')!,status=d.querySelector<HTMLElement>('#status')!;
  let calls=0,closed=0,pending=Promise.withResolvers<void>(); const errors:string[]=[];
  const menu=createSettingsMenu(d,{panel,configure,revoke,status,openSettings(){calls++;return pending.promise;},close(){closed++;panel.hidden=true;},error:m=>errors.push(m)});
  t.after(()=>menu.dispose());configure.click();
  assert.equal(calls,1);assert.equal(closed,1);assert.equal(panel.hidden,true);assert.equal(configure.disabled,true);
  const coalesced=menu.openSettings();assert.equal(calls,1);
  pending.reject(Error('PRIVATE_CANARY'));await coalesced;await tick();
  assert.equal(closed,1);assert.equal(configure.disabled,false);assert.match(errors[0]!,/未能确认/);assert.doesNotMatch(errors[0]!,/PRIVATE/);
  panel.hidden=false;pending=Promise.withResolvers<void>();configure.click();assert.equal(closed,2);
  panel.hidden=false;menu.closed();menu.refresh();pending.resolve();await tick();
  assert.equal(closed,2,'a navigation receipt has no authority to close a later menu');assert.equal(panel.hidden,false);
  pending=Promise.withResolvers<void>();configure.click();assert.equal(closed,3);menu.dispose();pending.reject(Error('PRIVATE_AFTER_DISPOSE'));await tick();
  assert.equal(errors.length,1);assert.equal(closed,3);assert.equal(d.querySelector('dialog'),null);
});
test('revoke exists only for a confirmed grant; late responses never apply to another session',async t=>{
  const dom=new JSDOM('<body><section><button id="configure"></button><button id="revoke"></button><p></p></section></body>');t.after(()=>dom.window.close());const d=dom.window.document;
  const panel=d.querySelector('section')!,configure=d.querySelector<HTMLButtonElement>('#configure')!,revoke=d.querySelector<HTMLButtonElement>('#revoke')!,status=d.querySelector('p')!;
  let id='A',state=Promise.withResolvers<any>(),revoked=Promise.withResolvers<any>();const calls:string[]=[];
  const menu=createSettingsMenu(d,{panel,configure,revoke,status,close(){},error(){},actions:{sessionId:()=>id,state:()=>state.promise,revoke:async captured=>{calls.push(captured);return revoked.promise;}}});t.after(()=>menu.dispose());
  menu.refresh();assert.equal(revoke.hidden,true);state.resolve({allowed:false});await tick();assert.equal(revoke.hidden,true);
  state=Promise.withResolvers();menu.refresh();state.resolve({allowed:true,scope:'session'});await tick();assert.equal(revoke.hidden,false);revoke.click();assert.deepEqual(calls,['A']);
  id='B';state=Promise.withResolvers();menu.changed();revoked.resolve({allowed:false});state.resolve({allowed:true,scope:'session'});await tick();assert.equal(revoke.hidden,false);assert.equal(status.textContent,'');
  revoked=Promise.withResolvers();revoke.click();assert.deepEqual(calls,['A','B']);revoked.resolve({allowed:false});await tick();assert.equal(revoke.hidden,true);assert.match(status.textContent!,/已撤销/);
  state=Promise.withResolvers();menu.refresh();panel.hidden=true;menu.closed();state.resolve({allowed:true});await tick();assert.equal(revoke.hidden,true);
});
