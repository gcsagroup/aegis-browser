# 开页与任务新页交接：修复审查与验证

最新状态：AR-06/07创建交接及AR-08独立导航/原CU续接已完成所列源码、受控及真实模型回归。最终39相关221/221；真实DeepSeek/Gemma同源任务各2轮、current/new/Stop六组16轮，以及真实公开arXiv明确网址各4门，全部已独立复核原件。原Gemma自然“resnet”题再测仍为1/4，另列歧义及测试环境限制，不改分、不据此改权限或网址策略。**本轮指定机制修复及展示调整验证完成，不宣布整个Agent验收**。目标仍为开页位置、原会话归属、新页共享及执行显示，不新增PDF、下载或另一套模型循环；授权按钮灰“允许”/蓝“会话内允许”已核实际39画面，旧预览未替换。

## 最终候选39的分层结果

| 验证层次 | 实际结果 | 仍不能推出的结论 |
|---|---|---|
| 授权按钮 | 实际39侧栏中“允许”灰色、“会话内允许”蓝色；原task/session点击回调与GrantScope未变 | 不把主按钮样式当授权范围改变；不自动更新旧预览 |
| Host/Node | 标准构建0；13文件221/221，无取消/跳过；37同源正控红→39绿且3例测试逐字未变 | 不以构建或fixture替代真实浏览器 |
| Native | 17个独立case，加同文档真实1case，各自然0、1项通过；两批四份生产文件逐字一致 | 不是单一testEXE跑18项；不包括任意网络压力 |
| 同源真实两模型 | 原任务一次批准，真实填写小明→独立current打开指南→返回原表单→新ref填小雨；下一问17、零工具；共4个completed | 私有epoch没有由模型控制器直接采集；实际返回用browser_navigate，不冒称模型走history/back |
| 开页与停止真实两模型 | 最终39的current/new/Stop六组16轮，14 completed、2预期user-aborted；原页/新页前台、原SID、准确新页自动共享、下一问捕获并送入正文均核到；停止后聊天无重放 | 保留DS两次find_in_page补读权限拒绝与Stop两条unknown；未知副作用不说成已回滚或从未发生 |
| 真实公开网站 | 明确当前页打开arXiv原论文，DS/Gemma各4门通过、Native自然0；实际原tab/target/SID、后问capture/prepared正文、完整DOM及身份原件均独核 | 不是PDF解析或下载；不能替代含糊自然原题的成绩；初始文档网络监听在HTTP target曝光后才挂入，不冒充采到了首个response/status |
| 原自然问法 | Gemma唯一重测仍原门1/4；T1主动澄清论文/代码/教程，T2实际请求PyTorch代码文档并得到dispatched/error/shown，T3条件给论文标题，数学17 | 原题没有指定论文，不能把合法澄清直接等同模型不会导航；实际错误页含ERR_NAME_NOT_RESOLVED，PyTorch不在本次测试DNS允许名单中，环境限制与现象一致，不能外推真实公网或产品DNS故障 |
| TLA+ | 原模型及6cfg未变；2正向与4故障配置符合事前预期，有真实正向可达状态 | 模型无Host scope发布变量，37→39由Host整合红绿证明，不能称TLA覆盖整个Agent或生产代码等价 |

最终构建绑定snapshot39（367输入，manifest `566abd82…3c1de`）和built Native185858565Z（receipt `988e5082…207c32`）。Root再核canonical367源零漂移；各实际运行711项清单、Native155份源码＋2只读输入、9份runtime及独立testEXE均前后匹配。详细原件分别为`ar39-same-origin-real-model-audit-c`、`ar39-six-model-audit-b-v1.json`及`ar39-six-model-audit-b.zh-CN.md`。这些清单数量不是宣称全部文件都被执行，各组统计不与历史35组求和。

最后公开URL/自然题三组的独审为`ar39-url-natural-final-audit-c.json`：两个4/4、原自然1/4；12段正式正文与实际完整DOM一致，12个正式turn均completed。三组各自XML1test/0failure/error/skip、Native自然0，711/367/157/16项身份及原Profile日志逐记录吻合。Root亲读这三个group的原件身份、退出与分数，并核实际自然错误页。这里自然题的Native测试退出0仅表示控制器/浏览器正常结束，不把它改为业务成功。公开两组首轮完成约6.054秒/4.754秒，后续问答约1.311–3.175秒；这些是本轮样本，不作稳定SLA或任意网络保证。

自然问法的归类有两层，均不改原判据：题面只说resnet，最初模型没有选定论文；原纸页oracle又只接受固定原始论文，故这项业务分数不能单独归因为导航缺陷。下一问实际选PyTorch后，正式seq25/26表明已在原tab发出导航，不是工具未注册或授权被拒。原report的`cases[1].materialProof.actual.actualPage`真实CDP正文含ERR_NAME_NOT_RESOLVED，页面为chrome-error://chromewebdata/；Native仍保原tab-1/target/SID及shared=true，document=null。原驱动仅声明arXiv/CVF四个DNS站点，PyTorch不在内；这只能支持测试环境存在未满足的前置条件，未另行测试普通公网，也不能把这项错误称为已确认产品回归。没有增白名单、诱导模型选论文、重跑直到绿或用两组明确URL成绩替代该1/4。

本轮最后Host只新增同closure只读分类，两个现有门共用；无新授权缓存/任务循环/兜底重发，官方DSH依赖与安装包未修改。Native负责实际创建、renderer停止及commit；Node负责严格交接与fresh授权/观察；Host负责将真实scope送给下一模型。原回执未知、拒绝与正式停止均保持真实状态。独立维护性复核及形式映射见`formal/BrowserCuNavigationHandoff-review.zh-CN.md`。

以下保留修前假说、原失败、构建错误和修正过程；含“拟/待实现”的段落属于各自历史时点，以上表为最新状态。

## 已确认问题

| 项目 | 症结 | 原始证据 |
|---|---|---|
| AR-06：新页已存在，但丢失导航回执就漏自动共享 | Native 已保存精确 SID/RID/父标签；NativeClient 仅在收到并接受导航回执后才保存 createdIds。停止/载体超时先退休 RPC 后，这个集合为空，finish 直接 skipped；下一问确实无正文。 | `navigation-late-creation-b/probe-01`：13 个受控场景，10 个对照通过、3 个目标红；其中实际官方 Host/Client 的 session.cancel 返回 accepted、turn 为 user-aborted、origin 仍活。永久测试 snapshot29 标准构建0、13项10过3红。没有真实模型或 Chromium 冒充这批证据。 |
| AR-07：停止 ACK 早于创建事实发布 | Native Navigate 可在插页通知中重入 end。end 已返回 ended:true 时，child 记录仍 pending/无 CID；外层 Navigate 返回后同一个 child 才变成 assistant-task 和精确归属。单补一次目录读取仍可能漏掉这个窗口。 | `navigation-end-order-c/red-01`：真实隔离 Native 单例自然 exit1，唯一失败是 ACK 时精确创建事实缺失；返回后事实、原 unknown、无 share/grant 对照均通过。 |

第二项来自真实 Native TabStripModelObserver 插入通知，不是推测线程排序；同时它没有证明用户窗口每次 Stop 都恰好命中该小窗口。第一项正式 Host 复现则已证明普通 Stop 路径的实际可达性。加速外层超时不等于普通网站稍慢就一定触发：生产 Native 8秒回未知、载体10秒的正常及时回执对照可正确共享。

## 事实归属与方案

Native 是实际创建事实的所有者，工具回复是这项事实的一种交付渠道，不能让回复被取消等于创建没有发生。

1. Native end 立即封闭许可并取消原操作；仅当本次同步创建发布范围尚在执行时，延后 ACK 到创建事实已写好或确定没有创建。复用现 starting 与作用域收尾，不等网页网络提交、不新增方法。延期项带 RPC ID、上限16，cancel/超时回收；owner/context 销毁不能返回假成功。ACK 回调可重入，后续重新核弱引用和上下文。
2. NativeClient 任务结束时先完成原 CU 停止，再确认本次已使用的独立导航结束；不再依赖已取消的模型信号完成共享收尾。真实 view/surface/context 已失效则不接纳新共享。
3. Service 在已有一次目录刷新及串行 pins 事务内，按本次精确 SID/RID/冻结父标签补查创建记录；与现有已确认页去重。新页即使尚无 HTML 正文，也可以有真实归属，读取权限另管。
4. 旧 CU 的精确页恢复与独立导航的原始来源恢复用明确类型区分。旧 CU 可以有嵌套工作页，不能把独立导航的固定父标签条件错误套到旧 CU。
5. 保留用户手动共享意图版本、10页上限、原会话/窗口边界及一次自动 pins。原 unknown 和 user-aborted 不改成成功，不接受迟回复、不重开页面、不恢复已退休 CU，也不把自动共享当正文读取成功。

没有依据时不捏造“还有1页未共享”；元数据查询失败与已确认创建数量分别处理。已有正常已确认集合保留，用于维持原失败计数和及时回执路径。

实现前独审还确认：旧 CU 与独立导航可以具有相同 SID/RID/父标签，单靠这三项不能判定创建者。因此 Native 创建记录新增可选 `sourceKind: browser-navigation`，唯一写入者是独立导航的实际 new 分支；旧 CU、用户链接及历史恢复不写。丢回执恢复须有此标记，正常及时回执已有准确创建来源证明，仍允许旧 Native 无标记。Host 严格校验，typed recovery 区分 pages/navigation；不能把已失效的旧 CU 恢复槽改走新导航。新增标记要求 Host/Native 配套发行，未宣称旧严格 Host 可读取新 Native。初稿的“完全不加字段”已据此修订，而非靠 URL 推测来源。

## 已执行与仍开放（11月28日追加）

| 层次 | 实际结果 | 限定 |
|---|---|---|
| 不可变快照30/31标准构建 | 两次项目 `scripts/build.mjs` exit0；31较30仅新增1个测试 | 原 dist、用户 Profile/预览未替换 |
| 原红与候选共享 | 29原13条10过3红；30新25条全部过；31原25字节不变＋mixed confirmed CU/导航撤权新增1条，26/26 | 原失败没有放宽；受控 Native fixture/真实官方 Host 不算实际模型或 Native 浏览器 |
| 相关旧回归 | 快照30的11文件153/153，零取消/跳过 | 与既有其他批次重叠，不相加作独立总数 |
| Native 顺序与兼容 | receipt164905303Z，6独立进程均1/1，155输入及9运行构件前后匹配 | ACK时来源已稳定，creation scope仍可能未退出；不是网络提交/正文或共享已完成 |
| 反向检查 | 独立编译副本去掉 post-pins 撤权否定条件，新增mixed用例准确在 shared≠failed 断言变红 | 首次副本缺 package.json 导致模块加载失败，仅为测试前置失败，原件保留；第二次才是有效变异检出。正式快照及产品未改 |
| 有限TLA+ | 新 NavigationCreationHandoff：2个正例无反例，2个故障配置分别命中 ACK/遗漏恢复的不变量，均与事前预期一致 | 单child，非全源码/多RID证明，不替代mixed真实回归；旧13个自动共享形式输入未改 |
| 两模型明确新页三轮 | `r31-ds-new1` 与 `r31-g4-new1` 各3/3，正式终态、前台/共享、下一问正文及数学聊天成立 | 隔离实际 Native 引擎；完整文本/绘制与结果独审另记，不冒用户普通窗口验收 |
| 两模型途中真实停止 | `r31-ds-stop1` 与 `r31-g4-stop1` 各2/2：唯一实际GET未回头/正文、对应new工具尚无回执时点击真实Stop；正式aborted:user、原unknown、child同SID且shared，下一问17/零工具/全文一致 | 自有HTTP起点，不是NTP；未要求已停止的空白页有正文。公共Native state证实active child所属SID，未暴露创建RID，精确来源由前述Native边界另证 |
| 当前页变体 | `r31-ds-current1`、`r31-g4-current1` 各1/3；首问实际未打开，第二问无新页正文，数学正常 | 先observe后同源URL优先旧CU，得到unknown/false；原失败保留，不能把目标参数正确当开页成功。第二问另有夹具拒绝CU，不新增算产品权限故障 |

当前页新发现单列 AR-08，现已查明拦截点：同源入口后跨源重定向走旧 CU 时，Aegis 的 PagePolicy 精确网址检查返回 `actor_explicit_policy_block`，Actor navigation throttle 随后取消。不是由 `unknown` 推测，也不是 IP/localhost 或管理员企业策略：固定 Native runtime 的标准 Actor trace 中，首请求为 allowed/AllowHttpLocalhost，重定向目的为 blocked/actor_explicit_policy_block，随后 Cancel；首轮没有目标站 GET。原 PagePolicy 只认原文档或该次旧 CU navigation URL，因此重定向目的不匹配。不能放宽这条 DOM 操作权限策略来修普通开页。

诊断原件见 `navigation-late-creation-b/actor-trace-cause-audit-c.{json,zh-CN.md}`，固定 6,275 字节 trace SHA256 `ddf4e9a5969ee1b05e357008eb3e665b74669f903f8a2f33163aaa01890c778b`，使用 Chromium 官方 Perfetto descriptor 及本机 protobuf 严格解码。只输出白名单事件和合成站点标签，不在报告复制原始 URL、任意注释或截图。该单次诊断的 Native teardown 另有 COM AX ghost_count=1，进程自然退出1，原因尚未查清；因此不能把它计作 Native 通过。三轮正式结束和 gating 观测仍保留，业务原分数仍1/3，不因第二轮新 RID 后独立导航成功而改分。无 trace 的对应诊断 Native 自然0，两种证据分开。

公开导航若统一走当前独立后端，会终态退休旧 CU，破坏“guide→back→fill”的真实合同。该合同已在同一当前 receipt 的真实 Native 复核中1/1、自然0（6.402秒），不能放宽它。拟在既有 `context/navigation` v2 内先非终态停止并确认旧输入，再执行一次浏览器导航；只有原 owner/权限未变且实际同源 commit，才给私有 continuation，Node 经原 fresh grant/观察链消费。跨源可正常浏览，但旧 CU 退休；浏览器结果与 DOM 续接分别判定。方案详见 `r28-architecture-review/ar08-private-continuation-contract-a.zh-CN.md`。当前仅两项 Native 行为红和 Node 边界测试在准备，尚未实现或关闭 AR-08。此前 NTP 明确网址两模型各4/4仍是另一场景证据，不覆盖这个分支。

修前两项 Native 行为红已于11月28日02:10完成：正式 receipt `assistant-dev-20261127T180553287Z` 构建0，9项生产 runtime 与164905版本逐字节相同，只有测试二进制纳入新增164行。`LiveCuIndependentCurrentRedirectDoesNotInheritDomAuthority`（1.250秒）和 `LiveCuIndependentSameOriginGuideBackFillKeepsPermission`（1.066秒）各1项唯一失败，都在第一条派发断言得到 `not-dispatched` 而非预期 `dispatched`；各进程自然1，无error/skip/强杀，无 COM 或超时混入。原 CU 没有先 End、换 RID 或重新授权。完整后续业务断言尚未走到，不能由首红声称其它断言都已验证。见 `navigation-late-creation-b/ar08-native-red-01`。生产交接尚待实现及红转绿。

Node 候选已在 snapshot33 实现 exact 1/2 版本握手、原 anchor 的 v2 固定路由、一次 RPC 私有 continuation 读取和原 fresh grant 路径复用。标准构建0，新交接及路由测试65/65；连同已选旧 CU、编辑续发和创建共享范围，12文件212/212、自然0，无skip/cancel（含上述65，不相加）。snapshot32修前原件是11过54失败，绝大部分只到达 v2 unavailable 前置门，不能说它们已复现深层 consumer 错误。snapshot33各目标边界才实际走到并通过。这些都是受控 Native 帧与真实 DSH 边界，不是真实 Chromium/model 验收。

独立源码审查随后确认的两处候选 P2 已完成定向红绿。snapshot34 标准构建0，61项55过6失败：4条实际叶失败为数组 changeKind 未被拒，以及origin权限请求、surface目录请求、context目录请求被持有时未及时归结；另外2条只是父组失败。对象/数字 kind 对照原本拒绝，未扩充成更多真实漏洞。原件完整保留。

snapshot35仅把新枚举改为字面量精确比较，并在accept入口复用现有signal组合，给目录、权限请求和每次await后的重核都绑定同一原surface/context/origin。测试及原断言未改。标准构建0，12文件218/218、自然0，无skip/cancel；其中四目标叶都实际通过。已确认的浏览器committed/shown仍保留，退出等待不等于撤销实际导航。独审记录见 `navigation-late-creation-b/ar08-snapshot33-review-addendum-b-v2.zh-CN.md` 及同目录后续34/35审计。本结果只覆盖accept自己已经派发的目录/权限等待，不声称现有共享服务队列中排在无关后台请求后的任意等待都可立即取消。

Native候选独审还发现一处需纠正的行为收紧：软停预清 `created_documents_` 会撤掉同RID下、物理文档与URL仍未变化的旧后台工作页能力，原导航交接没有此行为。它与永久创建metadata或Node已确认分享集合不是一回事。现 `CanUseCreatedDocument` 仍精确核weak document、当前frame、URL和前台条件，清旧观察ref另由既有控制负责；因此保留原Map，跨站/unknown/Stop终态再按原End清除，不让本次source同源修复切断其它旧工作页。正在补真实Native正反控，候选尚待最终冻结、编译及原题双模型复测，AR-08仍开放。

该Native候选已按上述合同修正并经独审：新增83行真实child正/负控，原工作页不变时必须鲜读/观察，换文档时保持原task epoch有效才检查拒绝，不能靠停任务造负控。首次正式构建 receipt183516844Z 在测试编译失败：三处lvalue DictValue.Set链不兼容，六条诊断均在新测试，未运行Native或模型，不算业务红。freeze-v3仅把三链拆成独立语句，参数/断言不动、四生产哈希不变，逆替精确还原freeze-v2；失败原件保留，正按标准入口以失败同步receipt为已记录基线重编（入口明确允许failed作同步基线，运行仍只许built）。17项Native runner及后续双模型6组原题控制器已事前冻结，尚未启动。

重编 receipt184106865Z 已built/自然0，SHA256 `5f6758f4b6cfd664ae08f05bac9b6c420f7aacc27aac4d7ad7a3544952f50958`。17项真实Native逐例独立进程全部1test/0failure/error/skip、自然0、无强杀，155项源码及9项运行文件前后匹配；含原两红准确转绿、真实renderer ACK之前零导航及之后一次导航、End/revoke迟ACK不派发、忙输入拒绝、同源guide/back/fill、旧工作页正反控、Reset/foreign/revoke以及既有AR07六例。原XML和properties见 `navigation-late-creation-b/ar08-native-v3-01`，不是由runner整体exit0推断业务通过。Root首次启动前手抄runner完整SHA有误被guard拒绝，当时无测试目录/未启动Native；随后读取已登记精确SHA核对再启动，未放宽门。

当前已启动Node35＋该Native的6组真实模型串行复测 `ar35`：DeepSeek/Gemma各current/new/Stop，原v4与Stop驱动、短题、权限夹具和业务断言逐字保留；每组新Profile。具体结果尚待原件复核，不提前算通过。真实独立current同文档hash分支另发现未覆盖，C仅准备test-only草案，当前未改源码或运行；旧Actor同文档测试不冒充此分支，也尚未据同步handle边界猜成真实缺陷。

上述6组已全部结束并独审：16轮=14 completed+2预期user-aborted；四组正常开页分别实现正确current/new、原SID/共享及下一请求真实captured+prepared正文12组/91%，六个最后数学轮均17且零工具；14段正常正文与实际完整DOM匹配。实际运行清单709项前后相同，非旧707。保留3条跨源后CU/本轮补读拒绝以及2条Stop unknown，不称全程零工具错。原件及统计算式见 `ar35-six-model-audit-b-v2.json` 与中文报告；审计v1两条Stop字段误读已更正并保留，不改原业务分数。Root已亲自核四段摘要和数学、实际DS审批蓝灰按钮及Gemma结束用时收起/居中统计截图。

同文档hash补测也已按原草案单独完成：test-only receipt185858565Z built0，9项生产运行文件与184106逐项相同；`LiveCuIndependentSameDocumentCommitKeepsFreshObservation` 1/1、5.466秒、自然0、无skip/强杀。实际同frame/weak document/docID/tab/target、一次真实same-document commit、严格committed/shown、原epoch1私有proof、fresh grant、旧ref拒绝与新ref trusted fill均由真实断言核到。详见 `ar08-native-same-document-audit-c`。同步handle早回仅是先前待核假说，本例不支持把它列为已知故障；未扩成更多未观测保证。

**追加确认的Host整合阻断（以下为修前记录，39已窄修）**：`browser-context.ts` 649–653把所有 `browserNavigationUsed && !retiredActionTarget` 的RID都清为unavailable，即使上方614已通过严格Native proof刷新出合法同源ready scope；随后 `action-tools.ts` 308拒CU。372处同类primary判据本身在live CU时未直接触发终态拒绝，但应共用语义避免漂移。四个Host版本路由测试只检后端选择，旧guide/back/fill又是v1 stub，故之前218/18项组件绿和跨源16轮不证明这一真实组合正控。

经Root/A/C分别读源确认，拟在原closure中集中只读判据：用过独立导航且无退役恢复，只有**本claimed RID、Native exact v2、actionToolsAvailable显式true且actionExecutionEnded显式false**才继续保留已刷新的CU scope；其它仍沿navigation-only收口。它不授新DOM、不重新grant、不复活actionEnded，授权依据仍是NativeClient严格proof→fresh capture/grant/openActions的原链。正在新增official Host＋实际NativeClient受控正/反控，先得到正式业务红再修改；随后用同源表单/指南真实两模型检查先fill→独立导航→fresh→返回→fresh fill及普通聊天。旧click合法完成只记新v2分支未覆盖，不能替代正控或硬改模型工具选择。

上述方案已落实为Host同一closure内一个只读`navigationOnlyRequest`判据，两处共用，未增第二份授权或任务状态。37正式构建0后同源正控completed但字段仍为小明；Native已有fresh observe而下一模型scope被清空，跨源和缺proof两反控正确。39仅改Host，3例源码与编译测试逐字不变，13文件221项全部通过，无取消/跳过；正控原RID/一次task grant、epoch1，fresh guide正文/ref进入下一模型并完成第二次填写，两反控仍无新文档输入。36测试类型与38参数类型的构建失败均保留，不算业务红，也未使用部分dist。独审见`ar08-host-scope-closeout-a`及`ar08-host-navigation-scope-audit-c`。

39实际模型新同源正控`ar39-ds-same`/`ar39-g4-same`各自然退出0：首问分别19.464秒/14.515秒，后续“11加6呢”分别2.226秒/2.010秒并答17、零工具。初始页和问题只含小明，新值小雨仅在指南正文；真实trusted input/pageshow顺序为填写小明→指南→返回原表单→填写小雨，零POST、原tab/target/SID不变。两组均实际命中v2独立current并保留原任务操作上下文；Gemma末次ref来自返回后的Host controls，未冒称它显式observe。私有epoch没有由模型驱动直接采集，仍与组件证据分开。最终身份、完整DOM和正式日志由独立审查者复核；尚不以这两组代替Stop、新页、外站或用户普通可见窗口验收。

## 真实停止证据后核

Stop场景在运行前固定两个短问“新标签页打开<实际/slow网址>”“11加6呢”，未教模型如何调用工具。fixture 只提供真实HTTP端点并持有响应，不替换模型。观察门同时要求正式工具的完整网址和target=new、唯一GET晚于call、响应未写且仍开、无工具回执/轮次终态、同SID且真实停止控件可用；6秒保守观察窗口未命中则标未覆盖，不追下一步或重试题目。未改变生产8秒观察门、Host或模型超时。

| 实际观测 | DeepSeek | Gemma4 |
|---|---:|---:|
| 工具正式call至点击Stop | 124ms | 153ms |
| 实际GET至点击Stop | 69ms | 95ms |
| 点击至正式user-aborted | 11ms | 12ms |
| 点击至观察到同SID child共享 | 1,121ms | 1,106ms |
| 原副作用结果 | unknown | unknown |
| child状态 | active、shared、document=null | active、shared、document=null |
| 下一问 | completed、17、零工具、全文UI吻合 | 同左 |
| /slow请求数 / Native退出 | 1 / 自然0 | 1 / 自然0 |

停止后的真实网络连接已关闭，测试server始终没有回头或正文；测试仅在正式终态与共享观察之后才释放持有对象。共享不是读取成功，未补造空白页正文，也未发第二次导航或人工激活救场。原件、运行时707项前后身份、实际正式日志和Root离线重渲染/校验见 `navigation-late-creation-b/real-stop-root-audit.json` 及脚本。两个原始驱动、事前登记和生成逆向校验保留；代码和旧预览未因测试而改写。

正常new/current四组的独立审计为 `navigation-late-creation-b/final-model-audit-c.{json,zh-CN.md}`：12个completed不等于12题通过，new各3/3、current各1/3。current诊断名 `CURRENT_PAGE_TARGET_REPLACED` 实际由论文目标descriptor缺失触发，原target仍在/form，不能误报它真的被换了。新页组中DS首轮find_in_page确有未获本轮补读权限的工具错误；开页已committed/shown并在收尾共享，后问正文成立，不称零工具错误。

本阶段没有改官方DSH、另造任务循环、后台重发或URL特例。最终包含Native创建发布屏障与明确创建者、原Client/Service交接、原navigation v2的确认停止/私有同源proof及Host只读scope判据，还有执行显示、可信统计与授权按钮展示。来源标记与新版Host/Native必须配套，用户原dist/Profile/预览及试用包仍未覆盖，未提交推送。AR-06/07/08已完成所列机制回归；原Gemma自然问法仍保留1/4，PDF/下载、全部网络、复杂CU和普通人工窗口不在本次整体验收结论内。

## 验证门槛

- 原 13 条回归：停止/迟回仍是 unknown，精确创建页共享，下一次同 SID 的真实 prepared 输入包含新正文；正常、无child、外SID/RID/父页/窗口、手动撤回、origin关闭、重复finish对照保留。
- 新 Native 顺序红变绿，同时检延期 end 取消、容量和 owner 销毁；原回执仍 unknown，无额外分享/授权。
- 补停止 ACK 未确认时零 pins，以及尚空白 child 的归属共享；不靠 sleep、无限刷新或放宽业务断言。
- 先标准构建和定向受控验证，再真实 Native 与两模型连续回归。正常已知网址两模型各4/4已完成，只说明明确当前页场景；原 Gemma 自然问法失败保留，不替换成绩。
- 原 pipeline/Native/控件代码之外不顺手重构；实现后重新独立审查，不以构建成功替代以上门槛。

原件均在仓库根 `.artifacts/acceptance-feedback-20261127/`：`navigation-late-creation-b`、`navigation-end-order-c`。该目录日期保留为本轮起始日期，记录跨至11月28日。
