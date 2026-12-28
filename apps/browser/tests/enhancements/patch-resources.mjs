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
    execFileSync('git', ['apply', '--whitespace=nowarn', ...paths.map(p => '--include=' + p),
      ...names.slice(start).map(name => join(base, name))], {cwd});
    return new Map(paths.map(p => [p, readFileSync(join(cwd, p), 'utf8')]));
  } finally {
    rmSync(cwd, {recursive: true, force: true});
  }
}
