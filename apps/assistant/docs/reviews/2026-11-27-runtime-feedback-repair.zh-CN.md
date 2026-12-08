# 11-27 运行表现、上下文与任务新页：逐项取证和修复

最新状态：架构审查中的五项确认缺陷及正文流式标题问题已窄修；后续AR-06/07停止时新页交接及AR-08当前页独立导航/同源续接也已完成本轮分层回归。最终39相关221/221、Native17＋同文档1项、两模型同源4轮和current/new/Stop六组16轮已独审；明确arXiv网址各4门及最后原件也已独核。Gemma空白页自然题重测仍1/4，歧义和测试网络限制另列；不宣布整个Agent验收。详[11-28交接审查](2026-11-28-navigation-handoff-repair-plan.zh-CN.md)。用户预览与试用包未更新，历史红例保留。

本记录继承原反馈台账，单独收敛本轮新增问题。先核正式日志、所用配置及安装的 DSH rc.1 源码，再实施窄修；旧阶段通过不覆盖新缺陷。用户先要求只调研，随后明确授权对照日志逐项修复。期间的执行过程需求有调整，以本表最后版本为准。

## 问题与处置表

| ID | 用户看到的问题 / 最终需求 | 已确认原因或证据边界 | 本批处置与当前状态 |
| --- | --- | --- | --- |
| R01 | 3125 tok/s 是否算错；17:27 用户明确要求换回 tok/s | 25 输出 token 在 DSH 记录的8ms输出窗口内集中到达；数学商为3125，但不是推理引擎速度。此前等了约2.6s。 | 恢复DSH原生配对 `decodeTokens/decodeMs`，不混入样本范围不同的TTFT、不封顶美化。按用户最新要求，三个悬浮仅写“输出速度”“缓存命中率”“上下文占用”。官方构建、统计回归及实际隔离Native双模型显示已核，仍不将接收参考速率当服务端推理速度。 |
| R02 | 统计条风格、居中、圆环不对 | 旧轨道自身只有270度，且布局未按DSH参考对齐。 | DSH rc.1图标、完整轨道/独立进度弧和居中布局；DOM/CSS回归及context-native1/2实际截图已取得，后者显示平均首响1.3秒/3%。 |
| R03 | 一次对话68%、随后100% | 68%来自22146/32768；100%实际是44279/32768=135.13%封顶。分母是本产品/预览写入的预算，不是服务声明容量。 | 精确官方云详情补容量；预览已用官方save更新两项已核预算。最新发现24/25取得详情，一项空架构仍未确认；旧显式条目不偷偷覆盖。 |
| R04 | 明明正文完整却说上下文不足、回答未完成 | 第三轮上游HTTP200、原始stopReason=stop、5366字符文本块已关闭；本地pi-ai按44279>32768改判overflow，官方turn/end因此真实error。 | 原失败SID在74974输入tokens、正确1M配置下真实DS已completed；双模型Native连续12轮正式completed且全文UI吻合。未删真实error或伪造完成。 |
| R05 | 为什么没有压缩 | 第三轮已有一次历史压缩成功；之后两次被产品active-turn保护拒绝，官方pre-step记录后继续。不是没有启用。 | 保留原问/授权/工具配对保护；不以删guard或加无限retry修复。安全边界另审，未标解决。 |
| R06 | 请求长时间没有可理解的状态 | 等待、思考、工具执行必须分开，不能按等待时间猜阶段。 | 复用现有taskProgress；真实DS采到25个思考状态样本，等待/工具阶段分别展示，不显示思考内容。不能据客户端状态推断上游排队原因。 |
| R07 | 波浪动效消失 | 波浪仍在；`processVisible`隐藏了整个global progress。 | 解除遮蔽；真实两模型均采到wave节点及answer-wave动画，搜索加放大镜；单帧/样式样本不等于动画连续流畅已人工验收。 |
| R08 | 操作列表太细、太长 | 最终需求：可简短逐项列出，最后收起；同阶段同类连续操作可合并。 | 保留平层动画/键盘；最多3个安全短名称+等。受控集合105/105；真实DS命中两组搜索/读取合并，Gemma未命中多项合并，不借另一模型结果覆盖。 |
| R09 | 每条不要写成功/失败 | 最终定稿：“正在xxx”→“xxx已完成”，表示步骤结束，不等于用户目标达成。 | 正式结果已返回时用完成文案；审批、结果未确认和缺回执不能捏造完成；真正需处理的异常仍走独立短提示。 |
| R10 | 不要重复网页资料已返回 | 当前清单把返回资料事件逐条显示。 | 过程合并为简短读取动作；保留原始回执、来源事实与阅读范围，不删证据。 |
| R11 | 用时显示分/秒/小时 | 现活跃提示只写总秒数，历史缺固定耗时。 | 取同turn正式start/end；两模型实际有工具轮的用时标题已逐项对齐日志；分/小时及缺边界由定向回归覆盖，不伪称真实运行一小时。 |
| R12 | 零来源失败不能静默 | 原失败去重假定展开清单总会显示失败；新简化清单不再满足此前提。 | 撤销该去重前提，复用既有短status/actionNotice；保留审批和未知副作用提醒，取消不冒充失败。 |
| R13 | 能建标签页，为什么不能展示论文 | 论文T4未发出开页调用便overflow。表单T5确实创建并观察tab-3；目录有activate，但无正式activate调用，随后overflow。 | 正确预算下双模型同源开页→激活→后续问答已真实成立；不把此样本称论文已打开。任意跨站论文仍受R17能力缺口限制。 |
| R14 | 当前对话开的新页变新会话 | Host ensure只继承user-link，排除assistant-task；旧测试甚至认可此旧规则。 | 消费Native创建时冻结的来源CID；受控模块73/73及旧规则双模型新页继承已验。新增自动共享见R19；不会增加CU操作权限，旧已绑定页面不自动迁移。 |
| R15 | 缓存42%/47%是不是算错 | 两截图用官方累计cacheRead/(uncached+read+write)可重建；不是最近一次请求比例。 | 9次请求system/tool schema hash相同，除一次压缩外其余7次转换只追加；未见反复改前缀。仍非HTTP wire/KV命中证明，保留正确累计口径。 |
| R16 | 改动多、怕牵连稳定性 | 本分支已有前几批未提交改动，不能混作本轮新增。 | 本批单独留红绿证据、文件哈希与独立审查；标准构建、受控测试、真实LLM、原生窗口分别记录，不发试用包。 |
| R17 | 空白页起步，找论文/攻略并直接展示或下载 | 当前纯blank/NTP的sources为空，开页/导航能力被Host及Native的共享HTTP/观察/同源合同挡住；正式T1–T4无browser工具、进入HTTP的T5才出现。 | 基础导航已实现并通过真实 Channel 入口；DS 从纯 NTP 搜索到 arXiv、保持原标签/SID和后续正文已验。Gemma 原题没有调用工具，诊断另开新页，仍未通过该业务。PDF/下载另验，不放松 HTML/操作授权。见本页最新复审。 |
| R18 | “帮我点开”本意当前标签，却另开新页 | 产品模型说明明确要求先open_tab并默认保留原页；已有navigate可复用，不应直接归因模型。 | 通用意图说明及独立导航默认 current 已实现；DS 真实 NTP 当前页导航成立，新页仅明确需求才是正确目标。Gemma 诊断仍主动 target:new，不称所有模型均遵从；该失败保留，不硬改显式工具参数追绿。 |
| R19 | 助手为任务打开的新页应自动共享，方便继续问 | 用户新增明确规则；此前实测原CID继承但shared=false。直接把assistant-task塞进ensure.autoShare会推进共享/权限版本并由Native结束正在跑的CU，不能这样改。 | 已按输入安全收尾一次接入共享；最终两模型均实际接入新页、下一问取得正文、手动撤回后不再送新正文。受控ACK/排队/CAS/上限及失败反馈通过。Gemma未覆盖子页在前台的撤回变体，见R20。 |
| R20 | 另开新页“给我看”，Gemma仍只创建/读取，没有前台展示 | 两轮真实同题均有新页及共享，但Gemma未调activate。最终决策前工具和展示说明确在输入，无预算/closing强制收尾证据；DS同条件完成。 | 新增导航直达 committed/shown，以及旧点击 unknown 后精确创建页一次展示均已真实命中；双模型明确新标签题实际前台、归属、共享与下一问正文成立。旧失败保留，Gemma 纯 NTP 原题仍失败，不能宣布复杂 CU 整体通过。 |
| R21 | 17:21/17:31真实论文任务：页面已另开，助手却收到未知并自行停止，新页未立即共享 | SID `701308e4-445d-440b-a61b-937301075a0d` T1 seq54→55、T4 seq106→107：点击回执unknown/inputStopped=false、没有createdTabId，随后正式aborted/`aegis-browser-executor-retired`。Native受控对照证实：子页先提交并跨源跳转时，可操作文档缓存丢失，创建元数据仍在却未被交接；不据此断言Google当时内部恰为此分支。 | 已分开创建事实与文档/操作权限：停止ACK后按精确SID/RID/live binding补创建元数据，复用官方一次无工具收尾及原共享队列。保原unknown、不重放、不恢复CU/正文权限。Native对照、23边界及3正式Host生命周期通过；迟回/手动共享/停止/插话围栏及混合confirmed清理已覆盖。真实跨站短链另核，不以同源七轮替代。 |
| R22 | 执行标题在下方、结束不自动收起、每行缺图标；执行中不要用时 | 真实33.957s轮次是aborted，旧规则只completed收起；单例progress被append到turn末端，每行只有textContent。第二轮又确认section内sticky不能覆盖正文，且顶部padding16px漏旧字。 | 标题位于所属 turn 上方并覆盖活动过程，终态用时/自动收起一次、图标和波浪保留。新增真实回归又抓到流式正文隐藏标题，已窄修并通过最终26的180项相关回归及双模型新页生成阶段实采；普通窗口与长滚动画面仍不冒称穷尽。 |
| R23 | 普通切换标签不应再次授权 | T6 seq137为专门的 `aegis.browser-activate-tab` 批准，独立于已有CU任务/会话授权。 | 已复用真实task/session CU许可，保Native prepare/consume challenge与文档/epoch/ACK校验；无授权事实即拒绝。关闭与提交仍另批。40项Host组合全部绿；实际DS成功激活无第二卡，G4没发activate不能借DS称其展示成功。 |
| R24 | 打开PDF后，继续任务说当前页读不到/操作不了 | T7 seq158为stale-document；T8当前tab2仍shared=true但readable=false。Native TabDocument明确不接纳非text/html，故共享与文档能力并非同一状态。 | 已确认HTML工具边界；具体PDF落点仍须与页面事实核对。不得将PDF当空页/未共享或反复操作失效控件；本批不冒称已支持PDF DOM。 |
| R25 | 自测中发现：后来已切换成功，界面仍显示“切换标签页结果未确认” | 新实际DS seq110是Host `HarnessError/observation-required`（本次未派发），seq115补观察、seq120真实applied/inputStopped/view.active均确认成功。前端把全部非只读isError归unknown并永久追加notice。 | 已按稳定错误身份区分未派发；只有同turn、同人类输入段、同完整命令及真实领域成功可结清其提示，保历史行。未知副作用始终保留，不被后来成功覆盖。原实际日志回放8/8、定向编译122项及后续相关244项通过；最新Native DS展示无残留提示，但没有重演这次同样的前置拒绝，故不借它单独证明恢复分支。 |
| R26 | 跨站新页已补证并共享，但“给我看”仍没切到前台 | 新双模型真实短链均为unknown后进入creation-only安全收尾，官方输入明确不再调用工具；B页确实hidden、原tab仍前台。这与R20工具仍可用但Gemma漏调activate不同，不能都归因模型。 | 已增加不重放旧点击的精确创建页一次展示；最终 DS 真实新页题自然命中，原 unknown 保留且页面前台/同SID/自动共享成立，Gemma 同题走新导航直达。不是恢复退役 CU，也不扩正文权限；旧红与其他未知操作边界保留。 |
| R27 | 执行过程自上而下流式追加，同批并行同类可合并一行 | 原record按正式call顺序；但合并额外要求settled相同，导致同批一项先返回时拆行、其余返回又合回。组标题还只看第一项state，会过早失去“正在”。 | 仅调整纯展示：连续同turn/step的同类搜索/读取保首key合并，结果反序不拆行；任一running则正在、全部回执到齐才已完成。新批尾部追加，不移动旧DOM。审批、写/CU、不同step/turn及缺安全名称仍分开；保逐项真实失败和unknown提醒。新9例先5红4对照，修后新旧20源例及标准编译相关154项通过。 |
| R29 / AR-06/07 | 停止或丢回执后，已创建的新页漏共享；Native ACK可能早于来源发布 | 正式Host两轮和真实Native重入分别有原红；工具回执不是创建事实唯一载体。 | 复用原finish/串行pins及Native starting收尾，增加明确创建者标记，保Stop与真正撤权区别、unknown不升级；26共享/153相关/6Native通过。真实两模型在唯一GET未回时点击Stop，各2/2：aborted:user、原unknown、原SID新页shared、下一问17/零工具/全文一致；不要求已停空白页可读，不冒NTP/普通窗口验收。 |
| R30 / AR-08 | 当前页同源链接经跨站重定向后仍未打开 | 两模型先observe再current命中旧CU优先。已由标准Actor trace核实重定向被Aegis精确网址PagePolicy判为actor_explicit_policy_block并Cancel；不是IP/localhost或企业管理员策略。现由原context/navigation v2确认停止旧输入再浏览，同源严格proof沿原fresh grant/观察续接，跨源不继承DOM操作权。 | 原两组各1/3保留。Native17＋同文档真实1项、39相关221/221、两模型同源4轮与最终current/new/Stop六组16轮均已独审；Host scope额外缺陷按37红→39绿且原测试不变关闭。明确公开URL两模型各4门通过；自然resnet仍1/4，未指定论文且PyTorch受测试DNS范围限制，不能替换分数或据此推产品回归。所列机制验证完成，不等于整个Agent/普通人工窗口验收。详见11-28主审；诊断COM teardown自然1单列，未算Native通过。 |
| R31 | 授权卡“会话内允许”蓝色，原“本次任务允许”改灰色“允许” | 原primary类同时被权限定位与视觉使用，直接交换会误变选择器语义。 | 视觉强调另用一个CSS类，保原按钮/监听器/顺序/焦点与task/session范围；项目构建及真实编译组件画面已核。最终31的授权、完整App和继续处理三文件92/92、零取消/跳过；旧预览未替换。 |

新增 R28（已归因测试前提）：92项组合首轮1项旧红，26/27均复现。Native 标题 E 先于官方 Client 选择加载完成，服务端重连 gate 不能当 UI ready；原即时诊断仍 exit1，在同一 held reconnect 下527ms后正确提示和晚share所有权均核。只前移原有独立 loadingHidden 屏障，保原状态/草稿/SID/节点/恢复断言及超时；snapshot28 标准构建0，原单例1/1自然通过，未改产品。11月28日最终31同三文件整组92/92自然exit0，原失败不抹去；不与重叠回归重复计数。证据在 `approval-emphasis`，两名独审均核。

## 容量发现方案

DSH `llm.discoverModels`仍负责从同一配置端点读取模型目录，官方凭据服务负责密钥。本产品仅补官方目录缺失的可选元数据，不另造推理适配器。

只对精确 `https://ollama.com/v1` 的官方云端，用同一凭据访问其公开 `/api/show`，读取 `general.architecture` 对应的确切 `<architecture>.context_length`。官方说明云模型默认采用最大上下文；本地或代理可能配置较小窗口，不能照套。无模型名称匹配表，不猜输出上限。

同一发现截止/取消信号，最多32次补充请求、4并发，每响应256KiB并检查实际流长度，禁止重定向。补充资料失败不抹掉已经读取的模型ID目录；提示容量未确认。旧保存条目不自动覆盖，尤其不能仅因数值等于32768便判定它是默认值。

11-27 14:32:21–22 +08的只读API核验：`gemma4:31b`返回262144，`deepseek-v4.1-flash:1017`返回1048576；均HTTP200。原件仅留模型ID/架构/容量/能力，不包含密钥或原始请求正文，见仓库根 `.artifacts/feedback-research-20261127/ollama-cloud-capacity-probe.json`。

官方依据：[Ollama模型详情接口](https://docs.ollama.com/api-reference/show-model-details)、[上下文配置](https://docs.ollama.com/context-length)、[OpenAI兼容入口](https://docs.ollama.com/api/openai-compatibility)。

## 获取不到容量时：成熟产品的实际做法

11-27用户进一步询问“先请求，请求不到默认256K？”后，补查了官方资料。结论是：**有产品使用固定兜底，但没有所有服务都适合256K的通用规则；兜底是假设，不能当成服务已声明的容量。**

| 实现 / 官方依据 | 采用方式 | 对本项目的启示 |
| --- | --- | --- |
| [OpenCode当前模型文档](https://opencode.ai/docs/models/) | 目录、集成及配置合并；未知自定义模型默认200000上下文/32000输出，同时明确这是fallback assumption，无法自动确认是否准确，允许显式limit覆盖。vLLM发现使用服务的max_model_len。 | 不能照搬一个默认数值称“行业标准”；要保留来源和覆盖入口。 |
| [LiteLLM容量检查/故障恢复](https://docs.litellm.ai/docs/proxy/reliability) | 按实际deployment的model_info.max_input_tokens覆盖目录值，预检需显式启用；真实上游context错误有专门分类和有界备用路径。 | 同模型名在不同部署可能不同限额，不能跨代理借用型号最大值；工作预算与服务返回错误不能混为一谈。 |
| 本项目安装的DSH rc.1 discovery/materialization源码 | 已知provider目录有容量；自定义端点读listing的可选容量；条目→对应provider目录→provider default。schema通用defaultContextWindow=1000000不是一次真实探测。 | 优先复用原生元数据路径，不能把SDK兜底当真实检测；本批不升级SDK或修改其安装产物。 |
| [Ollama上下文文档](https://docs.ollama.com/context-length) | 云端默认模型最大容量；本地按显存默认4K/32K/256K，可被运行配置覆盖。 | `/api/show`的架构最大值只足以支持本批精确官方cloud方案，本地需核实际运行窗口。 |

本阶段采用有证据的顺序：同端点声明 → 同端点同模型已保存且经确认的容量 → 精确提供方/模型的可靠目录 → 明确配置预算。仍未知时不冒称真实上限，不统一改256K，不因一次连接失败把已有可信配置覆盖为默认值。后续若让任意自定义模型保留纯默认预算，必须明确其未知来源；不得把这个预算当成“上游刚拒绝了请求”的事实。

当前两个Ollama云模型不需要选兜底：已有直接元数据证据。先纠正这两个实际配置并复测，不以这次修复扩大为自动试探模型最大容量、自动跨服务换模型或大规模模型目录服务。

## 验证门槛

1. 原日志回放：三张统计截图数值与正式终态可重建；不能删错/造completed救场。
2. 容量发现：官方云正确值、代理/本地不套用、缺元数据/部分失败/超大响应、总请求限制、取消与截止、保存前无配置写入。
3. 过程UI：多次搜索/读取同类合并、跨阶段不混、正式完成仅自动收起一次、手动展开不被clock tick打断、思考只认真实增量、来源错误不被吞。
4. 会话边界：来源关闭/后来换会话、同URL独立页、较新绑定优先、失败重试、冷恢复、共享与授权不被扩大。
5. 标准构建后真实Gemma/Ollama DS连续问答→搜索→打开目标网页→展示→普通问答；明确记录SID、配置容量、正式结果和实际页面，不用“创建了任意tab”替代论文展示。
6. 独立审查后才准备新的预览/试用候选；本记录没有宣布整体验收通过。

## 当前原始证据

- 根 `.artifacts/session-statistics-20261127/stats-turn3-rca-a.json` 与 `diagnosis-and-repair-review-a.zh-CN.md`：统计、正文完成后归类、压缩时序。
- 根 `.artifacts/task-tab-binding-20261127/diagnosis-and-candidate-b.zh-CN.md`：逐seq开页/激活证据、会话窄修红绿与范围。
- 根 `.artifacts/feedback-research-20261127/`：视频抽帧及API容量回执；抽帧不覆盖全部91秒的执行中段，不能冒称完整视觉验收。
- 本轮源码直接运行Host统计测试遇到Cordis `FiberState`运行时导出差异；这是未走项目标准编译入口的测试驱动问题，保留失败，之后使用标准build产物验证，不改产品绕过。

## 14:52 上下文优先项实际进展

- 标准build首轮仅新增统计测试的ConnectionGeneration对象写成数字而报TS2322，改测试为官方`{id,host}`形状；第二轮标准入口自然exit0。原失败保留。
- 编译后7文件定向37/37，0失败/跳过/取消；包含Host详情阶段截止保目录、用户取消不采用、发现不写设置、网络错误与统计冷恢复。独立审查者已复核原log及5生产文件hash无漂移。
- 已确认只关闭本项目`visible-profile`预览的PID27676，正常关闭、无强杀；确认其Node子进程退出后才打开官方Host。通过`createModelSettings`正式save只更新已直接核实的两个云模型上下文。其余23模型、默认选择与凭据状态均核对未变，历史日志未改写。旧public模型配置留可回滚记录，密钥没有导出。
- 原失败SID不换会话，用真实Ollama DS再问“先不打开了，12减5等于几？”。3.833s正式completed，首输出约3.342s，算术正确，无工具调用。本次输入为74718未缓存+256缓存=74974 tokens，已经超过原32K；正式`request/context` seq171为1048576，原日志seq12的32768仍保留。
- 首版探针误按data.turn过滤`request/context`，该事件并无turn字段；原JSON未覆盖，后用同turn start/end的seq范围补相关记录，未为补数字再调用模型。
- 这验证了原长上下文会话在纠正配置后的普通问答恢复，**尚未验证原生侧栏论文导航/激活、全部复杂CU、当前任务工具数据膨胀时的安全压缩**。这次Host工具目录不同，也不能拿其缓存比例做旧请求的同条件性能结论。预览暂未重开、试用包未更新。

15:04补证：当前单Native TS差异经项目增量构建自然通过，receipt为根`.artifacts/build/assistant-dev-20261127T065814255Z/receipt.json`，未改其它Native生产实现。该receipt下真实Aegis Native模型设置全链路38.458s、1/1、exit0、无skip/forced、3924项运行身份无漂移。实际新建提供方→发现/批量保存→返回同SID→真实Gemma问答完成；官方上下文记录与统计tooltip为262144，截图居中显示“平均首响0.9秒 / 3%”。这不是R17空白导航或论文下载验收。

编译后过程集合首次105项中103过/2失败。两项旧oracle分别期待旧等待文案、把领域record.text当列表原文；源码与独立审查确认需求已更改。仅更新为精确新文案及实际点击展开后的独立query canary，保留所有领域state、复制/导出隔离、调用次数及UI错误断言。最终105/105，0skip/cancel，原红保留。没有靠删除业务断言过测。

## 容量详情的最后一次窄修与原生复核

收口时发现原架构字符串校验只允许字母、数字和下划线，错拒官方实际返回的`muse-spark`、`kimi-k2`、`minimax-m3`及`glm5.2`。全部9个未确认模型的只读详情均HTTP200，其中8项有非空架构/确切容量，1项架构为空。此字段仅作JSON对象的精确键，不是路径、URL或代码；继续往字符白名单加特例没有合理性。

独立事前复审后，仅改为有界非空字符串，使用`Object.hasOwn`读取架构及其确切容量键；不扫描任意后缀，不按模型名猜值，原端点/凭据/取消/请求预算/响应上限不变。永久红例8项中2项失败，分别复现真实容量丢失和受控原型字段被误取；修后8/8。原型负例仅证明防继承边界，不表示用户环境发生过污染。编译后上下文/统计/会话集合更新为39/39，0skip/cancel。

标准build04自然exit0后，用同一Native receipt在新临时Profile跑`context-native2`真实模型设置链路：40.805s、1/1、自然exit0、0skip/forced，3924份运行身份无漂移。实际发现25个模型，24个携带容量，`nemotron-3-ultra`因空架构保留未确认并给出提示；实际Gemma回答完成，统计为平均首响1.3秒/3%，配置预算262144。与build03的双模型连续回归分开记，后者不能替此新helper背书。

原件位于根`.artifacts/feedback-research-20261127/`中的`capacity-contract-red-01.log`、`capacity-contract-green-01.log`、`unconfirmed-capacity-probe-02.json`、`capacity-contract-review-a.zh-CN.md`，及根`.artifacts/model-discovery-dialog-20261127/context-native2/`。没有再做Native源码修改或重复Chromium构建。

## 双真实模型连续链路：实际通过与失败边界

使用build03、相同Native receipt、各自独立临时Profile和固定SID，Gemma/DS串行执行六轮：短问答→NASA搜索→填写但不提交→普通问答→明确在新标签打开同源阅读页并展示→普通问答。正式12/12 completed、全文与UI一致、表单实际值正确、POST=0；两个新增页实际在前台，原CID继承且shared=false。不是全程工具零错误：Gemma观察前置拒绝后重新观察成功，DS有两次NASA 429 blocked与一次抓取超时，最终答案明确仅依据搜索摘要。

DS实际命中两组同类操作合并，双方均有wave样本及正确用时标题；未强制触发压缩，也没有覆盖纯blank/NTP、任意网站或论文下载。完整原件、失败的驱动版本、时序和独立交叉审查见根`.artifacts/feedback-research-20261127/current-native-continuous-audit-b.zh-CN.md`及`round2-closeout-review-c.zh-CN.md`。

这组“新标签”题目本身明确要求新标签，**不能拿它验收用户随后补充的默认原页打开语义**。新增R18另行审查与复测，不修改原题或原结果。

## 用户补充：默认在当前标签点开

直接核对发现产品模型说明原本要求“先观察再open_tab”“默认保持用户标签”，仅在用户显式指定标签时提及navigate。这是产品输入设计偏差；现有`browser_navigate`及真实链接点击已能完成授权同源网页的原页跳转，不需要新建另一套导航执行器。

事前独审明确三种意图：要求点开/进入并展示→默认发问当前标签；明确要求新标签→另开；仅后台查找/核对→不替用户切走当前页。只修改模型说明与两只现有工具description，不放宽Native准入、共享、同源、文档/观察或权限。原自动search readback可创建后台资料页，但源码没有activate；后台研究页不能以切前台代替用户要求的原页打开。纯空白/跨站能力仍未实现，ADR-019中旧“首批只做前台新页”的方案按最新指令撤回。

原Host用例的“必须看到先open_tab”oracle按新用户要求改成明确三种语义，原工具可见性、搜索链接实际进入模型、来源限制和所有执行核对保留。标准build05后的正式Host红例精准在默认原页要求失败；窄修后build06正常退出，相关导航/目录场景通过。

扩展集合首次52项有一条非导航用例红，已单独查清：第一轮工具为`create_file/skill`，第二轮多出合法`read_history_source`，并非仅排序变化。该只读历史工具在本批之前的已提交实现里已存在，第一轮已提供节选后，第二轮按本SID历史条件准入；当前`pageRead/pageActions`仍false。旧oracle“每轮永久只有两工具”与既有历史读取合同冲突。隔离副本先以精确两轮白名单及无当前操作授权断言验证，随后在Native运行结束后迁移正式测试；未排序、删断言或任意放开额外工具。标准build07自然exit0，连同历史读取/压缩后冷恢复原有回归的6文件55/55、0skip/cancel；原51/52的红与RCA保留。此处没有产品修复。

真实当前页变体另跑，不改原显式新标签题。首版`cp-g4c1`正式动作已在原tab完成，但驱动没有取得导航前完整基线，且把侧栏保持输入焦点造成的`document.hasFocus=false`误当未展示；原红保留。后续用现有“全部标签”UI读取真实完整基线，不改变共享；前台判据为Native activeTabId、同原WebContents、正确URL及页面可见，焦点单独记录，原页数不增加和后续收据断言继续保留。不得把此驱动失败记成产品又新建页。

## 链接自身要求另开：真实对照与有据修复

普通同源链接`cp-g4c2/cp-dsc1`两模型各3轮通过；随后只将同一链接加`target=_blank`，问题仍是“点开阅读页给我看看”。Gemma在正式模型输入已包含`link_target_blank=true`及本fixture的确切同源地址、同时拥有navigate工具时，仍选择click并真实新建后台tab-2，当前tab-1保持原页；这是业务失败。DS同条件选择navigate，保持原tab，三轮通过。两组原红绿及官方surface回放保留，不能用普通链接成功关闭此缺口。

不能只教模型拿观察的text导航：Native已有`SafeObservationUrl`会去查询、片段和凭据，节点文本也会裁短，`truncated=false`不证明地址完整。复核后新增可选`link_url_complete`只读事实：仅最终实际输出text与原GURL.spec逐字相同才标true；脱敏与预算机制不变，不增加URL字符串、权限、IPC或点击执行器。Host校验/可见控件无损透传；当前页意图遇_blank时只可使用正向完整事实的同源地址或用户给出的确切地址导航，缺失/false不猜。

根逐行审查及C交叉审查后，官方Native增量仅同步观察实现/单元测试2个文件；另外两项已批准的Native只读输入hash保持不动。receipt为根`.artifacts/build/assistant-dev-20261127T082502386Z/receipt.json`，Chrome与focused目标自然exit0。新exe的Observation相关44/44自然exit0，包含新正负URL/预算及既有隐私用例；exe SHA657C91D32A1979ABF5B940CD0665E9FCB0AAA049CCD4FAF218416020B1C9EF33，前后相同。两个真实模型对新字段的最终效果另验，Native单测不替代模型行为。

## 助手新页自动共享：职责、时机和撤回

用户明确要求后，改为当前任务实际新建且有正式创建回执的页，在本轮网页输入安全停止后自动加入原对话共享。Native仍负责页面/输入停止事实，现有`binding.createdTabs`负责精确RID创建归属，service原队列及pins负责共享选择；无需该新页打开侧栏，不因此续开网页操作权限。

没有扩大`ensure.autoShare`，也没有在每次中途retire/readback时改共享：新`finishTaskSharing`仅在既有turn-stopping及旧RID交接点运行，等待真实inputStopped ACK后一次消费已有创建回执。bindPrompt捕获现有手动共享版本；任何本轮手动share/unshare都优先，刷新、重连、重复finish不补回。上限仍10页，不挤掉旧来源；失败/部分接入用可信固定事实接现有短提示，不改正式completed、不显示原始错误或内部JSON。

排队输入可能早于旧轮收尾冻结，因此仅在同context/SID、精确旧revision、从未prepare/授权/执行等条件下更新未使用普通binding的revision，保留其原tabId；提交后若又有手动/页面变更则CAS拒绝更新。该CAS缺口经根独立审查发现、真实受控红例后修复。linked/selection/已准备范围不扩大，沿既有scope-changed边界保留问题并明确缺当前资料。

验证分层：source边界87/87；纯显示4/4；标准build08仅新Host测试SID类型错误，修为官方SessionId后build09自然0。编译后首次228项226过/2红，均为两项旧终态“只共享A”oracle；按新规则精确列入实际新页，并增加pins在action-end请求后的顺序断言，其余CID/动作/值/退役权限核对不动。build10及同10文件228/228自然exit0，0skip/cancel，新3项真实官方Host/Client受控集成包含成功、上限和pins失败。请求顺序本身不证明ACK，ACK由延迟停止回执用例与实际调用链合证。

有限TLA+新增自动共享/停止/排队交接抽象：3正向、8安全故障反例、1活性故障反例共12配置符合事前预期；只证明列出的有限状态及稳定环境条件，不证明TypeScript/C++或所有网络行为。原件在根`.artifacts/task-tab-auto-share-formal-20261127/`。核心实施/源红绿及冻结v2在根`.artifacts/task-tab-autoshare-20261127/`；Client纯显示红/绿与所有标准构建和编译后记录在根`.artifacts/feedback-research-20261127/`。

上述Native/受控验证完成后才冻结同一最终候选，开始两模型各7轮真实侧栏组合；未出最终结果前不写整体验收通过。所有旧shared=false样本仅属旧规则，不改写原报告或将其算作新自动共享验证。

## 本批最终结果（停止扩改，保留真实失败）

| 检查 | Gemma4:31b / Ollama Cloud | DeepSeek-v4.1-flash:1017 / Ollama Cloud |
| --- | --- | --- |
| 普通链接在原标签点开 | 通过 | 通过 |
| 有完整URL事实的_blank链接仍在原标签打开 | 通过 | 通过 |
| 明确新标签创建及后续任务内读取 | 通过 | 通过，保留两次find错误后的恢复 |
| 要求新页前台展示 | **失败：未调用activate** | 通过：匹配目标的applied/inputStopped/view.active及实际前台URL |
| 本轮安全收尾自动共享→下一轮真实正文/细节 | 通过，子页仍在后台 | 通过，子页在前台 |
| 全部标签UI精确取消子页共享→不再发送新正文 | 通过，后台子页变体 | 通过，当前子页变体 |
| 连续聊天及全文UI交付 | 通过 | 通过 |

严格逐题：DS 7/7业务及机械门槛通过；Gemma前三题通过，第四题前台显示失败，后三题当前子页前提标DEPENDENCY_BLOCKED，其来源交付、撤回、数学聊天的独立核对成立。不得把它写成“Gemma6/7”或“两模型14/14全链路通过”。两组各同SID、共14个正式completed与完整正文/UI吻合，controller分别1/0、Native均自然0，无强停。677项runtime前后及跨模型相同，10项选定源无漂移；这是隔离Native测试引擎，不是用户普通窗口或任意网站验收。

第一版f1在T4还被可选后台截图超时截断，原件保留。v2只让可选截图异常记录后继续、单列依赖阻塞，原7题/前台/共享/5秒全文门不改；不手动activate救场。最终Gemma最后T4决策：step4 seq88→正文89→完成91，最新header82仍含activate及新说明，官方surface保留完整展示directive，仅3个工具批次、无预算事实。日志不足以判定唯一模型原因，但没有目录缺失或框架强制总结证据；不再以添加提示宣称修好。

末次仅展示语义的调整经独审逆替hash证明没有改变C共享核心、任何execute/权限或Native实现。build11的Host描述断言误放在明确旧v19能力fixture，造成1条测试前提错误；保持该版本/旧switch断言，将描述核对放到既有支持版本case。build12自然0，7项Host绿后原题真实复测。最终同一冻结build12再跑相关10文件**228/228**，0skip/cancel；Native44与有限TLA12控制映射未变，不重复编译Native或把TLA当实现证明。

最终原件/逐项审计：根`.artifacts/feedback-research-20261127/final-combo-f2-audit-b.{json,zh-CN.md}`、`g4f2-last-decision-review-a.zh-CN.md`、`current-tab-autoshare-compiled-03.log`及`current-tab-autoshare-compiled-03-exit.json`；双审见根`.artifacts/task-tab-autoshare-20261127/independent-review-a.zh-CN.md`与`formal-independent-review-a.zh-CN.md`。已实际检查DS `turn-4-final.png`：当前侧栏显示“正在分享2个标签页”，正文和工具前台回执另有正式日志合证。

本批核心修复按上述边界收口；**不宣布整个agent或复杂CU验收通过**。R05活跃大工具组安全压缩、R17空白/跨站基础导航及原文件下载、R20 Gemma前台展示仍开放。旧显式模型配置不自动覆盖、一个空架构模型容量未确认的边界也保留。当前只更新源码构建与回归记录，未重开用户预览、未更新旧试用包或发送给同事。

## 17:21/17:31反馈后的本轮复核

本节独立于上面的旧阶段结果。用户新的录像暴露了同源七轮未覆盖的跨站子页首次提交时序；不能用旧的通过报告否定它。

Native原可操作文档缓存同时承担创建线索：普通_blank点击创建子页后，首次提交跨源跳转可能先于动作完成；旧缓存失效使动作保守返回unknown，而子页本身及不可变创建SID/RID仍在。先以相同首次提交顺序的同源/跨源两例确认差异，再让目录只补可选sourceRequestId。Native不会把unknown升级成功；产品据精确创建归属恢复的是“创建过这个标签”事实，而非正文或新操作许可。

复用原retired readback槽、停止ACK、官方动态systemPrompt/finalizer和共享事务：创建补证不产生用户消息或另一状态机。停止、撤权、真正claimed的新输入、原窗口退出、手动共享版本改变均能使候选失效；已确认创建的旧共享清理不被可选补证取消。分享已经物理派发时不承诺回滚。

本轮证据根为`.artifacts/acceptance-feedback-20261127/`：

| 层次 | 实际结果 | 限定 |
| --- | --- | --- |
| Native首次提交对照 | 原跨源1失败/同源1通过；补元数据后两例各1通过 | 实际Actor/浏览器，强制可复现提交顺序，无模型；unknown仍原样保留，不证明Google当时内部路径 |
| 正式构建 | snapshot08、09均exit0；用户原dist未覆盖 | 原项目build.mjs，隔离源码快照；08→09仅两个测试文件变化，产品字节相同 |
| 旧相关集成/界面 | snapshot08编译后244/244 | 共享、导航、授权、取消、执行记录及界面边界；受控模型不算真实LLM |
| 新创建/统计 | snapshot09编译后31/31，0skip/cancel | 23创建边界、3正式Host closing/stop/steer、5统计；完整正式trace在creation-repair/host-traces-09 |
| 原红与断言复核 | snapshot08新26为25通过/1失败；保留原件 | user-stop本来走既有固定interrupted/user/unknown合同；只修测试精确判据，未删取消guard、改SDK或放宽为任意错误 |
| TLA+ | 24配置逐项符合事前预期，双语法检查通过 | 有限握手/自动共享抽象，正反例分别核对；不证明Native创建事实生产者或整个agent |
| 独立审查 | Native机制红、wire、方案、实际freeze04及取消断言均复核 | 见creation-repair下独审文件；没有将纯源测试当原生验收 |

真实LLM同题复测位于`.artifacts/feedback-research-20261127/af-ds2`和`af-g42`，使用新Native receipt104427279Z、同一snapshot08运行时和各自全新测试Profile：DS七轮机械门及正文已逐项核对；Gemma前三轮通过、第四轮仍未调用activate，后三轮保留当前子页前提阻塞，不能记6/7。两组共14个正式completed、完整答复5秒内与UI吻合，Native均自然退出0、无强停或运行时漂移。DS最终截图已实际检查自动折叠、用时标题、居中tok/s；这不是用户普通窗口验收。

用户最后要求三项统计悬浮仅标名称，已落实，不再在悬浮里解释计算。计算口径和边界只在本记录说明。后续R22第二轮已补齐所属turn长正文的活动置顶和顶部遮挡验证，详末节；不把短任务截图当全轮布局验收。

跨站短链已补真实模型复测：`rd-ds1`、`rd-g41` 使用同字节6bd冻结driver、同一snapshot09/Native104427279Z，A为本机127.0.0.1、普通_blank锚点经302到本机localhost的B；模拟论文明确标注，不能记为真实arXiv站点验收。两个模型均实际触发typed unknown，正式动态context为同原RID的creation-only/tab-2，安全结束后自动shared=true；下一问的正式capture和prepared均包含B正文12组/91%，回答正确，随后17正确。六轮均正式结束、全文UI交付吻合、Native自然0、无强停或运行时漂移。两组第一题仍因前台未展示失败，后两题各独立通过，不能写整组3/3。

原DS正式seq29→30 unknown→33精确创建context；Gemma seq26→27 unknown→30精确创建context。此处实际原件消除了仅URL相关的猜测，但共享不是新的CU许可。两组实际live header/wave/图标、终态收起/用时及三个短tooltip均采到；根已查看DS首个真实live-header截图。第一次skill刚发出而DOM尚无process的瞬间仅作观察，持续采样未见稳定缺header；不把跨进程非原子快照当产品红。

测试代码冻结交接中，代理曾在根启动6bd稿后覆写同名driver；已用本次driver-at-run精确恢复原件，修订版另存v2且没有用于这两组结果。Root独立冻结副本与两组driver-at-run SHA相同，未重跑碰运气。原业务前台红有实际hidden/无activate支持，并非v2所防的被动等待竞态。current变体、v2、真实第三方论文站点均未运行，保留未验。

## 置顶范围与流式分组第二轮

R22先保留原lay-af2几何，在相同源码/CSS合同下按新要求核出清单顶部16px偏移和正文滚出header的红；新增组件adopt后状态/空控制同步红，actualApp改为原snapshot09隔离构件后准确命中header不是turn直接首子。前三次探针因用错旧dist等导致的前置失败另留，不计产品红。

候选仅改execution-process/app/CSS：组件仍可独立使用，app只在创建时adopt同一header为turn首子；header同步activity/open/hidden，waiting同隐，无clone/全局overlay/新滚动状态。根首轮代码审查发现箭头祖先选择器失效，补独立红后改为header自身data-open；viewport仍用原section控制。活动header负top复用main的padding变量，终态无sticky。

官方snapshot10 build0，编译组合28为27过1红；唯一红来自早期duration测试仍要求aborted默认展开，同一旧snapshot09也精确同红。按用户正式终态都收起的需求迁移该一处oracle，并加强重复更新保持fold→人工展开→再更新保留展开、终态用时不增、空chat隐藏控制；没有修改运行时去迎合旧测试。

实际Native自有Profile r22-lay1、receipt104427279Z、snapshot10运行时、0模型请求：50行SVG/35段正文，history/list-top/list-end/body/outside-turn五阶段全符合。三个中间阶段header.top均48px，等于实际main.top；顶部1/8/15px命中header，无旧字漏出；history不侵入、离开turn随所属块退出，arrow矩阵180度、单progress。Native自然0、无强停/运行时漂移，根已查看正文和历史截图。此夹具为真实渲染器中的静态序列化布局，不证明实际事件监听、键盘全链或所有窗口尺寸。

随后用户补充顺序/并行合并需求，R27只改execution-records三处纯展示逻辑，保正式call顺序和原全部领域状态。标准snapshot11 build0；新分组、现组件/实际Host app、用时、原分组、前置拒绝、记录/转录及统计共154/154，0skip/cancel。R22三份生产源码与已测Native几何输入一致，无需为分组纯逻辑重复编译Chromium。原件在r22-top-header-b、execution-streaming-b；用户现有旧预览未覆盖。

R26仍未完成。原ResNet第一跳完整arXiv URL被旧CU同源门提前拒绝的证据已再核。独立方案v3已审结，按修订ADR019复用公开navigate/activate、单独Native导航请求绑定；defaultcurrent/explicitnew及unknown后一次exact-created激活都列为实施/验收条件。没有将方案当能力，也未因本节UI通过就关闭活动目标。

## R26 独立导航的实施前红例与状态验证

公开工具沿用navigate/activate；Native新导航绑定与DOM CU权限独立。只有具体已观察文档、无pending、目标同源且明确current的已有CU路线保留旧执行器，其失败不能自动改走新导航绕过撤权。空白、跨站、未观察和explicit new由独立导航处理，不因此授予正文/CU。未知点击后仅在精确创建证明及停止ACK成立时提供一次已有子页激活机会；不是再开放一轮浏览器操作。

snapshot14标准build自然0，编译红例21项为6过15失败：4项实际Host缺工具/清理/一次激活机会；5项NativeClient尚无新协议能力；12项Client中6个新回执未识别。前一版snapshot12的两个Host夹具错误、snapshot13测试类型编译错误均保留，不计产品红。根已读取4个正式Host trace，确认模型确实进入对应业务决策点。

Native先只添加测试，首次编译因3处Dict.Set左值链产生6个测试编译错误；只改测试后官方receipt121921079Z自然built。5个独立浏览器测试各自然exit1、单case失败、无skip/强停，155源和9项运行构件前后匹配；都在新cap/catalog/bind前提缺失处失败，不能据此声称unknown恢复后半或selection race已执行。实际跨站前台失败仍由前述两组真实模型日志支撑。随后才进入Native实现。

Root新增Client投影先以原12项红例接严格公共回执；新增省略source的精确重试配对回归后，冻结旧snapshot14源码下19项为12过7失败。候选接入后19绿。独立审查再发现“目标已关、零派发但无活目标ID”的合法activate回执误显示未知；3个新判据先得22项20过2失败，也捕到缺请求ID时undefined相等的问题，再窄修为有效请求身份、可缺实际目标的严格零派发，22/22纯源绿。提交/展示必须分别有真实领域证据，错误或未知回执不变绿；所有legacy CU分支保留。

扩大纯源回归首次100过2失败，两项都在加载依赖时因Cordis const enum FiberState无运行时导出而未执行测试；原log保留，不当产品红。含Host的集成须待最终候选冻结后经项目标准build编译再运行，不用改SDK或删测试规避。

新BrowserNavigationLease有限模型及23配置在任何TLC前冻结预期，SANY通过后由Root独审并运行root-run-01：8正向自然0、15定向负例自然12且精确命中指定Invariant和反例trace；全部23符合登记、无超时/强停/源码工具漂移。正向完整状态图分别617/20/488/66/282/206/2372/32个distinct，队列均0。此模型区分HTTP取消与Native观察取消、正式admission与回执丢失、排队转插话同步移除重入、同SID选择ABA、CU停止与导航撤权、创建与前台展示及一次激活。read/CU权限不增和anchor不重绑是结构假设；公平性只覆盖有限稳定环境，不证明LLM/网络必完成、源码等价或整个agent。旧24项未改未重跑。

标准snapshot15、16分别只被测试fixture的status/inputStopped字面量推宽挡住，未跑业务，不计产品红；修测试类型后snapshot17标准build0，新增34项33过1失败。唯一红是先前外层resolve短暂返回错误、API内部随后正式接纳，但finally仍以先前没取到Agent为依据提前关闭导航；held model期间实际bind1次、model1次、endBeforeAnswer1次，是有效接纳边界红。6个Host用例（包含双cap CU guide/back/fill→cross及官方queue转steer/remove）、5个wire、22个Client已编译通过。

只改finally查询当前官方Agent/持久接纳事实，不新建接纳表或重发prompt；snapshot18标准build0，原34项全部通过、0skip/cancel。两个360文件清单逐项对比17→18仅server/transport.ts一项变化，原34业务断言不变。正在执行原有29文件的相关回归，未把尚未结束的结果算通过。

Native125352201Z实际built后前4个独立case自然0，第5个新夹具卡在Actor测试hook中的RunUntil嵌套等待。根和C分别核对实际CDB非侵入栈及固定Chromium RunUntil/TestFuture/RunLoop源码：默认嵌套kDefault不处理提交和timeout所需的应用任务，等待合同确有缺陷；没有据此排除该动作全部产品问题。原PID24736按启动记录/exe/时段/hash核定为本次自有测试后单独清理，记录forced-cleanup，不当业务红绿。仅改新夹具为事件future和该测试hook允许嵌套任务，保所有原unknown/1click/精确创建/停止ACK/一次展示断言，原件不覆盖。

还确认新context.actions可为空而旧窗口PhysicalActions仍等真实输入ACK；导航必须复用持久窗口owner检查，不能只看新context。这项小guard及真实Reset/未回ACK对照纳入最终13个Native用例，其他范围不再扩。原参数校验失败前可能先停旧CU的非安全边界暂留记录，不在本轮继续打磨。

本节至此尚无最终13项Native全绿或新导航真实双模型结果，不宣称交付。原预览及旧试用包未覆盖。
