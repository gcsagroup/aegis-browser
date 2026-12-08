# 连续导航、输入焦点与填写效果核验

本轮承接[真实网站最高思考档对照](2026-11-29-flash-max-public-sites-comparison.zh-CN.md)，仅处理我方三条执行边界。2026-11-30按用户要求收口：只修已确认的产品缺陷，不为模型偶发答错追求零幻觉。核心功能进入人工试用验收，复杂CU单独保留；下文历史失败不改写成通过。

当前结论（2026-11-30）：三个已确认机制修复保留为已审查、已提交的检查点；最新客户端修复为 `fe2972db`（NativeClient源码 `5f3fd9a9`），snapshot120标准构建及20个相关文件325项Node回归通过。临时探针已从生产源码与Native产物清除，干净receipt `cbf821d7`绑定生产120。真实低思考43六轮已完成开页、详情追问、用户停止、数学换题、明确继续并滚到维护者评论；仍保留首轮短暂共享正文不可用。35的已派发unknown和41的双Native读取stale尚未锁定具体原因，不宣布连续CU整体验收通过。原生AV仍仅以隔离测试关闭性能采样缓解，未称根治；下文旧产物与红测为历史，不能混作当前结果。产品改动已提交；09:31（北京时间）已按既有open-preview入口启动生产120/CBF核心试用预览，实际窗口存活且标题为“新标签页 - GCSA Aegis”。

本次预览使用独立Profile `core-preview-20261130-fe2972db`、正式DeepSeek API与Flash低思考，密钥通过已有官方设置/凭据服务保存；没有测试Provider、loopback模型端点、临时探针或试用前新增模型生成。已核配置及窗口启动，未替用户打开侧栏或发送消息，不把进程存活当作侧栏人工验收。预览使用标准启动参数；原AV未根治的风险保留，不能将隔离测试的profiler-off结果扩大成默认启动保证。

收口边界：不再扩充题目、提示词或修复推测中的问题。首次观察2×2候选仅冻结在隔离目录，未应用、编译或运行；模型选题/判断不足与站点限制不转成产品补丁。后续只凭可核查日志或复现处理真实产品缺陷；核心聊天、搜索、共享阅读与停止/换题供用户验收，复杂CU不在本轮通过声明内。

## 本轮目标与真实用户验证要求

当前目标仍是收口连续导航、输入被遮挡和效果回执三项缺陷；先处理手头问题，后续从易到难，不因扩充题目另起大改造。核心聊天、搜索与共享阅读先满足小范围内网试用；复杂网页操作单独记录和验收。

用户补充的测试要求作为本目标的验收条件保留：

- 以普通用户、普通网民的方式使用产品。Prompt 说人话，只提需求；可以模糊、不精准、临时改口，不解释背景来替模型找补，不指定工具、控件或具体步骤。
- 根据助手的实际表现追问、纠正或深入。例如“我这边还是列表”“我想看原文”“不是这个，换一个”，指出与需求不符的大方向；不把测试变成开发者教模型逐步过关。
- 首要验收连续使用是否稳定、不崩溃，状态与回执是否真实、失败后能否正常停止和继续。不是要求每题都会；网页限制、合理能力不足和诚实说明未完成，均不能直接算产品缺陷。
- 同一会话多轮混合普通聊天、时效问题、搜索、共享阅读、导航、填写、换话题、停止与继续，变换顺序。重点核对是否丢状态、乱续旧任务、重复操作、静默卡住或完成后仍误报不可用。
- 模型自主决定完成方式。产品不按用户关键词分流，不强制工具顺序，不为测试题或某个网站写专属绕行规则；测试也不能在任务中替模型导航、填写或救场。
- 选择用户真的会访问的网站，可参考公开产品用例和社区反馈，但不声称拿到了 Gemini 的内部测试集。网站打不开先核原因；登录、验证码、风控或站点故障不硬突破，可换验证同类能力的真实网站。保留原站结果和换站原因，不把平替成功改写成原任务通过。
- 保留原话、实际界面、工具结果、物理页面和正式终态，区分产品、模型、网站、测试设施问题。不放宽断言追求通过；构建、自动回归、真实模型侧栏测试和用户验收分别报告。
- 真实主测先用 DeepSeek Flash 低思考。表现不足的场景可用同一最终产物、同一网站入口及相同原话做高思考对照，单独记录路径、用时和结果；不改默认、不用高档成功覆盖低档失败。明确在 Native 最小红例重现的机制缺陷不靠提高思考档修复。

该补充不暂停当前工作，也不把困难问题无限扩成全面重构。确认且有可靠方案的缺陷逐项修复；暂未锁定的症结记录事实、下一步证伪方法和验收缺口，不能猜着修。

| 当前顺序 | 交付条件 | 状态 |
|---|---|---|
| 收口已确认机制缺陷 | 最小红例、职责清楚的修复、独立审查、对应回归 | 已有修复通过 Node 与原生回归；复杂CU未定因边界保留，不宣布整体通过 |
| 真实侧栏持续使用 | Flash 低思考、用户原话、多轮停止/改口/继续；核实际效果与恢复 | 最新43六轮已完成，保留瞬态范围异常与回答偏差；不再追加评测来追零幻觉 |
| 后续用户场景 | 常见资讯与阅读→搜索比较→导航填写→复杂跨页；允许合理失败且能继续使用 | 暂存后续队列，本轮不扩充、不做推测性修改 |
| 审查、提交与预览 | 审清全部本轮改动，说明真实验证和剩余边界，再提供可验收预览 | 产品修改已审查并提交；干净生产120/CBF预览已启动，供核心功能人工验收 |

## 已确认的问题与职责

| 问题 | 现有证据 | 负责层与修复边界 |
|---|---|---|
| 连续导航被提前退役 | 同 RID 的两次普通导航、有无中间刷新 pins 均成功；首跳完成后插入真实同 URL `history.replaceState`，再进行第二跳则 `not-dispatched` | Native Broker 在导航开始阶段退休空闲 lease，先于同文档分支。仅研究此前真实 owned commit 的同物理文档、同 URL、无用户手势且非历史的脚本更新；手动换页、Stop、撤销仍失效。受控复现尚不等于已唯一证明原 GitHub 原因。 |
| 中文填写失败、英文回执成功但字段空 | 原京东低/最高思考样本均有中文 `kTypeUnsupportedCharacters`；英文 `applied` 的同节点自动观察及独立 DOM 值均为空。复核实际截图发现全屏登录遮罩覆盖搜索框 | 六组侧栏焦点/首次及后续填充均通过，因此不改焦点恢复。真实遮挡回归精确重现英文假成功、中文报错后整轮退役；改为仅 Aegis 前台填写启用 Actor 现有严格命中校验，在输入前拒绝遮挡，保持原轮可观察。通用 Actor、后台填充、日期/范围和回车仍保持原路。 |
| 将输入派发当成填写完成 | 原 Host 已有填后观察，但未比较实际字段；Client 对通用 `applied` 直接显示成功 | Host 利用已有观察，比较同来源、同文档、同 URL、同 node/type 的完整非敏感字段。Client 仅在匹配证据成立时显示完成；不匹配与未知分别保留。 |

模型轮次、取消和历史继续由既有 DSH Host/Client 承担；本轮不新增轮次状态机、输入重放队列、关键词分流或强制工具顺序。Native 负责物理标签、文档、焦点和派发事实；Host 负责将授权观察中的实际效果交给模型与显示层。

焦点对照的结论仅限本轮侧栏持焦点、首次/已有 Actor 操作等六种真实场景；不把“没有复现一般焦点故障”扩大成任何页面的焦点机制都无问题。当前有直接根因证据的是覆盖层截走输入，故优先复用 Actor 的严格目标校验。

## 最新一次交接修复与仍未关闭的问题

迟到事件的实际根因已被双侧取证锁定：Host 已经刷新过一次页面，随后 Native 又交来真实的同文档 ready 事件；`navigateBrowser` 入口看见仍有待交接事件，原条件走到终止旧 CU 分支，导致 Native 拒绝下一次导航。不是模型没想清楚，也不是应该放宽 Native 的来源校验。

当前候选复用 `refreshActionContext` 的 ACK、目录、读取授权与 Native Begin 链路，在捕获导航来源前先消化同 owner 的待交接事件；current 与 new 模式均检查真实来源，新标签仍沿用原有结束旧 CU 的边界。Stop、撤权、错误来源和无效 URL 不获得新权限；同步后再来新事件会拒绝，不循环导航或自动重试。测试从正式通道注入事件，不直接写 Node Binding。

| 验证层 | 本次实际结果 | 限制与原件 |
|---|---|---|
| 最小回归修前／修后 | 同一加强前提的12叶在旧源码为5通过、7失败；候选12/12通过 | 7个失败不等于7个独立缺陷；`late-ready-canonical-red-02`、`late-ready-canonical-green-01` |
| 标准构建与相关 Node 回归 | snapshot114 构建通过，20个相关文件共298项通过，无跳过 | 受控 Provider，不是实际网站验收；`node114-late-ready-related.*` |
| GitHub 六轮真实侧栏 | 首题21.858秒实际打开 Playwright #36742；数学、停止、缓存和后续轮次完成正式终态；明确继续 Selenium 的一轮29.325秒仍没打开具体 Issue | 导航124/125已 committed/shown，随后128范围不可用、130/131未派发；`fin-gh-low-15`。不将控制器 failures=[] 当业务成功 |
| 真实填写后当前页导航 | 13.296秒，字段为 AEGIS-QA-731，未提交，同标签打开 Selenium 首页并观察到标题与主标语 | 本组通过；`form-cur-low-16`。不扩大为所有填写、所有导航都通过 |
| 进一步定位复测 | snapshot115 仅增加临时布尔探针；再次复现导航凭证有效、接收成功，134毫秒后的 `refreshActionContext` 报 stale-document | `nav-scope-low-18.node-diag.jsonl` index7–10对应首题52/53；日志中原 binding.actionEnded=false、request.signal.aborted=false，不能据局部旧 binding 推断全部当前 map 或物理 owner 的状态。随后刷新 catch 结束操作范围。它与上一组症状相似，尚不能认定同一检查点；不先猜修 |
| 有界 TLA+ | [迟到导航模型](../../formal/browser-late-ready-navigation/README.zh-CN.md)：安全检查727个生成状态、459个不同状态通过；4个可达见证、3个故障变异分别给出预期反例 | 8个预注册结果吻合，不是8项产品通过；只建模固定单会话、单请求、单标签的 current 路径，非源码精化、非无条件进展证明。CHECK_DEADLOCK FALSE 关闭全部死锁检查；不据此声称无死锁 |

独立审查复核了实际候选、加强后的12叶、298项原始结果与TLA+原件；未发现新的候选阻断问题，但明确保留真实业务未闭合。临时 Native 日志已移除并按既有入口增量构建；9份主要产物与先前75项通过的原产物逐字节相同。snapshot115 的日志源码仅存在隔离快照，主源码已经恢复为不带探针的候选。

低／高思考同条件对照仍以snapshot112为准：同一原话与入口，低档17.809秒、高档30.886秒均停在Issues列表。snapshot114首题成功不能反推高思考更好，也不能抹去其后连续导航失效的事实。资讯轮虽然确实读取公开来源，本节没有重新完成全部事实核验，不标为资讯全对。

### 分层取证与待验证边界（尚未修改下一处机制）

`nav-stage-low-19` 使用snapshot116，保留同一六句原话、低思考与实际侧栏：首题走CU点击Issues，在第二次同文档交接刷新时正文读取报stale-document；正式终态是hook中止、没有可见正式回答，控制器exit1保留了两项失败。这是产品执行问题，不能算成计划内停止或模型能力不足。其余数学、缓存与明确继续仍可运行；Selenium继续一轮也未实际打开具体Issue。

`nav-read-low-20` 使用snapshot117，仅将上述读取阶段再分成Native RPC和读后目录刷新。其index19–24记录了有效导航凭证、接收成功，随后明确的`read-rpc-error: stale-document`；没有取消，外层owner、权限与文档检查仍匹配。由此确认**该样本的错误来自Native正文读取RPC，排除读后目录刷新**，尚未确认Native内具体拒绝点。不能用这条新证据倒推19或15必然同因。

20的六轮有5次正式完成、1次计划内用户停止，5份完整回答均匹配可见正文，Native正常退出。但首题34.475秒、继续题22.815秒后物理页面仍分别是Playwright与Selenium搜索列表；未完成“打开一条给我看”。控制器exit0只是机械校验，不改写为业务通过。临时Node探针均仅在隔离快照，主源码保持已提交的无探针版本。

下一步仅定位Native普通读取的入场文档检查、读取中失效取消及APC结果返回时校验；不先放宽文档、权限或取消边界，也不通过增加模型提示掩盖此问题。

`nav-native-low-21` 将同一snapshot117绑定临时Native拒绝点日志产物，完成同一组六轮。其首题39.100秒、明确继续20.010秒后，物理页面分别为Playwright #43207与Selenium #15595；5份完整回答匹配可见正文、1次计划内停止，未据此抹去前轮失败或称整体通过。此处及上一段20的用时均为发送至最终取样；前文低／高对照17.809／30.886秒则包含发送前约0.15秒准备。

这次抓到Native真实拒绝点：stderr第17、18行的`site=invalidate`，本目标普通读取、非linked、keep_action=0、cancel_load=1、same_document_fact=1、script_route=1。Node第26、28条读取RPC错误分别晚约1毫秒，紧跟两条capture stage5；发生在继续题首次无CU证明导航后的prepare。它证明这两条读取被真实脚本同文档更新撤销，不能倒推20的post-CU失败已锁定同因。

还确认普通`prepare`本来已有一次同grant重新读取；21的两次错误恰好覆盖原读取与这次重取，不能再靠增加次数宣布修好。Node的sourceRevisionSame是错误时缓存状态；Native脚本同文档事实也不单独证明完整URL未变。下一步复用现成官方HeldAPC接口，针对**已批准CU、导航证明与ACK/pins交接之后、重新Begin之前**建立稳态和读中同URL更新两个控制，核旧读取拒绝、新读取真实正文以及原RID是否仍能Begin。若Native已经结束旧RID，不允许Node通过重读将其复活。尚未按这个假设修改生产逻辑。

### 原生对照与 Node 业务红例已锁定

已按原构建入口在 `assistant-dev-20261129T201152074Z` 清除临时Native探针，并只增加两条原生对照。Broker仓库与Csrc均回到`ef19859b`；9份主要浏览器产物的SHA256与此前无探针的184436310Z相同。测试程序因新增两叶更新为`9cf484f3`，不把此前75项测试说成已经在这个新测试程序上重跑。

| 控制 | 实际结果 | 可支持的结论 |
|---|---|---|
| `native-postcu-read-stable-24` | 1/1，824ms | 有效CU、实际导航证明和ACK/pins之后，暂停的APC转交真实渲染器，读取成功；原权限不变、原RID可Begin |
| `native-postcu-read-script-25` | 1/1，1109ms | 同URL、同WeakDoc/RFH、无手势脚本更新时旧read正确stale/空且仅回一次；迟到真实APC不再发布；fresh pins/read取得实际新正文；原权限与RID保留 |

两份XML均记录Owns=true、StoppedFor=false、原RID重Begin接受。25原日志另有两条GPU mailbox ERROR，原件保留；不写成零异常。它们证明该受控post-CU冲突可以恢复，不能据此宣称任意stale都可重试，或19/20历史样本的唯一原因都已确定。

客户端职责层的红例随后实跑：`postcu-read-root-red-01`为0通过/1失败，38ms，前置成立。它通过真实framed NativeClient/Channel提供受控Native事实：旧read先回typed stale；producer只撤目标grant.document而保pins、action epoch与owner；目录与来源stamp更新；再交来以已确认新文档为oldDocument的合法same-document ready。旧代码只读一次（read revision3）便发action-end，业务断言“返回fresh scope并可继续”失败。没有改Node Binding、没有制造Native成功；这不是Chromium或真实模型测试。

源级独审同时确认两个必须一起处理的边界：Native消费新文档后可发以该新文档为基线的后继事件；Node却仍拿binding.documents中的旧原文档比对，并要求browser交接kind为same-document，导致合法事件也被终止。另一方面，读取准备的失败catch会结束CU，没有区分这种可重新取材的交接冲突。

修改前审过的最小方向：以既有navigation.documents中的已证目的文档接纳合法后继，保留原导航镜像通知幂等、owner/epoch、physical-doc/origin及browserIntent边界；不提前把事件文档当成已读正文写回binding。只在读取准备阶段、原范围仍有效时允许一次完整重新取材，继续走现有ACK、fresh目录、fresh pins/read revision、capture、权限和Begin链。丢弃整批partial正文，不重放导航或输入；Stop、撤权、owner变化、无匹配后继或再次冲突仍失败关闭。实际生产候选尚未应用，红例与原有强断言不得为过测放宽。

### 只读恢复的成熟实现依据

- [Playwright 官方断言文档](https://playwright.dev/docs/test-assertions)描述网页断言会重新获取元素并检查条件，直至满足或达到界限。可借鉴的是重新取得证据；不能把断言的重取机制解释为任意点击都可自动重演。
- 本机固定 Chromium 的 `chrome/browser/actor/tab_observation_controller.cc`（SHA256 `9cd36c4e3546f253c5062eafa557fb8139c4554011b1ef26bd2404907871be5f`）在 `kGlicRetryFailedObservations` 开关启用时，最多安排一次失败观察重取，重建观察结果，回调调用 `PerformObservation`。这是观察恢复路径，不重放原动作。可对照[官方当前源码](https://github.com/chromium/chromium/blob/main/chrome/browser/actor/tab_observation_controller.cc)，但当前接口已经演进，本项目以本机固定版本为准，不直接照搬默认延时或任务内核。
- [BrowserUse 官方当前提示词](https://github.com/browser-use/browser-use/blob/main/browser_use/agent/prompt.py)提醒导航后节点身份会失效，并要求核对实际结果；失败调用可能已部分执行，应先检查实际状态。这里只把它作为行为指引，不能称其已从代码上保证不重复操作，也不复制其与本项目边界不同的页面脚本能力。

据此得到的**待验证方向**是把有限只读重新取证与结果未知的动作重放分开。它不证明当前post-CU范围仍有效，也不授权跨过Stop、撤权、旧epoch或`StoppedFor`。必须先由上面的真实原生对照确认物理任务状态，再确定修复位于读取准备还是Native生命周期；不预先扩大重试次数或容忍旧正文。

## 当前自动验证

| 验证 | 实际结果 | 原件 |
|---|---|---|
| 填写效果修复前 | 47 项中 43 通过、4 失败；三条 Host 读回证据及一条 UI 成功判定能抓住原缺口 | `.artifacts/core-repair-20261129/input-effect-104-red.*` |
| 标准 Node 构建 | snapshot105 构建通过，414 份输入冻结 | `build105.exit.json` |
| 填写效果修复后 | 52/52；包括完整匹配、空值不符、字段截短、伪证据、别名和真实换行、异文档、敏感/重复节点；操作计数仍为一次 fill 加原有一次 observe | `input-effect-105-green.*` |
| Host、工具参数与执行栏相关边界 | 109/109；保持既有批准、非应用、取消和执行展示合同 | `input-boundary-105.*` |
| Native 连续导航修复前 | 3 项中 2 通过、同 URL 脚本更新后第二跳 1 失败 | `native-nav-red-2/summary.json` |
| Native 连续导航修复后 | 8/8；三组正控及无 owned commit、用户手势、历史、URL 改变、撤权五类负控；正控还有结束后不可复活检查 | `native-occlusion-red-4/summary.json` |
| Native 焦点对照 | 6/6；侧栏持焦点时首次及已有 Actor 操作后再次填写，中英文均真实写入，另一控件零误写；另有 `WebContents::Focus()` 对照。生产焦点代码未改 | `native-core-stage-3/summary.json` |
| Native 遮挡修复前 | 4 项中 2 正控通过、2 遮挡失败：ASCII 回 applied 但字段空；中文 unknown/不确认停止，后续观察 unavailable；两者实际点中了遮罩 | `native-occlusion-red-4/summary.json` |
| Native 夹具错误单独归类 | 首版 peer 焦点前置失败；第二版固定 API 编译错误；随后一条导航正控的默认 EvalJs 观察注入了短时用户激活，一条 history 负控的 GoBack 被历史干预跳成跨文档。修正前提并保留强断言后复测，不扩大产品豁免 | `native-red-1`、`assistant-dev-20261129T114841004Z`、`native-core-stage-3` |
| v30 TypeScript 与 Host/UI 回归 | 冻结 snapshot107 标准构建通过；17 个文件中 220 项不同测试通过，覆盖严格遮挡回执、版本29拒绝/30支持/未知31拒绝、取消、效果证据及相关导航界面 | `occlusion-wire-107-green` 156/156、`nav-ui-107` 64/64 |
| v30 Native 集成 | 30/30；真实侧栏焦点、输入前与 mousemove 后遮挡、导航正负控，以及既有日期/范围/后台操作/停止/撤权/ABA 控制 | `native-final-5`；另一个 broker 单测的版本断言仅改源，未在此目标执行 |
| 填写证据断言变异 | 独立复制产物中将 UI 验证的文字相等条件反转：原5/5，变异被测试捕获；原冻结运行目录未改，复制件精确恢复 | `fill-proof-mutation-1` |
| 导航 pending-start 对照 | 两个 loopback origin，真实 beforeunload；纯导航接受/拒绝两项通过，已观察 CU 后的两项失败：用户未作决定前已回 unknown，接受后未到目标，真实 DidStart 为0 | `native-beforeunload-red-7`；受控前提不能当作京东当时 handler 的证明 |
| 组合候选完整原生回归 | 61 项中58通过；此前 live CU 同URL组合正控/End/revoke负控及 beforeunload 原4叶均通过。新增 SPA 真实点击叶的最后开页仍拒绝；另两叶卡在错误的 catalog 物理身份前提，尚未运行后面的晚允许/旧RID门 | `native-core-stage-8`；不把58/61写成通过 |
| SPA 红测复验 | 单例 direct XML 保存真实 same-document/renderer/gesture/source RFH/origin 事实；可信 Actor 点击、正文变化、输入 ACK、新 pins 和旧 ref 拒绝后，原 token 最后开页仍拒绝 | `native-spa-red-9`；无生产修改的重复红测 |
| SPA 点击与终态修后抽检 | 4/4；真实点击后原 token 开页成立，无 Actor 输入的手势脚本仍不能续租。两个 held 终态叶均实际投递了 late allow，旧 grant/RID 与 token 仍拒绝，最终0 DidStart、原 URL | `native-key-spot-10`，direct XML 保留全部诊断属性 |
| 同类填写组合红测 | 真实短填充 Q7 的单次可信 input 更新 URL，字段值/同物理文档/交接 ACK/新 pins/旧 ref 拒绝/新观察均成立，只有最后 `/replacement` 开页拒绝 | `native-fill-route-red-11`；手势只记录，不按预想填值 |

上述自动测试使用受控网页或 Provider，不能冒充真实模型、真实站点业务验收。

最终组合候选目前已经完成同一份 Native 产物的 63 项核心回归，以及另一次运行的 3 项既有输入边界回归，共 66 项不同测试通过（`native-core-final-12`、`native-border-final-13`）。包含真实 fill 触发同文档更新的正控；既有手动输入、切换边界和非 Aegis Actor 行为也保留。此处没有把两次运行说成单次 66 项，也没有重复计数。

## 前一版真实侧栏进展：稳定性与能力分别记录

当时冻结产物为 snapshot107 与 `assistant-dev-20261129T143943506Z` Native receipt。真实 Flash 低思考完成 GitHub、京东、arXiv、PyPI 四组各六轮，共 24 条原话；每组持续同一 SID，20 轮正式 completed、4 轮实际用户停止 aborted，20 份完整正式回答均与可见正文匹配。四次 Native 正常退出、运行文件身份未变、控制器无清理或身份失败。已跑样本中未观察到浏览器崩溃，不扩大为所有情形均无崩溃。

这些是运行稳定性证据，不是 24 个业务任务全部成功。当前重点的实际差别如下：

| 场景 | 已观察事实 | 处置 |
|---|---|---|
| GitHub 首题 | 真实 click 是 Issues 链接；click 回执及当时观察仍为旧 URL。638ms 后对应 Fetch 才返回，最终同物理文档已到 Issues；随后同轮 navigate 未派发，助手诚实说明未能打开具体 issue | 不能归为网站打不开。正在做同步 CU-first 与回执后 held Fetch 两个零付费对照，锁定到底在哪个状态门丢失能力，再决定修法 |
| 京东 | 遮挡填写精确拒绝；后续能正常聊天、停止和继续，并真实打开白色商品页。但网站转登录/校验，商品实际正文也没有报价 | 不绕过站点限制、不编价格、不把外站历史价当当前价。测试域名限制的影响仍单独保留 |
| arXiv | 摘要导航成立；PDF 导航 committed/shown，停止后数学、继续与常识均正常 | PDF viewer 关闭/更换了最初 CDP target，独立页面采样报 Own target closed 属探针覆盖缺口；不等于浏览器崩溃，也不据回执夸成已完整阅读 PDF |
| PyPI 替代填写场景 | 搜索页是真实 Client Challenge；模型没有向验证码输入框误填 httpx。停止后数学正常。后续到正常 PyPI 首页 committed/shown，但下一次 observe 返回“本轮网页执行已结束” | 验证码本身不计产品缺陷；同源正常导航后的能力失效另行取证，不能把它一并归到风控。此组未覆盖成功填写，不能写成输入验收通过 |
| 最新资讯 | 均观察到真实搜索或公开读取；个别回答的额外归纳仍有不足 | 如 DeepSeek 新闻页与较新的 API 更新日志对旧模型退役有冲突，回答未妥善解决该冲突；不能把调用搜索当事实全对，也不能把有官方旧稿依据的陈述直接认作凭空捏造。本轮不加厂商关键词规则 |

原件：`fix-gh-02`、`fix-jd-02`、`fix-arx-02`、`pypi-public-01`。Actor 的固定基线本来就经过 `ObservationDelayController`；绘制稳定与网络/主线程稳定允许竞速，因此迟到 Fetch 不能简单解释成“完全没有等待页面”。不以延长固定等待、全体 click 改网络等待或放宽授权来追求测试通过。

### 路由对照锁定的具体边界

`native-cu-first-control-15` 两叶使用相同无 ownedA 的原 token 和真实 Actor 输入：同步路由叶通过；held Fetch 叶在 click 与旧 URL 的真实观察都返回后才放行 HTTP，同物理文档路由、权限 epoch1、真实 ACK、新 pins、旧 ref 拒绝和新观察均通过，唯独最后原 token 开页返回 `not-dispatched`。公开幂等 bind 在该叶明确返回 `canceled`。这把受控缺陷锁定为 Native 导航槽提前退休，而非 CU 授权、ACK 或新观察丢失。

同一原件实际记录 `route_gesture=true`：浏览器激活位可继承此前 Actor 点击，不能单独当成人工接管。方案审查因此要求核对当前仍有效的 exact Actor 执行范围，而非声称证明了迟到路由的因果关系；复用现 CU 已有导航 ID、权限版本、ACK 与 pins，不引入时间窗口或把终态 lease 复活。

该方案现已实现并经两轮独审：仅同文档且 exact Reflecting、仍实际控制原 tab、无在途/待审批工作，并继续通过原 RFH、物理文档、owner、权限及同 origin/非 history 检查，进入既有 handoff。Created-only 不合格；不使用 GetLastActedTabs 充当动作日志，不改变 idle 真人输入策略。修复只是维持原有执行范围的连续性，不声称证明网页更新来自旧 click。

同一最终 Native receipt `assistant-dev-20261129T154739300Z` 上，`native-core-final-16` 为 67/67，`native-input-border-final-17` 为另 3/3，共 70 项不同原生测试通过。新 held 正叶已从业务红转绿；两条新增终态负叶都在真实停止 ACK 或撤权后才释放 HTTP，核迟到路由确实发生，但旧 RID/token、权限和输入不复活。原有导航、ABA、跨文档、日期/范围、中文、侧栏焦点和非 Aegis 输入合同保留。

[有界 TLA+ 合同](../../formal/browser-actor-route-lease/README.zh-CN.md)的 2 项正向检查通过（全扰动配置 3,608 个不同状态），2 项成功可达见证与 7 项故障变异均产生预期命名反例。它不是源码精化证明，不替代上述原生测试或真实网站复测。

首版 `native-cu-first-control-14` 中 held 叶同样是业务红；sync 叶的测试观察器在最终 B 的跨文档开始阶段误用 `GetRenderFrameHost()` 而 fatal。仅修正这处探针的适用阶段后得到上述一通过一失败，生产代码未动。不把夹具 fatal 记成产品崩溃，也不丢弃原失败记录。

### 临时诊断与重复真实输入

为区分 PyPI 单例的 Native 证明缺失、Node 验收失败和下一步刷新失败，在自家 `native-client` 三处边界增加了临时只读诊断；固定阶段、时间、有限布尔和白名单错误码，32 条封顶，无身份、URL、内容、凭据或栈。探针不改变原 await、退休、权限和重试行为，诊断结束须精确撤回。Native 模式的 child stderr 实际接 NUL，因此仅控制台输出的 snapshot108 只能验证 framed 测试；snapshot109 改用显式绝对路径的异步文件 sink。33 项现有 framed 验证通过，包含正常交接、验收拒绝、刷新失败和 Stop/revoke，不冒充真实 Native。

`pypi-probe-02` 用相同六句原话和 Flash 低思考再次实际运行。模型这次自主从挑战页转到 pypdf 项目页；第二轮填写 httpx、停止后明确继续填写 requests，Host 匹配证明与独立页面实际值均一致。停止发生在真实 observe，返回 interrupted 后数学与后续填写正常。六轮正常结束，未观察到崩溃。

本次没有重复基线那条“先观察 challenge、再同源导航首页”的路径，故没有捕获原单例的三处分叉，不能将其宣布修好。诊断样本与无诊断基线分开保留；此前四组六轮加这次重复六轮，共 30 次真实输入，并非 30 道不同题目或 30 项业务全部通过。

临时探针随后已精确逆移除；`probe-removal-root-v1.json` 核最终 414 份 canonical Node 输入全部逐字匹配已通过 220 项相关测试的 snapshot107，未把诊断 helper 留在产品中。

最终 probe-free 产物的 `fin-gh-low-01` 六轮已结束。首题实际进入 Issues、填写成功，随后模型自主选择回车搜索，出现搜索表单确认。控制器按原策略不自动批准任何提交，记录 `SPECIAL_ACTION_NOT_AUTOMATICALLY_APPROVED`，到 180 秒才由测试器停止；因此该首题未完整覆盖，原始三个失败标签保留，不称产品或模型请求超时，也不把附带的“非空正式正文”断言失败解释成前端吞字。后续换话题、停止和继续正常；明确继续时两次普通导航均 committed/shown，实际到 Selenium `#14265`。

后续测试器保留原自动审批条件，只额外保存有界的待确认预览，便于 Root 逐次审阅实际只读搜索。独立测试操作器核对当前 SID/RID、正式审批、Native question 和界面预览后，可通过现有 UI 点击一次；它没有自动审批队列，也不改产品权限门或业务断言。下面两次低/高对照均未出现需要人工批准的特殊提交，未使用该操作器。

### 同题 Flash 低/高思考对照（2026-11-30）

题目保持为“打开 Issues，找找 PDF 下载相关的问题，打开一条给我看。”初始页均为 `https://github.com/microsoft/playwright`，相同 snapshot107、Native 产物、权限策略、4096 输出上限和 180 秒单题观察上限；实际发送请求分别验证 `low` / `high`。真实网站内容和加载时序无法冻结，每档一次，不作成功率或速度排名。

| 档位 / 证据目录 | 实际结果 | 用时 | 不能据此声称什么 |
|---|---|---|---|
| Flash low / `fin-gh-low-02` 首轮 | 点击后页面确实进入 Issues；下一次观察返回 `stale-document`，随后正式终态为 `hook / aegis-browser-executor-retired`，没有打开具体 issue。没有用户停止，也没有特殊提交等待；这是需要继续定位的产品执行链缺陷。后续普通聊天及明确继续 Selenium 仍能工作。 | 8.383 秒，提前终止 | 不是低思考“不会找”；也不能用后续五轮可用掩盖首轮失败 |
| Flash high / `high-gh-02` | 同样先遇到一次 `stale-document`，随后模型再次观察、填写搜索、点击搜索控件、滚动并打开 `#36742`。最终 DOM、实际网页截图及当前同一共享标签均为对应 PDF issue，正文完整显示，正式终态 completed，原生正常退出。 | 34.675 秒 | 成题不代表状态过期缺陷已消失，也不证明高思考稳定性普遍更好 |

两次关键分歧发生在相同错误之后：high 可以进入下一步重新观察，low 被执行链退休。错误字符串同时可能来自 Node 预派发检查或 Native，原记录没有原始 Native 事件 / RPC 派发边界，暂不能锁定具体层。`document-changed` 回执仍带旧 URL 是现有 `ActionResult(document_)` 的输出方式，不能将它单独当作网站发生两次路由变化的证明。接下来先以受控组合验证 ACK / fresh pins 消费前后的更新，以及异步旧结果是否会退休新绑定；不添加 GitHub 特例、不加等待时长、不放宽断言。

#### 分类探针与两次更新的最小控制

`native-repeated-red-18` 使用同一生产实现、只增加测试的标准构建 `assistant-dev-20261129T163306666Z`，4 项实际原生测试中 2 通过、2 失败。两项失败均已越过第二次真实 ready、同物理文档、fresh pins / Begin、旧 ref 零输入拒绝及新观察，只在最后原 token 导航 `/b` 返回 `not-dispatched`；原导航绑定已 canceled。Stop / 撤权后释放第二更新均不能复活，负控通过。这确认的是独立导航许可在重复更新时提前退休，尚未复现先前 low 首次观察后的提前终态。

为区分相同错误文案的来源，临时诊断 snapshot110 在我方 NativeClient 记录固定阶段、枚举、布尔和数值时间，64 条封顶，无真实身份、URL、正文、栈或凭据。既有动作文件在探针关闭 / 开启时各 61 项通过；没有重复算作新增 122 项覆盖。snapshot110 相比107仅一个产品 JS 有诊断差异，其他文件差异是新增诊断测试与未携带旧测试 traces，不是漏资源。

`probe-gh-low-03` 以原话、同入口实际运行 25.092 秒：两次 `observe stale` 均在 Node 看到 event-origin 待刷新状态时于派发前拒绝，`willRetire:false`；后续刷新成功。模型随后自主选择导航到搜索 URL，但独立导航工具 `not-dispatched`，再观察才得到执行已结束。它改用 Firecrawl 真实抓取并给出正文，诚实说明没能打开 issue；正式 completed、正文完整、正常退出，但业务仍未完成。机械 `failures:[]` 不能改写为“打开成功”。本次更支持独立导航许可缺口，却没有复现 `fin-gh-low-02` 首次观察后 hook abort，不能据此为那条旧失败指定唯一原因，也不能由此推广 high 优于 low。

临时诊断已精确逆移除，`node-action-origin-probe-c-v1/root-remove.json` 证明 NativeClient 回到 `359d5996…c6e`，107 的原 414 项输入逐字一致。另两个合成 Node 红例（重复 ready、并发 refresh）尚未证明在当前真实串行链路可达，仅保留为诊断，不按猜测修产品。

#### 重复更新的方案复审与鼠标接管红例

原生最小红定位到的原因是：第一次 renderer 输入 ACK 后，旧 Actor 已按既有协议结束；下一次页面更新到达时，`NavigationStarted` 只承认在飞输入或 Reflecting Actor，漏掉仍存活的逻辑请求。提交阶段却能交接新读授权，所以观察成功而独立导航许可已经被开始阶段退休。

方案复用两个已有事实：等待 fresh pins 的 ready / input-stopped 交接，以及 pins 已消费、尚未重新观察的 acknowledged 文档基线。PageActions 保持同物理文档、来源、同源、非历史、零 Actor / renderer / 在飞输入 / 待批准操作及无竞争 Actor；Broker 只为同 owner、同权限版本的旧 CU 导航标记迁移实际 navigation ID。现有提交、ACK、fresh pins 和重新观察仍各自完成，不能凭逻辑 owner 直接输入。

独审进一步发现 ready 后、pins 前的真实鼠标接管遗漏，先用 `native-user-handoff-red-19` 取红：标准 receipt `assistant-dev-20261129T165200432Z` 只新增测试；真实 EventGenerator 的 trusted mousedown +1 及完整输入计数 +3 硬前提通过，但权限仍为 allowed / revision1，中断数0，随后真实第二 route 也完成。9 个失败断言是同一未让出机制的重复检查，不是9个独立缺陷；旧 token 实际 canceled，没有证明 token 复活。

对应安全修复仅将这个已 ACK 的同文档窗口并入现有用户输入让出判据，共用原 frame / widget 校验，不写新的归因标记或更换观察器。完整 7 处替换经 Root 与独审两轮核对，正逆字节一致，生产 Node、原测试断言及原零 CU-ID 分支未改。候选 PageActions `7a0dff8b…99bf2`、Broker `ef19859b…6897c`；构建通过和候选回归、真实模型业务结果须分别记录，不能据源码审查先称修复完成。

修后标准构建 `assistant-dev-20261129T165758929Z`：`native-core-final-20` **72/72**，保留此前全部 67 项名称，增加上述两正控、Stop / 撤权及真实鼠标接管共5项；原生测试未重试。另一次同二进制运行 `native-input-border-final-21` **3/3**，合计75项不同回归，并非单次75项。两次 exe hash 均为 `85480711…ab1c` 且运行前后不变；鼠标及两次更新的原红均转绿。这个结果不关闭尚无唯一归因的 `fin-gh-low-02` 首次观察后 hook abort，也不代替真实网站业务验收。

#### 修后同一会话真实六轮：仍有续接缺口

`fin-gh-low-04` 使用无探针107与上述同一 Native，官方 Flash enabled / low，用户原话、测试审批策略与旧轮保持一致。正式5轮 completed、1轮计划内用户停止；5份完整正式正文均显示，原生正常退出、无强杀、身份检查无漂移。27条 wire 请求均实际走 Flash low / HTTP200，但6条流仍保留 aborted-or-timeout 标签，不能说成所有流都完整完成。

| 原话场景 | 用时 | 实际网页与剩余问题 |
|---|---:|---|
| 打开 Issues 找 PDF 下载问题 | 27.076秒 | 实际当前页展示 Playwright `#39697`，内容是 SQLPage 导出 PDF；列表相关性较宽但真实打开。中间 `find_in_page` stale；51/52 的导航 committed/shown 后，59/60 的观察被“执行已结束”门挡。模型承认未读完整正文，不能称同轮读取通过。 |
| 11加6呢 | 1.128秒 | 正确回答17，无 CU，网页未变。 |
| 再看 Selenium，并实际停止 | 3.380秒 | 已实际到 Selenium 的 PDF Issues 列表，随后正式 user-aborted。没有把已完成的页面跳转说成撤回。 |
| 三点解释浏览器缓存 | 2.849秒 | 普通知识回答，无 CU；没有自动续做停止的查找。 |
| 明确继续 Selenium PDF 下载问题 | 30.490秒 | 实际展示 Selenium `#15469`，正文包含 PDF 下载目录配置；136/137 导航 shown 后，144/145 再观察同样入口已结束。仍有“点击网页控件结果未确认”提示；模型明确没有读完整正文。 |
| 最新 Chrome 稳定版本 | 8.747秒 | 自主搜索，当前网页未被换掉。回答区分普通 Stable 与少量用户的 Early Stable；Root 直接打开两篇官方公告核实对应发布内容，不能只凭搜过就判真。其“今天”使用UTC日，未另外验本地日期呈现。 |

时效题直接核对的是 [11月23日 Stable 公告](https://chromereleases.googleblog.com/2026/11/stable-channel-update-for-desktop_01734282054.html)与 [11月24日 Early Stable 公告](https://chromereleases.googleblog.com/2026/11/early-stable-update-for-desktop_027920431.html)。本轮没有改变提示词或为这个题目添加规则。

两次失败均在导航后34–65ms内已发布 `unavailable / pageActions:false`，后续 observe 还没有调用 Native；不是拿到网页操作成功就能关闭的缺陷。公开回执刻意剥离私有 continuation proof，需继续区分“没有证明”“证明接收被拒”“接收后刷新失败”。复用已冻结诊断109，不在生产留下日志 helper。已有 TLA+ 只覆盖有限的单次生命周期抽象，不把上述重复更新或全产品状态说成已形式证明。

## 缓存次序修复与最新真实复测

`cont-gh-low-06` 的私有诊断证明：一次导航回执已有 continuation proof、旧 CU owner 仍存活，但 `acceptBrowserContinuation` 抛出 stale。它只把位置收窄到接收函数，不能凭1ms耗时认定某个具体 guard。另一次 `flags-gh-low-07` 没走到该分支，不算修复验证。

独立代码核对发现可达的缓存次序缺陷：Native 的 catalog 在页面 pending/loading 时按合同返回空 document；有效 commit proof 可以先于合并后的 changed 通知抵达。Node 在已有强制刷新之前，用依赖可读缓存的 `actionToolsAvailable` 拒绝了整次交接。修复只把这一条派生就绪检查留到刷新后；刷新前仍检查原 binding、取消、权限版本、旧文档、分享版本与选择戳，刷新后保留全部严格检查。没有修改全局工具 getter、Native 协议、DSH、重试次数或等待时间。

新增测试通过实际 framed catalog 往返构造 loading 缓存，不直接改 Node binding/registry。原生产源码4叶为3通过1失败；修后5叶全通过，包含 warm/loading 正控、Stop、取消分享和刷新后仍不可读的负控。snapshot112 标准构建及19文件286项编译测试通过，无跳过或取消。独审复核了改动和断言。这证明该机制修复成立；没有将其宣称为所有真实站点故障的唯一原因。

### 原生启动崩溃与测试隔离

`fin-gh-low-08` 在任何网页工具调用前发生 `0xC0000005`：堆栈经过 `RtlVirtualUnwind2`、`Win32StackFrameUnwinder`、`StackSampler`。模型只发出一条 HTTP200 流，尚未执行页面动作；后续 GPU surface lost 不能反过来解释主进程 AV。没有取得崩溃 dump，完整根因仍未知。

本地非官方/非品牌构建的采样默认开启；源码明确支持 `--disable-stack-profiler`。参考 [Playwright 相似崩溃记录](https://github.com/microsoft/playwright/issues/43327)和[已合并的测试启动缓解](https://github.com/microsoft/playwright/pull/43364)，隔离 helper 只新增这个启动参数，截图、权限、业务断言和 GPU 配置保留。相似堆栈不证明同一个完整根因，更不等于产品修复。

`prof-zero-01` 使用本地 fixture、零用户消息、零工具、零模型请求：41次侧栏加41次页面 PNG 均校验成功，截图跨度约40秒，Native 正常退出、无强杀且产物未变。首张截图在 Native 启动约5.2秒后，因此不覆盖最初5秒逐帧；fixture server 的2次请求也不等于浏览器全局只有2次网络请求。该观测只允许继续真实测试，不能关闭原 AV 风险。

### 同112产物、采样关闭的真实低思考结果

| 原话场景与产物 | 用时 | 实际业务结果 |
|---|---:|---|
| `prof-gh-low-10` 首题：打开 Issues 找 PDF 下载问题 | 17.809秒 | 实际到了 Issues 列表，但下一次独立导航 `not-dispatched`，未打开具体 issue。模型改用 Firecrawl 读公开内容并承认未打开，但“没有跳转”的说法与最终实际列表页不符。机械检查为空不等于业务通过。 |
| 同会话数学、真实停止、常识、明确继续 | 1.670 / 2.067 / 3.398 / 13.310秒 | 数学17正确；停止正式 user-aborted；常识无 CU、不乱续任务；明确继续后实际展示 Selenium `#15367`，正文与 PDF 打开卡住有关。5份完整回答与侧栏匹配，原生正常退出；这些只覆盖本次路径。 |
| 同会话直接问最新 Chrome | 12.259秒 | 自主公开读取版本 API，未更换当前页。回答限定 win64；版本159.0.8154.34及开始时间确实存在，但该 release 的 fraction 为0。仅凭版本目录不能断定当前向普通用户推送，回答的事实解释仍不足，不判事实全对。 |
| `form-low-11`：填写、不提交、打开网站首页 | 19.322秒 | 字段核对匹配、没有提交；模型选择新标签保护未提交表单，首页展示且新 tab 已共享。首页正文经 Firecrawl 取得，不能因此声称新 tab 的 CU 续接已通过。 |
| `form-cur-low-12`：同需求明确“在当前标签打开” | 15.975秒 | 原字段核对匹配；仅一次 fill、没有 Submit；当前同 tab 首页 committed/shown，随后真实 `browser_observe` 读到首页。截图与“Automate any browser, from any language.”标题一致；无后台抓取替代该次观察。离开未提交表单不等于字段已保存。 |

这三次真实进程均正常结束、无强杀、输入与运行产物身份不变。它们是在带采样关闭参数的测试启动条件下得到的结果，不能作为默认启动无崩溃的证明。TLA+ 的既有限定模型也没有模拟这次缓存次序、解栈崩溃或所有产品状态。

资讯复核原件 `chrome-version-fact-review-root-v1.json` 保存了官方 release 与正占比记录。依据 [VersionHistory 官方参考](https://developer.chrome.com/docs/web-platform/versionhistory/reference)，release 的 fraction 表示覆盖比例；不能把“目录里存在某版本”当成“正在全面发布”。这是证据归纳/口径不足，不是证明回答凭空编了版本号，本轮不为 Chrome 加题目规则。

### 最新同条件高思考对照：未改善这条开页缺口

| 同一句原话、同 GitHub 仓库首页、空历史 | 用时 | 业务结果 |
|---|---:|---|
| `prof-gh-low-10` 首题，Flash low | 17.809秒 | 点击 `applied`；随后导航 `not-dispatched`；实际 Issues 列表，具体 issue 未打开。 |
| `prof-gh-high-12`，Flash high | 30.886秒 | 相同的 `29/30 click applied → 34/35 navigate not-dispatched`；实际仍是 Issues 列表；改用 Firecrawl 补内容，未完成用户的展示要求。 |

两者使用同112运行输入、同Native二进制、同采样关闭参数、同DNS/普通审批/截图/4096输出上限与180秒控制器上限；主问题原话逐字一致。high 为单题，low 取六轮中的第一题，均无前序聊天；high 当前官方目录能力检查成立，8条wire均为 Flash enabled/high，正式回答完整呈现、Native正常退出。没有修改默认配置或提示词。公开网页/模型抽样与访问时序未冻结，每档仅一次，不能据此推总体成功率或质量排名。此前107产物 high 曾成功打开具体 issue 的样本仍保留，不能用旧样本代替本次同112对照。

流级原始标签继续保留：low10 / high12 / form11 / current12 分别有6 / 1 / 1 / 2条 `aborted-or-timeout`。正常正式终态、完整可见正文及正常进程退出，均不等于每条 HTTP 响应流完整结束；没有仅凭这个合并标签指认服务端超时。

这两次 `not-dispatched` 由真实 Native `context/navigation` 响应投影而来，非 Host/Node 伪造；Broker 在调用 Chromium `Navigate()` 前就设 `dispatched=true`，因此能确定本次独立导航没有派发。此前 click 的异步同文档跳转才是最终 Issues 列表的来源，不能将其归给后一次导航。低档首题的 Fetch 200 比 click 回执晚18ms，具体被哪条 Native owner/physical/Prepare 门拒绝仍无日志证明。回执无合法 continuation proof，不能把该失败改写成112的“已有proof但缓存loading”用例。下一步先做零付费、未消费/已消费 handoff 的对照，不猜着放宽授权或强制模型多观察一次。

零付费 framed 对照已完成2叶：未消费 handoff 时，Node 确实先发 `action-end`，但模拟 Native 后续仍能 dispatched/committed/shown，未携 CU proof；消费 fresh pins 并观察后，导航前无 `action-end`，收到有效 proof，后续同轮观察可用。该结果没有复现 GitHub 的原生 `not-dispatched`，也没有新的已支持合同红例。没有按这个假说继续改产品；原生拒派的具体门仍待直接取证，不能让受控模拟替原生事实下结论。

### 原生与客户端直接取证：已锁定未消费晚到交接的入口缺口

临时原生诊断经两方实际 diff 审查，仅在既有拒绝决定后输出5组固定标签与布尔值，原判断、短路、取消与返回不变，不写会话/请求/文档标识、版本戳原值、URL、正文或凭据。标准构建 `assistant-dev-20261129T181856592Z` 完成；原4项重复路由/Stop/撤权边界全部通过，并实际触发诊断输出。测试后的 PowerShell 元数据写入误用裸 `true`，原生测试本体与原始 summary 均已完成；原 `run.json` 的 null 保留，另以 `metadata-recovery.json` 从原 summary 核对恢复4个精确 SUCCESS，不重跑、不改断言。

| 取证 | 已确认事实与限制 |
|---|---|
| `nav-diag-low-13`，同112、原话、Flash low，22.781秒 | 仍只到 Issues 列表。实际 `context/navigation` 到达 Broker；OwnerCurrent 拒绝时 ended=0，窗口/表面/选择/来源物理标签/会话/前台检查均匹配，唯一不匹配是来源版本戳。无 Actor 忙或另一导航占用，也无 navigation-start-retire 标签。这把拒派从3组门收窄到旧来源标记，但还不能单独确定 Node 为何没消费交接。 |
| `nav-client-low-14`，113临时布尔探针，24.076秒 | 首次29/30导航有真实 commit、proof、accept-ok 与 refresh-ok。后续 scope39 已刷新后，又收到两个可信 ready。41/42的第二次导航前，索引12直接记录 pending=true、ready=true、actionEnded=false，其余授权/已打开/工具可用/页面集合/分享检查全部为真，随后先 action-end，再被 Native 旧 stamp 门拒派。实际仍是 Issues 列表，不能把 completed 或机械 failures=[]计成业务通过。 |

14锁定的是**步骤前刷新完成后、模型下一次工具调用前又到达的交接事实**，并非首个导航没有 proof。现有 `!binding.navigation` 条件把“尚未消费的可信 ready”分流成结束 CU；Native 的来源标记按既有合同要在真实 ACK、fresh pins/Consume 后才转移，提前 End 令后续导航继续使用旧标记。不能通过忽略 Native stamp 来修复。

候选方案是在已验证 URL/source/准备信号的导航 stopInput 回调内、捕获 before 之前，复用 `refreshActionContext` 消费本 RID 的可信交接，重取同 owner 的 fresh binding 后再走原门。不自动观察、不增加审批或强制模型工具顺序。当前官方 `NativeToolExecutor` 最终委托 `executeToolBatch`；`dsh-tools/lib/pipeline.js` 明确仅 `isConcurrencySafe(args) === true` 才并行，浏览器工具未声明该分类，沿用独占屏障，无需另造锁/队列。

准备取消的边界须分开：握手前保持原取消提案合同；握手中合并准备信号，可由现有 refresh 的失败关闭结束旧 CU，但不能取消整个 turn、派发导航或伪造回滚，后续 Guide 新消息仍须处理。原 caller Stop、撤权、分享/选择变化与 late ready 不复活等负控继续保留。14有8条流正常结束、1条 aborted-or-timeout 的原始标签，不将正常进程退出说成所有流完整。

独立最小回归已在未修改的112/b44上取得1通过1失败：无晚到事实的控制通过；先消费上一交接、再安装可信晚 ready 的叶出现 `catalog → action-end → catalog → navigation`，未先获取 fresh pins，断言捕获入口缺口。模拟 Native 本身仍能提交，不伪造真实 Native 拒派。临时 Node 探针已精确逆回 b44；两份 Native 诊断源码也已精确逆回原 ef198/7a0。标准无探针构建 `assistant-dev-20261129T184436310Z` 已完成，9份主运行产物全部与原165758929Z逐字节相等，测试exe也回到原75项通过的85480711…ab1c。尚未据候选方案宣布修复完成。

## 第一轮真实网站复测：尚未收口

冻结 snapshot107 与 Native v30 后，真实 Aegis 侧栏使用官方 Flash、低思考跑完三组六轮，共 18 句原话。三组机械校验均完成，包括同一 SID、原话输入、停止终态、完整正文显示和运行产物身份；这些不等于业务任务全部完成。

| 场景 | 真实结果与责任边界 |
|---|---|
| GitHub 第一轮找 PDF 下载 issue | 首次打开 Issues 已真实提交并展示；观察后 scroll 返回 `stale-document`，随后打开具体 issue 得到 `not-dispatched`，真实页面仍是列表，业务未完成。模型明确承认未打开，未假报完成。后续只含两次普通导航的 Selenium 任务能真实打开具体 issue。 |
| GitHub 组合机制回归 | 新增“owned 开页→真实观察→同 URL 无手势脚本更新→真实 ACK→旧 ref 拒绝→新观察和 scroll 成功→原 token 再开页”原生测试。前提全部通过，最终第二次导航稳定 `not-dispatched`；证明纯导航修复尚未覆盖 live CU 的组合，不将旧 ref 拒绝本身当缺陷。生产方案正在审查。 |
| 京东输入 | 中文填写收到 `not-applied / kTargetNodeInteractionPointObscured / inputStopped:true`；同请求后续观察仍成功。没有再次把输入派发说成填写成功，也没有因确定未输入而结束整轮。 |
| 京东首题导航 | 模型自主选择普通公开搜索链接，但工具 56ms 内回 `dispatched/unknown`，真实主页未换；被动记录在该时段没有搜索页根 Document 请求。不能用之后另一轮的登录/风控页面解释这次本地终止。通用导航时序继续排查。 |
| 京东后续继续 | 后一轮确实发出搜索主导航，随后到登录错误页。另有多个资源域名被测试 DNS 限制，网站不可用与设施限制分别保留；不绕过登录/风控，不声称获得价格或展示商品。 |
| arXiv 与多轮换话题 | ResNet 摘要页真实打开；PDF 导航及明确继续时的地址/展示回执成立，数学、常识和后续资讯能继续。PDF viewer 目标切换仍有视觉覆盖限制，不夸成完整 PDF 阅读验收。 |
| 最新资讯事实 | F1 所问冠军/前三名与官方结果一致；DeepSeek 回答对 V4 Pro 已下线的额外断言与当前官方资料冲突。不能因调用了搜索就宣布无幻觉；保留为模型/证据归纳不足，本轮不加厂商关键词补丁。 |

原件：`.artifacts/core-repair-20261129/fix-gh-01`、`fix-jd-01`、`fix-arx-01`；组合红测 `native-nav-combo-red-6`。首轮被动诊断覆盖范围有限，`stale-document` 前缀也可能来自客户端预派发检查，不能凭错误名证明某个 Native 回调已执行。后续修复与重复验收须保留本轮失败原件。

## 新组合缺口的方案审查

同 URL 脚本更新的 live CU 分支复用现有身份/权限判断，不把“没有输入在飞”与 runner 已终结的 `idle()` 混为一谈。开始和提交阶段显式区分；提交时还须本次真实 CU handoff、原文档和权限版本匹配。只转移导航 lease 的当前来源戳，旧读授权仍撤销，renderer 输入 ACK、fresh pins 与新观察仍各自完成。初稿把 Start 与 commit-no-keep 共用布尔值，独审指出这会使提交阶段回退到较弱条件；该稿未构建/交付，已改为明确的调用阶段参数。

pending-start 缺陷复用 PageActions 现有两个 ID：一个记录真实 `DidStart`，一个记录 Broker 实际返回的 browser-owned handle。两者可以任意先后到达，但只有非零且相等才算确认开始；不把“句柄存在”伪造成开始或提交。该做法符合 Chromium [LoadURL 返回 weak handle 的合同](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/public/browser/navigation_controller.h)，具体实现按本机固定基线核对，不照搬 HEAD。独立导航的 committed/shown 仍核物理页面，跨 origin 不继承旧 CU。拒绝离开可能在 DidStart 之前取消且无 DidFinish，暂由既有 8 秒上界清理为未知，不新增轮询或自动重放，也不声称立即精确识别所有取消。

后续真实京东网络对照将单独增加首轮实际观察到的 11 个资源域名。该数组既供测试 DNS，也参与已共享主页面普通授权卡的 known-host 检查，因此严格说不是只变 DNS。原源身份/共享/会话/请求/正式调用与授权门不改，子资源访问本身不授予 CU；结果必须结合当轮正式授权事件区分，不能作为纯代码 A/B。

额外的普通 SPA 链路确实暴露同类缺口：真实 Actor 点击触发同一物理文档的 URL 更新时，开始阶段将它排除在受权 CU 导航外，独立导航 lease 先被终结；提交后 CU 交接成功也不能使旧 lease 复活。方案应登记这次有源证据的受权导航，复用既有 ID/权限版本/ACK/pins 消费链，而不能扩大无手势脚本的保留例外。同步 renderer 提交按固定 Chromium 工厂合同不提供跨文档 initiator token/PID；测试在构建前就改用其实际 RFH/WeakDocumentPtr/origin 与真实可信点击等适用事实，业务开页断言保留。

两条 beforeunload 终态新叶的问题则是测试接口选择：catalog 的 documentId 代表当前可读取文档，pending entry 时按合同为空。它不是裸物理文档身份；原生取消又是有界异步清理。拟以初始真实 WeakDocumentPtr、原 primary RFH、原 URL 与零 DidStart 核对未换文档，仍保留无 committed/无 CU continuation、旧 grant/RID 拒绝及旧 token 不重新派发全部业务断言。不会为了测试向模型开放 pending 页的读证据。

最终范围审查又抓到了旧 `navigation_candidate_` 的职责混用：它只对可能主动导航的点击等操作设真，不能代表所有在飞 Native 输入。只补点击会漏掉 `fill→同文档 URL 更新→再开页`，新增真实 TypeTool 红测已证实。因此同文档分支按真实 mutation/source/task/同物理文档与同源事实判断；candidate、gesture 和跨文档 initiator 门继续约束原显式/跨文档导航。不按 fill/scroll 等操作名增加不同策略，不新增因果缓存或延长输入窗口。此合同仅覆盖输入实际在飞且尚无既有导航的首次同文档更新；不声称证明 DOM 事件的唯一原因，也不把已结算后的延迟更新或已有导航中的再次更新强行归给旧动作。

## 对照与验收方法

真实复测保持 GitHub Playwright/Selenium、京东、arXiv 三组各六句原话，同组多轮持续同一 SID。包含导航、输入、中途停止、继续、换成数学/常识及直接问最新资讯。模型仍用官方 Flash、低思考；不向问题加工具教程，不代替模型导航或填写。

测试环境已允许观察京东实际重定向域名 `cfe.m.jd.com`；另行准备的资源域名对照、PyPI 替代场景分别有独立 driver 和身份记录。目的是区分真实站点风控、测试 DNS 拒绝与产品问题，不绕过登录、验证码、风控或购买限制。断言不因模型没有完成任务而放宽。

用户补充的边界：网站本身有问题时不硬突破，不为每站单写绕行流程。模型继续自主选择正常操作与公开来源；工具提供真实、及时的状态与效果。测试遇到登录、风控或网站错误会单独记录，不改页面状态、伪造回执或代模型救场。

填写的“匹配”只证明该次受权观察时的值，不证明已保存、提交成功或页面以后不会改值。页面总观察被截短不等于目标字段不完整；以字段自身的 `field_value_incomplete` 判完整性。

导航夹具的修正没有降低业务断言：读值改用不注入手势的观察，并记录真实 NavigationHandle 的提交、同文档、发起方、手势、历史标志；历史负控精确选回刚建立的上一条同文档记录。原生八叶的通过不替代真实 GitHub 复验。

上游参考：Chromium [TypeTool 实现](https://chromium.googlesource.com/chromium/src/+/4d43b652de342e3a6cb91f8c1c4b66e78caee057/chrome/renderer/actor/type_tool.cc)与 [TypeTool 浏览器测试](https://chromium.googlesource.com/chromium/src.git/+/bc4a2c3f3daa123de901cb964429c9cf47510b2c/chrome/browser/actor/tools/type_tool_browsertest.cc)。具体可用 API 和行为以本机固定 Chromium 提交为准；不把最新上游代码直接抄入旧基线。

## 社区反馈如何进入测试

下表取自本轮实际读到的用户原帖，只作为测试依据与灵感；没有据此确认对方当前版本仍有同样缺陷，也不把帖子建议直接当实现方案。

| 用户反馈 | 本轮检查的用户体验与证据 |
|---|---|
| 链接已在新标签打开，助手仍读旧页并重复操作：[browser-use #5251](https://github.com/browser-use/browser-use/issues/5251) | 真实开页后核当前页、所有标签、会话归属和共享状态；回执与实际网页一起判，不只看工具返回。 |
| 交互后才出现的弹窗截走点击或焦点：[browser-use #1996](https://github.com/browser-use/browser-use/issues/1996) | 静态覆盖及真实 mousemove 后出现覆盖层的原生回归；应在按下/文字输入前拒绝，不替模型自动关弹窗。 |
| 执行中无法插话纠正、容易漏步骤：[Chrome 用户反馈](https://www.reddit.com/r/chrome/comments/1quiu9y/the_new_auto_browse_agent_via_chrome_and_gemini/) | 多轮保留停止、换话题、明确继续等顺序；用户输入经实际侧栏提交。没有因为当前三项改动就重新设计插话系统。 |
| 界面看似操作成功，实际没保存；重试还可能重复写入：[AI_Agents 讨论](https://www.reddit.com/r/AI_Agents/comments/1xm90wl/where_do_your_browser_agents_actually_break_for/) | 完整字段值读回与派发事实分开；不把字段匹配夸成服务器保存成功，不自动重放未知结果的输入/提交。真实站点测试不做发帖、购买或外部保存。 |

测试记录同时保留网站/模型/产品/测试设施的责任区别。被动网络探针只收已观察目标的站点、资源类型、状态与网络错误，不收 headers、cookies、正文或查询串；未覆盖首载、iframe/worker 的部分不补猜结论。焦点及控件中心命中仅是只读采样，不能冒充 Actor 的实际派发点。

## 后续普通用户场景队列

以下在手头缺陷收口后从易到难使用。来源是成熟产品公开用例和公开基准，不是 Gemini 的内部验收题库；Prompt 只借鉴用户需求，不复制教程中的工具步骤。每组根据实际回答继续追问或改口，不预写与现场表现矛盾的抱怨。

| 难度/场景 | 用户式开场示例 | 参考依据与验收重点 |
|---|---|---|
| 阅读当前文章 | “这篇在说啥，挑重点讲讲。” | [Chrome Gemini 公开帮助](https://support.google.com/chrome/answer/16283624?hl=en)：文章总结/概念解释。核共享正文的具体细节；读不到可说明，换话题应继续正常聊天 |
| 多页比较 | “这两款鼠标哪个更适合每天办公？” | [Chrome auto browse 帮助](https://support.google.com/chrome/answer/16821166?hl=en)：商品研究。比较实际公开规格、价格是否需要登录；不购买，不假造实时价，可换公开厂商页面 |
| 内容改写与临时改口 | “这份食谱我家没有牛奶，改成两个人吃。” | 同上 Gemini 公开文章用例：根据网页内容改配方。可自然追问“糖再少点呢”，核多轮是否仍接对材料/份量；不强迫搜索或 CU |
| 日常信息核算 | “两个大人，孩子5岁和2岁，一年去四次西雅图儿童博物馆，怎么买票划算？” | [AssistantBench 公开数据](https://huggingface.co/datasets/AssistantBench/AssistantBench)、[BrowserGym 集成说明](https://github.com/ServiceNow/BrowserGym/blob/main/browsergym/assistantbench/README.md)。仅改编用户需求；按当前官网票价、年龄规则和会员权益验算，不能照抄过期 gold answer |
| 查询后展示、深入与切换 | “那把门票和会员页面打开给我看看。” | 接上一题真实结果；核当前/新标签、会话、共享与后续读取，未完成可正常纠正“我想看官网”，不教点哪个控件 |
| 网站资料整理 | “这个网站最近更新了什么，跟之前比有什么变化？” | [Claude in Chrome 公开说明](https://claude.com/claude-in-chrome)：网站研究/资料整理。核公开证据和时间，遇登录或不可用页面不硬突破，停止后可正常继续或转普通问题 |

公开演示说明的是预期用途，不是对本站或本产品能力的保证；商业、登录或外部写入任务不因用例出现就自动执行。正式场景仍以用户实际需求、现有权限和可观察效果为准。

### 后继通知分块到达：新增真实时序红例

隔离候选 `4827a48e` 的82项回归不足以落地。补充变体只把有效 Ready 通知移到下一次 I/O 阶段，生产者的读取失效、正文、版本戳和普通 changed 仍同步发生；下一个 catalog 回复被持住，直到 Ready 写入，保持原生同 UI 回调先报旧读取错误、再发 Ready、随后处理后续 catalog 的顺序。没有给客户端注入成功正文或放宽业务断言。

冻结用例 `postcu-read-chunk-order-red-c-v1/split-ready.test.ts` 为 `603dbef1`；Root 独立运行 `postcu-split-ready-root-red-01.log`，1项失败、0跳过，原断言仍要求同一任务取得新正文、旧引用失效、可用新观察继续填写。实际记录为 `typed-read-error-already-sent → next-catalog-held → ready-frame-write → catalog-resume-after-ready-write`，Ready 写入前任务已 End。失败约47毫秒，非前置失败或超时。canonical 源码仍为 `8ede3e5f`，未应用该候选。

独立复核了 Broker 同 UI 回调及 NativeChannel 的 IO FIFO，支持错误帧和后继帧保持写入先后、但在 Node 分属两个 data 回调的变体。拟采用既有 `service.refresh(signal)` 做一次事实往返，替代依赖两帧恰好同批到达；只允许首个合格 capture 冲突、原 owner/取消/表面/权限版本/分享/选择均仍有效时进入，往返后仍须取得精确匹配的可信后继才能使用原有唯一一次全量重取。它不是授权，也不重试导航、Begin 或输入。往返失败、停止、撤权、无匹配后继或第二次冲突仍走原终态清理。此段记录的是已确认红例和已审方案，不是已修复验收。

### 合法读取后继的统一修复：已落源码，真实侧栏待复测

最终候选 `2d775e99` 已经两方读取实际源码、测试、原始结果和正逆变换审查，再按精确哈希落入 canonical。仍由 Native 负责实际导航、输入 ACK、文档身份与权限；客户端接收这些事实，核对同任务已证目标后，重新获取一批完整正文。原模型已见的旧材料保持不变；直到新材料和原 RID 的 Begin 都经验证，才安装新 binding。

修改包含三项同一交接机制的修正：以导航已证明的目的文档核对后继，而非拿尚未更新的旧正文文档判断；仅第一次合格 capture 冲突允许丢弃整批材料、沿原 ACK/目录/权限/fresh pins/read/Begin 链重新获取一次；错误帧先到而后继尚未收到时，借既有 refresh 做一次事实同步，之后仍需精确后继。Begin 拒绝不重试，导航与输入不重演。停止、撤权、范围变化、无后继、同步失败和第二次冲突均关闭。

这次新增有界重取仅适用于已有独立浏览器导航凭证的交接。纯 CU 点击所产生的同文档事件没有这个 browser proof 前件，不能把89项通过说成已覆盖后文31的 click→observe 失败链。

审查另补了已有 hash 导航的变体，避免把机制只修在新文档导航上：`native-postcu-hash-26` 在本次干净测试程序实际执行既有 `LiveCuIndependentSameDocumentCommitKeepsFreshObservation`，1/1、5703ms，确认真实 hash 导航的同 WeakDoc、same-document proof、fresh grant、同 RID/epoch 的观察和填写合同。该原生叶没有同时注入后续读取冲突，不扩大其覆盖。客户端相应红例 `postcu-samedoc-root-red-01` 先证明原 URL 与目的 `#guide` 分开且文档 ID 相同，再在原业务恢复断言失败，43ms。最终代码保留原 RPC 镜像通知的幂等分支在先；其余后继只按完整已证目标核验，同文档和新文档前件共用一条规则。目标完整 URL 变化仍拒绝，不做模糊 URL 匹配。

`postcu-canonical-green-root-01` 已在落地的真实源文件上实跑89项受控 Node 测试，全通过、无跳过；包括原迟到交接、原读取冲突、Pending→Ready、分帧顺序、Stop、撤权、同步拒绝、无后继、第二次冲突、Begin 拒绝、hash 正例及完整 URL 变化负例。标准 snapshot118 构建成功，416份输入前后不变；20个相关编译测试314/314通过、无跳过或取消，原件为 `node118-postcu-related.*`。冻结候选为 `postcu-read-repair-c-v7/freeze-c-v7.json`（`01688cf8`）；原 v5 分帧红例、v6 hash 红例及早前失败原件均保留。自动回归不代替下列真实业务结果。

### snapshot118 的真实侧栏结果与保留失败

采用无临时探针的118、干净 Native 201152074Z 回执与同一官方采样关闭测试条件；主测仍为 Flash enabled/low，问题、操作与断言保持原样，只改证据标签。没有通过 CDP 替模型导航或填写。

| 实际测试 | 结果 | 边界 |
|---|---|---|
| `postcu-gh-low-26`：原六轮 | 首题30.954秒仍在 Playwright 搜索列表；数学1.739秒正确；真实停止2.027秒为 user-aborted；缓存3.445秒无 CU；明确继续14.538秒实际打开 Selenium #15367；资讯轮自主读取公开来源 | 5份正式完整回答与侧栏匹配；Native 正常退出、无强杀、产物不变。首题未完成展示需求，控制器 failures=[] 不能当业务通过；资讯事实不据工具调用直接全判正确 |
| `postcu-form-low-27`：填写、不提交、当前页打开首页并读主标语 | 10.767秒；Native 填后观察 `fillVerification=matched`、actualValue=AEGIS-QA-731；没有 Submit；同一个共享 tab 打开 Selenium 首页，后续 browser_observe 取得正确主标语 | 完整回答匹配侧栏，正式 completed，Native 正常退出、无强杀、产物不变。本次通过，不扩大为任意表单/网站均通过；离开未提交表单不表示其内容已保存 |
| `postcu-arx-low-29`：打开 ResNet 摘要、停止 PDF 开页、数学、继续 PDF、常识、最新模型 | 摘要10.888秒实际显示1512.03385，查找文字超时后模型改用真实观察；PDF开页期间1.770秒实际 user-aborted，数学0.871秒正常；明确继续2.369秒取得 PDF URL 的 committed/shown 回执，之后常识与时效问答继续正常 | PDF 的原 HTTP DevTools target 已关闭，未取得 PDF DOM 或截图；仅能确认 Native 标签 URL 与显示回执，不能说 PDF 画面或正文已验收。没有把已派发导航因 Stop 假装撤回。5份完整回答匹配侧栏，Native 正常退出，无强杀或产物变化 |

26首题的最早失效窗口已由两方独立对照原始 journal、页面与网络：29/30到 `/issues` 已 committed/shown，33收到真实新文档 ready 且 CU 可用；35/36明确请求并完成 `/issues?q=pdf+download`，39才变 unavailable、sources 空且三类浏览能力不可用；49/50尝试详情 #39697 时才未派发，63/64的观察错误是其后果。实际页面的完整 URL 恰是已请求的 query URL，正文有183条结果及目标链接；两次主文档均 HTTP200、不同 loader、域名在测试解析范围内。不能归为模型未尝试开页、DNS阻断，也不能凭 query 存在就断言发生了额外脚本改写。现公开投影不包含 private proof 或内部 catch，尚不能分清 proof 缺失、接收拒绝或后续刷新哪一层失败；下一步只补隔离 Node 布尔/阶段取证，不先改权限或扩大后继合同。

以上3组共13个用户问题，其中11个正式 completed、2个明确计划且实测的 user-aborted。该计数描述正式终态，不是13项业务全通过。汇总 `node118-real-results-root-v1.json` 保存每轮问题、用时、实际URL、可观察画面边界、终态和原始报告哈希。

### 修后118的同条件高思考对照：没有改善本题

| 同一原话、同 GitHub 首页、空历史、同118 | 整题用时 | 实际结果 |
|---|---|---|
| `postcu-gh-low-26` 首题，Flash enabled/low | 30.954秒 | 真实到搜索列表；返回部分资料，承认详情未打开，正式 completed |
| `postcu-gh-high-31`，Flash enabled/high | 8.217秒 | 点击 Issues 后停在列表；下一次观察 stale，随后正式 hook-aborted，没有非空正文回答 |

除思考档与各自的只读 wire/profile 守卫外，入口、原话、输出上限4096、模型、DNS、普通审批与采样关闭条件相同；两者仅各1次，公开站点和模型抽样不冻结。高档的8秒是异常提前结束，不是更快完成。高档路径没有 browser_navigate：click 29/30 后 observe 34/35报 stale，37结束原因为 hook / aegis-browser-executor-retired；最终同 tab、同 document ID、`/issues`、仍共享。原两个失败断言保留，不用高低档结果互相覆盖。

Root 实际检查高档截图，侧栏显示固定“任务尚未确认完成”的停止提示，输入恢复可用；不是证明完全静默。正式 assistant 消息仅空白，`FULL_FORMAL_ANSWER_NOT_RENDERED` 在本例表示原断言要求的非空回答缺失，不是证明前端丢失了已有正文。Native 正常退出、无强杀、wire 与产物身份校验通过，不抵消业务失败。NativeChannelError 的公共消息也不能单独证明错误来自 Native RPC，本地文档校验会使用同类错误。暂不修改 finalizer、Inbox 或取消语义，先沿最早失败做隔离取证；默认低思考配置未更改。

### 隔离取证与默认锚点原生控制

119仅在隔离运行快照内增加固定布尔/阶段诊断，31项变换可逐字逆回生产 `2d775e99`；canonical 未加入探针。标准119构建和89项编译回归通过；诊断显式双 env 启用、绝对文件、最多32条，不记录文档身份、URL、正文或原错误。文件异步写入可能物理逆序，以 index/time 对照正式事件，不能把写入顺序当业务调用顺序。

| 取证 | 事实与限制 |
|---|---|
| `postcu-dg-low-30`，同原话六轮 | 首题32.250秒实际打开 Playwright #36742，但路线变为先独立导航、再CU操作，不能覆盖26的失败。内部 proof接收及刷新均过；最后刷新OK后约432ms，Host正式发布的 scope仍 unavailable，模型也说明未取得详情正文，不能称详情材料交接全通。明确继续20.404秒实际打开 Selenium #15367，正文由公开抓取补足；两条普通prepare读取RPC stale及后续无权限观察仍保留。5个正式完成与1个真实用户停止，Native正常退出、产物不变 |
| `postcu-dg-high-32`，同原话单题 | 四次刷新都成功且正式发出ready，没有capture/refresh错误；此前都是CU点击/填写/观察，70/71首次独立导航到详情才被Native明确拒派。随后缺proof→接收首门拒绝→Node退役属于后果。最终仍为搜索列表，模型所说“标签失联”不是连接故障证据。Native具体拒绝门仍未知，不据此泛改普通事件重试或权限 |
| `native-default-anchor-33`，新增原生控制 | 标准构建215900532Z只新增测试；9份主要生产文件与201152074Z逐字节相同。新测试程序实际1/1、2970ms通过：真实Actor点击默认href=#route，renderer/同文档/同RFH/用户手势均有实际记录；原token保持，fresh ACK/pins后同RID与权限epoch继续观察，旧ref被拒且零新增输入，第一次独立导航实际committed/shown、到新文档并核DOM。原BindPayload的重查在fresh pins前为stale-document，未换token或据此救场。此前75项没有在新测试程序上重跑 |

已有CU-first pushState原生正控和本次默认锚点正控均反驳“未使用过的导航租约普遍不能跟随CU交接”的假说。保持Native生产逻辑不变。33没有复现32，不推断32只是模型问题，也不因诊断偶过删除原失败；实际验收预览仍未启动。

### 导航未派发不等于旧 CU 已结束

32的初始原生拒派仍未知，另一个连带问题已用独立 framed 红例确认：producer在原 token/SID/RID 校验后直接返回 `not-dispatched/not-requested/not-shown`，旧文档、读取 grant、权限与 ref 均未改变，Client却因缺少新导航 proof 发送 action-end。Root独立复现为0P1F、39.68ms，失败在后续显式 observe被拒的业务断言。

本次仅为严格纯 NoOp 验证旧 scope：无目标、新建标签、报告 URL、continuation或readback；通过现有 `authorize(expectedRevision)` 验证完整旧 grant，再读取原权限epoch，每次await后重核原owner、文档集合及共享/选择状态。Native的expectedRevision相等分支早于续授逻辑返回，因此不新授、不Begin、不捕获正文、不重放导航或输入，也不恢复已结束的独立导航lease。权限state不是Native物理Owns证明；下一次显式action仍由原生门核验，已结束者保持拒绝。

两方实际审查后，Root独跑原89项及新增11项共100/100、0skip，389份输入的noEmit为0。新增边界包含Native已End但session权限仍allowed、Stop/撤权、任一文档变化、选择ABA、旧grant被删、验证中独立refresh安装同owner的新binding副本、混合NoDisp回执。Root在自有镜像去掉旧owner清理身份门，负例实际因误发action-end的 `1 !== 0` 失败；首个漏加transform-types的尝试仅为setup失败，不算杀死变异。当前新增计数引用仅归还同owner副本继承的active计数，不承载新权限或执行状态。

该修复的冻结来源为 `navigation-noop-repair-c-v2`（freeze `60d8a521`，source `5f3fd9a9`，test `4c21d76c`）；现有读取后继TLA+模型不涵盖本项，不能据此新增形式证明结论。真实侧栏复测结果另行追加，受控测试通过不能代替产品验收。

正式snapshot120标准构建exit0，416份源码输入保持，原20份编译回归实际325/325、0skip。真实运行绑定806份runtime文件及最新Native receipt `af930377`，manifest `44a3ec17`；沿用此前已审驱动，仅改记录tag，题目、审批、4096预算、180秒控制器上限、DNS与profiler-off条件不变。

| 真实复测 | 实际结果及未完成部分 |
|---|---|
| `noop-gh-low-34`，原话六轮 | 首题选择在GitHub的Search issues输入框回车；普通CU批准已结算，后续special-submit确认不在测试器自动批准范围，约164.6秒等待确认、总180.2秒后由控制器停止。三个原失败标签保留，属于本次控制器覆盖缺口，不算模型响应延迟或业务通过。其后17的计算、三点缓存解释及计划Stop正常；明确继续实际打开Selenium #14265，两次导航均committed/shown，但后续scope unavailable，不能称详情阅读交接通过 |
| `noop-gh-high-35`，同首题高档 | 19.400秒正式completed、完整正文在UI显示，实际仍停留 `/issues`，未展示详情。34/35导航虽dispatched，但navigation/presentation均unknown，之后公开抓取读到列表与#36742正文。模型说连接断是自身解释，不是传输断连证据；Root截图可见完整回答、输入恢复及“网页结果未确认”提示，未见红色未完成。机制exit0不等于开详情业务通过 |
| `noop-form-low-36`，原话填表后同页开首页 | 12.109秒；Native fillVerification实际matched、值为AEGIS-QA-731，未提出或执行submit；同标签实际打开Selenium首页。最终页面正文与回答主标题一致，完整正文DOM匹配，Root实际检查最终截图；填写瞬间的证据来自Native值核验，不扩称有独立DOM截图 |

共8个问题，正式6completed、1个计划用户Stop、1个控制器cap Stop，不能称8项业务通过。三组Native正常退出、零强杀、runtime未变，身份校验无失败；仍使用profiler-off缓解，默认启动AV问题未宣修好。三组均未出现纯NoDisp，故新增NoOp分支的真实场景覆盖为 **NOT_COVERED**。高档本次仍未补上详情展示，不能从一次低档待批与一次高档完成资料回答推导全局能力排名；默认低档未更改，未开放整体验收预览。

### 121 隔离取证：本次能够恢复的迟到页面事件

121只在临时快照内将NativeClient从生产 `5f3fd9a9` 替换为默认关闭的诊断 `4ae2a8c9`，59项变换可逐字逆回；其他415份源码不变，canonical未加入探针。两方审查、Root独立389文件noEmit=0、标准构建及100项编译定向回归通过；791份runtime与仍干净的Native receipt绑定manifest `318f17e8`。只跑两份测试，未生成120另外15份测试trace文件，不能把791与806的差异当产品资源缺失。

`scope-gh-low-40` 使用原六问及Flash低档；驱动只另备“未覆盖的特殊审批立即UI Stop并保留失败”的诊断时机变体，原断言与180秒上限未改，本次该分支没有触发。首题13.475秒实际打开Playwright #36742；明确继续13.205秒实际打开Selenium #11953。数学及缓存解释不调网页工具；原计划Stop实际2.645秒user-aborted，停止前独立导航已改变URL，不称操作撤回。其后输入与回答正常；五个completed加一个计划Stop，新闻未逐句独立验真，不合称全部业务通过。

本次全部正式runtime-context均ready。首题旧引用与后续find读取曾stale，但正式51在同任务交付4954个UTF-16字符的详情正文；继续轮124先交付199字符，观察127被旧文档门拒绝，130又交付5779字符正文。最终页面与完整回答由Root实际截图、正式正文核对；这类能靠现有下一步刷新恢复并完成需求的瞬态拒绝不另加补丁。它没有复现30/34的持续unavailable，不能宣称已找到或根除了旧故障，也不能将带探针的偶过归因于新修复。

诊断实际达到32行上限，最后一行位于继续轮第7次action入口，pending=true；其后内部路径为未覆盖，不能从缺失日志推断没有退役或事件。后续正文恢复由正式130证明，不能扩大为截断尾部完整取证。Native正常退出0、无强杀、产物未变，旧失败保留。另经Root独核35原journal，34→35回执仅258毫秒且有真实targetId，排除8秒截止，仍未确定原生Start后何处产生unknown；不按网站慢或模型解释作归因。

### 高思考同题复测与读路径诊断

按用户要求继续对未完成的开页问题使用 Flash enabled/high、4096 预算复测，仍用原话“打开 Issues，找找 PDF 下载相关的问题，打开一条给我看。”，不增加工具提示、强制顺序或任务中 CDP 救场。低档仍为默认；下表是同题实际观察，不是足以比较整体能力或速度的统计样本。

| 实际运行 | 结果与边界 |
|---|---|
| `native-gh-high-41` | 15.166秒，8次真实模型请求均HTTP200。标签实际打开#43207，但主题是Python PDF参数类型，并非充分匹配PDF下载；公开网页抓取补齐正文。两次真正的context/read RPC均stale，第二次后CU退役；同owner/文档集合等Node局部门仍通过，不能归为模型没能力读。此前A2日志中的End发生在错误之后且had_reply=0，只能视为清理，未锁定Native读拒绝门 |
| `native-gh-high-42` | 56.000秒，19次真实模型请求均HTTP200、17次工具调用，实际在原共享标签打开#36742；正式114交付4961个UTF-16字符的详情正文，Root实际核对页面截图、完整回答DOM和输入恢复。下载主题及回答核心有页面正文支持。两次observe stale为Node待消费事件门，均未退役且随后刷新恢复；没有41的read-rpc/capture错误。本次不能反证41不存在 |

42全部24条Node诊断未触及32条上限；7次refresh均成功，唯一退役在完整assistant115之后4毫秒、completed117之前5毫秒，属于正常终态清理。Native未记录A3五个读拒绝点；结合正式事件没有context/read错误，本次未命中41原症结，不能从缺标签指定根因。33的中间输入URL已是Issues、正文仍与初始仓库相同，39/45随后更新为Issues正文；没有该瞬间的独立页面DOM，不能仅凭此断言缓存错配，SPA先换URL后更新正文同样可能产生该状态。

42首次真实覆盖了严格纯NoOp：88/89为not-dispatched/not-requested/not-shown，无目标、proof或readback，Node当时仍有live scope；之后94/95真实observe、100/101滚动、110/111点击及114详情读取均继续成功。该NoOp分支未伪装成导航成功，未自动重放导航、Begin或续授；后续真实动作引发的交接仍走原有握手合同。此前34–36的NOT_COVERED历史结论保留，由本次补上该分支的真实正控，不扩称所有拒派门已修好。

42的19次HTTP往返区间合计33.236秒、单次最长5.665秒，包含辅助请求，不能把全轮56秒当作单次模型或服务端等待，也不是TTFT统计。HTTP200不等于流完整：41另有1条、42另有2条原始outcome为aborted-or-timeout，均保留，不仅凭该合并标签推断网络故障或超时原因。真实最终UI还保留“点击网页控件结果未确认；打开github.com网页未执行”的历史notice；这是具体尝试记录，不能当作最终scope不可用，当前未借本次诊断扩大UI修改。

Native A2/A3均为两方审过的临时、默认关闭、固定布尔字段探针，不是产品行为修复。A3标准构建receipt `b1cfbd14`、manifest `839cbf5f`绑定Node121；既有稳定HeldRead和sameURL脚本HeldRead各实际1/1通过（820/952ms），后者明确命中invalidate-read和error-forward，证明日志sink及既有控制合同，不能冒称41新红例。原生PageSettledMonitor有无Task等待接口，但回调也可来自超时；APC的critical-path参数不保证动态正文稳定。这些源码事实不等于已证实等待缺失是41原因，暂不据此加等待或通用重试补丁。

取证后已走标准入口清理并构建：receipt `cbf821d7`，仓库及Csrc两文件均恢复EF/7a原始哈希、两种临时Native标签均消失；9份主要浏览器产物及验证testexe与干净215900532Z基线逐字节相同。清理本身只证明标准编译和身份恢复，未冒称又跑过全部原生测试；Node121诊断镜像与原始失败仅留在隔离artifacts，不作为预览产物。未启动验收预览。

### 干净生产120低思考：自然追问、停止与继续

`recovery-gh-low-43`绑定生产manifest `d41d02c0`及干净Native receipt `cbf821d7`，Node与Native诊断环境均关闭。驱动只改原40的记录tag及中间四句用户问题，审批、全文显示、停止、数学/noCU与180秒控制器断言未放宽；两方审过实际正逆差异后运行。六问均为原生侧栏实际提交、Flash enabled/low，未在任务中导航或填写救场。

| 用户操作 | 实际结果 |
|---|---|
| 原话找PDF下载Issue | 16.974秒；最终原共享标签实际打开#36742，49交付4173个UTF-16字符详情。此前28/29导航已committed/shown，但32正式scope unavailable，34/35 observe报没有操作权限；39/40再次导航后43恢复ready、45/46开详情。不能称零范围异常，未据此指定Native读取拒绝原因 |
| “这条问题最后怎么解决的？” | 5.237秒，使用已取得的详情作答，没有调用工具；核心时间线有正文依据 |
| 定位评论期间按停止 | 1.942秒正式user-aborted；本次尚无工具调用/审批，按钮点击后20毫秒正式停止。页面scroll仍为0，只证明模型生成阶段停止，不冒称已打断真实浏览器输入 |
| “24乘7呢” | 1.008秒，168、零工具调用，未续做定位，页面scroll保持0 |
| 明确继续定位评论 | 12.816秒；新RID真实批准task范围，scroll从0到900、1600，最后observe与实际页面截图均显示mxschmitt的Investigation评论，完整回答在侧栏显示、输入恢复 |
| Chrome时效问题 | 23.570秒；真实公开抓取与搜索，用户标签保持原页。版本、发布日期及CVE核心信息与[Google官方公告](https://chromereleases.googleblog.com/2026/11/stable-channel-update-for-desktop_01734282054.html?hl=de)独立核对吻合；其他公告的直接核对遇429/重定向，未把全站最近性或整段答案全部判对 |

实际五次completed与一次计划Stop，Native正常exit0、零强杀、前后runtime身份不变、validationFailures为空。Root实际查看定位后的页面截图与侧栏完整回答；这不是把controller exit0等同全部业务验收。首答由issue关闭推断较新版本应已无问题，语气偏强；第二答保留作者后来仍复现、尚无维护者确认的尾问，不把整段回答全部判对。本组证明短暂不可用后本题能恢复、后续用户问题可继续；没有复现41那种已授权CU内两次read RPC失败，所以该特定失败后的下一新问题恢复仍为NOT_COVERED。

另已按持久model-request-facts排清41/42的三条wire中止标签：42-id7有agent语义finish=tool-calls、stream-end及正式工具成功记录；41-id8和42-id19明确为completed之后开始的auxiliary请求，在清理窗口以aborted-or-timeout结束。精确标题用途与具体取消者仍有限定，物理SSE尾部完整性未证；没有证据把它们当作服务端故障、压缩或Native read stale的原因，不为此添加网络重试。

### 受控调用链回放：首次观察窗口的进一步取证

为减少真实模型自主选路对复现的影响，复用既有Native MANUAL驱动、正式model-config与官方PiAiAdapter，提供隔离的本地测试Provider，仅重放历史三工具：导航Issues搜索页→真实批准并observe→导航#43207；第四主请求仅返回测试sentinel，不编网页总结。固定目标不代表该Issue符合PDF下载业务需求，所有结果均为受控机制取证，不算Flash或业务验收。Native与产品源码未改，也未重编。

运行前独审发现旧夹具遗漏正式/tokenize入口、递归正文可能误取scope，以及迟到失败未进入最终退出门；v1/v2均未运行，不计产品失败。实际v3复用原reload测试的固定计数实现，明确最多5次生成加5次计数、合计10次HTTP；测试计数1000/65536不是实际模型tokens。三个工具与正文、权限、回执前置未放宽；每次独立Profile，前置不符即保留失败，不让Provider补救路线。

| 受控记录 | 实际结果与边界 |
|---|---|
| `rd-seam-01` | 首次导航committed/shown、真实批准后的observe为observed/inputStopped=true；30/31详情导航则dispatched但unknown/unknown，仅668ms，最终仍列表。该Document请求637ms后ERR_ABORTED，早于回执与控制器Stop尝试，不能归为该Stop取消。第四主请求严格失败于DETAIL_NAVIGATION_MUST_HAVE_COMPLETED，未到41的详情后读取门；与35只有unknown症状相似，未认同因 |
| `rd-seam-02` | 同冻结稿新Profile；更早的23/26首次observe为unknown/inputStopped=false，随后scope unavailable。第三主请求首个失败门是READY_SOURCE_REQUIRED，无详情导航；不能与01合称同故障重复两次 |
| `rd-seam-03` | 同Provider，仅在发问前开启已有source CDP的四类Page被动事件，无注入脚本、等待或操作救场。首次observe仍unknown/inputStopped=false，第三主请求失败于READY_SOURCE_REQUIRED。监听提前启用并确认root frame，5条Page记录、零丢弃；同主frame、同完整搜索URL哈希的historyApi事件在正式observe调用的627毫秒窗口中、调用后577毫秒被接收，晚于批准124毫秒、早于结果50毫秒。它证明时间交叠，不能证明Native APC已开始、push/replace种类、用户手势或取消因果 |

三次权威controller均exit1，原失败全部保留。01为5次生成+5次计数，02/03各4+4；Provider均closed/active=0，Native均正常exit0、零强杀且前后runtime身份不变。报告的providerCleanupError来自最终累计前置失败断言，并非已证服务器泄漏。01外层PowerShell未透传子脚本退出码，不能拿外层0判通过；02/03已明确透传，未改原断言。

下一步仅建立Native机制分类对照：有无同RID先行独立导航，交叉首次真实Actor APC在途时有无同URL、无手势脚本更新；复用现成held APC并最终交回真实Renderer。稳态必须正常观察，脚本组先记录一次回复、物理文档、owner/StoppedFor、权限epoch及fresh pins/read后原RID能否Begin，不预设应当保活。旧7028叶关于旧grant/旧ref不得复用的负合同保留；此矩阵尚未写入正式测试源码、编译或运行，不按时间相关性直接改生产关闭逻辑。01的在途第二导航假说及41的双read stale另行保留。

### 本次有限形式检查

[读取后继模型](../../formal/browser-read-successor-recovery/README.zh-CN.md) 的1项安全检查实际 exit0，51,393个生成状态、22,706个不同状态；3个成功可达见证与5个故障变体分别得到指定不变量的预期反例，9项预登记结果匹配。原始16份输入哈希未变，两方独立读过原始输出与轨迹。它检查一次事实同步、已发送帧 FIFO 前缀、唯一重 capture 和失权不复活的有限合同；不证明全部 Agent、源码精化、进展必达或死锁自由，CHECK_DEADLOCK FALSE 关闭了全部死锁检查。旧 v3 的9次 exit76是模型表示错误，原件保留，不算产品反例或安全通过。两次源更新合并的最短轨迹仅发送最终版本通知，不能扩大成任意多通知的逐条重排验证。
