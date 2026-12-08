# 32页共享目录方案独立审查

结论：可按现有机制小范围推进红测和实施，32仍是本阶段候选保护值，尚未验收。无需新增Native快照RPC、成员主库或累计正文10页计数。现有方案需把下述消费者和兼容边界写清并验真，不能只提高Registry/pins常量。本审只读当前代码、3b前置记录、wire记录与容量测算；未构建、运行测试/UI/模型或修改产品。

## 容量与授权分别归属

已核对当前代码：Registry成员保护在`src/browser/context.ts:154,261`；普通创建消费在`session-service.ts:202`；手动共享在`:560`；任务补充在`:667`。Native `assistant_browser_broker.cc:75` 的 `kMaxSharedTabs` 还被proof批次`:2030`、关页批准`:2747`、Source/CU新页计数`:3136,4832,4835`、pins成员`:5208`、创建消费列表`:5221`共用。全局替换为32会扩大动作范围，不能采用。

本阶段采用根代理已确认的窄合同：新cap本地完整成员数加本次显式remote引用合计不超过32；单次显式remote选择仍最多10；旧无cap仍合计10。不可读本地成员也计成员容量，不能以readable过滤绕过。Native按真实新能力声明版本与32限制，Node验证配对及依赖、同context多Surface能力一致，Service/Registry通过已验证context容量投影。能力缺失回到10；未知版本、缺一字段、任意limit和依赖不成立须明确拒绝，不能由actionsVersion或数组长度猜容量。

proof单批、旧Host来源快照、CU/close每批与工作页保护仍10。任务页来源总成员可纳入32，但实际Actor新增工作页仍10，`TaskTabSharingFact.added<=10`不是应全局提高的目录门。普通用户创建消费可用有界成员批，若选择保留每次created消费10，则Service须分批完整集合提交，不能把超过10个待消费ID一次塞给旧批门；若此批也按新cap改32，须明确它只消费既有用户创建事实，不能借此提高Actor开页数。

## 分批冻结可复用现有共同截面

当前`NativeClient.bindConversationRequest:841–849`会冻结全部local/remote，再一次proof；`checkLinkedScope:3021–3044`的初次完整验真也会向Native发全部目标。两处都须按最多10串行拆批并合并声明的原grant基线，不能只拆最初那一次。每个返回批需按该批原目标顺序、数量、context/tab/doc/url及origin SID/RID/stamp严格校验，拒绝重复、漏项和外来grant，不能把最后一批当完整baseline。后续读取仍沿现单目标v3原edge/doc检查；v1/v2和Source-bound全集合语义保持。

根代理已接受：先取得**全部**相关context的稳定baseline catalog，再取全部原proof，Native lease.ready之后完成所需全批proof复核，最后逐一直读**全部**context closing catalog，分别要求revision与原baseline相同且小于Native INT_MAX；末尾仅同步检查原对象/lease/membership再prepared。这个严格顺序存在共同截面：全部proof结束到第一条closing读取之间，各context都处于各自baseline→closing未变区间内。某context在自己closing以后发生变化，是冻结后的撤销/导航，实际目标的现有Native检查仍须拒绝；不能因此误判“逐窗查询天然无法形成共同截面”。不需为此新增expectedCatalogRevisions请求字段。

实现必须持有每个来源**冻结时**的不可变baseline，而不是结束时读Service最新revision作比较。现`session-service.ts:427`仅在完整稳定refresh成功后写catalogRevision，适合只读getter；须在同一同步段取得候选和这个原revision。源context实例、Profile/window、lifetime必须仍是原对象，origin也应进入闭合，即使没有本地可读来源。Native catalog revision饱和不能作为稳定证明；不能用JS通知版本或sourceRevision代替。失败不静默删源、不把新批补进旧RID、不循环发用户输入。

初次binding仍可能在prepared前被发布，必须保留此前已修的prepared可读门；同RID重试必须用原binding的冻结来源、容量和baseline，不得重采最新目录覆盖赢家。已prepared匹配重试继续只核原owner，不被无关后续成员变更毒化。取消、Surface关闭、A→Y→A、context重建、迟到proof和首创建者迟取消均沿原精确清理规则。

## Required：远窗来源列表不能遗漏分批

当前`native-client.ts:1675–1686`的`linkedReadChoices`对一个远窗全部共享可读页一次调用`linkedReadScope`。即使bind已经分批，远窗有11/32共享页时，打开资料选择器就会先收到Native protocol-error。这是本容量阶段的实际消费链，必须一起按10分批；仍不可读取正文、pin或输入。候选展示不是新权限，真正提交时依原显式选择和doc/edge/revision重新冻结。picker目前`full/overLimit`用`10-localCount`，须按新总32且remote选择自身10两条同时限制，不能使local32导致负额度或把remote单次扩大32。

## Required：compact归一化和现代create二次解析

已核wire预审的三出口：browser-watch `server/transport.ts:595–600`、browser state/share/new `:1180–1185`、现代create `:798–800`。须同一纯投影在编码/stream预算前调用，内部state和registerBrowserSessions仍用完整可信形状。document/captureDocument及其null差别不动。

新header在view/open声明编码，空body合同不变，View只保存格式选择；旧server忽略header后返回完整格式，新Client仍读得懂。compact必须显式版本，未知/混合形状拒绝，不可泛化成“缺sharedTabs也允许”。cap字段只来自经验证的Native支持，wire标记不是权限证明。

具体容易漏的入口：`http-transport.ts:844`先parse现代create响应为内部完整state，`app.ts:381`再经`applyBrowserState:1298`parse一次。如果compact parser只容许“有标记且sharedTabs缺失”，归一化后带sharedTabs与cap32的对象第二次会被拒绝。须定义规范化完整形状的明确合法性，或让这条路径只parse一次；不能为解决二次解析而让任意畸形legacy缺字段通过。须有>10现代create/归一化重入资格。

## Required：旧Client超10不能把成功操作伪装成失败

旧parser明确`sharedTabs<=10`。保留legacy完整数组只解决字段省略兼容，不等于旧脚本能接收32成员。根代理已明确不宣称旧Client支持32，这一限制合理，但要避免提交后的回执歧义。

建议旧view只保证<=10完整；纯state遇>10可明确需刷新，watch走既有终止error/lost并给明确升级信息，不伪造空集合或截前10。**不能在manual/现代create已经Native commit以后仅因state无法编码而普通409**，使调用方误认操作未发生、进入unknown和重试旧意图。可在可判定的写入前拒绝旧view扩大范围，或区分“操作已提交，状态需要新版”的既有回执事实；不需要新运行状态机。对无法预知的并发增长，同样须诚实保留已提交/未知边界。新产品Client主动opt-in compact的路径应正常完成。

## 32候选的证据停止线

容量前置脚本是合成UTF-8序列化，不是真Native压力：长字段32页完整pins约186KB，watch约1.12MB；叠加8KB icon包络约1.82MB，仍在watch自身4MiB内，不是Native1MiB帧。只省sharedTabs减少共享行副本，但tabs仍含窗口全部未共享页；K32不能保证任意窗口标签数下state都fit。catalog32条加极端共享SID提示仍有guard组合越1MiB风险，不能无条件宣称32条永远安全。

本阶段只签32，测算可保留64/128/256对照但不开放它们。真实压力须覆盖长UTF-8字段/图标、32成员含不可读项、额外未共享页、32满额与33拒绝旧集合保留、manual/created/maintenance完整pins、队列背压与分页途中修改。Nativeproof/正文/动作的旧负例保持。真实侧栏至少自然发现第11页/非预览来源并实际读正文、关闭无关页后原来源继续、下一轮新页可用、当前页位于尾部且未共享时不捏造读取权限；保存整窗及官方tool/result。

这些Required闭合后可小范围实施，当前不签容量、传输或产品验收通过。已完成的169/17及free43属于上一来源工具阶段，不拿来证明32实现。无新增Native RPC/权限账本的理由；不扩到无限目录、窗口所有tabs分页或整个助手架构重写。

## 首稿实际diff复审与真实消费者红例

已逐份比较`directory-capacity-baseline`与当前NativeClient、Registry/Service、HTTP carrier/bridge、Client parser及Native Broker。Native产品差异只有目录常量32、注册配对能力、pins成员和created消费列表两处目录守卫；proof/close/Source输入创建计数仍取原10，工作页另10，旧Native协议没有被全局改大。Service按验证后的context容量构造Registry，创建/手动/维护仍提交完整成员集合；任务补充只扩大剩余总容量，单次新增仍最多10。没有新增正文累计计数。

referenceProof逐批不超过10，原linkedReadScope严格按每批原数组验证SID/RID/数量/身份，合并为只读内部baseline；首次入场、lease后的完整验真两处都走分批。后续单目标仍比较原edge/doc，不把fresh proof写回binding。catalog闭合读取复用实际context的navigation/lifecycle/created能力，原prepared门、赢家复用及catch精确清理保持。远窗choices已分批，picker展示候选解析限64×32，但显式remote选择仍10。

三wire出口已共同调用纯browserSurfaceWire，注册会话仍用内部完整state；HTTP只在出现format字段时解码，public watch/state/share/new给消费者完整形状。parser严格拒compact混入sharedTabs、未知格式、不配对能力和超限成员；归一化去掉wire marker、保留真实cap与完整sharedTabs，因此现代create二次parse32可成立。默认legacy不做提交后409，不截断共享集；新Client可读旧server。该实现选择仅保证旧脚本<=10兼容，旧脚本>10需升级，不能称旧Client支持32；本文前述409只是方案选项，不是本首稿声称已实现的行为。

### Required：空本地可读集合的origin基线取晚

初稿先冻结localReads，await远窗freeze后才在referenceCatalogBaselines对空本地集合fallback读取最新origin.service.nativeCatalogRevision。远窗等待期间本地从无可读源新增并确认A，晚baseline可能已是新revision，closing相等，但原localReads仍空；这样无法证明完整同一截面目录。已向根代理指出并要求原local空/仅不可读源两变体及下一RID可前进。当前源码已改为origin refresh后与local冻结同一同步段捕获originCatalogRevision，baselines从显式`[[origin,originRevision]]`开始，不能晚取最新值；该源码选择关闭缝，具体红绿资格待终审原证据，不能只据根代理报告签测试。

### Required：目录32必须依赖真正page-read协议

初稿cap32守卫仅检查raw pageReadSupported=true，漏了pageReadVersion。真实派生pageReadSupported/linkedReadSupported会因缺失或未知协议版本而false，仍接受目录32，违背依赖。已指出；当前源码新增`payload.pageReadVersion===NATIVE_PAGE_READ_VERSION`守卫，旧无cap降级语义未变。需保留缺失和未知pageReadVersion注册拒绝资格。

### Required：picker的旧overLimit会拦住全部发送

实际`linked-source-picker.ts:110`首稿overLimit仍用localCount+selected.size>10。`app.ts:2035,2202`对所有发送调用它，故local11即使没有remote引用也会禁发。此为产品UI漏口，不能由NativeClient分批/容量测试覆盖。

按根代理指定，本审只在既有`tests/linked-source-view-picker.test.ts`补4例，用真实JSDOM挂载组件与checkbox.click，不改产品，不构建。`directory-capacity-picker-qualified-red.log`实际6例3PASS/3FAIL：旧2例保持绿，remote第11个checkbox禁选保持绿；local11空remote、local31+remote1、local22+remote10精确失败于overLimit=true而期望false，没有资格/加载失败。最后一例修复后还会继续验证local增长到23+remote10=33须阻塞、移除一个引用恢复32，不能只测正例。此红已交根代理修产品，本审未代修。

同一预算耦合还有`app.ts:1232`：本地共享checkbox也用linkedSources.full()；该函数在remote选满10时为true，即使local0、总量10<32。remote自身10应只限制追加remote，本地新增应按local+remote总32判断，不能把两个full合并。已交根代理补真实挂载消费者变体。picker-limit仍静态“本轮最多10网页”，引用共享失败仍检查sharedTabs===10；需随真实目录上限和remote独立限制显示准确事实，不能在32阶段误报10。

截至本节尚不签整个实现：上述UI根因已有准确红，待修复、正式build/相应组合和真实>10侧栏后再限定验收；首稿218项自动绿不包含这些后补UI反例，不能覆盖它们。

## 最终实现与free44限定终审

结论：本阶段**目录成员32的Native/Node实现、分批冻结、状态wire去重，以及真实侧栏12成员下非首10预览来源读取链**可以限定收口；没有剩余阻塞此功能范围的Required。不是所有UI细节、极端元信息性能或完整目标通过。本轮终审只读源码、原始日志/报告与图片，没有另跑测试、模型、UI或构建。

### 三类已确认缺陷的修复与资格

- originCatalogRevision现在在origin refresh后、localReads同一同步段冻结；referenceCatalogBaselines从显式原origin revision开始，不因空local集合在remote await后晚取新值。原始`empty-origin-before-fix.tap`两个变体均准确Missing expected rejection；最终正式组合中无本地可读/有不可读本地页两变体均成功。原候选被拒后新RID继续，不是只断言失败。
- cap32注册明确核pageReadVersion===NATIVE_PAGE_READ_VERSION，缺失协议守卫的原红及后续依赖负例仍保留；最终组合内pageReadProtocol等依赖拒绝通过。原旧无cap降级不变。
- picker.overLimit改为remote选择自身>10或local+remote>目录实际limit；directoryFull独立供本地checkbox使用，remote10不会单独锁死尚有总容量的本地共享。我的原合格红6例3FAIL保留；最终6例全绿，含local11可发、31+1可发、11th remote不能选、22+10→23+10必须阻塞→移除恢复32，新增directoryFull负例不替换旧断言。app本地checkbox使用directoryFull，引用失败容量文案改取actualLimit。

`directory-capacity-node-formal-final.log`实际227/227、零失败/取消/跳过，89.5秒；包含这6例、完整目录/旧协议/Host/HTTP及24项容量受控帧资格。标准最终JS build已完成。`directory-capacity-final-source.log`保留过一次Stop测试器在精确cancel frame送达前检查而失败的记录，不把它伪称产品绿；当前测试等待真实outgoing request/cancel且核精确in-flight RPC id，不声称受控fixture证明了Native cleanup ACK。最终227含该修正资格。删除closing调用的受控加载故障会使ABA反例准确失败，产品源码前后哈希一致；这不是Native二进制条件变异。

### Native真实32成员及边界

正式receipt为`assistant-dev-20261207T060011788Z`，status built。`directory-capacity-native-formal-summary.json`独立解析40个用例，每个恰一次SUCCESS，无重试；process记录retry-limit=0、exit0。新增真实renderer用例包含32成员pins接纳，整32目标proof请求拒绝、分批每批<=10成功、非首批目标reference-read返回text字段；第33成员拒绝后原catalog/原来源proof保留。实际测试未把Native proof批或CU/close改32。

当前canonical Broker、C:/src构建副本和receipt wanted/canonicalWanted均为SHA256 `07F3D486B890D6435BAEF205BEAF13ABA2ADE1215E5B4604015A05176A27DA84`；现场EXE为 `70BC6B629E61BB87FE9F5C8EED53A950612C8E987A7410575B9AB74CC1B69DBA`，与过程/真实44记录一致。没有拿旧041736130Z Native证明这轮32实现。

### free44：超过10成员的真实侧栏链

已亲读free44 official-client-events/report与真实driver，逐张查看整浏览器图13、17、23、25。用户手势路径逐个新建并导航11个页，加原Tea共12个；当前固定回Coffee。没有靠测试器手动checkbox把自动共享补成成功。图13已显示12个真实标签及“正在分享12个标签页”；真实textarea编辑后sendDisabled=false，实际发送成功，直接覆盖此前11页禁发的产品漏口。

自然第一问“我共享了哪些网页？把标题和网址列给我。”后，官方seq15→16自主调用list_page_sources，返回total=12、12个元信息条目、nextCursor=null，不预读正文；图17实际展示第11项Yogurt、第12项Oat。首模型schema有目录工具，正式请求有目录描述。

自然第二问“燕麦那篇主要讲了什么？帮我捋一下，挑几句原文给我看看。”实际seq30→31与35→36读取`tab-12`、同一documentId `17c887c4-2dd0-4ed7-9af6-c547c0bf4266`、URL `https://en.wikipedia.org/wiki/Oat`，正文分别11962与11943字符，均非error。第12来源不在原首10元信息预览里，没有用新累计10正文页门挡住它。图23显示Oat回答及原文片段，当前仍Coffee；这里不评判模型百科回答的全面性或把两段正文说成逐字全文审核。

第三问换题9乘6，seq50正式completed，图25显示54。三轮正式end分别seq21/41/50，全部completed；整窗13/17/23/25始终Coffee，没有助手抢前台，也没有可见红字或“结果未确认”副作用灰字。当前正式dist只读投影这些官方事件：目录和两次read均readOnly+succeeded+settled；第一轮无正文证据，三轮无actionNotice。不是只据最终completed判读取通过。

本轮25张整浏览器PNG及页面观察图保留；本审亲看指定四张，不声称全部逐张检查。实际Flash low配置记录一条沿用设置，不夸称每轮另有独立header。Native进程exit0、gTest1/1，client cleanup空、凭据扫描零、测试凭据已清理。14项运行文件before/after与当前文件逐项hash相同；proof列12项源码/Native测试输入也已独立逐项算hash吻合。NativeClient源码 `7F0D13D45CDA3A2305A54705224A745F8E4548D5D70E8C871FB4337A8F861C03`，运行dist `5F5B08C6FB22D5716A48A730D6690D5395F4D5F77BC9897DC40CB49282B437C6`，app bundle `BCB24F689BE02A21FC25659799AC4ED6CC87ECC5890FB2459AB0B6BF8E2BBE72`。原始report businessAcceptance=false/REQUIRES_REVIEW保留，不改写为笼统PASS，此审给独立限定结论。

### 明确保留

- picker-limit仍静态“本轮最多使用10个网页”，在新32总量满额时显示不准确，已确认是未收口展示项；它不再是发送门禁，但不能称本阶段全部UI文案已修完。
- 旧脚本只承诺原<=10组合兼容；默认legacy保留完整集合，不截断，不做提交后编码409。旧脚本>10需要更新，没有宣称全向后兼容32。
- Native32是普通真实网页的功能边界验真；长字段JSON单测/序列化与64/128/256对照不是32页长字段真实UI/背压/内存性能验收。任意多未共享tabs、极端favicon+共享SID提示的报文包络也未根治。
- 可读来源目录与UI全成员仍分开；不可读成员模型目录呈现、未覆盖创建入口/冷恢复、完整跨窗业务、来源图标/旧灰字/MD勾选材料和最终三遍全模块真实组合均不据此通过。

根代理可在保持上述余项的前提下收口本容量功能阶段，不继续刷同一12页模型测试或重复未变Native大组。

后续状态补充：本节保留的静态10提示与满额当前页反馈，已在[容量反馈独立审查](2026-12-07-directory-capacity-feedback-review.zh-CN.md)以最终23组及free47的明确范围收口；其余余项不变。此链接不改写上阶段原始验收范围。
