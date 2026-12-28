// 只加载本仓库的设置分区模板。每个调用方得到 HTML 字符串，在自己的窗口内建立节点。
import {after} from 'node:test';
import {fileURLToPath} from 'node:url';
import {JSDOM} from 'jsdom';

const page = new URL('../../overlay/chrome/browser/resources/settings/aegis_page/aegis_page.html', import.meta.url);
const dom = await JSDOM.fromFile(fileURLToPath(page));
after(() => dom.window.close());

export function settingsToolHtml(id) {
  for (const template of dom.window.document.querySelectorAll('template')) {
    const root = template.content.getElementById(id);
    if (root) return root.outerHTML;
  }
  throw new Error('缺少设置分区 ' + id);
}
