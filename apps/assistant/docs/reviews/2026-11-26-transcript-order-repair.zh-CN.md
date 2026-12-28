# 同轮插话的显示、重答目标与撤回边界

2026-11-26；延续 11-25 稳定性批次。此记录只对下面的修复与证据负责，不宣布全产品验收。

## 结论与职责

确认并窄修四处问题：同轮插话的答案显示在新问题之前；重答运行中发送被错误挡住；重答中插话后再次重答选回旧问题；未入档插话返队列并撤回后仍污染重答目标。

官方 Host/Agent 继续接收输入、领取 Inbox、执行步骤、停止并记录真实终态；官方 Client 继续接收回执和事件。产品只从这些事实推导展示段和当前重答目标。没有增加第二套执行轮次、队列、重试器或取消机制。

## 修改前的证据和审查

| 缺陷 | 复现与症结 | 修复边界 |
|---|---|---|
| 同轮旧答、新问题、新答次序错位 | fast-check seed `20261126` 缩为 `steer("简短内容",0)`、`draft("简短内容",0)`。正式 events-12 为旧答 seq12→新用户 seq16→新答 seq18；旧 projector 把同 turn 的所有答案排在新用户前 | 保留真实 turn，以已领取/正式入档消息 ID、step 和 attempt 定位展示段；文件跟随其正式 step |
| 重答运行中插话发不出 | 编译 UI 显示 Send 可用，但 submit 的 `retryPlaceholder` 无条件拦截；实际 Host 回归先停在此处 | 与控件同样仅在重答尚未 running 时保留准备门控；仍保留提交中、连接、文档身份等门控 |
| 再次重答选错原问题 | 修复发送门控后，真实 Host 回归红灯：生成的 regeneration originalMessageId 仍指向此前原问题 | 新增当前有效 `questionRoots` 推导；历史 `regenerations` 仍承担命令回执/版本档案，不把后来插话当旧重答的另一版 |
| 撤回未入档插话仍成为重答目标 | Q1有答→claim Q2→准备失败返 Inbox→撤回 Q2→轮次错误；UI仅Q1，questions却Q2。独立审查与定向红灯均确认 | 过滤 claim 后按事件顺序重建 questions/questionRoots；正式 user/message 仍权威，撤回尚未入档的输入不复活 |

新增回归同时保留反例：正式入档 Q2 不能被误删；重答期间撤销未入档 Q2 后，当前 root 应恢复此前重答目标；档案 actionId 不能消失。分页/旧窗口缺 claim 时，admission 仅回填尚未出现模型/工具材料的 step，已显示的旧材料不改归属。

独立审查者逐阶段读取实际源码和红/绿证据；最新复核未发现这两处边界修复新增的确定缺陷。这不等于覆盖全部并发情况。

## 设计取舍与成熟做法

- 已锁定 DSH `0.2.2-rc.1` 的 Agent README 明确区分 claim 和 admission：claim 删除 offered 消息；异步准备被取消可不提交 user batch；普通 Inbox.remove 则是持久取消。因此 claim 档案不能无条件等同当前待重答问题。
- [AI SDK UIMessage](https://ai-sdk.dev/docs/reference/ai-sdk-core/ui-message) 明确使用独立消息 ID、parts 表示完整 UI 消息。借鉴其稳定身份与消息内容结构；不引入 SDK，也不把 Aegis 的执行 turn 伪造成新轮次。
- [AI SDK 持久化](https://ai-sdk.dev/docs/ai-sdk-ui/chatbot-message-persistence) 区分 UI 消息历史与传给模型的输入。这里只借鉴职责划分，不把示例的文件存储当本产品实现或完整安全方案。
- 停止历史策略另外依据官方 surface/pre-step 合同，以及 [Pydantic AI cancellation](https://pydantic.dev/docs/ai/examples/streaming/cancellation/) 和 [LangGraph 副作用幂等约束](https://docs.langchain.com/oss/javascript/langgraph/interrupts#side-effects-called-before-interrupt-must-be-idempotent) 分别检查；详见前一份[停止历史记录](2026-11-25-stopped-history-repair.zh-CN.md)。

`src/client/transcript-order.ts` 只做一次可重建的显示投影。原始日志、真实结束原因、工具权限及执行时机不改。当前 turn 的聚合资料只在末段出现一次，并标“本轮过程资料”，不冒称新答案的独立引用。重答版本不吞掉同轮前半段答案，复制/导出亦保留相同顺序。

## 实际验证

分支 `codex/assistant-foundation`，HEAD `032a05dd223c74200e94becb8a696bd17ab67436`，保留原工作树修改。标准助手构建通过；无本批 Native 源码变化，因此沿用 `assistant-dev-20261125T100412405Z/receipt.json`，未重编 Chromium。

源码/产物身份：仓库 `.artifacts/recovery-design-20261125/order-product-source-identity.json`。最终汇总 `order-real-summary.json` 重验17项产品源码/产物及相关测试哈希均未变化，六次运行的UI bundle均为 `c3af45baff19dbee1ed06916a691ae9891a5e86408b322e90c82bdaed1d446f4`；controller 的测试校准另由各样本源码哈希区分。各次真实 Native 另存 controller/helper 源文、运行配置哈希、完整运行时与二进制哈希；期间没有重建 dist。

| 层次 | 结果 | 原始证据 |
|---|---|---|
| 撤回边界红灯 | q2 != q1，准确命中 | `order-canceled-red-test.log` |
| 8项投影+实际重答 Host/UI 回归 | 15/15通过 | `order-canceled-green-test.log` |
| 受影响跨模块回归 | 148/148通过；0失败/取消/跳过 | `order-boundary-green.log` |
| 原随机最小 replay | 确为两操作 steer+draft，通过 | `order-original-replay-corrected.log`、`run-KuRh4e` |
| 固定种子 order探索 | 8轮，实际21操作、11个答案顺序检查，无失败 | `order-random-green.log`、`run-Ljvtgt` |
| 固定种子 safety探索 | 20轮，实际56操作、2个零操作样本，无失败 | `order-safety-green.log`、`run-dIIVEa` |
| 搜索服务3×3×3组合 | 成功/空/错误×queue/steer/stop-resume×共享保持/撤销/导航，共27例通过，包含在148项中 | `order-boundary-green.log` |

日志位于 `.artifacts/recovery-design-20261125/`，随机原始轨迹位于 `.artifacts/interaction-exploration/`。trace 为每操作 begin/end 两条，不能把42/112条记录算作42/112次操作；更不能把18条生成上限乘轮数当覆盖数。上述测试有重叠，不相加成唯一测试总量。

受控集成包含真实编译 UI、HTTP、官方 Host/Client；测试模型、搜索上游和 Native 事实可控，不能冒充真实 LLM 或真实网页操作。

### 真实 LLM 与 Native 侧栏

使用实际 `AssistantScenarioBrowserTest.MANUAL_ScenarioDriver`、侧栏 WebContents、官方服务和隔离 Profile。属于 headless Native 集成，非用户桌面窗口验收。

统一场景：先创建缓存 Markdown 文件，再展开清缓存影响；文件卡出现且仍运行时 Ctrl+Enter 询问一句话 Cookie，不再创建文件；核对正式同 turn、旧答→新问题→新答、文件卡归属、实际文件字节/哈希、后续无 create_file，最后另问书签。明确要求同轮：若已自然完成后才送到，记录“未命中同轮”，不能算顺序失败或通过。

| 样本 | 实际结果与范围 |
|---|---|
| DeepSeek `dsorder2` | 完整通过。真实 Cookie 定义及下一轮书签回答已读；两个显示段均为真实 turn1，文件卡属于原问题。文件 `steer-original.md` 实物4085B、SHA `c32dc68e0d7ad3b1297e008153a4b65072bf349cbe32e5d4245d74c7f78a8748`；不据此宣称严格1500字或文章所有知识点准确 |
| Gemma `gmorder2` | 完整通过。同轮旧答/新问/Cookie答、文件归属与下一轮书签已核对；文件5605B、SHA `6ad6ae4cb594c3c42094db7ff4143f73ddc7ee961aa34387cfa62d4cf7f40ac1`。长文件加长答场景199.467s，不记作性能达标 |
| 最终界面停止恢复 `gmorderstop1` / `dsorderstop1` | 两模型各一次：turn1 seq17正式user-aborted，明确待发问题seq25只入档一次，turn2 seq29真实解释缓存、seq31 completed，再问书签正常；全程零tool/call，无旧create_file |
| Gemma `gmorder1` | 未覆盖顺序场景。首 attempt 无模型块，60s TIMEOUT后正式重试；重试后已有create_file参数832片段/1623字符，120s测试门先到，尚未派发工具或发送插话；清理取消。不是全程无输出，也不是已证顺序缺陷 |
| DeepSeek `dsorder1` | 文件、原回答和Cookie答均已出现；测试把气泡子节点当带ID的包装层，选择器错误。修正测试后重跑dsorder2，不修改产品迎合错误选择器；原失败保留 |

真实证据位于 `.artifacts/composer-feedback-20261125/real-<样本>/`，截图及完整运行时身份位于 `.artifacts/cu-browser-expansion-20261117/feedback16-ordinary-gemma-20261118/runs/<样本>/`。`gmorder1/journals.json` 保存于清理前，当前 attempt 直到清理才落盘；后续正式 chunk 应以其隔离 Profile 的 session.v4.jsonl 为准，不能把快照中缺失当作从未输出。

两模型名称为本地 `gemma-4-26B-A4B-it-uncensored-FP8-W8A16` 与 Ollama `deepseek-v4.1-flash:1017`。最后的Stop复测仍按既有捕获条件：Gemma在文件参数准备中，DeepSeek在请求运行且尚未派发文件时停止，不当作相同停止时点的性能对比。所有六次Native均正常结束、运行时哈希不变；其中两次校准样本仍未记业务通过。

本地 Gemma 极短独立探测：health HTTP200约60ms，16-token上限的“只回复OK”HTTP200约262ms。只说明该时刻服务可用，不证明全工具上下文或长任务延迟达标；完整场景首段静默原因仍需另证，不擅自改超时或重试策略。

## 测试本身的校准与剩余边界

- 原随机重放第一次误把原8轮改成1轮，fast-check报告 wrong path；恢复原轮数与保存的 replayPath 后准确命中两操作。此参数错误未记作产品失败。
- Host end、status idle及答文字可先于UI正式终态；搜索矩阵现在等待当前问题气泡自己的复制控件终态，再验来源提示。原竞态失败记录保留，无产品延时补丁。
- Gemma文件等待门由测试120s改为240s，并区分正式提前结束。产品60s stream idle watchdog和一次正式重试均未改变，测试总耗时不是新的产品截止。
- 本批没有扩大为供应商切换、通用恢复协议、权限重写或SDK升级；没有添加题目、网站、模型特判。
- 停止后明确新问题、明确新文件和明确继续旧任务已有前一批双模型证据；歧义句“之后只用一句话总结”仍可能只得到偏好/状态说明，不能宣布模型语义完全解决。
- 原生物理窗口手感、所有功能组合、任意模型回答准确性仍未全面验收。正式同轮插话只在官方下一步边界消费，不宣称能在模型一次stream内部注入新消息。

## 最终审查结论

独立复查已读取 gmorder2/dsorder2 的正式旧答seq22→新问seq26→新答seq28、DOM位置与owner、真实文件字节/SHA和截图，并核对两个Stop复测各自的完整持久记录。支持本记录所列有限场景修复；不支持整体产品、任意歧义消息或性能已经验收的扩大结论。
