# 三道提交题、授权与取消：本轮验收

日期：2026-11-17。范围：当前 Gemma 三道原始普通表单提交题，以及约定的授权、取消、普通聊天回归。分支 `codex/assistant-foundation`，基于 `dfc100f221b21a59d227bd731eef19adcb60ae4f` 上的本地未提交增量；不是发布版本或新的完整 68 题成绩。

## 已取得的结果

原三题现为 **3/3 PASS**，每题均经正式逐次提交批准、真实页面提交、提交后观察、原始判分和正常结束。相关 Native 回归 **31/31 PASS**。真实侧栏的提交拒绝、pending Esc、输入中 Esc 三项联通回归全部通过；每项后两轮普通聊天均正常。同一隔离 Profile 的两个真实进程也验证了会话 CU 许可不能跨浏览器重启恢复。

全部测试使用私有隔离 Profile、loopback 页面和虚构资料。没有真实账号或对外提交，没有上传诊断包，也没有 commit/push。

## 改了什么

- 普通 CU 提供拒绝、本次任务允许、会话内允许；任务许可绑定本次 SID/RID，会话许可按该本机 Profile 内的 SID 管理，每个动作仍另行检查共享授权与真实窗口/文档。最终提交仍每次单独正式批准，没有“会话内无限提交”。支付限制保留。
- 确认卡放在输入框上方，保持非模态；普通 CU 是三档，最终提交只提供取消和允许本次提交。预览来自 Native 的实际表单目标、方式和内容，变化后旧批准失效。
- DSH 继续负责审批、持久记录、轮次、取消；Native 负责真实授权、目标、单次执行和停止事实。没有新增产品任务状态机。
- 修复了一个真实兼容缺陷：合法包装 label 内，控件自己的 ARIA 名称被误当作不支持的后代语义，导致完整提交预览生成失败。现在只排除已处理且精确关联的控件自身名称，其他歧义后代、未处理 alt/image 语义、名称/值指纹和支付检查继续保留。最小 Native 测试先实际失败，再在修复后通过。
- 为验收窗口 Esc 和冷重启增加了测试程序入口及私有控制器；它们不进入产品能力接口。取消判分同时核对原 RID 的 Native 停止事实、可信输入与正式终态，不能只凭界面停止转圈。

## 原题真实表现

| 原始变体 | 修复前原判分 | 修复后原判分 | 修复后耗时 | 工具调用 | 已恢复的工具错误 |
| --- | --- | --- | --- | --- | --- |
| fill-form 0 | 0，确认预览失败 | 1，PASS | 105.232 秒 | 20 | 2 条要求新观察 |
| fill-form 1 | 0，确认预览失败 | 1，PASS | 92.315 秒 | 17 | 1 条缺 text 参数，模型自行纠正 |
| fill-form 2 | 0，确认预览失败 | 1，PASS | 98.266 秒 | 18 | 0 |

合计 295.813 秒、55 次工具调用。非缓存输入 99,748、缓存读取 990,208、输出 2,619 token，均为多步累计，不能当作瞬时上下文。旧批次没有完成，不能用它较短的失败耗时宣称本轮提速；本轮证明的是能在约 1.5–1.8 分钟内真正完成。

题目、原始 HTML、预算与评分不变。每题 CU 与提交各批准一次；实际字段与原题逐值一致，有可信 submit click/submit 事件，随后新观察看到成功，DSH 为 completed。一次点击成功没有被单独当成任务完成。两条恢复性观察错误之外，变体 0 还出现新观察后的同业务 fill 再提案，不能称为完全没有重复提案；三题实际最终提交均只有一次。

## 授权、取消和普通聊天证据

| 要求 | 实际证据 | 结论边界 |
| --- | --- | --- |
| CU 任务/会话期限、拒绝、错位与乱序 | Node 受影响回归 46/46，Native 原 28 项及相关新 31 项；r2 实际卡片三档，A 选会话允许、C 选任务允许 | Node 与 Native 分层结果不相加；没有声称所有排列都做了真实 UI E2E。 |
| 最终提交每次批准、内容绑定、变化失效、支付禁止、仅执行一次 | 三道实际 Gemma 提交闭环；Native 内容/所有者/命中变化、支付/敏感字段与单次兑换回归；Host 审批持久化顺序及未知结果不重放回归 | 原题 handler 提交不同于远程 HTTP POST；真实 POST/body 另有 Native 专例。 |
| 输入框上方非模态，不抢焦点 | r2 真实 Native 侧栏 DOM/保留既有 textarea 焦点断言和实际提交卡截图 | 既有布局 10/10 是旧组件快照，CSS 相同、后续只改 Reply 生命周期；没有把它说成当前组件全量重跑。未做 OS 多屏人工验收。 |
| 提交前拒绝 | r2 A 正式 submit asked/decided rejected，tool 结果 not-sent，点击/submit 均 0，原轮 completed | 由测试控制器操作自有实际 UI，不是用户亲测。 |
| 初始授权等待时 Esc | r2 B 用窗口 Aura EventGenerator；正式许可 cancelled、原轮 aborted，页面输入/提交均 0 | 这时尚无已执行 Actor 输入，不伪造物理输入停止回执。 |
| 输入进行中 Esc | r2 C 在真实输入开始后按窗口 Esc；7/100 字符、输入/keydown/keyup 均 7，350ms 及后续聊天期间无变化；Native 原 SID/RID StoppedFor 与实际 user RPC 对应，原轮 aborted/user | 窗口真实事件分发和实际 Actor 停止，不是 OS 全局键盘或 DOM 合成按键；不能只凭 StoppedFor 属性推断输入曾发生。 |
| 取消/拒绝后普通多轮 | r2 每项同 SID 两轮，共 6 轮；不同持久 RPC，各 completed、可见答案正确、无工具、新审批或页面变化。Host 另验证撤销 CU 不取消普通多步阅读 | r2 的模型提供方受控，证明产品链路，不是 Gemma 普通问答能力分数。 |
| 会话许可跨浏览器重启失效 | 两个实际进程、同一新 Profile、受控同 SID，fresh read scope 配旧许可拒绝，新 grant 的 observe/end 正对照成功，0 模型生成 | 测的是生产 Native broker 许可期限；没有把受控 SID 绑定冒称 UI 自动历史恢复。 |
| 未 begin/在途取消、撤权、晚回执、未知结果 | Native 实际输入/停止/权限期限测试，真实 Host/Client 边界及 UI Reply 乱序回归；r2 补实际窗口取消联通 | 没有用 Native 编译成功、UI idle 或空审批列表代替真实停止证明。 |

## 原始记录与审查

相对仓库根目录的私有证据路径：

- 原失败三题：`.artifacts/cua-bench-baseline-20261116/ordinary-submit3-20261117/`。
- Native 最小 RED、修复后 31 项：`.artifacts/realistic-cu-20261114/observation-structure-research/native-submit-label-{red,green}/`。
- 成功三题：`.artifacts/cua-bench-baseline-20261116/ordinary-submit3-label-fix-20261117/`，独审 `label-fix-results-review.md`。
- 冷重启：`.artifacts/proposal/ordinary-submit-approval-20261117/session-permission-restart/`，独审 `session-permission-restart-review.md`。
- 真实侧栏联通：`.artifacts/proposal/ordinary-submit-approval-20261117/remaining-approval-e2e/r2/` 及 `runs/ap-r2-{r,p,t}/`，独审 `remaining-approval-e2e-results-review.md`。
- 综合逐项审查：`.artifacts/proposal/ordinary-submit-approval-20261117/goal-final-audit.md`。审查记录本身不能代替各目录的原 exit、XML、正式 journal 和页面状态。

`r1` 的 FAIL 也完整保留：测试提供方误把 DSH 后加的 runtime-context（同样是 role=user）当成最新人类问题，且误分了标题请求。已核对正式 journal 和官方标题请求源码，用快速 old/new 解析对照复现后，只修私有测试提供方，r2 的判据没有放宽，产品没有为它加特例。

原题及 Native31 使用官方 `125909105Z` 构件；冷重启使用 `132602252Z`；r2 使用 `134529270Z`。后两次只增加测试入口，产品 `chrome.dll` 均与原题成功构件一致（SHA256 `65be5e3fa3926737f8af74fbcbc7373f51070727a49e49121b2047fa9a23e900`）。Node 使用同一冻结的 1066 文件运行集合，依赖目录共享，不冒称独立清洁发布包。

后续仍按已有顺序处理 Basic 剩余问题，再进入浏览器级基础验收，全部过关后才做真实网站；本轮没有提前扩展。
