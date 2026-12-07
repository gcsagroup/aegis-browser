// 读取实际的设置分区模板，防止测试在旧独立页或另一套手写表单上通过。
import fs from 'node:fs';
import {resolve} from 'node:path';
import {JSDOM} from 'jsdom';
export function settingsToolHtml(id) {
  const dom = new JSDOM(fs.readFileSync(resolve(import.meta.dirname,
      '../../overlay/chrome/browser/resources/settings/aegis_page/aegis_page.html'), 'utf8'));
  try {
    for (const template of dom.window.document.querySelectorAll('template')) {
      const root = template.content.getElementById(id);
      if (root) return root.outerHTML;
    }
    throw new Error('缺少设置分区 ' + id);
  } finally {
    dom.window.close();
  }
}
