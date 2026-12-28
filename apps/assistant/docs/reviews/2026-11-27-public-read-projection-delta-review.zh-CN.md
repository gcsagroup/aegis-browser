# 公开读取投影修复：独立增量审查

结论：原 blocked 双红的修复方向成立，实际六个官方 Host/Client + stdio MCP 投影用例均已转绿；仍有一项源码保真缺陷，以及冷重开验证未完成，当前不能关闭本阶段。

本轮只读四个产品源码、public-read-boundaries、Firecrawl Host/peer 新用例、计划、rc.1 官方调用链和六驱动 patch；没有构建、执行模型/浏览器或修改产品/正式测试。阅读时源码 SHA-256 与逐项清单见 [机器记录](../../../../.artifacts/settings-repair-20261126/public-read-projection-delta-review.json)。原冻结报告保留，不把本次授权 delta 当冻结哈希漂移。

## PR-D1 / P2：保留上游已知 truncated

位置：[firecrawl.ts:143](../../src/host/firecrawl.ts:143)，关联 [public-read.ts:6](../../src/public-read.ts:6)。

当前 inspectPublicRead 返回 outcome/markdown，却不保留原顶层 truncated。对小合法回包 `{markdown:'prefix', blocked:null, truncated:true}`，unknown 必须正规化；本次没有超过输出上限，prefix未再裁剪，serialize最终把 truncated 写成 false。小多块文档重新包裹也可能丢失原节选标记。

这是源码闭合推导，本子 Agent 未运行 Host 重现。unknown 表示判读未完成，truncated 表示资料已有截断；两者独立。建议只从预算内完整 top-level 文档保留明确的 truncated:true，并与本次裁剪条件合并，不递归解释 markdown 内文字。应增加一个小 nullable-blocked + truncated:true，以及多文档原标记的 Host 反例。

## 已核通过的设计边界

- 实际 rc.1 MCP canonical value 是 `{content,structuredContent?}`，value不写 durable events；result.content才进入正式tool/result。新实现从原blocks判读，在canonical仍保真且≤120000字节时透传，否则用accept.content写同类有效JSON，没有第二状态库。
- 没有优先使用实际样本丢blocked的structuredContent。顶层true判失败，null/预算不足/截破JSON判unknown，普通资料returned不保证全文；内层markdown字段无效，合法数组仍是资料。
- 1MiB UTF8、64原blocks有显式准入：先字符下界检查，TextEncoder临时分配有界；不先join/filter整个大回包。超过块预算的getter以及JSON.parse调用数反例能够保护资源边界。
- 最终包裹走JSON.stringify，二分适配完整JSON UTF8字节，URL和转义都计入；prefixEnd保护surrogate。正常大资料不被统判失败，unknown不伪造isError。
- 其它post返回内容覆盖时，按已接受content判读，不从raw value旁路重加被覆盖内容。accept.value、block及原工具错误均保留官方管道处理。
- Host四态说明已进入required facts；Client的pageReadUnknown/unknownReadHosts与failed事实分开，regeneration显式继承，整轮tail投影自动保留evidence。未改旧journal、未重放工具。

## 日志与验收限制

- 已独立读root的 public-read-red-tests.log：22项，10通过/12失败。六个Host投影case均红，其余预算/截破JSON等红例与正对照可区分。
- 已独立读root的 public-read-and-driver-green-tests.log：111项，103通过/8失败/0跳过。六个来源投影Hostcase全绿；八个连续replay都在settings错误反馈处失败，不能写全green。
- 新Host6case只核live binding正式事件、下一实际controlled request及projectTranscript，没有关闭后同Profile冷重开。最低仍需核原JSONL的四态、cold retain不调用模型/工具、cold projection一致，显式新问当前收据不借旧turn事实。
- parser-budget.json是Node24.22.3合成资源测量：普通文本JSON<1ms，flat array最大4.681ms，deep array最大93.789ms/约30.4MB heap。上限是产品选择，不是上游保证或行业标准，也不证明真实产品延迟。

## 六个测试驱动附审

app-behavior与manual exploration改走可见菜单Stop，保留aborted/user、取消次数、草稿与SID，方向正确。file-app对无Native的设置入口hidden断言符合职责，原零工具/单模型请求未删。Firecrawl small blocked改核正式failedReadHosts，避免绑定已删长notice，但没有因此关闭独立的错误可见性缺口。

model-picker给受控路线明确32768容量并从官方resolveModelInfo核实，同时补无容量目标正式失败与显式恢复反例；没有把受控模型冒充真实Ollama或删掉负例。

interleaved-replay改点真实菜单、验证固定安全错误及SID隔离的意图正确，但八失败尚待定位。失败artifact的return-and-change-sharing阶段users仍为0，驱动回A未等完整binding装载；settings.openSettings又会被releaseBinding的generation fence退休，属于可检验竞态假设，未确认为根因。不能直接判成过期测试，也不能延长timeout/删可见性断言使之通过。

本阶段仍应修正PR-D1、补最低冷恢复并解释八replay失败后复查。来源事实修复不自动关闭继承的无资料失败/unknown可见性问题，也不恢复用户要求删除的长段找补。

## 终版窄修源码复查（2026-11-27）

当前结论：PR-D1的源码问题已修正，设置导航的职责拆分也按第二轮确认方案落地；本轮未发现新增阻断。下面是对前文待办的更新，不以旧green或旧冷恢复替代终版执行。

- inspectPublicRead现在累积已知truncated:true及failed，不再遇到blocked:true就提前return，因此可继续保留预算内后块的节选事实。Host输出truncated并入inspected.truncated，原节选不会因unknown重新包裹变成false。
- 新增upstream-truncated-unknown和small-blocked-after-truncated两个官方Host用例，修前review-red四红中的两项确实验证本缺陷；终版green2已观察到这两项转绿。原six来源case仍保留RPC成功、合法JSON、字节上限、下一请求和Client四态边界。
- ConversationSettings.openSettings仅做Profile固定请求、coalesce/disable与!disposed安全错误反馈，没有异步close，也不借用SID权限generation吞导航结果。history configure和model-picker configure各自在激活时同步关闭原菜单；history已hidden时不会再settings.closed。旧success因此没有权限关闭后来菜单。
- Native权限current(version,SID,panel)和revoke围栏保留。app把operationError清理移到新select意图起点，loaded完成不抹中途产生的新Profile错误；select自身generation迟回判断未删除。
- 独立新增settings-navigation-generation.test.ts的9个unit边界已纳入统一build；本子agent只做过语法解析，终版执行由根统一进行。旧settings-dialog合同已更新为同步消费菜单，未恢复旧异步关闭逻辑。
- 前版public-read-cold-gvmAW6的driver、report/audit及disk journals已独立读取：22/22，真实dispose后同Profile重开、retain-only零模型调用、相同持久结果/投影/copy/export、regen不重读、同SID新轮/新SID不串来源。该证据有效但早于本次最终truncated窄修；最终版按原artifact再跑一次仍待根确认。
- 截止本次复查，public-read-and-settings-green2-tests.log仍在运行，已观察原连续replay设置反馈失败分支转绿，但没有提前给总数PASS。原始103/8日志保留为修前证据。

本次追加只写审查产物，没有改产品/测试、构建、模型或浏览器动作。源码哈希写入机器记录followup，后续终版自动执行与冷恢复结果仍应单独补记。

## 终版冷恢复证据已核（23/23）

已独立核对 [public-read-cold-EUNwcA/report.json](../../../../.artifacts/settings-repair-20261126/public-read-cold-EUNwcA/report.json)、audit.json、driver-at-run.mjs及实际复制的磁盘JSONL。23项全通过；17项source/dist/driver SHA-256全部重新计算匹配，run驱动副本也匹配。before-dispose及final的三份磁盘副本大小/哈希匹配报告。

原盘三条tool/result.data与before-dispose、cold-retain-only官方API结果逐项相等：failed的blocked:true/292B，unknown的blocked:null/120000B，returned无blocked/120000B；三条RPC仍成功且truncated:true。首条是小blocked在前、上游truncated在后，直接保护本轮‘不得提前return丢后块’修正。实际peer记录仅3次；冷retain零模型调用，重新回答不重读，后续同SID新轮/新SID的当前收据为空，copy/export与冷投影一致。此处是明确controlled adapter/stdio peer，不是真实模型或真实网页验收。

因此原报告中最终冷恢复待办可关闭。统一green2另已自然结束：187项，186通过/1失败/0跳过；剩余#120是Native model-picker打开设置失败反馈超时。不能由来源冷恢复通过宣布整个设置/产品验收全绿。

## Firecrawl启动条件只读核对

已找到本机官方crate源码 firecrawl-local0.1.1/src/main.rs:181–221：Local先绑定本机随机端口API，再启动PATH中的npx.cmd -y FIRECRAWL_MCP_PACKAGE，stdio直通。FIRECRAWL_CLOUD=off只管API的cloud路由，不会禁止npx解析/获取包。Engine只预先找浏览器路径，Chromium按请求lazy launch；FIRECRAWL_CHROME_PATH与MCP握手就绪是不同阶段。

| 条件 | 旧candidate-local-plus-search | 便携Start-Aegis.ps1 |
|---|---|---|
| npm执行目录 | 未配置cwd，继承启动目录 | services/firecrawl，已有固定3.41.0依赖 |
| Node/npx | 未覆盖PATH，SDK仍继承父PATH | tools/node优先；npx.cmd用相邻node.exe |
| npm网络/配置 | 未显式offline/独立配置 | offline、独立cache、两份不同空user/global rc |
| MCP package/cloud | 3.41.0 / off | 3.41.0 / off |

便携npm11.19.1的libnpmexec源码先加载cwd localTree，精确版本已在树中即可使用，缺失才进入manifest/cache/install。因此这些差异确会影响进程何时能开始MCP协议；CheckOnly只核文件、版本并准备配置，不是MCP ready探针。

旧firecrawl-local-live-final探针connect明确仅给10秒signal；记录只有McpError，没有connectMs、后续call/outcome，也没保留stderr/错误码/子进程退出事实。可确认尚未完成连接，不能确定是超时、退出、Node/npm选择、包解析或协议失败，更不能算网页正文读取失败。配置中的60000ms是工具调用预算，与探针连接signal不是同一个时限。

offline v1–v3探针把同一empty.rc同时用作user/global config，v3的382ms double-loading错误是驱动错误；便携脚本实际用两个不同文件，不能据此反证包。修正后的v4报告connect12586ms、list107ms，说明该部署直接MCP在12.586秒后就绪；随后scrape103ms、isError:true/failed、114B，只证明收到正式失败回包，没有读成功。

v4就绪超过旧10秒窗口，支持‘启动窗口可能不足’的假设；尚非旧失败的因果结论。旧Local EXE SHA为598743…，便携为f8338…，二进制也不相同，不能把差异归为单变量控制实验。本轮读官方crate源码说明启动机制，未证明两EXE与该源码逐字等价。

直接tools/list可用，也不证明原自然组的模型请求见过Firecrawl schema。自然组须读实际request schema；此处不从ready、工具名目录或受控Host调用推导模型曾获得能力。全程没有启动Firecrawl、模型或浏览器，没有新增网络请求、产品修改或凭据输出。

## 后续事实补记（2026-11-27；仅证据更新）

1. 新增旧配置直接组件探针 [firecrawl-old-v1-startup/report.json](../../../../.artifacts/settings-repair-20261126/firecrawl-old-v1-startup/report.json) 已核：connect阶段在总2591ms时失败，McpError/-32000，stderr稳定包含npm EPERM及环境的AppData/Local/npm-cache。该次失败已有明确缓存权限证据，不能继续只说‘可能尚未ready’。此结论仅属于这个新增直接组件样本，不能回溯断言最早只存errorName的10秒样本或原Native组有相同原因；未修改缓存权限或重跑服务。

2. 新冻结 repair-closeout-freeze-v2 的manifest共201路径，相比原冻结18个delta，7生产/11测试辅助；manifest SHA-256为 d49fb375543404b6cdbe2e455ab161258aa2f0addbd97c419b3845ff9f578dde，已核文件哈希及计数与root-final-identity-audit一致。根最终身份审计记录PASS、0漂移、7个runtime模块。这里没有重新执行201路径身份审计，也不表示本子轮又全面双审201路径，更不等于全部测试或产品验收通过。最新总体收口及剩余边界见 [scoped-repair-closeout](2026-11-27-scoped-repair-closeout.zh-CN.md)。
