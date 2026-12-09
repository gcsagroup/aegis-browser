# 工具阶段显示与原文件交付等待

2026-11-26。产品分支 codex/assistant-foundation，HEAD 032a05dd223c74200e94becb8a696bd17ab67436，包含已有和本轮未提交修改。**只关闭进度误标这一展示缺陷；下载交付尚未关闭，整体不能验收。**

## 两类等待，不能混算

1. 普通问答：cucat-g41n1 的正式 step 到首模型事件 983ms；cucat-g41n2 为 11439ms，之后分别约199/300ms生成完毕。输入分别5639/5643 tokens，配置窗口32768。该慢样本没有 HTTP 事实文件，只能定位到首模型事件前，不能判定网关排队、推理或具体网络阶段；更不是由这个样本证明“每字三秒”。
2. 工具等待：原 paper-g41m1 真实 arXiv 请求已在浏览器下载完成，save_link 却没有结果。Client 对未映射的 Playwright 工具回退到“正在等待模型回复”，造成误导。新 paper-g41md2 已定位到 Download 完成信息的收集阶段，点击和 CAS 不在这段等待内。

另有 Ollama HTTP 阶段的[只读审计](2026-11-26-ollama-wait-timing.zh-CN.md)：21条业务流首事件0.728–1.691秒；不能将辅助标题或 SDK 完成后主动关闭流的 ABORT_ERR 当业务失败。

## 展示修改的职责

官方 Host/Client 仍负责正式 tool/call、审批、tool/result、turn/end。产品 Client 只投影这些已有事实：待批准显示等待确认；已批准的 Playwright 读取、导航和原文件保存显示相应阶段；未知 pending 工具显示通用执行状态，不落回模型等待。非 allowed-once 的审批只标记匹配的现存工具正在结束，直到其正式结果。

匹配当前 turn 的 end/start 清理现存工具和审批；旧 turn 的迟到结果或审批不能影响新 turn。原 Native 跨 step browserTask 策略保持。计时继续使用 turn/start 与真实 UI 时钟，仅将“已用”明确为“总用时”，没有新增阶段计时器、执行状态机或虚构百分比。

## 实际验证

以下路径均相对仓库 .artifacts/settings-repair-20261126/：

| 证据 | 结果与限制 |
|---|---|
| tool-progress-red-tests.log | 48项43通过、5失败；新增MCP读/写/下载、审批交接与未知工具均复现旧误标。 |
| tool-progress-green-tests.log | 48/48通过；没有删除原断言。 |
| tool-progress-related-tests-02.log | 实际同次65/65，零失败/取消/跳过；包括 transcript、client-ui-feedback、session-statistics、task-continuation-app。 |
| tool-progress-probe-build-03.log | 官方入口JS构建 exit0；不涉及本轮C++变化。 |
| paper-g41md1/cases.json | 真实Ollama gemma4:31b、真实Aegis，看到查看/管理标签/审批/保存阶段；20秒为本次驱动安全上限，点击停止后683ms取得正式user aborted。下载此时未确认完成，不作交付成功证据。 |
| paper-g41md2/cases.json | 同模型同真实网站；45秒驱动安全上限后685ms取得正式user aborted；不是新增产品45秒截止。 |
| 独立源码/红绿审查 | [无新增阻断](2026-11-26-tool-progress-independent-review.zh-CN.md)，仅证明展示职责与边界。 |

本轮 Native 身份以 .artifacts/build/assistant-dev-20261126T134955084Z/receipt.json 为准。每个真实样本的 Native进程退出/运行时身份另存该样本 manifest/exit；驱动业务失败不能因 Native GTest 正常退出记为通过。

## 下载边界探针：已证实与仍未知

临时探针只有显式绝对 Profile 根相等时启用，只记 callId、SID、阶段、时间、计数及取消布尔值；没有正文、URL、路径、密钥或原始错误。它不改变MCP点击/Download Future、重试或保存行为，本轮诊断完成后已从产品源码移除，探针源码快照留在非产品.artifacts内。

paper-g41md2，call_pox34sn6：

| 相对 save_link 开始 | 正式/观察事实 |
|---|---|
| 0–527ms | 建立被动下载监听；准备返回。 |
| 527–1177ms | 官方 click.execute 执行并正常返回。 |
| 1177ms起 | 每次短RPC读取 Download Future 的已结清结果；首个pending在1690ms。 |
| 12142ms | 被动 Page.downloadProgress 为 completed；磁盘PDF为2215244字节、%PDF-头，SHA256=bdfaa68d8984f0dc02beaca527b76f207d99b666d31d1da728ee0728182df697。 |
| 21217ms | 第20次collect仍pending，尚无file-identified或cas-start。 |
| 23260ms | 用户测试驱动请求停止后组合signal中止。 |
| 23261–23774ms | 仅释放该nonce的被动下载状态；随后正式user aborted。 |

根任务已独立读取阶段JSONL、Page事件和实际PDF，核算见 paper-g41md2/root-download-audit.json。此证据排除点击本身、模型继续生成或CAS存储解释这段等待；但不能单靠它区分未收到Playwright Download事件与Download.path没有结清。

已核固定包的 attach noDefaults 路径会保留用户浏览器原下载配置；Playwright依赖Browser下载事件，而被动Page事件完成并不等于Playwright收到Browser事件。官方文档也明确 [CDP连接的保真度与noDefaults边界](https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp)，以及 [Download对象和保存流程](https://playwright.dev/docs/downloads)。须以同版官方组件的launch/attach对照验证，不能直接全局接管用户Downloads、解析Markdown路径或修改安装的SDK。

## 剩余

原文件交付、后台新页授权、PDF显示/返回仍须分项验证。短自然问法的真实网站测试按独立资料台账记录；答对、页面已跳转、文件已落盘、正式工具结果和会话可下载文件是不同验收事实。公司Gemma附属服务仍未收到恢复确认，本阶段只用Ollama，不探测公司网关。


## 官方组件下载对照补记

根任务实际执行 download-attach-control.mjs 三模式，报告 download-attach-control-nz0D4L/report.json；不是LLM或整产品验收。三组同一个611字节PDF，各仅一次HTTP下载且SHA一致，所有资源收尾成功。launch能取得真实PW临时文件；attach noDefaults原样保留用户配置时，Page完成且原文件存在，PW Download事件完全没有到达；只为同一测试连接开启Browser事件后，PW Future结清，但返回的PW UUID路径不存在，真实文件仍在原生下载目录。故不能把修复简化成“打开事件”或增加重试。详细方案需复核既有Native DownloadManager合同，避免接管真实用户下载目录。


## 已知空等入口的止损（不是原文件交付修复）

方案经独立源码审查后，在由Host endpoint事实决定的attached模式下不注册产品save_link，并以现有available同时限制schema与pre-execute；强制旧调用在文档探测/审批/点击/CAS前得到稳定策略拒绝。普通click/readPDF以及launch原文件能力保留。第一次red只有模型断言间接失败，记录保留；改为test主体直接核schema和官方backend spy后第二版red明确2失败/1通过。实现后同次9/9（含六项launch真实浏览器文件回归），补强callId/稳定deny/排除UNKNOWN_TOOL后最终3/3。见[独立实际审查](2026-11-26-attached-file-guard-review.zh-CN.md)。

这只避免将已知不成立的会话文件能力继续交给模型，不能关闭原文件交付需求。临时阶段探针已移除，清理后构建通过，进度与诊断测试同次58/58（tool-progress-clean-final-tests.log）；后续两行能力止损另有官方入口final构建与三项日志。没有修改安装包，也没有全局修改下载行为。
