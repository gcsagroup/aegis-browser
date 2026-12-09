# 当前页与资料列表分离

## 范围与决策

用户确认：当前页单独跟随，保留原会话资料列表。不改变 Native 的读权限、CU 授权、共享上限及 DSH 执行机制。

```mermaid
flowchart LR
  V[Native 已选聊天 A + view stamp] --> M[A 的资料投影与附件草稿]
  P[Native 活动网页 B + source key + document] --> C[现有截图器]
  V --> G[手势前后身份校验]
  P --> G
  G --> C
  C -->|来源 manifest 仍为 B| M
```

NativeClient 负责组合两个现有事实，不把页面 B 的 SID 改成 A。service 的 selected() 保留原语义；资料增删显式校验 A 的 Native view 和 B 的原页面手势。截图仍以 B 调用既有 Native 选择器，返回的 manifest 不重标；外层 HTTP 资源与删除记录归 A。

状态读取只做资料投影；无新 bind/pins/自动共享。切页不另开聊天，也不把当前页挤入十页资料列表。当前页候选仍只有现有元信息，模型读取与操作继续走原授权。

异步期间校验原 view stamp、currentSourceKey、selectionKey、文档与 Surface 生命周期。A→C→A 不复活旧手势。同 URL 不作为同文档证据。取消后 cleanup 只能释放自己已持有的 capture。原生 API 与门禁不改变；旧模式继续走原路径，新模式缺身份凭据即拒绝，不降级替换 SID。

不选方案：改写 state.sessionId 会混淆来源；全局共享会扩大权限；只改 UI 参数会遗失删除记录和异步校验；复制一套截图器增加维护负担。

## 已确认复现

真实 Aegis free-b-11：侧栏 A、活动页 B、资料十页在切页后消失，实际集合未删除。B 的 tab/document/url 未变且支持截图，A+B 的旧混合请求被 stale-document 拒绝。

最小协议集成回归 conversation-materials.test.ts 在修复前 0/2：资料由 [A] 变为空，合法当前页多选截图被拒。记录在 `.artifacts/notice-closeout-20261206/materials-red.log`。

## 审查与验证

独立审查已指出必须覆盖资料增删、多选区/删除记录的双重归属、A→C→A、同页换文档以及切聊天后的显式刷新。后续结果在此追加；单元/受控集成与真实侧栏验收分开记录。

## Muse 对照限制

在隔离旁聊询问“我现在浏览器开着哪些网页？你能直接看见内容吗？”。网页端自述未发现可用浏览器窗口。Chrome 侧栏 AX 可读，但输入报 geometry unavailable，截图也没有正确绑定目标窗口，故不继续用坐标点击。该自述不当作 Muse 侧栏真实能力结论，本轮不据此改权限或行为。

## 修复结果

1. 原资料列表的投影由 Native 已选聊天 A 决定，当前页 B 单独显示。切页保留 A 的资料；B 不因成为当前页挤占十页名额。增删复用原 pins 与撤销流程，仍保留上限。
2. 框选从 B 发起，Native 仍检查 B 的活动标签、真实文档、Profile/Window 与绑定。A 的 view stamp 和 B 的 currentSourceKey 在开始及异步出口重复核验，图片、选择器外层归属与删除记录进入 A；manifest 仍保持 B。
3. 联调确认了一个相关发送缺陷：多选区仍打开时，前端因 regionMode 将图片提交降回旧页面绑定路径。已移除该错误分支，图片继续按 A 提交；选区封存、待完成截图和上传仍由现有链路排空。
4. 独立审查补出最终 catalog await 期间 A→C 后仍返回图片的缺口。两条独立测试先资格通过后红，再修为：单图在 release 清理后最终校验，多选区在最终来源查询后复核身份。复审已确认修复，没有新增 Native 权限或第二套截图器。

## 实际验证

| 层次 | 已执行结果 | 证据 |
|---|---|---|
| 最小复现 | 初始 0/2；独立出口竞态另有合格 0/2 红测 | `materials-red.log`、`materials-review-qualified-red.log` |
| 受控自动化 | 44/44：同窗口资料、旧截图、多选区删除、正式输入框提交、取消/旧 SID/旧 stamp/同 URL 新文档/关闭 Surface/A→C→A、来源元信息与编辑分支 | `materials-suite.log` |
| 删除归属补测 | 44 项串行通过后，在同一 actual-composer 用例扩充“删除 B 的截图同步 A 草稿，再替换并发送”，单独 1/1 通过；不把补测重复算为新用例 | `materials-delete-app.log`、`materials-delete-typecheck.log` |
| TypeScript | pinned Node 24.22.1，完整 tsc 无错误 | `materials-final-typecheck.log` |
| Native 构建 | 标准 assistant-dev.ps1；只扩充测试用固定侧栏控件，产品 Native 截图和权限门禁不改 | `.artifacts/build/assistant-dev-20261206T144049185Z/receipt.json` |
| 真实 Native 侧栏一 | 15 个新标签，当前 Saturn 在十页资料之外；实际复选框增删 A 资料；实际框选、图片直接发送、取消保留草稿、换页后续聊通过 | `free-b-12/report.json`、`materials-boundary.json` |
| 真实 Native 侧栏二 | 换为 GitHub/摄影相关网页，最后在 openai/codex；同样完整操作及不同口吻复测通过 | `free-b-13/report.json`、`materials-boundary.json` |

以上日志在仓库 `.artifacts/notice-closeout-20261206/`；真实侧栏目录在 `.artifacts/user-acceptance-20261205/navigation/`。两组共 10 轮，其中 2 轮明确注入 HTTP 401 验证恢复；其余 8 轮由真实 DeepSeek Flash low 完成。每组官方 user/message 均有一轮真实 image 内容，侧栏气泡/回答与整窗截图已对照。全程仅 Flash、low，进程退出码均为 0，运行前后产物哈希一致，结束后凭据扫描 0 命中。

共保存 72 张浏览器整窗合成器截图（37 + 35），包括地址栏、全部标签、页面、侧栏；独立 OS 浮窗不包含在合成器图片内。输入、资料复选框和截图按钮由原生测试驱动触发真实产品 DOM 处理器，Enter 与框选由原生输入路径驱动；没有用第二个 Client 代替侧栏发送，也没有 Aegis CU/CDP。

关键图片：

- Saturn 的当前页与十页资料：[整窗](../../../../.artifacts/user-acceptance-20261205/navigation/free-b-12/browser-window-35.png)。
- GitHub 当前页截图回答：[整窗](../../../../.artifacts/user-acceptance-20261205/navigation/free-b-13/browser-window-33.png)。

## 范围限制

本阶段确认的是同窗口资料列表与当前页截图完整链路。跨窗口 linked-source-picker 仍按旧 source-bound 规则查询与发送，已登记为另项，未宣称所有资料入口都统一为 A。网站可达性、模型答案质量、Muse 侧栏能力不因本次通过而被一并算作验收。
