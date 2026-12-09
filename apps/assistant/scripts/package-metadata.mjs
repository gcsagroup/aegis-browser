import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

/** Exports may map package.json to a nested module-format file with no version. */
export function installedPackageMetadata(require, name) {
  let entry;
  try { entry = require.resolve(`${name}/package.json`); }
  catch {
    try { entry = require.resolve(name); }
    catch (error) {
      if (error.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw error;
      // ESM-only packages may export neither package.json nor a require entry.
      // Read metadata in this require's own lookup roots; never import code.
      for (const root of require.resolve.paths(name) ?? []) {
        const file = join(root, name, 'package.json');
        if (!existsSync(file)) continue;
        const value = JSON.parse(readFileSync(file, 'utf8'));
        if (value.name === name) return value;
      }
      throw error;
    }
  }
  let directory = dirname(entry);
  for (let depth = 0; depth < 8 && basename(directory) !== 'node_modules'; depth++) {
    const file = join(directory, 'package.json');
    if (existsSync(file)) {
      const value = JSON.parse(readFileSync(file, 'utf8'));
      if (value.name === name) return value;
    }
    const parent = dirname(directory); if (parent === directory) break; directory = parent;
  }
  throw new Error(`Cannot identify the installed package manifest: ${name}`);
}
