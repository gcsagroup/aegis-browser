# CU 参数反馈对照与流程断点

结论：字段级错误和第三次提醒没有纠正冻结现场的重复错误，本轮不接入候选，也不增加生产恢复 hook。下一步优先调查观察的控件含义、行与按钮的绑定，以及 Native 失败信息丢失；不继续叠加提醒。

## 本轮实现与验证

Main 基线为 `baa224ee3611999821555a4020af1c000d2ad7ca`。隔离树 `codex/cu-argument-recovery-trial` 仅将 browser_action 已有手工参数约束改为官方 ToolArgsError 逐字段错误，schema、工具说明、执行循环、权限、取消和 Native 均未修改。候选未接入 Main。

实际 Host/Client 回归先红后绿：旧结果缺少 INVALID_ARGS 身份；候选的错误类别及字段说明持久化并进入下一 GenerateOptions，无效参数不派发 Native，正确提案只执行一次。相关 59 项测试通过；独立审查的 30 个边界接受集合一致，5 个变异均检出。这些验证说明交付机制正确，不能代替模型恢复效果。

## 同一失败前缀的单决策对照

真实旧 R1 现场第三份相同错误在 seq40，冻结至下一生成前 seq42。保留业务问题、完整工具和历史调用；三格只改变最新错误正文，各请求一次 Gemma、没有执行生成的动作。

| 格 | 最新工具错误 | 实际下一提案 | 输入/输出 tokens | HTTP 耗时 |
|---|---|---|---:|---:|
| A | 原通用错误 | 仍写 fill 键，缺 text | 10440 / 78 | 9.263s |
| B | 明确 text 字段类型及长度 | 同 A | 10439 / 78 | 3.072s |
| C | B 加一次连续三次纠正提示 | 同 A | 10479 / 78 | 3.061s |

三格均 HTTP200、tool_calls，无截断或重试。缓存分别为1760、10368、10400 tokens，不能把 B/C 较短耗时视为方案加速。该现场未显示纠正收益，因此不实现三次计数/历史查询机制。

## 自然业务任务与普通聊天

CRM 问句只描述用户要的回访草稿和操作边界，没有工具教学或评分标准。Main 本次约49.096s后因执行器退役终止，未打开目标草稿。候选首轮117.150s、续轮92.578s，打开正确客户并填写主要字段，仍漏阶段筛选、把换行写成字面量、保存后勾选但未再次保存。续轮的主题/渠道/人数三处修改做成且未保存，但第一轮缺陷仍在。

候选这次没有触发被改动的手工 guard，不能把两次业务结果差异归因于字段错误方案。

共享 RFC 长网页的三轮普通聊天，两臂分别22.104/14.811/21.891s与29.985/15.420/15.989s，均正常结束、零工具、零工具错误、无压缩。单次配对不支持性能改善结论。

候选 CRM 的原始 runtimeUnchanged=false 保留：取证与受控测试并行时，dist/.artifacts 下四个临时测试 Profile 的12份配置随后被测试清理；不得改写原凭证为通过。后续取证与测试顺序执行。真实原生窗口/物理 Esc 本轮未重新验收。

## 已定位的流程断点

1. 观察返回数字 kind/form_control_type，扁平节点没有输出内部父子关系；多个“打开草稿”按钮的行归属不易对应。真实观察中存在按钮入口和 click_target_node_id，不能说工具根本没有提供可操作目标。
2. 把 select_option 填入 browser_action 时，schema 只说明 operation 枚举错误；独立 browser_select_option 实际可用，现有观察说明也提到了它，但错误回执没有指向该入口。
3. Native `Performed()` 对非 OK 结果统一 `Stop()`，先回 unknown/inputStopped=false；Node 结束本轮操作能力，Host 下一步因 executor-retired 中止。Actor 原本的 code/message 未进入这一工具结果，模型无法据具体原因纠正。

第三点已用现有 Native 回归和 Chromium 自带 actor-trace-path 验证：`SelectLiveOptionChangesRemainUnknownAndNeverReplay` 通过，trace 有 kSelectNoSuchOption 和 kSelectOptionDisabled，均 Stability:false；原测试断言选值及 change 事件没有变化，Aegis 仍返回 unknown。它证明框架已经有精确信息，不代表所有失败都能安全续行，也不能追认旧 CRM 点击的具体失败码。

下一阶段先保持失败类型保真，核清哪些结果能够证明未执行、哪些必须停止；不自动重放，不放松取消与结果未知的保护。观察改进以真实控件/行关系为依据，继续使用自然用户问题验收。

私有证据位于 `.artifacts/realistic-cu-20261114/observation-structure-research/`：argument-feedback-live-summary.json、argument-feedback-node-green.txt、cu-invalid-feedback-probe/results、cu-recovery-design-adversarial.md、native-flow-trace-r01。业务原文、日志和截图保留隔离目录，没有上传公开诊断包。
