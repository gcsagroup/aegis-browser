# 为什么模型没有截图、重新观察，却提前结束任务

日期：2026-12-01。状态：根因与候选方案研究，**未实施产品修复**。本轮读取当前代码、历史版本、原始日志和官方文档，运行受控机制测试；没有启动浏览器、调用真实模型、重编 Native、修改产品源码或安装包。

## 1. 结论

已确认至少有三段机制影响模型继续执行，不能只归因于模型不够灵活；解除这些限制后模型的实际恢复效果仍需实测：

1. **实际 Native 任务没有自主截图工具。** Playwright 的截图代码位于另一条启动路径，模型不能自行调用未注册的能力。
2. **部分错误先封旧输入，再由 Host 取消整轮或封住全部工具。** DSH 本身允许普通工具错误后继续模型决策；这条更宽的停止策略是产品自己加的。
3. **真 Stop 不仅结束 Actor，还结束当前逻辑请求。** 即使给模型重新观察的机会，当前同一请求也不能直接重新点击；完整恢复写操作还缺明确的执行段重建合同。

已证实普通同文档读取与旧写停止是两种权限：旧写关闭后，原读取授权仍有效时可以读；文档更换、撤共享、请求取消则拒绝。此前 ADR 把停止 ACK 当一切只读的前置，范围过宽，已纠正提案文字。

11/30 两次用户操作**最先为什么 unknown 仍未唯一锁定**。本轮查到实际旧版本中的加载判断缺陷及另一轮真实导航归属失败，但没有将不同进程的证据混成一次故障，也没有宣布旧问题已全部修复。

## 2. 逐个回答用户的问题

| 问题 | 当前证据支持的回答 |
| --- | --- |
| 为什么不交给模型？ | 部分路径在下一次模型请求之前已被 Host 截断；另一些路径只允许一次无工具终答。没有下一步或没有对应工具，就谈不上模型自由换办法 |
| 哪些该交给模型？ | 选择读取、局部查找、滚动、截图或其他已配置合法方法；结合新观察判断业务进展、选择后续提案 |
| 哪些不能由模型猜？ | 是否真的派发、是否停稳、目标属于哪个窗口／文档、用户授权是否仍在、文件是否落盘。这些由 Native／驱动提供事实和执行前检查 |
| Playwright 能截图，为什么不截图？ | 本批原始故障和最新相关复测走 Native；当时没有 PW 截图入口。不是已经给了工具而模型故意不用 |
| 为什么不重新观察？ | 对已证明未派发的若干错误，现有代码确实会提供新观察并让模型继续；unknown 则常使 Actor／请求退役。Actor 型 browser_observe 随旧写入口关闭，但普通正文读取可能仍合法，Host 却有时连它也封掉 |
| 为什么要提前结束？ | 11/14 为防止退役后反复调用已移除工具、误报任务完成、旧任务被插件消息唤醒而加的防线。目标合理，保护范围过宽，未充分区分单段执行、读取资格与整个用户目标 |
| 只加截图能解决吗？ | 可以补结构观察的盲区，但不能补导航归属、停止回执或同请求恢复写的合同；三者需要分别处理 |

模型自主性应存在于真实可用能力之内。不给它新观察却要求它变通不成立；让它用口头判断替代浏览器授权同样不成立。

## 3. 截图能力实际在哪里

Host 在启动时决定 Native、PW attach 或独立 PW launch；不是错误时由模型临时切换执行器。`open-preview.ps1` 默认只开启 Native stdio；PW 需部署 executable 或 Native 提供的 AI Control endpoint。相关 pref 默认关闭，模型设置页也没有 mode 选择。

本轮重新读了四份真实 journal 及其运行根：两份 11/30 用户会话、12/1 相关会话与最新 `final-dianping-v1`。它们没有 PW 调用、截图调用或工具图片结果，持久 Native 浏览器事实为 screenshot=false。零调用本身不足以证明没有目录；这里同时核了当时 Host 分流源码、系统消息和最新 harness 的 Native-only 启动开关。没有正在运行的 Aegis 可供本轮宣称“当前窗口模式”。

| 路线 | 模型看什么 | 当前截图／视觉能力 |
| --- | --- | --- |
| Native | APC 视口节点、正文、精确标签和动作回执 | 用户可框选上传；尚无模型自主取当前视口图片的工具 |
| PW attach | 当前任务共享 target 的 PW 快照和工具结果 | 可提供 screenshot；当前 attach 没开启 vision XY 目录 |
| 独立 PW launch | 独立浏览器工作区 | 有 screenshot；现有登记补丁开启 vision 并配套坐标证据约束，但不能等同用户正在浏览的 Native 路径 |

已排除两条容易误判的线索：当前 PW Host 的 readTools **包含** screenshot；实际已加载工具说明也**没有**禁止按图操作的旧句。后者来自项目已登记补丁，不能说成未修改上游版本天然如此，也不是本轮的新改动。

工具目录有截图仍不证明模型收到图片。当前正式模型须支持 image，图片须通过接纳、持久附件和下一轮输入；不支持时官方管线会返回诊断文字。PW 模式中 Native context 的 screenshot=false 与工作区截图能力还存在表达层次差异，可能值得后续同条件检查，**尚未证明它影响了真实模型选择**。

## 4. 一次 unknown 为什么扩大成任务结束

下图表示当前源码中会走 Stop 的一类失效路径，不是 11/30 两次原件的唯一已证实因果链。

```text
Native 动作／导航失效
  → Stop 先向旧调用回 unknown、inputStopped=false
  → 停 Actor、等待 renderer 屏障；显式 action-end 另有停止 ACK
  → Node 标记旧写 actionEnded，不再准许旧引用和输入
  → Host：无退役 readback 时 cancel 整轮
          有 readback 时读一次，然后全工具终答
  → 模型无法继续选择普通读取、搜索或其他仍有效能力
```

`inputStopped=false` 的初始回执与后续 ACK=true 可以同时存在。不能把前者当最终停止失败，更不能当网页没有发生效果。Native 内部 `kStoppedByUser` 也用于失效停止，不能据此告诉用户“是你主动停止的”。

源码落点：`native-client.ts:2093–2142`、`browser-context.ts:390–401,687–731`、`tool-turn-finalizer.ts:126–148`，以及 Native `assistant_page_actions.cc::Stop/Stopped`。历史引入 commit 为 `6f0e2aac43fc4ec5693a6270b79ba32e1a66272e`，防循环与取消原因的原始 diff 保存在 `host/original-retirement-policy.patch`。

### 普通读取并不依赖同一扇门

`NativeBrowserClient.readPage` 与 Native 普通 context/read 核读取 grant、文档、版本和真实目标，没有统一 Actor idle／StoppedFor 前置。特殊 read-retired-navigation 则确实要停止与导航 proof。这两条不能互相外推。

本轮新增探针使用**实际锁定 Node provider＋framed Native fixture**，没有真实浏览器或模型：

| 场景 | 实际结果 |
| --- | --- |
| unknown 填写，后续停止 ACK=true | 旧写关闭；原信号、同 RID、同文档普通读取成功 |
| unknown 填写，后续停止 ACK=false | 填写调用抛 Error；旧写仍关闭；同文档普通读取独立成功。没有把 Error 写成正常 unknown 返回 |
| 随后文档替换，刷新真实 fixture catalog | 拒绝旧文档读取；没有新增正文 RPC |
| 随后取消共享，走真实 share RPC 并刷新 | 拒绝读取；没有新增正文 RPC |
| 原请求 signal 取消 | 拒绝读取；没有新增正文 RPC |

每组 Native 输入请求只有 observe、fill，没有重新点击、重新填写或复活 Actor。页面可能仍在变化，读取只证明当时可见事实，不证明旧输入已停止或结果稳定。该探针不构成真实 Native 并发／模型恢复验收。

### 为什么只取消 Host 的 cancel 还不够

Native 正常导航已有 `NavigationStopped`：结束旧 Actor Task、清旧节点/ref/文档 token，保留逻辑请求与 task 许可。之后需要真实新文档、fresh document grant 和 fresh observation，才进入新的 Actor Task。

真 `Stop` 则另行通知 task_ending、撤本 RID 的 task-scope 许可、记录同 SID/RID 的停止标记；session-scope 许可不因此整体撤销，但这不足以绕过已停止 RID 的门。Node 的 actionEnded 也是不可逆门。当前没有对外的“同一逻辑请求新执行段”恢复协议。弱回调、Actor TaskId、新 ref 等原语可复用，但**不能把 unknown 直接改调 NavigationStopped、清 actionEnded 或伪造新用户消息／RID**。

## 5. 原始 unknown 的线索与尚缺证据

11/30 23:14、23:23 两轮批准后 44／36ms 即回 unknown，随后 8／5ms 由 Host hook 结束。它们不是等了 15 秒 Native 输入超时。原件没有首次 Stop 原因、Actor code、导航 ID、主/子 frame 加载状态及后续停止 ACK；当时启动禁日志且未开 page-actions VLOG，无法从模型请求日志补回这些事实。

本轮已找到：

- **与用户实测 receipt hash 一致的旧 Native 源码**：Enter 使用整个 WebContents::IsLoading 判断导航候选，子 frame 的加载可能误挡主文档交接。已有严格 Native red/green 原件证明机制：页面实际跳转，旧版 unknown，修正后 document-changed；当前已改看主 frame 的未提交导航。本轮只重读这些原件，未重跑，不能据此关闭真点评原题。
- **另一次真实点评 VLOG**：不同 PID 中出现 userGesture=0 → Invalidate → Stop，其他公开记录条件满足。这提示导航归属门仍需核，但不是前述两次用户操作的唯一根因证明。删除 userGesture 检查会把站点自主跳页误认成助手导航，不能直接采用。

下一次原题应沿既有 VLOG／Actor trace 对齐 RPC、RID、Actor TaskId、主 frame navID、派发状态、首次失效原因和停止 ACK；不用记录 Key、Cookie、输入全文或无界页面。先取得这条关联链，再决定修导航归属还是 Actor 输入路径。

## 6. 最小解决方向与实施顺序

以下是待实施审查的方案，不是已经放开的能力。

| 顺序 | 修改目标 | 复用现成能力与需要保留的边界 |
| --- | --- | --- |
| 1 | 修被误归 unknown 的正常导航／可证明未派发错误 | 先使用真实失败码、导航归属和已有正常 handoff；不要把所有 unknown 改成成功或 not-applied。已修的子 frame 加载问题用原题复测，不重复打补丁 |
| 2 | 保留仍合法的观察与模型下一步 | 沿每项现有 when/执行时验权保留普通读、准确标签/下载信息、独立资料能力。旧写照样封住；不把所有“非 CU 工具”当只读。无合法工具时也应研究一次诚实终答，而非静默硬中止 |
| 3 | 给 Native 模型补按需只读截图 | 复用现有 CopyFromSurface、PNG/分块/释放及 DSH attachment；另核本请求 source/document 的读取资格。不给任意 URL、未共享页面、人工 capture 的 NTP 例外或图片坐标点击权 |
| 4 | 真 unknown 后，能否继续新的输入 | 单独确定执行段与逻辑任务的原因/状态合同：旧输入结算、fresh 观察、真实目标与有效 task/session 许可、新 Actor 与旧回调隔离；用户 Stop／撤权的停止标记不可绕过。当前没有完整 seam，不能把“恢复只读”记为 CU 全恢复 |

截图不必先接第二个本地模型，也不必每步强制拍图。主模型具备视觉且工具真实可用时，由它选择是否取图；没有视觉能力时仍可使用其他真实可用信息，不能假装已看到图片。

### DSH 与图片管线不需要另造

当前 rc.1 已有普通工具错误 → 正式 tool/result → 下一模型步；不需要改它的循环、安装另一个 Runner 或升级 alpha 来恢复模型决策。latest 的工具 API 已不同，不能直接复制新文档。

原生图片工具可参考官方固定 rc.1 的 `tool-fs/read-image`：execute 中先 `ctx.attachments.saveImage`，返回受 schema 验证的 ref/metadata，再由纯同步 `output.render` 形成 ImageBlock。正式模型适配器有 toolResult 图片转换实现和测试；ImageBlock 某条旧注释只提 user，与实际实现不符，不能据此断言工具图片不支持。**这些官方测试本轮仅阅读，新增 Native 截图到下一真实模型输入仍必须另验。**

不能直接把 captureRegion 暴露给模型：它等待人工框选，授权依据也不同。保存附件不代表允许发布；copy、编码、存储前后都需检查取消、撤共享、真实文档和 surface 寿命，允许的规范化缩图还需按实际 ref 尺寸解释。

### 收口不能只改一处钩子

rc.1 在 pre-step 之前 resolve 工具。要一起核对 when、describe、pre-execute、同批后续输入、Native 资格与最终结算；不能把目录画成可用却实际无 callable，不能清完全部工具后再注入“请重新观察”。预算耗尽、用户 Stop、撤权、新消息接纳和旧 RID 迟回继续走官方 DSH／Native 边界。

## 7. 下一轮验证门槛

1. 受控 Host 红测：存在有效独立读资格的 unknown 后，新模型步能收到真实状态／可用工具；旧写仍拒。无读资格时不得伪造来源；搜索等能力按自身资格，而非名称推断。
2. 同一批两个输入，首个 unknown 后第二个不执行；目录生成后撤权／换文档、插话换目标、显式 Stop、旧 RID 迟回全部检验。
3. 新截图：真实 Native PNG → 持久 tool image → 下一模型请求；不支持图片、旧 Native 未协商、存储期间取消／换页均有负例，不以磁盘图片或 UI 预览代替。
4. 真 unknown 后新写的合同若实施，必须同时证明新 Actor 与旧调用隔离、旧 ref 失效、许可仍合法且未重复副作用；只让页面“能点”不够。
5. 最后真实 Aegis＋获准的 Ollama Flash low，用用户原话测“在大众点评搜榴莲飞饼”“打开第一家看看”，夹杂手动关弹窗、滚动、切页和换话题；另换真实站点。视觉场景须选择已确认支持图片的模型，不能拿纯文本模型测截图理解。复杂 CU 仍独立验收。

## 8. 本轮交付与可追溯性

- 当前产品策略测试 **4/4**；可纠正错误／一次只读收尾对照 **5/5**。运行的是与本轮九个关键源/测试文件 hash 匹配、完整性检查通过的 assistant-final；没有使用主目录 11/27 旧 dist。
- 开发目录的 agent-loop 虽标 rc.1，其文件 hash 与 runtime-version 声明补丁不一致；受测 assistant-final 则匹配。此差异不能当成已选冻结版本的故障原因，但下一轮实现／构建前须沿标准冻结依赖入口重新核对，不能直接拿开发目录旧输出测当前修改。本轮未重装依赖。
- 新独立读取探针 **5 个场景**均符合其限定断言；受控目录 **2/2**、capture 协议 **3/3**来自独立调查。都不算真实模型或 Native UI 验收。
- 当前源基线与结果：`.artifacts/cu-root-cause-20261201/host/`；模式证据：`vision/mode-and-vision-root-cause.zh-CN.md`；Native 原件：`native/native-root-cause-map.zh-CN.md`；官方 DSH 核对：`dsh/mechanism-review.zh-CN.md`。
- 官方依据：[DSH rc.1 工具错误合同](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/core/tools/README.md#summary)、[固定 agent-loop 生命周期](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/core/agent-loop/README.md#failure-and-cancellation)、[Playwright 可操作性](https://playwright.dev/docs/actionability)。外部实现和 issue 只解释机制，不证明本产品已修复。

本轮确认了能力为何缺席、恢复机会在哪被截断、只读与输入的真实边界，并列明完整恢复仍缺什么。没有把研究报告、受控测试或历史 red/green 写成整体修复通过。
