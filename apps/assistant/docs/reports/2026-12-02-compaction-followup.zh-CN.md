# 压缩触发与原三轮异常复核

状态：2026-12-02 本轮缺陷修复与约定的真实多轮复测已完成，最终版本为 v32。压缩阈值、重试次数与当前轮保护均未改动。前半部分保留原事故核实；分版结果、未验边界与缓存未知原因均在下文分别记录，不代表整个 Agent 或所有网站验收通过。

## 条件与时机

执行者是 Host 中固定版本 DSH BasicCompactionEngine；浏览器只展示正式压缩事件。

1. `agent/pre-step`：准备下一次模型步骤前检查。这包括新一轮的第一步，以及工具结果返回后的下一步，所以用户常在刚发新消息时看见压缩。
2. `agent/request`：目标 provider/model 与上一次正式 request/header 不同时，按新模型容量和拟议请求头重新检查。只是调控件不会执行这一步。
3. 普通压力阈值为 `floor(min(容量 × 0.7, 容量 - 回答预留 - headroom))`。公共 headroom 为 1024；具体部署可覆盖。TokenMeter 计算当前有效上下文，包含系统提示、工具结构、历史与资料，不能只数字数，也不等于上一条回答底部的百分比。
4. 每次压力检查先尝试已有确定性工具结果清理，仍超阈值才选择可压缩的历史区间。空白新会话还没有 durable request/header 时直接返回，不会因“新建会话”本身而压缩。
5. `compactionRetries=0` 表示一次压力检查最多一次区域凝缩尝试；摘要恢复 hook 和 HTTP 重试属于其他层，不能据此保证只有一个模型 HTTP 请求。`maxOverflowRetries=0` 表示禁用“模型请求报告上下文溢出后再额外压缩重试”。这两个参数不表示整个会话一生只能压缩一次。

默认保留比例来自固定 SDK，为消息预算的 0.16；当前主模型输出预留与摘要输出预算是两项不同职责。摘要只替换有效历史，用户新问题和正在做的任务不能被擅自换成辅助模型的改写。

代码入口：`src/host/host.ts`、`src/host/company-model.ts`、`src/host/compaction.ts`；精确调度与定价公式在固定 `@deepseek-ai/dsh-compaction-basic`。官方 SDK 默认重试值为 1，产品配置为 0 是为了保留当前轮保护；不能忽略这个边界直接恢复默认值。

### 为什么这轮保留请求前检查

已经调研固定 DSH rc.1、Codex 固定源码及 Claude 官方产品/API 文档，证据在 `.artifacts/compaction-followup-20261202/timing-review-b.md` 和 `timing-sources-b/`。当前机制本就能在任务中的工具步骤边界检查，不限于新一轮开头；但不会在一个模型响应流中间改写历史。

回答结束后提前整理有成熟实现，但仍需正式串行维护或带历史版本的候选协议。DSH 现成 `compactNow` 走 `runMaintenance`，不是任意后台 Promise；它采用强制缩减策略，新输入默认等维护结算，不能每答完无条件接一次。Codex 研究版本的 post-turn 有开关、待发输入和取消条件；其异步候选还有模型、历史版本和 owner 围栏。不能只照搬一个触发回调而省略这些约束。[DSH 维护入口](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/compaction/compaction-basic/src/index.ts#L407)、[研究版本 Codex post-turn](https://github.com/openai/codex/blob/6b36f44a934e7f73132781230186114521ddbb4a/codex-rs/core/src/session/turn.rs#L929)。

本轮先修已经复现的估价漏算，保留官方执行与检查点事务，没有新增 post-turn/并发压缩。将来确有等待收益再单独验证空闲维护与新消息、切模型、停止和编辑的竞争；不以多付一次摘要调用来掩盖每轮错误压缩。

## 原日志重新核实

目标为 `session-ab11a150-64ba-4b9b-9d8f-cd0654b9be35`，原日志 seq 200–299。读取实际 Profile 原文件，前 301 行 SHA256 与原收据 `52813c0a94a857e6ca5366e29482fba1ca929e591c9161451fd983d8586d5963` 一致。没有把早先审查报告直接当本次事实。

| 事件 | 原始事实 |
| --- | --- |
| turn8 首次压缩，seq205–208 | 有 summary、对应 replace checkpoint 和无错误的 end；68 个历史节点被替换，确实提交 |
| 同轮后两次，seq234–235、242–243 | start/end 记录当前轮保护错误，无 summary/checkpoint 提交，不能算有效压缩 |
| turn8 | 目标 Kimi request/context 为 32768，后续以 error 结束 |
| turn9、turn10 | 有后续正式摘要和 checkpoint，各轮最终 completed；这不能证明原问题已解决 |

该现象不是“第一次压缩忘了保存”。真实链路包括过小的本地容量，以及当前轮增长后不能把当轮工作整体压成摘要的保护。

## 当前容量与修复覆盖

本次只读取现有 Profile 的目标模型字段，并使用 `OLLAMA_API_KEY_2` 对同一 Ollama Cloud 的 `kimi-k2.6` 执行一次 `/api/show` 元数据查询；没有调用模型生成。

| 项目 | 数值 |
| --- | ---: |
| 出问题时本地 Kimi 容量 | 32768 |
| 本次实际读取的已保存容量 | 262144 |
| 本次服务 `/api/show` 返回容量 | 262144 |
| 当前已保存 main maxTokens | 4096 |
| 原 32K 普通阈值 | 22937 |
| 以当前 256K 同公式阈值 | 183500 |

本轮模型配置改动已经收口容量来源：严格匹配的官方 Ollama Cloud 新容量会覆盖旧容量，保存、采纳目录、发送时选择都使用一致合同；不会按模型名称猜容量。标准完整回归中，两种大/小窗口切换测试通过，分别检查无需压缩和真正需要压缩，后续多轮不反复使用旧小值。

这证明原失真容量路径已有修复和受控回归，不等于将旧三轮逐请求在线重放。之前 10 轮真实 Native/Ollama 的普通问答和图片测试也不算作长历史压缩验收。

## 原先列出的边界与当前结论

- 真正接近服务容量时，当前轮工具结果增长造成的压力如何处理；不能通过删除原任务保护来过测。
- 摘要提交以后仍高于阈值，界面应区分“已提交但仍不足”与“没有提交”，不能只显示一个完成动画。
- 停止、切模型、模型错误与下一轮之间的检查点是否被正确复用。
- 真实多轮压力下，服务 Token usage 与本地估算的差距，以及摘要质量和耗时。

其中停止、切模型、检查点复用与中文真实压力已经完成下面的多组 Native/Ollama 复测；不能继续统称“未验”。原事故的“摘要已提交但仍不足”通过真实旧日志确认，当前轮保护保留。尚未声称完成所有真实服务极限容量、所有工具循环和摘要质量/性能基准；单个活跃任务无法安全缩减时仍可能诚实拒绝，这不是承诺永不超限。

只读脚本与脱敏数值证据：`.artifacts/compaction-followup-20261202/audit.mjs`、`original-timeline-and-current-capacity.json`。只输出事件身份、容量、计数和错误分类，未复制用户正文、图片、推理或凭据。

## 新的真实反例与修复方案

原始真实反例 `cp-p01` 使用独立 Native Profile、真实 Ollama Flash / OSS 和透明转发，仅将客户端测试预算设成 64K / 32K；两者服务真实容量为 1M / 128K。这里没有伪称服务只有小窗口。

连续三批中文记录完成后，换 OSS 的估算从旧头 32322 降到新头 15588，低于目的阈值 22937。当前问题已在正式 Session 中，排除了漏计新输入；没有 compaction/start。服务返回 HTTP200、stop、prompt33320，随后 SDK 依据客户端测试 32K 映为 CONTEXT_WINDOW_EXCEEDED，**并非证明服务实际拒收或 128K 超限**。

新增 `compaction-language-switch.test.ts` 在原固定依赖运行失败，断言就是“中文历史必须触发目的 32K 压力检查”；没有改宽窗口或放宽断言。根因是 canonical envelope 改变后退回 chars/4，中文估算偏低。跨模型舍弃旧 usage 本身是正确设计，不能把别的 tokenizer 用量当作精确新模型计数。

采用 [ADR-027](../ADR-027-request-pressure-and-durable-shadow-prices.zh-CN.md)：只修请求估价；保留旧日志、纯投影与 shadow 协议。新增显式 request 估价方法，摘要收缩同步使用；两包 patch、锁文件及实际 runtime 哈希配套校验。没有修改阈值、重试次数、Stop 或当前轮保护。

临时安装的 patch-commit 曾更新旧共享测试依赖。发现后立即以冻结 v21 的原 manifest/lock 恢复；原研究记录的四个依赖 JS hash 全部一致，v21 标准 runtime 检查通过。新实现已迁到独立 `C:\Temp\AegisCompaction-20261202` 安装，后续冻结版独占该依赖，不再覆盖原红例环境。用户 Profile 未操作。

## 当前已运行的验证

| 条件 | 实际结果 | 边界 |
| --- | --- | --- |
| v22 原依赖，新中文换模型回归 | 1 失败，原压力断言红 | 保留失败日志，不计产品通过 |
| v23 标准构建与五文件定向测试 | 构建成功，14/14，通过取消、迟到、冷恢复、容量与统计 | 受控回复，不能代替真实 LLM |
| cp-a01，原服务真实容量 | Native 8 轮 completed，无 compaction，无 UI 未捕获异常，正常退出且 runtime 不变 | 这是修复前的大窗口对照；不证明压缩功能 |
| cp-p02，修复后的相同小预算 | Native 8 轮 completed，另一次用户 Stop 正式 aborted；继续后一个摘要检查点提交，后续短追问与来回切模型未反复压缩 | 主问答 low；辅助摘要实测 none，不能称摘要 low。随后另测 low 摘要 |
| cp-p03，重复小预算并校准测试服务默认档位 | Native 8 轮 completed，另一次 Stop 正式 aborted；一个摘要检查点提交，短追问未新增压缩 | 主问答与实际完成的摘要 wire 均 low；预算1880、八个城市、两次算术复核正确 |
| cp-p04，最终 v25、收到真实摘要 SSE 字节后再 Stop | 8 completed + 1 aborted；取消的 compactionId 从未提交，继续后另一 ID 提交，全部语义断言通过 | 摘要 low；后续未反复压缩，侧栏保持原 CID |
| cp-a02，最终 v25、真实服务容量对照 | 8/8 completed，无压缩；预算、城市与算术断言通过 | 真实容量 1M / 128K，未用小预算当对外配置 |
| img-real-06，最终 v25 图片组合 | 3/3 completed：OSS拒图保留草稿→Flash直接识图→OSS普通问答→Flash回看历史图片 | 新模型草稿选中后旧红字已清，未启用本地视觉、未借其他 key |

证据在 `.artifacts/compaction-followup-20261202/`；Native 报告保存独立 Profile、CID、正式标记、透明 wire 数字、退出与版本收据。后续结果补在本报告，不用一次成功覆盖全部边界。

相同 cp-p01 原始事件前缀离线双版本重放：请求估算由 15588 改为 30668，真实 provider prompt 为 33320；两版持久 shadow 总价均为 12325，原单位未被改写。改进后超过 22937 压力线，仍不能称精确 tokenizer。证据 `same-journal-pressure-comparison.json`。

另对用户原三轮真实日志做了只读兼容重放：seq208、248、276、299 四个前缀在旧 v21 与新 v25 中，所有保留节点的 legacy 价格、contextPressure 及 tokenUsage 纯投影逐值一致，且前301行原始身份哈希再次匹配。未修改原日志，未启动其 Host、未发模型请求。此处裸 TokenMeter 没挂完整路由附件定价，记录的 request 数字不能冒充真实请求价格或摘要效果；这里只证明历史计价协议的兼容，见 `original-journal-compatibility.json`。

压缩行为阶段 v25 共完成 **19 个真实用户轮次和 1 次故意停止**。三组均无未捕获侧栏异常，Native 正常退出，runtime 身份未变，辅助日志已脱敏。该阶段冻结 462 个输入逐个核哈希。随后 v26 只修改下述测试的异步就绪前提；当时产品 app.js / app.css 与 v25 逐字节相同，v26 输入也曾核对当时 canonical，见 `final-real-results.json`。这份历史快照不用于声称后来的 i18n 修改与 v25 字节相同，不把这些真实用例外推成所有网站或整个 Agent 无缺陷。

### 完整回归与唯一失败的处置

v25 标准串行完整回归实际退出 1：**2229 项，2185 通过、1 失败、43 条件跳过、0 取消**。原日志 `test-v25-full.log` 保留，不能称全绿。唯一失败是 `continuous log replay (unchanged sharing, steer, error)`：Host 已结束、Stop 已隐藏后，测试立即断言 Send 可用；精确堆栈为原 `dist/tests/interleaved-replay-app.test.js:338:24`。

源码证明这两个条件不足以推出 Client 已发布可用恢复入口：发送还有 Inbox、同步、提交清理与 Native 选择等门槛。原失败没保存各门快照，具体阻塞子状态仍未知；原断言 24/24 复跑通过也不能证明没有竞态。因此未据此修改产品恢复机制。

经独立审查，v26 使用既有 10 秒等待，要求精确 `resume-pending`、原 SID、失败 turn 和 enabled 同时成立；原可用性、归属、仅恢复一次、消息身份及最终答案断言全部保留，没有延长等待、放宽断言或重试模型。标准构建通过；该文件 **9/9 通过，0 跳过或取消**。这是测试就绪前提更正的定向验证，不能改写 v25 原完整回归结果。参考 [Playwright 的有界自动重试断言](https://playwright.dev/docs/test-assertions#auto-retrying-assertions)，未为此引入新测试框架。

图片补充：真实 img-real-05 暴露出一个旧提示残留。A正式拒图后，B只作为下次发送草稿时，界面仍显示“当前模型不支持图片”。修复只改变该 SID 的旧 modelRefusal 提示归属，比较 next-send 草稿路线；不声明 B 有视觉、不发能力请求、不改 Host 拒收或草稿。B→A不复活已撤销旧提示；同模型只调思考、仅打开菜单不清错误。v24 的新业务断言真实失败，v25通过，最后真实 img-real-06复核。此前一次测试在构建尚未生成 dist 时启动，单列为 `test-v24-stale-image-not-ready.log`，不计产品红例。

独立第二轮审查及8项正式计量回归见 `meter-review-b/implementation-review-b.md`；两项反向验证分别撤掉 raw assistant 修正、恢复旧摘要 shrink，均命中断言，恢复后绿。未修改安装包或冻结版做 mutation。审查发现的发布侧车缺 import 已补齐，正式 bundle 原本具备该 import；不会把它伪称 Native 故障。

### 最终 v32 再验与完整回归归属

i18n 完成后，使用同一最终 v32 再跑真实 Native 侧栏和 Ollama，未使用用户 DeepSeek Key。`cp-p05` 再次完成三批中文材料、换 OSS、摘要流返回字节后主动停止、明确继续、两次短追问及 Flash↔OSS 切回：**8 completed + 1 deliberate aborted**。取消 ID 只有 ABORTED end，无 summary/checkpoint；新 ID 提交唯一 summary 和检查点，后续再无 compaction/start。1880 元预算、八个城市及 21/323 算术断言保持，主问答和两条摘要实际 wire 均 low；64-token 标题辅助为 none。

同版 `img-real-12` 的 **3 个 completed** 覆盖拒图保草稿、选新视觉模型清旧提示且不提前请求、直接识图、切纯文字模型普通问答、再切视觉模型追问历史图片。两组共 **11 completed + 1 主动停止**，无未捕获 UI 异常，Native 正常 code0 退出、无强杀、runtime 不变、辅助日志脱敏通过。本地兜底视觉关闭，未下载模型；压力 64K/32K 与服务真实 1M/128K 继续分开记录。

完整回归的新结果是 **v31 的 2237 项：2194 通过、0 失败、43 条件跳过、0 取消**。v31→v32 仅欢迎语本地化调用与对应精确断言两文件不同，v32 标准构建成功，四文件定向 **22/22 通过**；不将 v31 全量说成 v32 也重跑全量，不覆盖或删除前述 v25 的原失败记录。43 项环境条件跳过也不算执行成功，具体名字保存在最终汇总。

最终 466 个编译输入逐个验证 canonical=冻结 v32，两包实际 bundle 与 Native EXE/DLL 均核对实际哈希；标准 pnpm 锁定安装、主工作区标准构建与最终 check-runtime 均退出 0。最终证据汇总 `.artifacts/assistant-i18n-20261202/final-acceptance.json`；真实原件在该目录的 `cp-p05/report.json`、`img-real-12/report.json`，分版自动测试原日志见汇总。三语主流程及 Native 构建归属勘误见 [i18n 收口报告](2026-12-02-assistant-i18n.zh-CN.md)。

## 缓存命中：已确认与未知

客户端复用 DSH `tokenUsage` 正式投影：缓存比例是该会话累计 cacheRead /（uncachedInput + cacheRead + cacheWrite），不是刚才那次请求的缓存率。投影按 assistant/message 或 assistant/attempt 的有效最终样本累计，重试有独立语义；不把标题和 compaction/summary 辅助调用混进聊天累计。单次 wire 则单独记录辅助调用费用，两者不能直接相加混比。

| 同一真实会话 | 单次输入 / 缓存 | 单次命中 | 会话最终累计 |
| --- | ---: | ---: | ---: |
| cp-a01 中 OSS 连续第三轮 | 35709 / 33104 | 93% | 56% |
| cp-p03 压缩后 OSS 连续第三轮 | 19935 / 18624 | 93% | 54% |
| cp-p03 辅助摘要 | 23892 / 23808 | 99.65% | 不计入聊天累计 |

因此“刚刚这次已到93%，底部仍五六成”在本次真实数据中可以同时成立，没有发现本地百分比算术错误。连续新增长材料、模型切换后的低命中请求会影响累计；压缩改变后续历史前缀，下一主请求需要重新建立相应缓存。[DeepSeek 官方前缀规则与 best effort 说明](https://api-docs.deepseek.com/guides/kv_cache/)、[Claude Code 对切模型与压缩的成本解释](https://code.claude.com/docs/en/prompt-caching#compacting-the-conversation)。这些是机制参考，不把其他服务商的 TTL 或细则冒充 Ollama 的承诺。

未知仍保留：本次某个相同模型的新材料请求服务返回 cached=0，后续又恢复；没有服务端路由/缓存日志，不能断言是哪一层驱逐、路由或 TTL 导致。没有为提高比例去删必要网页资料、权限边界、工具信息或伪造数字，也没有加入人为 warm-up 模型请求。数值与正式投影重放见 `cache-evidence.json`，可复查各单次和累计口径。

进一步核了正式 envelope：cp-p04 的 OSS turn5–7保持同一模型、同一 low 档及相同21项工具 schema，系统提示没有中途重写，也没有再次压缩；单次仍从16288/18444降到32/19730，之后又恢复。只能排除这些已记录的变化，不能据此证明未保存的完整序列化 body 前缀必然逐字相同，更不能代替服务端缓存日志。证据只保存数值和不可逆哈希：`cache-envelope-evidence.json`。按本轮范围保留未知，不做猜测性修复。

### 追加：与 CodeBuddy 的真实记录对照

用户随后要求解释 CodeBuddy 的 90%+。本次只读核了其当前仓库、已安装 `D:/Program Files/CodeBuddy/resources/app.asar` 内的实际界面代码，以及本机最近 10 份原生会话日志；没有修改 CodeBuddy、启动新模型请求或读取凭据。日志按 mtime 选择，共 230 条有用量的正式 assistant 样本，并非随机性能基准。

明确区别在统计范围：CodeBuddy `ComposerStats.latestCacheReading` 从后向前选择最近一个有归属、非压缩的 assistant 用量；`cacheHitReading` 优先取 `totalTokens-outputTokens`，缺总量时再取未缓存输入+缓存读+缓存写。安装包的 `App-DqJFbnrn.js` 也实际含这条选择逻辑和 “Latest reported model request” 提示，不是拿新仓源码冒充旧安装版。

Aegis 当前 `session-statistics.ts` 消费官方 `tokenUsage` 的全会话累计投影。对同一份原生记录执行 CodeBuddy 实际源码中 AST 提取的两个纯函数，同时用该产品固定 SDK 重放累计投影，得到：

| 真实样本与时点 | 最近请求缓存 / 输入 | CodeBuddy 单次口径 | 同一时点的会话累计 |
| --- | ---: | ---: | ---: |
| CodeBuddy Flash，`716051d2…` 最后一次，8 个样本 | 31104 / 31968 | 97% | 94976 / 157232 = 60% |
| CodeBuddy GLM，`session-4bdcaf08…` 最后一次，51 个样本 | 149056 / 153256 | 97% | 1334272 / 2683878 = 50% |
| Aegis 最终 v32 cp-p05，OSS seq80 | 17872 / 19180 | 93% | 当时 61%，最终整段 60% |
| Aegis cp-a02 真实容量对照，OSS seq57 | 31952 / 33269 | 96% | 当时 64%，最终整段 72% |

所以高于 90% 的单次请求和五六成的累计确实能同时出现在 **CodeBuddy 自己** 的同一段记录里；Aegis 换成单次口径也已有 93%/96%。CodeBuddy 也不是始终高命中：上述同名 Flash 的单次序列包含 0、0、71、98、接近100、10、49、97。显示 97% 不代表这段全部请求有 97% 命中。

这只确认一项重要的显示差异，不证明两产品缓存性能等价。上述 CodeBuddy Flash 的正式档位为 high，Aegis 为 low；题目、历史、工具与时间也不同，不能将差距全归因于显示范围。源日志没有完整序列化 HTTP 前缀或服务缓存日志；工具/system 哈希不能代替那些证据。部分旧样本未上报缓存计数也不能补造零命中。样本中能够同时计算的总输入两种分母没有差值，未发现这里重复加缓存的算术错误。

建议后续底栏改为“最近一次正式请求”，悬停显示命中 tokens / 输入 tokens，另保留明确标名的会话累计。这只改变展示与可解释性；真正的缓存失效优化需另外比较同条件请求。此项追加调查尚未改产品显示规则，不为了提高数字删工具、丢上下文、预热模型或修改服务返回值。

数值、源码和安装包片段 SHA 及执行方法保存在 `.artifacts/cache-comparison-20261202/comparison.json`、`audit.mjs`；源文件位置为 CodeBuddy `ui/desktop/src/components/ComposerStats.tsx`、`ui/desktop/src/utils/usageFormatting.ts` 和 Aegis `src/client/session-statistics.ts`。调查只输出数字、事件位置及不可逆哈希，未复制用户正文或推理。提取纯格式化函数的运行不算新的产品 UI 验收。

### 追加：DSH 原生与用户 93% 会话

继续只读核了 DSH 官方 `dsh-v0.2.2-rc.1` 的 `StatsPills.tsx`、`token-format.ts` 和 `usage-projection.ts`，下载内容分别验证了固定 Git blob；本机 runtime.json 也记录 desktopVersion=0.2.2-rc.1。原生桌面 `UsagePill` 读取 `useProjection('tokenUsage')`，`cacheHitPercent` 的分母是累计 uncachedInput+cacheRead+cacheWrite，**原生 DSH 也是全会话累计，不是 CodeBuddy 的最近请求**。[固定源码](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-chat/src/client/chat/StatsPills.tsx#L101)。

用户原 ZIP `dsh-session-session-dcf471e6-9f2a-4dc3-aa43-4b7e74e79e87.zip` 仅只读打开，原 JSONL 经 stdin 在内存重放，未解压原文落盘或改用户数据。使用官方 rc.1 未改动的 tokenUsage projection，以及 AST 提取的官方显示函数和原 token-format，结果如下：

| 项目 | 实际读数 |
| --- | --- |
| 正式用量样本 | 21 次 |
| 路线 | deepseek-account / deepseek-flash，high，始终相同 |
| 摘要提交 | 0 |
| 系统消息及工具目录不同内容数 | 各 1 版；不据此冒称整个 HTTP 前缀逐字不变 |
| 会话累计命中 / 输入 | 976768 / 1049532 = 93% |
| 最后一次命中 / 输入 | 84992 / 85171 = 99.8% |
| 累计演进 | 开始 0%，随后 49%、58%、65%、74%、79%，中途有回落，最后升到 93% |

因此，用户这份 DSH 的 93% 是真实的累计高命中，**不能拿 CodeBuddy 的单次/累计显示差异将其解释掉**。连续同一路线的后半段多数请求已经超过 99%，早期低命中的权重逐渐降低；这只是原记录实际演进。模型/强度稳定、没有压缩、目录和系统提示稳定都与高前缀复用相容，但仍不能凭这些字段证明每一个高低点的完整服务端因果。

Aegis 本轮压力会话刻意使用 Flash↔OSS、低强度、三批大材料、较少的 8 个正式完成样本和一次历史摘要，并通过 Ollama；DSH 原记录是 deepseek-account 路线。它们不是相同任务、同一服务路线、同档位的性能对照。即使 Aegis 某次达93%/96%，也不能据此宣布整段性能已与 DSH 一样；反过来不能用这组累计差值直接认定 Aegis 代码有缓存 bug。

本次仍未改变底栏算法。可以选择 CodeBuddy 的最近请求读数，但应明确标名“最近请求”，并保留可查的累计；切换口径不代表真实缓存优化。若进一步定位产品前缀稳定性，需要相同服务/模型/强度及相同多轮题目，逐请求比较完整序列化前缀，不能拿既有混合压力组充当该对照。所有原始样本、固定源码和只读复放方法见 `.artifacts/cache-comparison-20261202/dsh-export-replay.json`、`dsh-source-rc1/pins.json`、`dsh-replay-from-stdin.mjs`。没有额外调用模型、修改提示词或删减权限/共享事实。

### 追加：相同服务与题目的真实产品对照

结论：本次四格共 **24 个正式 completed 用户轮次**，没有复现“原生 DSH 累计缓存更高”。这不构成 Aegis 更优的统计结论；只说明不能用此前不同路线、任务和档位的历史差值直接判定 Aegis 存在缓存故障。产品实现、提示词、权限与底栏算法均未因本次调查改动。

使用本机实际 DSH 0.2.2-rc.1 安装包的官方 CLI `web --no-open` 和 Aegis 冻结 v32 Native 侧栏，各用独立临时 home/Profile 与新会话。DSH 没有复用用户现有桌面实例；**本次是官方 Web 与 Native 对照，不是 DSH 桌面窗口验收**。实际安装入口与 main SHA 已核；正常配置补丁只设置测试提供方、工作区、默认路线和关闭 DSH 标题辅助，未替换原产品提示或工具。

双方均实际请求 Ollama `deepseek-v4.1-flash:1017`、low、请求输出上限4096，配置真实1M窗口；仅使用已授权 `OLLAMA_API_KEY_2`。纯聊天六题逐句讨论月亮自转；固定资料六题基于同一份4153字符自有出行材料追问预算、雨天安排和通知，首条含问题共4172字符。双方用户输入字节和题序相同，每格六轮，每轮交替领先方。Aegis 真实移除全部共享页，无上传、引用、CU或压缩。保留双方默认提示和工具，自然回答也会不同，因此不是完整 prompt 逐字相同的 A/B。

| 负载与入口 | 正式完成 / 主请求 | 输入 tokens 总和 | 缓存 tokens 总和 | 未缓存输入总和 | 会话累计 | 最后一请求 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 普通聊天，Aegis Native | 6 / 6 | 34687 | 28846 | 5841 | 83% | 91% |
| 普通聊天，DSH 官方 Web | 6 / 6 | 72303 | 57084 | 15219 | 79% | 99% |
| 固定资料，Aegis Native | 6 / 6 | 53512 | 44046 | 9466 | 82% | 85% |
| 固定资料，DSH 官方 Web | 6 / 6 | 137766 | 100012 | 37754 | 73% | 83% |

累计按 `sum(cached)/sum(input)`，不是平均各轮百分比。四格实际 HTTP 主请求的24条用量与24个唯一正式 assistant 样本逐条配对，累计与官方未修改的 rc.1 用量投影重放、两边 UI 读数相符。两份 Native 报告无未捕获 UI 异常、正常退出、runtime 身份未变；四格均无 compaction/start。**完成数只证明本次对话与计量链路，未评判答案质量或全部产品能力。**

| 单次命中率，按第1至6轮排列 | 实际序列 |
| --- | --- |
| Aegis 普通聊天 | 66%、62%、87%、89%、85%、91% |
| DSH 普通聊天 | 0%、83%、91%、80%、99%、99% |
| Aegis 固定资料 | 32%、90%、90%、83%、94%、85% |
| DSH 固定资料 | 72%、39%、99%、50%、88%、83% |

首轮是新会话，不是已证服务冷缓存：准备阶段同路线已有请求，两产品使用同 key、相同内容还可能互相预热。每格只有一个 block，未重复反顺序统计。工具数量实际为 Aegis 8、DSH 31；各格工具目录各一版，正式系统内容分别1801/5838字节且各一版。更长的稳定提示和工具前缀可以形成更多可复用输入，但也增加绝对输入；不能只看百分比或只凭目录长度给缓存引擎定因。

#### 已定位的可改进点：无语义变化也追加运行时快照

Aegis 每格提交6份1263字符的 runtime-context；同格工作目录、共享状态、能力和规则均未变，仅 `aegis.browser-turn-context.requestId` 不同。离线移除此字段后，12份对应浏览器状态的规范化哈希完全一致。DSH 每格仅提交1份883字符的 runtime-context，另各有一份技能目录与时间上下文。

调用链已核：Aegis `browser-context.ts:255` 将请求编号放进 payload，`:535` 经 `systemPrompt.context` 调用 `renderBrowserEvidence`；无资料时该函数直接 JSON.stringify(current)。**Aegis 已经复用 DSH RuntimeContextProjection**，官方 `dsh-agent-loop/lib/index.js:333` 比较完整快照文本，相同则不新增。请求编号使文本每轮不同，因此现成去重无法命中；不需要再造一个去重机制。

这属于可确认的重复上下文来源，但不是已证明的低缓存根因：实际转发主请求显示 Aegis 两格此前消息前缀均保持不变，新快照追加在尾部，没有发现重写旧历史。它会增加新输入和后续历史体积；究竟能改善多少缓存、时延或费用，仍须对照实验，不能从字符数推算精确 tokens 或承诺命中提升。

后续可审查请求追踪与模型语义的边界：关联 ID 由既有正式 user.source/RPC/回执与诊断保留；给模型的快照只在真实共享、来源、能力或权限事实变化时改变。不得直接删掉安全相关字段、停止/撤销事实，也不得拿历史快照冒充当前授权。修改前还需核所有消费者、压缩后恢复、插话和授权撤销，本轮只记录候选，不实施产品修改。

#### 测量局限与原失败记录

转发器在内存计算消息哈希和前缀位置，原 body/SSE 不改写，不保存密钥、推理正文或完整请求。最初的 system 分段统计只筛 `role=system`，两边均为空数组；该读数**不能证明实际指令没有变化或不存在**。最终改用 SDK `deriveEventMessage` 提取正式系统内容，并将完整消息数组的前缀测量单列。JSON字节前缀不等于服务内部 tokenizer/KV 前缀。

DSH 固定资料末轮的一条早前 assistant.content 与上一请求不同；记录了消息位置和哈希，没有保存原文，原因未定。其余 DSH 普通聊天与 Aegis 两格的已测前序消息保持不变。不能将这一处差异直接判为 DSH 缺陷，或解释此前所有命中起伏。

正式两次运行共34次 HTTP：24次主问答，10次 Aegis 的64-token辅助。9次辅助取消且没有完整 usage，未知费用不能补0。DSH 通过正常配置关闭标题；Aegis 为保证授权的 low，在测试中也将提供方默认设为 low，可能影响标题辅助的完成/重试，不能据此宣布正常配置存在标题缺陷。辅助可能与主请求重叠，**本批不比较端到端速度与总费用**。

另有12次主请求已解析 HTTP200、`finish=stop` 和完整 usage 后，转发器记录 AbortError 且无 endedAt；转发器在下游连接关闭、尚未 writableEnded 时会取消上游。正式 Host 轮次仍全部 completed，数字逐条完整配对。这不等于业务失败，也不证明所有 SSE 尾流完整耗尽或转发零错误；原错误和结束时序均保留，不为“过测”删除。

准备阶段和切组控制错误另列，不冒充产品失败或全绿：

- 启动探针曾因不带 cookie 自动跟随官方鉴权重定向，误判服务未就绪；修正探针后真实 Web 页面就绪，未发模型请求。
- m01 控制器用了不存在的共享 DOM，0次正式问答；m02 错读直接 user payload，m03 没识别原生 zstd 日志且 Web 默认工作区未正确隔离。这些原报告保留，不计入四格。
- m04 的两边普通聊天各6轮均正式完成，但切换负载时点击了尚未打开菜单里的 New 项，整次报告仍为 `FAILED_REQUIRES_CLASSIFICATION`。没有把它改成整体通过。
- m05 在全新独立会话仅执行固定资料两格，各6轮正式完成。减少重复付费，不重跑已通过普通聊天；原题目、业务与归属断言不放宽。四格有效性由原日志、实际 HTTP 与正式终态分别复核。

自有 m01–m05 Web PID/端口已退出，未关闭用户原 DSH 桌面。原 ZIP 再次只读重放仍为7个用户轮次、21个用量样本、累计93%，不同条件的历史事实保留。

证据和可复放脚本位于 `.artifacts/cache-comparison-20261202/`：`matched-analysis.json`、`analyze-matched.mjs`、`m04/report.json`、`m05/report.json`、`matched-relay.mjs`、`plan-review-c.md`、`result-review-c.md` 与 `review-evidence-c.json`。独立审查再次离线核了四份日志、24轮与唯一用量配对，未发现调查收口阻断项；指出的材料长度文字错误已按原件改正。模型请求只在两次正式矩阵和已列准备尝试发生；最终数值复核是离线重放，没有额外推理。本轮无产品构建或产品代码变动，不能把分析通过说成新增缓存优化已验收。

## 收口审查

本轮压缩修复相对冻结 v21 的行为只增加请求压力估价修正和旧拒图提示撤销，配套两包 patch、清单、启动完整性检查及回归；后续 i18n 是单独审查的呈现改动。原压缩引擎的触发调度、停止机制、检查点事务、当前轮保护与主提示词均沿用。

| 维度 | 核对结论 |
| --- | --- |
| 正确性 | 旧/新序列相同输入重放、同 envelope usage 与换模型估算、原 stream/改写消息、摘要实际收缩、旧检查点及 prune 都有对应反例；当前问题保持原文 |
| 职责与维护 | 唯一 TokenMeter 提供请求价，Basic 使用新方法比较摘要；持久 shadow 沿旧协议。两个配套包缺一或内容漂移时启动/构建拒绝，不静默兼容错误内核 |
| 提示归属 | Client 只撤销已过时路线的拒图提示，Host 仍在 Send 做真实能力验证；同路线调档不隐藏拒图，其他上传和网络错误不在此分支清除 |
| 安全与外部调用 | 新计量逻辑纯本地，不增加外部服务或下载；真实测试只用已授权 Ollama key2，不调用独立 DeepSeek Key 或 Kimi-k3.1。报告和数字证据不含凭据及推理正文 |
| 性能 | 修正值随可丢弃节点缓存，原 O(surface) 测量结构保留；工具/附件投影仍有编码与分配成本。本轮未做性能基准，不声称零开销 |

独立审查中的不存在 Basic sidecar 风险已核三处实际安装并撤回，原勘误保留，不能拿审查报告代替代码核实。各版完整回归及测试更正按上节分别报告；v25 原完整回归不宣称全绿，后来的 v31 完整回归另有真实成功结果。
