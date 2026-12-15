import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {test} from 'node:test';
import ts from 'typescript';
import {uiMessages, type UiMessageId} from '../src/ui-messages.ts';
import {uiText} from '../src/ui-locale.ts';

// 仓库快速检查从源码运行，助手全量测试从 dist/tests 运行。两者都检查实际源码。
const root = new URL(import.meta.url.endsWith('.ts') ? '../src/' : '../../src/', import.meta.url);
const fields = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]!).sort();
const idPattern = /^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*)+$/;

test('助手词条使用稳定标识，三种语言完整且占位符相同', () => {
  for (const key of Object.keys(uiMessages) as UiMessageId[]) {
    assert.match(key, idPattern);
    const [en, traditional, simplified] = uiMessages[key];
    assert.doesNotMatch(en, /\p{Script=Han}/u, key);
    for (const [locale, translation] of [['en', en], ['zh-TW', traditional], ['zh-CN', simplified]] as const) {
      assert.ok(translation.trim(), '缺少翻译 ' + key);
      assert.deepEqual(fields(translation), fields(simplified), '占位符不一致 ' + key);
      assert.equal(uiText(key, {}, locale), translation);
    }
  }
});

function inspect(file: string, contents: string): string[] {
  const source = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest);
  const failures: string[] = [];
  const isClient = /^client[\\/]/.test(file);
  const display = new Set(['textContent', 'innerText', 'placeholder', 'title', 'alt', 'ariaLabel', 'ariaDescription', 'ariaValueText']);
  const report = (node: ts.Node, message: string) =>
    failures.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1} ${message}`);
  function check(value: ts.Expression, key: boolean, args?: ts.Expression) {
    if (ts.isConditionalExpression(value)) {
      check(value.whenTrue, key, args);
      check(value.whenFalse, key, args);
      return;
    }
    if (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      check(value.right, key, args);
      return;
    }
    if (!ts.isStringLiteralLike(value) && !ts.isTemplateExpression(value)) return;
    const text = ts.isTemplateExpression(value) ? value.head.text + value.templateSpans.map(span => span.literal.text).join('') : value.text;
    if (!key) {
      if (/\p{Script=Han}/u.test(text)) report(value, '界面出现未取词的中文 ' + text);
      return;
    }
    if (!Object.hasOwn(uiMessages, text)) {
      report(value, '缺少词条 ' + text);
      return;
    }
    // 动态标识由 UiMessageId 约束。固定调用同时检查实际传入的字段。
    if (args && !ts.isObjectLiteralExpression(args)) return;
    const supplied: string[] = [];
    for (const property of args?.properties ?? []) {
      if (!property.name || ts.isComputedPropertyName(property.name)) return;
      supplied.push(property.name.text);
    }
    const required = [...new Set(fields(uiMessages[text as UiMessageId][2]))];
    if (supplied.sort().join(',') !== required.join(',')) report(value, '缺少或多传占位符 ' + text);
  }
  function visit(node: ts.Node) {
    // 包含先存入常量、错误表、菜单数组或模板字符串的中文，忽略注释。
    if (isClient && (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node))) check(node, false);
    if (ts.isCallExpression(node)) {
      const [first, second] = node.arguments;
      if (ts.isIdentifier(node.expression) && node.expression.text === 'uiText' && first) check(first, true, second);
      if (!isClient && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'setAttribute'
        && first && ts.isStringLiteral(first) && ['aria-label', 'title', 'placeholder', 'alt', 'aria-description', 'aria-valuetext'].includes(first.text) && second) check(second, false);
    }
    if (!isClient && ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isPropertyAccessExpression(node.left) && display.has(node.left.name.text)) check(node.right, false);
    ts.forEachChild(node, visit);
  }
  visit(source);
  return failures;
}

test('固定调用与静态界面全部使用登记的词条', async () => {
  const failures: string[] = [];
  for (const file of await readdir(root, {recursive: true})) {
    if (file.endsWith('.ts')) failures.push(...inspect(file, await readFile(new URL(file, root), 'utf8')));
  }
  const html = await readFile(new URL('client/index.html', root), 'utf8');
  assert.doesNotMatch(html, /\p{Script=Han}/u);
  for (const [, key] of html.matchAll(/\{\{([^{}]*)\}\}/g)) assert.ok(Object.hasOwn(uiMessages, key!), '静态界面缺少词条 ' + key);
  assert.deepEqual(failures, []);
});

test('扫描能识别少传参数、分支缺键、模板直写和读屏属性漏译', () => {
  assert.equal(inspect('client/button.ts', "uiText('progress.searchQuery');").length, 1);
  assert.equal(inspect('client/button.ts', "uiText(ok ? 'chat.send' : 'chat.noSuchKey');").length, 1);
  assert.equal(inspect('client/button.ts', 'const t = `发送至${name}`;').length, 1);
  assert.equal(inspect('other.ts', "el.setAttribute('aria-label', '发送');").length, 1);
  assert.deepEqual(inspect('client/button.ts', "// 发送\n el.title = uiText('chat.send');"), []);
});
