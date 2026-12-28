# 内网候选部署阶段收口与验收边界（2026-11-27）

本阶段已收口显式“仅服务、不预置模型”的配置接线，模型继续由现有 DSH 设置、凭据和会话能力承担。候选已准备，**不能据此宣布整个产品或普通便携窗口验收通过**。本阶段没有扩展执行、权限、重试、队列或前端范围。

## 为什么改、由谁负责

旧部署文件同时包含公司模型和搜索/Firecrawl；直接删它会丢服务，用假模型填空会给用户错误入口。新模式 `mode: services-only` 仅解析已有 search/firecrawlMcp/documentResearch。未带 mode 完整走原 legacy parser；未知、混合或多余字段拒绝，不把坏配置降级成可启动。

- deployment-config 接收明确部署文件，输出现有 Host options；不生成模型、Key、prepare 或公司压缩策略。
- company-model 只提取已有三项服务叶解析供复用，保留 legacy 校验与行为。
- server/main 在原启动/停止边界内装配 options，Host 和应用 workspace 判断使用同一份 options；没有第二套执行状态。
- DSH 设置和 credentials 保存用户连接与 Key；官方 Host/Client 仍负责模型选择、回执、真实终态、历史与恢复。Native 仍负责 Profile 和设置路由。

这种做法复用实际安装的官方能力和既有产品入口，不增加 bootstrap adapter、代理轮次或自动付费后备路由。实现已由 B/C 独立审查。具体字段、失败路径及兼容边界见本目录 deployment-pilot-plan、implementation-review-b/c。

## 固定身份

HEAD `032a05dd223c74200e94becb8a696bd17ab67436`，分支 `codex/assistant-foundation`，继承的大量 dirty 改动不重归本阶段。

`.artifacts/deployment-pilot-20261127/freeze/manifest.json` 固定 210 源码路径，相对执行过程冻结仅 5 处差异：3 生产文件、2 测试文件。SHA256 `af91d70982d70ae02556c1993f11e3af50bf45c967f24477ae9186e1040beb12`。执行 UI 的 8 个产物哈希、51 个 formal 文件均未变；本阶段未改 Native，不重复构建或把旧 TLC 结果称新实现的全链路证明。

Native 构建 receipt 仍为 `.artifacts/build/assistant-dev-20261126T181032321Z/receipt.json`。测试用包外匹配的 assistant_action_browsertests.exe，实际加载新包 assistant/Node/services-only；与直接运行 portable chrome.exe 的窗口验收分别记录。

## 已实际执行

| 项目 | 结果 | 范围与限制 |
| --- | --- | --- |
| 部署接线受控回归 | 首批 26 项，25 过/1 失败；官方 Client 冷 attach 驱动补 refresh 后最终定向 8/8，exit0 | 原失败保留；没有改产品救测试，没有声称重跑 26/26。实际无 seed Host、用户保存/正式请求/冷恢复、旧选择不被暗换均覆盖。 |
| 包内 Node 和依赖 | 实际 CheckOnly 通过；C 独立静态核 102 直接依赖、1115 必需依赖引用，无缺失/外链 | 静态闭包不替代所有动态/可选依赖运行。实际重定位另记。 |
| 实际包 Host 工具装配 | 新鲜无模型 Profile 与真实已保存用户模型两种路径均通过 | 前者 registered assembly；后者 official tools.resolve 后的 step-admitted assembly。有 web_search 与仅 scrape/map，无 firecrawl_search/公司 seed/模型轮次。原 import 和缺 signal 驱动错误保留。 |
| Native 包运行时配置 pack1 | 真实模型已回复、正式 completed；整体 exit1 | C++日志探针未枚举到目标 SID。正式文件 45205B、路径277字符；与旧长路径问题相关，具体 Win32 根因仍未证实。 |
| Native 配置 qa2 | 整个业务链已走完；整体 exit1 | 获取目录无需名称/ID、测试、两次保存、返回同 SID/草稿、选择模型真实回答、DSH统计、跨窗口设置复用均有记录；唯一 failure 是 OnTestEnd 的 COM ghost_count=1。不能抹成全绿。 |
| Native 配置 qa3 | 1/1、exit0、13.902s，无强停/哈希漂移 | 仅测试命令增加 Chromium 现成 disable-platform-accessibility-integration，保留所有 leak 断言。证明该隔离条件下完整链路；没有修改产品或宣称普通辅助技术问题已修复。 |
| 实际包 Host + 真实 Ollama DS | 同 SID 四轮全部 completed：1.885s/20.102s/1.419s/1.638s | 记忆→真实新闻搜索→普通15→关闭重开Host后复述暗号；冷打开未重放。不是浏览器 UI 验收。 |
| 正式搜索获取后核 | 4次真实 web_search，每次返回5来源；2次 Firecrawl scrape 均 MCP_TOOL_ERROR | 原 report 把 meta 从 message 而非 event.data 读取，空 searches[] 保留；独立 formal-acquisition-audit 按 step/callId 正确关联。20为返回条目总数，不是20个独立网站。模型明确只读搜索摘要，未将正文抓取失败当成功。 |
| 实际 portable CLI | 空页面738ms exit0；受信设置静态页面可渲染 | 不含交互/模型。第一版参数误拼报 Multiple targets；第二版缺 headless 内部URL支持开关落到新标签；第三版使用该版本 Chromium 正式支持开关，看到初始读取骨架，未证明 Host ready，不当设置可用验收。 |
| 普通包 Playwright | 原 launchPersistentContext 180023ms 超时保留 | 未执行到 settings 导航；不能归因设置页白屏、模型或 Host。原保存日志截断，握手具体原因未知。 |
| 手动 CU | 未完成 | 工具无法可靠识别 Windows 当前URL，按策略停止；没有换 GUI 输入通道规避。 |

实际代码、日志和截图已独立审查，不要求用户重测来替代这些回归。前一执行 UI 阶段的双模型各10步、各29轮/7次成功压缩及持续429受控故障证据，见 execution-process-closeout；本次8项UI产物无漂移，但没有把它们称本包每一条路径重新验过。

## 打包与元数据

旧 20261126 包保留，新候选在 `.artifacts/lan-pilot-20261127/portable/Aegis-Pilot-20261127`。包无公司默认模型卡、开发 Key、Profile 或模型权重。API 连接仍需用户配置；搜索/模型的网络不是离线依赖。

复制后的 Node 与受信原件同哈希，但曾继承 Low integrity，实际进程只能低完整性运行、写 Temp 失败。限定新包私有文件、逐个校验原件/单硬链接后，将30个PE和2个launcher的 integrity label 设为 Medium；文件字节不变。没有递归重置仓库/父目录 DACL，没有关系统安全策略；未保存完整前后 SDDL，不能声称所有ACE字节未变。原失败、三方对照和独立审核均保留。

新的 stage-with-integrity.ps1 将 staging 与限定规范化串联；wrapper仅语法检查，本次实际构建是同两个步骤先后执行，未另重建一遍。最终 manifest/压缩解压后检验单独记录，不能以“已生成压缩包”代表已验收。

C 另发现9处旧开发路径为 pnpm 元数据和内部 CLI wrapper。正式 Provider 通过 process.execPath/解析 cli.js，不走这些wrapper；记P3维护边界，本阶段不扩成依赖重构。

## 仍不能关闭

Firecrawl 在当前网络的公开地址策略拒绝仍存在；上游列出工具、RPC回包与真正网页正文成功是三件事。普通包窗口完整验收、异机/并发仍缺；COM收尾、长路径验收探针及自动化握手原因继续分项。复杂跨站、后台新页身份与原文件自动交付仍在原台账，不因用户允许先收核心就标记已修。

这些限制已写入候选说明。无自动换计费提供方、无静默重做已发生网页操作；失败和未知状态继续以正式事件为准。
## 最终载体与搬迁补证

最终候选为 `.artifacts/lan-pilot-20261127/Aegis-Pilot-20261127-candidate-clean.zip`，554649343B，SHA256 `3aa1a9054ed67a6db050ea45ba95fd4d3b31c24873790738721d54699bd5a6c1`。manifest SHA256 `52f9d9c40301e901658673270dfb097f372230347389130d120749f297b25a83`；31773载荷文件、1150452513B，另1个manifest。C已独立复算ZIP hash、中央目录名字/大小与manifest对齐，无加密/符号链接/大小写碰撞。

最终扫描逐文件计算hash，同时将授权Key以UTF-8/UTF-16LE精确字节比对，均未命中。不能据此证明任何未知凭据都不存在。初版文件名规则误把14个依赖Default*.js当Profile，原失败保留；先独立枚举定位规则错误，再改为精确运行状态文件和顶层目录检查。没有修改产品或削弱已知Key扫描。

清单检查还发现试跑生成的browser/debug.log和Dictionaries/en-US词典均不在构建runtime_deps。已核固定路径后仅将这两文件移出候选到runtime-generated-isolation，旧压缩包留在lan-pilot-20261127/rejected，明确不得交付；随后v3要求所有4769个browser文件与构建依赖严格同集。没有删除Native源树或用户Profile，也没有把原始zip记录覆盖成成功。

clean包实际解压到全新Temp目录，31773载荷逐一验证SHA256/大小/名字，零多余文件或外链，exit0。搬迁后的实际启动器CheckOnly通过，Local/Chrome/Node/cwd/PATH均在新根目录重生；实际提取Node进程为Medium SID S-1-16-8192，Temp与workspace写入成功。使用提取包自身SDK/Host与离线MCP，7.178s Host就绪，搜索+scrape/map注册目录存在、公司seed与用户provider为零；这是服务装配，不是网页正文成功。

另做普通头部portable进程启动观察：窗口句柄和进程存在，但45s内没有settings/Host ready，原exit1保留。独立检查新鲜Profile会话仅新标签页、没有目标settings；匹配构建树Chromium的url_util.cc启动URL合同明确，桌面命令行只允许精确reset设置页，其他chrome设置路径不会作为启动目标。本次探针的“传settings URL即可启动该页”前置不成立，不能把45s叫模型或设置页卡住。未为测试放宽该启动保护；普通窗口点击设置/侧栏的完整验收仍缺。详见normal-startup-probe-contract-audit.json。

载体最终补审见portable-review-c的追加小节及portable-final-carrier-review-c.json。压缩包是带明确开放门槛的本机集成候选；不是正式发布、异机/并发或整体验收通过。
## 最终同包连续回归：新阻断，暂不分发

固定最终clean载体之后，再以它实际解压的助手、Node与services-only接线运行原十步连续Native场景；不使用旧bootstrap假route。只复制现有artifact driver绑定实际包路径/Host imports/Node，运行前B逐diff审查任务和断言未减弱。Node在读取Key前验证execPath，helper/driver/launcher身份均记录。Native仍是包外匹配测试引擎，添加与qa3相同的测试平台AX隔离，未改产品。

- Gemma4 `dp-g4f1`：10步检查全部通过，同SID，真实Exa、实际填表/拒绝后不修改、CU后数学、同轮下一step插话17、带待发消息用户停止、仅处理原pending ID后答42、取消共享后普通聊天；9 completed+1 user-aborted，Native和controller均exit0、无强杀、280个包内dist/skills文件及配置摘要前后相同。C独立核165条原始JSONL与导出逐项一致。填表有1次观察快照需更新的安全拒绝，后续纠正并实填；操作记录确显示对应“未成功”，不说全程零工具错误。
- Gemma该组实际另发生2次官方自动压缩，后续recall成功；driver原notCovered的“未执行压缩”属于设计描述，不能覆盖真实日志。当前裁定“未做专门压缩压力验收，本次实际观察2次成功”，原报告不重写。
- DeepSeek `dp-dsf1`：正式7 completed+1 user-aborted，Native测试引擎exit0，但controller最终exit1。T6模型确在同turn下一step回答17；正式end后5.309s界面仍只有3813/应4223去空白字，约8.044s后才完整，是真显示时延，不能按模型没听插话处理。T8 user-abort后原pending ID一直存在，未claim、无T9、无额外工具；恢复guard仅在约735ms查一次，入口未就绪，未点击，不能把本次说成队列丢失或永久不可继续。恢复及其后普通聊天两步未覆盖。

因此候选门槛未过，不交付分发；`lan-pilot-20261127/candidate-gates.json`与“暂不分发”说明已标记。clean压缩包保持原样作固定失败基线，不能用打包/原生单测通过覆盖controller失败。

根与B正在核一个共同原因假设：现有client/server poll carrier每个logical stream每次HTTP往返仅传1packet，快模型小delta可能在通道中排队；session运行态先idle，正文事件及终态窗口后到，可能同时影响显示和继续入口。源码存在该机制，但还不能断言它是唯一根因。C将通过不改产品的官方Host/Client固定小delta与RTT对照量化；方案先独立审查，未做生产补丁。
## 11-27 后续 b 候选裁定

旧候选A和dp-dsf1红例不改。后续已在明确方案、受控红绿和双审基础上，仅窄修本机HTTP载体积压，准备独立后缀b的候选。该b最终ZIP全新解压31,773文件hash通过、独立载体审查通过；同一解压Node/Host/UI下Gemma/DS各10步真实Native连续链、真实配置nb-model1均通过，原停止/待发/仅继续/压缩实际命中。

最新状态与准确包身份见[HTTP与最终b收口](2026-11-27-http-stream-throughput-closeout.zh-CN.md)，包外candidate-gates为 CORE_INTERNAL_TRIAL_CANDIDATE_PREPARED。普通人工窗口/异机并发、公开正文及复杂CU仍未获得验收，不以本b覆写上文失败历史；尚未外发。