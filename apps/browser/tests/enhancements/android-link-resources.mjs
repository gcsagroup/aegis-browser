// 同步测试共用补丁重放结果，只从本次生成的 Android 资源解析依赖和原生契约。
import {patchedResources} from './patch-resources.mjs';

export const root = 'chrome/browser/resources/aegis/';
const names = ['auto', 'mobile_base', 'merge', 'bookmarks', 'local', 'settings', 'version', 'bookmark_sync', 'switches'];
const paths = names.map(name => root + 'account_' + name + '.js');
export const scheduler = 'chrome/browser/ui/webui/aegis/link_background_sync.cc';
export const handler = 'chrome/browser/ui/webui/aegis/link_account_handler.cc';
// 原生适配器也须来自最终补丁，防止只更新桌面 overlay 或安卓前端。
paths.push(scheduler, handler, 'chrome/browser/ui/webui/aegis/link_sync_settings.cc',
  'chrome/browser/ui/webui/aegis/link_sync_settings.h');
export const files = patchedResources('patches-android', paths, '0371-backflow-android-access-options-and-account.patch');

const urls = new Map();
// 所有相对导入都解析到同一批重放结果，防止测试混用宿主机旧资源。
function moduleURL(name) {
  if (!urls.has(name)) {
    const source = files.get(root + name).replace(/from "\.\/([^"]+)"/g, (_, child) =>
      'from "' + moduleURL(child) + '"');
    urls.set(name, 'data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  }
  return urls.get(name);
}
export const {runSync} = await import(moduleURL('account_auto.js'));
export const {crypt, validateBookmarkTree} = await import(moduleURL('account_bookmark_sync.js'));
