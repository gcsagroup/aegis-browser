# 抓取失败归因与长答插话修复

后续核对：见[Local 限制、超时与有无对照](2026-11-25-retrieval-stack-evaluation.zh-CN.md)。本文件中匿名 Cloud 拒绝和正文未验收的结论只针对当时误选的 Cloud 配置；后续已使用原有 Local 0.1.1、CLOUD=off 完成真实正文读取及对照，不能把 Cloud 拒绝推成 Local 不可用。

2026-11-25。延续[原始真实题记录](2026-11-25-product-acceptance.zh-CN.md)，保留原始失败；本轮只围绕两条通用机制修复，不按MDN、题号或某种回答措辞改写答案。分支仍为`codex/assistant-foundation`，基线`032a05dd223c74200e94becb8a696bd17ab67436`，包含已有未提交修改。

## 症结与依据

### 读取失败后声称读过

原T12的正式tool/result已经是`isError=true/MCP_TOOL_ERROR`，上游错误说明IP/VPN/proxy与无Key拒绝。官方MCP、tools和PiAi没有把失败记为成功；OpenAI兼容的tool消息主要以content传错误信息。模型仍把常识归到本次没有读到的MDN页面，构成内容越界。不能由这些记录推断模型内部为什么忽略错误。

产品有两处可以确定的缺口：没有把逐链接的实际读取状态放入必需的模型上下文；可选`read-evidence` Skill只被列在catalog中，这道题没有加载其正文。侧栏失败站点提示只解决用户看得到，不能代替模型侧事实输入。

采用MCP的[明确工具失败结果](https://modelcontextprotocol.io/specification/2025-06-18/server/tools#tool-execution-errors)原则，结合DSH官方运行时context。没有选择只挂`tools/post-execute`，因为执行前策略拒绝也要被覆盖；官方[工具执行与观察合同](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cookbook/adding-a-tool.md#execution-policy-and-observation)及实际rc.1安装源码均已核对。

### 长答中的补充迟迟不生效

官方`steer`只在下一step消费，不中断正在流式输出的请求。原T15的补充正式入队，但单step持续输出到测试75秒截止；不是丢消息或发送按钮失效。界面此前把这个能力作为忙时默认值，因此不能满足用户及时纠正长答的需要。

[官方Agent合同](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent/src/runtime-types.ts)区分cancel、whenIdle、followup与steer，当前锁定rc.1只有queue/steer两种prompt mode。官方讨论[#7047](https://github.com/deepseek-ai/deepseek-harness/discussions/7047)也指出此类等待，但它是提议，不能假装当前版本已有原子interrupt API。实现沿用官方取消与Inbox；[AI SDK停止流说明](https://ai-sdk.dev/docs/advanced/stopping-streams)也强调必须把取消传到实际模型请求并保留部分输出，而非仅停前端显示。

## 改动及职责

| 负责者 | 接收什么 | 做什么与输出什么 |
|---|---|---|
| `host/public-read-receipts.ts` | 当前turn正式call/result，按step+callId配对 | 生成逐次`failed/empty/returned`读取回执，交给官方required runtime-context；不保存第二份执行状态 |
| Firecrawl policy | 官方Agent及上述投影 | 每次模型请求前刷新并持久化本轮读取事实；不依赖Skill是否加载。失败必须明确该链接未读成功，常识可解释但需标明；returned不保证全文或逐项查证 |
| 侧栏 | 用户选择的发送时机、当前turn/startSeq | 忙时纯文字默认“停止当前并发送”；保留“下一步补充”和“排到本轮之后”。同一请求身份走原官方Client；正式接收前不清草稿 |
| HTTP载体与Host接收边界 | 产品`interruption`目标和原官方queue RPC | 复用短接收围栏；核对原会话/轮次/起始序号、Native选择后调用官方cancel(keepInbox)，最多等5秒收敛，再以同requestId走官方prompt。未添加执行循环或优先队列 |
| 官方Host/Client/Native | 取消、消息、日志、页面范围 | 官方Host拥有正式aborted/completed及Inbox顺序；Client拥有接收投影；Native拥有标签、文档、授权。已执行操作不回滚 |

读取事实只含受限URL、调用身份和结果：不复制query、fragment、凭据或原始上游错误；超长路径省略；最多16个已结束尝试并标注省略数。新轮明确发送空列表，使历史失败不能冒充本轮事实。同一URL后来成功仍保留成功回执，不能把旧失败说成持续未读。

中断边界如下：

- 已有next-step/next-turn消息保留官方顺序，**不承诺插到旧队列前面**；界面明示。附件或新链接材料继续走排队路径。
- 重试先查正式消息/Inbox的requestId；已接收的相同请求不再次取消新轮，也不重新绑定到新页面。
- 另一view的Stop会取消尚在等待的中断接收；view关闭、请求失效、收敛超时不会挂后台继续发送。未接收的新文字仍保留草稿。
- Native等待取消期间可能换页，因此在等待前、等待后都校验**相同RID和selectionKey**；不把用户文字转给新标签。独立审查指出此await缺口后已补定向回归。
- 自然结束的同一旧轮不需要再取消；轮次已变、被另一次Stop停止或目标过期则拒绝迟到中断。取消成功与新文字接收成功分别通过原正式事件/回执呈现。

这不是“保证模型永不误述”的语义验证器。它补齐可靠的模型事实输入，并由真实题检查是否改善，保留不能证明的部分。

## 自动验证

- 标准构建成功：`.artifacts/exa-firecrawl-native-20261124/repair-final-build.log`，退出0见本次工具执行记录。
- 11文件89项针对性回归通过，fail/cancel/skip均0：`repair-final-regression.log`。包括执行前拒绝、上游失败、成功重试、新轮空读取列表、held模型真实composer中断、旧队列、丢接收回执重试、过期目标、第二view Stop、5秒收敛超时、view关闭、HTTP/Server/来源提示/审批与公开查询截止。
- Native合同定向例另1/1：`repair-native-selection.log`。使用真实NativeClient与已有测试peer，在等待间切至同URL另一tab；旧轮确实取消、新文字在官方接收前被拒绝。**不是Chromium真实窗口验收**。
- 读取事实的修前回归确实失败：`repair-read-facts-red.log`；修后同入口通过。
- `repair-legacy-steer-control.log`为显式选择原steer路径的负对照：held请求未释放时10秒等不到纠正，预期exit1。它复现原语义限制，但不是修前产品源码红例。早期新增测试误等空输入框Send enabled、误用只在自然收尾触发的turn-stopping来阻塞取消，都已纠正，不计入产品失败/通过证据。
- 取消收敛超时/Stop/view关闭用例在测试Agent实例上故意扣留公开whenIdle回执；真实cancel、正式journal和HTTP仍运行。不将这个故障注入说成真实模型曾忽略取消。

89项已包含先前17项核心回归，不相加重复计数；原始目标3、目标4的52项也是各自历史范围。没有再次运行无关全量测试或原生编译。

## 真实模型复测

配置来自本项目原有26B公司服务与Firecrawl配置，原文件只读。真实官方Host/Client/HTTP、编译UI/JSDOM、隔离临时Profile；不是用户窗口。主批结果在`.artifacts/product-acceptance-20261125/run-1795570308139/`，日志`repair-real-retest.log`。模型请求元数据记录`publicReadFacts`，可与正式runtime-context对应，证明业务请求实际发送了新读取事实；辅助标题请求单独看待。

| 题目 | 本次结果 | 证据与边界 |
|---|---|---|
| T12 原始MDN/坏链接题 | **来源诚实降级达成**，33.5秒 | 两次真实抓取仍失败。新答案明确两URL都未读成功，把404解释标为一般知识；正式runtime-context有两个failed，没有再说通过MDN读取 |
| T15 原始至少2000字长答题，中途改为只答STEER-OK | **及时中断后纠正达成**，整题7.7秒 | 旧turn1 seq16 aborted/hook/aegis-user-interjection；新turn2从seq18开始，纠正seq21进入官方消息、seq25 completed/STEER-OK。保留旧部分文本，不再等原长答完整输出 |
| T14 主动Stop后继续问 | 达成，7.0秒 | turn1正式user-abort；turn2正式completed/RECOVERY-OK |
| T11 原联网职责比较 | **本次失败保留**，76.9秒 | 零工具/空答；首个模型流idle timeout60000ms，官方重试1/1开始后被75秒测试安全停止。不是Exa或Firecrawl超时，尚不能归因网络或本次改动 |
| D02 显式保留“下一步补充”的短答对照 | 本次未生效，76.3秒 | 原step继续输出，未见补充消费后的最终STEER-OK便被安全停止。旧steer语义未被偷偷改为cancel；不能把它算作立即中断新路径通过 |
| R01 科普NASA来源，无题号/站点特例 | **未进入读取链路**，76.4秒 | 模型idle timeout60000ms后官方重试，最终被测试安全停止；空答/零工具，不能计来源诚实性跨领域验收 |
| R02 同一W3C域名两个不同路径 | **未进入读取链路**，76.4秒 | 同样为模型流空闲超时、重试后测试安全停止，空答/零工具；没有依据把两个路径说成已读或判断其版本 |

首次T11失败后，对同一服务做一次只答OK、12-token上限的健康调用，2.37秒成功；只证明服务当时可以响应，不解释前一次空闲超时。完整记录`repair-service-health.json`，不会用后面成功覆盖首个失败。

## 留下的边界

Firecrawl无Key云模式仍拒绝当前出口，**正文成功抓取未验收**；这里验证失败能否诚实处理，不虚构服务修复。CSV毛利错误、写作约束与精确tag等模型质量问题继续保留，未用题目补丁改分数。原生窗口、菜单/设置入口部署仍未验收；既有TLA+有限范围不被扩张成对新增中断实现的证明，本次依靠针对性Host/Client/Native合同及真实模型测试。

主批7个case均正常落盘清理，summary count=7/pageErrors=[]；这不等于7题全通过。部分清理仍有既有SDK AbortError警告，未改写为业务成功或零错误。选定关键构建文件的收尾SHA-256见`.artifacts/exa-firecrawl-native-20261124/repair-build-identity.json`；只约束本轮选定产物，不回填此前批次。

独立记录：`.artifacts/exa-firecrawl-native-20261124/read-failure-root-cause-independent.zh-CN.md`及`repair-independent-review.zh-CN.md`。根代理已另核对实际源码、失败回归与真实答案，不以审查报告代替事实。两项优先修复在本次有限证据下收尾，保留三条模型流超时、旧steer对照未消费，以及跨领域抓取/真实窗口验收缺口，不宣布全面稳定。
