# 会话与共享规则：独立方案审查

日期：2026-12-06。审查对象：[ADR-030 草案](../ADR-030-conversation-and-shared-tabs.zh-CN.md)。本次只读核查产品源码与本地 Muse 分发片段；没有修改产品、构建或测试，也没有启动新的 Muse 操作。

## 结论

方向合理，草案还不能整体放行实施。问题集中在几处尚未闭合的边界：现代会话的同窗口只读资料入口、创建时会话身份、视图与任务生命周期、恢复依据，以及编辑分支和大目录的可发现性。它们可以分阶段补齐，不需要另建执行内核或全局会话主库。

下述“现状”是本次直接读到的源码；“建议”是设计判断，不能记成已实现或已验收。根代理需复核并更新方案后，才开始对应阶段产品修改。

## 阻塞与前置

### P0：自动共享必须连到同窗口只读入口，不能只写 pins 和界面

已确认：

- `src/browser/native-client.ts:2948-2954`：conversation-view 的 prepare 始终返回 `sources: []`，仅将 `owner.linkedReads` 暴露为只读引用元信息。
- 同文件 `2774-2775`：现代 readAvailable 要求 `linkedReads.length > 0`；`2888-2891`：实际读取也只能从该冻结集合查目标。
- 同文件 `1526-1528`：linkedReadChoices 排除当前 context。
- Native `assistant_browser_broker.cc:1991-1997`：对应 scope 明确拒绝目标与 origin 为同一 context。

因此，新增标签已经自动 pins 到 A、侧栏显示共享，不代表 A 的正式现代轮次能按需读取该同窗口资料。这会重现“明明显示了网页，助手仍说看不到”。`adopt_current` 属于接入原页的工作能力，不能作为补齐只读权限的替代。

建议：在自动共享体验对用户开放前，明确同窗口资料目录、冻结、纯只读证明、工具发现和读取出口校验的完整合同。尽量复用现有 registry/capture/read_page 与严格 reference 校验；可以扩展相应窄合同，但不能把 pins 等价成 CU 授权，也不能沿用旧物理 SID 冒充现代聊天身份。

关闭条件：A 聊天/B 当前页、本地 A 资料和跨窗 A 资料都可按选择读取；没有 CU grant/操作；撤销、改文档、结束租约和迟到结果仍拒绝。正式 Host/Client 回执与真实侧栏发送均要覆盖。

### P0：现有 creation.sourceSessionId 不是“创建时所选聊天”

已确认：

- `src/browser/session-service.ts:111-137` 只从既有物理绑定或特定创建元信息继承 SID，独立活动页最终可调用 `factory.createSession()`。
- Native `assistant_tab_data.cc:159-169` 的 Capture 从源标签 `data->binding()` 取 source_session_id；`202-205` 的独立新标签没有所选聊天 SID。
- 同文件 `171-174` 的 creation 在首次提交后不可被晚期改写。
- Native 会话视图存放在 `assistant_browser_broker.cc:207-216` 的 Surface，而非每个标签的 binding。

仅在 ensure 的异步等待中读取“现在的 view”会把创建于 A、稍后才处理的标签加入 Y。将旧 sourceSessionId 全部改解释为视图 SID，又会损坏已有任务 A/RID 归属。

建议：先在实际 Native 用户创建入口冻结已确认会话选择，区分用户创建、助手任务与无法确认的脚本/unknown/pending；没有创建时证据就保留未关联，不在晚期随便挑一个聊天。所选聊天的事实仍由现有 Native 所有者提供，不给 TS 新增另一个 current SID 主库。

关闭条件：正式创建会话数量断言；A→Y、A→Y→A、异步创建、旧页点链接、任务创建和用户创建交错均不串归属。不得只测“最终 UI 仍显示 A”。

### P1：收起、销毁面板和重启的恢复依据目前不足

已确认：

- Native `assistant_browser_broker.cc:211-214` 明确将 conversation_session/stamp 标为内存事实、不恢复。
- `CloseSurface:1022-1046` 会退休该 Surface 的导航/读取并删除 Surface；`SetSurfaceVisible:1048-1078` 在隐藏时轮换 stamp、退休对应能力。
- `assistant_tab_data.cc:126-138` 的实际浏览器恢复数据只写绑定 SID；`140-157` 仅恢复该绑定。没有在这一恢复合同中保存所选视图或共享集合。JS `TabRestoreBinding` 有 sharedSessionIds 类型，不代表 Native 恢复格式也存了它。

建议：草案将“复用现有恢复身份和共享记录”细分为三件事：同一 Surface 隐藏/显示、Surface 销毁后重新建立、浏览器进程重启。明确各自可用的正式事实和缺失时的安全降级；新 owner/stamp 不能恢复旧输入租约。不能把当前页的旧绑定当成恢复用户所选聊天的唯一依据，也不能宣布共享撤销已跨重启持久化，除非新增并验证了相应 Native 恢复合同。

关闭条件：在 A 聊天/B 当前页关闭重开面板仍回 A；进程重启后所选聊天和取消共享按明确规则恢复；任一恢复记录均不能复活正文或输入授权。

### P1：运行中新建/切历史与当前租约拥有者有冲突，需要先收紧规则

已确认：

- UI `app.ts:357-365` 将当前轮运行包括在 workspaceBusy 中，运行时不接受 openWorkspace；新聊/历史按钮也依此禁用。
- Native `assistant_browser_broker.cc:4245-4249` 在换视图时退休同 Surface 旧 stamp 的 ViewOwner 导航绑定。

草案的“显式新聊不取消另一条聊天已接受轮次”如果只表示另一个窗口或没有正在运行的本窗口任务，是合理的；如果表示同一窗口可以任意换聊天、旧任务仍继续操控，就超出了现有拥有者合同。

建议：本轮明确保留本窗口当前轮运行中新聊/历史门禁，普通切网页仍完全可用；终态或 Stop 后再显式切聊。另一个窗口的既有任务不受影响。不要为此阶段临时引入脱离 Surface 的后台任务调度器。若未来要支持同窗口跨聊天并行，应另定目标和能力所有者。

### P1：显式编辑/分叉也会换正式会话，不能被“只有新聊/历史”排除

已确认：UI `app.ts:1700-1712` 调用 editQuestion，可能选择官方返回的新分支 SID。`1687` 仍有按 liveBrowser.sessionId 与编辑 SID 相等的物理页门禁，即使前面已拿到现代 conversation 变量。

建议：方案明确“用户显式编辑旧消息、分叉等沿用现有 DSH 正式分支合同”，与普通切网页区分；规定新分支草稿、引用和附件如何冻结/移交。上述物理页门禁是需根代理复现的潜在现有缺陷，不在本次只读审查中直接修改或宣布成立。将 A 聊天/B 当前页编辑、分支后再切页发送列为本轮组合回归。

### P1：大目录分页还需要模型可发现性的合同

已确认：`browser/context.ts:3`、Native `assistant_browser_broker.cc:75` 当前共享目录上限均为 10；Host `browser-context.ts:35-37` 另有每轮来源 10 和正文 12000 的限制；Native `76` 的工作页上限是另一个职责。现代只读可读目标还受本轮 linkedReads 冻结集合限制。

“UI/Native 目录可以分页”本身不能保证模型发现非首屏来源。只把前 10 页元信息发给模型而没有可用的只读目录翻页能力，会继续造成已经共享却不可达。把所有长标题/URL 永久塞进每轮提示，也不是目录/读取预算分离。

建议：在扩容阶段定义目录的总数、范围、cursor/版本、截断可见性，以及模型经哪条现有或扩展的只读入口按需发现其他页；目录与正文都进入正式、可追溯事件，但不授予额外 CU。不以任意大常量替换所有 10；保护数值由 UTF-8 帧大小与真实侧栏压力实测决定。

## 其他核对结果

- `session-service.ts:237` 和 `browser/context.ts:251-261` 在关闭页时移除活记录及共享集合，符合“历史保留、活页退出”方向；不证明浏览器重启恢复已完成。
- Native pins 是按 context/session 保存的窗口内完整集合。方案所说“两个窗口不要整表互相覆盖”不应演化为 Profile 全局共享镜像：先保留现有窗口范围，用授权版本/CAS处理同一 owner 的并发。
- 撤销共享与 CU 结束分开、历史元信息不恢复活权限、unknown 不污染下一轮、背景工作不抢前台、任务终态清理而非超时猜测，这些方向没有发现方案层面的权限扩大。
- 新窗口第一次选择哪条会话、没有活 Surface 时创建普通页如何归属，需在阶段 1 规则中明确。不能默认为“最后一次任意窗口写入的聊天”，也不能到重新打开面板时补认为当时当前聊天。

## Muse 对照的证据边界

本次直接阅读 `.artifacts/muse-comparison-20261204/muse-static-2.1.30/panel-Ee.txt:1-5`：active tab 使用当前窗口查询与窗口 ID 过滤；active_tab、tab_attached、tab_closed、reply_to_task 分开。它支持“当前浏览位置、显式接入和任务不是同一事实”的判断，不能推导服务端全部会话/授权逻辑。

父聊天本轮的实际 CUA 记录显示 Tea→GitHub 后旁聊 ID 未变化，显式接入之后可以继续工作；两轮“看不到”只是可见失败，原因仍未由远端日志确认。[Meta 浏览器说明](https://www.meta.com/help/superintelligence/2124746764949121/)与[聊天说明](https://www.meta.com/help/superintelligence/1331373868832401/)分别说明工作标签组/接管和主聊/旁聊，没有证明所有普通标签自动共享。草案对这部分的限定是正确的。

## 建议的最小第一阶段

1. 修订方案中的上述阻塞，冻结本窗口运行中新聊门禁、编辑分支例外、无 Surface/新窗口初始化和恢复降级规则。
2. 第一小阶段只做“真实用户创建时的会话归属快照＋不为普通新标签额外创建正式 SID”。不改变正文读取与 CU 门禁，不同时做容量扩张或全量恢复重构。
3. 用 Native + TS 受控竞态和真实 Host 会话数量断言验证 A→Y/ABA/用户链接/任务页/脚本页/双窗口。先审查，再串行修改；不要在 ensure 内从最新 UI 状态补旧创建证据。
4. 在同窗口只读资料完整链路及新聊种子事务通过前，不把“自动共享”作为已完成的用户体验发布。后续扩容和图标/灰字按原台账继续，最终三遍真实侧栏组合验收保留。

本审查没有运行测试，因此没有新增 PASS 数字；通过单测、Native 编译和真实模型验收仍须分别记录。

## 2026-12-07 限定复审：第一小阶段 1a

复审对象仅为 ADR-030 新增的“第一小阶段具体合同”，不是完整新标签、重启或容量方案。根代理已将运行中新聊/历史/编辑门禁、编辑分支例外、当前恢复数据的局限和模型目录发现入口写入方案，并将本地只读闭环列为 1a 前置。

### 结论：允许按窄合同实施

复用现有 `context/reference-scope/reference-read`，已授权的同窗口页面加入纯只读目标集合，并继续检查 Native view/stamp、活 RID、pins、grant revision、目标文档及读取出口，可以实施。没有发现必须先引入新会话数据库、调度器或放宽旧 CU 门禁的理由。

能力版本合同清楚：`linkedViewReadVersion=1` 仍只支持显式跨窗引用；等于 2 才支持本地已有共享文档＋显式跨窗；未来未知版本不启用该能力。不能使用 `>=2` 猜兼容，也不能把失败回退到旧 source-bound 读取或 `adopt_current`。

现有读取入口在开始处检查目标真实身份、pins 和 revision，出口 `FinishRead:5431-5444、5446-5487` 再检查起点会话租约、目标文档和授权。允许 origin/target 同一 context 不会自动产生输入能力；旧 linked/action 路由可以保留原不同窗条件。无需为这一步改造创建归属或浏览器恢复存储。

### 实现时必须核对的现有耦合点

1. **Native 有两处不同窗检查**：scope 在 `assistant_browser_broker.cc:1992`，read 在 `5284-5287`；必须在 reference 的新能力分支同时处理，旧 read-linked/CU 条件保持。只改 scope 会出现“目录正常但正文读取拒绝”。
2. **不能把本地页计两次，也不能悄悄放松旧容量**：`native-client.ts:2833` 现在把 linkedReads 与 local sharedTabs 相加。本地页并入后该表达式会重复计数。继续维持“本地全部 pins（含空白/不可读页）＋显式跨窗选择不超过 10”的已有外部限制，另保证冻结的可读本地＋跨窗集合不超过 10。此阶段不借此做扩容。
3. **跨窗选择与 proof 不再按原数组下标对应**：`bindConversationRequest:748-749` 现在按 remote selection 索引比较 `proof.grants[index]`。插入本地来源后应按 context/目标文档身份核对，不能错用本地项的 stamp/revision。
4. **同一 RID 重入复用原冻结集合**：`bindConversationRequest:728-747` 已有 matching/重复提交逻辑，增加本地来源时只在首次建立绑定时冻结；后来 pins 或页面变化应拒绝失效读取，不重新扫描并给原请求加入新页。
5. **不预读、不给当前未共享页补权**：读取工具及 Host 仅获得已核准元信息，成功正文才进入正式工具日志。`workspaceCurrentSource` 继续是候选身份，不能因“此刻可见”就出现在本地只读资料中。读取不能启动 Actor、导航、抢前台或额外发出 CU 授权。

### 阶段关闭需要的证据

- v2 正例：A 聊天、B 当前未共享、本地 A 文章可发现并读取；再加一份显式跨窗引用，证明混合 proof 无下标错位。B 不被补权，当前页面/聊天不被切换，无 Actor/CU 调用。
- 边界：全 pins 计数含不可读页、恰好 10 与第 11 份拒绝、同 RID 重入及重复来源拒绝。
- 版本：v1 跨窗正例仍成立且本地拒绝；v2 本地/跨窗分别正例；未来版本能力禁用。旧 linked/CU 同窗负例不因新入口变绿。
- 生命周期：在具备资格的成功基线上再测撤销、撤销再添加、同 URL 新文档、A→C→A、关闭、结束、迟到正文；不能把“从未具备本地读能力所以一开始就拒绝”当作撤销校验通过。
- 实际边界：真实 framed Native 同窗正例及门禁负例、正式 Host/官方 Client 回执、实际侧栏输入框发送；仍与最后固定构建三遍 Flash low 整体验收分开记录。

本次直接查看了 `local-reference-red.log` 与当前实现，确认当前失败包含本地来源缺失/读取未获能力；它是实施前红测，不是实现后证据。本复审未运行测试、未改产品，不新增通过数字。

前一轮的创建时 SID、Surface 交接/重启、目录扩容等问题继续留在相应阶段各自动手前审查；不以这些尚未设计完成的后续项阻挡窄范围 1a，也不把 1a 放行误写为完整方案通过或全目标完成。

## 2026-12-07 阶段 1a 实现审查：绑定竞态待修

本节审的是当前实现，不撤销上一节对窄设计的可实施判断。首次只读检查后，按根代理明确要求新增独立 source 回归 `tests/conversation-reference-bind-race.test.ts`；测试夹具门由根代理维护，审查者没有改产品或构建。

### 已核对的正常边界

- Surface 使用 `referenceReadVersion: 0 | 1 | 2`；只接受明确的 v1/v2，未来版本不推断支持。v2 冻结已有本地 sharedPages 身份，没有预读正文或把未共享当前页纳入。
- 本地与显式跨窗来源合并后仍限制总数；remote proof 按 tabId 对齐，读取期间容量使用“远程数量＋本地全部 pins”，避免本地双计。
- Native scope/read 的同窗例外只属于 `reference` 分支。源于旧 read-linked 的不同窗条件没有被删除；profile、普通窗口、pins、grant revision、真实文档、view/RID 与读取完成出口继续校验。
- `InvalidateTab:1420-1425` 按目标或旧 origin tab 撤销在途读取；reference origin 使用 view 而非物理活动页。`FinishRead:5431-5444、5446-5487` 在返回正文前复核实际起点与目标，即使二者同 context，也没有跳过其中一端校验。
- 没有发现同窗参考读取变成 Actor/CU 输入入口。Host 仅把引用称呼改成实际只读资料，不增加固定操作流程。

### P1：迟到的首次准备能覆盖已经成功的 RID

源码 `native-client.ts:740-770` 在一次 SID 验证之后检查 existing，但本地 refresh、来源冻结、proof await 之后直接创建并 set binding，没有重新仲裁已由其他调用完成的同 RID。

已执行的精确复现：首次准备冻结 article-A，Native 已成功生成首个 reference-scope proof，只挂住成功回执；增加一份本来已共享的 late-A；第二次同 RID 准备先成功，实际 prepare 显示 article-A/late-A 且 Native token 活；再释放第一次回执。旧代码会将 bindings 替回首次较旧集合，并因后续 stale proof 失败 end 掉已被第二次准备接受的 Native token。之后正式 prepare 变 canceled。不同 HTTP owner 也能重现覆盖。

建议：最后一个异步准备出口后、发布 binding 前重新检查同 RID 的赢家。精确 matching 可复用其冻结结果，不匹配则拒绝，旧准备不得新建或覆盖赢家。不能在重复请求里重新快照并扩大已完成绑定。

### P1：单次准备调用取消会结束其他调用已经接受的绑定

当前 `bindConversationRequest` 的 catch 不区分本次创建者或复用者，统一执行 `binding.lease.end()`。另一个调用已经完成准备后，某一 HTTP 等待取消不等于整个正式请求取消。

两种已执行的合格复现：

1. 初始绑定已完成，matching retry 在 expected proof 校验处挂起，取消该 retry；原绑定对象仍在，但 Native token 被 end。
2. 初始创建者已发出 Native bind，在其 post-ready expected proof 处挂起；matching retry 复用同一个对象并完成；然后取消创建者。仅用“catch 只清理本次创建的 binding”仍不够，因为这个 binding 已由其他调用接受。

建议：把“至少一次准备已完整交付”保留为绑定资格事实。只有本次确实创建、仍是 current、且尚未有调用完成接收的 binding，失败时才可清理。此事实不是另一个 DSH 运行状态；正式 Stop/终态、租约撤销仍走现有拥有者链路。

### 独立红测资格

`local-reference-bind-race-four-qualified-red.log` 为 0/4。前两项准确失败在“旧调用替换赢家对象”；后两项准确失败在“赢家 Native token 不应 ended，但实际 true”。每项都有真实 source adapter＋framed 夹具的成功前置，不以初始能力缺失作为失败资格。

测试保留赢家对象、相同 Native token、无新增 navigation-end、后续正式 prepare 和实际 adapter read 成功等断言；不同 owner 必须被拒绝。它们仍是受控协议回归，不是 Chromium 或真实模型验收。修后需原样跑绿，再复核产品改动，不能只删除不该发生的灰字来掩盖本轮被停止。

目前实现暂不放行；以上两类绑定所有权竞态是本阶段明确阻塞，其余新标签/恢复/扩容仍维持下一阶段的范围。

## 2026-12-07 绑定竞态修后复审

结论：上述两类明确阻塞已修，阶段 1a 的这一实现边界限定通过。没有把此结论扩展成 Native 构建、真实侧栏或整个目标验收通过。

本次直接核对的修复：

- `bindConversationRequest` 在异步 proof 返回后、创建/发布新 binding 之前再次读取 RID 赢家；这一同步发布段没有新 await。精确 matching 就复用赢家对象与冻结集合，不匹配即拒绝；旧准备不覆盖新赢家。
- matching 仍核对 purpose、context、surface、SID、view stamp、HTTP origin、显式远程引用及传入当前页选择器，没有因重复准备而放松为只比 SID。
- 新 binding 的 `prepared=false`；仅调用完成 Native lease、view 和全部引用校验之后置 true。它记录 Native 准备交付资格，不是 DSH running/终态，也不授予读或 CU 权限。
- catch 只清理本次创建、仍是 current 且还没有任何调用完整接收的绑定。已被 matching retry 接受的 binding 不会因旧 HTTP 等待取消而结束。正式 end、Stop、Surface/owner 撤销仍沿原有生命周期结束租约，不受该事实保护。

独立重跑原 4 项 source/framed 回归为 **4/4**，日志 `local-reference-bind-race-review-green.log`。原赢家对象、相同 token、没有多余 navigation-end、随后 prepare 和 read 的有效性断言全部保留，未简化为“调用没抛错”。异 HTTP owner 的拒绝断言保留。

另执行一次不改文件的受控取消探针：唯一创建者已成功 Native bind、在 expected proof 校验等待，尚无调用完成准备；取消该调用后返回失败，`prepared=false`，Native token `ended=true`。这确认新保护不会让所有未准备成功的 token 都留下。该输出保留在本聊天工具记录；它仍是 source adapter＋framed 夹具资格，不是 Chromium。

根代理的 `local-reference-bind-race-green.log` 还包含本地/远程既有受控回归，总计 29/29；本审查独立重跑的是其中 4 项竞态，不把同一批回归叠加记为新的 33 项。Native framed 新同窗正例、真实官方 Host/Client 侧栏以及固定构建三遍复测仍按原计划各自关闭。

## 2026-12-07 阶段 1b.1 最小设计审查

### 结论：限定合同可实施

只把 Native 的唯一所选 `conversation_session` 从 `Surface` 移到已有 `WindowContext`，保留每个 Surface 独立 `conversation_stamp`，是比另建 currentSID 主库更小的方案。允许按此实施和做 Native 红绿回归。本节没有审查尚未编写的实现，也不代表完整“新标签自动归属”或浏览器重启恢复已经通过。

此阶段仅保证：同一活窗口的面板读取相同所选 SID；关闭、重开面板不丢该 SID；每个面板入场 epoch 独立；同窗存在有效 ViewOwner 租约时，其他面板不能通过切到不同 SID 绕过运行中门禁。保持旧页面 binding、pins、读授权、CU 和创建事实不变。`session-service.ensure`、新聊只共享当前页事务、创建时快照留给 1b.2。

### 代码依据与必须同时修改的核对点

- `assistant_browser_broker.cc:207-216` 的 Surface 目前同时保存 SID 与 stamp；`WindowContext:326-385` 已是实际窗口的唯一在内存记录，不需另建全局或 JS 选择数据库。`OpenSurface:942-998` 复用同一真实窗口 context；`CloseSurface:1044` 删除 Surface 后，`PruneClosedContexts:1080-1085` 只清理真实已关闭/失效窗口，因此把 SID 放入 context 可以覆盖同进程内关闭重开面板。
- SID 比较不能只改 `HandleConversationView:4196-4254`。`ReferenceOriginStamp:1926-1944`、`RequestOwnerCurrent:2209-2223`、`HandleNavigationBind:2411-2413`、`WorkspaceViewCurrent:3397-3407` 都必须改为核对 **context 的 SID＋所属 Surface 的 stamp**，否则出现 state 已是 A、实际读/导航仍按旧 Surface SID 判断的分裂。
- `SetSurfaceVisible:1051-1054` 继续只轮换这个 Surface 的 stamp；不得改成窗口共用 stamp。Surface 关闭后重开产生新 stamp；旧 Surface stamp 不能借同一个窗口 SID 复用。不同窗口的 SID 和 stamp 均不连带修改。
- `HandleConversationView` 必须先检查调用 Surface 的 expectedStamp，包括 sameSID 请求，保留 ABA/hide 保护；sameSID 在检查通过后幂等，不应因其他 Surface 的有效租约而拒绝。同窗切不同 SID 才检查 busy，且检查放在任何 SID/stamp 写入或取消回调之前。
- busy 应依据确实存活且 `RequestOwnerCurrent` 的 ViewOwner 租约，不能以 `navigations` 非空作替代，因为已结束 RID 留在 map 中阻止重放。判 busy 不应结束旧任务、改变 SID、轮换 stamp 或改 grants。租约正式结束后才能继续切换。
- 一次获准的不同 SID 切换先同步写入 context SID、轮换同 context 全部 Surface stamp，再进行旧 ViewOwner 租约清理/预览核查等可能重入的回调；不要逐个 Surface 改完就执行回调，留下另一面板在旧 epoch 绑定的缝。应沿用现有 weak/context 存活检查，不在回调后盲用旧引用。
- `native-client.ts:567-571` 已使用现有 `service.changed()` 唤醒元信息；`surfaceProjection:827-835` 会重新读取 Native view 并二次核对。`app.ts:332-352` 读取真实 view 后再选会话，启动 `2598-2608` 使用投影结果确认 view。可复用这些机制，不加入第二份 currentSID。仍需在正式 UI 复测关闭重开时是否实际重新选中同一会话，Native 通过不能替代这一证据。

### 明确保留的阻塞，不得写成已经隔离

现有 `CloseSurface:1035-1038` 和 hide `1067-1070` 还会过期整个 context 的 task permission、禁用全部 grants 的初始观察恢复，并调用共用 `context.actions->End()`；`EnsureActions:801` 证明该 runner 属于真实窗口，不是独占此 Surface。因而“关闭旁面板不会影响另一个面板正在操作”目前没有成立，不能用纯 ViewBind 存活测试代替实际输入 runner 的隔离。

根代理已选择本阶段不更改这些清理。这个收紧是可接受的，但应把 **多 Surface 控制清理隔离列为阶段 2 的明确阻塞**，最后整体验收不能遗漏。1b.1 仅承诺窗口选择事实和请求入场边界，不承诺所有多 Surface 控制行为。普通用户切标签和 Surface 真正关闭也不是同一事件，不能为了保持 SID 而取消现有关闭/隐藏的安全退休。

`Reset:1653` 会重建运行时并清空 contexts，真实窗口关闭 `CloseContext:1646-1651` 也销毁选择。此阶段不增加持久化，不声称浏览器重启或 Host 失败后恢复选中会话。既有 Restore 只保留物理 tab binding SID，不能冒充 window conversation view。

### 最小回归合同

1. 同一窗口 A/B 两个已确认 Surface：选择后两者 SID 一致、stamp 各自不同；A 切 SID 后，B 旧 stamp 的 sameSID/不同 SID/新 ViewBind 均拒绝，B 新 state 可使用；目录、pins、物理 binding、活动页和 CU 权限不变。
2. A 有资格成功的活 ViewBind；B 选择其他 SID 返回 busy，A 的原 token 继续可复用、B 的 SID/stamp 不变；sameSID 仍幂等。正式 end 后 B 才能切换。不能把“原 token 本来未建立”作为 busy 负例前提。
3. 隐藏/重显 A 只改变 A stamp，A 旧请求退休；B 的纯 ViewBind/状态仍有效。这项不充当共用 CU runner 已隔离的证据。
4. 关闭所有 Surface、保持实际窗口，重开得到同 SID＋新 stamp；旧 Surface 或旧 stamp 不可再用。另一个真实窗口仍保持独立 SID/epoch。
5. 原 `ScopeAndProtocolCannotBorrowAnotherSurface` 与 `RequestPurposesCannotUpgradeAndViewEpochRetiresExactSurface` 需要按新合同更新：变的是同窗 SID 事实与不同 SID busy 期望，跨 Surface 身份/非法 stamp/跨窗口/Source→View 升级等拒绝断言继续保留，不能整段删除作为“旧测试不适用”。

本轮只读审查未新增测试数字、未改产品、未构建；后续须分别记录 Native 合同回归与真实侧栏结果。

### 1b.2 创建归属的前置提醒

不要在 1b.1 顺带改 `ensure`。目前普通页可能在 `ensure:104-161` 创建正式 SID；去掉这一分支前，需要 Native 在实际创建开始时冻结所属窗口的选中 SID，并让无 binding 的当前页仍可形成合法截图/选择器身份。不能到异步 ensure 完成后拿最新窗口选择补旧创建事实。

已核对的用户入口包括 NewTab、DuplicateTabAt、书签 Navigate、WebContentsDelegate 的 OpenURLFromTab/AddNewContents；另发现 `browser_commands.cc:1272-1326` 的 `OpenCurrentURL`（地址栏新标签 disposition）目前直接 `Navigate`，没有既有 CreationScope/MarkIndependent，不能只覆盖 Ctrl+T 和普通链接就宣称所有用户新页已覆盖。模型 workspace/旧任务的创建必须保留原 SID/RID，不改成此刻窗口选择。Capture 现在读的是源页物理 binding（`assistant_tab_data.cc:159-169`），也不能直接当当前所选聊天使用。上述入口和并发快照在 1b.2 单独窄审查后实施。

## 2026-12-07 阶段 1b.2 创建归属与初始化设计建议

### 结论与实施顺序

**创建时冻结 Native 窗口选择可行；不能只把 `ensure` 的 create 分支删掉。** 先做 Native 创建事实，再处理首次空 view 的种子提交，最后才停用现代路径中按标签创建正式聊天。首次空 view 与后续显式新聊应共用现有 conversation-view 的窄 seed CAS 设计，不各写一套补偿流程。这一 seed 合同在动手前仍需单独审查；本节没有把它写成现有能力。

1. **1b.2a：创建快照。** 输入是可信用户入口的实际窗口、用户手势与原任务事实；输出是新 WebContents 上不可变的创建记录。查询不创建 Runtime/Host/SID，不改 grants，不读取正文。可以先独立实现并红绿验证。
2. **1b.2b：首次空 view 种子。** 官方 factory 仅创建一次候选正式 SID；Native 以原窗口/Surface epoch、实际当前页和文档等冻结事实，确认一次选择与当前页种子。丢回执先核对 Native，不重造 SID 或换一个“最新当前页”补种子。
3. **1b.2c：修改 ensure。** 已有窗口选择时只接入上述可信创建归属；script/unknown 不建新聊、不自动共享。未绑定当前页允许与已确认 SID 建立无权限的物理 correlation，以保留现有截图与选择器。legacy Native 保持明确旧路径，不从字段缺失推断新能力。

### 勘误：已有非空 view 的启动路径已经正确

审查者此前在消息中担心“重开面板会拿物理页 B 覆盖窗口 A”，该判断漏看 `app.ts:1291-1294`，现明确撤回。startup 收到非空 `materialView.sessionId` 时先设置 workspaceView 并 `select(A,true)`；`1306` 的 legacy 跟页选择被门禁跳过；firstBinding 随 A 就绪，`2604-2605` 再确认 A。根代理已有 A view/B physical 的正式挂载测试，和这条实际源码路径一致。无需再增加一套启动优先级。

真正的空 view 依赖仍在：`applyBrowserState:1306-1317` 在两种 SID 都空时释放 binding，`2599-2601` 等 firstBinding；若 ensure 不再产生任何初始聊天，这里会持续等待。不能把已覆盖的非空 view 重修一遍，却遗漏此循环。

### 所有已找到的实际入口

表中“源窗口选择”指**创建开始前同步取得的 Native 选择值**，不是源标签的物理 binding。实际提交新页时仍检查新 WebContents/TabInterface、Profile、真正插入的窗口及 pristine 创建事实；返回空句柄、被关闭或被重入替换不猜归属。

| 入口 | 当前实际调用点 | 应冻结和提交的事实 | 不能使用的替代 |
| --- | --- | --- | --- |
| Ctrl+T、加号、新标签按钮、对应触摸/WebUI入口 | `browser_commands.cc:1403-1443`，现 `CreationScope` 在 AddAndReturnTabAt 前、MarkAssistantNewTab 在后 | 明确 user NewTabTypes，创建前源窗口 SID；把同一个值交给实际返回的新页 | Mark 时重新查询窗口；把 kNoUserAction 当 user |
| 标签右键“在右侧新建标签” | `NewTabToRight:1453-1456` → Chromium `tab_strip_model.cc:2706-2714` → `BrowserTabStripModelDelegate::AddTabAt:117-123` → `chrome::AddTabAt` | 在明确的用户命令前冻结，并传给这次确切新页；这条路径目前不经过 NewTab 的标记 | 把通用 AddTabAt 全部判 user；按前后标签差集猜本次返回值 |
| 复制标签 | `DuplicateTabAt:401-413`，Clone 前已有 scope，插入前 MarkIndependent | Clone 前源窗口 SID；只对确实新建的 pristine clone 标独立用户创建 | 复制原页 binding、shared 或旧任务权限作为新归属 |
| 地址栏 Alt+Enter/其他新标签 disposition | `OpenCurrentURL:1272-1326`，目前直接 Navigate，无创建标记 | Navigate 前冻结窗口 SID；仅新标签 disposition 且实际新返回页提交 | 仅凭 transition=typed、后来活动页或当前选中项推断 |
| 书签/文件夹打开多页 | `bookmarks/bookmark_utils_desktop.cc:153-175` | 明确用户动作的源窗口选择；批量命令需定义同一意图的冻结值，不能每页回调之后漂移；只标实际新页 | 把 CURRENT_TAB 导航当新页；借 regular/incognito 重定向跨 Profile 带入 |
| 普通链接、Ctrl/中键/上下文新开、带用户手势的 window.open | `BrowserWebContentsDelegate::OpenURLFromTab:573-624` 与 `AddNewContents:694-710` | 在 Navigate/插入前 Capture；取原始 user_gesture、实际 source window SID；两个入口 first writer 不能相互覆盖 | Capture 当前源页物理 binding；待 Navigate 返回后才取所选聊天 |
| 无用户手势脚本、弹窗、无法证明来源 | 同上；broker `ResolvePendingCreations:1129-1147`/`SyncTabs:1171-1191` 最终落为 unknown | 继续明确 script/unknown；可保留来源元信息，不自动共享或创建正式聊天 | `AddWebContents` 会为聚焦把 params.user_gesture 强置 true（Chromium `browser_tabstrip.cc:118-122`），这个值不能当用户授权 |
| assistant-task/点击产生的归因子页 | `assistant_page_actions.cc:866-893`；broker `3082-3124`、`4102-4123`；AttributedOpening/AttributedChild | 始终保留任务原 A/RID 与 source_kind；原有已认领的 attributed child 优先，generic user Capture 不覆盖 | 使用创建时用户已经切到的 Y，或把合成 click 的 user_gesture 当真人新开 |
| 正文链接的显式产品点击 | broker `OpenUserLink:4257-4345` | 现有已证明的 view SID、Surface/授权回调和实际返回页；这是已有正确路径，尽量保持 | 重新换成源物理 binding 或补读最新窗口选择 |
| 浏览器历史恢复/重开关闭页 | `browser_tabrestore.cc:86-90` → `RestoreFromData:140-157` → MarkHistory | 恢复记录只作旧物理 SID correlation；需官方 verify，不自动共享，不把恢复当普通用户新开 | 因 user_initiated=true 就自动共享；旧 SID 无效时静默造替代聊天 |
| discard/同标签替换、拖动到另一窗 | `CopyForDiscard:290-299`、broker 的实际 detach/attach/新文档校验 | 保留同标签既有元信息，退休旧真实窗口/文档授权；不是新用户创建 | 重放旧创建事实给目标窗补共享，或按 URL 恢复 |

独立新窗口、用户链接实际打开到新窗口、书签重定向到其他正常窗口，应在实现合同中分别标明：没有可信源选择的新窗口按首次启用规则处理；若允许带手势的新窗口继承源 SID，只能使用明确冻结的源事实，不能并入无关窗口“最近所选聊天”。不同 Profile、无痕或非正常窗口不继承；本阶段不改变现有跨窗引用/CU权限。

这份清单来自覆盖源码和本地实际 Chromium 基线，不声称能囊括尚未审查的第三方扩展自建标签入口；未接入的入口落 unknown，不能因此取得自动共享。

### 获取冻结选择：建议复用同步订阅，不新增全局 SID 库

`AssistantTabData` 属于独立 `source_set("tab_data")`（BUILD.gn:84-88），`impl` 反向依赖它（90-112）。让 tab_data 直接 include/call `AssistantRuntime::Get` 会把底层元数据拉向实现层；此外 Get 在无 Runtime 时会实例化它（runtime.cc:210-237）。不建议为每次普通开页启动 Runtime，或为一个查询打破这个依赖边界。

最小推荐是在 tab_data 的现有 `ObserveCreationFinished` 风格上增加**只读、同步、按实际窗口过滤的查询 hook**：broker 存活时注册 subscription，查询参数是实际 BWI，broker 只从自身同 Profile、同活窗口的已有 WindowContext 返回 SID 的值副本。无 context、无选中值、重复匹配或窗口无效返回空，不创建 context/聊天，不允许 caller 写入 SID。全局只保存查询订阅，**不保存 current SID**；broker 销毁随 subscription 解绑。不能使用一个任意覆盖的全局单 callback，导致第二个 Profile 抢走第一个查询。

CreationScope 可增加显式窗口参数并在构造时保存快照，由调用者把它显式传给 Mark/Capture；原无参 scope 继续仅做创建深度保护。不要把 SID 放入 `creation_depth` 的全局隐式栈供任意内层读取：Navigate 可以泵嵌套 UI 循环，另一个窗口或脚本创建会误借外层用户事实。任务入口也不应自动继承这个用户 scope。

已核对 Chromium 自带 `ui/base/unowned_user_data/README.md` 与 BWI 接口：UnownedUserData 是成熟的按窗口暴露 feature 方式，可将**查询接口/回调引用**附在 BWI 上，SID 仍只放 WindowContext。但 ScopedUnownedUserData 不拥有窗口或 feature，文档明确不得比 host 活得久；当前 WindowContext 由 broker 持有并在窗口关闭回调/Prune 中清理，因此新实现必须额外证明注册项先于 window host 销毁。对这一小阶段，复用已有 subscription 更小；除非现有销毁顺序已验证，不值得只为取 SID 新增窗口 feature 生命周期。Runtime passive GetIfExists 若由高层入口调用并显式传值也可行，但不能从 tab_data 向 impl 建循环依赖。

### catalog SID 与首次种子并发

在现有 catalog 输出窗口 `conversationSessionId`（SID/null；旧 Native 字段不存在），由 service 每次 refresh 消费，是合理的只读事实投影。它不授予读权、不替代 Surface stamp、也不成为 JS currentSID 主库。NativeClient 解析须区分字段缺失与明确 null；分页所有页必须对这一事实保持一致，否则拒绝混合快照。现 conversation select 不递增 catalog_revision，故不能只比较 revision 就假设 SID 一致；应核对每页 SID 并继续由现 view/stamp 在实际请求入场复核，或在相应窄合同中让这一元信息变化进入现有版本通知。

但仅返回 catalog SID 仍有明确竞态：

1. 初始 view=null、当前 A；refresh 内 factory.create 得到 S，bind A，state 返回。
2. app 的 confirmWorkspaceView 尚未 CAS；用户切到无 binding 的 B。
3. 下一次 refresh 已可进入队列；Native view 仍 null；若按 active 分支再 create，就产生第二正式 SID。

因此 refresh 的现有 tail 只能串行每次 refresh，不能覆盖 state 返回后才发生的 UI CAS。需要一次窗口/context 生命周期内的**待提交 seed 意图**，而不是“只要 view 为空就每页创建”。意图保存原事实与同一个官方候选创建 promise；它仅在初始化提交期间存在，不允许被拿来当已选 SID 或自动共享证明。多个 Surface/重复 state 复用同一次初始化；成功后以 Native 为准清掉意图；context/运行时结束则退休。已有非空 view 不创建候选。

建议把这一步与显式新聊的阶段 2 种子共用既有 `conversation-view` select 的窄 CAS 扩展：Host 验证正式 SID；Native 检查调用 Surface 的原 stamp、原实际窗口/current tab/selection、catalog 与文档、未占用的目标 seed、活任务门禁；在一次原子提交中改变所选会话和该次明确的当前页种子，全部元数据提交后再发回调。空 view 初始化可以在同一次提交中给**空 physical binding**建立 correlation；已有非空 physical binding 保持现有独立身份。不要把 `context/rebind` 当前必须有 expectedSessionId 的旧接口硬填一个假 SID（broker:4757-4773），也不要新建通用授权路由。

具体 payload/版本、seed revocation 及失 ACK 的核对回执仍须另行窄审查；没有这些合同前，不放行删掉现代 ensure 的创建兜底。严格要求不多建候选时，也要验证候选 create 成功、seed CAS 失败后的下一次尝试会复用或核对该候选，不能失败就再 create。源页变化应使旧意图失败；不能直接换用最新当前页给旧意图补种子。

### 未绑定当前页的截图与 selector

可以采用“已确认选择仅作空 binding correlation”的更小方案，**不必为截图新建正式聊天**。证据是 `native-client.viewSource:840-866` 已分开目的聊天 SID 与源物理 SID；captureRegion:968-1014 使用源 SID；Native capture-begin:5534-5538 检查真实当前文档与物理 binding，不要求资料共享。`context/bind:4924-4944` 不更新 pins/permission，但会 BindFirstSession 给尚未关联的用户引用意图，这一既有副作用也须保留资格测试。

推荐规则：

- 若当前页已有合法物理 binding B，维持 B；窗口选 A 时仍用既有 viewSource 机制截图给 A，不强制重绑为 A。
- 若当前页为最终 script/unknown（或未带可信创建 SID 的普通既有页）、binding 为空且 Native 确认所选 A，可 verify A 后首次绑定 correlation；`autoShare=false`，不调用 pins，不改变 creation。以后切到 Y 也不把此页重绑或自动共享。
- pending 不抢先绑定，以免同一同步创建栈稍后提交真正的 user/task A/RID 时被错误 correlation 抢占。待 CreationFinished/最终 catalog 到达再形成 selector；短暂 pending 不是永久不可截图。若创建未完成则给出可重试的明确暂态，保留草稿，不能偷偷把 pending 变 user。
- 空 view 的当前页由上面的显式初始化 seed 处理，不借 script/unknown 分支 create；用户首次启用对当前页的明确种子，与脚本后台页自动共享是两种事实。
- 不覆盖已有但失效的 restored SID 来假装恢复；这个页的 source 能力失败不能拖垮已有窗口 A 的普通聊天。无效恢复页的修复不在本阶段静默扩大为自动换绑。

现 service.selection 在 `refresh:280-293` 要求 registry.sessionForTab，故以上 correlation 必须真的完成并 attach 后才能得到 currentSourceKey；只在 UI 伪造 key 或把 state.sessionId 改成 A 都不能通过 Native capture 校验。固定 selector、文档、view stamp 在 await 前后仍须一致。

### 最小并发和权限验收

- Native 创建前 A，挂住 Navigate/Clone 后切 Y，再提交实际页：事实仍 A；A→Y→A 也不得把旧 stamp 当新事实。任务页始终 A/RID；源页 binding=B 不能把普通用户新页归到 B。
- Ctrl+T/加号、右侧新建、复制、地址栏 Alt+Enter、书签多开、Ctrl/中键链接、原始 script、attributed child 分别测到实际新页；不是只断言辅助 Capture 返回对象正确。
- 双 Surface 初始 view=null、切页、并发 state、factory 成功后停/关面板、失 ACK：同意图只有一个正式创建，实际 Native 选择/种子可核对；失败不盲重放、不把旧种子补到新页。
- 创建计划还没完成时手动撤销共享，随后迟到完成/重连/同 RID 重试：保留撤销。现 `created` 保存 sharedWith，显式 share 的 sharingIntentVersion 已在 402-403 增加；自动创建计划也必须消费这一现成意图边界或 Native revision，不能只因 immutable creation 仍在就补回。
- script/unknown 当前页绑定 correlation 后截图/区域截图/引用选择可用；同一页仍未共享，普通读/CU 拒绝；接着切模型/发图与下一轮可继续。背景脚本页不建 SID、不自动共享；pending 结束后能力能恢复。
- 非空 A view/B physical 启动保持 A 的已有测试继续通过；空 view 的首次有/无 restored binding 各一例；无效历史页不自动恢复权限；关闭重开、拖窗、同 Profile 双窗口、其他 Profile 与无痕保持原隔离。

本节只读分析代码与 Chromium 自带文档，未新增测试、未改产品、未构建，也没有从 Muse 界面推断其不可见的 provenance 或服务端实现。

## 2026-12-07 阶段 1b.1 实现只读复审

结论：当前窄实现与先前放行合同一致，未发现需要阻断该阶段的新源码缺陷；Native 绿测与实际侧栏仍应由执行者回报，不能由这次源码复审代替。

- 唯一 SID 位于 `WindowContext:349-352`；Surface 仅保留独立 stamp。已按实际搜索逐一核对全部五处消费者，不存在继续访问已移除 Surface SID 的路径。
- `HandleConversationView:4232-4244` 先 CAS，再对不同 SID 检查有效 ViewOwner；busy 早退发生于任何窗口 SID/stamp 写入之前，不结束旧租约。同 SID 不进入 busy 分支。`RequestOwnerCurrent` 会排除 ended/失效 Surface，因此没有以历史 tombstone 阻塞未来选择。
- 获准变更在 `4249-4253` 同步写窗口 SID、轮换全部同 context 的 Surface stamp，循环内没有 await/回调；之后才核查预览和退休旧 view。不同窗口 SID、旧 SourceOwner、pins、读取及输入权限没有被移交。
- 返回结果在回调前复制出来；预览检查后验证 broker/context 仍存活；`RetireNavigations` 先收集并封闭匹配对象，再逐一 End，之后不再解引用 context。没有发现这段新写法引入的悬空 context 访问。
- 实际查看 `WorkspacePagePreview::Complete:208-217` 后确认其响应通过 PostTask 交付，不能把“可能同步发回 Host 又创建新 RID”的猜测当作既成重入缺陷。capturer 资源释放仍沿 Chromium 现有同步生命周期；本阶段没有新增调度或对关闭清理作假保证。

已直接查看三个新 Native 用例与合格红日志。旧实现确实为 0/3：两个准确失败于替换/同窗新 Surface 没有所选 SID；busy 用例在已成功 ViewBind 之后才切不同 SID，原实 token 可复用的资格不是空前提。修后测试继续检查原 token、两面板状态不变、sameSID 幂等、精确 end 后才可切换、新旧 RID 不重放；没有改成“只要失败就算通过”。`ScopeAndProtocolCannotBorrowAnotherSurface` 的不确认、跨窗、非法 stamp/字段拒绝，以及 RequestPurposes 的 Source/View 升级拒绝均保留。失去旧“每 Surface 可选不同聊天”的期望是合同明确改变，不是删权限断言。

由于根代理正在使用标准构建入口，本审查没有修改条件做 mutation build，也没有另启并发 Native 测试；旧实现合格红与实际新用例提供的是已有差异证据。审查时绿测尚未回报，不新增通过数字。

另有一个已记录、目前不作为 1b.1 Native 阻塞的消费者边界：`NativeClient.selectConversationView` 的 catch 对所有错误都会退休调用 Surface 的旧租约，包括明确收到的 busy。正常 UI `workspaceBusy` 阻止本面板运行中切聊天，另一面板没有旧租约时也不会误停原任务；本次没有复现可达产品误停。但后续若开放并发/重入选择，须区分“明确未提交”与“失 ACK 未知”，不能假定 Native busy 无副作用等于适配层也必然无副作用。无需据此现在扩大成多面板调度重构。

## busy 回执端到端补审：发现与待收口项

根代理随后追到一个本节源码审查漏掉的真实协议缺口：Native 新增 `busy` 不在 `native-channel.ts:20-23` 的响应错误白名单。审查者独立用真实 NativeChannel＋PassThrough 输入合法 framed busy response（未改文件）：channel.available=false，原请求与另一并发 catalog 都拒绝为 `service-lost`。准确链路是 dispatch 抛 protocol-error → receive catch fail → 关闭整条 channel 并令所有 pending service-lost，不只是单次选择报错。这个确认要求先前“Native 源码通过”仍严格限定在 Native，不能称全链路已通过。

限定修法正确：只把已经有实际 Native 语义的 busy 加入白名单；仅 `NativeChannelError.code=busy && delivery=refused` 可跳过旧 lease 清理。未知 error 字符串仍关闭 channel；丢 ACK、畸形 ACK、普通 stale 和仅名为 busy 的取消仍保留原清理。不能泛化为所有 refusal 都“不影响任务”。

根代理起初两个 red 日志实际得到 stale-document：fixture 自身没有编码 busy，尚未触达产品缺陷，审查者指出后不计为合格红。修正仅测试编码后，`window-conversation-busy-wire-qualified-red.log` 准确出现 service-lost vs busy/refused；只补产品白名单时，`window-conversation-busy-lease-qualified-red.log` 准确出现原 signal.aborted=true vs false。未放宽或删除资格断言。

补两处后的独立整组结果是 **43/44**，日志 `window-conversation-busy-independent-review-43of44.log`（原含 green 的临时文件名已更正）：新 busy 正例、busy-shaped cancellation 负例、未知错误关闭 channel、丢/坏 ACK 等均通过。剩余旧用例 `native-conversation-request.test.ts:83-87` 为成功 bind → Native fact 明确换到 chat-C → matching admission 拒绝 stale 后，原 signal 仍未 aborted。

源码定位是先前 prepared 保护边界：`bindConversationRequest` 已在 Native view 读取出口确认 SID/stamp 不匹配，却只抛异常；统一 catch 因 prepared=true 不退休它。建议只在**已确认 view 不匹配**处清理仍 current 的精确 binding；不把整类 stale catch 视作全局失效，避免重新引入 matching retry 取消/旧创建者迟取消误停赢家。该修复与原 4 项绑定竞态必须组合通过后再报此闭环完成，不删除原断言。

已直接查看根代理 `window-conversation-green.log` 最尾的 Native 16/16 成功回执。这不抵消上述 source 43/44，也不把此前未改 COM 代码却消失的 AX 退出 ghost 记为根治；退出清理暂列间歇问题，按真实证据继续记录。

### busy 闭环修后独立复审

结论：此协议/适配器小闭环通过，原先 43/44 的阻塞已关闭；不等价于新 Host 标准构建或真实侧栏已经验收。

直接核对修复：`native-channel.ts` 仅在固定白名单增加 busy，未接受任意错误字符串；`selectConversationView` 只对 busy＋refused 跳过退休，调用者取消仅名字是 busy 不满足资格。`bindConversationRequest:790-795` 在 check 确认本次 caller/Surface 仍有效、读取到 Native 的实际不同 SID/stamp 后，调用已有 `retireConversationRequests(surfaceId,viewStamp)` 退休该旧 epoch 的请求，再拒绝 stale。它不是全局 catch 根据错误名清理，也不重建/覆盖 binding；其他 Surface、新 stamp 和单次准备取消保护不受影响。

独立重跑四个实际 source/framed 文件：native-conversation-request、native-conversation-view、native-submission-channel、conversation-reference-bind-race，**48/48、exit 0**；日志 `window-conversation-busy-independent-review-final.log`。包括原 4 项赢家/取消竞态、新 busy 正例与 busy-shaped cancellation、旧 view 明确失效、丢/畸形 ACK、未知错误关闭 channel。旧断言未删除或放松。此前 43/44 的日志继续保留，不与修后数字相加，也不把父代理的重跑算成额外独立案例。

## 阶段 1b.2a 再收窄：纯 Native 创建快照前置

### 结论：修订后的合同可实施

本步只让真实用户创建入口记住当时的 Native 窗口会话选择，不改 ensure、不加 catalog 字段、不做初始 seed、不开放更多读取或 CU。先接已经有明确创建记录的 NewTab、Duplicate、bookmark、普通用户 UserLink Capture；地址栏和右键右侧新建等尚未接入口继续按现事实处理，不宣称已覆盖。删除按页创建 SID 之前，缺失入口与初始种子仍须分别补齐。

初案曾考虑将快照写入 `source_session_id` 并设 `sourceKind=conversation-view`。本次读实际消费者后要求改为**专用 Native 内部字段**，根代理已采纳：

1. Native catalog 当前会直接序列化非空 source_kind（broker:4456）；TS `native-client.record:1663-1664` 只允许 assistant-task 的 browser-navigation/workspace，新 conversation-view 值会使整个 catalog 解析失败。
2. 旧 `ensure:111-145` 已消费 user-link 的 sourceSessionId 并自动绑定/共享；重写旧值会立即改变产品行为，不能称为无权限元数据前置。

因此使用 `Creation.std::optional<std::string> conversation_snapshot`（名称由实现保持一致），原 source_session_id/source_kind 继续保留原 opener/task 语义。新字段本步不输出到 catalog，也不进入 TabRestore extra_data，现 TS 读取逻辑不接触它。

### 三态与查询合同

| 值 | 确切含义 | 后续现代消费者允许做什么 |
| --- | --- | --- |
| nullopt | 未请求捕获，或没有可靠唯一回答：无 context、无订阅、多个回答、非法 SID、窗口消失/不支持 | 不自动共享、不据此造聊天、不用旧 sourceSID 或晚期当前选择补证据 |
| engaged 空串 | 恰一个有效 broker/context 明确表示该窗口当时尚无所选会话 | 保留“当时为空”，交给另行设计的显式初始 seed；不晚取后来选择 |
| engaged 合法 SID | 恰一个同 Profile、同实际活普通窗口的 existingContext 回答的值副本 | 将来经明确能力版本支持的现代创建归属可使用；本步仅保存事实，无读/输入权限 |

零回答与歧义在安全消费上都不可靠，可以合并为 nullopt，不必为诊断增加持久状态机；但回归应分别覆盖零、多个（即便 SID 相同也拒绝）和非法回答。查询只保留订阅，不保留全局 SID。broker 不匹配目标窗口/Profile/context 时不回答，不能把“不是我的窗口”填成空串。没有 context 不创建一个；没有 Runtime 不启动一个。

`CreationScope(BWI*=nullptr)` 明确在构造时取值副本；无参仍只保护 creation_depth。调用者把这一 scope 的快照显式传给 MarkIndependent/确切新页，不从全局 depth 或 scope 栈借值。Capture 只在原始 user_gesture=true、实际源 TabInterface/窗口有效时同步查询；script/unknown/task 不取得用户快照，已归因的 assistant child 不被 generic Capture 改写。

查询回调须同步、无 mutation、无消息泵/await。订阅绑定 broker WeakPtr，析构解绑；Reset 后仍有订阅也只能对存在的有效 context 回答。源窗口在查询中失效则返回 nullopt；后续实际新页是否仍活、同 Profile、真正插入及 pristine，继续由现入口自己的提交校验负责。元数据存在不能跳过这些实际返回页证明。

### 恢复、丢弃与不可变性

- SetCreation 的 first-writer/非 pending 不替换规则保留；选 A 后再切 Y 不改旧快照，后续 ensure 也不得补写它。
- CopyForDiscard 只用于浏览器核实的同一 Native 标签 WebContents 替换：复制整 Creation（包括快照）、原 binding/shared 和当前相关元信息，不重新查询、不把 discard 当新建。原有未共享状态继续保留；快照不是一次新的自动共享意图。
- RestoreFromData/MarkHistory 沿当前 Creation() 重置，snapshot 为 nullopt；只恢复原物理 SID correlation，不恢复 snapshot、pins、当前 view 或 Actor。PopulateRestoreData 继续只写既有版本与 sessionId。重启不声称恢复创建时快照。
- 用户复制标签是独立新创建，走 Duplicate 的新窗口快照；不能调用 CopyForDiscard 复制旧快照/共享。拖窗保留实际标签原创建事实，也不触发重新查询或目标窗自动共享。

### 本步最小资格

Native 测试需覆盖：物理源 B/窗口选 A；捕获后 A→Y/ABA 仍 A；恰一空回答与零/多/非法不同资格；两个窗口/其他 Profile；无参 scope、script、assistant-task 不借用户快照；broker 关闭/Reset 后订阅安全。实际新页 Mark/Capture、discard 同标签保留与 History/Restore 清空分别检查。

另保留一条必要的集成负面证明：新增内部快照前后，catalog 的公开 creation 字段、旧 sourceSID/sourceKind、binding/shared/pins 和输入授权均不因这次元数据增加而改变；这样才能证实当前 JS ensure 没被暗中改动。本节是实施前只读放行，没有新增测试通过数字；后续新字段序列化、能力版本与 modern ensure 消费另作窄审查。

### 1b.2a 实现构建前复审

结论：独立只读检查实际实现后，允许进入标准 Native 构建和用例验证。除发现并已由根代理修正的测试调用参数问题外，没有新增源码阻塞；当前没有 Native 绿测数字。

- tab_data.h:46-63 是查询回调与 Native-only optional 字段；tab_data.cc:34-75 的 NoDestructor 只保存订阅，Notify 收集后恰一回答才能生效，空串保持 engaged，非法值与多回答拒绝。没有 SID 缓存，也没有 include/call Broker/Runtime 的向上依赖。现 `source_set(tab_data)` 的依赖边界保持。
- broker 构造回调（699-712）仅在 enabled 时注册，核对 owner WeakPtr、实际普通窗口、非 scheduled deletion、Profile 等值，再从已有 contexts 找实际窗口回答。无 context 无回答；没有创建 context、读正文、改授权。析构先使 WeakPtr 失效，subscription 成员随后解绑；Reset 清空 context 后也没有旧 SID 可答。
- CreationScope 在构造时拷贝返回值，未使用全局 creation_depth 传 SID；无参仅得到 nullopt。NewTab 的正常窗口与 displayer 分支分别在各自实际创建前冻结，标记时使用该值；Duplicate 在 Clone 前冻结，书签在 Navigate 前冻结。现 actual target/regular Profile/pristine 校验没有被删除。
- Capture:183-196 仍保存旧 source_session_id；仅原 user_gesture 为真时查询新 snapshot。非用户 script 不取得它；MarkIndependent 接受显式副本，SetCreation 的 first writer 规则保留。任务入口仍使用无参 scope/自己的原 SID/RID，没有借用用户 scope。
- 新字段没有进入公开 catalog、恢复 JSON 或 TS；现 TS 的严格 sourceKind 字段校验不会因此失败。CopyForDiscard 原整 Creation 赋值自然保留 snapshot；MarkHistory 的 Creation() 重置清空；RestoreFromData 仅恢复旧 correlation，不恢复快照/共享/任务。

已读四个新增 Native 用例。它们包括物理 B/窗口 A、已捕获 A 后切 C、嵌套两个窗口与无参 scope、真实 NewTab/公开 Duplicate、catalog 仍仅原字段、零/多/非法回答、OTR、broker 析构解绑、discard 与 History/Restore、task 不借用。构建前发现用例调用 `chrome::DuplicateTabAt(browser,index,-1)` 不符合实际公开 header 的两参数接口；根代理已改为两参数，未改产品 API 或降低复制页资格。

这些测试仍是待执行源码，不计 PASS。实际书签与普通链接在 Navigate 内发生选择变化的真实入口联调、正常其他 Profile 的完整实例、地址栏/右键未接入口和后续 modern ensure 都不在此四例中冒充已覆盖；待相应阶段补证据。按本步纯元数据范围，未为这些后续项扩大改动或暂停标准构建。

### 1b.2a 构建与 Native 验证后限定完成

根代理回报后，本审查直接核对了实际日志与回执：`creation-snapshot-native.log` 为 **20/20**；mutation 反转实际查询校验条件后，定向用例准确在 `empty.has_value()` 失败，不是 0 匹配；`creation-snapshot-mutation.json` 记为 MUTANT_REJECTED_AND_EXACT_SOURCE_RESTORED。随后标准构建 receipt 为 `assistant-dev-20261206T171741993Z`，恢复后四个快照用例实际 **4/4**。

审查者另直接计算当前 canonical `assistant_tab_data.cc` 的 SHA256，为 `7333A25CCA12DA7DAE5D523321E37BDAACD2BADB46687D4A571A1C2B1B3E0B57`，与 mutation 前及恢复值一致；并逐项比较前后两份标准 receipt 的全部 9 个 product artifact 内容 SHA，差异为 0，测试二进制 SHA 也相同。这里比较的是内容，不是文件时间；不要求对相同 bits 再冗余跑一遍 20 项。20/20 与恢复 4/4 是两段证据，不相加为 24 个独立案例。

据此将 **1b.2a 纯 Native 快照前置限定完成**。快照仍不序列化，不改变 TS/ensure/共享，也没有完成未接入口、首次 seed、取消后迟到结果或整体用户体验验收。下一阶段具体 seed payload、版本、失 ACK 回读和 admission 合同仍需先窄审查；DSH 命名创建的隔离 Host 6/6 另见 `2026-12-07-dsh-named-session-seed-research.zh-CN.md`，不能代替这些 Native/产品门禁。
