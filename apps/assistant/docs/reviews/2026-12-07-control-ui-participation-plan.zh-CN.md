# 控制边框按本轮实际参与显示

状态：真实反例已复现、独立根因复核通过；候选源码阶段，尚未构建或更新用户正在验收的预览。

## 已确认的问题

free55在固定原版本中，先后台打开Coffee，上一轮结束后用户点击预览查看该页。下一轮只发送“8乘7是多少？”，在真实模型请求返回前暂缓传输，正式工具调用数为0、Actor不存在、runner不拥有任务、没有在途导航，但整浏览器图7出现网页蓝边；图5和8分别证明前后无蓝边。不是产品自行停止，原报告不标PASS，独立记录defectReproduced=true。

正式Host在每次enter时取得control epoch，本身是合法的请求/人工交还门禁。问题在Native UpdateWorkspaceControl把同SID旧Owned工作页归属直接当成新RID已经参与控制的证据。该显示条件没有区分“可操作”和“正在参与本轮工作”。

## 最小改动与责任

- 保留Claim/control RPC、权限、WorkspaceControlTargetCurrent、epoch、human等待、原End和接管链。只在UI投影附加本RID参与条件，不建立新授权或执行状态机。
- 复用本NavigationBinding的workspace_ui_epochs旧投影：仅同tabId且相同WeakPtr才算已参与；续接taking/human/Done和工具间等待，原End清理不改。
- 新投影允许本RID真正Begin成功的workspace_action_tab，或真实open/navigate的非空rpc及相符target/tab/contents。
- 另保留本RID实际创建的Native工作页creation证据（request与session均匹配且仍为Owned页）。既有Native正控允许Open完成后才首次领取control，不能为了省这个条件把测试改成先control。
- 只control/list/read/预览show不会使旧RID的Owned页成为本RID控制页。adopt只建立原页关联/读取，不自动点亮；真正observe/action或navigate后再显示。
- 真正Begin/Load准入时主动更新投影。SetAegisWorkspaceControl可能同步重入，更新后必须重查同window/tab/document、RID/rpc、epoch/phase和runner，不能拿旧context引用继续输入。

## 必须保留的验证

新增负例：旧RID创建并End→新RID只control/list/read/用户预览，0 Actor且没有蓝框；同新RID随后实际observe/action才出现。原页adopt/read也不显示，实际observe后仍显示。

保留正控：Open完成后才control仍可无Actor接管；在途无Actor导航可接管；真实Actor接管、滚轮、Done同任务与新epoch继续；工具间等待不提前关闭；End正常清理。关闭、重入及其他RID的epoch不被错误清除。

用户正在使用固定预览，当前不构建、不替换dist、不更新浏览器、不热改会在运行时读取的Skill。修复后再按项目标准入口构建并用原负例复测，不能用本方案或已有终态清理通过冒称已修好。
