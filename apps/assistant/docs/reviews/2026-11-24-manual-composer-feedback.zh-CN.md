# 手测界面反馈与权限调研边界

2026-11-24。本次只修界面呈现和命名，不改变授权范围或审批次数，不修改原生浏览器代码。

## 已修复并验证

用户截图显示单来源图标偏左、加号菜单相邻灰块粘连、技能描述占幅过大、单共享标题拥挤，以及继续旧对话提示挤在输入框内。实际 HTML/CSS 与实际组件的独立 Chromium 显示夹具在 520px、360px 两种宽度复现，再以相同状态复测：

| 项目 | 修前 | 修后 |
|---|---|---|
| 单来源图标中心偏差 | 左偏 2px | 0px，1/2/3 个图标也都居中 |
| 加号菜单相邻灰项间距 | 0px | 4px；行高 36px |
| 两项技能菜单高度 | 180/216px | 88/88px；单行描述省略，完整描述保留在 title |
| 输入框高度（夹具状态） | 172px | 131px；续接提示移到 form 外 |
| 单共享摘要 | 铺开完整标题 | 显示标签数量，完整标题和 URL 仍在悬停说明，取消按钮仍保留准确名称 |

菜单改称“浏览器控制”，审批改称“网页操作”，不再将共享 attach 模式错误称为独立浏览器。菜单仍只修改未发送草稿中的 `/browser-use` 偏好，不赋予权限，也不创建额外浏览器。

构建通过，13 个针对共享、菜单焦点、草稿、来源和技能选择的真实构建 App 测试通过。独立审查未发现阻断缺陷。视觉夹具的共享/模型状态为受控显示资料，不是完整 Aegis 侧栏或真实模型 E2E；尚未替用户重开侧栏验收新样式。

证据：`.artifacts/manual-feedback-20261124/ui-review/`。同目录的 `baseline` 冻结修前材料，`current` 包含修后测量、360/520px 截图和独立审查。

## 不与界面修复混在一起的权限问题

真实手测会话有 20 次动作审批，人工等待约 98.4 秒；不是只读工具被无端要求逐步批准。Playwright 接入当前对每个变更动作发起一次 DSH request，未复用 Native 已有任务/会话范围授权，这是需要单独完成的机制接入。

用户希望在加号旁提供“默认权限 / 完全访问”，审批提供任务与会话范围。权限契约应先核对成熟实现，再接现有 Native 权限权威；不能在 Client 或 Host 新增一个永远放行的缓存。当前没有实施新的授权模式，也没有承诺所有网页最终提交已被确定性识别。

现成参考：

- [DSH User Approval](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/interaction/user-approval/README.md)：请求、审计、取消接缝。`never` 是拒绝，不是自动放行。
- [DSH Permission Presets](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/interaction/permission-presets/README.md)：组合 Shell sandbox 与审批，不能直接冒充浏览器任务授权。
- [Claude in Chrome 权限说明](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide)：持续站点授权及不同权限模式。学习范围与模式的区分，不复制未安装的审查系统。
- [Playwright MCP #1828](https://github.com/microsoft/playwright-mcp/issues/1828)：工具 annotations 与实际语义可能不同，用户反馈只作为排查依据，不将其不同版本的表现当作本机复现。

完整只读审查及源码/日志定位在 `.artifacts/manual-feedback-20261124/permission-review.md`；Firecrawl 部署故障和复杂研究题未完成的证据在同目录 `firecrawl-review/`，不把模型正常结束当任务通过。

## 追加：＋与 / 菜单的浮层优先级

用户补充要求：菜单是浮层，空间充足时避开输入区，重叠时菜单应盖在普通消息、共享栏和输入框之上并能点击。此前的紧凑布局验证没有覆盖这个要求。

本次复用 [原生 Popover top layer](https://developer.mozilla.org/en-US/docs/Web/API/HTMLElement/showPopover) 和 [CSS anchor 回退定位](https://developer.mozilla.org/en-US/docs/Web/CSS/position-try-fallbacks)。一个薄 helper 仅负责打开/关闭原生层，现有控制器继续负责焦点、Esc、外点关闭和草稿；没有新增 JS 定位状态机或外部 UI 依赖。

两个菜单优先锚在控件上方；空间不足时由 CSS 翻转，均不够时回到视口内部覆盖显示。技能菜单宽度采用 `anchor-size(width)`，避免 520px 宽时因超出右边缘而不必要地跳到视口顶部。

验证与证据：

- 隔离 headless AegisLocalDev 155 实测原生 API、source 随动和 CSS 翻转可用，无需升级浏览器。
- 520×760、360×760、360×320，两个菜单共六组：修前普通高层兄弟覆盖后点击被拦，修后真实点击全部落到菜单。该受控反例证明层级要求，不冒充用户截图原故障根因。
- 360×180 极短视口中，菜单覆盖输入区时仍优先命中；打开状态 resize 后仍可选。重复渲染、Esc、菜单切换及关闭均没有残留层。独立审查已复核。
- 13 条相关构建 App 回归在接入原生浮层后重新通过；新增一项持久 Aegis 引擎测试遍历三视口及两菜单，并覆盖正常锚定、打开状态 resize、真实点击和退层。
- 在独立调试镜像中故意禁用原生置顶层，新持久测试在菜单点击断言处按预期失败；未改动生产运行文件。恢复正常构建的测试通过。

证据在 `.artifacts/manual-feedback-20261124/ui-review/overlay-baseline/`、`overlay-current/`、`overlay-review.md`。完整用户侧栏仍需加载新构建后确认；以上不是从当前用户窗口采集的 E2E。
