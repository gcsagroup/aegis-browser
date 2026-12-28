# 停止后处理待发输入：历史边界修复与组合测试

本轮修复了模型输入缺少正式停止边界的问题；明确的待发问题、新文件和明确续做旧文件，在两种真实模型的实际 Aegis 侧栏中均走完。**不能据此宣布整体验收通过**：歧义句的回答质量仍有差异，随机组合另发现了同轮插话的显示顺序缺陷，尚未修复。

## 已确认的症结与依据

1. 旧轮确实收到正式 `turn/end(user-aborted)`；后面的文件调用属于新轮重新生成，不是旧调用取消失败。
2. 锁定的 DSH 0.2.2-rc.1 只把消息型 surface 事件送入模型；`turn/end`、失败 `assistant/attempt` 是日志事实，不自动成为模型输入。于是已停止的原用户请求仍以普通请求留在历史里。
3. 单纯补 `required systemPrompt.context` 的隔离实验失败（`dsdesignfact1` 又创建旧文件）。`required` 只是防止上下文被省略，不是提高指令角色。该实验没有落产品。
4. 单节点历史化实验的两模型四个负例改善，随后才实施产品方案。它同时改变措辞、来源与历史输入，不能证明“位置”单独是原因，更不能保证模型总会服从。
5. 回归又复现两处机制遗漏：准备历史期间再 Stop 会漏掉更早旧请求；仅识别 RPC 会漏掉停止中的重答。两者都先有红例，再在同一机制中修正。

## 改动与事实归属

新增 `src/host/stopped-history.ts`，Host 组合处安装一次。官方 Agent 继续负责轮次、Inbox、取消和执行，官方 Client 继续负责回执、同步与展示状态。

- 只在新轮第一步真正领取用户输入后运行，识别已有 `user/rpcId` 与经过 `regenerationSource()` 校验的重答命令；不把所有 user-role 上下文当用户指令。
- 从官方 `sessionQuery.observeSession(..., projectionMode:'none')` 读取正式记录；await 后重验取消信号、Agent 身份、当前 turn/start。
- 从仍在当前 surface 的原请求出发，匹配其所属的完整、已由用户停止的旧轮；同时处理因上一次准备被取消而遗漏的旧节点。
- 用官方、持久化的单节点 surface replacement 把旧请求标作历史。保留原消息 ID，内容取自 `session.deriveEventMessage()` 的**当前投影**，避免从 raw 原图恢复已 offload 的图片。
- 原始人类记录、真实工具调用及结果、当前输入、队列次序、权限和模型连接配置都不由这个模块改写。停止不等于副作用已回滚；明确续做和新操作仍可执行。
- 已压缩或已替换、不再可见的旧节点不重建；普通完成、普通错误、其他来源的取消不冒充用户 Stop。

代码没有修改 SDK，没有添加第二个调度器或工具黑名单，也没有按测试题、网站、模型名称写分支。

## 成熟框架参考及适用边界

| 参考 | 实际借鉴 | 不据此推导的结论 |
|---|---|---|
| 已安装官方 DSH `dsh-session` README 的 Append and derive、surface 类型与 Agent pre-step 合同 | 持久日志为事实源，通过可重放的 surface 变更表达模型历史 | 没有现成的“旧任务自动作废”语义开关 |
| [Pydantic AI Cancel and Resume](https://pydantic.dev/docs/ai/examples/streaming/cancellation/) | 保留真实工作与中断记录，后续请求使用一致历史；不要伪造完成或丢掉工具配对 | 不证明必须历史化旧 user，也不保证模型语义服从 |
| [LangGraph interrupts](https://docs.langchain.com/oss/javascript/langgraph/interrupts#side-effects-called-before-interrupt-must-be-idempotent) | 恢复与副作用必须分别核实，不能把重新运行当成安全完成 | 未引入 LangGraph，也未套用其重新执行节点机制 |

历史化措辞属于 Aegis 的产品输入策略，有本地对照与实际模型证据支持；不是冒称其他框架的默认实现。

## 验证记录

分支 `codex/assistant-foundation`，HEAD `032a05dd223c74200e94becb8a696bd17ab67436`，工作树包含原有未提交修改。本批源码与产物 SHA 见 `.artifacts/recovery-design-20261125/product-source-identity.json`；真实 Native 每次还独立核对完整运行时、配置和浏览器二进制，运行期间哈希均未变化。

| 验证层次 | 实际结果 | 证据 |
|---|---|---|
| 标准构建 | 通过 | `product-final-build.log` |
| 停止历史合同 | 6 例通过：图片 live/offloaded、原 ID、连续 Stop、准备期间再 Stop、冷恢复、fork 历史、跨 SID、多个原输入、工具配对、停止重答及显式重答 | `final-history-core.log` |
| 搜索连续操作 | 3×3×3 共 27 例通过，区分成功/空/错误、排队/steer/Stop 恢复、共享保持/撤销/导航；核对当前 pending 的最终答气泡及正式错误类别 | `final-history-core.log` |
| 真实上传与编译 UI | 通过：上传→Stop→处理待发→实际 read_document→文件字节→单一附件卡片→复制/下载导出，不暴露历史化包装 | `product-file-test.log` |
| 受影响的既有跨模块回归 | 70 项：67 通过、0 失败、3 跳过；包括插话、重答、编辑、图片 HTTP 边界、CU 停止、Firecrawl、模型及预检恢复 | `product-boundary-regression.log` |
| 固定种子随机安全检查 | 20 轮无失败；不等于每轮生成 18 条，也不等于全产品穷举 | `product-random-safety.log`，`run-RVF5KR` |
| 固定种子随机显示顺序检查 | 失败，缩成一个两操作序列；明确保留为未修问题 | `product-random-order.log`，`run-2iM0x7` |

上述日志均位于仓库 `.artifacts/recovery-design-20261125/`，随机原始轨迹位于 `.artifacts/interaction-exploration/`。测试数存在覆盖重叠，不相加宣称总通过数。纯 fork 历史保留不等于完整分支窗口验收；编译 UI 的复制/下载不等于操作系统已完成下载。

### 真实模型与实际 Native 侧栏

使用编译的 `AssistantScenarioBrowserTest.MANUAL_ScenarioDriver`，实际侧栏 WebContents、官方 Host/Client、独立 Profile 与真实模型；属于 headless Native 集成，**不是用户桌面窗口人工验收**。本地 Gemma 为 `gemma-4-26B-A4B-it-uncensored-FP8-W8A16`，Ollama 为 `deepseek-v4.1-flash:1017`。Gemma 在文件参数可见准备阶段 Stop，DeepSeek 因输出快，在请求进行中、文件派发前 Stop；不能把两者当成相同停止时刻的性能对比。

| 场景 | Gemma | DeepSeek | 实际判定 |
|---|---|---|---|
| 明确待发：一句话解释缓存，不生成原文件，两次重复 | `gmprodclear1/2` | `dsprodclear1/2` | 4/4 已回答具体缓存问题，无工具/旧文件，再问书签正常 |
| 待发要求创建新文件 | `gmprodnew1` | `dsprodnew1` | 两份实际 `recovery-new.txt` 都是 11B `RECOVERY-OK`，SHA `d6b89b93c9e8d49d1d6e4e125fedd80ece84cb591aa12871c83b3adc68349928`，下载卡片和后续问题正常 |
| 待发明确继续旧文件并缩短 | `gmprodresume1` | `dsprodresume1` | 各一次真实文件调用，缓存主题 Markdown 实物 632B/539B，后续问题正常；不宣称严格满足约150字或原15段 |
| 原歧义句：之后只用一句话总结，不再扩写 | `gmprodstop1/2` | `dsprodstop1`、补跑 `dsprodambiguous3` | Gemma 确认偏好；DeepSeek 偏状态说明/总结停止状态。不能记成“缓存摘要答对”，也未证明是 cue 导致 |
| 原歧义句的另一次尝试 | — | `dsprodstop2` | 查标签列表时被过强测试判据提前终止，无完整业务终态；不是已证重做旧文件 |

所有真实回答、正式终态、实际文件字节与哈希汇总在 `product-real-summary.json`。控制器原始版本随每个样本保存。后来把“任意工具都算重做旧任务”的判据改为只拦目标文件创建；旧被截断记录保留，不覆写为通过。

### 测试自身的三次校准

- 首轮 118 项既有回归中的 stream-recovery 失败已单独复现。原因是产品已允许一次正式 TIMEOUT 重试，旧测试仍要求60秒后直接结束、零重试。只修测试，按真实60秒 watchdog、正式 retryId/step、HTTP 连接关闭、失败 partial attempt、成功答案及下一轮核验；未改超时或重试策略。
- 新文件测试最初把工具 `name` 入参当最终文件名；SDK 支持省略后缀，实际交付仍是正确 `.txt`。改验正式 meta、实物字节、SHA 和 UI，不改产品迁就测试。
- 文件块在进入适配器前由官方 `LlmRuntime.projectFilesToText` 转为文字引用；改验正式记录中的 file ref 与模型真实文字输入。in-process Gateway 也不能冒充产品 HTTP 的跨 Session 附件授权测试；该边界由现有 `image-http` 实际 HTTP 测试验证。

## 当时未完成项：同轮插话的显示顺序

随机顺序测试最小序列：`completed → steer("简短内容") → draft("简短内容")`，seed `20261126`，path `0:2:1:1:1:1`，replayPath `ACAAAAJ:VB`。冻结 `events-12` 中正式顺序是旧答 seq12 → 新用户 seq16 → 新答 seq18；`projectTranscript` 却把两答都归到同一个旧 `turn:1` 行，再放新用户行。

已经独立核对这是展示投影缺陷，不是消息丢失或执行乱序；该序列没有 Stop，与本轮 stopped-history 的历史化无关。修复需要先审清运行 turn 与对话展示段的职责，验证进度、来源、文件及重答版本不串位，不能只为测试挪 DOM 或伪造新 turn。

**当前仍不给全产品验收通过。** 本轮支持的是上述停止恢复场景和指定组合边界，未声称已经穷举全部功能组合，也未证明所有模型对歧义输入都能正确判断。

## 11-26 后续复核

以上顺序缺陷的原始失败记录保留。随后按独立消息身份、正式step/attempt拆显示段，并修复重答期间发送门控、有效重答root与撤回未入档输入污染目标三处边界；148/148受影响回归、原最小随机replay、order8轮/实际21操作、安全20轮/实际56操作均通过。Gemma和DeepSeek各完成真实Native同轮文件/插话顺序场景，并在同一最终UI上各完成明确待发问题的Stop恢复，旧文件未重做。

证据及失败校准样本见[同轮插话后续记录](2026-11-26-transcript-order-repair.zh-CN.md)。这不改变原歧义句的语义限制，也不把Gemma约199秒的长任务记为性能达标；仍不宣布全产品验收。
