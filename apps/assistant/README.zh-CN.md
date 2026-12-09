# 内置助手底座

更新：2026-11-08。开发分支：`codex/assistant-foundation`。用户负责内置助手，浏览器主体由同事负责；本目录独立安装、构建和验证，不修改浏览器项目的依赖清单。

目标是 Gemini in Chrome 式的基础体验：普通聊天、共享当前页／多个标签、切标签恢复原会话、链接新标签延续会话、顶部加号独立会话、同会话展开。完整需求以根目录的 `AI_ASSISTANT_BRIEF.md` 为准。

## 当前阶段

2026-11-13 浏览器基础操作：通过 `/browser-use` 显式开启本轮操作，也可在 `/` 菜单选择。DSH 负责工具调度和正式记录，Aegis 原生校验当前共享文档，Chromium Actor 执行点击、普通输入框填写、滚动和同会话共享标签切换。取消会等待旧 Renderer 停止输入的确认；确认失败不继续派发动作。普通聊天不加载操作工具。首版限 HTTP(S) 主文档，不含跨导航任务、桌面、跨域 iframe 或自动提交。设计和验收边界见 [ADR-012](docs/ADR-012-browser-actions.zh-CN.md)。

同日基础任务抽测：真实 Gemma 在同一会话两遍完成 10 项单页动作、2 项普通聊天；两次切换标签均失败并错误自报完成，另两次回切因前置未成立而未测。单页任务完整答复中位约 14.2 秒。观察接口的视口信息、失败后的能力反馈和 Windows 清理错误仍需处理，不能把底层支持动作等同于 Agent 已可靠完成。详见 [CU 基础任务与速度抽测](docs/reviews/2026-11-13-cu-basic-benchmark.zh-CN.md)。

随后修正工具合同：切换独立为标签工具，观察增加真实APC视口事实，结束权限同步下降。新一轮16个正式轮无工具错误，4次标签实际激活均正确；旧评分器因可见性事件缺失保留3格FAIL，普通聊天虽正确但明显变慢，不能宣称性能无损。最终Node188项、独立Native5项通过；详见 [CU合同修正与前后对照](docs/reviews/2026-11-13-cu-tool-contract.zh-CN.md)。Esc、中断可见性、复杂任务及用户新报流式抖动另行验收。

Esc 阶段：两个真实 Gemma 样本在页面或侧栏焦点下均能中断输入，原会话续聊能识别用户中断；Node 211 项通过。复杂工作流同会话 10 题为 7 PASS / 3 FAIL，发现失效 ref 导致整轮工具权限被撤的工程缺陷；COM 退出清理断言和流式抖动仍未解决。详见 [Esc 与复杂任务基线](docs/reviews/2026-11-13-cu-escape-and-workflow.zh-CN.md)。

随后将引用过期与文档/授权失效分开：同 10 题的页面目标断言 8 PASS / 2 FAIL，未知工具连报 30→0，但总耗时 385→451 秒，普通续聊也变慢，未达到性能无损。模型仍漏勾选却自报完成，后续答案也误记勾选状态；Native 操作断言满足但 COM 清理断言仍失败，抖动未复现。详见 [引用恢复与复杂任务对照](docs/reviews/2026-11-13-cu-reference-recovery.zh-CN.md)。

用户补充自动跟随状态及参考录屏后，先逐帧确认消息区一像素往返，再在实际 Host/Client 与独立 Chromium 中复现分数缩放的像素容量缺陷。已修正填充空间计算，保留原定位/手动阅读策略；原复现像素切换 24→0，九组视口检查及 28 项相关 Node 测试通过。额外发现旧版长提问首次定位竞态，仍未修复；无头受控检查不代替真实窗口验收。详见 [根因、修复与验收边界](docs/reviews/2026-11-13-autofollow-pixel-capacity-fix.zh-CN.md)及[修复前证据](docs/reviews/2026-11-13-autofollow-jitter-evidence.zh-CN.md)。

随后修复长提问首次定位竞态：不再根据整页增高猜回答进展，由当前可见回答版本向对应问题提供实际输出事实。空容器和来源不解除定位，正文/文件/终态可以解除，手动阅读优先。确定性修前失败→修后通过，同会话七轮及重答、九组视口、57项相关Node测试通过；真实窗口仍待验收。详见[长提问首次定位](docs/reviews/2026-11-13-long-question-initial-position.zh-CN.md)。

CU再验收及外部调研：同会话基础14个页面目标全部达成，普通题一题通过、一题在测试30秒观测截止被取消；另一会话的跨页草稿任务7/8达标，两题普通聊天均正确但约42～45秒。工具错误为零，模型仍出现漏填却自报完成，退出COM清理断言仍失败。本轮未改CU产品实现；用户场景、DSH/Skill参考与隔离试验建议见[CU使用性复测和调研](docs/reviews/2026-11-13-cu-usability-and-research.zh-CN.md)。

2026-11-09 图片阶段：＋中框选当前网页、粘贴 PNG／JPEG／WebP、预览／分别移除及仅图发送已接线。未发送图片按 CID 存在当前 origin 的 IndexedDB；发送后使用官方上传、图片准入和正式历史附件。真实26B基础图片轮次与冷读已验证；修复原生选区错位后，Aegis框选、原生粘贴、图片草稿侧栏关闭重开及仅图识别均获用户确认，255/255回归、三格式实际浏览器检查与编译证据见[最终修复验收](docs/reviews/2026-11-09-capture-geometry-fix.zh-CN.md)。这不包含完整冷重启的跨 origin 草稿恢复、视频或自动看屏。

基础聊天、当前页读取和三项多标签会话规则已获用户手动确认。G5新增官方联网工具及来源卡、聊天正文搜索／旧会话继续、最近关闭CID恢复与整段回答复制，详见[阶段记录](docs/reviews/2026-11-08-search-history-copy.zh-CN.md)与[ADR-005](docs/ADR-005-search-history-copy.zh-CN.md)。中文短关键词检索随后通过官方查询服务扩展点补齐：单字、短词按正文子串匹配，空格分词在同一条可见消息内取交集；搜索不激活冷会话或调用模型，详见[中文历史搜索](docs/reviews/2026-11-08-chinese-history-search.zh-CN.md)。下文按日期保留的早期阶段计数和未知项只描述当时状态；当前证据以阶段记录为准。完整展开工作区、普通URL历史关联、完整冷恢复、生产随包和i18n仍未完成。

## 固定版本

- DSH 发行基线：**`0.2.2-rc.1`**。
- 参考源码：[`fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159`](https://github.com/deepseek-ai/deepseek-harness/tree/fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159)，用于核对契约；不声称它就是 npm 包的构建提交。
- 实际已安装的官方 Client 图携带 `{ version: "0.2.2-rc.1", commit: "c59d10a" }`。此发行标记单独记录并由真实图回归核对，不修改官方标记或推断两个提交源码完全相同。
- Host 启动锚点：官方 `@deepseek-ai/dsh-app-boot@0.2.2-rc.1`，发行包完整性写在 `runtime-version.json`。
- 通用模型适配器：官方 `@deepseek-ai/dsh-llm-pi-ai@0.2.2-rc.1`。其传递依赖本次锁为 `@earendil-works/pi-ai@1.5.0`，不声称与参考源码当时的完整依赖闭包相同。
- 本次所选 DSH 包逐个核对该提交的 package.json，使用精确版本；Cordis 是 `4.1.0`，相关 Cordis 插件是 `1.1.0`，不是一律填 DSH 版本。
- 当前 Node 最低 `24.22.1`（或 `26.12.1` 及以上的受支持版本）；文件阶段已验证 `24.22.1`，早期记录中的 `24.19.0` 仅代表当时验证。包管理器固定 `pnpm@9.15.0`。
- `pnpm-lock.yaml` 属于助手自己；其中记录完整依赖树和 tarball integrity。安装使用 `--frozen-lockfile`，不自动跟随 `latest`。

以后升级是独立变更：核对官方变更与契约 → 更新源码提交、精确依赖、完整性记录和锁文件 → 跑本目录边界回归 → 验证真实模型与浏览器 → 再采用。不能只改一个版本号或直接覆盖安装后的官方代码。

## 谁负责什么

| 模块 | 接收 | 做什么、输出什么 |
| --- | --- | --- |
| `src/host/host.ts` | 独立 Profile 数据目录、公司默认模型、可信模型插件装配回调 | 用官方 app-boot、profile 和 Loader 装配 Host；会话、循环、日志、停止和恢复由官方服务负责 |
| `src/client/client.ts` | 官方 Client 图已装配的 `connection`／`sessions` 服务 | 作为普通 Cordis 产品插件提供同一份官方服务给界面；不创建新 Client 根、不重复装配协议或状态 |
| `src/client/boot.ts` 与 `platform.ts` | 官方 Host 的图、资源注入、传输钩子与 8 个真实模块命名空间 | 使用官方 facade、ModuleSystem、Loader 激活 Client 图；任何必需插件未激活就失败，不替换为占位服务 |
| `scripts/build.mjs` 与 `browser-build.mjs` | 本包 Client 插件、启动壳和版本清单 | 编译产品工厂和页面壳；只做构建适配，不重写运行时加载器，不提供通用 Node polyfill |
| `src/browser/context.ts` | 浏览器的标签／文档事实、已有 DSH session id、用户共享选择 | 管理标签关联和当前共享集；输出本轮不可变页面快照；不创建聊天、运行或聊天主库 |
| `src/client/markdown.ts` | 官方Client提供的回复原文 | 固定Marked lexer和DOM白名单排版；链接激活交给窄浏览器命令，不执行HTML或自动抓取图片；不持有另一份聊天状态 |
| 浏览器原生桥（stdio-v2） | session／Profile／window／tab／document 范围的读取请求 | 校验真实文档和读取授权，再返回正文；关闭、导航、撤销后拒绝旧请求 |
| 原生开发宿主与侧栏视图 | 开发启动路径、普通 Profile 和子进程就绪回执 | 按 Profile 管理 Node；以独立普通 WebContents 主文档加载本次精确 loopback 地址；原生编译与真实聊天分别验收 |
| `src/server` 与 `src/client/http-transport.ts` | 已认证的官方请求和逻辑流 | Host／Origin／能力白名单、Peer 生命周期和有界流；不新增运行或历史状态 |
| `src/client/app.ts` | 官方 Client 状态和用户输入 | 轻量聊天、停止、历史选择和草稿；用户已手动确认基础多轮、停止后继续、草稿及生成中重开，展开页尚未交付 |

Host 使用官方支持的嵌入式 `boot()` 和应用自有 profile，选取需要的官方服务；不安装整套 CLI 编码工作区作为产品。生成的组合在该 Profile 的 `runtime-profile` 下可查看。没有从默认 coding bundle 继承工具，也不加载用户其他产品的 `.dsh` 配置。模型插件必须由可信宿主接入；未安装所配置的模型适配器时启动失败。

Host 会检查所有选中插件确实 ACTIVE，不能把官方启动审计中的普通 warning 当成成功。`fs`、附件和上传服务是 Session API 所需的服务依赖，不等于开放了编码工作区。没有注册 Shell、本地文件编辑、通用 MCP 或子 Agent。网页操作工具只在 `/browser-use` 明确授权的当前轮次且 Native 支持时可用；搜索、网页阅读和附件能力按各自合同准入。

## 标签与页面规则

1. `sessionId` 来自官方 DSH；URL 不是标签或会话主键。
2. 普通新标签创建新 DSH 会话；用户主动从页面链接新开的标签继承来源会话并自动共享新页，即使来源页已取消共享。顶部＋、收藏夹新开、复制标签独立；非主动弹窗不自动共享。实际创建原因来自原生冻结事实。
3. 手动添加其他标签只增加共享关系，不合并或改绑它原来的会话。
4. 同标签导航更新当前文档，不操作聊天或取消。旧轮次快照不被改写，下一次读取使用新文档。
5. 关闭标签立即移出所有实时共享集；返回恢复元数据，由浏览器保存。恢复时必须先确认原 DSH 会话存在，再按可信恢复关系关联，不能只靠 URL 猜。
6. 每个窗口的共享集最多 10 个；只允许该 Profile／窗口内的 HTTP(S) 页面进入正文读取。
7. 读取请求携带完整页面身份。共享变化立即取消该会话本轮页面读取，不再派发后续页面；读完仍检查共享版本。桥忽略取消时也结束准备、丢弃晚到结果。实际原生读取和授权撤销仍须由原生桥落实。

这里维护的是共享选择，**不代替原生权限检查**。当前原生桥已读取实际页面并经正式持久来源接缝送入模型，用户已确认正文相符。最近关闭TabRestore条目携带CID，重新共享后读取当前文档；普通URL历史缺少可靠条目身份，仍未按URL关联。

G3a 已增加正式本轮资料合同：可信 Host 提供方通过官方 pre-step 和 required runtime-context 保存冻结来源，默认生产组合仍是 unavailable／0 来源／0 工具；真实原生读取尚未接通。界面按正式来源显示状态，保留准备失败或停止前已接收的问题。应用回归 52/52，独立公司模型检查通过；详见[阶段记录](docs/reviews/2026-11-07-browser-turn-context.zh-CN.md)。

G3 当前页候选源码随后接入独立父子管道、可信窗口 token 配对、原生 describe／share／read 与撤销，以及侧栏共享开关。最终应用回归 71/71，包含真实 Host 准备阶段关闭侧栏仍完成、共享撤销和独立 Node 子进程检查；原生浏览器编译／链接通过，4 条 APC 回归与实际网页读取尚未验证。用户已关闭开发版，正在通过原入口构建两个测试程序；不能把旧 EXE 当成读取新版。详见[当前页记录](docs/reviews/2026-11-07-native-reading.zh-CN.md)。

## 手测启动入口

开发时使用 `scripts/open-preview.ps1 -ModelConfig <可信配置路径> -ProfileDirectory <专用Profile路径>`。直接打开 `chrome.exe` 缺少 `--aegis-assistant-runtime` 时会进入旧 Agent 面板。本机手测请使用桌面 **Aegis 新版助手** 快捷方式；启动原因、日志证据和验收边界见 [2026-11-24 启动核对](docs/reviews/2026-11-24-assistant-launch.zh-CN.md)。

## 已验证的范围

2026-11-06，本机 Windows 自动验证：

- 11 个页面上下文测试：新标签／链接规则、手动共享不合并、导航与版本、关闭与恢复、读取竞态、范围隔离、数量上限，以及撤销后取消在途准备、禁止后续派发、并发会话隔离和晚到结果处理。
- 产品 Client 入口的 browser 条件加载测试，防止误用只在 Node 条件下提供的导出；这不是完整 WebUI 验收。
- 官方 Host／Client 集成：创建真实 DSH 会话；连续两轮保留上下文；相同 request id 不重复调用模型；停止到达提供方 AbortSignal；释放视图或关闭测试连接与 Peer 后 Host 仍运行；撤销的 Peer 不能再调用；重连继续看到原任务；重启 Host 从官方 JSONL 恢复且不重放输入，并能在原会话继续聊天。
- 启动失败用例：只配置模型名称、没有安装对应适配器时，Host 拒绝启动。
- 实际 Client 图：从官方 Host 获取图和资源，在一个 jsdom 页面运行域内执行正式注入、脚本、facade、ModuleSystem 与 Loader；官方服务及产品插件激活。真实回复用例要求 Client 收到预期持久文本、终态为 `completed` 且没有模型错误；提供方失败另要求 `error` 和原错误可见。
- 图加载失败边界：缺少应用脚本时启动失败、不调用模型；缺少正式注入时不派发 RPC；并发第二次启动被拒绝且不改写第一次启动的连接。浏览器构建拒绝固定 Loader 之外的 Node 导入。
- 默认自动回归使用明确标注的 `FixtureModel`，只验证框架合同；真实内网模型由显式手动命令单独验证，不随默认测试调用。
- 传输使用测试进程内的官方 Fetch 信封和逻辑流；页面测试在接收端运行域解码 JSON，未验证二进制附件。jsdom 不是安全沙箱或 Chromium WebUI，没有验证 CSP、Trusted Types、跨进程管道、Mojo、真实网络断线或真实侧栏。

首阶段对抗审查后为 14/14，真实 Client 图阶段为 20/20。侧栏阶段补充 HTTP 载体、来源限制、草稿竞态和严格构建边界后，统一自动测试 **30/30**，本包构建通过。当前锁文件未变；73 个运行时依赖及冻结安装记录沿用模型阶段证据，SHA-256 为 `838A59A63971FCBFC081903C53A7979BEA8257F3B45550AB052A30BC0B80B13D`。各阶段日志分别在 `.artifacts/reviews/assistant-foundation-2026-11-06/`、`assistant-client-loader-2026-11-06/`、`assistant-model-2026-11-06/`；本轮完整测试为 `.artifacts/reviews/assistant-sidebar-tests.log`。自动回归不代替真实模型或浏览器体验验收。

真实模型单独验证：用户提供的内网服务自报 vLLM，模型为 `gemma-4-26B-A4B-it-uncensored-FP8-W8A16`。使用固定官方适配器、自定义 `aegis-company` 路由、实际 Client 图和进程内载体，最终单次四轮通过：多轮及第二次 HTTP 请求中的前轮历史、实时文本增量、运行中取消到实际 SDK HTTP 信号、正式 `aborted` 与已发文本保留、下一轮可继续、旧轮次不再增长。每轮一个 SDK 请求，模型工具为 0。这不证明真实侧栏、服务器 GPU 停止、模型质量或长期性能。

两处核验所得的接入细节需要保留：

- 此发行版 Session Controller、File Upload 的 `/client` 成品，以及 Connection／Gateway 在 browser/default 条件下的成品，是注册到 `window.__ModuleLoader__` 的工厂。正式启动壳通过官方系统运行这些工厂；早期 Node 手工装配只留在 `tests/support`。没有从 npm 未发布的源码路径导入私有启动函数。
- 平台表只含当前图所需的 8 个真实命名空间，详见 `runtime-version.json`。不导入完整 Web 产品根入口来隐式拖入编码界面；后续增加插件必须检查它的共享依赖与资源合同。固定 Loader 的 Node 后端只允许构建期受限适配，实际调用会抛错；没有据此证明所有 SDK native-import fallback 都被禁用。
- 取消后 `running=false` 和日志流收到持久 `turn/end` 是两件事。测试在对比重启前后历史前等待官方持久结算，不把内存中的 `assistant/live-chunk` 当成已经落盘。

## 本目录命令

2026-11-08正文排版使用固定`marked@18.1.3`与`entities@9.0.0`，第三方声明见[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。完整应用回归112/112在与canonical输入逐项哈希一致的隔离快照通过；原生链接编译与窗口效果另验，见[排版记录](docs/reviews/2026-11-08-markdown.zh-CN.md)。

在 `apps/assistant` 中运行，不使用浏览器根目录的构建命令：

```powershell
corepack pnpm install --frozen-lockfile --ignore-scripts
corepack pnpm run check:runtime
corepack pnpm run typecheck
corepack pnpm test
```

TypeScript 先编译再运行测试：官方 Cordis 的 `const enum` 需要编译器处理，不能用 Node 的类型擦除直接替代正式构建。

真实模型仅在显式运行 `pnpm run check:model -- <可信配置文件路径>` 时调用。配置须包含 `baseURL`、`model`、`contextWindow`、`maxTokens` 和 `authentication: "none"`；当前这个开发验证命令只面向已确认无鉴权的端点，不接收真实密钥。它使用非秘密的 Authorization 占位头满足下游 SDK 要求，不表示服务有鉴权。地址与模型名不写进产品默认配置；验证使用测试载体和 jsdom，不能作为产品宿主或界面入口。

每个阶段按「实现与自测 → 独立对抗审查 → 复现确认 → 修复与针对性回归 → 独立复查」推进。见[状态归属决定](docs/ADR-001-runtime-ownership.zh-CN.md)、[Client 构建与加载决定](docs/ADR-002-client-graph.zh-CN.md)、[首轮审查](docs/reviews/2026-11-06-foundation.zh-CN.md)与[本轮审查](docs/reviews/2026-11-06-client-loader.zh-CN.md)。

模型阶段的代码、真实证据与独立复查见[真实模型验证记录](docs/reviews/2026-11-06-model.zh-CN.md)。

旧 WebUI／iframe 阶段的编译、独立审查与用户反馈见[真实侧栏阶段记录](docs/reviews/2026-11-06-sidebar.zh-CN.md)。当时源码与原生增量编译已完成，但用户反馈一直“连接助手”，真实聊天未验收；不能将那次构建成功当作新容器已经可用。

旧容器在 2026-11-07 启动边界修复后为 **38/38**；随后实际日志将停滞定位到 Host 就绪后的文档刷新，源码确认默认宿主丢弃 renderer 的 WebUI 自刷新。当时改为浏览器持有的固定文档刷新，新增回归后 **40/40**，原生 TS／C++／资源与链接通过；后续仍被 LNA 拦截，故该原型已退役。详见[启动停滞诊断记录](docs/reviews/2026-11-07-startup.zh-CN.md)。

同日单独验证实际构建聊天页面 → 真实 HTTP → 官方 Host／Client → 内网模型：DOM 发送与预期回复显示通过，SDK 只调用一次，持久终态为 `completed`，测试临时数据已回收。这是 jsdom 页面烟测，不能记为 Chromium 侧栏可用。

随后实际侧栏日志确认浏览器刷新、第二文档提交和 ShowUI 已成功，但 HTTP 子 frame 只有 load、没有 surface／Client，就绪仍未通过。已编译直接子框架的限域导航错误诊断，未改权限；当前调查与备选接法见[子框架记录](docs/reviews/2026-11-07-child-frame.zh-CN.md)。

2026-11-07 的诊断版随后取得实际 `-385`（LNA 阻断）错误码。当前已更换为浏览器持有的独立普通 WebContents 主文档，移除 iframe、Mojo bootstrap 和父子握手；保留官方 Host／Client、认证 HTTP 和业务界面。新增原生导航策略、内存分区、生命周期、原生错误／重试与固定分类日志，未关闭 LNA。应用构建和最新 **39/39** 测试通过；数量变化来自删除两个旧容器测试、增加一个无能力凭证不能启动 Client 的用例，不代表覆盖减少到原故障已自动证明。实际原生编译与窗口结果见后续记录，决策见 [ADR-004](docs/ADR-004-native-webcontents.zh-CN.md)。

## 接下来

基础行为阶段修正了历史加载时覆盖草稿、迟到新对话抢选、创建失败废弃原加载、跨会话等待状态污染和迟到发送回执残留输入。该阶段实际构建 DOM＋本地 TCP＋受控模型全套 **45/45**、增强部分文字恢复判据的 **6/6** 通过；独立复查完成。之后用户已手动确认真实侧栏多轮、停止后继续、草稿及生成中关闭重开正常；人工与 jsdom 证据分别记录，详见[基础行为与审查记录](docs/reviews/2026-11-07-chat-behavior.zh-CN.md)。当前 G3a 新增事实输入后为 **52/52**；原生及依赖未改，不重复构建浏览器。

2026-11-07，修复提交 `0a6795d` 的实际侧栏已获用户确认“能聊天并收到回复”。同次原生日志为主文档 HTTP 200 并加载完成，进程 PID 30252 和实际 `chrome.dll` 哈希与修复构建一致；这是用户操作确认，没有 CU 视觉证据，也不扩大为多轮／停止／重开已验收。

用户已手动确认基础多轮、停止后继续、草稿及生成中关闭重开正常，并核对正式日志与二进制身份；现在接原生读取桥、共享入口、标签事件与历史恢复。生产模型配置与凭据分发入口尚未交付；真实服务的 429、断流和长期运行仍需后续验证。开发启动脚本是 `scripts/open-preview.ps1`，显式接收公司模型配置并使用独立 Profile，不创建桌面快捷方式。

本轮通过 Chromium overlay 和桌面 0343 补丁集成到原侧栏入口，独立开发模式不采用旧 Agent 执行内核；新容器不再经过旧 Agent WebUI。当前基础发送／回复已获用户实测确认；原生页面读取、共享标签／工作区和完整 Windows 验收仍未完成。

## 联网配置与显式检查

模型服务的 HTTP 代理、反向代理子路径、自定义 CA 及失败恢复方式见[网络部署与排障](docs/network-configuration.zh-CN.md)。浏览器页面能联网不代表独立 Node Host 使用相同的代理；当前运行时需显式启用 `NODE_USE_ENV_PROXY=1`，不能靠 `NODE_OPTIONS` 向原生启动的 Host 传递配置。

可信模型配置可添加 `playwrightExecutable`，值为 Chromium 可执行文件的绝对路径。启用后，侧栏菜单的「独立浏览器」使用 DSH 官方 Playwright Provider 创建会话自己的浏览器。导航、点击和填写等动作逐次确认，用户共享的 Aegis 标签仍可提供正文。移除该字段并重启助手即可切回原生网页执行。独立浏览器在会话冷恢复时重新启动，停止任务后已经发出的网页请求可能完成，应核对页面状态后再决定下一步。

Playwright 的动作快照保存在当前 Profile 的 `playwright-workspaces` 下，每个会话有独立目录。助手调用快照工具只接收内联内容。当前 Provider 版本未提供诊断文件保留期限或大小上限配置。

每条成功浏览器回执的模型可见文本最多 12,000 UTF-8 字节，超出时标记为截断。可用 Playwright 的关键词查找或局部快照取证。 [独立浏览器接入复盘](docs/ADR-014-playwright-workspace-retrospective.zh-CN.md)

可信配置可实验性设置正整数 `playwrightStepBudget`。在指定模型步骤的工具批次结算后，助手至多再发一个无工具的终答请求。未配置时沿用原流程。该值适用于独立浏览器，只限制步骤，不能代表耗时、Token 或单步内的动作次数。

搜索接受可信模型配置中的可选字段，不从页面或其他产品静默借用密钥：

```json
{ "search": { "provider": "exa-mcp" } }
```

这是固定Exa官方匿名限流入口；无须密钥，失败／限额按真实错误显示，不代表正式服务可用性保证。也可配置 `{"provider":"tavily","apiKey":"..."}` 或 `{"provider":"exa","apiKey":"..."}`，密钥只放可信部署配置。没有search字段时不开放模型搜索工具。固定SDK仅作为窄搜索传输，模型没有通用MCP能力；来源是搜索摘要，不宣称全文已读。

`pnpm run check:search -- <可信无鉴权模型配置路径>` 是显式真实服务检查，会调用实际模型与匿名Exa；默认测试不会调用。它验证构建JSDOM页面→TCP→官方Host／Client→真实模型工具调用和来源卡，不能代替Chromium窗口、系统剪贴板或自主联网策略验收。开发启动继续使用 `scripts/open-preview.ps1 -ModelConfig <可信配置路径>`；生产配置分发尚未实现。

## 2026-11-12 文件与导出（窗口验收另计）

对话菜单提供复制会话 Markdown、下载 Markdown / 官方 Session JSONL 日志，以及设置与隐私说明。模型/思考、共享管理继续使用已有控件；未开放临时聊天或永久清除的假开关。

＋中的上传文件入口支持 PDF、DOCX、PPTX、XLSX、CSV、TXT、MD、JSON、HTML、RTF、ODT/ODS/ODP，图片沿用 PNG/JPEG/WebP。文档通过 DSH 官方 receipt 准入并持久保存，模型使用 `read_document` 按需读取。`create_file` 可生成相应文档并显示真实文件下载卡；这不保证模型必定调用、读全或正确理解。单文件20 MiB、每次4个文档，生成文本上限12万字符；OCR、旧DOC/PPT/XLS、宏/公式执行和复杂版式还原不在本阶段承诺中。

统一解析/生成使用锁定的 officeparser 8.7.1；PDF 采用 pdf-lib 原生引擎与本地 Noto Sans SC 字体。运行时最低提高至 Node 24.22.1（或26.12.1及以上的受支持版本），不覆盖系统 Node。Windows 可先运行 `scripts/prepare-file-runtime.ps1`，它只下载并验证仓库 `.artifacts/tools/node-v24.22.1/node.exe`；`open-preview.ps1` 默认优先使用该私有运行时。发布打包也需要包含受支持的 Node、字体及其许可证，不能只搬 dist 目录。

详见 [ADR-010](docs/ADR-010-files-and-conversation-export.zh-CN.md)。自动格式往返、Host/Client 和模拟DOM回归，不等价于原生选择器与实际落盘下载验收；这两项仍由真实窗口单列确认。
