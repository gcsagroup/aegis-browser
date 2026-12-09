import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

/** Native loading/catalog/persistence, with one explicit-input grammar adaptation. */
export async function buildSkillAdapter(app) {
  const require = createRequire(new URL('package.json', app));
  const upstream = pathToFileURL(require.resolve('@deepseek-ai/dsh-tool-skill'));
  const source = await readFile(upstream, 'utf8');
  const expected = 'c41b4ea6843d7987927593a872777a7eddb348f66512c20209ab871ebf02a8b7';
  if (createHash('sha256').update(source).digest('hex') !== expected) throw new Error('Review tool-skill adapter against changed upstream before building');
  const region = /\/\*\*\n\* A whitespace-bounded[\s\S]*?(?=\/\/#endregion\nexport \{ Config, apply, inject, name \};)/g;
  if ([...source.matchAll(region)].length !== 1) throw new Error('Unexpected native skill gesture region');
  const output = '// Derived from @deepseek-ai/dsh-tool-skill 0.2.2-rc.1 (MIT); see tool-skill.LICENSE.\n'
    + 'import { invokedSkillNames } from "../src/skills/gesture.js";\n' + source.replace(region, '');
  await mkdir(new URL('dist/vendor/', app), { recursive: true });
  await writeFile(new URL('dist/vendor/tool-skill.js', app), output);
  await writeFile(new URL('dist/vendor/tool-skill.LICENSE', app), await readFile(new URL('../LICENSE', upstream)));
}
