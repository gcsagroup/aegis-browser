# 失败提示收口与多标签共享边界

日期：2026-12-06。范围：旧失败红字、未确认操作灰字、真实侧栏发送与接管交还；按用户随后要求补查多标签、共享满额、当前页截图，以及近期浏览器 Agent 做法。没有安装新框架、提交、打包或替换用户预览。

## 已修复：旧 live 错误覆盖新轮

两个官方 Client 观察同一 SID：第一侧栏经历模型失败，另一侧栏发起新问题并正式成功，第一侧栏的输入框上方仍出现“这轮回答未能完成”。新增跨侧栏回归在修复前稳定失败，见[红测](../../../../.artifacts/notice-closeout-20261206/error-red.log)。

固定 DSH Client 的 `lastAgentError` 没有轮次位置，只有该 Client 自己调用 `prompt()` 才会清除；观察其他侧栏的新运行不会清除。产品页面又直接把这个 live 值放进全局 status，因此与原轮持久失败提示重复，并残留到后续回答。

本轮沿既有 pnpm patch 流程修复官方 Client 状态生命周期：Manager 收到实时 Host 新运行通知时，调用 Session 的 `handleRunning(running, live=true)` 退休旧 live 错误。历史 list/state 查询仍默认 `live=false`，不会清掉刚收到的新诊断。正式 `turn/end` 失败原因保留在原轮，不改写日志，不在 UI 隐藏所有错误，不新增运行状态机。

旧 Host 补丁完整保留；`package.json` 相对本轮基线不变，锁文件仅更新该补丁 hash。`runtime-version.json` 更新 patch SHA256，并新增四个 Client 文件的精确 hash；已有 Host 文件 pin 未变。未直接改安装后的依赖文件。

## 未确认灰字：这例不能判为残留缺陷

[原始重放脚本](../../../../.artifacts/notice-closeout-20261206/replay.mjs)核对到第六轮 seq169：`navigate` 返回 `isError / stale-document`；seq179 只证明 `show → shown`，导航明确为 `not-requested`。旧 show 的提示已经 `resolved=true`，剩下的是那次导航的未知结果。后来的正确页面展示不能证明此前未知操作已成功。

因此没有删掉这条灰字，也没有把 unknown 改为成功。原操作、后来重新观察及成功展示仍分别保留。若要改变操作历史的可见方式，属于独立 UX 取舍，不应由此伪造执行效果。

## 实际验证及限制

| 验证 | 结果与资格 |
|---|---|
| 标准 TS 构建 | 通过，内核与补丁完整性校验开启。 |
| 相关自动测试 | 最终串行 67/67：跨侧栏恢复、真实新错误保留、running=true 查询基线、原失败历史、断开恢复、重试和执行回执等。见[日志](../../../../.artifacts/notice-closeout-20261206/targeted-suite-serial.log)。 |
| 反向变异 | 仅在测试 VM 载入 bundle 时移除 `live` 条件，反向测试准确失败，证明能抓住“查询基线吞新错误”。未修改安装包，见[日志](../../../../.artifacts/notice-closeout-20261206/client-boundary-mutation.log)。 |
| 标准 Native 构建 | `assistant-dev-20261206T133858228Z/receipt.json`，仅新增固定侧栏操作测试钩子；保留先前审核过的只读外部输入。主程序产品 Native 无新增改动。 |
| 真实侧栏第一组 | [free-a-11](../../../../.artifacts/user-acceptance-20261205/navigation/free-a-11/report.json)：8 轮、89 张整窗截图。第一轮为明确注入的 HTTP401；后续七轮真实 Flash low completed，旧红字消失。真实 textarea 输入、发送按钮和 Enter 均经过产品处理链，并核正式用户事件。 |
| 实际接管与交还 | 第一组第三轮在维基百科任务的实际 Actor 输入后，左键接管得到 human、滚轮实际改变页面、明确 Done 后进入新 epoch 的 assistant；交还时该轮仍 running，随后继续结束。其他两项未赶上有效操作窗口，不算通过。第五轮原计划 Stop 也没赶上，不算 Stop 已覆盖。 |
| 真实侧栏第二组 | [free-b-11](../../../../.artifacts/user-acceptance-20261205/navigation/free-b-11/report.json)：4 轮、32 张整窗截图；第一轮同为受控 HTTP401，后三轮真实 Flash low completed。新开15页、填满10页共享、在共享清单外的当前页提问，再普通续聊。 |

两次完整运行共12轮、121张整窗截图，全部正式模型头为 `deepseek-flash / low`。这不是12次业务成功，也不是全系统通过率。临时测试凭据均删除并扫描0命中，三项运行文件前后 hash 不变，Native 自然退出0。真实输入来自固定 Native 测试钩子触发的产品 textarea / click / Enter；没有使用 Aegis CU/CDP，没有注入模型回复。整窗合成截图不包含独立 OS 弹窗 Widget。

最终独立审查限定通过：核对补丁旧段与文件 pin、67项及变异资格、两组真实记录、接管交还仍running、API设置与UI操作的区分，以及新增截图缺陷未修的说明。主审也核对了关键整窗图片、正式事件和页面身份。此结论不扩大为全产品验收。可机读汇总见[summary.json](../../../../.artifacts/notice-closeout-20261206/summary.json)。

保留失败记录：早期测试钩子的固定 JS 表达式多一个括号，已修正并标准重编；早期中继地址使已知模型被当成未知路由，已改为先从真实服务配置并保留其实际能力，再只中继传输。另有捕获时机和非法测试操作名问题，均保留为测试入口失败，不算产品验收。一次并行组合中的旧 DOM 节点引用断言失败，单独三种结尾复测及最终串行67项通过，未放宽断言；并行失败原日志仍留存，不能抹掉。

## 新发现：可见聊天保持，但共享与截图仍沿用另一份页面身份

这部分是本轮新增验证，不属于已经修复的旧红字。

1. 实际新开15个维基百科标签，侧栏可见 SID 始终保持，未观察到聊天切换或丢失。可见聊天不变，不代表底层没有创建其他页关联 SID：旧页面关联层仍会为独立标签建立本地关联。
2. 回原页后通过真实产品共享 API 明确加入9页，原页加9页达到10。第11次加入被拒，既有10页未被静默挤掉。此处共享设置经过真实 API，未声称逐个实际点击了 UI 复选框；API返回通用连接错误，不能把它当成已覆盖正常 UI 超额文案。
3. 切到未列入这10页的土星页，Native 当前页关联 SID 与侧栏所选聊天 SID 不同；Native 返回的 `sharedTabs` 为空，界面也隐藏了原聊天的10页共享提示。回原页可看到它们，不能说原有资料被删除，但显示范围与所选聊天不一致。
4. 实际发送“现在这页讲什么，简单说两句。”，模型通过真实当前页入口读到土星页面，回答与页面相符。不能由此推断所有未共享页一定可读。
5. 同时从该聊天发起当前页截图，请求却得到“页面已切换，请在当前网页重新框选”。当时页面没有换：请求的聊天 SID 与 Native 页面关联 SID 不同。`app.ts` 的两条框选路径把编辑器 SID 与当前页面 selectionKey 一起发送；Native 的现有捕获身份门拒绝了这个组合。
6. 再发送普通算术问题仍 completed，无红字，没有把会话锁死。

证据：[完整边界记录](../../../../.artifacts/user-acceptance-20261205/navigation/free-b-11/sharing-boundary.json)、[共享满10页整窗](../../../../.artifacts/user-acceptance-20261205/navigation/free-b-11/browser-window-23.png)、[切到清单外当前页并正确读正文](../../../../.artifacts/user-acceptance-20261205/navigation/free-b-11/browser-window-30.png)。这是需要修的实现边界；并非网站限制、模型识图能力不足或真的切错页。截图失败在捕获准入阶段，未取得图片，不能把后续识图发送算成通过。

当前没有擅自改共享上限、切页策略或 Native 身份门。正确的下一小阶段应把聊天的资料清单、当前页的精确捕获身份、任务工作页归属分清，复用既有 Native 身份与官方会话，不把两个 SID 简单互换或放宽成任意会话都可读取。

## 让用户决定的产品取舍

| 项目 | 推荐方向 | 另一种选择 / 代价 |
|---|---|---|
| 当前页与10页资料 | 当前页单独跟随本次提问，用户手选的资料列表保持；提供可关闭的明确状态。不会因满额悄悄踢掉资料。 | 当前页也必须手动加入同一清单；边界简单，但满额时常要先移除一页。 |
| 新开的用户标签 | 新开/切页不创建新的可见聊天，不自动把所有正文塞进聊天；当前页身份及时更新。 | 自动把所有新页都当持续共享资料，会更快满额且难解释哪些页面参与回答。 |
| 助手工作页 | 自动归当前任务，可继续读取和操作；用浏览器卡表达，避免混成用户手选清单。 | 全部塞到同一共享列表，直观但和数量上限、关闭/撤销语义相互挤占。 |
| 来源图标 | 优先使用搜索服务已有的合法图标及站点缓存，统一安全兜底；如需补取，再使用有界缓存。 | 零新增请求，继续只用已打开站点缓存；缺图会较多。尚未改 UI。 |

现有 `page-icon.ts` 明确只复用浏览器已有图标，不为来源发新请求，所以未打开来源常退成灰地球；这是当前显示策略，不是模型没找到网站。不能随意引入第三方 favicon 服务，也不为拿图标主动打开每个来源。

## 近期参考与筛选

不仅看知名产品。通过公开 GitHub API核对：BrowserSkill最近push为12月5日、Bruse为12月1日、Nanobrowser为12月4日、Browser Hand为12月2日；Openbrowser最近push为9月29日，不能把“刚找到”说成“刚更新”。API元数据保存在[本轮 references](../../../../.artifacts/notice-closeout-20261206/references)。近期更新也不证明实现成熟。

- [BrowserSkill 人机协作](https://github.com/Tencent/BrowserSkill/blob/7dece6663da6ec7516ad2af7293d80b413b518ac/docs/shared-browser-control.zh-CN.md)：参考控制凭证与观察依据分离、人工输入之后重核、发送前守卫。已读对应 `control-authority.ts` 与 `action-guard.ts`：观察权限不自动等于输入权限，异步准备与真实派发分别校验。它的短暂安静后自动继续策略与用户认可的明确交还不同，不能直接照搬。
- [Bruse](https://github.com/padmk/bruse)：明确区分用户共享页与会话自有页，但其共享页对所有 agent session 开放，不能搬来替代 Aegis 的按聊天范围校验。
- [Browser Hand](https://github.com/verygoodplugins/browser-hand)：重点参考后台工作默认值与含弹窗、SPA等真实失败模式的测试思路；尚未运行它的扩展，不接受 README 的跨站成功或反检测宣传作为事实。
- [Nanobrowser](https://github.com/nanobrowser/nanobrowser)：纳入后续同浏览器任务对照候选；本轮只核对公开说明与活跃度，没有完整审计其权限分类与恢复实现。
- [Openbrowser 真实站点问题记录](https://github.com/dylansantwani/openbrowser)：参考把弹窗、新标签、原生对话框等结果明确返回；它会为输入主动前台化，和本产品后台不打扰目标不同，不能复制这个行为。
- [BrowserOS 实际问题](https://github.com/browseros-ai/BrowserOS/issues/2672)：用户报告后台页节流以及缺少显式展示能力。作为需要测试的线索，而非跨浏览器已证实的根因或已解决方案。
- [Muse 官方说明](https://www.meta.com/help/superintelligence/2124746764949121/)与再次阅读的2.1.30本地分发片段区分切页通知、显式接入、关闭、任务组。其远端聊天内核未知。
- [Google 官方帮助](https://support.google.com/chrome/answer/16283624?ai1hc=1)分别说明当前页、主动添加页和新聊天；满额后的细节不能凭文案推断成已知机制。

参考项目本轮均未安装或运行；没有替换Aegis执行器、引入其站点特例或关键词路由。
