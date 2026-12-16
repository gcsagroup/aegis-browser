// Copyright 2026 GCSA
// 目录、搜索结果与返回标题取自同一份清单。可用目标由原生路由、构建和资料共同决定。
export interface SettingsEntry {
  id: string;
  path: string;
  title: string;
  searchTitle: string;
  group: string;
  icon: string;
  aliases: string;
  primary: boolean;
  searchOnly: boolean;
}

export function localized(locale: string, simplified: string, traditional: string, english: string): string {
  return !/^zh/i.test(locale) ? english :
      /-(TW|HK|MO|Hant)\b/i.test(locale) ? traditional : simplified;
}

export function settingsCatalog(locale: string, available: (path: string) => boolean): SettingsEntry[] {
  const rows: SettingsEntry[] = [];
  let group = '', icon = '', primary = false;
  function section(symbol: string, cn: string, tw: string, en: string) {
    icon = symbol;
    group = localized(locale, cn, tw, en);
    primary = true;
  }
  function add(id: string, path: string, cn: string, tw: string, en: string, aliases = '', searchOnly = false) {
    if (!available(path)) return;
    const searchTitle = localized(locale, cn, tw, en);
    const title = primary && !searchOnly ? group : searchTitle;
    const area = path.startsWith('chrome://downloads/') ?
        localized(locale, '下载中心', '下載中心', 'Download center') : group;
    rows.push({id, path, title, searchTitle, group: area, icon, primary: primary && !searchOnly, searchOnly,
      aliases: [title, cn, tw, en, aliases].join(' ')});
    if (!searchOnly) primary = false;
  }

  section('settings:person', '账号与同步', '帳號與同步', 'Account and sync');
  add('link', '/aegisLink', '账号与同步', '帳號與同步', 'Account and sync', 'Aegis Link 同步账号 同步賬號 账户 书签 書籤 冲突 衝突 登录 登入 login bookmarks');
  add('people', '/people', '浏览器个人资料', '瀏覽器個人資料', 'Browser profile', '账号 同步 帳號 sync');
  add('autofill', '/autofill', '自动填充和密码', '自動填入和密碼', 'Autofill and passwords', '支付 通行密钥 通行金鑰 passkeys');

  section('settings:palette', '浏览与外观', '瀏覽與外觀', 'Browsing and appearance');
  add('appearance', '/appearance', '浏览与外观', '瀏覽與外觀', 'Browsing and appearance', '主页 主頁 首页 主题 主題 标签页 分頁 新标签 新分頁 字体 字型 home new tab theme fonts');
  add('search', '/search', '搜索和地址栏', '搜尋和網址列', 'Search and address bar', '搜索引擎 搜尋引擎 omnibox');
  add('onStartup', '/onStartup', '启动时', '啟動時', 'On startup', '启动页 啟動頁');
  add('gestures', '/aegisGestures', '鼠标手势', '滑鼠手勢', 'Mouse gestures', '方向 练习 練習 轨迹 軌跡');
  add('languages', '/languages', '界面语言', '介面語言', 'Languages', '翻译 翻譯 translate');
  add('defaultBrowser', '/defaultBrowser', '默认浏览器', '預設瀏覽器', 'Default browser');
  add('performance', '/performance', '性能', '效能', 'Performance', '节能 節能 内存 記憶體');
  add('accessibility', '/accessibility', '无障碍', '無障礙', 'Accessibility');

  section('settings:security', '隐私与网站权限', '隱私與網站權限', 'Privacy and permissions');
  add('protection', '/aegisPrivacy', '隐私与网站权限', '隱私與網站權限', 'Privacy and site permissions', '跟踪器拦截 追蹤器攔截 钓鱼网站防护 網路釣魚 挖矿脚本检测 清理跟踪参数 自动更新过滤列表 廣告 過濾規則 广告与跟踪过滤规则 隱私 清除追蹤參數 本地隐私处理 伪装跟踪防护 跳转跟踪防护 Cookie tracking phishing mining filter lists');
  add('fingerprint', '/aegisPrivacy#fingerprint', '指纹防护 · 本站四档在盾牌中设置', '指紋防護 · 在盾牌中選擇本站四種模式', 'Fingerprint protection · Four site options in the shield', '严格指纹 嚴格指紋 指纹严格 指紋嚴格 本站严格模式 本站嚴格模式 指纹保护 指紋保護 网页电池信息 網頁電池資訊 battery access strict fingerprinting strict mode', true);
  add('privacy', '/privacy', '隐私和安全', '隱私權和安全性', 'Privacy and security', '清除浏览数据 清除瀏覽資料 cookie 安全检查');
  add('permissions', '/content', '网站权限与例外', '網站權限與例外', 'Site permissions and exceptions', '位置 摄像头 麦克风 相機 麥克風');

  section('settings20:router', '网络与代理', '網路與代理', 'Network and proxy');
  add('proxy', '/aegisProxy', '网络与代理', '網路與代理', 'Network and proxy', '代理设置 代理設定 本站代理 订阅节点 訂閱節點 线路 線路 配额 额度 額度 quota');
  add('network', '/aegisNetwork', '网络与代理', '網路與代理', 'Network and proxy', '配额 额度 額度 quota');
  add('system', '/system', '系统设置', '系統設定', 'System settings', '系统代理 系統代理 system proxy');

  const legacyModels = available('/aegisExperiments') ?
      'TypeSafe 模型池 模型路由 模型列表 质量 延迟 费用 推理档位 模型連線 品質 延遲 費用 推理檔位 model pool routing' : '';
  section('settings20:insight-spark', 'AI 与模型', 'AI 與模型', 'AI and models');
  add('assistant', '/aegisAi', 'AI 与模型', 'AI 與模型', 'AI and models', 'AI 助手 网页摘要 網頁摘要 服务地址 自定义模型 模型列表 模型連線 服務位址 自訂模型 assistant models AI assistant endpoint ' + legacyModels);
  add('enable', '/aegisAi#enable', '启用 AI 助手', '啟用 AI 助手', 'Enable AI assistant', '开启助手 開啟助手', true);
  add('key', '/aegisAi#api-key', '模型服务密钥', '模型服務金鑰', 'Model service API key', 'API 密钥 API 金鑰 API Key 密鑰', true);
  add('vision', '/aegisAi#vision', '本地视觉辅助', '本機視覺輔助', 'Local vision', '本地模型 圖片分析', true);
  add('tools', '/aegisTools', '本机工具连接', '本機工具連線', 'Local tool connections', '工具授权 AI 权限 工具授權 權限 允许本机 AI 工具读取和操作网页 连接状态 連線狀態 CDP AI tools connection permissions');
  add('experiments', '/aegisExperiments', '实验功能', '實驗功能', 'Experimental features', '实验模型 MINIM PhishLang 段落评分 风险分析 默认关闭 實驗模型 風險分析 experimental models paragraph scoring risk analysis');
  add('ai', '/ai', '浏览器 AI 功能', '瀏覽器 AI 功能', 'Browser AI features', 'Gemini');

  section('settings:chrome-extension', '脚本与网站增强', '腳本與網站增強', 'Scripts and sites');
  add('scripts', '/aegisScripts', '用户脚本管理器', '使用者腳本管理員', 'User scripts', '脚本与网站增强 腳本與網站增強 UserJS user.js userscript 脚本权限 版本 运行记录 导入 匯入');
  add('aiWriter', '/aegisScripts#ai-write', 'AI 编写脚本', 'AI 編寫腳本', 'Write a script with AI', 'AI 编写 AI 寫腳本 AI 生成脚本 AI script', true);
  add('enhancements', '/aegisEnhancements', '网站增强规则', '網站增強規則', 'Site enhancements', '选取和复制 恢复右键 调试兼容 複製 右鍵 網站規則 copy context menu');
  add('extensionsLink', 'chrome://extensions', '扩展程序', '擴充功能', 'Extensions');

  section('settings:download', '下载与存储', '下載與儲存', 'Downloads and storage');
  add('downloads', '/downloads', '下载与存储', '下載與儲存', 'Downloads and storage', '下载位置 下載位置 文件夹 存储 文件保存 download location folder');
  add('parallel', '/aegisDownloads', '下载增强', '下載增強', 'Download enhancements', '并行下载 网络 电量 并发 并行策略 網路 parallel metered battery');
  add('magnet', 'chrome://downloads/#magnet', '添加磁力链接', '新增磁力連結', 'Add a magnet link', '磁力下载 磁力下載 magnet download', true);
  add('bt', '/aegisDownloads#bt', 'BT 下载偏好', 'BT 下載偏好', 'BT download preferences', '种子 磁力链接 磁力下载 種子 磁力連結 磁力下載 DHT PEX 限速 上传 下载限制 BitTorrent magnet bandwidth', true);
  add('torrent', 'chrome://downloads/#torrent', '添加种子文件', '新增種子檔案', 'Add a torrent file', '种子下载 種子下載 torrent', true);
  add('center', 'chrome://downloads/', '下载中心', '下載中心', 'Download center', '镜像 鏡像 校验 驗證 下载记录 下載記錄 metalink integrity', true);

  section('settings:translate', '阅读与文件', '閱讀與檔案', 'Reading and files');
  add('reading', '/aegisReading', '阅读与文件', '閱讀與檔案', 'Reading and files', '阅读 字体 文档 文件查看器 文件预览 閱讀模式 阅读模式 样文 字号 宽度 翻译 语言包 翻譯 語言包 reading translation language packs documents');
  add('markdown', '/aegisReading#markdown', 'Markdown 自动预览网站', 'Markdown 自動預覽網站', 'Markdown website previews', 'markdown 站点 Markdown 網站 阅读与 Markdown', true);
  add('library', 'chrome://aegis/?workspace=reading', '阅读资料库', '閱讀資料庫', 'Reading library', '文档 批注 阅读工作区 閱讀工作區 documents', true);
  add('ocr', '/aegisOcr', '图片文字识别', '圖片文字辨識', 'Image text recognition', '图片识字 圖片識字 图片识别 文字识别 OCR');

  section('cr:info', '关于与支持', '關於與支援', 'About and support');
  add('about-menu', '/help', '关于与支持', '關於與支援', 'About and support', '版本 更新 帮助 反馈 版本 更新 說明 意見回饋 version updates help feedback');
  add('reset', '/reset', '重置设置', '重設設定', 'Reset settings');
  return rows;
}

export function matchingSettings(entries: SettingsEntry[], query: string): SettingsEntry[] {
  const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[\s._-]+/g, '');
  const needle = normalize(query);
  if (!needle) return entries.filter(row => row.primary);
  const matches = entries.filter(row => normalize(row.aliases).includes(needle));
  if (['密钥', '金鑰', '密鑰', 'apikey'].includes(needle)) {
    matches.sort((a, b) => Number(b.id === 'key') - Number(a.id === 'key'));
  }
  return matches.map(row => ({
    ...row, title: row.searchTitle, group: row.group === row.searchTitle ? '' : row.group,
  }));
}
