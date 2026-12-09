# 工具进度展示：独立审查

2026-11-26。结论：本次 Client 展示改动未发现阻塞问题。

实际读取 `src/client/task-progress.ts`、`src/client/transcript.ts`、追加的 `tests/transcript.test.ts`，并核对固定 rc.1 审批 outcome 合同和原始红绿日志；不以实现摘要代替源码。

- 单个正式 pending 工具在受控名称映射之后仍有固定 fallback，不再落入 modelPending。Playwright 读取、导航、原文件保存等显示粗粒度工具阶段；新标签不拼接 args/ref，也不宣称下载已完成。
- awaitingApproval 只由既有 approval ID → turn/step/callId key 映射中仍存在的 currentTools 派生，优先于多工具数量。decided 删除等待映射；非 allowed-once 仅标记该现存工具 approvalNotGranted，显示结束操作，直到匹配 result。workspaceApproved 仍供原 unknown 结果提示使用。
- turn/start 清理映射；仅匹配 activeTurn 的 turn/end 清理当前工具与审批。迟到旧 decided/result/end 不会重标或清掉新轮工具；原 Native browserTask 跨 step 策略保留。
- presentTurnProgress 仍以 turn/start.time 和传入 now 计算秒数；真实 UI 仍传 Date.now()。只把“已用”改成“总用时”，原 20 秒断言保持，未新增阶段时钟或百分比。

原始证据位于仓库根 `.artifacts/settings-repair-20261126/`：

- `tool-progress-red-tests.log`：48 项，43 pass / 5 fail / 0 cancelled / 0 skipped。失败为新增的 read/write/download MCP、审批生命周期及未知单工具用例；记录的旧状态确为“正在等待模型回复…”。
- `tool-progress-green-tests.log`：同组 48/48 pass，0 fail / cancelled / skipped。新增断言保留匹配 result 才转模型阶段、未获批准不显示正在保存、停止及旧轮迟到事件隔离；原 unknown 回执与 running/event 交错用例同过。

证据范围：源码与既有日志的只读独立核验。本审查未重跑构建、测试、模型或浏览器，只新增本记录。未验证真实 UI 本轮展示，也未认定 save_link 内部等待的具体阶段或原文件已成功下载；这些仍需独立诊断和真实产品验收。
