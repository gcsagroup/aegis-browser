import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import { continuationInbox } from '../src/client/input-delivery.ts';

const message = (rpcId: string) => ({ id: `message-${rpcId}`, source: { kind: 'user', rpcId }, content: [] });
const inbox = (step: unknown[] = [], turn: unknown[] = []) => ({ 'next-step': step, 'next-turn': turn });
function owner(value: unknown, echoes: unknown[] = []) {
  return { sessionId: 'stopped-session', session: {
    getSnapshot: () => ({ pendingSubmissions: echoes }),
    projections: { faceOf: () => ({ getSnapshot: () => value }) },
  } } as unknown as SessionBinding;
}

test('an accepted guide still in the official Inbox can be explicitly continued before its Client echo retires', () => {
  const echo = { requestId: 'accepted-guide', placement: 'steering' };
  assert.equal(continuationInbox(owner(inbox([message(echo.requestId)]), [echo])), 'pending');
  assert.equal(continuationInbox(owner(inbox([], [message(echo.requestId)]), [echo])), 'pending');
  assert.equal(continuationInbox(owner(inbox([message('first')], [message('second')]),
    [{ requestId: 'first' }, { requestId: 'second' }])), 'pending');
});

test('unknown or unmatched acceptance never authorizes continuation of an old task', () => {
  const echo = { requestId: 'accepted-guide', placement: 'steering' };
  for (const value of [undefined, {}, { 'next-step': [message(echo.requestId)] }, inbox(),
    inbox([message('different-request')]), inbox([{ id: 'accepted-guide', source: { kind: 'user' } }]),
    inbox([{ source: { kind: 'system', rpcId: echo.requestId } }])]) {
    assert.equal(continuationInbox(owner(value, [echo])), 'blocked');
  }
  assert.equal(continuationInbox(owner(inbox([message(echo.requestId)]), [echo, { requestId: 'not-yet-observed' }])), 'blocked');
  assert.equal(continuationInbox(owner(inbox([{ source: { kind: 'user' } }]), [{ placement: 'steering' }])), 'blocked');
  for (const requestId of ['', 0, null]) {
    assert.equal(continuationInbox(owner(inbox([{ source: { kind: 'user', rpcId: requestId } }]), [{ requestId }])), 'blocked');
  }
});

test('claiming or deleting the official pending input cannot turn a retained echo into an empty Inbox', () => {
  const echo = { requestId: 'accepted-guide', placement: 'steering' };
  assert.equal(continuationInbox(owner(inbox(), [echo])), 'blocked');
  assert.equal(continuationInbox(owner(inbox())), 'empty');
  assert.equal(continuationInbox(owner(inbox([], [message('queued-input')]))), 'pending');
});
