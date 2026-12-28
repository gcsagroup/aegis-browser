import './check-runtime.mjs';
import { readFile, writeFile, readdir, unlink, cp, rm, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { browserBuildOptions } from './browser-build.mjs';
import { buildSkillAdapter } from './build-skill.mjs';
import { resolve, dirname } from 'node:path';

const app = new URL('../', import.meta.url);
const require = createRequire(new URL('package.json', app));
const manifest = JSON.parse(await readFile(new URL('package.json', app), 'utf8'));
const pin = JSON.parse(await readFile(new URL('runtime-version.json', app), 'utf8'));
execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', fileURLToPath(new URL('tsconfig.json', app))], { stdio: 'inherit' });
await buildSkillAdapter(app);
const generatedSkills = new URL('dist/skills/', app);
if (fileURLToPath(generatedSkills).replace(/[\\/]+$/, '') !== resolve(fileURLToPath(app), 'dist', 'skills')) throw new Error('Unexpected Skill output path');
await rm(generatedSkills, { recursive: true, force: true });
await cp(new URL('skills/', app), new URL('dist/skills/', app), { recursive: true });

// tsc retains outputs for deleted sources. Prune only orphaned test outputs so
// the standard test entry cannot execute a retired container's old tests.
const currentTests = new Set((await readdir(new URL('tests/', app)))
  .filter(name => name.endsWith('.test.ts')).map(name => name.slice(0, -3)));
for (const entry of await readdir(new URL('dist/tests/', app), { withFileTypes: true })) {
  if (entry.isFile() && /\.test\.(?:js|d\.ts)$/.test(entry.name)
    && !currentTests.has(entry.name.replace(/\.(?:js|d\.ts)$/, ''))) {
    await unlink(new URL(`dist/tests/${entry.name}`, app));
  }
}

// Build adaptation to the documented registration-factory ABI; runtime loading stays official.
const external = [...pin.clientPlatformModules, ...manifest.dsh.client.external ?? []];
const plugin = await build({
  entryPoints: [fileURLToPath(new URL('dist/src/client/client.js', app))],
  outfile: fileURLToPath(new URL('dist/client.js', app)),
  bundle: true, platform: 'browser', format: 'cjs', target: 'es2022', external,
  write: false,
  plugins: [{ name: 'declared-client-dependencies', setup(builder) {
    builder.onResolve({ filter: /^@deepseek-ai\/dsh-/ }, args => {
      if (external.includes(args.path)) return { path: args.path, external: true };
      // Generated descriptors have no shared runtime identity and may be bundled.
      if (args.path.endsWith('/remote')) return undefined;
      throw new Error(`Declare the Client module dependency in dsh.client.external: ${args.path}`);
    });
  } }],
});
if (plugin.outputFiles.length !== 1) throw new Error('Client plugin assets require an explicit resource build contract');
await writeFile(new URL('dist/client.js', app), `window.__ModuleLoader__.load({id:${JSON.stringify(manifest.name)},factory:(require)=>{\nconst module={exports:{}};const exports=module.exports;\n${plugin.outputFiles[0].text}\nreturn module.exports;\n}});\n`);

// Match the Client bundle above: esbuild returns bytes and the Node build
// process owns output I/O. https://esbuild.github.io/api/#write
async function buildBrowser(options) {
  const result = await build({ ...browserBuildOptions(), ...options, write: false });
  for (const file of result.outputFiles) {
    await mkdir(dirname(file.path), { recursive: true });
    await writeFile(file.path, file.contents);
  }
  return result;
}

const shell = await buildBrowser({
  entryPoints: [fileURLToPath(new URL('dist/src/client/boot.js', app))],
  outfile: fileURLToPath(new URL('dist/browser/shell.js', app)),
  globalName: 'AegisAssistantPage', metafile: true,
});
await writeFile(new URL('dist/browser/build-meta.json', app), JSON.stringify(shell.metafile, null, 2));

await buildBrowser({
  entryPoints: [fileURLToPath(new URL('dist/src/client/app.js', app))],
  outfile: fileURLToPath(new URL('dist/browser/app.js', app)),
});
await writeFile(new URL('dist/browser/app.css', app), await readFile(new URL('src/client/app.css', app)));
// Translate the product's static template at build time only. Never walk or
// mutate a running chat DOM, user messages, model output or document previews.
const {JSDOM} = await import('jsdom');
const {uiText, UI_LOCALES} = await import(new URL('dist/src/ui-locale.js', app));
const {uiMessages} = await import(new URL('dist/src/ui-messages.js', app));
const html = await readFile(new URL('src/client/index.html', app), 'utf8');
for (const locale of UI_LOCALES) {
  const dom = new JSDOM(html), document = dom.window.document;
  document.documentElement.lang = locale;
  // 模板只写稳定标识。缺词或直接写入文案时立即中止构建。
  const translate = value => {
    if (!/\p{L}/u.test(value) && !value.includes('{{')) return value;
    const key = /^\{\{([a-z][a-zA-Z0-9.]+)\}\}$/.exec(value)?.[1];
    if (!key || !Object.hasOwn(uiMessages, key)) throw new Error('静态界面缺少有效的翻译标识 ' + value);
    return uiText(key, {}, locale);
  };
  const walker = document.createTreeWalker(document, dom.window.NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode, original = node.textContent, trimmed = original.trim();
    if (trimmed && !node.parentElement?.closest('script,style')) node.textContent = original.replace(trimmed, () => translate(trimmed));
  }
  for (const element of document.querySelectorAll('[aria-label],[title],[placeholder],[alt],[aria-description],[aria-valuetext]')) {
    for (const attr of ['aria-label', 'title', 'placeholder', 'alt', 'aria-description', 'aria-valuetext']) {
      const value = element.getAttribute(attr); if (value) element.setAttribute(attr, translate(value));
    }
  }
  await writeFile(new URL(`dist/browser/${locale === 'zh-CN' ? 'index' : 'index.' + locale}.html`, app), dom.serialize());
  dom.window.close();
}
