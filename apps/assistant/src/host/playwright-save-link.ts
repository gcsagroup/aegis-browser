import { registerConditionalTool } from './tool-step.ts';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, normalize } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { Context } from '@deepseek-ai/cordis';
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { PLAYWRIGHT_WORKSPACE_TOOL_PREFIX as prefix } from '../browser/actions.ts';
import { FILE_LIMITS, safeFileName } from '../files/formats.ts';
import { playwrightReadBackend, readPlaywrightResult } from './playwright-checked-read.ts';

export const saveLinkTool = 'browser_save_link';
const downloadTimeoutMs = 180_000;

// 只接受由浏览器 Download 返回的路径。macOS 的系统临时目录可能使用
// /var 或 /tmp 入口，只允许这一层系统别名，文件和其余目录不能重定向。
export async function checkedDownloadLocation(path: unknown) {
  if (typeof path !== 'string' || path.length > 2000 || path.includes('\0') || !isAbsolute(path) || normalize(path) !== path)
    throw new Error('未确认原文件下载完成。');
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- 对 Download 返回的规范绝对路径做不跟随链接的检查，保留设备和文件编号。
  const original = await lstat(path, { bigint: true });
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- 必须解析同一下载路径，才能逐字比对并拒绝任何非系统目录跳转。
  const canonical = await realpath(path);
  const systemAlias = process.platform === 'darwin' && (path.startsWith('/var/') || path.startsWith('/tmp/'))
    && canonical === '/private' + path;
  if (!original.isFile() || (canonical !== path && !systemAlias)) throw new Error('下载文件位置已变化。');
  return { canonical, original };
}

/** Keep the upstream click executor's AbortSignal handling. Only the passive
 * download listener/read runs in fixed Host code; never put a click in run_code.
 * https://playwright.dev/docs/downloads
 */
export function installPlaywrightLinkSaver(ctx: Context, agent: Agent): void {
  registerConditionalTool(ctx, defineTool({
    name: prefix + saveLinkTool,
    description: '把当前快照中的文件链接下载为原文件，成功后会话提供下载卡片。target 只接受快照 ref（如 e12、f2e7）。适用于 HTTP(S) 附件链接和会打开预览的 PDF 链接；不接受普通按钮、网址或本地路径。最多20 MiB。此操作需单次批准；正文读取不是原文件交付。',
    parameters: { target: { type: 'string', required: true } },
    output: { schema: { type: 'object', additionalProperties: false, properties: {
      attachmentId: { type: 'string', required: true }, name: { type: 'string', required: true }, bytes: { type: 'integer', required: true },
    } }, render: (_args, value) => {
      const attachment = value as FileAttachmentRef;
      return [{ type: 'text', text: `原文件已保存：${attachment.name}（${attachment.bytes}字节）。会话已提供下载卡片。` }, { type: 'file', attachment }];
    } },
    async execute({ target }, exec) {
      if (!/^(f\d+)?e\d+$/.test(target) || target.length > 40 || Object.keys(exec.arguments as object).some(key => key !== 'target'))
        throw new Error('请使用当前快照中的文件链接 ref。');
      const nonce = randomUUID(), key = 'aegisDownload_' + nonce;
      const run = { ...exec, signal: AbortSignal.any([exec.signal, AbortSignal.timeout(downloadTimeoutMs)]) };
      // This Page property lives in the MCP process, not in the web document.
      // It owns one bounded listener. Expiry also releases completed-but-unclaimed
      // results when a stop prevents the collection call from being dispatched.
      const prepare = `async page => {
        const key = ${JSON.stringify(key)};
        const slot = 'aegisCurrentOriginalDownload';
        const link = page.locator(${JSON.stringify('aria-ref=' + target)});
        await link.evaluate(node => {
          if (node.localName !== 'a') throw new Error('Target is not a link');
          const url = new URL(node.href);
          if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Unsupported file link');
        });
        page[slot] = key;
        let ownedDownload;
        const record = {};
        // Settled data crosses VM calls; an immediate Promise.race against a
        // cross-realm Promise can keep reporting pending even after fulfillment.
        void page.waitForEvent('download', { timeout: ${downloadTimeoutMs}, predicate: () => page[slot] === key }).then(async download => {
          ownedDownload = download;
          record.result = { path: await download.path(), name: download.suggestedFilename() };
        }).catch(error => { record.result = { error: String(error).slice(0, 240) }; });
        const release = async () => {
          delete page[key];
          if (page[slot] === key) delete page[slot];
          await ownedDownload?.cancel().catch(() => {});
        };
        record.release = release;
        page[key] = record;
        void page.waitForTimeout(${downloadTimeoutMs}).then(release, release);
        return { ready: true };
      }`;
      try {
        const ready = JSON.parse(await readPlaywrightResult(ctx, agent, run, prepare, 100));
        if (ready?.ready !== true) throw new Error('下载等待未建立。');
        const click = ctx.tools.get(prefix + 'browser_click', agent);
        if (!click) throw new Error('浏览器点击工具不可用。');
        run.signal.throwIfAborted();
        // The installed official MCP implements snapshot refs, actionability,
        // signal cancellation and its own download observer/saveAs.
        await click.execute({ target, modifiers: ['Alt'] }, run);
        run.signal.throwIfAborted();
        const collect = `async page => {
          const record = page[${JSON.stringify(key)}];
          if (!record) throw new Error('Download expired');
          return record.result ?? { pending: true };
        }`;
        let saved;
        // Query this one official Download Future, never replay its click. Each
        // RPC returns promptly so stop/cleanup cannot queue behind a slow file.
        do {
          run.signal.throwIfAborted();
          saved = JSON.parse(await readPlaywrightResult(ctx, agent, run, collect, 3000));
          if (saved?.pending === true) await delay(500, undefined, { signal: run.signal });
        } while (saved?.pending === true);
        if (typeof saved?.error === 'string') throw new Error('原文件下载未完成：' + saved.error.slice(0, 240));
        if (typeof saved?.name !== 'string' || saved.name.length > 2000)
          throw new Error('未确认原文件下载完成。');
        // This path comes only from the real Download captured above in trusted
        // Node code. No model/page path or Markdown event is accepted as authority.
        // The official local browser owns the temporary file and its cleanup.
        const { canonical, original } = await checkedDownloadLocation(saved.path);
        // Windows 的 Node 不提供 O_NOFOLLOW，所有平台均在打开后复核路径和文件身份。
        const noFollow = Object.hasOwn(constants, 'O_NOFOLLOW') ? constants.O_NOFOLLOW : 0;
        if (!noFollow && process.platform !== 'win32') throw new Error('无法安全打开下载文件。');
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- 只读打开前面检查过的真实路径；读取前比对句柄和路径的设备号、文件号。
        const file = await open(canonical, constants.O_RDONLY | noFollow);
        try {
          const opened = await file.stat({ bigint: true });
          const current = await checkedDownloadLocation(saved.path);
          if (opened.dev !== original.dev || opened.ino !== original.ino || current.canonical !== canonical
              || current.original.dev !== opened.dev || current.original.ino !== opened.ino) throw new Error('下载文件位置已变化。');
          const size = Number(opened.size);
          if (!opened.isFile() || size > FILE_LIMITS.bytes) throw new Error('原文件超过20 MiB或不是普通文件，未交付。');
          const data = async function* () {
            let bytes = 0;
            for await (const chunk of file.createReadStream({ autoClose: false })) {
              run.signal.throwIfAborted(); bytes += chunk.length;
              if (bytes > size || bytes > FILE_LIMITS.bytes) throw new Error('原文件大小发生变化。');
              yield chunk;
            }
            if (bytes !== size) throw new Error('原文件未完整读取。');
          };
          const attachment = await ctx.attachments.saveFileStream({ name: safeFileName(saved.name), data: data(), signal: run.signal });
          run.signal.throwIfAborted();
          return attachment;
        } finally { await file.close(); }
      } finally {
        // Cleanup may outlive task permission, but can only release this nonce's
        // passive listener/download. It cannot click, navigate or publish a file.
        // Await it before admitting another model action; upstream serializes IPC.
        const cleanup = `async page => { const record = page[${JSON.stringify(key)}]; if (record) await record.release(); return true; }`;
        await readPlaywrightResult(ctx, agent, { ...exec, signal: AbortSignal.timeout(5000) }, cleanup, 100).catch(() => {});
      }
    },
  }), { when: () => ctx.tools.get(playwrightReadBackend, agent) !== undefined });
}
