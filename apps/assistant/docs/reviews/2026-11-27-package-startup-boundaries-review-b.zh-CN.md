# 候选包启动、握手与 Native 读取边界：只读审查 B

> 最新补证见文末：qa3 在明确测试隔离条件下 1/1、exit 0；包内 Host 四轮真实 DS/搜索/冷重开通过，正文获取仍失败。普通用户窗口与原 Playwright pipe 超时仍未闭合，原 pack1/qa2 失败保留。

2026-11-27，`tool_loop_plan_review`。结论：**现有证据不能把 180 秒 Playwright 超时归因为设置页或包内 Host 故障；包内 Node/runtime 的实际配置与真实回复链已由 Native 样本证明可运行，但普通包 chrome.exe 的用户启动验收仍缺。** pack1 的整体 exit 1 保留；qa2 的业务断言已走完，最终仍因 COM 引用检查失败而 exit 1，不能改称整个测试通过。

本次只读既有脚本/报告/XML/stdout/stderr、两个 Profile 正式 JSONL、匹配构建树的 Chromium/Playwright 源码和官方资料，没有修改产品、测试或环境，没有启动进程、重跑 180 秒任务或操作 GUI。CU 因 URL 置信策略停止的路径未重试，也不建议用其他外部自动化通道绕过该限制。

## 三条路径实际证明什么

| 路径 | 已确认事实 | 不能外推 |
| --- | --- | --- |
| check-packaged-browser-settings-medium.mjs | 使用新包 chrome.exe/Node/资源；在 await launchPersistentContext 阶段 180023ms 超时、exit 1。没有取得 context，后面的 page.goto/settings ready 断言没有执行 | 不能叫设置页加载超时，不能从截断日志认定渲染器、Host、MCP 或包损坏 |
| native-settings-pack1 | 匹配构建的包外 assistant_action_browsertests.exe 驱动真实包内 Node/runtime/services-only，实际发现/测试/保存/选择用户路由，real_answer_state.ok=true；C++随后 sid-not-found/journal-unconfirmed，整体 exit 1 | 不是普通包 chrome.exe 启动通过，也不能把日志探针失败叫模型未回答 |
| qa2，短 Profile | 同一 Native 测试体走到 host_terminal=completed、统计与跨窗口同 document/未保存草稿复用，full_chain 记录齐全；最后 OnTestEnd COM ghost_count=1，整体 exit 1 | 不是完整 gtest 绿，更不等于无辅助技术/资源泄漏问题；仍未覆盖普通用户启动器 |

qa2 的 before/after 共 20 项身份记录完全一致，含实际包中 deployment/company/main/app/CSS/Node/chrome/DLL/资源。Native 测试引擎 SHA 为 `861489c2…cb096`；其浏览器代码和设置资源与固定 receipt 匹配，但启动引擎及资源加载路径在 build out，所以这仍是“真实包运行时的 Native 集成测试”，不是整个 portable 程序文件布置的替身验收。

## Playwright 启动不是用户启动器

当前固定 playwright-core 为 `1.63.0-alpha-2026-08-31`。本地 coreBundle.js 的 Chromium 默认启动路径会加 `--remote-debugging-pipe`；当前脚本还请求 headless、固定 viewport，并使用 Playwright 的默认自动化 flags，默认 chromiumSandbox 未设 true 时也会加 `--no-sandbox`。`Start-Aegis.ps1` 则只传新 Profile、包内 runtime/Node/config、stdio-v2 与 no-first-run/no-default-browser-check，不依赖 Playwright 协议握手，也不传上述 headless/pipe/viewport 参数。二者不是相同启动条件。

官方 Playwright 也明确警示，使用自定义 executablePath 及自定义浏览器参数不能假定与其配套浏览器有同等兼容性。[Playwright BrowserType 文档](https://playwright.dev/docs/api/class-browsertype#browser-type-launch-option-executable-path)。这里以实际已安装版本源码判断具体参数，不把最新文档里的所有行为套回固定 alpha 版本。

本次保存的错误仅截取原 message 前 400 字符，只有 launching 参数开头，没有原始 PID、子进程 stderr、退出/断开及协议往返。单个 launchPersistentContext promise 覆盖的不只是进程创建，还包含 transport/browser/page 初始化；现有材料无法断定卡在创建、pipe、Browser 初始化还是其他步骤。不能因 Playwright 在等握手就直接写“浏览器根本没启动”，也不能因 Profile 文件存在就写“渲染器就绪”。

Aegis 本身还有 loopback/Incognito/远程调试所有权政策；已读源码只证明这些保护存在，没有当前 medium 失败命中相关分支的日志。不应添加 remote-allow-origins、关闭保护或另开远程调试通道来试图让该任务通过。

## pack1 的日志读取边界

已从实际 Profile 只读提取目标 SID `session-ed535a79-2fa3-4a82-a3de-26b630b427cb`：正式 assistant/message 是“连接成功”，turn1/end seq16 为 completed，时间 `1795722937042`。文件 **45205 bytes**，完整路径 **277 个字符**；同目录另有一个无回答的空会话，不能拿它代替目标 SID。

测试源码先用 base::FileEnumerator 递归枚举 sessions，匹配 `session.v4.jsonl` 及父目录 SID，再以 2MiB 上限读文件；sid-not-found 表示枚举/匹配没有得到目标，尚未进入读文件和 JSON 终态判断，**不能归因 2MiB 大小限制**。qa2 的实际日志为 **45121 bytes、256 字符**，同一 reader 成功给出 turn1-end-found/completed。

277/256 恰跨传统 MAX_PATH 边界，支持“长路径影响 C++ reader”这个可证伪假设；但系统/应用是否启用长路径、具体 API 的行为和实际错误码未记录，不能从长度单独宣布 Win32 根因。微软说明许多传统 API 的 MAX_PATH 为 260，而新长路径行为需相应支持/opt-in。[微软路径长度文档](https://learn.microsoft.com/en-us/windows/win32/fileio/maximum-file-path-limitation)。不要修改系统长路径策略、提高文件大小上限或改产品存储路径来迎合这条测试。

现有短 Profile 已排除了本次业务链因 reader 不见 SID 而无法收口的障碍；若以后要修 reader，先对现有长日志做不启动模型的同 API 文件枚举/错误码探针，再决定测试基础设施修正。本阶段无需重复真实配置和模型请求来验证一个文件枚举假设。

## qa2 的 COM 收尾与现成隔离能力

qa2 XML 的唯一 failure 是 `content/public/test/content_test_suite_base.cc:89` 的 OnTestEnd 检查：ghost_count=1。该检查在测试结束时保留，未被产品或测试删掉。源码定义 ghost 为 owner 已 Destroy/Dispose、但仍由其他引用持有的 AXPlatformNodeWin；最后引用释放才析构。现在没有堆栈或节点身份能确定引用来自外部桌面客户端、MSAA、UIA，还是产品/fixture 生命周期，不能仅按测试尾部失败就推为无关环境噪声。

现有 `--aegis-test-isolate-uia` 已命中：AssistantBrowserTestBase 在 SetUpOnMainThread 调用 AXPlatform::DisableActiveUiaProvider，禁 UIA provider 并执行 UiaDisconnectAllProviders。它不是清除所有 COM/MSAA 引用的通用入口，而且发生在主线程 setup，不能保证更早的窗口初始化从未暴露引用。微软该 API 的范围也只是调用进程的 UI Automation 资源，要求正确处理重入；它不提供任意 COM 引用归零的保证。[微软 UiaDisconnectAllProviders 文档](https://learn.microsoft.com/en-us/windows/win32/api/uiautomationcoreapi/nf-uiautomationcoreapi-uiadisconnectallproviders)。当前 DisableActiveUiaProvider 在已 disabled 时直接返回，简单再调用它也不是“再清一次全部 COM”。

Chromium 已有 `--disable-platform-accessibility-integration`：在 BrowserAccessibilityStateImpl 构造阶段阻止平台交互自动激活 browser/web accessibility。若根需要判断环境因素，可把它作为**独立、明确标注测试隔离条件的单次对照**，保留相同业务断言、全局 ghost/instance 检查与原 qa2 失败。这个开关会影响辅助技术接入，不应加入产品启动器/默认策略，不计作 accessibility 验收，也不保证一定消除当前 ghost。当前未找到一个可以既维持所有辅助技术行为、又无条件替测试“收掉”未知 COM 引用的成熟现成入口；不建议为消红添加引用计数重置、跳过断言或生产清理特例。

## 最小后续验证顺序（方案，不在本轮执行）

1. **先利用现有终态收窄结论。** pack1 正式日志和 qa2 完整业务链已经证明包内 Host/Node/用户路由可以工作，无需为此重跑模型。保留 reader 与 COM 两个原失败，各归其实际边界。
2. **设置首屏优先复用现成 Native 无模型用例。** `AssistantSettingsBrowserTest.NativeSettingsRoutesAndEditor` 直接在进程内验证 settings ready、编辑器稳定和侧栏入口，不依赖外部 Playwright/CDP，也不需要真实模型请求。未来若运行，仍用匹配 receipt、包内 runtime/Node/config、独立短 Profile、原业务断言和退出检查，结果称 Native 集成层；不要以假 company bootstrap 满足旧 fixture。
3. **普通 portable 启动单独收口。** 不能用上一步代替包内 chrome.exe。由根按既有授权的正常用户启动入口/人工窗口观察或已有原生启动观测完成一次有界验证；只记录目标进程身份、正常窗口/renderer 和实际 Native 启动阶段、退出，不借 CU 或外部页面自动化访问已被置信策略阻止的 URL。
4. **若仍需查 Playwright 特有失败，先补诊断设计。** 复用固定版本/自定义 EXE 时先保留完整 browser 日志、PID/退出/transport 分界，限制为一次短的进程/握手诊断；不要直接再跑原 180 秒 settings 全任务或用更大 timeout 掩盖。只有正常用户启动可用、而带 Playwright 条件的路径不可用，才能把问题进一步收窄为自动化兼容/参数差异；当前还不能下这个结论。
5. **COM 另立测试收尾边界。** 若作官方开关隔离对照，限制在当前一个测试、不变产品、保留原始失败；如仍失败，再定位具体 AX 引用 owner/teardown，不能跳过泄漏检查换取全绿。

这个顺序只复用已存在的配置/原生测试/正式日志事实，不引入新执行引擎、生产启动参数或保护绕过。普通包启动与 COM 整体失败在此报告中仍是未闭合项。

## 证据身份

- settings-medium driver SHA：`f330a03d2dd0016dcbb243bea99d21665efa3ff1340e96bf459ef2fde24f28b5`。
- 当前 run-native-package-settings.ps1 SHA：`f3f1cdbe515dc1af5afcd007a514043ad866c14aad4115ac4c2894de728fd8ed`。该文件已从 pack1 的长 Profile 改成短 AP27；原 pack1 实际 Profile 以原 report/日志为准，不用当前脚本倒写运行条件。
- qa2/result.xml SHA：`6e6bfc46c5931f2e9c30c41af5014b2ab4c8f1d5fbb85655e41436c383b45457`。
- native-settings-pack1/result.xml SHA：`0affac97924357618e03d7b70f77e1cb1bff877bfc8feaebc129162d7d53e666`。
- 原始证据均在 `.artifacts/deployment-pilot-20261127/`，包括两份未覆盖的 FAIL/exit 1 报告。

## 最终补证与收口文字复核

以下为根后续运行、由本审查者只读核对的新增材料；未重跑模型或浏览器。

**qa3 对照成立，但不是产品 AX 修复。** report/XML/stdout/外层退出回执一致：1 个测试、0 failure/error/disabled，exit 0，13902ms，无强停。命令仅在既有短 Profile 测试隔离条件上加 Chromium 现成 `--disable-platform-accessibility-integration`；原 leak 断言仍在，Native 二进制身份未改。20 项 runtime before/after 完全一致。XML 中真实发现/测试/保存/编辑/刷新/返回原 SID/选择/回答/统计/跨窗口同 document 草稿复用均记录齐全。另从该 QA SID `session-45096cea-b9cb-4175-a07f-05ee73421b3c` 的 45121B 正式日志独立读到“连接成功”和 turn1/end seq16 completed。原 qa2 的 COM failure/exit 1 保留；这只证明该测试隔离条件下业务链与整体退出通过，不证明原辅助技术问题根治或 accessibility 验收。

**包内 Host 四轮真实 DS 的内容和获取事实已后核。** `package-real-ds/report.json` 的 SID 为 `session-3a93c1e7-0c8e-4552-836a-282a0ab364cf`；正式 JSONL 为 194785B，恰有 4 个 turn/start、4 个 completed。四份完整答案逐项与正式 assistant/message 一致：记住海鸥17；新闻摘要；7+8=15；关闭/重开 Host 后复述海鸥17。报告时长分别 1885/20102/1419/1638ms，6 项身份前后一致。脚本确实关闭/重开同一 Host 数据根，cold starts 3→3、冷附着观察未新开 turn，后续才发第4问；这不是浏览器 UI 验收。

本审查者重新按 turn/step/callId 关联正式 call/result，所得与 `formal-acquisition-audit.json` 一致：新闻轮 **4 次 web_search，每次 5 条来源，共 20 条返回项；2 次 Firecrawl scrape 均 MCP_TOOL_ERROR**。20 不是独立来源去重数，正文成功为 false。原 report 错从 message.name/message.meta 取值而留下空 searches[]，已原样保留；不能再凭该空数组说实际没搜索，也不能凭 completed 或可读回答说正文已取得。新闻答案明确标注只来自搜索摘要，世界事实、具体数字/引语及“本地解析不到域名”的原因措辞未在本审计逐项独立核实。

**CLI 是包文件布置/初始渲染证据。** 实际包 chrome.exe 的 about:blank CLI 为 738ms/exit 0、41B DOM、无 stderr；因此不能再把“包内可执行文件完全不能启动/渲染”作为当前结论。cli-settings3 为 1309ms/exit 0、192482B DOM 与截图，但人工核图仍是“正在读取模型设置…”，添加/重新读取控件未就绪，**不是 settings/Host ready**。CLI 记录使用本版本支持的 `--allow-chrome-scheme-url`；本审查者只读取既有产物，未操作或重试 CU。普通用户窗口及 Playwright 原 pipe 握手具体原因仍未知。

**冻结与文档结论。** 本审查者只按 manifest 的有界清单读取文件哈希，没有大目录遍历：210 条源码当前漂移0，相对上阶段恰为3生产+2测试 delta；8项 UI runtime 对前冻结及当前文件均一致；51项 formal 对前冻结一致。manifest SHA 为 `af91d70982d70ae02556c1993f11e3af50bf45c967f24477ae9186e1040beb12`。哈希核对不等于本轮重新逐行审了210份源码或重跑51份模型。

已读 `2026-11-27-deployment-pilot-closeout.zh-CN.md`、feedback-tracker 当前 V03/末尾补证及包内试用说明：未发现把 qa3、4轮 Host 或 CLI 骨架扩大成普通窗口、整包、异机/并发、正文成功的实质过度结论；原25/26与最后8/8分列、qa2/pack1/pipe失败均保留。一个文字建议仍是把 tracker 中“弃用公司route/Gemma”改为“新候选不预置旧公司route，legacy入口仍保留”，避免读成删除公司 Gemma 能力；源码实际上保留了该能力。这不是源码阻断。

当前适合称为**本机集成验证候选，附明确开放门槛**；不能称普通便携窗口/整体验收或正式发布版。最终 manifest、打包解压身份和实际交付入口仍须单列，不因候选已 staged 自动成立。当前无新增实质源码问题；未关闭普通窗口、公开正文、原 COM/长路径 reader/pipe 原因及原跨站/后台页/原文件交付边界。

新增证据 SHA：qa3 XML `d339b8b5819b29c5ea545cd3dd9ee13aeb1b89226bc8c51b2f3c9bc3717cb258`；真实DS report `5dbcc88305a8118cfd7a3264cd4e84ad39afa9279dc6f397de1f69ac81b94e4a`；正式获取后核 `5b7f33707614f1ad0013f6eb7d0d971e5c3e1eb0579e297cc77c31e5de7dbc6e`。

## 解压包十步复测的运行前窄审

此前两模型十步实际使用 legacy unused-bootstrap 部署加真实 DSH 用户 route，不能直接当成新 services-only 与 CU/停止/待发组合已验。本次已只读对比原 v2 和新 deployment-v1 driver/helper；十步问题及顺序、同 SID、正式 end/idle、字段与零提交、原 pending ID 继续/旧文不重放、5秒同 turn 全段正文、错误/折叠检查均未减弱。

初次适配有 helper manifest.runtime 与 driver helperSha256 两处旧身份记录，已在实际生成结果和生成器修正。最终 runtime argv、runtimeIdentity 与 Host/settings/Markdown imports 都指向已解压 `AP27-unzip-clean/Aegis-Pilot-20261127/assistant`；services.json 复制已验重定位配置，显式 mode/search/firecrawlMcp，不带假 model/baseURL。新 launcher 指定解压包 Node 和新 driver；driver 在读取 Key 前校验 process.execPath，并记录 exe/SHA，避免用源 Node 跑却声称实际包 Node。固定绝对路径消除了 TEMP 被测试宿主重定向的歧义。

两模型一致使用 qa3 已验证的测试专用平台辅助功能自动激活隔离，driver report 明确记录；未改 Native leak 断言或产品启动器。仍是独立 headless Native test engine、fresh Profile、其自有 loopback 表单和 CDP PID 所有权检查，不操作 CU 已停止路径上的用户窗口。根报告语法与9个序列化 eval 静态通过，本审查者未重跑。**运行前源码/驱动审查通过，可执行同条件串行复测；不是两组实测已经通过。**

最终 artifact SHA：helper `76544634992f283658e02c6d95ca35524b6c37059ea8b8208c791b9770296af3`；driver `edc02663339f5780634348a28ff22a6266d1cf1f2658f672a14b0a4ec51393f6`；launcher `380205bf3c0573aeb240e8bb41f07cf687c61eec7110c889b5eac9905effdda6`。

## 普通 CLI 45秒探针的离线合同纠正

独立核了当前匹配源码 `chrome/browser/ui/startup/url_util.cc`（SHA `726b4f2160b80ea1d95b4e002cf806c8442dc1c5e74bb2f49ebfa789083f1cfb`）：桌面普通命令行只特许精确 reset settings；其他 chrome scheme 需源码明示的 headless 支持条件，StartupTabProvider 经过此验证。原 45秒 fresh Profile 的 Session_13440198445843486（2772B）只读字节核查有 newtab URL 1处、目标 settings URL 0处，与 `normal-startup-probe-contract-audit.json` 一致。

因此原探针没有进入期望的 settings/Host 路径，ready=false 不能解释成设置页或模型“卡45秒”。原 FAIL/exit1、观察后的自有进程树终止记录仍保留；这是探针假设无效的纠正，不是放宽浏览器启动策略、普通窗口操作验收通过，或替原 Playwright pipe 超时确定根因。
