import type {CODE_TEXT_FORMATS} from '../../src/files/formats.ts';

/** Representative source files, not a Markdown sample renamed to every extension. */
export const CODE_FIXTURES = {
  py: '#!/usr/bin/env python3\r\n# 蓝鲸😀\r\nfrom pathlib import Path\r\n\r\ndef greet(name):\r\n    return f"你好，{name}"\r\n\r\nfolder = Path(r"C:\\资料\\input")\r\nprint(greet("林舟"))\r\n',
  ts: 'export type Note = { name: string; amount: number };\nexport const note: Note = { name: "蓝鲸😀", amount: 3820 };\n',
  js: 'globalThis.__codePreviewExecuted = true;\nconst message = "你好😀";\nconsole.log(message);\n',
  tsx: 'type Props = { name: string };\nexport const Card = ({ name }: Props) => <button title="蓝鲸😀">{name}</button>;\n',
  jsx: 'export const Card = () => <div data-name="蓝鲸😀">你好</div>;\n',
  css: '/* 蓝鲸😀 */\n.card::before {\n  content: "你好";\n  color: #1267e9;\n}\n',
  sql: '-- 蓝鲸😀\nSELECT name, amount\nFROM notes\nWHERE name = \'林舟\' AND amount > 100;\n',
  yaml: '# 蓝鲸😀\nservice:\n  name: "试用"\n  ports:\n    - 8001\n  enabled: true\n',
  yml: '# 蓝鲸😀\nsteps:\n  - name: "保存文件"\n    run: |\n      echo "你好"\n      echo "保留缩进"\n',
} satisfies Record<typeof CODE_TEXT_FORMATS[number], string>;
