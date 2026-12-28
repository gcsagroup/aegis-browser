# 卡片拖拽、公式、历史菜单和启动等待

本轮针对用户 11 月 12 日晚的四项反馈。基线为 `b5b4ae4`，保留 `accept-1112-9fc82e` Profile、会话和模型配置；未使用 Computer Use，未修改模型提示词、超时或重试。

## 改动与职责

1. **卡片间灰条**：确认是 Chromium 的 `SidePanelResizeHandle`，不是网页滚动条。原生视图仅在 Aegis 助手入口隐藏装饰背景，保留命中区域、拖拽、方向键调整、无障碍 slider 和焦点环；其他侧栏仍使用原样式。实现保存在仓库 overlay，由既有增量构建入口同步。
2. **公式**：Markdown lexer 在反斜杠转义之前识别标准数学分隔符；固定 `katex@0.19.1` 解析 TeX，Chromium 原生 MathML 排版。禁用可信 HTML/链接命令，限制展开、尺寸、输入和节点量，校验生成的 MathML 命名空间与节点/属性。没有新字体下载、远端资源、脚本或 CSP 放宽。代码、价格、未闭合或不支持的公式保留原文，复制和导出仍使用原始 Markdown。
3. **历史**：时钟普通面板只显示已发送会话，列表可滚动；右键或 Shift+F10 打开查找、复制、导出菜单。查找保留既有全局历史搜索语义。设置与隐私放在时钟右侧竖三点。复制和导出捕获被点中的 CID，Host 校验当前 view 授权并通过 DSH 的只读观察取得记录，不激活目标会话、不改变当前会话、不触发模型。当前会话使用所选回答版本，其他历史会话使用最新版本。
4. **启动**：搜索 SDK 改为首次真正搜索时加载，普通聊天不提前载入；首次加载仍计入原有搜索 deadline，取消等待后不会迟到发起网络请求。复用同一取消等待函数处理既有标题队列。原生 Host 入口记录固定阶段字段到 Profile 的 `runtime/startup-host.jsonl`，覆盖模块载入、配置、官方 Host 引导、模型元数据就绪、监听和 ready 文件发布；不记录凭据、URL、配置或消息正文。

## 启动对照与限制

同一 Node 24.22.1、依赖、模型配置，复制现有会话与 storage 到隔离目录，轮换执行三组实际编译 main；没有 Native channel，也没有模型生成或搜索网络请求。

| 隔离 Host 启动 | 第 1 次 | 第 2 次 | 第 3 次 | 中位数 |
|---|---:|---:|---:|---:|
| 基线 | 2590 ms | 2511 ms | 2483 ms | 2511 ms |
| 本轮 | 2166 ms | 2261 ms | 2166 ms | 2166 ms |

这是温启动小样本，约少 345 ms，**不能解释或宣称修复原先 19.901 秒的 Native 启动等待**。新增阶段日志用于下一次真实启动定位，Native 握手、磁盘冷缓存及当时系统负载仍未知。

公式解析器使本机 UI 未压缩 bundle 从 1,496,357 增至 2,019,544 字节。隔离系统 Chrome 的页面就绪三组为基线 404/428/422 ms、本轮 447/473/475 ms，中位数增加约 51 ms。两者都是本地 loopback、实际 Host/Client 和受控模型；不是用户窗口或真实 Gemma 的端到端性能结论。没有新增每轮模型请求或检索步骤。

## 验证记录

- 最终助手构建与自动回归：结果见本节结尾的最终记录。
- 原生入口 `assistant-dev.ps1 -Action build -NativeScope ui -SkipGN`，凭既有 GN receipt 校验增量图，最终 receipt：`.artifacts/build/assistant-dev-20261112T113852641Z/receipt.json`，`status=built`。仅证明编译、链接及输入身份核对通过，不是拖拽窗口验收。
- 最终 `chrome.exe` SHA256：`61C4F30FEA713B75856D19AF51C503D275293FFCA986471E79F3C5CE1E6229FC`；`chrome.dll`：`ABD82C08C1F612FD4FFADDD5A385F954CC51D036AD9EB12655DCB8E858D95E41`。
- 系统 Chrome headless：真实产品 Host/Client、受控本地模型，检查乘号、≥、表格、分数的实际 MathML 布局，右键菜单及设置位置。公式容器 `clientHeight=scrollHeight=46`，分数下沿留白完整、没有多余纵向滚动条。浏览器没有发起外部资源请求。不是 Aegis 真实窗口验收。
- 两次 Aegis headless 尝试在导航时关闭，未形成可用窗口证据，未算通过；随后使用独立系统 Chrome 做布局核验，没有操作用户桌面。
- headless 中 `/favicon.ico` 404、被白名单拒绝的 `remoteAccess/follow` 403 在**基线和本轮均存在**。独立记录这些旧诊断，没有放开远程访问权限，也不宣称控制台零错误；未见 pageerror。此旧接口诊断不属于本轮修复成果。
- 第一轮隔离副本全套 450 项：442 通过、8 失败。其中五项仍用空白历史会话夹具、一项仍点旧复制入口、PDF 子项及其父项因副本缺少字体 asset 失败。没有据此更改产品文件能力。最终目录的文件格式回归 19/19 通过；历史夹具改为官方受控轮次，保留原有竞态/草稿/身份断言和“导航不增加生成”的检查。

## 对抗审查与处置

独立审查者读取实际源码及证据，本轮关闭的具体问题：

- SDK 延迟 import 不能只在完成后查取消；已使用有界等待并覆盖迟到拒绝，禁止取消后迟到联网。
- 复制成功和失败的异步反馈都必须绑定原菜单身份，不能写进新右键目标；已增加成功/失败双向回归。
- 公式属性过滤不能用不精确的 `style` 子串误伤合法 `displaystyle`；已收窄完整属性名并测试。
- 公式原生字形有下沿溢出，`overflow-x:auto` 隐式产生纵条；已增加留白并独立核验真实布局。
- 历史测试不能向已有 live Agent 手工追加完成轮次，避免日志与 Agent 轮次计数分叉；改走官方 `followup` 和 `whenIdle`，不手改运行器计数。
- 非当前会话导出保持 view 授权、只读观察和目标 CID，不借当前 binding 的消息、草稿或模型状态。

## 仍需用户窗口验收

重新启动相同 Profile 后：

1. 打开助手，确认卡片间没有灰条；鼠标在边界仍可左右拖动，键盘聚焦后焦点可见且方向键可调整。
2. 打开已有包含 `times`、`ge` 的回答，检查乘号、不等号、表格；可再问含分数的简单问题。复制仍应保留原始 Markdown。
3. 时钟只显示会话；右键旧会话复制/导出时当前对话不切换；查找可打开既有历史搜索；竖三点打开设置与隐私。
4. 记录首次准备的实际等待，再核对同一次启动的 Native 日志及 `startup-host.jsonl`。原来 20 秒是否仍发生，需要这一真实证据。

最终自动回归：在实际 `apps/assistant` 目录用既有 `scripts/build.mjs` 构建，通过类型检查与构件生成；随后执行 `node --test --test-concurrency=2 apps/assistant/dist/tests/*.test.js`，**451/451 通过，失败/取消/跳过均为 0**，322.4 秒。完整日志：`.artifacts/reviews/ui-math-startup-20261112/final-full-tests.log`。覆盖普通聊天、共享长网页、工具/Skill、历史/编辑/草稿、文件读写、取消与恢复；这里是受控提供方及本地 HTTP/SSE 回归，不是新增真实 Gemma 难题评测。

最终 `dist/browser/app.js` SHA256：`40A1AF02C740BECEBA13D6F390D3079307F4B44F903EC71E93029DBE34CAED71`；`dist/src/server/main.js`：`4A9476D2D0E9B0CCEA30B75AB4279C7D2CDA6D5CA21D14C1584C4D08AC4096DE`。原生 overlay、同步源码及最终 build receipt 的 resize-area SHA256 一致：`2EEC9FE498F16EE644F4E8053514E2248817C4A45BF28CF252B0F1C0F732B0B3`。

参考解析器合同：[KaTeX security](https://katex.org/docs/security)、[options](https://katex.org/docs/options)、[API](https://katex.org/docs/api)。这些支持解析/安全选项，不能替代产品回归或 Chromium 视觉验收。
