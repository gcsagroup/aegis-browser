# Scroll 未应用分类独立复核（2026-11-26）

结论：在本次小范围内未发现阻塞。新错误码仅确认为已停止、未应用的 Scroll 结果；没有放宽一般 unknown、用户停止或退役后的读取合同。DS03／G41n2 第五题未触发新分支，不能作为真实模型命中该修复的证明。

## 源码与职责边界

- Native `assistant_page_actions.cc:1679,1854` 从实际 `ScrollToolRequest` 捕获 `is_scroll`；两个 scroll no-change 码还要求无 navigation，并保留任务存活、未进入用户控制、允许的任务状态、原文档活框架和主框架守卫。失配仍走原 Stop。动作派发已消费旧 ref，`not-applied` 不重放输入。
- 固定构建树 Actor `scroll_tool.cc:191` 在 Validate 阶段返回 `kScrollTargetNotUserScrollable`；`tool_executor.cc:172` 验证失败不进入 Execute。Aegis 当前 Scroll 固定使用 root sentinel 0，`tool_base.cc:627` 对该无节点目标先返回，不执行滚入视野。这支持当前 root Scroll 路径没有请求滚动副作用；不能推广成所有 Actor 验证失败都无副作用。
- `actions.ts:167` 只接受 scroll 操作的两个对应码作为 `not-applied`，仍校验 stopped、空 ref、无观察数据及精确文档身份；同码的 `unknown` 保持 unknown。`action-tools.ts:499` 复用既有 `recoverObservation`，一次新观察仍受共享集合、当前 scope、取消、能力与导航状态、文档身份和新 ref 检查约束，不自动重试动作。
- 新 Native 回归断言新码／inputStopped、零偏移和零 scroll 事件、请求仍存活、旧 ref 被拒绝；把同页扩为可滚动后，用新观察实际滚动成功。TS 回归另覆盖非 scroll 拒绝该分类、unknown 不被救活及 Host 一次观察且不重放。

## 独立读取的验证证据

证据目录均为仓库 `.artifacts/settings-repair-20261126/`：

- `scroll-no-change-red-tests.log`：22 项中 20 过、2 失败；失败恰为新增错误码 parser 和 Host fresh-observation 两项。
- `scroll-no-change-green-tests.log`：22/22；`scroll-no-change-related-tests.log`：45/45；均 0 fail／cancel／skip。
- `scroll-no-change-native-tests-02/` 三份 XML：`UnscrollableRootDoesNotRetireTheRequest`、`ScrollAtExtentDoesNotRetireTheRequest`、`SelectLiveOptionChangesAreNotAppliedAndNeverReplay` 均实际 run／completed、零 failures／errors／disabled，配套 exit 均为 0。
- `.artifacts/build/assistant-dev-20261126T134955084Z/receipt.json` 为 built，Native 编译入口退出 0。当前 overlay 和 Native 树的 cc／h／browsertest 三文件 SHA256 均等于 receipt wanted；DS03／G41n2 启动 manifest 的 chrome.exe、chrome.dll 和测试程序身份也与该 receipt 一致。receipt 自身 `testsExecuted:false`，测试通过依据是上述单独 XML／日志。

## 真实模型证据的限制

- `native-cucat-ds03/journals.json` 第五轮从 seq143 开始：seq149 observe、156 find、161 read，seq167 completed；没有 scroll，也没有新错误码。模型 context 为 `deepseek-v4.1-flash:1017`。
- `native-cucat-g41n2/journals.json` 第五轮从 seq137 开始：seq143 observe，seq151 completed；没有 scroll，也没有新错误码。模型 context 为 `gemma4:31b`。
- 因而本阶段可确认确定性的 Native／Host 回归已覆盖该分支，真实第五题只能证明各自日志中的收尾行为，不能认定模型自然命中新分支或扩大为完整任务验收。

本审查仅读取当前源码、固定 Actor 构建树和现存产物；没有修改产品、构建、启动模型或浏览器。唯一新增文件为本审查记录。
