# ADR-018：按完整 agent 链路补充组合验证

状态：本轮验证已执行，缺陷未修，生产架构不变。基线 2272e865，2026-11-27。
用户要求尽量覆盖整个 agent。本文件保留设计与覆盖清单；实际结果、已确认问题与未验边界见[完整复核](reviews/2026-11-27-agent-wide-verification.zh-CN.md)，不能视为整体验收通过。

## 决策

复用七个现行模型与刚完成的44配置结果，补七个有源码映射的小规格：AgentInbox、CompactionTransaction、NativeActionHandshake、SettingsEditor、EvidenceProjection、AgentExecution、EditResendWorkflow。分别覆盖消息、压缩、Native 握手、设置草稿、执行事实、联合流程与重新编辑发送。不为凑全绿添加实现不存在的守卫。

TLA+是代码以上的设计抽象，不能代替实现或真实环境验证。依据[Lamport说明](https://lamport.azurewebsites.net/tla/high-level-view.html)与[TLC配置文档](https://docs.tlapl.us/using:tlc:config_file)。官方DSH合同以当前安装rc.1代码为准；不升级SDK，不增加第二套产品队列。

~~~mermaid
flowchart LR
  U[发送/附件/引用] --> I[官方Inbox与claim]
  I --> M[路由固定/模型请求/重试]
  M --> C[压缩事务]
  C --> M
  M --> T[搜索/读取/工具]
  T --> N[授权/文档/ref/Native执行]
  N --> T
  T --> M
  M --> E[正式结果/终态]
  E --> P[流交付/资料事实/执行记录/历史]
  S[停止/撤权/换页/断线/重开] --> I
  S --> M
  S --> N
  S --> P
  G[设置/CAS/凭据/选模] --> M
~~~

箭头是受检接口，不表示系统内部被合并成原子动作。综合模型与各局部规格仍需人工映射，不声称已经机械证明所有模块组合实现正确，也不把状态数相加当覆盖率。

## 覆盖清单

| 业务链 | 既有依据 | 本轮计划检查 | 仍需实际验证 |
| --- | --- | --- | --- |
| 启动、挂载、绑定、重开 | WebUiLifecycle、ViewRequests | AgentExecution代次与旧回执隔离 | 系统权限、普通窗口、跨机 |
| 发送、排队、插话 | 官方Inbox与输入测试 | AgentInbox消息ID、claim、两种队列、回执丢失 | 裸SDK并发不冒称产品入口保证 |
| 停止与仅继续待发 | continuation、stopped-history、真实模型 | AgentInbox/AgentExecution正式end与新消息交接 | 已发生的副作用不回滚 |
| 路由、Key、选模 | ModelSettings、ModelPickerLifecycle | SettingsEditor草稿/CAS、请求固定路由 | 真实凭据存储与权限 |
| 模型等待、异常、重试 | 官方retry与流恢复 | AgentExecution固定请求、错误分类、不重放工具、阶段反馈 | 不假设服务必返回，不恢复整轮60秒截止 |
| token与压缩 | 预检及真实压缩 | CompactionTransaction选区、当前输入与事务失败 | 摘要语义、真实token计算 |
| 搜索、抓取 | provider及public-read回执 | EvidenceProjection摘要/正文、失败/空/未知、部分结果 | 当前网络公开正文失败仍开放 |
| 共享与正文引用 | Native精确文档与只读测试 | NativeActionHandshake与source变动/撤权 | 不把URL当身份、不扩跨站 |
| CU审批与输入 | ActionCatalog与Native守卫 | 审批到派发、一次性challenge、unknown/stopACK | 停机不撤销已发网页请求的后效 |
| 持续工具失败与收尾 | ToolTurnBudget | AgentExecution错误、预算及终态接口 | 工具内部永久等待仍需实现兜底 |
| 流式、断连、取消 | HttpStreamCarrier | AgentExecution日志/control/视图乱序重连 | 小数值不是4MiB/4ms或首字SLA |
| 过程、资料、版本、导出 | 投影与恢复回归 | EvidenceProjection按turn/step/call归属、领域结果、终态迟回 | DOM动效、焦点与视觉 |
| 历史、编辑、重答、标题 | 官方surface与regeneration | Inbox冷开不wake、流程代次/版本不串 | 语言质量与任意历史规模 |
| 重新编辑并发送的前后组合 | 真实编辑 UI、官方 fork/维护/来源与现有测试 | EditResendWorkflow；Stop、待发、重复确认、附件、改模型、共享变化、切会话、压缩、重开和迟回分别列证据 | 非 Native A→B→A 迟回抢会话已复现，不能以基础分支通过关闭 |
| 图片、截图、引用、技能 | 附件限制与scope测试 | AgentExecution已授权会话资料/能力状态 | 图像识别、解码与字节限制 |
| 文档生成、下载、文件导出 | file工具、Blob scope、停止guard | 有真实文件回执才报告生成成功 | attached原文件交付仍未修 |
| 设置刷新、删除、并发 | 实际表单与Host九项边界 | 两编辑器、确认、旧读、CAS、丢回执 | 不混用registry与settings revision |
| 隐私、错误、诊断 | 白名单、scope、Key扫描 | owner绑定、网页资料不授权限 | 实际秘密、DNS、磁盘、系统ACL |

## 有限边界与进展

优先使用一会话两消息/两轮、两文档/两代次、两编辑器一次外部写等有限值，分scenario检查身份隔离与关键交错。不得用额外状态CONSTRAINT排掉风险。安全配置不依赖网络公平；稳定progress只给明确本地调度/受控响应公平性，不证明模型、用户审批、磁盘或网站最终回应。

沿用Java17/TLC2.19，最多两个TLC进程，各单worker/512MiB；每配置独立快照、tmp/meta、原日志与exit。状态过大时收窄不相关维度并保留反例路径，不按跑后结果改预期。

## 验收与维护

1. 规格先对照源码写状态、守卫、输出与边界，经独立方案审查后实现。
2. 正向必须有可走通见证；单门故障负例先点名性质，语法失败、无初态、超时不算命中。
3. 正向反例先区分抽象错误、缺前提和真实实现问题。真实问题须落回最小实现复现，不凭模型直接打补丁。
4. 冻结后统一运行并独立核原日志；旧44配置源码未变则引用刚完成的有效结果，不机械重复。
5. 按映射补必要实现回归，真实模型/浏览器/故障实测分开标注；未做的继续保留。
6. 新增仅formal、验证文档与辅助产物，不改产品权限、SDK、队列或模型服务，不自动发布/推送。

权衡：分层规格便于把反例落到事实所有者，综合流程检查接口交错；不能用一个超大抽象宣称证明整个软件。实现合同变动必须重新核对对应规格。
