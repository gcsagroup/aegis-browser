# 全模块系统验证：本轮结论与证据

2026-11-26。本轮有限审查、确认缺陷修复和代表性真实链路复测已完成；不宣布产品整体验收通过，不宣称所有异常根除。

本轮修复两处客户端误导提示，恢复Local Firecrawl的启动及代表性正文读取，新增可选模型请求阶段探针。Gemma长等待已复现并定位到具体HTTP阶段；上游内部原因未确认，重试完成和一次快跑都不能代替根因解决。

## 候选身份

- 分支codex/assistant-foundation，HEAD032a05dd223c74200e94becb8a696bd17ab67436；保留原大量dirty修改，未commit/push/reset/clean。
- 最终dist/browser/app.js SHA256：9599cf8d55d58cca1fb8ece9e46652b92759cef85b3945b14e90c6ad405cfcc0。标准构建入口apps/assistant/scripts/build.mjs。
- 已核验Node v24.22.3/Undici7.30.2；旧私有Low标签Node未改ACL，本轮显式选正常Node。
- Native沿用 .artifacts/build/assistant-dev-20261125T100412405Z/receipt.json，Chrome155.0.8059.80。本轮无C++改动、未重编Chromium。
- 各Native样本保存runtime前后hash，样本跨越多个候选版本，不能全部当成最终UI全量回归。多数真实侧栏为headless Native，不等于物理窗口或用户手感验收。

## 确认问题与处理

| 编号 | 症结/实际事实 | 处理及目前结论 |
|---|---|---|
| MU-001 | 图片暂存后选text-only模型，官方明确拒绝、0入档/0模型调用，客户端却报发送无法确认 | 精确匹配官方code/reason给固定中文，保留草稿；未知/accepted后迟回不改。受控与双真实模型拒绝→移除图片→普通回答通过 |
| MU-002 | 原Local Firecrawl在MCP启动时npx/npm-cache EPERM，未进入scrape | 固定0.1.1发布源码cargo --locked独立安装；仅本地预览command更新，有字节备份/SHA。MCP及正文恢复，双模型scrape成功。旧EXE有Low标签，但未抓到npm实际token，MIC仍非单因素证实的唯一原因 |
| MU-003 | 先前DNS实测198.18.*，public-only拒绝；后来相同探针解析公网并取得正文，变化触发者未知 | 保留两种条件；不关闭public-only，不要求Cloud Key，不断言Local一律不能用 |
| MU-004 | 系统代理127.0.0.1:7890启用但无监听，Chrome报ERR_PROXY_CONNECTION_FAILED | 未改用户系统；仅独立测试进程直连对照可加载。原失败保留，不能算网络已修 |
| MU-005 | Gemma间歇无数据超时；另有持续数据但输出很慢 | 探针已捕获下述完整时序；内部原因仍未知。不改超时或另加重试层凑绿 |
| MU-006 | 旧Selenium空快照样本缺动态目录GitHub API/jquery/CDN测试依赖，控制台有失败 | 只补核实的4个精确公共测试依赖。DS完整跨页/四字段/设置返回通过；GM后续也完成，但保留TIMEOUT。无产品守卫/授权修改 |
| MU-007 | 已共享但未取得正文，被Client误解释为页面类型不支持；零资料又隐藏了来源说明 | 只陈述发问时已共享、本轮未提供正文；复用既有terminal turn-notice显示。无新读取/权限/弹层/运行状态。受控及双真实模型故障场景通过 |

产品改动只涉及MU-001、MU-007和可选诊断；Local修复是独立安装/本地预览command。未改SDK、SSRF、用户代理/DNS或重试/超时策略。

## 长等待：各层具体发生了什么

Gemma真实Native样本gmwaitdiag3，stream10，北京时间2026-11-26 02:57:47.004开始。以下为相对该流的时间。

| 时间 | 负责方与事实 | 结论边界 |
|---|---|---|
| 52ms | 原有token-count请求完成 | 此次不是计数前置慢 |
| 54ms | 模型生成请求body发送完成 | 请求已派发 |
| 93ms | 模型HTTP200响应头 | 连接已建立，200不等于推理成功 |
| 5,180ms | 唯一348B/1块数据 | 字节不是模型正文；未记录内容，不能判断是心跳/思考 |
| 5,180→60,008ms | 无更多数据或模型语义事件 | 停顿在已建立的模型HTTP流上 |
| 60,010ms | 正式finish(error/TIMEOUT) | 既有官方语义事件idle限制触发，不是新增整次研究60秒截止 |
| 随后 | 官方retry1/max1，约541ms退避 | 正式journal/UI有重试状态，没有第二层SDK隐性重试 |
| 重试流约24.8s/25.7s | 首字节/首语义事件 | 重试也慢，随后tool-calls结束，任务最终completed |

此超时流nextEventWaitMs=60010、consumerNextGapMs=0。可排除此样本“Host收到事件后迟迟不再消费”和计数慢；仍不能区分网关缓冲、后端生成或连接链路内部原因。

不同类别：gmwaitdiag1 stream20约1.69s已出现可见输出，但53,888B/163块持续到153.64s才stop，UI及时显示正在输出回答。当时尚无消费聚合，因此不能对该慢流作相同强度的消费侧排除。

正常对照：gmwaitdiag2各模型流小于10s；dswaitdiag1最长约4.31s。同链路一次快跑不证明根除；两模型请求长度/工具步骤不同，也不作为严格性能排名。

API前端返回aiohttp标识。health200只证明存活，metrics/version未取得可用排队/推理指标。用户已确认别人维护，自己只有API使用权限；本轮未访问管理面、未向他人发消息，远端内部原因停在此证据边界。

## 探针职责与局限

Host接收既有官方llm/stream；company-provider只标记原有token-count前置；Undici官方channel观察HTTP阶段。Client继续展示正式Host事件，不从诊断文件派生另一套运行状态。

- 默认关闭；AEGIS_ASSISTANT_MODEL_DIAGNOSTICS_ROOT须精确等于Profile助手dataRoot。Native测试只启用自己的Profile。
- 仅存SID/流/HTTP编号、阶段、状态码、字节/块数、首末时刻、语义事件/消费间隔、稳定错误码及finishKind。512KiB限额/显式触顶标记；不存prompt、正文、URL、headers、Key或原始错误。
- 创建请求时绑定Host/流，后续按同一HTTP对象关联。双Host/连接复用/无关HTTP不会混归属；卸载只删自己订阅。
- 不替换fetch、不tee、不加timer/retry/队列/取消控制器；原chunk/error/return保持。坏sink不阻断业务，Host关闭后flush。
- next等待包括IO/SDK解析/本地调度，不等于纯远端耗时；consumer间隔不等于已证TCP背压。transport-error可为正常SDK收尾取消，要结合finish；stream-end不是业务成功。

现有等待/已用时间/停止、退避重试与重新请求提示已核对。没有编造“服务器排队”等未知理由；也未通过延长等待或隐藏错误冒称稳定。

## 模块与组合覆盖

A对话/插话/重答；B共享/引用/截图；C搜索/抓取/来源；DCU/授权/提交；E模型/设置；F文件/下载/导出；G历史/分支/冷恢复；H启动/连接/异常。

“直接锚点”表示源码有对应断言，不自动等于本轮每条原生验收通过。28对是审查网格，不是穷举所有操作。

| 配对 | 状态 | 测试锚点 | 边界 |
|---|---|---|---|
| AB | 直接锚点 | native-browser-app.test.ts | 图片/引用+共享A/B发送与重答，排除C |
| AC | 直接锚点 | search-interleavings.test.ts | 成功/空/错误×queue/steer/stop-resume×共享变化 |
| AD | 直接锚点 | action-navigation-host.test.ts | B聊天与A准确目标操作并存 |
| AE | 直接锚点 | model-picker-app.test.ts | 运行锁、迟回与会话模型归属 |
| AF | 直接锚点 | file-app.test.ts | 上传读取、停止恢复及同一会话导出 |
| AG | 直接锚点 | app-history.test.ts、regeneration.test.ts | 会话/版本/子分支与问题身份 |
| AH | 直接锚点 | http-transport.test.ts | 关view、回执丢失与Host继续执行 |
| BC | 直接锚点 | search-interleavings.test.ts | 已接收问题不取得后来的新文档 |
| BD | 直接锚点 | action-navigation-negative.test.ts | 撤权/导航期间迟回不复活操作权 |
| BE | 新增受控序列已通过（有限边界） | native-browser-app.test.ts | 已显式绑定的SID：共享写回等待→换全局默认→原SID/草稿保持→明确选模型→带共享发送；空白未绑定SID按SDK继承实时默认 |
| BF | 新增受控序列已通过（有限边界） | native-browser-app.test.ts | 已提交引用/正文→撤共享→同URL不同documentId→Markdown与诊断导出；未读新正文不入档，不新增读取 |
| BG | 新增已通过 | browser-context-retention.test.ts | 撤权→同URL新文档→冷恢复→历史→明确重共享 |
| BH | 直接锚点 | native-browser-app.test.ts、http-transport.test.ts | 准备中关闭界面及范围保留 |
| CD | 直接锚点 | action-tools-host.test.ts | 公开搜索→审批→精确新标签正文回读/拒绝/撤权 |
| CE | 新增已通过 | cross-module-sequences.test.ts | A搜索等待→改默认→B新模型→A保持原路由 |
| CF | 新增已通过 | cross-module-sequences.test.ts | 实际检索回执→文件→指定SID下载及失败恢复；双模型Native另有实测 |
| CG | 直接锚点 | search-host.test.ts | 来源重开保留且不重搜；不冒称冷启 |
| CH | 直接锚点 | firecrawl-host.test.ts、search-provider.test.ts | 取消、迟回、服务错误与空结果分类 |
| DE | 新增受控序列已通过（有限边界） | model-picker-app.test.ts、action-approval-host.test.ts | 真实DSH审批pending→换全局默认→产品RPC拒切当前模型→批准原路由操作一次→正式Native新会话用新默认；运行中改同provider Key/endpoint仍待定 |
| DF | 直接锚点 | playwright-file-delivery.test.ts | 审批下载、撤权时点、文件hash与后续下载 |
| DG | 局部锚点 | task-continuation-app.test.ts | 重答不授权；Native冷恢复CU完整链未证明 |
| DH | 新增原生验证 | test-assistant-reload-inflight.mjs、http-transport.test.ts | 输入中reload退休旧执行器/旧cap403、新请求重新审批 |
| EF | 确认缺陷后已修 | model-picker-app.test.ts | 图片暂存→text-only拒绝→兼容模型接收一次，精确拒绝文案 |
| EG | 直接锚点 | model-picker-app.test.ts、model-settings.test.ts | 模型选择/默认持久化及迁移 |
| EH | 新增已通过 | model-settings.test.ts | 真实提交前/后离开→实际写入收尾→冷启→实际Key调用 |
| FG | 新增已通过 | file-app.test.ts | 同名不同hash→迟回→切SID→逐版本读取→冷启 |
| FH | 新增已通过 | file-app.test.ts | 关闭导出/下载准备后迟回不替换B、不晚发下载 |
| GH | 新增原生验证 | host-restart-process.test.ts、test-assistant-restart.mjs | 实际Host/浏览器进程替换、草稿/历史、未知任务不自动重放 |

BGH/EGH/FGH有受控连续序列；BDH/CDF仍是局部证据，未拼接成完整同一Native轨迹。完整Native Actor跨进程CU及CU中编辑同provider连接策略仍保留。

## 实际验证

| 组/样本 | 实际结果与限制 |
|---|---|
| 检索61、设置/历史/附件/传输73、共享校准67 | 各整组通过，有重叠，不简单相加 |
| core43、图片能力/发送31、Aegis下CU28 | 各组通过，CU0skip；旧下载EXE启动Temp权限失败保留 |
| 新BE/BF/DE/ACK4、历史/搜索/继续27 | 各通过；旧cross-cu-delivery仍记33/34，ACK精确校准回放另过，不改旧日志 |
| 最终网页/来源/提示77 | 最终app修复后77/77，final-boundary-regression.log；实际构建UI单项1/1另见unreadable-boundary-native-contract.log |
| 探针10、连同旧恢复回归16 | 各通过；观察关闭/坏sink/字节一致、头前后/心跳/断连/取消、并行归属、慢消费return、截断；独立审查者重跑10/10 |
| Native startup/reload/restart/inflight-reload | 4控制器通过，实际进程替换/旧cap退休；不是完整Actor冷启CU |
| gmshare1 / dsshare1 | 双模型旧正文→撤权→同URL新文档→历史→明确重共享 |
| gmcapreport1 / dscapreport1 | 图片拒绝/草稿→普通回答；真实Exa→create_file→浏览器下载，Host/实物SHA一致 |
| gmfcrecover1 / dsfcrecover1 | 正式抓取失败，未冒称取得正文，后续普通聊天完成 |
| gmfcok1 / dsfcok1 | 正式scrape成功200/source=local，实际正文用于回答 |
| gmremain1 / dsremain1、dscuround3、gmwaitdiag1/2/3、dswaitdiag1 | 代表性跨页或四字段/禁止提交、设置ACK/返回完成；GM长耗时及旧TIMEOUT失败保留，不计性能通过 |
| gmunreadable1 / dsunreadable2 | 独立浏览器代理502+真实模型/Native：shared=true/readable=false、空sources、0工具；终态说明实际可见，普通聊天completed |
| dsunreadable1 | 测试代理未处理ECONNRESET致controller中断，不计产品通过；fixture修后新DS2样本通过 |
| 设置内部Windows CU | 独立Profile启动，但工具不能可信确定浏览器URL而停止，无可用页面观察，不判白屏/通过；仅清理已核对EXE/Profile的自己PID3588 |

实际CU为Playwright attach/sharedOnly，逐步骤审批是现行合同。本轮未将它冒充原生Actor或launch workspace。系统代理失败样本保留；后续直连仅独立测试进程，用户系统不变。502代理只用于验证“网页失败时普通聊天继续”，不证明真实网络已修。

原日志/覆盖表在仓库 .artifacts/module-review-20261126/。真实Native stages/journals/progress-trace在 .artifacts/composer-feedback-20261125/real-样本/；实物、截图与runtime前后hash在 .artifacts/cu-browser-expansion-20261117/feedback16-ordinary-gemma-20261118/runs/样本/。

## 独立审查与剩余边界

独立审查者读取最终探针/MU007及实际gmwaitdiag3/gmunreadable1/dsunreadable2，未发现本范围新增阻断。gmwaitdiag3共29流/58HTTP请求均有终结事实，468条149102B未触限；探针另独立重跑10/10。这不是整个dirty tree的全量代码评审。

1. Gemma间歇无数据及持续慢流的内部原因未查明，性能不可验收。已留可供维护者关联的无正文时序，未自行发送。
2. AI设置内部WebUI关闭/保存/迟回实际窗口链仍未验。工具停止后按用户允许的“不可测先保留”处理；仅ACK/返回已验。
3. Native Actor跨浏览器冷启CU、BDH/CDF完整同一Native轨迹、CU中修改同provider连接策略仍未完成。
4. 系统失效代理/Fake-IP仍属部署边界；不静默改系统、不放宽public-only，不掩饰未读网页。

本轮不新增或扩大TLA+/Bombadil结论。下一阶段针对保留项补证据，不重跑已闭合的全部基线，也不把它们转成用户必须重新手测的负担。


## 用户追加：服务器日志关联复测

3轮Gemma均有TIMEOUT（共6次、2轮最终失败）；3轮Ollama均完成无TIMEOUT。另9项设置回归及5条新增受控配置/授权/恢复轨迹通过，未改产品。各项范围与未关闭边界见[追加复测记录](2026-11-26-model-log-correlation.zh-CN.md)。这不推翻原来的“整体仍不能验收、上游内部原因未知”。
