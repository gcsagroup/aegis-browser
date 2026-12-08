# 引用共享的撤销、重试和中断验证

本阶段仅处理同一会话的引用自动共享，不包含 A/B 会话引用路由、普通新标签自动共享或最终整体验收。

## 结论与责任

旧缺陷是 Native 已捕获引用后，用户取消来源共享，而 Node 首次读到引用时重新把来源加入。首次读取时间不等于原用户手势时间，Node 单独维护的序号无法证明取消前后的真实顺序。

浏览器保留原短命引用手势，负责核对文档、会话、窗口及共享意图是否已经拒绝或消费；Node 负责携带原意图、投影实际共享集合和保留引用草稿；官方 DSH 仍负责消息接收、持久化和轮次。拒绝自动共享不会使选文失效，也不会自动发送消息。

## 方案依据

- 原生引用入口：`RenderViewContextMenu::ExecuteAegisAgentContext` 调用 `AssistantSelectionIntents::Capture`，实际 renderer 选文经异步返回并与原选择逐字核验；记录原本就有最多16条、两分钟寿命及窗口/文档校验。新增标志复用此生命周期，不创建永久引用库。
- 手动取消写入：原 `context/pins` 仍是授权事实入口。增加版本协商的手动写入序号，旧版本重试不产生新撤销，避免“已提交但 ACK 丢失的取消”否定后捕获的新引用。新手势与相同请求重试必须分开，这与 [AWS 关于幂等 API 与迟到请求的说明](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) 一致；具体身份、上限和权限由当前 Native 合同决定。
- 目录不等于授权：跳过旧写入时，若原 grant 已被淘汰，不能制造一个 revision。Bridge 明确返回 `revision:null, intentApplied:false`；正常读取与验证不接受它作为授权。
- 状态提交先于外部回调：Spend/deny、完整 grant、metadata 和目录版本都在 Actor 退休/观察通知前提交，沿用上一阶段已验证的 pins 提交点。

## 已发现并修复的关联缺陷

1. **ACK 丢失后的旧取消会再次否定新引用。** 重试保留原手动版本，Native 按会话水位判定重复；新手动操作才推进水位。受控真帧红、绿记录分别为 `quote-sharing-ack-loss-red.log`、`quote-sharing-cursor-source.log`。
2. **全部成员已消失时，待确认取消阻挡了空集合投影。** 原集合 A/B，M1 取消 A 已提交但 ACK 丢失，随后 Native M2 清空 B；旧 M1 退休后，本地仍残留 B。准确受控红见 `quote-sharing-empty-group-red.log`。
3. **只在本次 refresh 记住空组，下一次读取超时仍会丢失撤销。** 独立审查补出第二个反例：M1 退休后，紧接着 catalog 超时，随后刷新仍留下 B。准确红见 `quote-sharing-interrupted-projection-red.log`。最终修复在真实 `intentApplied:false` 且 pending 版本匹配时，无 await 先同步清空该 SID 的本地共享投影，再退休 pending；不写 Native pins。后续按真实目录和官方会话验证加回仍有效的成员。已删除中间的 refresh 局部集合，无新增跨刷新账本。

Native changed 事件可能先启动自动 refresh，所以中断测试不假设显式 state 请求必定报错；它证明第二次相同 M1 回执之后的 catalog 确实抛出 timeout，再检查下一次结果与读取准备。早期 `Missing expected rejection` 属测试时序诊断，不算产品准确红。

## 已实际完成的验证

证据文件位于 `.artifacts/notice-closeout-20261206/`。

| 层次 | 已运行结果 | 能证明的范围 |
|---|---|---|
| 真实 renderer + Native Broker | 新增8项，各一次通过、零重试 | 原生 Capture、否定/消费、文本/ACK 保留、回调重入、Broker 重建、64 grant 淘汰与1024手动会话水位边界 |
| Node Client + 真实帧，受控 Native | 引用专项10项通过 | ACK丢失、精确错误、空组及目录中断后恢复；不是实际 Chromium |
| 标准 TypeScript 构建 | `quote-sharing-build-final-v2-proof.json` exit0 | 类型检查与当前产物生成 |
| 构建后相关组合 | `quote-sharing-final-v2-built-combination.log` 92/92 | 原生 Client、初次读取、窗口会话与本阶段协议组合 |
| 完整挂载侧栏 | `quote-sharing-final-v2-mounted-ui-full.log` 72/72 | 实际产品 UI、官方 Host/Client、TCP，受控测试模型；包括选文保留、实际输入框发送、新引用恢复、历史/草稿与共享操作 |
| Node 条件变异 | `quote-sharing-node-mutation.json` 精确1项断言失败；源码字节恢复、dist未变 | 测试能抓住旧成员残留，非零匹配/非崩溃 |
| Native 条件变异 | `quote-sharing-native-mutation.json` 精确1项 FAILURE，源码字节恢复 | 测试能抓住取消失效；故意错误的二进制禁止用于真实验证 |
| 原生正式恢复回归 | `quote-sharing-native-final-proof.json` 98/98，各一次、零重试、exit0 | 原90项完整保留，新增8项；从实际变异构建恢复的标准正式构建，二进制 SHA 已核验 |

正式恢复回执为 `assistant-dev-20261206T235617039Z/receipt.json`，测试二进制 SHA256 为 `3A2D1FF0463E30E2E18A8A99E0DF269D62A886C76C08698563B470C815E9769A`。真实侧栏 + Flash LOW 的引用专项尚未执行；上述自动测试不能代替它，也不能据此宣布全系统验收完成。

## 后续边界

- 独立终审正式恢复构建与98项原生结果，再做真实侧栏引用补验。
- A/B 引用接收者、新标签创建快照一次消费、目录与每轮读取预算、历史冷恢复及最终三遍真实组合仍按原目标保留。
- `free-b22` 的后台电话/邮箱/textarea 工具能力与误报是另一个已取证缺陷，不在本阶段顺手改动，也没有算作已修复。
