# 完整 agent 的组合复核

基线：2272e865。此轮按用户要求扩大验证范围，**没有修改产品执行代码或 SDK**；新增形式规格、映射、受控复现和回归用例。尚不能宣布整个 agent 验收通过。

事前方案见 [ADR-018](../ADR-018-agent-verification.zh-CN.md)，问题状态见 [反馈台账](../plans/2026-11-26-feedback-tracker.zh-CN.md)。以下严格区分设计检查、受控实现与实际产品验收。

## 本轮验证结果

| 新规格 | 配置数 | 正向 | 故意故障控制 | 当前实现风险 |
| --- | ---: | ---: | ---: | ---: |
| AgentInbox | 14 | 5 | 8 | 1 |
| CompactionTransaction | 19 | 8 | 11 | 0 |
| NativeActionHandshake | 12 | 4 | 8 | 0 |
| SettingsEditor | 13 | 4 | 9 | 0 |
| EvidenceProjection | 11 | 3 | 8 | 0 |
| AgentExecution | 14 | 5 | 9 | 0 |
| EditResendWorkflow | 26 | 17 | 8 | 1 |
| 合计 | **109** | **46** | **61** | **2** |

这109配置均运行 TLC，结果达到事前登记目标。46个正向完成有限图检查；61个故意负例命中指定性质；另2个 Fault=none 反例反映现有风险，**不能算安全通过**。之前刚重跑的44个现行配置继续保留，合计153个现行配置有结果；不把它称为软件所有状态或覆盖百分比。

独立审查读取了原日志、退出码、配置/源码快照、工具哈希及非空初态，未仅采信 runner 的 matched。Native v1 的类型错误、联合模型的语法/层级错误、旧 runner 对 action property 的误分类均完整保留；均未作为有效结果混入统计。编辑风险的 kind 为大写，旧摘要没有列出 riskCases，独立审查及本报告按实际 case 分类，未当成无风险。

实现验证按项目入口标准构建一次，**编译通过**。随后22文件核心回归先完成116项通过；搜索矩阵连续11项停在初始化，整批达到300秒验证上限而未完整结束。另行补跑被挡住的4文件，25项中24通过、1项标题 fallback 断言失败。因此当前已完成的核心结果是140通过、12失败，矩阵其余16项未完成，**实现回归没有整体通过**。编辑迟回的独立回归另跑1项，按原断言失败，进一步复现既知问题；不计入核心通过数。

本轮没有修改产品运行逻辑，因此这些红例不是“修复已通过”。搜索矩阵与标题红例的进一步诊断单独记录，不能据本轮启动失败推断搜索服务或真实 LLM 故障。

### 对意外红例的窄诊断

- **搜索矩阵初始化**：固定同一 Node24、同一构建的首场景独立重跑仍失败；searches=0、模型 calls=0、SID 原始 events=0。最后只加进程内 HTTP 阶段探针，仍是业务发送前失败，没有修改断言或产品。archive 与 browser/state 已 HTTP200 返回；一个 stream/open 曾403，但未采 payload，不能确定逻辑接口。Client retain 建立路径是源码候选，尚未捕获确证。当前只确定在会话就绪阶段，尚不能确定真实 Aegis 也会发生，亦不能先定成纯测试问题；其余16格保留未完成，不继续重复同一个初始化失败。见[窄诊断](../../../../.artifacts/formal-agent-coverage-20261127/implementation-checks/search-initialization-diagnosis-a.zh-CN.md)。
- **标题 fallback**：原断言失败保留。官方标题服务在调用生成器之前已经提交 fallback，但原测试只等 Host 的生成器进入与 stop.hidden，没有等 Client control/journal 同步。一次同条件首阶段被动观察中，Host fallback→Client control→DOM 标题变化顺序成立，原首阶段断言通过；这不是原整项测试重跑，也不是产品修复。当前分类为等待前提不足，未确认持续刷新缺陷。
- **编辑专用回归**：标准构建后的原强断言自然 exit1，精确重现 A→B→A 后被旧编辑回执带走；不是 setup timeout。测试正常失败路径已退出；异常 setup/清理链仍有待加强的测试资源管理细节，不视为产品问题。

最终逐项审计与来源：

- [109配置最终核对](../../../../.artifacts/formal-agent-coverage-20261127/final-receipt.json)：46正向、61控制、2现有风险，137份产品源码/包清单与基线 SHA 一致。
- [前六模型独立原日志审计](../../../../.artifacts/formal-agent-coverage-20261127/raw-log-audit-c.zh-CN.md)、[编辑模型独立审计](../../../../.artifacts/formal-agent-coverage-20261127/edit-resend-audit-c.zh-CN.md)。runner 运行后单行风险分类修正的中间字节已按登记 SHA 精确重构，明确是事后重构件，未冒称当时留存原件；TLC 原日志不变。
- [编辑前后操作矩阵](../../../../.artifacts/formal-agent-coverage-20261127/edit-resend-mapping.zh-CN.md)、[跨模块未验边界](../../../../.artifacts/formal-agent-coverage-20261127/cross-module-gaps-review-a.zh-CN.md)。
- [原核心回归与失败](../../../../.artifacts/formal-agent-coverage-20261127/implementation-checks/summary.json)、[补跑4文件](../../../../.artifacts/formal-agent-coverage-20261127/implementation-checks/remaining-core.json)、[标题被动观察](../../../../.artifacts/formal-agent-coverage-20261127/titles-pending-observation.report.json)。原批次被止后仅检查其指定 worker，观察到已自行退出，没有终止其他长期进程。

## 重新编辑并发送：重点检查

| 前后操作 | 当前证据 | 结论与边界 |
| --- | --- | --- |
| 修改中取消、Esc；保留底部草稿 | edit-question.test 的真实 UI/HTTP 用例 | 基础路径已有实现验证，不代表所有跨会话草稿情形 |
| 更新原问题、后续已有多轮 | cut 在原 admission 前；官方 fork、aegisEdit 持久来源 | 新分支替换原问题后的内容，原分支完整保留；不回滚已经发生的网页操作 |
| 更新已完成，但回执丢失；再次确认 | 同 action/text 复用正式子输入，冷重开不再次调用模型 | 仅对已持久化 aegisEdit 输入的幂等；fork 后、输入前失败允许留下空分支 |
| 原问题带图片和引用 | 现有图片/引用/冷恢复用例 | 有明确证据；文件附件另列，不能一概视为同一种材料 |
| 原首问带文件，再编辑 | 合法 CSV、真实附件服务、正式 FileBlock、真实 read_document 解析；检查 child 正式内容与目录 | **已确认缺陷**：编辑后 file 引用与合法读取入口丢失；原 CAS 字节未删除。非真实模型/窗口 |
| 等编辑回执时 A→B→A | 实际产品 UI、TCP HTTP、官方 Client，受控模型，hold 已完成的真实回复 | **已复现缺陷**：旧回执自动跳入新分支，覆盖用户最后选定 A；父记录未变，子输入只有一次。非 Native 路径；不外推 Native CAS |
| 等编辑回执时留在 B、新建对话、停止、重复确认 | 当前入口/选择状态与正式维护合同 | 分别列入组合矩阵；不能用 A→B→A 单例冒称全部交错已验证 |
| 已有 next-step/next-turn 消息再编辑 | Host 检查 pending；HTTP 同 SID admission；官方维护允许收消息 | 多个 await 期间 inbox 不保证不变，尚不能由入口检查推出整段事务静止 |
| 编辑前后改模型 | Host 捕获父 selection，child 独立选择 | 不证明任意慢模型配置、删除连接及 retry 的全部交错；固定的是 provider/model step 合同 |
| 共享/撤共享、审批、CU 与编辑 | 历史 browser snapshot 只作为材料，分支不继承 live grant | Native SID/document/ref/permission 身份另验；已发生 CU 不因编辑消失，尚无这些组合的真实窗口验收 |
| 压缩后编辑、压缩期间编辑 | 官方 surface/fork/maintenance 与独立压缩事务规格 | 更细的跨事务实现交错未全部跑过；不能拿普通压缩或编辑单测代替组合 |
| 断线、关页、服务重启 | 已持久子输入可查回；控制回执与正式事实分开 | 不保证掉电原子事务、任意不可恢复存储失败或所有孤儿分支自动清理 |

这里的受控模型用于确定状态与身份，是官方扩展点提供的测试模型。未把本轮受控测试记成真实 Ollama、Aegis 窗口或真实网站验收。此前候选包 b 的双模型连续 10 步与配置链路证据保持原边界，本轮没有重新跑这些真实模型用例。

## 已确认且未修的问题

1. **重新编辑的迟到回执抢会话**：见上表。独立失败用例 edit-resend-interleavings.test.ts 保留原断言；本轮不通过隐藏失败或修改预期来关闭。
2. **claim 空窗同 RPC 可再接收、再执行**：原输入已从 Inbox 取出但尚未写普通 user/message 时，当前 HTTP/官方 Client 的公开 pre-step 控门可让同 RID 再 accepted；实际出现两个 message.id、两次受控模型调用。普通 UI 是否会在这一窗口自然重传同 RID 仍未知。Stop 不等于把 claimed 输入恢复入队；当前投影可由正式 claim 事件保留问题行，不称 UI 丢消息。
3. **编辑后原文件丢失引用与读取能力**：原首问含 CSV，读取成功；editQuestion 建分支后正式新输入没有 file，sessionFiles 为零，read_document 不再注册。文件字节仍在，问题在 editedMaterial 只保留 text/image 的输入筛选。当前有图片/引用测试，不足以覆盖文件。

这三项是实现复现，和故意破坏守卫的 TLA+ 负例分别记录。处理前应核清身份、选择意图、附件的完整生命周期，避免加一个临时 Set 或只比较当前 SID 的局部补丁。

优先修复方向：先恢复编辑的原 FileBlock/合法附件准入，再复用现有选择意图代次约束自动开分支，随后审查同 RID 的持久幂等生命周期。每项先保留对应红例，再审方案、修机制、跑边界与真实侧栏；不因这轮形式结果符合预期就发布试用包。

## 形式检查的适用范围

旧七个现行模型的 44 配置刚完成重跑；旧 AssistantPipeline 的四配置含已退休的一分钟研究策略，单列历史，不计现行证明。新增七规格按消息、设置、压缩、Native、执行资料、联合流程、编辑分开；每组先登记预期、保存输入 SHA、独立 tmp/meta、原输出和退出码。

正向要求有初态且完整检查；故意负例要求命中指定性质；当前实现风险不伪装成故意负例。“预期全部匹配”并不等于生产全部安全。各规格没有做机械 refinement/组合证明，状态数不相加当覆盖率。

Safety 不假设网站/模型最终回应。有限 progress 只针对明确的受控响应、本地调度与工具 body/post 可收尾条件。CHECK_DEADLOCK FALSE 不证明永不卡死，取消回执也不证明工具已经静止。

详见 [执行事实映射](../../formal/EvidenceProjection-review.zh-CN.md) 和 [联合流程映射](../../formal/AgentExecution-review.zh-CN.md)。尤其：资料返回不等于全文或核实、Native 点击已执行不等于目标验证、历史事实可以迟到但不能改变新视图、Key 值不假设在 prepare 时已冻结。
