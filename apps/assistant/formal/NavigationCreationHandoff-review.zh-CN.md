# NavigationCreationHandoff 有限检查结果

结论：本次新增独立单child模型，SANY通过，4个事前预登记配置均符合预期。两个正配置无安全反例；两个故意破坏门的配置分别给出指定反例。它们不是四个产品测试通过，也不是全源码或真实Native/网络/GUI证明。

| cfg | 预期/实际exit | 不同状态/生成状态 | 实际目标 |
|---|---:|---:|---|
| NavigationCreationHandoff.cfg | 0/0 | 3,408 / 9,480 | 全有限组合，7条安全断言 |
| NavigationCreationHandoff-lost.cfg | 0/0 | 35 / 63 | stable exact marker＋lost reply＋Caller Stop |
| NavigationCreationHandoff-ack-broken.cfg | 12/12 | 9 / 12 | AckAfterPublication |
| NavigationCreationHandoff-recovery-broken.cfg | 12/12 | 19 / 27 | NoEligibleCreationSkipped |

以本phase `raw-audit-a.json`、各原tlc.log实际数字为准。单worker，每个子进程60秒上限，实际各约1.1–1.6秒；无超时。未重跑其它规格；旧TaskTabAutoShareHandoff共13个tla/cfg输入hash逐项不变，当前映射的4个实现输入也无漂移。

丢回复＋Stop正例的原reachable-states.dump含35个状态，其中4个状态同时满足callerStopped=true、reply=lost、toolOutcome=unknown、registryShared=true/outcome=shared；已保存一个 `positive-witness-a.txt`，因此不是全拒绝的空洞正例。安全检查不依赖WF/SF或网络公平，不保证系统最终走到此状态。

提前ACK负例的原trace在发布完成前即endAck=true/ackStable=false，指定不变量立即失败；这是删除Native发布门的故意变异，不伪称为真实用户Stop路径。忘目录负例的末态为：marked实际发布、owner/manual/recovery皆true、catalogOK=true、reply lost/原tool unknown，却finish done/skipped、candidate=false、pinCalls=0，准确违反终态安全断言。owner/manual/revoke无效和catalog失败分支允许skipped，不强迫每次共享。原反例、exit、input副本、工具hash全部保留在run-01。

事实归属与实现映射见本phase `source-mapping-a.zh-CN.md`：Native负责实际创建/不可变来源发布/end屏障，官方DSH负责Caller Stop，NativeClient负责一次finish与owner/recovery信号，Service负责成功catalog观察后的精确候选与单pins/registry收敛。源码SHA与cfgSHA在TLC运行前写入expected-a.json，审计再次比较原文件、输入副本和preregistered原件。

范围严格为单Profile/window/SID/RID/parent与一个child；**不证明B的mixed confirmed-CU＋Nav pins后撤权组合**、多RID/10标签、真实RPC帧/严格JSON解析/RAII、磁盘/冷恢复、LLM遵从、真实网络/DOM5秒或用户窗口体验。NoFalseSuccess/UnknownNotUpgraded是对抽象动作的合同检查，不能代替产品结果分类代码回归。原Native真实红与当前实现测试是另一层证据，不能和故意变异混计。

模型SHA256：`8d26d96e8e0364940d13dc6a13f0745fbcf8f68eddcbaf60b6453ec00ff00868`。正式模型/4cfg仅新增在apps/assistant/formal；本审未改产品或既有形式输入。
