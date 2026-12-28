# G3 当前页读取：代码、编译与待验收边界

日期：2026-11-07。分支 `codex/assistant-foundation`。前置 G3a 提交 `684ccf1`；基础聊天用户验收已另行收口。实施合同见 [原生窄通道 v1](../native-browser-channel-v1.zh-CN.md)。

## 当前结论

当前页实现代码已完成并经过交叉对抗审查；应用构建通过，最终完整回归 **71/71**。**原生浏览器与两套测试程序均已编译／链接通过；3 条新增 Blink 回归通过，1 条 collector 浏览器回归因 Windows AX/COM 收尾检查失败，不能记为 4/4。真实当前页读取已由用户反馈与正式来源日志对应，见下文。**

用户已确认关闭构建版，编译前核对对应路径进程数为 0。23 个限定输入已同步到固定 Csrc，源码 HEAD／V8／输出参数与原基线一致，通过原有构建入口正常 GN／Ninja；没有终止用户浏览器或清空构建缓存。

## 实现的职责边界

1. **原生浏览器**保存实际 BWI／Profile／Tab／主文档及授权，Node 不能指定全局活动窗口。SidePanelView 通过 BWI weak 引用进入 Runtime，开启专用 surface；只有 Node 确认独立 64hex UI token 登记成功后才加载页面。
2. **父子载体**只传长度帧、窄方法和固定错误码。Windows 仅向专用 Node 继承指定标准句柄；FileStream 核心在 BrowserThread::IO，窗口与页面判断在 UI，所有排队请求／取消／失败带服务代际。默认纯聊天仍可启动，不开放通用 Native RPC、JS、CDP 或网页操作。
3. **Node 产品层**把可信 UI token 配对到 surface；正式 prompt 派发前仅把 `(sessionId,requestId)` 绑定到其可信窗口 Context，近期重放不得换绑其他 Context。每轮重新 describe、核授权、读取，再交 G3a 官方持久输入；普通 UI 请求不能上传“原生快照”。
4. **界面**显示当前页标题及共享意图，支持取消／重新共享。元信息不等于正文已读；本轮来源仍只从正式 runtime-context 呈现。共享切换未完成时禁发送／Enter 提交，切页不取消已进入模型的回答。当前阶段只做当前页，多标签及逐标签会话绑定尚未交付。

共享意图按可信窗口／会话保存，在 View 重开期间保留。移除共享会先关闭本地准备，再取得原生撤销 ACK；晚回包不进入该轮输入。关闭 View 回收 HTTP Peer 和 surface，不停止已接受输入的准备或 DSH 轮次。窗口 Context 持有授权、页面跟踪与在途读取，真实窗口关闭、来源变化或明确撤销才终止对应读取；通道损坏／Profile 结束释放整个服务。

## APC 正文范围

新增默认关闭的 `exclude_form_and_editable_content`、`main_frame_only`：renderer 在 flatten 前排除表单控件及继承编辑性内容，browser collector 不向子 frame 请求。原生只投影 `root_node` 静态 `TEXT.text_data`，不转发 selection、metadata、popup 或表单附加数据，最大 48,000 UTF-8 字节并标截断；Host 继续执行 12,000 字符的本轮预算。

独立源码核对确认 AIPageContentAgent Binder 在常规 local-root 初始化时注册，不依赖 Google 品牌或单测特有 feature 开关；不能由此认定实际提取已通过。

## 原生回归结果（2026-11-07 收尾）

构建回执 `.artifacts/build/assistant-dev-20261107T111405487Z/receipt.json` 最终为 built，chrome 与两个 verification targets 均 passed。未重新下载依赖或清空缓存。

- 三条新增 `AIPageContentAgentTest` 全部实际运行并 SUCCESS：排除表单及编辑子树、flat-tree 编辑边界、主框架提取排除本地 iframe。二进制 SHA256 `D6E5158B39C0967B4C615D1764CAAC0CCBA60CA4614A2987966AD74727F6366D`。
- 新增 `ReadOnlyMainFrameExtractionSkipsRemoteRequests` 的正文、远程请求计数和未过滤对照断言没有报错，但全用例在公共 `content_test_suite_base.cc:89` 收尾检查中因 ghost_count=16 失败。collector 二进制 SHA256 `20994C568F47E4CEA135601BCD5FBACB59CBD18010C186017ACF7D6D467B87DD`。
- 同一二进制另跑两个原样对照 `PageContentProtoProviderBrowserTest.BasicDefault` 与 `BasicActionable`，均在同一公共检查因 ghost_count=2 失败。没有修改 feature、关闭检查或加入 single-process/no-sandbox 参数换绿。
- APC 独立审查者核对：新 fixture 未见特有的 COM 持有者或额外 teardown；counter 是栈对象，Mojo Receiver/Remote 由 RAII 释放，RFH 是非拥有指针，结果仅 proto/metadata/弱文档引用。ghost 表示节点 owner 已销毁、最终 COM 引用仍被持有，持有者可能在进程内部或外部，目前未知。结论仅为**公共 Windows AX/COM 收尾尚未绿**，不能把 collector 标 PASS 或直接定性外部工具导致。

执行证据均在 `.artifacts/reviews/assistant-native-reading-2026-11-07/`：`apc-execution.json`、`blink-results.json`、`collector-results.json`、`collector-baseline/results.json`、`collector-actionable-baseline/results.json` 及各自日志。`apc-execution.json` SHA256 `A2AF7414E19E73582A01674904AC869DDF7A9B9A1BA7E792A37AE802517CD097`。此公共收尾问题保留待查，不扩大为 Windows AX 底层改造；不妨碍继续进行已授权 G4 的独立产品实现与对应验证。

## 审查发现与修正

- 初稿由临时侧栏 surface 持有读取；关闭侧栏会令已经接受、仍在 pre-step 准备的问题失败。改为真实 BWI 对应的 Context 持有授权与在途读取，surface 只持有界面令牌。正式 Host 集成回归在暂停读取后先关闭 native surface 与 HTTP Peer，释放读取后验证轮次完成、模型确实收到来源、重开不重复发送；另测同窗口重开的撤销能取消旧读取。
- 同一文档重复 `share(true)` 原本可能使授权 revision 改变，撞掉已经在读的请求。原生 setter 已幂等；UI 另在共享 ACK 前禁发送，不能仅靠按钮掩盖原生权限变化机制。
- 慢请求体在 surface 撤销后才读完，原本可能新建一个漏过关闭事件的 Peer。传输在读完 body 后同步复核实际 surface，再创建／使用 View；已有回归覆盖。
- Node 原先按 lifetime 请求数／surface 数达到固定值后拒绝正常工作。改为限制活跃数量及有界近期缓存；4200 次 poll、4200 次 open／close 后仍可工作。
- 阻塞父端可能使待写帧堆积，关闭等待也可能挂住。双方有待写上限，Node 为 2 MiB／64 帧；active write 监听关闭／错误，溢出使 pending 请求正常拒绝。
- 原生 FileStream 要求 IO message pump，不能因回调是 UI 就在 UI 构造。已改为 SequenceBound 的 BrowserThread::IO core；Launch／ready／退出等待序列不承担长读。
- View 晚登记、旧服务回调、B cap 套 A View、伪造窗口或快照请求都在对应身份边界拒绝。
- 首次原生编译发现 `FinishRead` 对命名 DictValue 连续调用 `Set` 不成立：固定 M155 的左值重载返回 Value*，只有临时字典右值支持 builder 链。改成五个独立 Set，字段保持不变；原生 10 文件同类调用已逐项复核，主代理也核对 `base/values.h` 的实际签名。这是编译发现并修复的问题，未以源码审查代替编译。
- 真实公司模型的受控资料探针发现，撤销共享后虽然 B 正文确实没有进入模型，它却先说「当前页面中没有写审批码」，后面才承认没收到内容。这是模型措辞超出证据，不能因通道断言通过就记产品行为通过。仅在原有 Host persona 中补上统一语义：无正文表示无法核实，ready 仅覆盖列出的资料，节选不能推出全文缺失；普通聊天不要求网页，历史与当前分开，对用户不用内部字段名。没有改 DTO、后处理答案、加问句特判或运行循环。

原生作者与 Node 作者交叉核对字段、线程和生命周期，APC 作者独立核对投影及 Binder；主代理核对同步白名单、补丁与源身份。Context 修正后，Node 审查者另行实读最终 71/71 日志及新增集成测试：gate 位于真实 codec 的 `context/read`，此时模型调用数为 0 且 Client 已显示运行；关闭 surface 后 UI 请求得到 403，释放 read 后官方 `turn/end` 为 completed，持久事件和模型输入均包含来源，新 cap 重开后调用总数仍为 1。旧 surface-owner 实现会在关闭时 abort，故该回归能识别原缺陷。审查结论无新增阻断，不代替 C++ 编译或窗口。

上述 Set 小修另获 Node 审查者独立核对：五个追加字段与 Clone 的六字段正好满足 Node 的 11 字段 exact 校验。真实模型措辞修正后也获独立实读：新回答表达「未收到正文，因此无法得知」，没有再断言网页缺少审批码；只确认本次场景改善，不声称所有问法都有保证，不继续增加措辞特例。

## 实际证据

本机 `.artifacts/reviews/assistant-native-reading-2026-11-07/`：

- `app-full.log`：第一轮 65/65；随后补背压／撤销边界。
- `app-full-final.log`：完整 66/66，SHA256 `79C384E3DA5CC68F06281435DCE5A68ABB5B645C5BF57FDEEB3FB1DD36A8EFF0`。
- `process-and-ui.log`：加强后的共享 ACK／Enter／草稿回归、HTTP 范围及真实 Node 子进程共 3/3，SHA256 `42BC3738B624EEB2F11D4C525109E3A14171C982EF62CE440EEB48B57FBF8033`。不能与上项相加成 69 个独立测试。
- 上述两项是早期 surface-owner 候选的历史结果，不能代表后续生命周期修正。最终 `app-full-context-owner-final.log` 为 **71/71**，SHA256 `26A6D9FC77474031A61716CCCE3A54A94C233AB50CFE2421752BD0CCDF837070`；包含 15 项窄通道回归、3 项真实 Host／Client 与构建 DOM 的当前页集成回归、1 项真实 Node 子进程回归。`window-context-integration.log` 为其中 3 项集成回归的针对性结果，不另行累加。
- 子进程检查确实运行编译后的 `server/main.js`，验证 Host 启动、stdout 仅有协议帧、真实 surface ACK、父 stdin EOF 后进程结束并删除 ready 文件；没有启动 Chromium 或调用模型。
- 当前页集成回归使用实际构建 DOM、TCP、正式 Host／Client 和明确标注的受控父端字节及模型；覆盖默认共享、撤销后普通聊天、导航不重开共享、替换 View/cap 后意图保持、重新共享和来源更换。不是实际原生页面读取。
- Host 证据语义修正后的最终完整回归 `app-full-evidence-semantics-final.log` 为 **71/71**，SHA256 `F88BA4B0CB291ECE265964311702FC6F51313B94318C2CFEBA8C52D8469F1807`；它更新当前源码结论，不与历史 71 项相加。
- `real-model-controlled.jsonl` 是首次受控 Native 字节＋构建 DOM/TCP＋正式 Host/Client＋真实公司模型两轮，数据流断言通过，但取消后措辞经人工和独立审查判为越证据，未作为完整行为通过。
- `real-model-controlled-after.jsonl` 为修正后的三轮：共享合成页面 A 的三项独有事实全部回答正确；取消后导航 B，正式 not-shared／sources0，读取总数仍为 1，B 的审批码正文不在正式日志，回答无法得知；普通聊天 2+2 直接答 4。三轮正式 completed，运行资源已释放，合成数据保留供复核。SHA256 `D8580D1D7C42588CC2D36073864212C775CB47DF1AA3F7C525556CFE009764A2`。没有连接 Chromium 或用户 Profile，不能作为实际原生提取通过。

当前 `dist/browser/app.js` SHA256 `6D727E0B9DF063C1143814EFF2BB8CB915AEA4E8A4572D7557E9F0589E5A96B2`。

源码保存提交 `f3fc08fa6fc012760385d6c3b1ae3d927284ba61`。`source-commit-build-identity.json` 另将该提交的 23 个 canonical 输入、Csrc 实际输入、构建回执 wanted 哈希和新 chrome.exe／chrome.dll 对齐；原构建开始于前一提交且有已记录的工作区改动，不反写原始回执来伪装无 dirty 构建。

本轮 12,000 字符是资料上限，不是整个模型上下文预算。当前 Host allowlist 尚未加载官方 compaction 插件；固定官方 Loop 的 runtime-context 投影会保留来源记录，capturedAt 改变也会产生新快照，不能承诺长页面反复多轮没有容量问题。后续试用扩围前应按真实服务上下文上限验证长会话，并通过官方预算／compaction 扩展点解决，不在 UI 或传输层私自删历史。本阶段没有改动该运行语义。

## 原生补丁与同步

- `0344-aegis-assistant-readonly-apc.patch`：5 文件，SHA256 `94004F859A1BF72A257618720E09CC28873C58F3D672E4356D905734AE659309`；来源／目标与独立内存重建证据在 `.artifacts/reviews/assistant-native-apc-2026-11-07/source-proof.json`。
- `0345-aegis-assistant-native-reading.patch`：10 文件，当前 SHA256 `395CC0C3BF721F074348D2CD59D56DE0840FAA43A94C58F436ED169F339C573A`；以 Git `684ccf1` 的 G2 canonical 文件为基线生成。独立临时 Git index 从固定 Csrc HEAD 顺序重放 0343、0344、0345，10 个结果均与 canonical 一致，最新为 `native-patch-proof-compile-fix1.json`。未更改 Csrc 的真实 index 或分支。
- 早期同步回执 `.artifacts/build/assistant-dev-20261107T102147087Z/receipt.json` 属于生命周期修正前版本。首次构建 `.artifacts/build/assistant-dev-20261107T105354495Z/receipt.json` 的 GN 通过，Ninja 因上述 Set 编译错误退出；管道、运行时、renderer 与 collector 新实现均已成功编译。当前续建回执 `.artifacts/build/assistant-dev-20261107T111405487Z/receipt.json`，正常保留成功缓存，图输入完全一致并核对已完成的 GN 日志后使用 SkipGN，其 chrome 目标于 19:21 成功完成，两个测试目标仍在构建，回执总状态尚未为 built。
- 编译前旧 DLL SHA256 为 `D3BB704EDF084D77BE413E688995EBDDE76C49E1ABC1DF83FED30E72B9AE6B77`；现有新 DLL 为 `6F677D972D401E2AF69E8DECDEC3CE51B901AE3B8B363AB9EBA538E771D31E37`，chrome.exe 为 `61C4F30FEA713B75856D19AF51C503D275293FFCA986471E79F3C5CE1E6229FC`。二进制哈希与编译通过不代表真实页面读取已验收。

## 下一步执行与验收

当前已通过现有入口开始正常 GN／Ninja 构建，不跳过图检查：

```powershell
& .\apps\browser\scripts\assistant-dev.ps1 -Action build `
  -PreviousReceipt '.artifacts\build\assistant-dev-20261107T102147087Z\receipt.json' `
  -VerificationTargets @('blink_unittests','components_browsertests')
```

独立合成数据回归：

- `blink_unittests.exe`：`AIPageContentAgentTest.ReadOnlyExtractionExcludesFormsAndEditableSubtrees`、`ReadOnlyExtractionUsesFlatTreeEditorBoundary`、`MainFrameOnlyOmitsLocalIframeSubtrees`。
- `components_browsertests.exe`：`PageContentProtoProviderMainFrameOnlyBrowserTest.ReadOnlyMainFrameExtractionSkipsRemoteRequests`。

使用固定 Csrc 根、单 launcher job、retry 0 和独立 summary JSON；不加 single-process、no-sandbox 或 APC feature override。标准启动脚本随后默认启用 `--aegis-assistant-native-channel=stdio-v1`，可用 `-ChatOnly` 回到纯聊天开发验证。真实窗口仍由用户核验当前页内容、来源、导航及撤销，不通过受阻的 CU 或其他控制方式绕过。

19:41 已通过标准脚本启动新构建，保留原专用开发 Profile，固定 PID／路径可确认进程仍在，未替用户点击、读取或操作实际页面。两个测试目标仍构建中；固定输出为非 component 构建，另核对测试目标命令图不包含 chrome.dll／浏览器 EXE 写入，证据为 `test-output-independence.json`，因此允许用户先手动试用、测试构建同时继续。已发起最小当前页总结验收，结果待反馈；启动进程不等于侧栏加载或网页读取通过。

用户随后反馈「能看到标题，回复与页面内容相符」。这是人工反馈，尚未与新增正式来源对应：本地专用 Profile 的持久日志当时仍只有旧 10 轮、未出现 runtime-context。Native 启动日志确认新 Host 于 19:59 启动并加载侧栏 HTTP 200；子进程数据根也已核对。暂不由缺少新日志推断读取或持久化故障，已请求核对发送总结后是否出现「最近一轮参考 1 个网页」。`user-native-current-page-pending.json` 保存这一区分，不含页面内容。完整 G3 窗口验收尚未收口，取消后换页及重新共享仍需验证。

20:45 后完成对应：用户进一步确认收到新回复且出现正式来源提示；持久日志新增第 11 轮，来源事件 seq 92 于 20:44:54 写入，status=ready、sources=1、正文 912 个字符、truncated=false，轮次于 20:45:02 completed。`user-native-source-check.json` 保存不含页面内容的核对，日志 SHA256 `9F75CEB00876084E8F838F93591C72A6DC367DC4D8E5AD9B2FBCD6036AAF5EFC`。因此真实当前页正文读取可确认通过，早期缺少记录是当时快照尚未包含新轮次，不能记成持久化故障。取消后换页／重新共享边界及四条原生回归仍待完成。

最小人工验收顺序：

1. 打开普通 HTML 网页 A，侧栏显示 A 的标题；问页面中特有的一项内容，核对回答与「最近一轮参考 1 个网页」及来源 URL。
2. 取消共享，导航到不同内容的 B，问 B 中尚未读过的具体内容；本轮应无网页来源，不能声称刚读取 B。仍可使用会话中已经读过的 A，取消共享不删除历史资料。
3. 重新共享，追问 B 的特有内容；本轮来源与答案应跟随 B，不继续拿 A 当当前页。
4. 生成期间导航或关闭重开侧栏，已经冻结的回答不因导航改写；下一轮按真实新页取材，不重发上一条问题。
5. 内部页面／PDF 显示暂不支持，普通聊天仍可用。多标签共享、浏览器历史恢复与操作工具不在本阶段通过范围。
