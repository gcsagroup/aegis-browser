# 浏览器控制权限：成熟方案核对与改造边界

日期：2026-11-24。状态：调研及建议，尚未改变产品授权规则。用户要求先查成熟实现，避免逐步审批和重复权限状态。

## 本轮实证

当前 Aegis 实际通过官方 DSH Playwright Provider attach 到共享标签页，界面却统一叫“独立浏览器”。该名称已在 Client 菜单和审批卡纠正。“浏览器控制”菜单只是给未发送的提问加入 `/browser-use` 偏好；工具本来已自然开放，菜单不新建浏览器，也不授予权限。

手测主会话有 32 轮、34 次工具调用、20 次审批，人工等待约 98.4 秒。审批包括导航 9、点击 5、填表 3、输入 2、选标签 1。snapshot/list 没有反复审批。原因是 `playwright-workspace.ts` 对每个变更动作主动调用 `ctx.approval.request`，不是 Playwright 强制弹这些卡。

另有一次 `fill_form` 缺少 schema 必填字段，在用户批准后才被远端拒绝；这是需要通用修复的无效审批。不能为该题自动补字段，也不能先点一次试验再决定是否询问。

## 成熟系统能复用什么

| 来源 | 已核对的能力 | 本项目的取舍 |
|---|---|---|
| DSH User Approval 及本机 rc.1 | 一次决定、日志审计、取消、部署答复器；`never` 自动拒绝 | 继续用原服务；不要用 `never` 冒充“全部允许” |
| DSH Permission Presets / UI | 模式目录、当前 Session 投影与未来默认分离、显式 Full access 选择 | 学习 UI 与状态归属；该包捆绑 Shell sandbox，不能直接挂到浏览器就宣布完成 |
| 当前 Aegis Native | `ActionPermissionState` 的 task/session scope、revision、停止与撤权 | 作为浏览器授权的唯一事实来源，复用已有机制，不再建 Host allow Map |
| 官方 Playwright MCP | 标签、文档、操作及 Provider 生命周期 | 保留操作执行；没有发现当前已安装发行版包含可直接替换 Native 的浏览器任务/会话授权模块 |
| Claude in Chrome | 多种权限模式和持续站点授权；不同模式具有实际不同的审批/审查行为 | 学习范围授权，不机械复制 Auto 名称；没有自动审查模块就不能声称自动审查 |
| Browser Use Cloud | 明确的人为检查点、人工接手、同一 Session 继续 | 学习需要时才交接；不把 Cloud 人工交接当成本地授权后端 |

以上不是“所有成熟产品都不会出问题”的判断。官方说明用于确认机制，issue/社区用于发现风险，再回到当前实现验证。

## 建议的用户契约

＋右侧使用一个权限选择器，候选名称为“默认权限 / 完全访问”。提示语明确只针对当前会话的浏览器控制，不代表电脑、本地文件或全部未共享标签。

| 操作 | 默认权限 | 完全访问 |
|---|---|---|
| 阅读已合法共享的资料 | 不额外询问 | 不额外询问 |
| 执行浏览器任务 | 首次批准本次任务后，范围内连续执行，不逐点击询问 | 用户明确授予本会话后，范围内连续执行 |
| 下一条用户任务 | 无会话授权，重新取得任务授权 | 保留当前会话授权 |
| 其他会话、未共享目标 | 不自动继承 | 不自动继承 |
| 停止 | 中止确切在途请求，任务授权到期 | 中止确切在途请求并保留会话授权，不因此复活旧动作；撤销才清除会话授权 |
| 撤权／切回默认 | Native 确认撤销后更新显示 | 同样先撤销真实 grant，再更新显示 |

一般授权卡优先提供“本次任务允许 / 会话内允许 / 拒绝”。只有确实只授权一个动作的检查点才叫“允许这一次”，避免把任务范围偷偷塞进含糊的一次批准中。会话内允许与权限选择器显示同一份 Native 状态：无 grant 或仅 task grant 显示默认权限，`allowed && scope === 'session'` 显示完全访问。点击“会话内允许”须等 Native 提交成功后才切换显示，查询失败保持未知/更新中；不维护两套互相矛盾的开关。

## 必须先接通的现有接口

`NativeBrowserClient.authorizeActions` 已有 DSH 决定提交后写 Native task/session grant 的流程；`endActions`、revoke、revision 已处理取消和撤权。Playwright 当前的 `workspaceAction` 只支持单步答复，服务端也拒绝带 scope，因此不能只给卡片多添一个按钮。

现有 grant 还要求有效 RID、用户 surface、共享读取证明。闲置状态点击“完全访问”及完全没有共享文档的 launch 模式不是已经支持的路径。实现时必须明确：界面选择如何绑定同一会话的真实授权、何时由 Native 确认生效。不能在 LocalStorage 存 `fullAccess=true` 后直接跳过原生边界，也不能把 Profile 设置假装成 Session grant。

DSH 官方 schema 校验器可用于无效参数在审批前返回模型纠正，但需要核对当前工具实际 schema 与远端默认值是否一致；上游不同版本曾出现默认字段被错误列为 required。先复现再接，避免为了省一次提示破坏原本合法的工具调用。

## 关于敏感操作的诚实边界

原始 Playwright `browser_click`、按键及 `type(submit:true)` 可以触发网页脚本。按钮文字、`type=submit` 或未报错都不足以可靠判断保存、发送、购买或删除。现有 Native 某些结构化表单提交的单次 challenge，不等于全部 Playwright 操作都受同一保护。

因此现在不能承诺“所有普通操作自动，但所有敏感最终提交一定再问”。若要确定性保护，必须复用并验证能执行这一承诺的现成动作审查或结构化提交能力；不能增添一串按钮文案关键词猜测。任务/会话授权的实际范围必须清楚告知用户，模型遵循“不要提交”等要求仍需实测。

## 验证范围

权限实施后至少验证：任务内连续操作只确认一次、下一任务重新确认、会话授权不跨会话、撤权终止在途和排队动作、共享撤销后拒绝、同 URL 不同 target 不混用、滚动/切标签后不复用旧坐标、冷恢复不自动重建已失效授权。请求数下降与任务完成分别记分，不能把界面不弹窗当成功。

当前 UI 修复和 13 条相关 App 测试已完成，权限机制本身尚未实施。这份调研不是新权限功能已交付的声明。

## 原始资料与用户反馈

- [DSH User Approval](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/interaction/user-approval/README.md)
- [DSH Permission Presets](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/interaction/permission-presets/README.md)
- [DSH UI Permission Presets](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-permission-presets/README.md)
- [Claude in Chrome 官方权限说明](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide)
- [Browser Use 人工检查点](https://docs.browser-use.com/cloud/agent/human-in-the-loop.md)
- [Codex 权限说明](https://learn.chatgpt.com/docs/permissions)：浏览器/Computer Use 与执行环境权限分层，不能把终端权限模式直接等同浏览器权限。
- [Playwright MCP #1828](https://github.com/microsoft/playwright-mcp/issues/1828)：参数与 annotations 的用户报告，报告版本不同，仅作为排查线索。
- [Codex #15169](https://github.com/openai/codex/issues/15169)：用户报告会话内批准不再保持，提醒我们必须测试授权是否真实复用，不能只做 UI。
- [Claude 用户重复提示反馈](https://www.reddit.com/r/ClaudeAI/comments/1vy8wn1/claude_in_chrome_always_allow_actions_on_this/)：单个用户的体验，不能据此断言其平台当前根因。

源码、精确日志行号和完整独立审查在 `.artifacts/manual-feedback-20261124/permission-review.md`；当前资料和上游 master 的差异必须继续以本机固定发行版为准。
