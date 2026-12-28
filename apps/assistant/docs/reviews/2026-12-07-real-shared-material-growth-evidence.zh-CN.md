# 私有任务中新增资料：真实侧栏证据

限定结论：`free-b-22` 第二轮取得真实活动 Actor 资格，用户新开 Coffee 并通过已挂载侧栏的复选框共享它后，原 httpbin 私有任务仍由同一物理任务继续执行。**整张表单没有完成，不能将本轮 turn completed 写成用户需求全部成功。**

## 版本与证据

- Native 标准回执 `assistant-dev-20261206T221010514Z/receipt.json`；这是测试专用只读观察口构建，九项产品文件与 `213718557Z` 的最终产品构建 SHA 一致。`runner-observation-products.json` 保存比较。
- 产品共享元数据与目录版本发布回归 82/82、零重试，另一次测试观察口定向 Native 2/2；不是同一批 84 项完整复测。
- `.artifacts/user-acceptance-20261205/navigation/free-b-22/` 保存 report、两轮官方事件、material-growth-2、68 张整浏览器窗口截图。Native 自然退出 0，runtimeUnchanged=true，clientCleanupErrors 与 credentialScanMatches 均为空。
- 正式请求均 DeepSeek Flash LOW。输入通过真实已挂载编辑器/发送入口。测试主动查看工作页使用既有 Native preview show 入口替身，不能称作物理鼠标点击了预览卡。

## 发生了什么

第一轮自然要求后台搜 tinyagents 并筛 TypeScript，正常完成，但未取得增长瞬间的实际 Actor，仍为 notCovered。旧 free-b-19/20/21 的 notCovered 同样保留，不事后追认。

第二轮要求在公开 httpbin 演示表单填写虚构姓名、电话、邮箱、尺寸、配料、时间和备注，明确先别提交。原私有目标 tab-4 / forms/post 已实际观察、姓名已写入。测试确认正式 RID 仍在运行，实际物理 runner 的 Owns、CanKeepObservedTab、task.actorControlled 为真，再让真实用户新建 tab-5 Coffee 并从侧栏共享。

新增后活动页仍是 Coffee，原资料 Tea 保留，资料集合从 tab-1 变为 tab-1+tab-5；模型没有把用户拉回工作页。随后测试模拟用户主动打开原工作预览，目标仍是同一 tab-4/document。两次真实快照的 SID/RID、physical generation、task.id=1、UI epoch 和 document 的 profile/window/tab/documentId/url 五字段完全相同，均非 stopping/busy/user-stop/pause，CanKeepObservedTab=true。没有由测试发送 actor.observe、Begin、Resume 或换 RID 恢复任务。

已人工查看整窗 32（用户新页）、35（共享后仍在 Coffee）、37（用户主动回工作页）、68（最终表单/正文）。最终蓝框随正式轮次结束移除；没有提交，visibleURL 仍为 forms/post。

## 实际发现与未完成

表单最后只有姓名和 Large 正确，电话/邮箱/备注为空，配料和时间未完成。首次复用已消费 ref 得到 observation-required 属正常边界；随后多次全新观察确实含对应电话/邮箱/textarea 节点，但 fill 返回 invalid-target。根代理与独立审查分别核实：PageActions 的 background_value_control 只允许 INPUT_TEXT/SEARCH；WorkspaceAction 对 fill 传 true，即便用户已主动 show。电话/邮箱/textarea 是正确节点被能力白名单拒绝，不是网站反爬，也不是模型选错目标。尚未修改这项能力或其反馈；不能仅凭前端 error=false 判断成功。原失败截图及官方结果完整保留。

这项证据只收口“严格私有任务在纯新增资料时不被错误 End”。普通新页一次性自动共享、读取 proof 整版本失效、目录与读取预算分离、文字引用的早期撤销与 A/B 接收者、冷恢复和最终三遍综合侧栏验收仍未完成。
