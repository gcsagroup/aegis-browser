# 12 月 3 日现场验收问题台账

范围：用户验收 v39 期间本轮连续反馈。每项单独关闭；源码修复、自动测试、原生浏览器验证、真实模型与用户验收分别记录。旧预览目录和用户 Profile 不原地覆盖，本轮候选另建目录。

| 编号 | 用户现象／要求 | 核查结论 | 当前进度／关闭条件 |
| --- | --- | --- | --- |
| A01 | 让助手打开 X，后来未共享，需要手动添加 | 已确认产品缺口：当前标签原本未共享；导航成功仍未加入。已有自动共享只覆盖任务新建标签。 | 已修当前页任务收尾共享，复用现有集合和撤权机制；Native 以同会话、同标签和精确导航 stamp 原子校验。自动回归、实际 Native 单叶通过；匹配新版本的真实 X 多轮仍待用户场景验收，不算网站全链已过。 |
| A02 | 开新标签再切回，短暂加载助手 | 再查确认此前只改加载文案，没有解决重复加载：释放最后官方引用会销毁会话；返回又冷读完整历史，还额外等归档元数据。 | 已复用 DSH 官方引用保留当前及最近两个 Native 会话；回到就绪会话同步恢复正文，不等待只读元数据。超过三会话、首次打开及断线失效仍正常重新读取。三项严格回归已过；同时补编辑／重试归档 await 边界和保留发送意图，完整新包真实多轮仍待结果。 |
| A03 | 切到其他应用再回来，出现“会话同步已中断”等错误，但任务本质正常 | 复现两条产品恢复缺陷：临时 HTTP 错误未按 DSH 载体错误交付；View 过期重建后目录尚未准备，follow 抢先到达被误拒绝 400。并发现 await 目录期间关闭 bridge 后仍可创建迟到 Peer。 | 已补载体分类、发布前目录就绪和关闭／撤权／并发再校验。恢复后必须继续收到新正式事件；403、session/not-found 保留真实失败。用户 11:03 录屏 FFmpeg 报 moov atom not found，尚不能证明其全部报错都来自这两条链。 |
| A04 | 搜索得到的图片先展示，后续正文被顶走，顺序不稳；文件也要考虑 | 正式工具结果可早于模型最终正文；原图库／文件页脚立即显示，改变视口。 | 已将工具交付图库／文件页脚延至该轮结束再展示，位于原正文节点之后；不重写普通 Markdown 的图文顺序。实际构建 UI + 官方 Host/Client 定点回归通过；图片像素、网站实际取图不属于该受控用例证明范围。 |
| A05 | 删除“已按插话请求停止原回答。已执行的操作不会撤回。” | 这是界面给插话终态额外生成的说明。 | 已删除该重复说明及无用翻译；保留正式中断、普通停止、真实错误和未确认操作事实。相关 57 项回归通过。 |
| A06 | 复制成功后一直显示勾 | 已确认组件没有成功反馈的自动复位计时，只在内容变化或显式 reset 后复位。 | 已增加 1.5 秒成功反馈复位；新点击先清旧计时。5 项原文件回归通过，覆盖内容变化、旧异步回执和失败；系统剪贴板由原实现负责，本次受控测试不冒充系统实测。 |
| A07 | 思考滑条配色、端点过外、卡片太高、轨道细 | 最新决定：灰→浅蓝→蓝→深蓝→紫，最高及以上保持紫色；保留 16px 旋钮、轻微光晕／阴影，轨道加粗 15%、两端包住刻度，卡片整体更紧凑。 | 已复用原生 range 完成样式；轨道 12→13.8px、端帽各延长 7px，真实拖动范围不动；收紧标题／上下间距。`slider-compact/` 有实际组件 Chromium 截图及原生拖动、键盘、双档与减少动画记录；实际 Chromium 控件回归 2/2。尚不代表用户已验收新包。 |
| A08 | 去掉二元卡片，统一拖动条；未识别强度则不显示，卡片不留空 | 按模型真实能力显示两档或多档；未知或仅一个可选值不出现拖动条。服务默认与明确关闭分开。 | 已移除旧开关卡片；最新R27两档文案为 Off／On，收起仅模型名，源码／构建与28项受控回归通过，尚未替换运行中v49。多档按目录。unknown／single 回归无虚构滑条或空详情卡、无生成请求。真实 Ollama 元数据：Flash off/low/high/max，OSS low/medium/high，GLM low/high/max；上下文依次 1,048,576／131,072／1,048,576。原 GLM 选 off 的实测是测试前置错误，失败保留，改用真实支持的 low。 |
| N01 | “操作网页”灰色 | 已确认正常门控：没有可读取共享页、正在运行、连接未就绪或会话不可用会置灰。本次与 A01 未共享一致。 | 不改成绕过授权；随 A01 验证共享完成后可用。 |
| N02 | 改错 Ollama Key 仍能获取模型列表 | 实测无 Key／错 Key／正确 Key 的目录均返回相同 26 项；实际错 Key 推理返回 401。产品实际发了修改后的 Key，没有偷用旧值。用户确认拒绝发生在创建／保存时。 | 当前不是保存鉴权缺陷；保持目录与实际模型权限分开，不把目录成功当凭据有效。 |
| N03 | glm-5.3 不支持图片？ | 官方模型资料区分 glm-5.3 文本模型与 glm-5.3-flash 多模态模型，本次拒绝合理。 | 不强行放行；视觉兜底仍由用户决定是否开启。 |

## A01 的可复核证据

- 真实会话 `d2cc957c-fe4d-4677-bbd7-d336248da569`：10:34:44 用户“帮我打开x？”，发问页 tab-2 未共享；10:34:49 `browser_navigate target=current` 回执 committed/shown、目标仍 tab-2；10:36:42 新问题时 tab-2 已可读取但未共享、sources=[]；后续手动共享才 ready。
- `.artifacts/current-navigation-sharing-20261203/session-audit.json` 保存限量派生事实，不保存 API Key。
- `current-sharing-red.tap`：原代码命中用户症状，`false !== true`。
- `compiled-regressions.tap`：第一轮 205/205；这是共享及相邻机制自动回归，不能代表本轮所有后续改动。
- `current-sharing-source-final.tap`：18/18；含手动撤销、同 URL／同文档 stamp 改变、停止、换输入、PDF 空文档、旧 Native、十页上限与失败分类。
- `native-sharing-check/receipt.json`：真正编译新 broker 后执行 Native 叶 `CurrentNavigationSharingRequiresTheExactCommitStamp`，1/1、exit0、未强杀。含真实导航、任务结束后按有效 stamp 共享、同 URL 同文档新 stamp 拒绝，不授予 CU。
- `plan-review.md`、`implementation-review.md`、`implementation-review-final.md`：独立审查；仅 current 候选时目录刷新失败的 P2 已由复审关闭。

## A03 的修复边界

官方 Host 继续负责正式任务和日志；官方 Client 负责会话跟随、游标与重连。本产品 HTTP 桥只保证载体分类及 View 就绪，不增加任务重试、第二份聊天状态或恢复队列。

- 临时 408/429/502/503/504 以及 View 过期使用已有 DSH carrier 标记；真实鉴权、协议或会话终态不改成临时错误。不重放 prompt、点击、取消等业务请求。
- 新 View 在官方 owner 可见目录初始化后才发布。只取得原 `session/list` 已允许的会话集合，不扩大网页阅读或 CU 授权；以后新建但未发现的 SID 仍拒绝。
- 目录 await 后重新检查请求取消、bridge 关闭、Native surface 撤销及 32 View 上限。已关闭服务不接受迟到结果创建 Peer。
- 初始 503/410 实验保留了“连接恢复但 Session 卡在 error”的红测；400 跟随竞态有实际时序。关闭 bridge 的正式编译红测为 `200 !== 503`，不是 TS 直跑的 Cordis 导出前置错误。
- 受控测试无模型请求，恢复后通过官方 rename 写入一条正式标题事件，必须在 Client eventSource 收到同 seq 且仅一次；仅显示 connected/open 不足以通过。

## 当前验证清单

本节路径均位于仓库 `.artifacts/current-navigation-sharing-20261203/`。同一用例在不同批次重复执行，不将各批数量相加为不同题数。

| 原件 | 实际验证范围 | 结果 |
| --- | --- | --- |
| `final-stage-regressions.tap` | 模型／强度暂存、DSH 分组搜索、图片换模型、官方 PiAi 二元请求、HTTP 载体、复制及附件顺序 | 82/82；在新增 bridge 退出保护前完成，退出保护另测 |
| `tab-return-and-picker.tap` | 独立对话 A→B→A、DSH 模型搜索原节点／IME | 2/2 |
| `notice-regression.tap` | 插话说明删除、多语言及既有终态 | 57/57 |
| `slider-render-check.json`、`slider-*.png` | 真正构建后的控件和 CSS；独立 Chromium 原生拖动到 2.83984375、未松手 0 次暂存、同一节点；键盘／两档／窄栏／减少动画 | 通过；不接用户浏览器或模型 |
| `real-sidebar-check/report.json`、`result.xml`、截图 | 隔离 Profile 的真实 Native 侧栏→空配置→设置→目录／取消／选择模型→保存／返回→真实 Ollama Flash 低思考回答→默认移除 | 1/1；exit0，34.2 秒为整套测试用时，非模型首响应；非 X／点评多轮网站验收 |
| `bridge-dispose-verified-final.tap` | 临时恢复后新正式事件交付、真实错误保留、目录初始化范围、并发上限、撤权和关闭 | 7/7；503／410 后新增正式事件同 seq 只收到一次，0 prompt／0 模型调用；含退出边界真红后的原断言绿测 |

当前真实原生测试使用 `.artifacts/build/assistant-dev-20261203T030919825Z/receipt.json` 对应新构建，Native 测试二进制 SHA-256 为 `8DBA1114D41D6EF3B5A8B8F1522FC2C6CB757E3F99ADFE0006A4F77CF209A1A6`。真实模型仅使用用户指定 `OLLAMA_API_KEY_2` 的 Ollama Flash 低思考，不使用个人 DeepSeek Key 或禁用模型。

真实模型这次运行发生在最终 bridge 退出保护补充前；退出保护只影响 await 期间服务被关闭的迟到结果，随后使用标准构建和 7 项受控回归验证，未重复消费云模型做同一正常连接题。

## 当前执行规则

本轮源码已按台账逐项修复并核验，退出回归 7/7，独立审查记录见 `implementation-review-final.md`、`final-effects-review.md`。用户运行的预览不被原地替换或关闭；交付新预览前必须单独核对版本。A01 的真实 X 多轮、A03 的用户切应用复现仍不能从受控绿测推断全部解决。正常服务行为、网站限制或未知现象不标为“已修复”，本台账不是整个助手最终验收结论。

## 再次逐项复核：切页机制与证据修正

下列原件仍在同一 artifact 目录。后续结果覆盖的是当前候选 v42，旧包、旧失败记录不删除。

- A02 机制：`tab-switch-mechanism-review.md`、`warm-tab-implementation-review.md`。官方引用保留上限为 3；不另建聊天状态副本，不增加任务重试或流并发额度。近期历史可立即显示；归档未知时禁止新发送、编辑、重试与附件入场，但允许编辑本地草稿，已知归档后输入禁用。
- `warm-tab-mechanism.tap`：3/3；归档 RPC 挂起仍显示同 SID 正式历史、另一窗口归档后不能新发、四会话往返与旧流慢取消下的有界复用。
- `archive-boundary-red-r3.tap` 中三项真实 `mutations=1` 反例；另一个 null-editor 属测试前置错误，不能混称产品复现。`archive-boundary-green-final.tap`：4/4，编辑／重试等待模型选择后，归档查询 pending 或已归档均不再派出变更，原草稿保留。
- `captured-send-red.tap`：2/2 真红，稳定复现“后台归档读取 pending／已归档被统一误报为同步损坏”。已将投递时的真实会话状态、已知归档与临时只读查询分开。用户手势已确认的原 A 发送不会被切页刷新误撤销；不代表已经被 Host 接纳。未知归档仍由 Host pre-step 阻止执行，不声称前后端接纳是新的原子事务。
- `captured-send-final-green.tap`：3/3，pending 时 A 原意图只发一次、已归档时 0 新生成且原稿保留；B 有正式历史与独立草稿。另含原先偶发失败的 late-A 用例，原断言未放宽。此前两个新用例误把没有发过消息的 B 当作历史列表条目，原失败保留；修正为 B 先有一次真实问答后再验证返回。
- `final-combination-regressions.tap`：9 个相关文件，135 项中 133 通过、2 项为上述新测试的 B 空历史前置错误；修正后目标 2 项及 late-A 单独 3/3。各批次不叠加为独立题数，不将这份原件写成整批 135/135。
- `known-unknown-final.tap`：3/3，未知／单一强度不显示滑条或空详情，已知模型切到未知能力不沿用旧强度；官方元数据到达后可恢复实际档位。`actual-model-capabilities.json` 保存三款实际配置的容量、视觉和档位，不含 Key。
- `slider-compact/slider-*.png`、`compact-slider-renderer.tap`：实际 Chromium 组件画面与 2/2 控件测试。卡片紧凑、轨道端帽与加粗已落到 v42；`final-build-identity.json` 核当前标准构建的 355 项生产输出与 v42 一致。

## 真实 Native 网站序列的失败分类

- r1 的 Flash／OSS 正式任务确已结束，但测试日志路径长 286／283 字符，Native Win32 枚举读不到子目录；`native-longpath-api-proof.json` 用相同 EXE manifest 验证普通路径失败、长路径前缀成功。仅缩短自有测试 Profile，不改产品路径或吞掉错误。GLM off 属计划选了实际没有提供的档位，后续用真实 low。
- r2 原件仍为 FAIL。已实际验证 GitHub／PowerToys、ResNet、X／B站前台打开与共享、相应正式答案和多模型请求；尚未执行到的步骤不能算通过。
- r2 又查明两处测试观测错误：DSH 只在 header initial/resume/change/series 时持久化请求头，不保证每轮重复；已接受新消息后草稿应清空，不能继续硬认旧 A 草稿。后续按同 SID 顺序折叠有效 header，按实际发送接纳更新草稿预期，未放宽目标 URL、CID、正文、模型／强度或正式终态断言。独审见 `native-r2-harness-effects-review.md`。
- r2 的 Flash 有真实前台→自有辅助窗口→原浏览器 PID 证据；另两组 OS 前台仍是 Codex，不能计为后台操作通过。后续仍保留真实 PID 门，不用内部 IsActive 冒充实际前台。
- r3 计划使用同一真实窗口的 27 步、14 个短用户问题；实际只执行到第 2 个问题后就按原硬门停止，结果为 FAIL，不能算完成了 14 轮。GitHub 已真正打开；下一句要求打开 PowerToys，首次模型请求前的正式网页快照已是 `scope-changed`，首个导航工具回执为 not-dispatched，后续工具退休导致 unknown tool，最终只取得公开正文，没有展示目标仓库。目标 URL／正式终态等断言未放宽。尚不能确认是动态页面换代、侧栏生命周期还是其他来源，未修改 Native 拒绝门。独立复核见 `native-combined-r3-navigation-review.md`。

## 本次核查的交付结论

六类反馈均已逐项核查、保留修复与验证原件；滑条和未知强度隐藏已经落到 v42，当前源码标准构建与该候选生产字节一致。但真实连续导航仍有未完成需求，故不宣布整体通过、不把当前候选作为已验收版本启动给用户。上述 FAIL 与未执行步骤仍是未关闭项，不能用前几批绿测覆盖。

## 连续导航首因取证（r4）

`native-navigation-probe-r4/evidence/stderr.log` 在同一真实窗口记录第二个 RID：14:48:40.816 绑定成功，侧栏可见、SID／selection／实际标签／source stamp 正确，无在途 RPC 或忙碌 Actor；14:48:40.940 GitHub 发起同 URL、同文档、无用户手势、非历史遍历的脚本导航，尚未派发的导航租约被 `source-navigation` 撤销；14:48:42.847 第一次调用即被拒。原生诊断仅含 RID 与状态布尔值，不含正文、URL、凭据或 token。

这证实了“新请求已拥有导航权限，但未有首次成功操作时被无关脚本更新误撤销”的 Native 缺口。不是侧栏隐藏、跨 SID、Actor 占用，也不能将任务正式结束当作目标仓库已经展示。r4 仍是失败原件。

修前独审：`native-navigation-idle-script-plan-review.md`。方案复用现有 start／commit 两次 owner 校验及 stamp 旋转，只为未派发请求保留浏览器导航 token，不增加正文或 CU 授权，不复活停止／撤权后的请求。原有同文档 read-grant 保留策略本来就存在，不将此次修复描述成新增读取授权或全部撤销读取。

新增原生正例 `FreshNavigationSurvivesSameUrlScriptBeforeFirstDispatch`：fresh bind 后先连续两次同 URL 脚本更新，再用原 token 实际导航到目标页，不重新绑定；须 committed／shown、当前标签 URL 正确且 CU 仍未授权。旧 `kUnowned` 案例实际已经成功 bind，故“无前次 commit”不是“无导航权限”；其同 URL 场景改为上述正例，另保留 fresh 不同 URL 脚本必须拒绝的反例。红／绿及真实网站重跑结果待后续补证，不提前记为修复通过。

### 修复与实测结果

- `fresh-lease-red-r2/result.xml`：修前新正例 1/1 失败，实际为 `not-dispatched`。更早的 `fresh-lease-red` 把两个 browser tests 放在一个 `single-process-tests` 进程，第二项触发 Chromium 启动合同断言；该原件保留，不用于红绿判据。
- 修复只改 `CanRetainOwnedSourceScript`：提取共同 owner／无在途操作检查，新增未派发、无候选／commit／CU 导航的分支，物理 Actor 仍须无或 idle。原 settled／pending／CU 交接机制未新增重试或授权。独立实现审查为 `fresh-lease-implementation-review-b.md`，临时探针已删除。
- `fresh-lease-js-boundaries.tap`：162/162，导航、共享、前置校验及历史证据；`context-unknown-final.tap`：2/2，官方统计切 SID／停止／断线／冷恢复。两批范围不同，不冒充整产品验收。
- `fresh-lease-green-suite`：69 项执行，67 通过、2 失败。新增首次导航正例及 fresh 不同 URL／用户手势／历史／撤权反例均通过。两红为 `SameSessionSelectionABABeforeBindRejectsOldSnapshot` 和 `SelectionABACannotReviveCreatedTargetLease`；没有报告功能断言失败，但退出阶段 `WaitForWindowsAccessibilityReferences` 超时及最终 ghost-count 非零，不能计整项通过。
- `native-aba-visible-r1` 单项非 headless 仍失败，退出 ghost=2；因此不能解释成 headless 特有问题。`native-ax-ghost-mechanism-review.md` 区分 UIA／MSAA 与内部 COM 引用；实际持有者尚未定位，不认定为外部环境。
- 候选 `20261203-v44`：31,854 文件相较 v42 只替换 `browser/chrome.dll`；生产输出与 pinned 依赖保持一致，密钥扫描无匹配。打包不等于验收通过，未替换用户 Profile。
- `native-navigation-replay-r5`：原文 5 问、全部 6 步业务和正文／CID／目标 URL／共享硬门通过，GitHub→PowerToys 实际开页成功，后续用途及两次数学回答正确；但 GTest 最终退出 ghost=53，`run.json.passed=false`。不得把 grader 的业务 PASS 写成整条运行通过。
- `native-combined-sites-models-r6`：实际完成 11/27 步、7/14 问后，切页位置发生 `EXCEPTION_ACCESS_VIOLATION`，没有最终 XML；业务已做的步骤不能代替其余未执行项。两次真实前台切换另有硬门失败，也未放宽。测试自身的裸指针／多次就绪查询以及产品生命周期均待取证区分，不能先归为产品或测试问题。

### 后续分类与用户接手（v44）

- r6 崩溃已用匹配 EXE 反汇编定位到测试第 334 行：第二次 `ReadyApp` 返回值未经检查即传 `EvalJs`。测试补 WeakPtr 与存在性硬断言，同时核 SID 和精确草稿；没有修改生产运行逻辑。独审与匹配字节见 `r6-crash-effects-review.md`、`r6-crash-disassembly.txt`。
- `native-combined-sites-models-r7`：全部 27 步、14 问执行完成；三款 Ollama 模型、强度、导航、共享、正式正文及标签往返均通过原断言，无崩溃/退出 ghost 断言；但第 4 步 Windows 真实前台检查失败，整体仍 FAIL。另两次切出/切回有真实 PID 证明。不能用其余通过项覆盖该失败。
- 无障碍退出诊断 `native-aba-cleanup-off-r1` 与 `...on-r1` 同一二进制均通过且断开前 ghost 已是 0；该次无法重现旧残留，不能宣称诊断 API 修复了问题。原失败不删除。该可选探针仅在测试程序中，未进入 v44 产品。
- `native-custombot-typo-r8`：首导航正式 dispatched/committed/shown 到 `CustmoBot`，Flash 自行读取公开资料并再导航到 `CustomBot`。原测试要求最终仍在拼错路径而提前停，属于不合理验收前提，原 FAIL 保留。独审 `native-perturbation-inventory.md` 与 seq15/16、31/32 的 `r8-navigation-receipt-proof.json`。
- `native-custombot-typo-r9`：新计划保留原错 URL 首次正式派发硬门（从实际 journal 对齐 callId/result，而非只信模型文字），允许自主纠错；后续正确路径、主页路径、共享、同 SID、6 问全完成、21 和全文渲染等断言不变。该次真正整条 PASS，exit0、GTest0失败。R28重读原journal：同一问seq15/16实际派发错路径且导航committed，seq31/32自主纠正到正确仓库并committed；不称Native unknown自救，也不把导航已提交或模型所说404当作独立HTTP状态证明。
- `native-dead-site-next-turn-r10`：故意错误的 `.invalid` 域名后追问，再打开 GitHub、算术、PowerToys 与用途，6 问完整 PASS，exit0/GTest0失败。同 SID 未被错误地址污染。R28已重读原journal精确分类：seq15/16的导航回执是dispatched／navigation.error／presentation.shown，Native记录errorDocument=true；并非unknown。后续seq44/45、70/71确实导航committed，6个独立RID均正式completed；因此只证明明确导航错误后的恢复。
- `native-github-deep-cu-r10`：到 package.json 的第二问未实际开页，按原硬门 FAIL，未执行其余深入问题。正式 capture 显示第二问 `status=unavailable, preparationError=scope-changed, pageActions=false, pageRead=false`；模型说没有网页操作权限有该轮事实依据，不能先归咎于模型。需要继续查清准备阶段为什么丢范围；不能靠给模型强制命令或公开抓取正文冒充实际点击。
- 新 `browser-retirement-recovery-host` 受控跨轮回归曾有测试前件错误，`unknown-next-turn-regression-r2.tap` 原红保留；独审又指出 fixture 开关不能代表真实 stop ACK，已移除该假设。最终 `unknown-owner-proof.tap` 为 11/11：旧 unknown/错误后下一轮普通聊天、新 RID 导航（仅已获 stop ACK 分支）、手动导航后的新 URL/精确当前 document/sourceStamp 和不重放旧 fill；各 RID 使用独立 token。它仍是受控 Host/Client/Native 通道，不能称真实 LLM/CU 全链验收。
- `native-perturbation-inventory.md/json` 只读盘点 12 个真实 Native 扰动叶，尚未在此轮执行，不标 PASS。滚轮探索叶未限定首状态，焦点叶不含 OS PID，不能扩大结论。证书/连接拒绝及关页新建后的真实完整跨轮仍待补。
- 用户要求接手测试后，通过标准 launcher 启动 `20261203-v44`，实际主进程 PID 49852、runtime 为同版 `assistant`，保留 `AegisPilot/Internal`。身份原件 `v44-user-launch-receipt.json`，明确 `acceptanceComplete=false`。手工测试期间停止 GUI/抢焦点测试，只继续后台分析。

### 初始侧栏误报“查看标签页结果未确认”（v45）

用户反馈后，按当前试用 Profile 的正式日志对齐工具调用与投影：同一 SID 的 seq16 为原生 `browser_tabs`、参数 `{}`，seq17 为 `isError:false` 的合法目录数组。v44 实际投影将它判成非只读且 unknown，产生了用户看到的警告；不是用户已启动的网页修改操作失败。

原生目录工具始终只读，前端却保留了旧 workspace 工具 `action=list` 的判断，同时未识别原生数组回执。修复只统一这个显示边界：原生 `browser_tabs` 归为只读；完整、类型合法的目录数组归为成功。工具实际错误仍为失败，缺失或畸形回执仍 unknown，真实修改操作的 unknown 提醒继续保留，不放宽网页权限或重试执行。

- `startup-tabs-facts.json` 与 `startup-tabs-fixed-facts.json`：同 SID／seq 的修前误报和修后投影对照，不复制聊天正文或凭据。
- `tab-catalog-red.tap` 保留修前两项真红；`tab-catalog-integration.tap` 为 93/93，覆盖目录、真实 unknown 写操作、旧 workspace 工具、转录顺序与前端执行展示；标准构建通过。
- `startup-tabs-projection-postfix-review.md/json` 为独立源码与证据复审。修复进入独立 v45 载荷，仅更新两个生产 JS 与试用说明，Native 9 项与 v44 相同。没有原地替换用户运行的 v44。

### 内网试用 EXE 的交付边界

用户明确要求可双击安装的 EXE，采用本机已验证签名的 Inno Setup 6 编译，源码为 `apps/assistant/installer/aegis-pilot.iss`。安装到当前用户程序目录，快捷方式使用自带 Node／助手／服务所需的启动脚本，Profile 外置于 `AegisPilot/Internal`；不捆绑 Key、个人 Profile、会话或模型权重。

原始载荷 31,854 个文件、1,169,504,877 字节，完整扫描后冻结。生成 EXE 368,229,381 字节；其未签名，不将编译器的有效签名冒称安装器已签名。

安装验证失败原件保留：r1 的生成 EXE 继承了工作树 Low Mandatory Label，未进入 Inno 安装流程。只将生成 EXE 的发行元数据设为 Medium，SHA 不变，不更改整个工作树或系统策略。r2 的真实安装与全部载荷哈希已通过，后因验证脚本错误预期 `/GROUP` 能覆盖隐藏的分组页而失败。Inno 官方文档明确此参数会被忽略；修正为核对实际产品固定组的精确快捷方式目标、参数与工作目录，不修改安装器或放宽这些断言。

后续从保留的 r2 已核验安装继续，入口绑定确切 EXE、编译／stage／实际 manifest SHA、临时根目录和注册表。最终 `v45-install-validation.json` 的八阶段全部通过，进程 exit0：实际安装、初装全部载荷哈希、精确快捷方式、Windows PowerShell 5.1、包内 Host／离线 MCP、无界面浏览器、同版重装与完整哈希再核、实际卸载且保留外置数据及未托管文件。卸载逐项检查全部 manifest 成员已移除，不只检查浏览器 EXE。测试使用独立 Profile、不调用 LLM、不启动可见窗口，静默安装显式禁止关闭其他应用。当前验证开始时未观察到 v44 父进程，不能据此声称检查了原 PID 的持续存活。

交付：`C:\Users\admin\Downloads\Aegis-Internal-20261203-v45-Setup.exe`，351.2 MiB，SHA-256 为 `b78518d8387aae050b8755c1a1b2480a4c20469e5b7e3a8c7a485d7bc7735711`；同目录提供 `.sha256`。`v45-final-delivery-receipt.json` 将交付副本绑定到实际安装验证的同一 EXE，检查单链接／非 reparse、Medium 元数据及字节不变。编译收据保留当时待安装验证状态，由最终收据补充实际结果，不回写历史原件。

源码独审、安装器构建、隔离安装验证和用户实际侧栏验收是不同结论；本次 EXE 面向小范围内网试用，不将仍未关闭的复杂 CU 问题改记为通过。

### 准备失败与截图能力事实的继续核查（私有 v46）

用户交付后恢复目标，并明确结束手工验收、允许独立窗口复测。本节源码与私有 v46 不替换已经交付的 v45 EXE 或当前安装版。

`deep-cu-preparation-facts.json` 对齐 r10 GitHub 精确 SID/RID 和正式 seq27：`scope-changed` 已发生于网页资料准备阶段；当轮实际只有两次公开抓取，没有 CU 输入 unknown 回执。前后 URL／共享不变不证明中间没有文档或范围变化，Native 具体失败分支仍未确定。独审见 `deep-cu-preparation-independent-review.md`。

已证实独立问题：该回执 `sources=[]` 却写 `screenshot=true`；截图执行必须先匹配本轮已捕获来源，不能从这个标记推断有视觉自救。最终修复仅让正式 screenshot 事实与非空来源身份相交，原 Native 目录 eligibility、逐来源执行检查和授权均保留。来源身份合法但正文为空的 canvas 正例仍可截图。

- 初始拟按晚到上下文过滤工具目录，实际造成 `screenshot-identity-integration.tap` 51/64、13 项合法截图回归失败。已查明官方 DSH 在产品 pre-step 准备资料前固定工具 admission/schema，未发现准备后同步重建 schema/toolSet 的公开扩展点。撤回目录门，不增加第二个准备缓存或修改官方包；失败原件保留，不能称该隐藏方案已通过。
- 重新限定为准确能力事实后，`screenshot-receipt-red.tap` 两项在原 payload 的正式 `true !== false` 断言真红；标准构建与 `screenshot-receipt-final-integration.tap` 为 64/64，0 跳过。受控模型故意用缺失来源调用早期目录中的截图工具，正式拒绝、0 capture、无图；同 SID 下一 fresh RID 提供完整来源后 capture/release 各一次并返回正式合成图像结果。空正文、retired 合法只读及撤权均通过。不是实际 Native 像素或视觉准确率验收。
- `preparation-boundary-measurements.json` 是实际编译 Client 加 framed fixture 的六组分辨实验：稳定准备一次读，单 stale／同文档同 URL 更新在原 grant 下两读后恢复，双 stale 或新来源变化保留明确缺失事实；六组后续 fresh RID 均读到精确当前 document/body、0 输入。首次未宣告 actionReply 的控制数据单独保留，不当成当前 Native 协议证明。

为追查 r10 根因，增加默认关闭的 Client 准备 observer 与 Profile 绑定、128 KiB 双限额文件 sink；只记录固定阶段／码、严格 UUID、attempt、版本数字与计数。`read-and-refresh` 明确包含远程读取和读后刷新，不能把此处失败直接称为 Native 读错。仅 prepare 显式携带探针作用域，其他内部捕获不产生冒名记录；不 await observer、不增 Native RPC、不输出 URL／正文／凭据或 stdout 协议帧。

独审实测发现初版 flush 超时返回后队列仍在写，原测量保留。最终区分 checkpoint flush 与最终 close：close 立即拒新事实，250ms 后丢未开始的文件操作；在途 OS 调用仍为 best effort，不承诺硬退出上限。真实子进程持住第一 append，close 到期后释放，精确检查只有一行写入、后继和新事实均未启动。

`preparation-diagnostics-final-integration.tap` 为 54/54、exit0，含稳定／单双 stale、source-changed 与用户取消分辨、observer 同步抛错／异步拒绝隔离、日志脱敏／限额／写失败、compiled main 的环境消费／observer接入／stdout空／关闭移除 ready。此前 52/53 的新测试错误使用 gate 后的 `requests` 计数，改核真正已发出的 framed `packets`，仍精确要求只读一次，原失败保留。独审见 `native-preparation-diagnostics-final-review.md`。

私有 v46：31,858 文件，manifest `616e1fcd43ef5277f06186ee2e0fa3214f2b0fad3588004d0ede0da4bd1c6802`。实际只变更 NativeClient js/d.ts、Host browser-context.js、server main.js，新增两个诊断模块各 js/d.ts；Native 9 项未变。模型凭据扫描无匹配，独立 Windows PowerShell 5.1 启动检查通过。真实 GitHub 和扰动测试结果待对应运行原件，不从上述受控通过推断根因已修或整体已验收。

### 独立窗口继续复测：GitHub 与原生扰动

运行原件均在 `.artifacts/current-navigation-sharing-20261203/`，既有 v45 安装版和用户 Profile 未替换。

| 检查 | 实际结果 | 解释与剩余边界 |
| --- | --- | --- |
| GitHub 深入多轮 r11 | 第三问在 30 秒外层 RunLoop 超时，exit1，原件保留 | 原生 helper 内部允许 150 秒，但 runner 配成 30 秒；不是已证实的产品模型超时。独审同意只把测试外层改为 180 秒，内部 150 秒和进程 480 秒均不变 |
| GitHub 深入多轮 r12 | 8 问、9 步真实 Native 侧栏／Ollama Flash low 完成；1 叶、0 失败、125.7 秒；前后完整载荷身份校验通过 | 原问题和全部业务断言保留，真实打开 package.json、配置文件、技能文件，回首页并回答算术；正式回答与界面全文、SID、实际页与共享逐项核对。不是所有网站／复杂 CU 已通过 |
| r12 第七问准备日志 | 同一 RID 先 ready 165ms，后续重新准备才连续两次 read-and-refresh stale；下一新 RID ready 28ms | 第七问整体任务仍完成，不能将内部失效直接算成用户需求失败，也不能把它等同 r10 第二问初始准备失败。RPC、响应校验与读后目录刷新仍需分辨 |
| 原生扰动 r11 | 12 叶中 10 通过、2 失败、0 跳过；无真实模型调用 | 用户按下后链接 mousedown 计数为 0，后续导航未发生；独立 B 滚动／背景 A 填写的主要断言成立，但背景 A 双动画帧采样超时且之后 B 失焦。两项都未抹除为环境问题 |
| 三段准备诊断 | 标准构建及原组合 54/54；额外诊断文件补测 13/13 | 新阶段是 native-read／read-response-validate／post-read-metadata-refresh，只更新局部探针，不改请求、授权或重试。54 与 13 有重叠，不相加冒充 67 项独立检查 |

额外分支首次为 12/13：测试错把“读后目录三次 stale，随后现有 prepare 一次同 grant 重试恢复”期望为最终 scope-changed。已按实际源码更正为完整两条阶段事实、恢复正文、精确两次读取、revision 相同、零网页输入；原红保留，未改生产逻辑。此前口头暂归因“缓存跳过刷新”不成立，以本次时序为准。

原生测试修订只替换背景页双 requestAnimationFrame 采样为双 MessageChannel posted task，保留 Stop ACK／旧 ref 拒绝／权限／输入计数／最终 B 焦点全部硬门，并新增 ACK 后立即焦点断言。鼠标项只加当前几何和真实 trusted target 诊断，诊断之后再次硬查输入仍在进行，原先提前 Move、首键后 Press 的刺激不变。方案与实际差异均已独审；相应原生增量构建、三叶重跑尚待最终原件，不宣称问题修好。

后续实际原件：

- canonical 收据 `assistant-dev-20261203T093839867Z/receipt.json` 构建完成。仅测试二进制变为 `6f524f3de3a219ed6e2ee93f3af0c05de7603f7a11ccaf8fde744ea0049fd177`，9 项浏览器产品产物逐项与旧收据相同，chrome 目标 no work。
- r13 三叶重跑为 2 通过、1 失败：同页滚轮和独立 B 滚轮均通过；ACK 后立即焦点及最终焦点硬门均保留。鼠标仍链接 down 计数 0，随后导航超时。原 r11 失败没有删除。
- launcher 合成 XML 丢弃 RecordProperty；r15 使用同二进制、同 30 秒及原刺激直接运行单个失败鼠标叶，保存原始 GTest XML。这改变 launcher 包装及显式私有 Profile 语义，不冒称所有条件完全相同。脚本自行换算出的 client 113,81 命中链接，但它不是实际输入坐标证明。
- r17 同叶增加 Chromium 现成私有 input trace，没有重建或改生产代码。实际 browser MouseDown 的 ForwardMouseEvent 为 90.4,47.4；同 PID/TID 的路由范围内为 InputEventSentBlocking，随后 MouseDown ACK 为 NOT_CONSUMED，没有对应 InputEventFiltered。实际 widget 点与脚本算出的 CSS 点不一致，尚缺完整缩放／视口映射，不能直接当成同一坐标空间比较，也不能继续宣称真实输入已命中链接。本次 paint-holding 过滤假说不获支持。DOM 未记录对应链接 down、用户导航仍失败；继续核实，未改刺激凑通过。trace 仅留私有原件，不称公开脱敏文件。
- 私有 v47 的 31,858 文件、1,169,514,337 字节，manifest `7e457f002303bdde50e08c23cd115d22cf9705d574ac71ad9a546809ef0d5663`；相对 v46 只变更三个准备阶段产物及预期 build-info。实体、359 项生产 freeze、9 项 Native 及 32 项 Medium 元数据已独审，正式启动入口 CheckOnly 通过。没有替换交付 EXE。
- r14 没有发出模型请求：新测试 Profile 漏建 deployment.json，Native 路径校验在启动前拒绝；180 秒外层最终失败。保留原件，归为测试准备错误。r16 在另一个全新 Profile 通过同 v47 正式 launcher CheckOnly 生成配置，并给 runner 增加配置文件存在的前置门，没有放宽模型、页面或终态断言。
- r16 是实际产品复现：完成打开仓库的第一问，第二问 package.json 未打开，仍停在仓库首页；两问正式终态都是 completed，但页面业务断言失败，后续六问未执行。第二问的两次失败已明确细分为 **native-read / stale-document**（485／587ms），sourceRevision=currentRevision=3、grantRevision=4、sharedPages=1；不是响应字段校验，也不是读后目录刷新。不能用 r12 的一轮成功抹除这次失败。下一步受控核查同文档同 URL 脚本更新与在途读取失效的关系，当前未将该假说写成根因或开始修改产品策略。

GitHub 通用 grader 的状态名包含 app-switch，但此组计划没有 background 步骤，不从名称补算切应用验收。

### 原生读取取消的分支确认（r19 / r20 / r21）

- r18 首次把两个 BrowserTest 叶放在同一个直接进程，第二叶在测试正文前触发官方单例检查；这是测试包装错误，原件保留。r19 改为每叶一个进程、独立 Profile，原断言不变，两叶各 1/1 通过：从未开启 CU 的初始读取，同文档同 URL 的脚本更新会取消在途 APC；原 revision 的读取授权仍有效，释放旧回调不覆盖结果，下一次实际读取成功。它证明机制可复现，不反推 r16 当时必然发生了同一事件。
- 增加默认关闭的 Native VLOG 分支探针，生产取消／授权／重试逻辑未改变。只记录固定分支、布尔值及经过 UUID 校验的 RPC/RID，不记录 URL、正文或凭据；整份 Chromium stderr 仍为私有诊断。r21 的默认关闭／开启稳定读取／开启脚本取消三叶各 1/1，分别精确为 0／4／5 条探针；实际二进制、收据与产品 Native 文件前后校验通过。
- r20 使用 canonical 新 Native 诊断构建与冻结 v47 assistant/Node，8 问、9 步真实 GitHub 业务断言全部通过，Native 1/1，110.9 秒；运行前后完整 v47 载荷及实际执行 Native 文件身份校验通过。没有执行 v47 包内旧浏览器，也没有替换已交付安装包。
- r20 第七问首次准备 ready；导航后同 RID 的两次重新读取由两条精确 RPC 证明：`begin → invalidate → finish-upstream(stale)`；same-document、script-route、read-route-matches、read-grant-preserved、target-hit 均为 true，linked/created/retired 等均 false。正式日志随后变为 scope-changed。该机制的取消已被直接关联；r16 第二问缺少当时 Native 探针，仍不能补算为相同根因已确证。
- 重要边界：第七问只使用独立 browser_navigate，任务实际成功；Host 对 primaryNavigation 本来就刻意关闭旧 CU，即使正文准备成功也如此。因此不能把它的 pageActions=false 整体当成缺陷，更不能为了恢复观察而取消这条限制。下一修复方案只考虑初始、未操作、原授权严格仍有效的读取取消，不自动重放动作，也不复活退役输入。

独审：`r19-initial-read-control-result-review.md`、`r20-native-read-root-boundary-review.md`；实际关联：`r20-native-read-correlation.json`。当前阶段尚未实现观察来源恢复，不将新增探针和成功样本写成产品根因已经修复。

### 初始读取失败后的观察来源恢复（源码与受控链路已验）

方案先独审后实现，不改 Native 取消、授权协议或 DSH 执行循环，不增加读取重试。仅初始未进入 CU／导航、没有已捕获 documents 的请求，在现有第二次同 grant 的普通 Native 读取仍失败时保留局部原异常证明；不依赖诊断开关或网页关键词。冻结原完整共享 tabIds/documents、sourceRevision 和 sharingVersion，通过现有 Native pins(expectedRevision) 的只核验分支确认原授权仍有效；服务在既有串行队列内做前后核对，不 refresh、renew 或建立新 grant。撤权、新文档、停止、surface 关闭、已成功 capture、退役／创建／跨窗／选区等路径不复活旧操作。

成功复核后只提供 `observationSources` 四字段身份，正文 `sources=[]`、没有捕获时间或正文引用，状态仍为正文 unavailable。Host 的 Observe／截图／find/read 统一使用普通目标身份解析；CU 继续正式批准和新 Observe/ref，补读继续要求真实内容引用，primaryNavigation 的禁 CU 门保持。正文与历史保留仍只从真实 sources 取文本。

- `initial-observation-red.tap`：原逻辑把两次同 grant 读取取消归为 scope-changed，新增回归真红；不是用放宽断言得到通过。
- r1 组合仅原诊断测试仍预期 scope-changed 一项失败；保留原尝试／阶段／读取次数断言，改按新语义要求 read-interrupted、精确身份和空正文。r2 149/149，包含实际构建侧栏、framed Native、官方 Host/Client、原截图与导航退役等；不是实际 Chromium 网站或真实 LLM 验收。
- r3 新测试首次因 `assert.throws` 参数重载类型错误未完成构建，没有测试通过成绩；仅修测试调用，原日志保留。
- r4 为 72/73：新身份截图／release 撤销、补读真实 ref、多页原子及 unsupported 完整 pins、严格核验排队／await 范围撤销、关闭 surface 后新窗口恢复均通过。历史重编辑失败是实质漏接：原快照拣字段遗漏 observationSources，留下 read-interrupted 码后 child 校验拒绝。生产者只补一行元数据传递，历史工具能力仍关闭，不以新 RID 接续旧授权。
- `client-unread-notice-red.log` 另证前端旧校验不识别新合法事实。补严格四字段验证，缺正文只标缺正文；畸形身份、重复 ID、userinfo、非 HTTP(S)、跨窗混用仍拒绝。不新增错误安抚文案或改布局。
- 最终标准构建 r5 与交叉组合 75/75；r6 最终 bundle 的侧栏定向 1/1，含“不得出现记录无法识别”硬断言。75 与先前149重叠，不能相加为独立总数。独审已核实际源码／原件，准入私有 v48 stage 和后续隔离真实测试，未准入用户发布。

私有载荷计划相对 v47 仅 15 个编译输出和 canonical 最新诊断 Native 收据中实际有变化的产品文件；冻结 9 个 TS、15 个输出、构建日志及收据 SHA，完整复制／哈希／凭据与私有路径扫描，旧安装版和用户 Profile 不改。尚待实际 stage、真实原8问和错地址／顺序／切应用变体的结果，不能据受控绿灯将 r16 或整个 CU 记为已关闭。

### 同事试用：在 X 查询时“本轮已停止”（独立待查）

同事截图没有最终结果；用户补充其不希望助手改动当前界面，同时也在手动操作网页。当前 Host 对精确 RID 的 Native onActionInterrupted 调用 agent.cancel(user)，前端会显示“本轮已停止”；该机制与描述吻合，但该次导出日志尚待提供，未认定本次具体原因，也未将其并入初始正文读取缺陷。

已查 Meta 官方 Muse 文档和用户新截图：Chrome 工作标签组限制、侧栏工作页预览、单独控制当前标签入口及用户接管是可借鉴的交互方向。相关事实、现有中断边界、待审产品方案记在 `colleague-stop-and-muse-boundary.md`。不凭截图推断其内部工具实现，不把用户手动接管改成继续抢输入，也不隐藏任务未完成。

### 私有 v48 实际 stage 与真实多轮结果（r23）

前文“计划 stage／待真实测试”为当时状态，现追加实际结果，不改写失败历史。

- v48 stage 完成，31,858 文件／1,169,528,858 字节，manifest SHA256 `6523ed9162b51a826ae7957d493c3c41f28a97f663e646d86a35c4b3d43df10d`。相对 v47 为15项编译输出、chrome.dll及预期构建元数据；完整复制与哈希扫描、32项可执行文件 Medium 元数据检查已完成，独审另核56项关键字节。仍为私有载荷，不覆盖已交付 v45 安装包或用户 Profile。
- r23 使用 canonical `assistant-dev-20261203T103302936Z/receipt.json` 的 Native 测试二进制／产品文件，配冻结 v48 assistant/Node，运行前后都校验实体。原8问9步：Native 1/1、55项 grader 检查通过、205.7秒。实际打开 package.json、ModelPicker.tsx、server/skills.ts，后两者已独立核对原始返回正文，不只看模型描述。
- 错地址／换顺序／切应用变体：8问9步均执行，正式8轮 completed，但 Native 与自动验收仍失败1项——操作系统前台切换。旧失败保留，未算通过。退出 helper 后逻辑 Browser IsActive=true，但 Win32 前台 PID 是 Codex 的 ChatGPT.exe，未回到该 Native PID；归因尚未确定。源码的开始／结束焦点等待不对称是测试机制疑点，不能据此直接免除产品责任。
- 此变体的乘法回答在2秒内已正式完成，helper 约99秒后才写前台 marker；因此这一组**没有证明模型生成期间切应用稳定**，长时间属于测试等待，不能算模型推理耗时。
- 技能先问变体只打开 SKILL.md，模型明确承认还未找到加载实现。虽然 URL `/blob/` 门通过，业务仍是部分完成，不能把粗粒度页面断言当作“找到加载代码”。不为该题改提示词或强制工具顺序。
- 错地址 CustomBott 确实被浏览器尝试，正式 Native 元数据标题为 `Page not found · GitHub · GitHub`，随后模型自主纠正至 CustomBot。没有该错误 URL 的 HTTP 状态码原件，不称“HTTP 404 已验收”。
- 两组正式 context 中 read-interrupted 与 observationSources 均为0；出现的连续双 stale 都在独立导航之后，属于本修复刻意排除的分支。因此 r23 不能证明新初始读取恢复已通过真实闭环，也不能证明它失败。下一步 R24 在测试层控制两次实际 APC 取消，保留原话、真实 Native／Host／模型，直接验证此缺口。

原件与独审：`v48-stage-receipt.json`、`v48-native-metadata.json`、`r23-final-result-independent-review.md/json`、`r23-typo-navigation-evidence-review.md`。仍未关闭：初始恢复真实闭环、原鼠标刺激、切应用前台硬门、同事接管日志定位。

### Muse 实际体验的可确认范围

用户授权在 Chrome 体验后，使用独立旁聊进行公开文档查询。已观察到：Muse 在自己的有色标签组打开工作页，侧栏展示页面预览和进度；原用户页面保留。我在组外新开 Example Domain 并实际滚动，它仍继续在自己的工作页处理；也能切到实际工作页观看。

“观看”与“接管后继续”的结论分开：一次点击工作页时正逢任务完成，不能从短暂/残留的无障碍暂停节点证明稳定接管；后一次继续核验被 Windows CU 的 URL 识别策略中止，未证明交还控制成功，也不能算 Muse 产品失败。未修改 Aegis 的控制协议或接管策略，同事导出记录仍待提供。

### R24：补初始读取恢复的确定触发（进行中）

仅改测试层：复用 Chromium NoResponseAIPageContentAgent 与原 HeldReal holder，保持原 APC options/真实 Renderer body/真实 Native responder。两次实际 Renderer 返回时，测试先保留 responder，对同一物理文档发出保持 history.state 和完整 URL 的 replaceState；Native 实际处理 commit 后才交还原回调。第二次 binder 在第一次取消前安装，防止 Node 既有一次重试漏过；没有修改产品重试、权限或模型工具顺序。

独审发现并已修正测试清理缺口：官方 helper 的 Mojo Remote 属于 holder，提前销毁即会丢真实回包；只用 WeakPtr 并不够。当前先禁用扰动 hook，保留 holder／Remote，在从构造时起同一个绝对20秒期限内有界等待真实回包，未等到则明确失败。真实模型 ask 的150秒也从 Send 前计时，不给扰动暗加预算。

首个 canonical build `assistant-dev-20261203T125025793Z` 已失败：4条均为新增 inc 中复杂构造、析构及非空 virtual 的 inline 风格错误，没有跑测试。仅将三方法体原样移到类外，未关闭检查或改行为，已重新独审；第二次按该 failed receipt 与原只读 Native 输入续构建。当前尚待新收据与四个独立进程的无模型原件，不将计划或静态准入记为通过。

四叶 runner 精确核 Native9 路径／字节、测试 EXE、两源文件、唯一 XML classname/name、0失败/跳过、自然退出，以及原90秒内管道关闭；未关闭时停止下一叶，避免叠加窗口。原用户安装版、冻结 v47/v48、用户 Profile 和 Chrome 都未修改。实际方案、生命周期修复与首次构建失败见 `initial-read-live-control-implementation-r24-independent-review.md/json`。

R24 实际追加：第二次 canonical `assistant-dev-20261203T125813404Z/receipt.json` 已 built，SHA `8ffc99f8e80cdd7e236d0dd24aa1cd10f7f9cab10f6f328b5e5f83e2427a09a8`；测试 EXE `8d25832d191058ae321ab4145b00403e3418a38a038da6e9f0b39f0848489ce3`。chrome 目标 no work，Native9 与103302936Z逐项完全相同，仅测试产物改变。

四叶独立进程均已自然退出0、精确1 test／0 failure/error/skip、输出管道完成、前后身份门通过：stable 2059ms、script 2186ms、double 2028ms、cleanup 2071ms；原件在 `native-initial-{stable,script,double,cleanup}-r24/`，合并表 `native-initial-controls-summary-r24.json`。连续两次取消必须是空结果 stale，真实 APC 迟回仍交还，旧 grant／permission不变，下一新RID真实读可用；清理叶在实际请求持有后关hook，必须收到非空真实正文。以上仅为 Native／Renderer 受控机制，尚未让真实 Host＋Ollama 走通新fallback，不将4/4补算为真实用户场景已修复。

### R25：同事带图发送与第二次获取模型报错

用户新增两张截图和两份Markdown导出。图1为带图DS Pro显示MODEL_SELECTION_UNCONFIRMED；图2最终明确为名称留空再次点获取模型，本人也不能稳定复现。导出没有该未接收请求的正式RID/HTTP/Native trace，成功带图聊天不能反证这次错误；当前先保留具体事件原因未确认。

可确认的产品时序缺口：Client确认模型10秒即拒绝原send，但Host可选metadata自身允许15秒，且尚有其他确认环节。受控UI＋真实Host/Client把selectModel请求延至10.2秒送达，真实复现同样Unconfirmed，附件上传／图片admission未执行。`r25-model-image-confirmation-red.tap` 1test/1fail原件保留；这不是已在同事电脑上重建那次网络原因，也不是实际运行了慢Ollama metadata的证据。

经独审后仅改Client等待政策：10秒中立软提示，30秒放弃本次send；30不是Host端到端上限。仍须官方回执与精确投影确认，不释放未知pending/retainer、不重放配置或迟到发送。正常finish、硬截止、已有错误和dispose清理两只反馈timer与软提示，避免它遮住图片错误。Host、Native、metadata和图片admission未修改。

阶段验证：标准构建通过；新增10.2秒带图复现已绿，并硬查正式`session/attachment-invalid/LOCAL_VISION_DISABLED`、推理0次、正式用户消息／turn start=0、图片与原稿仍在。组合五文件55/55，含早传输错误退掉两timer却保留未知事务、生命周期、表单和本地化。整model-picker-app首轮37项为36通过1失败：唯一是原tier用例仍在10.2秒期待错误。已仅将该用例迁至10秒软／30秒硬，保留高档、迟到0生成、原稿及显式重发一次所有断言；最终重建／定向结果待追加，不能把当前整文件写成全绿。

DS Pro能力单独只读取证：本机官方Ollama `/api/show` 返回200、1132ms，`deepseek-v4-pro:0813` capabilities只有completion/tools/thinking，无vision。没有调用Pro推理、没有使用个人DS Key；此机器的声明不能倒推同事那次已经进入图片拒绝阶段。

空名称调查：Host discover和Native载体都没有名称必填门，创建/保存才须名称。使用API_KEY_2、隔离临时数据根真实调用官方Host/Ollama目录：空名连续两次均26模型（3126/2944ms），有名连续两次均26模型（2714/2907ms），revision/provider数量未变，无推理和保存。实际Native设置HTML/TS的JSDOM表单也验证了空名重复获取26项、创建禁用／required有效、0 test/save请求、没有伪造超时。仍未复现图2的第二次超时，不把空名当根因或擅自将真实超时改成名称错误；这两层验证不是完整Native设置页验收。

原件：`r25-model-feedback-plan-independent-review.md/json`、`r25-ollama-discovery-comparison.json`、`r25-dspro-model-metadata.json`、`r25-feedback-form-combination.tap`及整文件首轮TAP。用户明确优先修缺陷；Muse仅保留已体验的边界与官方文档，后续研究不作为当前收口前置。

R25最终受控补证：标准入口 `r25-model-errors-final-build.log` 构建退出0；迁移tier的 `r25-tier-timeout-final.tap` 独立1/1、0失败/跳过，32998.5652ms。实际dist的50秒测试预算／10秒软提示／30秒发送硬截止以及高档、迟到0生成、原稿、saves=1和显式发送一次均由独审复核。产品两源在首轮37项和本次定向间不变，SHA为 model-picker.ts `96a79165f726666317d242f77bc5fe19f4b378524e4fc763e9f55bcb68e0f65d`、ui-messages.ts `fe700427193d777f71bc574a497bb7b077bef78953bd28936b5334cbb4280fd9`。原37/36/1、55/55和定向1/1分别保留，不相加或改写旧红。

第一位独审结论为 `SOURCE_AND_CONTROLLED_VALIDATION_ACCEPTABLE_NATIVE_AND_INCIDENT_NOT_ESTABLISHED`；第二位独立审查进行中。尚未更新用户安装版，尚未完成真实Aegis窗口的本次图片／模型确认场景验收；图2同事当次超时原因仍缺原始请求证据。R24初始读取恢复的真实Native＋Host＋模型对照、原鼠标及切应用失败亦继续列为待验，没有被R25覆盖关闭。

### R25追加：第二轮审查发现的编辑／重答 Stop 缺口

第二位独审已完成，发现冻结v48同样存在的既有问题：编辑或重答正在等待模型设置确认时，界面提供Stop，但官方Host此时idle；cancel ACK只取消当时已有工作，不能取消稍后才收到的新编辑／重答HTTP。真实Host已经处理模型选择、仅扣住Client ACK，点Stop并等真实取消ACK，再松开模型ACK，两种操作均多发一次mutation。`r25-edit-retry-stop-red.tap`精确2/2失败（1!=0），原件保留。这不是同事带图请求的事件根因证明。

修复只让本视图已有的编辑／重答活跃命令持有自己的AbortController；复用waitForAbort取消本地等待，不回滚或重放模型事务。编辑Map与重答活跃Map分别拥有controller，Stop／dispose中止未发送意图；幂等actionId记录不携带可复用的controller。transport在等View之后、发fetch之前再查取消；fetch只用原视图lifetime，不让本地准备取消丢弃已经发出的写回执。finally按controller／attempt对象身份清理，官方持久输入的既有接受门保持。

验证过程有一个测试自身的问题，也保留：`r25-edit-retry-stop-green.tap`首轮1/2，Edit在按钮尚未enabled时点击，随后编辑器为null；没有执行到修复断言。补等待真实可点击控件后，标准入口重建成功，最终整文件`r25-model-picker-stop-combination-full.tap`39/39、0失败/跳过（221351ms）。包含原两项Stop回归、保持编辑稿／composer草稿、晚确认不自动发送、之后明确编辑／重答一次仍成功、图片拒绝及切换、归档和多视图。`r25-http-transport-stop-combination-full.tap`38/38、0失败/跳过（76942ms），其中新增6项精确验证View等待取消不影响兄弟、最后await取消不下发、已发HTTP不因准备取消丢回执；单独6/6原件保留，不重复相加。

真实Native配置复核：复用已链接的canonical测试EXE（125813404Z收据）和当前repo构建JS，不重编或改冻结预览。`native-settings-r25-summary.json`两项各1/1、0失败/跳过、自然退出0、输出管道完成、Native9／两源／runtime关键文件前后身份一致，10254/9882ms。实际侧栏→设置创建／收起→公共目录再次获取→无效Key真实AUTH且无写入→原生取消→回同SID同草稿→旧路由正式回答OK均走通。服务为受控loopback，不是Ollama云服务、真实断网或同事事故重建；不覆盖空名称的那次超时，也不冒充Native带图确认延迟测试。未触碰用户安装版、现有Profile、Chrome或冻结v47/v48。

方案与实际差异已分别独审，第二位实施审查原件为`r25-edit-retry-stop-plan-independent-review.md/json`、`r25-edit-retry-stop-implementation-review.md/json`；完整结果和另一位最终复审另行附证。所有旧红、测试setup失败、未完成R24真实模型／鼠标／切应用项继续保留，不能称整个助手已全部验收。

R25最后补证：两个独立实施／证据审查均无新增生产阻断，报告为`r25-edit-retry-stop-final-evidence-review.md/json`和`r25-edit-retry-stop-second-implementation-review.md/json`。审查指出原Stop测试只等到cancel回包，没有解码其ok；已只加强测试、未再改生产代码，显式断言HTTP成功且官方result.ok===true后才释放模型确认。标准重建退出0，`r25-edit-retry-stop-accepted-ack.tap`定向2/2、0失败/跳过，7138ms；39项整文件原件仍独立保留，不冒称加强后的整文件又全跑。相邻`r25-regeneration-stop-combination.tap`完整7/7、0失败/跳过，18629ms，含旧HTTP回执迟到不能解锁新attempt、拒绝后恢复、停止pending和冷恢复等实际Host/Client组合。上述都不是Native Stop race的动态验证。

空名称进一步真实Native＋Ollama补证：现有`MANUAL_ConfigureRealModelFromSidebar`完整入口，使用API_KEY_2、独立空Profile、当前repo构建JS，1/1、0失败/跳过、自然退出0、输出管道结束、前后Native9与runtime身份门通过，37110ms。真正名称空白时首次点击获取→Renderer Escape取消→再次点击获取→取消→再获取合并并验证名称仍空，官方实际目录26项；填名称后保存、重新编辑／存储Key再次获取、同SID同草稿恢复、主回答正式记录`deepseek-v4.1-flash:1017/low`，直至删除默认服务后空状态可配置均通过。文件为`native-settings-r25-real-ollama-summary.json`及`native-settings-r25-MANUAL_ConfigureRealModelFromSidebar/`原XML/stdout/stderr；连接最小探测与主回答分开，64-token连接验证的思考由adapter metadata决定，不能把其冒称主轮低档。该原生实测仍未复现同事图2超时；没有因未复现而收紧名称门、替换真实超时为名称错误或放宽断言。

最终仍缺：同事失败请求的原始trace；真实Native窗口下带图慢模型确认的原场景；R24初始观察fallback的Native＋Host＋真实模型对照；原鼠标／切应用失败项。本轮源码与受控验证可分项收口，安装版尚未更新，整体目标继续开放。

### R24真实链路追加：原题对照已运行，观察消费者仍未触发

经`r24-real-chain-admission-review.md/json`准入，实际运行冻结v47/v48助手＋同一个125813404Z测试EXE和原Native9，各使用本轮新建的独立Profile、canonical launcher CheckOnly及API_KEY_2的Flash低思考。两组均为7steps/6asks，保留用户原话，读取时用原Renderer APC制造两次同URL、同物理文档的真实脚本取消，不改正文、提示或工具顺序。

| 项目 | v47基线 | v48候选 |
| --- | --- | --- |
| GTest／自然退出 | 1/1，exit0，0跳过 | 1/1，exit0，0跳过 |
| 6轮原业务／完整正式回答渲染／同SID／真实页面 | 全部通过，44门 | 全部通过，44门 |
| 两次APC回调及原grant/source、Native唯一RPC有序取消 | 确认 | 确认 |
| 初始正式context | scope-changed，sources空，无观察身份，三能力false | read-interrupted，sources空，原tab/doc/URL身份及读取／操作能力保留 |
| 新恢复事实分支 | 按严格旧行为门确认缺失 | 5项硬门全部通过 |
| 对发布身份调用真实browser_observe | 未触发 | 未触发 |
| 专属grader | 原exit1保留，baselineConfirmed=true | 原exit1保留，branchPass=true、consumerPass=false |

不能由此说“旧版任务做不到”：基线模型主动用Firecrawl读取真实raw package，再在同标签browser_navigate到实际文件；候选则只用browser_navigate并获得新文档正文。两种均完成原需求，均不是Native点击证明。后续算术、配置文件和回首页继续工作，这只覆盖本组读取中断后的请求，不代替全部unknown扰动验收。基线独审为`r24-baseline-result-review.md/json`；原件分别在`native-github-initial-read-v47-r24/`与`native-github-initial-read-v48-r24/`。单进程含后续判分的elapsed分别87067/121218ms；Node日志、Native VLOG及正式seq/RID已对齐，全部payload/Native9/计划/oracle前后身份门通过。

R26计划只补缺失消费者：另新自然题要求点开GitHub main菜单，不教模型调用观察工具。测试层添加可选只读UI前后见证，保留R24原题及所有红/绿，不改产品或冻结payload；真实Observe未触发仍按覆盖不足记录，不强迫路径或改判产品失败。原鼠标刺激的DOM命中和切应用失败继续未关闭。

### R26结果与v49交用户验收（停止扩题）

实际canonical测试构建145602948Z通过，仅CXX/LINK测试EXE，浏览器Native9与125813404Z逐字节一致。新的自然题6轮业务44门全绿，真实Native＋Host＋Ollama已走通两次原grant读取取消→正式read-interrupted身份→browser_observe返回同source/doc/url且inputStopped=true→点击实际main按钮，后续算术／查文件／回首页继续。核心专属grader为PASS_CONTROLLED_REAL_NATIVE_HOST_MODEL；总体wrapper仍红，原件不改。

附加UI红的分类：GitHub同id `ref-picker-repos-header-ref-selector` 的ariaExpanded确false→true、同物理页同URL、可见dialog `Select a branch`实际包含Branches/main/default；但网页没有aria-controls。测试强制其非空导致一条红；另一popup关联门又把空字符串split成['']配空popup.id，出现错误真值。这两处均属测试oracle缺陷，不能据此称整个新例全绿，也不应修产品或再逼模型换工具过测。独审`r26-recovered-controls-result-independent-review.md/json`已确认。用户明确催收口，因此停止扩题，保留红及分类。

v49已按有限交付审准入生成：基于冻结v48，359项生产输出精确只有8项改变（4个R25生产源的编译结果、声明及esbuild元数据）；Native9、依赖、图片/文件/读取恢复等既有代码未再变更。31,858文件／1,169,531,858字节，全量复制哈希、已知凭据／生产者私有路径扫描、nlink/私有状态排除通过；32个可执行文件Medium核验且字节不变。manifest `853444f9f9b84bc1c6de83400b075847ea7f18b914e9971285bd56e4de30b458`。原件`v49-stage-receipt.json`、`v49-native-metadata.json`、`v49-closeout-stage-independent-review.md/json`。

启动到新的专属验收Profile `AegisPreviewProfiles/20261203-v49-acceptance`，不改原用户Profile或安装版。实际Ollama目录26模型已配置，默认Flash低思考；同Profile canonical CheckOnly通过，真实进程PID45472来自`AegisPreview/20261203-v49/browser/chrome.exe`，身份收据`v49-user-launch-receipt.json`。已用Sky确认唯一v49窗口并点开助手侧栏；最后一次就绪读取因Windows CU无法可靠识别浏览器URL而被策略终止，未继续CU或绕过限制，因此不能称最终侧栏内容已自动验过。用户开始验收期间，后续仅后台只读／轻量工作，不抢焦点、不关窗口、不做GUI或重型构建；整体目标继续开放，未宣称所有历史项完成。

### R27：两档思考文案与收起显示

用户最终选择 Off／On。前端只对目录明确提供 off、medium 两项的模型使用该文案，收起按钮只显示模型名，并清空隐藏的状态文字；low/high 等真实强度组合继续显示档位。统一分类由 reasoning-control 提供，model-picker 复用；没有改服务声明、effort ID、Host 或发送事务。

标准构建成功。`r27-binary-control-locale.tap` 16/16；`r27-binary-picker-combination.tap` 10/10；`r27-binary-running-choices.tap` 2/2，均0失败／跳过。覆盖 Off→On→Off 实际 ID、连续拖动、未识别能力隐藏、多档切两档、冷恢复、多视图、停止／插话后的发送、编辑／重答停止及晚确认。均为受控模型的实际 Host／Client 与 JSDOM UI；没有使用云推理或重启用户窗口，不能记为新改动的真实 Native 窗口验收。

独审发现原迟到目录测试新增打开菜单会触发获取目录，可能掩盖“选模自动刷新”的硬门。已将 catalogs>=3 的等待和原断言置于额外点击之前，再用真实展开 Off／On 端点验证元数据保留；旧目录释放后仍须端点不丢、只生成一次。最终标准重建成功，`r27-binary-directory-strengthened.tap` 单独1/1、0失败／跳过（4658ms），不重复加进28项。产品源码在初次构建后未再改变。v49冻结包和验收Profile均未替换，本次显示修改尚未进入正在运行的窗口；历史未关闭项没有被本次展示检查覆盖。

独立审查最终为 APPROVE_SCOPED_PRESENTATION_CHANGE，无剩余阻断；实际两源、编译结果与测试原件已对照，报告 r27-binary-ui-independent-review.md/json。
