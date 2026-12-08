import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types';
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment';
import { sessionFiles } from '../src/files/references.ts';
import { fileFormat, safeFileName } from '../src/files/formats.ts';
import { projectTranscript } from '../src/client/transcript.ts';

test('a removed queued file never grants reading, while formal user material does', () => {
  const file = { attachmentId: `sha256:${'a'.repeat(64)}`, name: 'private.csv', bytes: 20 } as FileAttachmentRef;
  const message = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'file', attachment: file }] });
  const queue = [{ type: 'agent/inbox/spliced', seq: 0, time: 0, data: { target: 'next-turn', start: 0, inserted: [message] } },
    { type: 'agent/inbox/spliced', seq: 1, time: 1, data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [], outcome: 'canceled' } }] as unknown as SessionEvent[];
  assert.deepEqual(sessionFiles(queue), []);
  assert.deepEqual(sessionFiles([...queue, { type: 'user/message', seq: SessionSeq(2), time: 2, data: message, surfaceOp: 'append' }]), [file]);
  assert.deepEqual(sessionFiles([]), [], 'a different Session has no authority from the other log');
});

test('file display names keep supported extensions and Unicode boundaries while dropping paths and direction controls', () => {
  const name = safeFileName('../' + '报告🧭'.repeat(80) + '.pdf');
  assert.equal(fileFormat(name), 'pdf'); assert.equal(name, name.toWellFormed()); assert.ok(Array.from(name).length <= 120);
  assert.equal(safeFileName('..\\A\u202E.pdf'), 'A_.pdf'); assert.equal(safeFileName('CON.txt'), 'document');
});

test('successful canonical tool FileBlocks grant retrieval and cards; prose, failures and orphan results do not', () => {
  const file = { attachmentId: `sha256:${'b'.repeat(64)}`, name: 'original.zip', bytes: 42 };
  const events = [
    { type: 'tool/call', seq: 0, time: 0, data: { turn: 0, step: 0, callId: 'download', name: 'mcp__playwright-mcp__browser_save_link', arguments: '{}' } },
    { type: 'tool/result', seq: 1, time: 1, data: { turn: 0, step: 0, message: { role: 'tool', toolCallId: 'download', content: [{ type: 'file', attachment: file }] } } },
  ] as unknown as SessionEvent[];
  assert.deepEqual(sessionFiles(events), [file]);
  const rows = projectTranscript(events).rows;
  assert.equal(rows.find(row => row.kind === 'turn')?.files?.length, 1);
  const result = events[1] as Extract<SessionEvent, { type: 'tool/result' }>;
  assert.deepEqual(sessionFiles([result]), [], 'an unmatched result is not delivered material');
  assert.deepEqual(sessionFiles([events[0]!, { ...result, data: { ...result.data, message: { ...result.data.message, isError: true } } }]), []);
  assert.deepEqual(sessionFiles([events[0]!, { ...result, data: { ...result.data, message: { ...result.data.message, content: [{ type: 'text' as const, text: JSON.stringify(file) }] } } }]), []);
});
