import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools';

type Content = ToolExecutionResult['content'];
export interface PlaywrightObservationRoot { readonly directory: string; readonly canonical: string; readonly dev: number; readonly ino: number }
const roots = new WeakMap<Agent, PlaywrightObservationRoot>();
const pendingRoots = new WeakMap<Agent, Promise<PlaywrightObservationRoot>>();
const maxSnapshotBytes = 1_000_000;
const maxClockWaitMs = 16;
const unavailable = '\n动作后的快照未能交付。请先用 browser_snapshot 核对当前页面；工具执行完成不代表页面目标已经达成。';

/** Bind the same immutable launch directory used by the official per-Agent MCP process. */
export async function pinPlaywrightObservationRoot(directory: string): Promise<PlaywrightObservationRoot> {
  directory = resolve(directory);
  const canonical = await realpath(directory);
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Invalid Playwright launch directory');
  return { directory, canonical, dev:info.dev, ino:info.ino };
}

export async function bindPlaywrightObservationRoot(agent: Agent, directory: string): Promise<void> {
  const pending = pinPlaywrightObservationRoot(directory);
  pendingRoots.set(agent, pending);
  return (async () => {
    const root = await pending;
    const prior = roots.get(agent);
    if (prior && (prior.canonical !== root.canonical || prior.dev !== root.dev || prior.ino !== root.ino))
      throw new Error('Playwright observation launch directory changed');
    roots.set(agent, root);
  })().finally(() => {
    if (pendingRoots.get(agent) === pending) pendingRoots.delete(agent);
  });
}

export function playwrightObservationRoot(agent: Agent): PlaywrightObservationRoot | undefined { return roots.get(agent); }

/** The official MCP provider may create its first page while the async root pin is still settling. */
export async function waitPlaywrightObservationRoot(agent: Agent, signal: AbortSignal): Promise<PlaywrightObservationRoot | undefined> {
  const root = roots.get(agent);
  if (root) return root;
  const pending = pendingRoots.get(agent);
  if (!pending || signal.aborted) return;
  try {
    return await new Promise<PlaywrightObservationRoot | undefined>((resolve, reject) => {
      const abort = () => { signal.removeEventListener('abort', abort); reject(signal.reason); };
      signal.addEventListener('abort', abort, { once: true });
      pending.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => {
        signal.removeEventListener('abort', abort); reject(error);
      });
    });
  } catch {
    return;
  }
}

/** Playwright's SessionLog.parseResponse reads this exact generated artifact, rather than re-snapshotting a later document.
 * https://github.com/microsoft/playwright/blob/8124fc39233c4c349b9dbebd4abc4103738eae81/packages/playwright-core/src/tools/backend/response.ts
 * Unlike that CLI reader, this boundary admits only a fresh, regular snapshot in this MCP's private launch directory.
 */
export async function deliverPlaywrightObservation(content: Content, root: PlaywrightObservationRoot | undefined,
  startedAt: number, signal: AbortSignal): Promise<Content | undefined> {
  if (signal.aborted) return;
  const blocks = content.filter(block => block.type === 'text');
  const declarations = blocks.flatMap(block => [...block.text.matchAll(/^### Snapshot\r?\n- \[Snapshot\]\(([^\r\n)]+)\)(?=\r?$)/gm)]);
  if (!declarations.length) return;
  // Multiple snapshot sections are ambiguous, including text introduced by a page title.
  const sections = blocks.reduce((count, block) => count + [...block.text.matchAll(/^### Snapshot\r?$/gm)].length, 0);
  if (!root || declarations.length !== 1 || sections !== 1) return content.concat({ type:'text', text:unavailable });
  const declaration = declarations[0]!;
  const name = /^\.playwright-mcp[\\/](page-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)(?:-\d+)?\.yml)$/.exec(declaration[1]!);
  const timestamp = name && Date.parse(name[2]!.replace(/T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, 'T$1:$2:$3.$4Z'));
  if (!name || !timestamp || timestamp < startedAt)
    return content.concat({ type:'text', text:unavailable });
  try {
    // The MCP child can timestamp its file a few milliseconds ahead of this process.
    // Wait once before any file access. Never admit a future timestamp or recapture the page.
    const lead = timestamp - Date.now();
    if (lead > 0) {
      if (lead > maxClockWaitMs) throw new Error('Snapshot timestamp too far ahead');
      // A timer started late in a millisecond can wake before the clock ticks.
      await delay(lead + 1, undefined, { signal });
      if (timestamp > Date.now()) throw new Error('Snapshot timestamp still ahead');
    }
    signal.throwIfAborted();
    const identity = await lstat(root.directory);
    if (!identity.isDirectory() || identity.isSymbolicLink() || identity.dev !== root.dev || identity.ino !== root.ino
      || await realpath(root.directory) !== root.canonical) throw new Error('Launch directory moved');
    const folder = join(root.canonical, '.playwright-mcp');
    if ((await lstat(folder)).isSymbolicLink() || await realpath(folder) !== folder) throw new Error('Snapshot directory moved');
    const path = join(folder, name[1]!);
    if ((await lstat(path)).isSymbolicLink() || await realpath(path) !== path) throw new Error('Snapshot file moved');
    signal.throwIfAborted();
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    let snapshot: string;
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > maxSnapshotBytes || info.mtimeMs < startedAt) throw new Error('Invalid snapshot artifact');
      signal.throwIfAborted();
      // Read at most the admitted size plus one byte, even if a file changes while it is open.
      const buffer = Buffer.alloc(info.size + 1);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      if (bytesRead !== info.size) throw new Error('Snapshot changed');
      snapshot = new TextDecoder('utf-8', { fatal:true }).decode(buffer.subarray(0, bytesRead));
    } finally { await file.close(); }
    signal.throwIfAborted();
    // A YAML scalar from a page must not terminate our Markdown fence.
    if (/^```/m.test(snapshot)) throw new Error('Invalid snapshot fence');
    return content.map(block => block.type === 'text' && block.text.includes(declaration[0])
      ? { ...block, text:block.text.replace(declaration[0], () => '### Snapshot\n```yaml\n' + snapshot.trimEnd() + '\n```') }
      : block);
  } catch {
    if (signal.aborted) return;
    return content.concat({ type:'text', text:unavailable });
  }
}
