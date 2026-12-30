// Copyright 2026 GCSA
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

// 按发布顺序重放指定资源，避免只测试新建文件的第一版，漏掉后续修复。
export function patchedResources(queue, paths, first) {
  const base = fileURLToPath(new URL('../../' + queue + '/', import.meta.url));
  const names = readFileSync(join(base, 'series'), 'utf8').split(/\r?\n/).filter(x => x && !x.startsWith('#'));
  const start = names.findIndex(name => name.endsWith(first));
  if (start < 0) throw Error('补丁未登记 ' + first);
  const cwd = mkdtempSync(join(tmpdir(), 'aegis-assets-'));
  try {
    const files = names.slice(start).map(name => join(base, name));
    const args = ['apply', '--whitespace=nowarn', ...paths.map(p => '--include=' + p)];
    if (process.platform === 'win32' && queue === 'patches-android') {
      // Windows 检出可能为 CRLF，Git 解析二进制补丁头时也会受影响。按字节还原 Linux
      // 构建使用的换行，分批走标准输入以免完整的文件名列表超出命令行长度。
      for (let i = 0; i < files.length; i += 32) {
        const input = files.slice(i, i + 32).map(file =>
          readFileSync(file, 'latin1').replaceAll('\r\n', '\n')).join('\n');
        // Android 工具栏的包名叠加隔离临时目录可能超过 MAX_PATH，只对本次重放启用长路径。
        execFileSync('git', ['-c', 'core.longpaths=true', ...args, '--allow-empty', '-'],
            {cwd, input: Buffer.from(input, 'latin1')});
      }
    } else {
      execFileSync('git', [...args, ...files], {cwd});
    }
    return new Map(paths.map(p => [p, readFileSync(join(cwd, p), 'utf8')]));
  } finally {
    rmSync(cwd, {recursive: true, force: true});
  }
}
