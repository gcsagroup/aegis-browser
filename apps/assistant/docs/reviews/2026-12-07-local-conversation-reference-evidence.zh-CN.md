# 阶段 1a：共享资料可读，且不借用网页控制权

结论：同窗口只读资料链路已完成实现、独立审查和一组真实侧栏六轮验证；不是整个 ADR-030 或最终三遍验收通过。原生回归有三项退出清理失败，仍列为未关闭。

## 根因与实现

现代 conversation-view 请求原先只冻结显式跨窗引用，本地 pins 虽在 UI 显示共享，却没有进入该请求的只读来源集合。修复复用现有 reference-scope/reference-read；明确 v2 才增加同窗来源，旧 v1、未来未知版本不推断支持。Native 仍在读前、读后检查 Profile、窗口、view/stamp、活 RID、精确 pins/revision 和文档身份；没有把共享转换为 Actor/CU 授权。

独立审查又复现了两种准备所有权竞态：迟到的首次准备替换同 RID 的已成功赢家；某个等待取消结束其他调用已经接受的同一绑定。修复在异步准备出口重新仲裁，并区分创建者、当前绑定和已完整交付的准备资格。正式 Stop/end 与 Surface 撤销不受该资格保护。没有新建 DSH 运行状态机。

## 受控与原生证据

- 源码受控最终组合：`local-reference-final-suite.log`，63/63。包括实际构建 UI 的 textarea/Send 处理、官方 Host/Client、元信息回执、本地/跨窗资料及四种准备竞态。
- 独立竞态红测 0/4，修后原断言 4/4；正例资格、对象/token 身份、后续实际 read 均保留。详见独立方案审查。
- 定向 mutation：临时关闭 local v2 分支后正例按预期失败；恢复源码字节与哈希，记录在 `local-reference-mutation.json/log`。
- 标准原生构建 receipt：`.artifacts/build/assistant-dev-20261206T161842950Z/receipt.json`，`built`。前一个构建因测试 DictValue 链式表达式编译失败，修正后重新构建，没有将失败当通过。
- 原生 13 项中 10 项通过；新的真实 framed 同窗/跨窗 reference 正反例通过。其余三项业务断言未失败，但最终退出时 AX ghost=1，五秒真实清理等待和 Chromium 零泄漏断言失败。精确重跑这三项仍为同一退出失败。没有跳过、重置计数、扩大超时或记录成全绿；`local-reference-native-tests.log`、`local-reference-native-retry.log` 保存全部失败。

三项未关闭：ScopeAndProtocolCannotBorrowAnotherSurface、UserTabSelectionAndSourceClosureDoNotSelectAChat、LinkedReadUsesOnlyTheSharedDocumentInTheTargetWindow。这里仅确认失败点，尚不能由它直接推断生产退出一定泄漏，或断言是外部 UIA 导致。

## 真实侧栏六轮

固定上述二进制和已构建运行时，DeepSeek Flash low；实际 Native 挂载侧栏 textarea/Send，官方 Client 仅观察正式事件，没有 CU/CDP 注入 Aegis。执行 `free-b-16`：

1. 明确注入一次 HTTP401，真实侧栏保留失败提示；该轮不算真实模型成功。
2. 自然追问算式，真实 Flash 完成；旧失败红字消失。
3. 用户新开 GitHub，物理当前页未共享，聊天仍原 SID；提问原共享 Tea。模型实际调用 read_page/定位并取得该 tab 的正文，未调用网页控制/adopt_current，前台保持 GitHub。
4. 通过真实资料复选框撤销 Tea，下一轮普通追问仍完成。
5. 通过原复选框重新加入，新请求实际再次读取 Tea，仍不占用前台或 CU。
6. 真实切回 Tea，关闭精确标签并等待 Native 目录与 pins 确认移除；GitHub 保留，聊天不变。新话题算式继续完成，无旧错误。

5 次真实 Flash 完成，加 1 次显式故障；31 张整浏览器合成器截图，正式请求头全部 Flash/low。Native driver 自然退出 0，运行时前后哈希相同，临时凭据删除，凭据扫描 0。报告状态 `LOCAL_SHARED_REFERENCE_READ_WITHOUT_CU_AND_NEXT_TURN_VERIFIED`。截图范围包括浏览器主窗口，独立 OS 弹窗不在该合成器图内。

证据根：`.artifacts/user-acceptance-20261205/navigation/free-b-16/`。重点为 `report.json`、`local-reference-real.json`、`official-client-events.json`、`window-snapshots.json`、`browser-window-28.png`（当前 GitHub、资料 Tea、只读回答）和 `browser-window-31.png`（Tea 已关、下一轮继续）。

保留首两次 `free-b-14/15` 未完成报告：14 使用后台旧观察提交 active-page-only close，真实驱动拒绝；15 已先 select，但错误把 CloseWebContentsAt 的同步请求回执当最终关闭。最终控制器保留真实 accepted/dispatched，并另外等待同一 Native tab 与 pins 真正移除；未放宽产品断言。两次均已执行前五轮，不能重复计作两次完整验收。

DSH 观察 Client 在测试清理 abort 时有 control-stream AbortError 日志；运行中侧栏没有该错误，进程自然退出。保留原日志，不把清理日志当模型失败，也没有修改官方错误策略。

## 剩余边界

普通新标签归属、显式新聊种子、Surface/重启恢复、目录扩容、原跨窗真实验收、来源图标和灰字展示仍按 ADR-030 后续小阶段推进。尤其目前普通新页仍可能在后台生成多余正式会话；此组证明聊天显示稳定与原资料可读，没有把该旧机制误报成已修。
