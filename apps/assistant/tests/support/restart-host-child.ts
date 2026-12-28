/** Controlled child process for crash recovery. Never a product launch mode. */
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { LlmAdapter, ToolCallId, type GenerateOptions, type LlmModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { flushLiveSessionLog } from '@deepseek-ai/dsh-session-log-export';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { startAssistantHost } from '../../src/host/host.ts';
import { listenAssistantApp } from '../../src/server/app.ts';

const root = process.argv[2];
if (!root || !isAbsolute(root) || !process.send) throw new Error('Isolated child directory and IPC are required');
const trace = join(root, 'fixture-generations.jsonl'), counter = join(root, 'fixture-effects.json');
const notice = (message: object) => process.send?.(message);
class RestartFixture extends LlmAdapter {
  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return [{ provider, id: 'restart', name: 'ISOLATED CRASH TEST ONLY' }];
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const submitted = options.messages.findLast(message => message.source?.kind === 'user');
    const question = submitted?.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('') ?? '';
    await appendFile(trace, JSON.stringify({ pid: process.pid, question }) + '\n');
    if (question === 'CRASH-TOOL') {
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId('crash-effect-1'), name: 'restart_effect', arguments: '{}' } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    const text = question === 'CRASH-MODEL' ? 'controlled partial answer' : `restart answer: ${question}`;
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'text-delta', index: 0, text };
    if (question === 'CRASH-MODEL') {
      notice({ type: 'model-waiting' });
      await delay(60000, undefined, { signal: options.signal });
    }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

try {
  const host = await startAssistantHost({ dataRoot: root, contextualTitles: false, skills: false,
    model: { provider: 'restart-fixture', model: 'restart' },
    prepare(ctx) {
      ctx.inject(['llm'], child => child.llm.registerAdapter(['restart-fixture'], new RestartFixture()));
      ctx.inject(['tools'], child => child.tools.register(defineTool({
        name: 'restart_effect', description: 'CONTROLLED TEST ONLY: records one local fixture effect and waits for process termination.', parameters: {},
        output: { schema: { type: 'string' }, render: (_args: unknown, result: string) => [{ type: 'text', text: result }] },
        execute: async (_args, run) => {
          let old = 0;
          try { old = JSON.parse(await readFile(counter, 'utf8')).count; } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          }
          await writeFile(counter, JSON.stringify({ count: old + 1 }));
          notice({ type: 'effect-waiting' });
          await delay(60000, undefined, { signal: run.signal });
          return 'effect finished';
        },
      })));
    },
  });
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token);
  process.on('message', message => {
    const command = message as { type?: string; sessionId?: string; request?: string };
    if (command.type === 'checkpoint' && typeof command.sessionId === 'string') {
      void flushLiveSessionLog({ sessions: host.sessions }, command.sessionId as SessionId, new AbortController().signal)
        .then(() => notice({ type: 'checkpointed', request: command.request }), () => notice({ type: 'checkpoint-failed', request: command.request }));
    }
    if (command.type === 'shutdown') void (async () => {
      await app.dispose(); await host.fiber.dispose(); process.disconnect();
    })().catch(() => { console.error('Isolated fixture shutdown failed'); process.exitCode = 1; process.disconnect(); });
  });
  notice({ type: 'ready', origin: app.origin, token, pid: process.pid });
} catch {
  console.error('Isolated fixture startup failed'); process.exitCode = 1; process.disconnect();
}
