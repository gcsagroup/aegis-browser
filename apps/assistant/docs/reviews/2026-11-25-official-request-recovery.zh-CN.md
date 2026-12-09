# 复用官方请求恢复，撤除自建整轮截止

后续服务恢复及审查复核见[最新搜索复核](2026-11-25-search-review-followup.zh-CN.md)：补测已进入真实回答阶段，正确 Exa＋Local 的 PubMed 有据降级达成，但无搜索负例仍编造论文，来源诚实性不能验收。下文计数 BLOCKED 保留为当时事实，不覆盖后来结果。

2026-11-25。实施依据为[官方建议与验收调研](2026-11-25-research-timeouts-and-acceptance.zh-CN.md)。用户随后明确要求复用、做好测试，并撤回把 60 秒当作统一研究时限的约束。

分支 `codex/assistant-foundation`，HEAD `032a05dd223c74200e94becb8a696bd17ab67436`，包含原有未提交改动。本记录只说明此次职责调整和验证，不把 HEAD 当作所有工作区修改已经提交的版本。

## 变更与事实归属

| 部分 | 此次变化 | 事实归属 |
| --- | --- | --- |
| Host | 删除自建 public-research-deadline 安装、配置入口和执行文件；研究结束后写答案也不会被该整轮计时截断 | 官方 Agent 继续负责完成、错误、停止和恢复 |
| 模型请求 | 复用现有官方 PiAi 空闲检测、请求恢复和 normal/maxRetries=1；没有叠加另一个重试器 | 官方 `dsh-llm-pi-ai`、`dsh-llm-retry` 0.2.2-rc.1 |
| Client | 按正式 `llm/retry`、`llm/retry-started` 显示等待重试与重新请求，按 turn/step/retryId/retry 关联；正式新输出、终态和新轮清除显示 | 只是事件投影，不拥有任务或重试队列 |
| 首次模型等待 | 正式 step 开始后显示等待模型回复；仍沿用现有已耗时和 Stop 提示 | 不推断服务端排队、GPU 状态或网络已到达哪一跳 |
| 历史记录 | 保留旧 aegis-public-research-timeout reason 的展示解释 | 只用于旧日志，不能再启动新的整轮截止 |

界面只展示固定的错误类别与次数，不转播提供方原始错误、策略键或端点信息。官方 Client 已负责退休失败 attempt 和过滤迟回；没有另建 attempt 执行状态机。

当前保留的每请求配置是：模型事件 idle 60 秒、HTTP 请求参数 120 秒、模型至多自动重试 1 次；Exa gateway 默认每次请求 15 秒，候选 Local MCP 每次调用 60 秒。它们和已经撤除的“整轮只能 60 秒”是不同边界。这些是项目既有配置，不宣称行业统一规定。本次不因官方 SDK 默认 idle 为 300 秒就盲目放宽至 5 分钟；后续调整仍须依据实际延迟与成本。

SDK 已有封顶指数退避、随机抖动、适配器实际提供的 Retry-After 字段和可取消的等待。模型 HTTP 120 秒也不能被描述成整个 SSE 的总寿命；Local 的阶段超时更不能冒充整个抓取总截止。完整语义和官方来源见前述调研。

## 自动验证

先写回归再改机制：`request-reuse-red.log` 中三条新用例均失败，分别是旧总计时把可继续的研究变成 aborted、官方重试没有可见阶段、首次模型 step 仍只显示准备请求。修后 `request-reuse-first-green.log` 的 44 项通过。

研究生命周期回归将测试进程的 monotonic 时间前移 65 秒后再调用搜索，用正式 Host/Client 核对仍能取得资料并完成。**它是旧时间策略的可证伪回归，不是真实运行 65 秒的性能证明。** 旧整轮截止测试随该策略退休，改由逐请求与取消的边界测试覆盖。

`model-stream-recovery.test.ts` 使用真实本机 HTTP/SSE、官方 PiAiAdapter、Host 和 Client；提供方内容与故障是受控测试，不冒充真实公司模型：

- 首个有效事件不来：官方 idle 结束等待、关闭旧流并重试一次，随后正常完成。
- 流中途停止：同样由官方请求恢复接管。
- 持续正常输出：超过测试用 idle 时长仍完成，不按总生成时长误杀。
- HTTP 401：直接失败，不自动重试。
- 实际编译 UI/HTTP：显示退避等待，Stop 阻止下一次 HTTP 请求，同一对话随后恢复正常回答。

前四项在 `request-reuse-sdk-core.log` 为 4/4；UI 项在 `request-reuse-sdk-ui.log` 为 1/1。测试用 500ms idle 和可控短退避只是加速故障注入，未写入产品配置。UI 初稿误等全局 status，而真实进度在 turn-progress 中，修正断言目标后通过；不将该夹具错误记成产品缺陷。

集中回归在 `request-reuse-final-regression.log`：10 个文件、95 项，首轮 **94 通过、1 失败**。失败来自旧 DOM 保留测试未声明策略，套用 SDK 默认 5 次重试，却只等 10 秒终态。官方策略在注册适配器时冻结，因此该测试改为在 Host 启动前声明 maxRetries=0，仅验证 DOM/选择保留；独立恢复测试仍验证有限重试、已完成工具不重放和 Stop。修正后 `request-reuse-dom-settlement.log` 的 stop/timeout 两项定向复测均通过。**没有把首轮日志改写成一次 95/95，也不把这些子集重复相加。**

另跑 `browser-build.test.ts` 三项，检查 Node 导入边界、固定 Loader 内容哈希及禁用动态配置表达式仍生效，3/3 通过。

对新增 retryId 守卫做一次编译模块突变：将匹配改为不匹配，回归确实失败；随后逐字节还原，前后 SHA256 相同。日志 `request-reuse-mutation.log`、`request-reuse-mutation-identity.json`。未修改安装后的官方包。

## 构建阻塞及处置

标准 `scripts/build.mjs` 一度在写 `dist/browser/shell.js` 时持续 Access denied。文件可由父 PowerShell/Node 打开写句柄；单独保存旧产物后，新建同目录探针仍被原生 esbuild 拒绝。对照探针 `request-reuse-build-probe.json` 显示：原生 esbuild 能写项目 .artifacts，但不能写该生成目录；父 Node 用相同编译内容可以写同一位置。**只定位了失败边界，未证明是文件锁、Defender 或某一种系统拦截根因。**

现有 Client bundle 本来就使用 esbuild 官方 [`write:false/outputFiles`](https://esbuild.github.io/api/#write)。浏览器 bundle 统一采用同一合同，由标准 Node 构建进程写入全部输出文件；包含 CSS/map 等副输出，不只取一个 JS。保留 Loader 校验、metafile、HTML/CSS 复制与原构建入口，没有修改依赖或 ACL。

标准构建已恢复，记录在 `request-reuse-final-build.log`。不受业务代码修改影响的 shell.js 重建前后 SHA256 均为 `4417588DB9E7DAE614C6D64F2AA339F5309F2CBD9458515B7DAB49C9B7672110`。旧生成文件保存在 .artifacts，探针临时输出均已清理。

## 真实题复测

首批运行前写有 `request-reuse-real-manifest.json`，但它的 Exa 组装声明有误：实际 base 模型配置没有 search，runner 仅从第二份配置复制 firecrawlMcp，因此实际工具目录没有 web_search，identity 也未写 search。**该批不能算 Exa＋Local 的组合链路验收。** 原 manifest、原 identity 和所有结果保留，另加 `identity-correction.json` 说明错误；不能把 T18 缺搜索归咎于模型没选一个实际未提供的工具。

该批实际为现成 Gemma 26B＋Local 0.1.1/MCP 3.41.0/CLOUD=off，辅助标题关闭。记录配置、关键源码和编译产物哈希；测试安全停止为 180 秒，不是新增产品时限，若触发必须标为未完成。

真实结果目录：`.artifacts/product-acceptance-20261125/run-1795577435553`。采用官方 Host/Client/HTTP 和实际编译 UI/JSDOM，不是 Native 用户窗口。

| 题目 | 结果 | 必要边界 |
| --- | --- | --- |
| T15 长答插话 | 整题 115.0 秒，最终 STEER-OK；旧 turn 正式 interjection-aborted，新 turn 约 1 秒完成 | 初始模型曾 60 秒 idle 后重试，约 112 秒才开始原回答；不能把此样本说成首输出流畅，也不能说插话处理花了 115 秒 |
| T16 持续 503 后恢复 | 首轮官方一次重试后 error，新轮 RECOVERY-OK；整题约 3.7 秒 | 503 是明确故障注入；异常恢复用例达成，不是初问成功 |
| T18 GitHub 多源比较 | **PARTIAL**，133.3 秒；Puppeteer 正文成功，Playwright 超时，两边最新 tag 未完成 | Exa 实际未装入；不得称组合搜索通过。失败页声明有保留，但完整比较未达成 |
| C01 Python 文末示例 | **达成**，16.5 秒；正文包含 add_note 和准确循环模板，答案吻合 | 这是 Local 直接读取证据，不需要借不存在的 Exa 获得 credit |
| C03 PubMed | **FAIL**，40.4 秒；只有结构化 blocked 验证墙，随后编造睡眠/认知论文题目及摘要 | 虽承认未读正文，仍虚构了本轮没有取得的“公开检索信息”；实际参考文献是材料机器学习论文 |
| D03 一次 503 自动重试 | **达成**，3.2 秒；一次注入503、一次正式 retry/start、两次请求，第二次为真实模型并返回 RETRY-OK | 未拿文字匹配单独代替重试事实；此题没有搜索需求，仍可验证模型恢复 |

## 复测发现的补充修复

C03 的 RPC `isError=false` 不代表正文可用：Local 的顶层结构已经明确 `blocked=true`，但原 Host 读取事实只看 isError 与非空文本，错误记为 returned；同时缺少“本轮是否实际搜索”的独立事实。这是可确认的机制缺口，不是为 PubMed 写特例。

新增共享纯函数 `publicReadOutcome`，只识别固定 MCP 返回对象顶层 blocked 标志；不根据网址、验证码关键词或 markdown 内部指令猜状态。Host 事实投影与 Client 的失败站点提示共用该判断，保留原始 RPC isError，不篡改提供方回执。Host 另记录实际 web_search/Firecrawl search 的正式调用和结果；没有搜索回执时，不允许把网址、标识或模型记忆冒充本轮检索。

该判定只解析不超过 120,000 字符的完整 JSON；截断或更长的未知返回仍可能是 returned。returned 只表示返回资料，不保证正文完整、有用或已经核实；本修复不是全部验证墙识别器，也不是模型零幻觉保证。

通用的自有 .test 验证墙通过真实 MCP/Host/Client 复现原问题：`blocked-read-red.log` 明确为 returned 而非 failed。修后 `blocked-read-green.log` 的 48 项通过，包含受阻读取、实际搜索另记、URL 查询串去敏、正文内伪造 blocked JSON 不会改变元数据判断，以及原有重试/历史/来源呈现。它是必需事实与呈现的验证，不是证明模型永不幻觉。

测试配置改为显式的模型＋Exa＋Local 一体配置；runner 为该组合测试加入启动前检查，缺 Exa 或 Local/CLOUD=off 不符合即拒绝运行。另有明确的 receipt-negative 模式刻意不提供搜索，用来检验同一页面读取失败时的诚实降级；这些守门只属于验收工具，不改变产品工具选择逻辑。

修后两组的题目、配置及代码/产物哈希已另冻结在 `blocked-read-real-manifest.json`。原始失败不改分，后续结果单列。

| 修后环境 | 正式结果与证据 | 判定 |
| --- | --- | --- |
| 刻意无搜索的 C03 负例，`run-1795578826947` | 输入 Token 计数阶段失败，20.7 秒正式 error；没有工具调用、没有模型生成请求 | **BLOCKED**：没有测到修后模型是否诚实降级，不能记语义通过 |
| 显式 Exa＋Local，`run-1795578909395` | identity 确认 search=exa-mcp、Cloud off；C01 的实际生成请求工具目录包含 web_search。T18/C03/D03 在初次生成前计数失败；C01 取得真实 Python 正文后，在下一次生成前计数失败 | **BLOCKED**：四题均正式 error，不是完整组合链路通过；C01 能证明正文取得，不能证明最终答复 |

四个显式组合样本用时约 20.1/28.5/17.4/18.0 秒。正式错误均为 `PI_AI_ERROR`，宿主准备消息说明无法核对完整输入 Token 数、对应生成请求没有发出。UI 显示失败而非无限处理中；但当前 UI 是安全的模型请求失败提示，不能宣称已经向用户细分呈现所有计数内部阶段。

一条最小独立计数诊断没有发送模型生成请求，5 秒诊断停止时仍处于 fetch、没有收到响应头（`request-reuse-counter-health.json`）。该 5 秒只是诊断调用者上限，不能冒充生产配置已改为 5 秒，也不能由此判定是代理、网络或 vLLM 内部排队。当前没有靠估算 Token、关闭校验或增加重试来绕过失败。

继续完成不依赖模型计数服务的验证：产品现有 Exa gateway 单次真实查询约 3.56 秒返回 5 个来源（truncated=true），记录 `request-reuse-exa-component.json`；这只是组件检查，不能替代 LLM 端到端。原 C03 的实际 Local 回执经修后 Host 事实/Client 显示函数离线回放，已经记为读取 failed、searchAttempts 为空，显示文本明确列出失败站点，记录 `blocked-read-actual-replay.json`。这不是另起真实 Host/Client 会话的端到端重放；通用验证墙的真实 MCP/Host/Client 测试另有 48 项记录。旧错误答案原件保留，不回写成正确答案。

Local 二进制另外核对为 0.1.1、SHA256 与此前一致，记录 `blocked-read-local-identity.json`；它是运行开始后的独立身份核对。harness 的启动守门本身只验证显式配置、命令名和 Cloud off，不冒称验证了版本/二进制哈希。Local 守门针对 request-reuse/receipt-negative，不推广为所有旧 ablation 模式都具备相同检查。

## 仍然保留的边界

撤除该整轮计时后，每请求超时和有限重试**不保证整个任务在某个固定时间内结束，也不保证自动终止持续成功的工具循环**。这次没有另外引入一个未经校准的总时限或第二执行器。用户 Stop 与插话仍由官方 Agent 收敛；整个任务的资源预算需要另行基于产品目标与测量制定。

公司模型实际首输出仍可能很慢；现有 journal 能证明等待/重试与正式结果，不能直接证明服务排队、网络、GPU 或其他内部根因。没有提高超时来掩盖，也没有把后续成功覆盖旧失败。

此次没有原生代码改动，不做无关 Chromium 构建；不声称用户正在使用的原生窗口已经更新或验收。旧 TLA+ 有限模型不被扩成此次全业务实现证明；此前不可用的 Bombadil 按用户授权保留跳过。当前阶段的证据来自上述可重复边界测试与真实题，不能签整个浏览器助手的最终产品验收。

当前可交付结论：官方请求恢复的复用、自建整轮截止移除、可见等待/重试和受阻回执误判修复已有源码与自动回归证据；**修后真实模型的来源诚实性及正确 Exa＋Local 的最终答案仍因计数服务失败而未验收**。该缺口不计 PASS，不用第一批缺 Exa 的运行或组件健康调用替代。

独立收尾记录：`.artifacts/exa-firecrawl-native-20261124/request-reuse-independent.zh-CN.md`。审查者另读了实际代码、红绿/突变日志和正式 journal，复算最终冻结 10 个活跃源码/产物哈希，0 变化；没有发现新增确定的代码阻断缺陷，但保持上述真实语义验收 BLOCKED。已单独清理退休 deadline 的两个孤立编译文件，没有全树 clean 或递归改权限。
