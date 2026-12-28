# 助手缺陷收敛与完整链路复验

2026-12-02。用户明确设定持续目标：已确认缺陷修好后，以旧失败题、新题和不同操作顺序，重复验证各模块完整链路；不稳则先定位根因、参考成熟机制、独立审方案，再修复。测试范围内的授权由测试执行者批准。本文是执行计划，空白结果不能当作通过。

## 范围和退出条件

先完成现有 CUA-S1 4B 与 Qwen3-VL 2B 的隔离同图同题对照，不接产品；效果不好就暂不定型，不让候选本地模型调优阻塞核心收口。主模型沿用户授权 Ollama Flash low；不使用个人 DeepSeek Key、Kimi 或其它未获准模型。

当前已确认产品缺陷先处理。网站登录、验证码、网络阻塞与模型读错，分别记录；不加站点/关键词特例、不放宽断言、不把正常终态或工具成功当作需求完成。保留现有 Native/DSH 职责，不引入另一套执行循环或状态主库。

每项记录：原始问题及精确日志→根因/未知→改前反例→方案与独立审查→最小修复→相关红绿→当前冻结版本真实链路重复验证。未复现的历史症状不得标已修；旧版本通过不得自动继承为当前版本通过。源代码、构建、受控测试、真实 Native/模型与人工验收分开。

## 当前优先顺序

1. 视觉模型对照完成并明确是否搁置：原件 `.artifacts/vision-4b-ab-20261202/`，主结果与4B关闭思考补充结果分开。
2. 修复已知文档变化被投影为“未确认”的显示缺陷。原始 `session-1408319f-f9d3-46af-b766-25e1e228aa76` seq281/282/285已有精确回执和新文档证据；不因此宣称弹窗任务成功。
3. 以一个冻结候选覆盖下表受控边界，再串行跑真实 Aegis/Ollama 的多轮组合；旧失败题和新题分开统计，多次运行保留全部结果。
4. 登录点评旧 Enter 场景缺少可用登录前置时，继续不受影响的模块；不读用户 Cookie、不绕网站、不以匿名登录页代替验收。
5. 剩余低频 Native AX 外部引用归因未知及真 unknown 后新写执行段，不用猜测补丁。保留原红与能力边界，只有有新证据才能改。

## 模块矩阵

下表“已有证据”是前阶段索引；“本轮结果”只记录实际覆盖的子范围，不能据此推成整模块或人工验收通过。完整全套与最终相邻候选的差别见后文。

| 模块 | 必查行为及组合 | 已有证据/本轮入口 | 本轮结果 |
| --- | --- | --- | --- |
| 模型配置 | 空白添加、获取列表、无效Key不覆盖、取消保旧、编辑保存、返回侧栏、重复开设置 | model-settings 生命周期/刷新回归；Native 设置叶 | D2定位测试假Ready；测试就绪前提修正＋HTML新建按钮初始禁用后，g1/g2同两叶各2/2，鉴权拒存/取消保旧/返回原会话原断言均在；商业服务性能不由受控鉴权链证明 |
| 模型/强度 | 默认与关闭分开；拖动不请求；发送才生效；跨模型记忆；不可用档位 | reasoning-control / model-picker；真实 Flash→hy4→Flash记录 | 受控叶无红；B1/B3真实滑杆草稿往返，最终请求仍low；跨模型本轮未重跑 |
| 聊天与流式 | 多轮、短问/长文本、正文从上向下、无发送闪字、真实终态和错误 | transcript / client-ui-feedback / execution-process | A四组28轮；B图文/任务后算术；部分B组整体失败见后文 |
| 图片输入与输出 | 上传/框选、发送后缩略图、切不识图→识图不误拒、居中灯箱与滚轮 | final-vision-v3；capture / image能力测试 | 最终B4/B4b两次真实上传、识图、已发缩略图和灯箱滚轮；公开图片输出/框选本轮未重跑 |
| 搜索 | 自主选择联网、搜索失败/恢复、真实来源、并行与普通追问 | search/provider / public-read / task-progress | B实际联网与停止后续问；尚不代表每条最新资讯都已事实核实 |
| 共享阅读 | 单/多页、撤销、切页新文档、读取与资料卡；历史证据不当现权限 | native-browser / read边界 | A四组真实连续切页/双共享；最终80项含来源与断线边界 |
| 编辑重发 | fork与共享迁移、编辑前后切页/模型/停止；不加载旧会话 | edit-resend-native / native-edit | A四组实际官方fork/四次1s切页/新问；E1/E2真实引导→编辑、编辑→引导各6轮，正式分支/父日志/新输入和记忆已核 |
| 插话/停止/继续 | 生成中引导、取消后旧工具不执行、待发有序、下一问不续旧任务 | interjection / guide-native-challenge / cancellation | 历史及冷恢复18/18；最终80项含重叠覆盖；B真实Stop/继续/换题；E两序真实steer跨step接纳和后续问答无旧工具，远端物理取消未观测 |
| 上下文与压缩 | 真实容量来源、无伪100%、压缩阶段反馈、压缩后记忆与工具 | model-capacity / compaction / statistics | 受控叶无红；本轮真实强制触发压缩未补 |
| 导航 | 当前页/明确新页、两次切换间手动操作、回执对应真实页面、导航后发送 | browser-navigation-native / continuation | 状态投递拒收四组复验；B2第二新页的Native根因已修，机制红绿＋B4/B4b两组完整链复验。原小红书→B站受网络关闭影响未覆盖 |
| CU观察与输入 | 观察→填写/点击/滚动→真实新状态；用户干预、焦点、旧ref不误用 | action相关Host/Native测试；真实正常网页 | 受控叶分类后通过；复杂网站输入/滚轮并发仍需新原生复验 |
| 刷新/历史 | 精确文档变化正确显示、未知不假成功、刷新后正常追问 | execution-records / preconditions | 相邻144/144；真实Python刷新/后退与精确回执一致 |
| 截图观察 | 主视觉优先；旧权限/切页/取消拒迟回；观察与动作事实分开 | native-screenshot / retirement recovery；真实截图记录 | 受控叶无红；主模型真实读上传图已测，Native工具重观察本轮未重跑 |
| PDF与下载 | PDF读取与展示；原PDF/ZIP/文本/安装包实落盘和GUID查询；不执行安装包 | native-files-v3 / commands-v5 | 格式14/14；B4/B4b双ZIP正式完成/退出留存/CRC。D1b真实PDF画面已目视、原件下载留存/解析通过；F1真实上传/物化/模型按需解析与表格输入范围通过一次。浏览器viewer正文自动共享未由此验成 |
| 关页与会话 | 任务页批准关闭、关闭后查询、保留最后一页和会话、普通追问 | tab-commands / Native关闭叶 | 最终B4/B4b实际关两项目页，留原页/浏览器，普通算术/记忆无旧工具 |
| 断网与恢复 | 在途断开/重连、不得重复发送/漏历史；模型/工具错误区分 | transport / session恢复测试 | 持续同slot/20秒心跳；正式源码晚分享断线迁移已绿，原业务断言不变 |
| 生命周期与隔离 | Profile/SID/RID/文档、正常关闭、取消迟回、子进程退出 | Native teardown / Host清理回归 | 已跑A/B各次正常退出/runtime不变；低频AX退出问题仍未闭合 |

真实测试题只表达用户需求；不在题目中教模型工具名、调用顺序或补偿操作。后台使用隔离 Profile 和 Native ScenarioDriver；若为 headless 集成，明确标注，不冒充真人窗口手感验收。重复顺序至少包含“聊天→网页→阅读→换话题”和“网页→编辑→切模型→停止→普通问答”；实际测试前再固定每组断言。

## 阶段判定

确认的产品缺陷须有修复及重复证据；单次成功不足以关闭不稳定。对照样本量、网站前置、模型能力和未验证组合明确列出，避免承诺所有网站/所有题都会。只有相邻改动、新失败或未决疑点能说明必要时，才加测/重构；不为收口反复全量重建。

本计划不表示整体验收已通过，也没有授权扩大到桌面控制、裸坐标点击或自动安装。

## 本轮进行中记录

- 视觉对照已完成18次；主2B整题4/6、4B默认5/6、4B关闭思考补充4/6，三臂均6/6完整返回。默认4B用时中位55.36秒；本机CPU候选本阶段不定型、不替换产品，详见`research/2026-12-02-local-4b-2b-vision-comparison.zh-CN.md`。
- 刷新/历史投影改前反例确实为unknown；修后标准构建及相邻6文件144/144，无skip。red/green424输入仅两个生产源改变，断言不变；独立方案/实现审查完成。真实Python文档的刷新与后退均收到正式document-changed/inputStopped=true，实际页和截图一致，无错误unknown提示。整组仍不算通过。
- `g2-a1`编辑第二条没有提交：已用实际UserMessage组件最小复现，控制器全局`.update-question`点中第一条隐藏禁用按钮。修正为选中消息作用域，保留原失败，不改产品。
- `g2-a2`编辑及新页成功、共享2页、四次切页后，普通追问收到“标签页已切换”；draft保留，尚无新user/turn-start。属于待定位的真实接纳拒绝，不能归模型超时。原始侧栏、parent/child日志及Native正常退出均保留。
- `g2-a3`诊断未覆盖前项：控制器错误地将child继承的A1终态当成编辑新题终态，实际编辑轮尚在运行就检查新页，0target并不证明模型没开。已收窄为正式editOrigin/精确新问题对应输入之后的终态，不放宽效果断言。`g2-a4`在独立diagnostic-v2中继续取证；只新增boolean选择/刷新/Native绑定阶段日志，不改源码或green冻结包，不能当验收版本。
- 全模块Node套件在同green候选运行，失败原件保留。已发现unknown退役后的下一generation旧断言冲突、撤权导航终态、常见格式中文再解析、实际授权卡的立即引导四项待分类；未为过测改它们。两前项独立复跑仍红，精确失败分支与真实Native/夹具语义交叉核验中。
- 当前没有整体验收通过、没有准备/启动同事试用包，也没有提交或推送这一阶段变更。

### 后续复验记录：状态投递与停止历史

- 全Node首次全套已结束：2109 tests / 2055 pass / 11 fail / 43 skipped / 0 cancelled；11含PDF父测试和子叶，实际10个失败叶。原红及逐叶归类保存在`.artifacts/assistant-convergence-20261202/core-suite-v1.tap`与`remaining-suite-failure-review.md`。不能把跳过项或旧合同迁移写成真实窗口验收。
- `g2-a4/a5/a6`继续确认编辑新页后普通输入在模型接纳前被旧key拒绝。A7同产品有一次绿：额外只读时序抓到状态生成正确、投递滞后564–583ms，新watch被已有固定ids读请求阻挡约1s。实际carrier受控反例进一步证明该机制；取消ACK仅3–20ms，旧“取消清理慢”假设已排除。锁外投影假设没有作为本轮改动理由。
- 已独审并最小修正为复用同一持续浏览器状态流；保留原单次API、严格Native key围栏、单watch与原断线禁发/清理/恢复。3个生产文件改变；不新增业务重发/状态库、不升级DSH、不动Native。
- green-v2真实Ollama Flash低思考后台Native：`g2-a8/a9`两次最小序列各5轮、`g2-a10/a11`两次完整序列各9轮，四次均正常退出、runtime未变；每次四切页仍各1000ms，没有加等待。完整组A6提供准确章节跳转链接，页面本身未滚至函数；不将其记作自动滚动定位成功。图片/下载/Stop组合不由这四组覆盖。
- 持续流受控首次6文件48项为47 pass/1 fail，红是原模型强度测试的旧HTTP合同；未抹去。后续精确合同迁移及真实20秒同版本心跳2/2通过；无空转。连续5切页同slot、第二watch拒绝、旧key仍拒、新key可用、abort后同slot清理均有受控证据。
- 首全套PDF红归隔离freeze漏`assets`，新快照补canonical同SHA中文字体后原格式回读14/14通过；未改解析器/中文断言。字体SHA256为`A3041811A78C361B1DE50F953C805E0244951C21C5BD412F7232EF0D899AF0DA`。
- 插话缺口属实：正式接收的`older step`在claim后、step/start前遇精确用户插话hook取消，完整adapter消息中缺失。现有stopped-history只认可普通user Stop，漏了既有`aegis-user-interjection`；独审后将生产/完整来源验证/UI引用校验统一为精确谓词。只恢复为带原来源的历史，不重排队、不动DSH包、不自动执行旧任务。
- red-v3标准构建后新增受控精确反例确为实际adapter缺历史0≠1；green-v4三history文件16/16，核原文一次/原id与insert-claim-end/trigger、UI及导出一次、0旧工具、相似或无关hook拒绝。空白首准备取消后的严格冷恢复另补，不据讨论直接宣称通过。
- red-v2/green-v3/green-v5曾因新增测试的TypeScript错误构建失败，保留日志；green-v3错误构建后误启动的测试因vendor未生成全部无效，不计产品通过或产品失败。实际计数仅采用构建成功的版本。
- 其余旧叶正在按独立证据迁移：授权watch初始空快照、编辑当前共享新合同、物理导航后来源proof过期、同SID标签切换等待未观察中间页、unknown后合法完成与真实模型失败的区别。保原安全行为并加强断言，不因过测放宽权限/增加等待时限。
- 当前候选green-v6构建成功，迁移叶定向复验中；尚未重新运行完整全套，尚未完成图片/下载/关闭等新真实组合，也没有整体验收通过。

### 冷恢复、完整回归与新真实组合

- 后续实际发现空白首轮准备中停止的冷恢复缺陷：历史先写于 step/start／受保护系统头之前，实时聊天可用但物理日志严格校验与冷开失败。已改为复用官方 `decision.messages` 记录入口；不直接抢写事件、不重排队旧任务。green-v8 标准构建后实际停止／插话、Host 关闭后冷开及新轮严格日志合计18/18；另5项合同迁移5/5。独立方案／实现审查见 `claimed-history-recording-*`。
- green-v8 第二次全套已结束：2114 tests / 2069 pass / 1 fail / 1 cancelled / 43 skipped，exit1。失败是新增共享模型探针与既有图片探针重复计数；已把探针收回单场景，green-v9 相关8/8。取消叶仍在旧 stream/open 注入断线，而新持续流不会再次 open；独立受控副本证明 fault 根本没发生。只迁移到当前 browser slot 的合法 error 帧后原30秒及全部晚分享／禁发／DOM／SID／草稿／重连断言1/1；其他同回包流逐字不动。原全套红保留，最终源码候选另做相邻回归，不能改原记录为全绿。
- 真实后台 Native／Ollama Flash low 新组合 `g2-b1`、`g2-b3` 均实际覆盖发送图片与灯箱滚轮、停止后继续、真实联网、多GitHub新页、两个源码归档下载、关掉任务页后普通算术。B3 退出后精确两个GUID均 COMPLETE/reason0，ZIP 保留且可解析 pyproject；B1 在仍 in-progress 时控制器提前退出导致 USER_SHUTDOWN，文件不保留。B3 自身控制器又误用被Chrome独占的live History数据库作等待门，超时整体 FAILED 保留；两文件最终实际完成不能追改整组PASS。用最终 DownloadItem 状态、精确GUID和退出后文件核验，而非字节收齐猜完成。
- `g2-b2` 改变停止/换话题/图片/搜索顺序后，第一个新页真实打开，第二个新页被拒，属待修产品失败，不归模型。当前候选机制是已创建目标的同URL renderer same-document事件误退役原source导航租约；七个真实Native正负控已独审并加入测试，broker生产代码尚未据猜测修改，先构建控红。原B2仍须修后多轮复测。
- 原生构建前逐项核对上次成功receipt的154个只读外部输入，当前hash全部相等；不覆盖外部所有者源码。只用已有assistant-dev入口构建新增测试与后续经审查修复。
- 最终JS冻结候选 `assistant-final-v1` 标准构建exit0；相邻5文件80/80、0fail/cancel/skip，覆盖当前断线/晚分享、图片引导、编辑与来源、停止历史及真实冷恢复。与完整回归green-v8相比生产src无变化，仅3个测试文件更正探针归属/故障入口；不能把这80项说成重新跑过2114项，也不替代Native/真实网站复验。
- 核心试用尚未放行：连续新页问题、最新候选相邻回归及余项真实复验仍在推进；复杂CU、点评原登录场景、原生低频AX退出问题和候选本地视觉均未宣布验收通过。未制作／启动同事试用包，未提交本阶段改动。

### 连续开页的有效原生反例及最小修复

- 首次七叶Native控红全部止于测试自身的optional<bool>断言错误：FALSE检查了has_value，未测试实际false。只纠正为EQ(false)，另补两个真实连续History API正例；原失败保留为测试错误，不计产品机制红。
- 原生产＋九叶标准构建后：5 SUCCESS、4 FAILURE。三个同URL正例均通过真实renderer/no-gesture/same-document/commit/WeakDocument/原source stamp等前置，在第二新页not-dispatched处红，构成有效产品机制反例。独立审查确认。另SelectionABA只有全局AX退出ghost_nodes/ghost_count红、导航体无红，整叶仍失败，不计绿。
- 原生最小修复经方案、Chromium实际语义及精确patch独审后应用：broker仅42行新增，只保留已验证完成、精确SID/RID创建目标的被动同URL事件下原导航租约，不转移root sourceStamp、不改grant/CU/动作执行。连续pushState会换历史entry编号，故不把entry ID当长期文档身份；仍使用严格WeakDocument及完整owner/creation/目标当前binding。
- 第一次所谓green构建因旧只读清单包含broker而实际deferred，receipt检查在运行前发现；没编译该修复，不计green。正确后续调用仅移除这一已审文件，153个外部输入继续保持；新receipt必须wanted==canonicalWanted、broker非deferred后才能计修后候选。标准增量构建进行中。
- B4新控制器保原B2十句和顺序，下载只认原两GUID的正式COMPLETE，最多三次自然状态追问，退出后核History/ZIP CRC/项目内容；不读live SQLite、不教模型工具、不把不同合法策略直接归产品缺陷。尚未运行。
- 第一份确实编译修复的Native候选仍5成功/3同机制红/1AX退出红，没有算修好。新增helper误将`creating`模式位视作在途位：实际唯一赋值`creating=create`，成功后不清零，与actual created=true检查冲突。按完整调用链另请独立审查，只移除新helper这一个错误条件，保starting/RPC/reply/handle/observer等真正在途条件及全部owner/文档/权限守卫，不改旧helper或模式位生命周期。精化后标准构建已成功，九叶重新验证中；原红全部保留。
- 精化版broker SHA `0F6D1ABE80DAAA5E61BD88AD61730790E9E6A39C91795C2F16B7224376007331` 已在标准receipt非deferred实际编译/链接。修后九叶8 SUCCESS、1 FAILURE：原三个机制红均绿；ABA仍只同三条AX退出红，整叶不计通过。另17个旧source、在途导航、CU交接、撤权/结束/外来导航边界17/17，exit0、无强杀、二进制未变。
- B4真实Flash low原B2十句＋一次自然下载状态追问共11轮已完成。第6题两个新GitHub在step1/step2分别实际打开，正好覆盖原跨step失败；第7题两次写下载，随后只读查询；第8题两原GUID正式COMPLETE。退出后两ZIP同SHA保留、全CRC/根pyproject/History COMPLETE核验均通过。实际关两项目页后63及“松鼠”记忆无旧工具。Native正常退出、runtime未变、侧栏未捕获异常0；已看实际侧栏/可见GitHub截图。该组可计本范围实际链路通过，尚非全模块或人工窗口验收。
- 当前执行C1：真实小红书浏览间隙→同当前标签B站→Flash high/low普通算术。测试网络依赖与网站限制分开记录，不以平替案例覆盖原网站未验到的问题。
- C1实际4轮已结束：小红书与B站顶层Document均`net::ERR_CONNECTION_CLOSED`，实际Chrome错误页，未发生scope外依赖失败。故原“小红书正常浏览后切B站”没有验到，不归验证码/反爬，不算通过；同CDP target/SID/共享来源的地址交接子项有证据。后续high答案42、low答案56均无旧工具，实际header逐项匹配，草稿切强度没有新生成请求，Native正常退出/runtime不变。T1错误文档后第二次导航收到unknown tool，独立只读核查其目录撤销与恢复边界，不据模型自述判定。
- 不改网络代理或站点策略；已启动B4b独立Profile、同原B2顺序的第二次完整真实模型复测，避免用一次成功关闭不稳定问题。
- B4b同冻结JS及Native候选第二次11轮完整执行，正式两GUID COMPLETE、正常退出、文件CRC/项目/History核验均通过；无新写下载回放，关页后算术与记忆无旧工具。真实开页跨step不稳在受控机制红/绿及两次完整链中已有重复证据，AX仍不由此关闭。
- 新候选原生设置两叶2/2、exit0，真实Chrome设置/Host/UI、受控HTTP服务：目录获取/保存收起、无效Key不能覆盖旧连接、取消保旧且返回原侧栏能回答；另重复设置路由/编辑DOM稳定。已看三张实际截图；这是受控服务验证，不冒称商业模型连接性能验收。
- AX单叶零产品改动追踪已采：本次single-process正常退出、ghost0，但有ACK timeout且尚无兼容processor；原proto和XML保留，不能以本次绿关闭此前batch退出红，最后引用者仍未知。
- 长草稿前提复核：旧16k描述已被2026-11-30方案及commit745ceb67统一到已有64k上限。不会为“16001应禁发”的错误测试前提降低产品上限；只补真实UI16k/64k边界观察。当前ADR010滞后16k文案已修，旧历史review保留原时间点事实。

### PDF与长草稿：首轮实际效果和观察缺口

- `pdf-d1a`真实Flash low四轮：自然要求打开ResNet PDF、追问表3、下载原文、普通算术。原PDF的主文档网络事件为200/application/pdf，正式导航回执committed/shown；但控制器持有已关闭的CDP连接，不能取得PDF画面。整体仍为`INCOMPLETE_EFFECTS_REQUIRES_CLASSIFICATION`，不据MIME断言已正确呈现。
- 六个表格数值与独立原文一致，实际侧栏表格截图已核对；模型明确说明来自联网检索，不能计作Native PDF正文读取。下载的原GUID为正式COMPLETE，正常退出后History/文件留存/819383字节/SHA/12页及表格严格解析均通过。普通63回答无工具；Native正常退出、runtime未变。
- DSH冻结实现仅在首次、配置变化或新series时写`request/header`，后续合法沿用最新快照；“每turn必须新header”是测试误前提。答案用DOM `textContent`扁平化后丢失表格行列，也是测试问题。后续控制器只迁移观察方法，保留原失败及实际效果门，不修改产品或放宽PDF像素要求。
- 真实侧栏长稿16000/16001/64000字均完整进入单文本块，符合现有64k合同。64000后再粘一字时原稿完整保留并明确提示超限；恢复初始空稿。测的是合成ClipboardEvent通过实际paste处理器，不等于操作系统剪贴板手感；单样本输入/下一帧时间不当性能SLA。草稿零生成请求须结合正式事件序列核验，不能只以会去重的header数量不变推断。
- `pdf-d1b`同冻结候选再跑4轮全部completed、issues空、正常退出/runtime不变；通过既有固定active-page Native测试观察器补到同文档PDF截图，根代理目视确认ResNet首页、标题/作者/首图及1/12阅读器。六值正式文本与DOM行列均核对，原GUID下载完成/退出留存/严格解析通过，普通63零工具。长稿前后正式seq70不变、零新事件。展示/下载子链有重复证据，仍不把联网答题或测试观察器提取文本记作助手Native PDF正文能力；详见artifact `pdf-d1b-effects-review.zh-CN.md`。
- 同一脚本/冻结JS/Native的设置重复组`native-settings-v2`实际1 SUCCESS、1 FAILURE，exit1：`NativeSettingsRoutesAndEditor`通过；`ControlledInvalidKeyCannotReplaceSavedConnection`在第一次`discover()`（源码1473）等待目录对话框时触发既有60s超时，尚未到无效Key及取消保旧检查。v1首组2/2事实保留，稳定性不据此关闭；原红及源/产物身份保留，先取证不延长等待或改断言。
- `g2-e1/g2-e2`同冻结候选真实Flash low两种顺序各6轮完成：引导后编辑、编辑后引导。真实可见“立即引导”按钮发送steer，在旧turn活跃时正式接收、跨step回答27；编辑走官方fork，父分支未变、cut/parentMessageId/新RPC及子SID核对，答72，苹果记忆及15后续问答零旧工具。两次issues空、0uncaught、Native正常0退出、runtime/冻结输入未变，根代理实际看引导/编辑/最终侧栏PNG。原step有空assistant/attempt，物理服务端停止与字节级取消未观测，不能据oracle字段名夸大。真实UI为既有rc.1维护patch的step-local立即引导，不称未修改官版天然行为。
- 设置红的诊断仅增加测试内GET原子计数、同一EvalJs返回原ready门与安全状态、变化日志及最后缓存RecordProperty；不读凭据/输入、不改60s/交互/业务断言、不在超时后追加JS等待。方案及实际差分独审。首次标准Native构建203503769Z因测试回调捕获不符合Chromium Bind规范而失败，未运行；改成标准非捕获回调＋显式绑定，产品代码没有变化。失败构建不计测试通过或产品失败。
- 显式绑定版标准Native构建203936016Z成功，test源B82C35FA…89C49实际编译/链接，153外部输入保留。诊断组`native-settings-d1`再次1绿1红：点击真实派发，77ms后Host返回INVALID_CONFIG的本地化提示，fixture GET计数为0；UI已退出busy并显示错误，但旧用例仍只等成功对话框，60s后超时。因此不是模型/外网卡住，也不是点击无反应；具体哪个草稿字段失效尚未取到，先核安全schema形状再分类，不能直接宣布产品或测试原因。
- `g2-f1`实际三轮PDF附件链：标准真实文件选择→正式upload/FileBlock→独立Profile物化哈希相同；模型自主outline/read0/read43000，追问再find Table 3/read37200/read35300。六调用均在有效目录，回执精确对应原附件和范围，官方请求表面重建确认表3/A/25.03/7.76进入后续模型输入，答7.76%，最后63零工具。根代理已看实际表格截图；三轮completed、issues空、Native正常退出/运行身份未变。是一次真实附件解析，不称已通读所有页/图、全部文档通过，详见artifact `real-file-f1-effects-review.zh-CN.md`。
- 安全shape诊断构建205121329Z成功，`native-settings-d2`原叶再现同红。dispatch固定快照api=empty、protocolOptions=0、hasExpectedOption=false、editorHidden=true，其余name/id/models/端点形状合法；5ms后INVALID_CONFIG/GET0。确认脚本把初始HTML误判为ready，在用户不能操作的隐藏表单中填值并发送；不是鉴权/网络失败。原v2/d1缺该快照不追改原件，新诊断有精确原因；独审见 `settings-ready-plan-review-b.md`。
- 修正方案把测试和产品分别处理：测试通用ready要求form存在、显式非busy且协议目录就绪；专用鉴权叶点New后等真实可见编辑器/所需协议再按原字段填写，保60s及全部业务断言。产品仅将HTML新建按钮初始disabled，继续由原controls/state就绪后释放，防异步初始化前早点击无handler；不增加状态机，不称修复鉴权逻辑。源码已改，标准构建/修后重复验证待做。
- 修后标准构建205851524Z成功：HTML F1A8B799…514012、test BD4C9E84…C846F0非deferred，生成tsc HTML已实见disabled；资源预处理/TS/grit/packed及测试CXX/link均实际执行。`native-settings-g1/g2`两次同两叶均SUCCESS，exit0/exe与runtime不变；首GET成功50/38ms，dispatch协议expected/options3/editor可见。原存储逐字节不变/零额外save/原生取消/同SID草稿/正式OK/completed断言均保留，根代理及独审看过三张实际图。见artifact `settings-ready-effect-review-b.md`，不是商业模型鉴权兼容性全验。
- `g2-f1b`在此最新Native上重复三轮上传/解析/细节/算术也完成，7个有效目录内read_document调用，6个原件解析结果匹配、原件表3范围进入后续模型输入；答7.76和63、issues空、0uncaught、正常退出/冻结身份不变、实际CAS哈希相同。已看第二轮表格图；与F1合计两次完整附件链，仍不称通读全部页或所有格式真实模型均验。
