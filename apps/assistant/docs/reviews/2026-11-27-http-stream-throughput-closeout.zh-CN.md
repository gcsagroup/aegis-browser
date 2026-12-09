# HTTP 流交付与最终候选 b 收口（2026-11-27）

结论：本次只修已复现的本机 Host→Client 小包交付积压。标准构建和相关43项回归通过；同一解压候选 Gemma / DeepSeek 各10步连续原生流程、完整真实模型配置流程均通过。独立日志复核另附；不是普通人工窗口、任意网站或零故障保证。旧候选A的DS失败及未运行后两步原样保留。

## 原因、依据与职责

旧载体每个逻辑流一次HTTP read只取一个官方值。小delta多时，每个值又经过一次本机HTTP往返，足以积压。官方control与journal是独立流，idle先到不意味着正文已交付。候选A实际DS正式完成约5.3秒后仍未显示全文；停止后的pending未丢，735ms单次guard不足以认定队列永久故障。

受控512小delta实验只增加每fetch名义响应等待，尾延迟由约6ms升至3.82/6.30秒；另一快速burst正式红例在名义8ms等待下为8.295秒。证明该机制可产生积压，不证明历史所有长等待均由它造成。

| 负责方 | 接收、处理与输出 | 边界 |
| --- | --- | --- |
| server/transport.ts | 接收逻辑流ID，复用唯一pending，有限收集官方原值，返回value/values | 每流每响应最多64值，首包ready后整read共享4ms机会等待；原12流、4MiB不提高 |
| client/http-transport.ts | 校验旧/新格式，按原序逐值交给官方Client | 回帧接纳时核原slot身份，逐值检查取消；不新增执行、停止、Inbox或重放队列 |
| stream-carrier.ts | 双方共享预算 | 64/4ms是产品配置，不称行业标准或Windows硬实时保证 |

固定本地DSH rc.1完整源码的liveshare viewer-dispatch已有bounded drain、保留唯一pending和values载体，viewer-carrier逐值检查取消。本次只借鉴机制，未安装实验功能或升级SDK。[官方源码核读](../../../../.artifacts/execution-process-20261127/http-carrier-official-source-reference-v1.zh-CN.md)、[实施前方案](2026-11-27-http-stream-throughput-plan.zh-CN.md)。

## 审查与实现边界

生产仅3文件，Host/SDK/Native/模型设置/授权/业务状态未改。每流仍只保留一个packet、一个pending next；最终UTF-8 JSON精确计4MiB，旧合法最大单值容不下批包络时保留legacy格式。空间不足保留head，跨read轮转。

第一轮独立审查发现A帧收集后await B，期间A可能取消或同ID重开。两个真实交错红例均复现。最终给候选帧携带原owner，所有await结束后统一重核；同步构造Response后才关闭正常terminal。不以Client下游围栏代替本层正确性。最终[审查B](2026-11-27-http-stream-throughput-implementation-review-b.zh-CN.md)、[审查C](2026-11-27-http-stream-throughput-implementation-review-c.zh-CN.md)无新增实现阻断。

两端须同包交付；旧Client不能理解values。临时字符串开销仍存在，4MiB不是整个进程内存上限。

## 实际自动与形式验证

| 检查 | 结果与范围 |
| --- | --- |
| 标准构建 | exit0 |
| 首批红绿 | 旧实现7项3过/4败；首修7/7，全文/终态/序号、取消、下一问、格式 |
| owner交错 | 首修0/2，最终两例绿；取消、同ID替换、单next |
| 字节/公平 | 3/3：恰满4MiB旧帧、尾部大帧前进、超限合法error |
| 最终相关集合 | 7文件43/43，0fail/skip/cancel、exit0；含HTTP、原生提交、流恢复、模型流恢复 |
| 最终受控burst | 20次read，end尾延迟141.33ms/正文140.78ms；不是模型或网络SLA |
| SANY/TLC | 正向exit0、6,054,007不同状态；3负例命中预期不变量 |

中间36项34过/2败原件保留：旧测试硬编码scalar；新停止测试收到journal/end后立即断言独立control idle。按官方合同补载体顺序断言和有界同步屏障，原末尾断言保留。没有改产品伪造idle。最终43项不与早先运行相加。[TLA+映射和限制](../../formal/HttpStreamCarrier-review.zh-CN.md)：有限模型，不是源码全分支、真实网络或DOM五秒证明。

证据：.artifacts/http-stream-throughput-20261127/final-build、final-tests及exit；.artifacts/formal-20261127-http-carrier/run-01。

## 同一最终包的真实连续操作

实际新解压b Node/assistant/services-only配置，固定Native测试引擎及匹配产品制品，独立Profile，仅测试AX自动激活隔离。不是假模型或直接调用工具；也不是普通人工窗口验收。

| 场景 | Gemma4 31B / bp-g4f1 | DeepSeek v4.1 / bp-dsf1 |
| --- | --- | --- |
| 同SID连续10步 | 10/10 | 10/10 |
| 搜索、共享、批准填表 | 实际字段一致，零提交 | 实际字段一致，零提交 |
| 拒绝再聊天 | 原值未改、15正确 | 原值未改、15正确 |
| 长答中插话 | 同轮收到插话并答17 | 同轮收到插话并答17 |
| 有待发时停止 | user-aborted、idle，约285ms | user-aborted、idle，约288ms |
| 仅继续待发 | 原pending身份、答42，入口guard可用 | 原pending身份、答42，入口guard可用 |
| 取消共享再普通聊天 | 完成，后续receipt来源0 | 完成，后续receipt来源0 |
| 全文显示 | 9个正常完成轮首次完整性检查均已齐全 | 同左 |
| 收尾与身份 | controller/Native exit0，无强杀，hash不变 | 同左 |

renderProof的2–7ms只是开始校验后的采样开销，不是Host end→DOM绝对时延。插话按官方步骤边界消费，DS长答总用时25.36s，不宣称瞬间中断请求或上游等待根除。

独立离线重算：两组最终UI全部与正式消息按段聚合一致。最终完整快照在Host end后Gemma122–344ms、DS94–303ms取得；这是采样上界，不是首次显示的精确延迟。插话约37/44ms内记录官方Inbox next-step事实（含driver编辑提交开销，非HTTP回执RTT），在当前生成及压缩步骤之后正式消费；DS消费前仍等待约18.3s，随后约1s答17。不能把本次carrier修复写成上游推理/压缩等待已根除。

正式report/journals位于 .artifacts/execution-process-20261127/bp-g4f1、bp-dsf1；截图/Native身份位于 .artifacts/settings-repair-20261126/runs/同tag。正式事务实际发生Gemma两次、DS四次真实模型压缩；后续代号、当前问题和CU/聊天仍完成。原driver固定notCovered称未测压缩的文字不改，由独立审计明确纠正，不能据它说未命中。

## 同包模型配置

nb-model1：1/1，Native test12.292s/外层13.036s，exit0，0skip，无强杀/身份漂移/输出Key。实际链：侧栏可信设置→添加→无名称/无ID发现→真实短测试→保存→编辑再保存→重新读取→返回同SID保留草稿→选模型→真实回答正式completed→同Profile跨窗复用并保留未保存草稿。

固定短连接测试只证明连接，连续业务由上表验证。XML/截图/预审在本phase的nb-model1及native-b-settings-preflight报告。

## 冻结与候选

phase220路径，SHA256 881a16d72f560b0e99892a4e972514a9a85f85817b5a6d583837266af99bb570；较上一阶段13路径变化=3生产/4测试/6formal规格配置映射。HEAD 032a05dd223c74200e94becb8a696bd17ab67436，含继承dirty，不声称整个仓库全量重验。

ZIP：.artifacts/lan-pilot-20261127b/Aegis-Pilot-20261127b-candidate.zip，554,715,035字节，SHA256 e9ee508b09f129bf4c845d2d70e591a6e9e3f11c616f3517e4e07d0daffaf9f9。manifest b655e95a2fc5b973d700eb52361e82ebd2fc912fbeb587a66b0ef6a5bb67a64c；31,773载荷真实解压逐文件hash通过。[独立载体审查C](2026-11-27-deployment-pilot-b-carrier-review-c.zh-CN.md)另核关键运行时、Native白名单和无seed服务配置。未预置用户连接或凭据；已知授权Key全载荷扫描0命中，未发现常见权重文件。模型走用户DSH设置。

普通人工窗口、异机/并发未验收；当前网络Firecrawl公开地址策略拒绝部分正文；复杂跨站/后台页身份、attached原文件交付仍开放。旧COM收尾、长路径日志读、Playwright启动失败保留原件及未知原因。用户允许后置的复杂问题未标已修；本b是核心内网试用候选，未发给任何人，候选A保持失败基线。

## 最终身份与证据检查

最终重算220份源码/形式文件、11份运行时与冻结清单零漂移；另扫本phase与两Native公开证据根的83份文本/XML/log，授权Key精确匹配0命中。未扫描私有Profile，不据此保证未知秘密或图片绝对无敏感内容。配置链独立复核已追加 native-b-settings-preflight.zh-CN.md，26项实际文件hash吻合。

## 独立最终裁定

[双模型原始证据审计B](../../../../.artifacts/http-stream-throughput-20261127/b-native-results-audit-b.zh-CN.md)与[配置链独审](../../../../.artifacts/http-stream-throughput-20261127/native-b-settings-preflight.zh-CN.md)均完成，未发现新增核心源码阻断。两组各281条运行时记录起止一致；正式pending ID/RPC、user停止、消费42、旧turn无后续生成及取消共享均逐项核对。

内容限制没有抹掉：Gemma该新闻题只有搜索摘要且未主动限定摘要，个别释义与返回摘要不一致；DS三次Firecrawl正文失败，答案承认只取摘要。两组“今天”按UTC 11-26回答，而客户端上海时间已11-27。本组不封新闻事实正确率/本地日期解释，不将搜索调用成功冒充正文已读。DS插话待当前生成及压缩step的18.3秒仍保留，过程有正文/整理上下文状态，不叫静默丢消息。

包外最终门槛记录位于 .artifacts/lan-pilot-20261127b/candidate-gates.json，状态 CORE_INTERNAL_TRIAL_CANDIDATE_PREPARED：按用户允许后置复杂问题，完成本轮核心业务收口和候选准备；尚未外发或正式发布。源码审查、自动测试、有限形式验证、真实模型原生测试和普通人工窗口验收分别记录。