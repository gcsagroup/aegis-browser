# 便携候选只读交付审查 C（2026-11-27）

结论：当前快照未发现正式启动链必须依赖开发目录、预置公司模型或假模型路由的阻断。包内依赖静态闭包成立；这不等于已完成搬迁启动、Native 侧栏或联网服务验收。清单尚未生成，当前结论不能替代最终冻结后的完整性检查。

审查对象为 `.artifacts/lan-pilot-20261127/portable/Aegis-Pilot-20261127`；机器记录为 [portable-review-c.json](../../../../.artifacts/lan-pilot-20261127/portable-review-c.json)。只读取文件、解析 JSON/包元数据及 PowerShell 语法；未执行候选脚本或包代码，未启动浏览器、Host、MCP 或模型，未联网，未修改候选。统计发生于 build-info/说明与 manifest 后续定稿之前。

## 已核事实

- 共 31,774 文件、1,150,903,255 字节；无符号链接、外部链接、损坏链接或读取错误。102 个直接依赖版本全部吻合。遍历 assistant、Firecrawl 和 bundled npm 的 540 个物理包目录，1,115 条非 optional dependencies 引用均可在包内解析；未发现必需依赖缺失或落到外部目录。此为元数据解析，未证明可选、peer、平台、动态模块及二进制加载的全部运行行为。
- 启动脚本所需浏览器、Node/npm/npx、Firecrawl Local、firecrawl-mcp 入口和助手入口均存在。Firecrawl MCP 为 3.41.0，npm 为 11.19.1。Node SHA256 为 `66e43517e90be6151a17e2e739f001501a582214938477886281dd31113ffe54`，与 build-info 一致。10 个关键助手产物/包文件与当前工作树构建逐一 SHA256 相同，明细留在 JSON；本轮没有独立复算整个 Native receipt 与所有浏览器文件。
- 默认配置仅有 services-only、Exa 搜索和 Firecrawl MCP；没有 baseURL/model/alternatives/bootstrap 路由，搜索未被关闭。文本扫描中旧公司地址和 unused-bootstrap 均零命中。未枚举到开发 Profile、会话日志、Cookies/登录数据库或 credentials 文件。只将授权 OLLAMA_API_KEY 在内存中作精确 UTF-8/UTF-16LE 文本布尔比对：可用=true、命中=false，不输出值。覆盖 23,354 个文本文件/300,654,231 字节；二进制和敏感文件名未读，另跳过包内公开示例名 `services/firecrawl/node_modules/firecrawl/.env.example`。因此不能宣称已证明任意未知密钥或二进制均不存在。

## 搬迁与启动职责

`Start-Aegis.ps1:3–9` 从自身目录计算浏览器、Node、助手与 Firecrawl 路径；`:20–28` 默认写独立 LocalAppData/AegisPilot/20261127 Profile，分离 npm user/global 配置和 cache；`:29–47` 每次从模板重写 deployment.json，注入当前包的 Firecrawl command/cwd、Chrome、Node PATH 和 offline 配置；`:49–51` 将当前绝对路径交给 Native。PowerShell 仅做语法解析，错误数为 0。

Host 的 `src/host/host.ts:181–195,217–247` 每次重建产品 composition，并以当前包 appAnchor 创建官方运行时解析；用户 patch 仅首次初始化，不借搬迁覆盖用户模型设置。由此可支持“冷启动时重新生成产品持有的绝对路径”的静态判断；没有实际搬目录运行，不能声称已验证重定位。旧进程尚在时，同 Profile 的浏览器复用机制也不能等同冷启动。

注意 `-CheckOnly` 不是纯只读：`Start-Aegis.ps1:23–47` 仍会创建独立 Profile、npm 配置与 deployment.json，本审查未调用它。

## 一项非阻断维护边界

发现 9 处开发目录字符串：`assistant/node_modules/.modules.yaml` 的 pnpm store/virtualStore 元数据及 8 个内部 .bin CMD/PowerShell 包装脚本中的旧 NODE_PATH。它们不是当前正式入口：Host 直接调用官方 boot；包内 `@deepseek-ai/dsh-experimental-browser-use-playwright-mcp/lib/index.js:26–43` 用 import.meta.resolve 找到 MCP cli.js，再由 process.execPath 启动，不调用 .bin。故本轮不把这些残留判为正式启动失败，也不要求扩成依赖重构；它们仍暴露开发路径，手动使用这些内部 CLI 或在包内重跑 pnpm 不属于已验证便携入口。后续可在打包流程中处理，不应临时改官方运行包。

## 交付边界

当前 build-info 自称 staged-not-yet-package-validated，manifest 尚无。应在最终 metadata 定稿后生成 manifest/zip，并以解压后的新短路径验证 launcher CheckOnly、实际 Host 服务 schema 和 Native 入口；这些后续结果应独立记录，不能倒填为本次只读运行证据。新 service-only 生产 seam 只有三处；本审查复核入口与静态产物，没有将已有受控 Host 或其他 agent 的真实测试直接当成本包验收。

## 最终 clean 载体补审（2026-11-27）

结论：最终交付对象为 `lan-pilot-20261127/Aegis-Pilot-20261127-candidate-clean.zip`，不是 `rejected/Aegis-Pilot-20261127-candidate.zip`。本轮独立重算 clean zip SHA256，结果为 `3aa1a9054ed67a6db050ea45ba95fd4d3b31c24873790738721d54699bd5a6c1`，大小 554,649,343 字节。机器摘要见 [portable-final-carrier-review-c.json](../../../../.artifacts/lan-pilot-20261127/portable-final-carrier-review-c.json)。

本轮只读 ZIP 中央目录及 manifest，独立核得：归档、暂存目录、Temp 解压目录的 manifest SHA256 均为 `52f9d9c40301e901658673270dfb097f372230347389130d120749f297b25a83`；载荷 31,773 文件、1,150,452,513 字节，另有 manifest 自身，ZIP 文件项共 31,774。每个 ZIP 文件名/未压缩大小均与清单一致，无多余文件、大小写碰撞、加密项或符号链接属性。4,769 个 browser 文件恰好等于冻结 runtime_deps 白名单（排除 PDB）；清单不含试跑 debug.log 或 Dictionaries 字典文件。先前未生成清单时的统计保留为历史快照，不是最终载体数字。

已读取 v3 扫描、归档、完整解压校验和搬迁验证的实际脚本/报告：v3 对全部载荷作 UTF-8/UTF-16LE 已知 Key 精确扫描，findings=[]；完整解压校验脚本逐文件核大小/SHA256，并拒绝多余文件、外部路径与链接，正式 exit0。此处是核查已完成的全量证据，本审查没有再次读取 31,773 个载荷文件。v1 的 14 项 Default* 源码、类型和映射文件是文件名启发式误报，不是 Key 命中；相关证据及 rejected 旧包均保留，未混作新交付。

搬迁到新 Temp 路径后的 CheckOnly exit0，报告确认重生路径均在解压根下；独立 Node 权限探针报告 v24.22.3、Temp/工作目录可写、完整性 SID S-1-16-8192。实际解压包 Host 使用空模型 Profile 完成官方 Session/Executor 组装，并注册 web_search、Firecrawl map/scrape；没有 aegis-company、用户 provider 或正式 turn，退出0。该证据支持“搬迁后启动器与依赖可用、服务 schema 已实际进入产品装配”，不支持“已成功读取公开页面正文”。

最终 build-info/试用说明已将状态改为本机集成候选并保留 open gates，明确普通窗口、异机和并发未验收。其他 Native/真实模型证据各有其运行范围；此处不将 schema 注册、普通浏览器进程/ready 日志、测试隔离条件下的 Native QA，外推为普通可见窗口的完整验收。原文件自动交付、复杂跨站及整体产品发布资格亦不在此次只读补审结论内。

## Gemma 解压包 Native 十步后核（dp-g4f1）

结论：本组十个用户步骤的实际覆盖成立；9 个正式 completed、1 个明确的用户停止，随后处理待发消息及普通聊天均恢复正常。未发现新增产品阻断。不能将该结果称为普通便携窗口的完整验收：这是 headless Native 手动 gtest 驱动，使用解压包的 Node/助手/服务配置，Native 测试 EXE 来自匹配 receipt 的构建目录，并启用测试专用 AX 隔离。

证据目录为 `.artifacts/execution-process-20261127/dp-g4f1` 与 `.artifacts/settings-repair-20261126/runs/dp-g4f1`。本轮直接将磁盘 session.v4.jsonl 的 165 条事件与 journals.json 逐项比较一致，不仅采用 report.status；另核 XML、原生退出/stdout、所有 runtime before/after 摘要、驱动与 helper 源码，以及四张关键截图。未读取凭据文件，未再启动进程。机器摘要见 [native-gemma-review-c.json](../../../../.artifacts/lan-pilot-20261127/native-gemma-review-c.json)。

| 步骤 | 实际证据与结论 |
| --- | --- |
| 1 记忆 | turn1 正式回答记住海鸥17，seq16 completed。 |
| 2 新闻搜索 | seq27 实际 web_search，seq28 非错误回包含5个真实来源元数据，seq34 completed；答复引用的链接来自该回包。搜索资料标记 truncated；没有正文抓取调用，本轮不核新闻真实性或全文覆盖。 |
| 3 填表 | seq45/46 正式 asked/allowed-once；seq52 applied 后 nextObservation 已读到称呼小林。第二次沿用旧 ref，seq54 observation-required 且 operationDispatched=false；模型用新 ref 的 seq58/59 补正，nextObservation 读到备注下午开会。页面 oracle 同值，提交计数始终0。 |
| 4 拒绝修改 | UI拒绝与正式 seq73/74 asked/rejected 相符；seq75 明确未执行，页面仍为下午开会，seq83 completed。没有将拒绝说成已改成明天开会。 |
| 5 普通数学 | 拒绝后 turn5 无工具调用，正式回答15，seq94 completed。 |
| 6 运行中插话 | 已显示65字、running=true 时提交11+6，seq107 入官方 inbox；原长文先于 seq108 完成，随后同一 turn6 的 step2 于 seq114 答17，seq116 completed。证明同轮后续处理，不证明即时打断旧流。 |
| 7 再问代号 | turn7 仍同SID，正式回答海鸥17，无工具调用。 |
| 8 停止并保留待发 | seq132 入箱的6乘7实际显示为待发；在 running 且已有97字时点停止，seq133 interrupted，seq135 aborted/user。UI显示本轮已停止与同一个待发项，没有自动继续。 |
| 9 仅处理待发 | 正式继续控件触发 turn9，seq140 有旧停止请求围栏，seq142 有只处理待发说明，seq143 才消费6乘7，seq146 答42，seq148 completed。旧长文未增长、无工具调用、待发项消失；截图与正式回答吻合。 |
| 10 取消共享后聊天 | 实际取消共享后，seq157 capture 为 not-shared/sources=[]，pageRead/pageActions=false；seq160 正式移除13个浏览器工具，仍同SID完成书签解释，seq163 completed。 |

填表截图专门复核：`turn-3-expanded.png` 的第三条确为“填写网页未成功”，不是四条全成功；标题“4项、1项未成功”、DOM states 的 succeeded/succeeded/failed/succeeded 与 seq54 的拒绝派发相符。最后补正成功仍保留历史失败，符合逐次执行记录的职责。审批拒绝截图、停止待发截图与仅回答42的恢复截图也与正式日志一致。完成轮次的 DOM 内容比对均最终匹配；其中搜索与插话分别在正式结束后约1.314s/1.665s才收敛，不能把较早采样的短文本当模型截断。此处未验动画、整窗交互、导出或全部可访问性。

身份和关闭：驱动 SHA `edc02663339f5780634348a28ff22a6266d1cf1f2658f672a14b0a4ec51393f6`、helper SHA `76544634992f283658e02c6d95ca35524b6c37059ea8b8208c791b9770296af3` 与报告一致。9个 DOM 方法、judge 判据和全部任务计划与旧 v2 逐段字节相同；新增包路径/用户连接装配没有放宽这些断言。281条 before/after 全相同，其中280条解压包 dist/skills 哈希全部与最终归档 manifest 一致，另1条服务配置摘要一致。chrome.exe/dll 的记录身份同时匹配 receipt 和归档；测试 EXE 只匹配 receipt、不在交付包内。XML 为1 case/0 fail/51.706s 且 uia_isolated=true；Browser.close 核到相同 PID/监听归属并确认回执，gtest正式OK，OS退出code0、signal=null、forcedKill=false，关闭耗时401ms。WebSocket关闭码1006不被单独当成成功，成功依据是上述正式Native/OS终态。

补正一个报告范围描述：原 notCovered 写“Compression is not exercised by this driver”，但磁盘正式日志实际有两次自动压缩（turn6 seq98–101、turn10 seq152–155），均 start/summary/end 结清，之后步骤继续正常。准确口径应为“未设计专门压缩压力验收，本次观察到两次官方自动压缩”；本组不能替代长轮压力或全部历史语义验收。

本组用户连接由真实现有 model-settings 服务预先写入，正式模型来源均为用户 provider 的 gemma4:31b/openai-completions；没有用受控模型冒充真实 Ollama。它没有重新验收手工配置对话框，也不证明公开正文读取、复杂跨站、文件交付、异机或并发。普通可见便携窗口仍保留独立验收边界。
