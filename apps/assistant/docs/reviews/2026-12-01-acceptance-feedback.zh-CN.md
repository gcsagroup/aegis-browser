# 12 月 1 日侧栏验收反馈台账

来源：用户本轮截图、10.5 秒录屏，以及旧验收 Profile `ollama-thinking-20261201` 的三份真实 DSH 日志。证据索引在 `.artifacts/acceptance-feedback-20261201/`。下表区分界面修复、机制缺陷与能力缺口，不将工具调用成功或模型正常结束视作需求完成。

后续阶段：旧写退役后的合法观察延续与 Native 只读视口截图已完成定向验证，见[专项验收记录](2026-12-01-cu-recovery-native-screenshot.zh-CN.md)。该能力不等于视觉坐标点击、浏览器顶栏控制或本地视觉兜底模型；本页保留此前阶段的原始结果。

| 项目 | 已核实事实 | 处置与当前验证 |
| --- | --- | --- |
| 发送一瞬间显示“正在发送” | `app.ts` admission 状态直接写此文案；受控延迟正常发送请求可稳定复现 | 已删除文案，保留发送禁用和正式接纳围栏；受控回归及真实 Aegis/Ollama Flash 低思考复测已通过 |
| 单页共享长标题/网址和灰底 | 单页与多页使用两种呈现；单页将 title/URL 放到 chip 且常驻灰底 | 已统一为“正在分享 1 个标签页”，去掉灰底；真实目标名称仍在悬浮及移除按钮可访问名称中，移除仍指向正确标签；受控与真实界面均已验证 |
| 编辑后不共享、切页反复加载 | 编辑请求经官方 fork 后直接 followup，随后才做 Native openHistory；Host 又按 editOrigin 固定使用历史资料。openHistory 只移动当前标签，且不为新分支共享当前页，其他任务标签仍可绑定父会话 | 已将精确 Native 整组交接、当前请求绑定放在官方 Inbox 接纳前；旧操作权限不迁移。关页、切走回返、换文档、PDF 同 URL 重载等 9 项边界回归通过。真实 Aegis 中两 PDF 与起点 3 页共享，编辑旧问题后 4 次切页均保留 child CID、共享和无可见加载层，之后追问正常 |
| 助手打开页面的自动共享滞后 | 当前设计将任务创建来源、只读共享、CU 操作授权分开；自动共享在真实停止 ACK 后提交，不等于创建即共享。需连同分支绑定验证，不提前共享掩盖问题 | 真实模型打开两篇 PDF 后，进入下一句前已共享 3 页；编辑后共享集合随分支完整迁移，未使用提前共享绕过停止 ACK。尚不声称每个新页创建瞬间即可读 |
| PDF 不能下载 | 真实 seq173“帮我下载”只调用 create_file，生成 curl 命令 txt；没有 PDF 下载动作 | 已实现独立浏览器下载，复用 Profile DownloadManager 与准确 GUID。原生实际文件、pending 文档拒旧资源、下载后 CU 保留均已验证；`native-commands-v5` 真实 Aegis/Ollama Flash 低思考两篇 PDF 落地，跨轮准确状态 complete，不依赖 PDF DOM |
| 后续不能关闭标签 | 旧工具只在当前 RID 创建了工作标签且 CU 可用时出现。修正首步目录后，实测另发现把泛离开事件 handler 误报成需要确认，正常 PDF 被拒 | 已改为同 SID 助手任务页批量批准，标准 Chrome 关闭处理离开事件；明确区分 close-requested/closed，原 source 关前封写、最后处理，保留页与窗口不关。源页关闭后的元数据/GUID只读独立于写租约。`native-commands-v5` 真实两 PDF 关闭、保留窗口和编辑 CID、后续 19 均通过；新增真实离开确认取消测试的间歇 AX 退出引用仍单列，不抹去失败 |
| 大众点评 | 14:29 旧轮两次回车派发前 foreground-required，另有 observation-required；11/30 还有已实际出结果但回执未知的不同失败。不能混为已证实的反爬 | 保留前台输入防线与最少布尔诊断。v11/final v4 真站匿名 6 轮稳定、正常退出；当前搜索实际重定向 account 登录页，未拿到店铺列表，换话题 19 正常。没有触发旧的登录后 Enter，故该项仍未验收，不能以 6 个 completed 计搜店成功 |

编辑输入的原始 source **有历史 `aegisBrowserReceipt`**；缺少的是当轮实时 `messagePage` 和新 Native 请求绑定，不能写成完全没有 receipt。录像的“正在准备助手”是 Web 客户端切换会话时的整页加载态；当前证据不支持“每个标签都新建原生侧栏”。

编辑段证据：`branch-native-framed-v5.log` 9/9；`edit-boundaries-v1.log` 24/24；`native-edit-v3/report.json` 真实 Aegis/Ollama 3 轮、5 项界面/切页检查、0 未捕获异常、正常退出。原生构建身份为 `assistant-dev-20261201T072953560Z`。下载/关页阶段的 `commands-boundaries-v1.log` 为真实 Host/Client、协议夹具与界面 24/24，不是原生下载/关页效果验收。

真实测试的两次前置失败均保留：v1 漏给测试 DNS 白名单加入 arxiv.org，v2 把已隐藏的加载层 DOM 文案误当成可见闪屏；修正测试设置/可见性观测后，原“两个实际 PDF、3 共享、同 CID、无可见加载层”断言保持。元数据 unit 误挂 BrowserTestSuite 的 Mojo 初始化失败未计通过；已移入正式 InProcessBrowserTest 待运行。

独立方案与实现审查保留在同一工件目录。下载与关闭各自报告实际效果，不能套用导航的 committed/shown 回执。用户于本轮补充“所有标签关闭会退出 Aegis”：助手批量关页本阶段保留最后一页，整窗退出不混入普通关页。

## 下载、关页阶段的实测补充

- 原生核心五项已通过（`native-commands-v4.log`）：整组元数据发布与销毁边界、批准批次按原目标返回且保留窗口、主文档正在导航时不下载旧资源、DownloadManager 的实际文件和 GUID 完成状态。另 `native-cu-download-v3.log` 确认下载后同一真实 CU 请求仍可填写。它们是原生行为测试，不是模型业务验收。
- `native-commands-v2/report.json`：真实 Aegis、Ollama Flash 低思考，在编辑与切页组合后，确实下载了两篇 arXiv PDF，分别 4,963,538 和 1,315,763 字节，已核 PDF 文件头；同轮状态查询确认 complete。之后新一轮查询和关页却报 unknown tool，故整个组合仍未通过。窗口正常退出、未强杀，不能把下载成功扩大成所有业务通过。
- 新发现一：共享 PDF 不在正文 sources 中，模型缺少当前标签标题和地址。新增只读元数据投影，复用 Native service 当前 catalog，交 DSH 正式 runtime-context 持久化，不伪造正文、不赋予操作许可。刷新失败保持未知；成功 prepare 可恢复。独审发现 captureContext 首刷新漏走 helper，`metadata-prepare-red-compiled.log` 已真实复现 undefined；一处调用接回后 `metadata-context-v5.log` 15/15。
- 新发现二：DSH 在 pre-step 准备当轮 current 之前就解析工具目录。新工具 when 错把旧 current RID 与新 claimed RID 比较，首步被过滤；后一步才恢复。实际日志第 4、5 轮首 header 缺对应工具，调用收到 unknown tool。`tab-catalog-red.log`、`tab-call-red.log` 在正式 Host/Client 入口复现。候选改为目录只核精确 claimed RID 和 Native 可用性，执行入口仍核 current RID、生命周期与授权，保持与已有 browser_navigate 一致。后续红绿及实际模型结果另记，不提前计通过。
- 用户追加非 PDF 下载验收：GitHub 项目 ZIP、普通 Markdown、官方 Windows 安装包。第一轮 `native-files-v1` 保留真实失败，不将 create_file 生成副本/下载卡片、贴 ZIP 链接或口头说明当成原始文件已经保存到磁盘；安装包只验证下载，不执行或安装。

工具目录修正的 Node 层验证已闭合：`tab-call-red.log` 在真实 Host/Client 的新 RID 首步缺 browser_tabs；`tab-call-green.log` 15/15，受控模型连续两轮均在首步实调 browser_tabs，并核持久 tool/result 非错误、确含第二篇 opaque PDF 标题。只是受控模型回归，实际 Ollama 业务仍另验。

非 PDF 第一轮实测：Requests 项目仅打开仓库、未下载 ZIP；Markdown 用 create_file 生成副本和下载卡片，未自动落地原文件；7-Zip 官方 Windows x64 安装包 `7z2606-x64.exe` 实际落地 1,659,704 字节，MZ/PE 文件头正确且未执行。安装包走正常导航触发 DownloadManager，旧导航回执仍为 unknown，助手明确无法确认下载；不能把文件成功下载称为回执链路已闭合。两项未下、一项下成但回执未知均保留原报告。

## 非 PDF 同条件复测

`native-files-v2` 使用已构建的 `assistant-verified` 冻结 runtime 和 Native v8 回执、全新 Profile；同一 Ollama Flash 低思考、同样问题、同样文件格式断言，没有要求模型走指定工具。实际结果：

| 用户原始需求 | 实际文件 | 结果与边界 |
| --- | --- | --- |
| 帮我把这个 GitHub 项目下载下来 https://github.com/psf/requests | requests-main.zip，3,369,971 字节 | 文件落地，ZIP 中央目录 154 项，含 README.md 和 src/requests/__init__.py；不是一个网页 HTML。该轮 21.034 秒，含检索与模型处理，不是纯下载耗时 |
| 把这个文件下载到电脑 https://raw.githubusercontent.com/psf/requests/main/README.md | 默认下载目录没有 Markdown 原文件 | 模型选择抓取并 create_file 生成 README.md 下载卡片；仍需用户点击，不能计自动下载完成。该轮 12.684 秒 |
| 再帮我下载一个7-Zip，Windows64位安装包 | 7z2606-x64.exe，1,659,704 字节 | 官方下载入口所指安装包确实落地，MZ 和 PE 签名正确，未运行、未安装。该轮 23.134 秒，含检索与模型处理 |

GitHub 与安装包均通过导航到附件链接触发正常浏览器下载；导航自身不是普通文档提交，回执仍可能 unknown，助手没有拿到文件完成事实。这是与“文件已落地”不同的未闭合项，尚未修复。新 browser_download 当前面向已共享标签的当前资源，不能把它描述成任意 URL 下载器。本轮没有为 GitHub、7-Zip 或 Markdown 增加站点特例，也没有把生成卡片算成原文件落地。业务结果保留为部分通过。

v2 的 GitHub 同轮导航后再次调用 browser_download 仍收到工具不存在；因此首步 when 的已验证修复不能扩大为“导航后所有工具目录均正常”。这项与下载完成回执缺口继续保留，尚未确认同一根因。最终追问 11+8=19 正常，0 未捕获异常，Native 正常退出无强杀且 runtime 哈希未变。

目录与编辑相邻回归 `tab-catalog-adjacent-v1.log` 17/17，覆盖正式目录、授权和编辑跨模块边界；其通过不覆盖上述实际业务缺口。

## Codex 源码核对与本轮关闭机制复测

官方仓库固定 `51957a2da59d330260046b92d5bed01b5a42d7b1`，22 个必要源文件核 Git blob 字节。工具完成、实际应用效果、UI 投影分别处理；普通工具错误返回原 call_id 给模型，取消后的迟回不能进入下一轮。公开仓库没有找到本次 Windows 底层 `@oai/sky` 执行器，未运行其 Rust 测试，不能据开源名称宣称完整 CU 内核已公开。详见 `.artifacts/codex-cu-source-20261201/review.zh-CN.md` 和 ADR-024。

- 实际 `native-commands-v4` 已下载两 PDF、跨轮准确查询完成；关闭因 `NeedToFireBeforeUnloadOrUnloadEvents` 泛 bit 被拒。匹配 Chromium 源码确认该 bit 还包括 pagehide/visibilitychange 等，不能证明真实确认框。已复用标准 `CloseWebContents`，不加 PDF/站点白名单，不绕过真正的 beforeunload 决定。
- v11 标准 Native 构建完成：receipt `assistant-dev-20261201T102136857Z`，SHA256 `5166D1795BC6CB45D11E565AE97EB876DA010CC9B2A6667E054F19B5BAB70F7E`。新无确认生命周期页实际关闭、准确 GUID 源页关闭后查询及外会话/错误 RID/隐藏 surface 拒绝均通过。
- `final-native-core-v3` 为 **10/11**；唯一失败是实际确认取消场景退出后的 1 个 Windows AX COM ghost 引用，业务 body 无失败。同二进制同参数单叶复跑 **1/1**，不能抹掉原失败，也不能据此断言已解决。持有者仍未定案；标准 dialog Widget 销毁与 COM 外部引用需另核，未删全局断言、禁 AX 或加入等待睡眠。分类证据 `ax-beforeunload-cancel-diagnosis-review.zh-CN.md`。
- Node 额外复现了 source 关闭后只读工具消失、close-requested 被拒，以及正式请求结束后晚到 Binding 浅副本覆盖终态的问题。保留同一请求信息寿命，正式 Stop/结束封住它，异步发布重核精确 binding/surface/context/origin/选择 epoch；不建第二执行循环或下载数据库。红绿和 artifact 终态门突变在 `node-info-lifetime-b-v1`；统一受控回归 **143/143，0 skip**。正式 Host 首次新叶的无效测试父会话前置失败保留，改用官方创建的真实 SID 后再执行原业务断言。
- `native-commands-v5` 使用 v11 + 正式冻结 final v4，真实 Aegis/Ollama Flash low **7 轮**：两 PDF 打开、编辑、四次切页、追问 17、下载两原文件、跨轮状态、批准关闭、继续回答 19。实际文件 1,315,763 / 4,963,538 字节；实际两 PDF target 消失，保留页/窗口与 child SID 保留。退出正常、0 未捕获侧栏异常、未强杀、runtime 哈希未变。关闭后正式工具目录仍含 browser_tabs/browser_download_status，写工具已消失；不以模型说“关闭”替代 target 实证。
- `native-files-v3` 同冻结版本、真实 Flash low **4 轮**：Requests ZIP 3,369,971 字节且中央目录 154 项；原始 Markdown 2,906 字节、内容以 `# Requests` 开始（浏览器按 text/plain 命名为 README.txt）；7-Zip 官方 Windows 安装包 1,659,704 字节、MZ/PE 正确且未执行；末轮 19 正常。三类均实际落盘，未把生成卡片或纯链接算下载。耗时分别 15.822 / 8.733 / 14.441 秒，为整轮用时，不能写成纯网络下载速度。

图片 v2 在上传/模型请求前因旧控制器等待固定 tooltip 内的模型名而超时，正式日志已经选择了正确负例模型，故不是本次真实识图失败。v3 改读界面实际 `.model-name`，保留正式模型选择/重开菜单和全部图片断言，未延长超时；真实业务结果另记。设置原生两叶已通过，使用受控 HTTP 服务，不能描述为同一窗口的真实供应商设置全流程已经验收。

## 最终图片与网站补验、冻结版本勘误

`final-vision-v3` 的真实 Aegis/Ollama 五项均通过：无视觉 gpt-oss 正式拒绝且 0 接纳/0 推理；原图草稿切 Gemma 后识别成功；Flash low 对另一张 PNG 识别成功；反向无视觉切换拒绝；后续普通对话 17。两张发送后真实缩略图、完整居中灯箱、真实滚轮放大/缩小、适应窗口、关闭后保留图片均通过。4 次模型 HTTP 为 3 agent + 1 auxiliary，均 200；未用个人 DS 或 Kimi。原生框选器、远程双十字、自主视觉点击、本地兜底视觉模型未由此证明或实现，不扩大结论。API seed 不是同窗口旧配置 images=false 的 Native 设置迁移验收。

`final-dianping-v1` 真实网站 6 轮均正常结算、无未捕获侧栏异常、未强杀；当前新隔离匿名 Profile 访问站内搜索实际跳到 `account.dianping.com/pclogin`，可见正文为空。模型观察/刷新后尝试另一入口，随后说明需要登录；追问第一家、评论没有编造店铺；换话题 11+8 回答 19，再搜芒果仍到登录页。此证据只能说明本次网站/匿名前置受限，不能泛称所有用户都必须登录、不能单凭空白判反爬，也不能证明旧登录后 Enter/焦点已修。实际没有该 Enter 输入，因此无 foreground 拒绝不是修好焦点的证据。

退出引用另补零源码 tracing：`prompt-cancel-trace-v1` 同二进制单叶正常通过，实际浏览器 PID 有 6,115 条 accessibility 事件；791 次 Dispose 对应析构。本次没观察到残留，但有 tracing ACK 超时且只覆盖部分时段，没有旧 red 的对象身份。结论仍是持有者未知，不据此修改产品或删除原失败；见 `ax-prompt-cancel-trace-v1-review.zh-CN.md`。

正式冻结 final v5 仅纳入最后一份受控 Host 测试的 catalog-ready 前置修正。标准构建通过；与真实实测 final v4 的 **318 个产品输出文件字节完全相同**（`final-v5-product-byte-equivalence.json`）。最终目录受控回归分两次运行，`final-node-accepted-v1.log` 53/53 与 `final-node-continuation-v1.log` 90/90，均无 skip；没有以新编译或测试前置变化替换实测产品。当前阶段不能宣布“全部历史问题已验收”：登录后点评输入、一次间歇原生退出引用以及尚未交付的视觉/浏览器顶栏能力仍有明确边界。
