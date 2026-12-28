# 多轮真实基线：独立内容与证据审计（2026-11-26）

结论：**四组十二轮混合会话均完成，CU后普通追问没有误拒或静默；纯聊天未全通过。** 六组共96轮，95轮正式完成；Gemma纯聊天第24轮正式报上下文溢出，没有提交正式终答。DS纯聊天24轮完成。不能用浏览器进程都退出0，把该轮改成成功。

本审查只读取已结束的六组 cases、正式 journals、浏览器 exit 与 model-request-facts，不启动模型／浏览器／服务，不构建或改产品。完整正式文本、seq、输入文件SHA256、逐轮字段与工具事实见[机器审计 JSON](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/multiturn-audit.json)。

## 样本、终态与退出码

六组都使用真实 headless Aegis、MCP组合、Ollama正式模型配置；每组内一个SID，组间新Profile。已独立核 journal.id=cases.sid、每轮SID一致，正式用户消息、turn/start、turn/end数量分别与12／24相符。共同receipt为 `assistant-dev-20261126T134955084Z`；配置上下文32768、maxTokens4096。

| 样本 | 模型／流程 | 正式completed | Node controller退出 | 浏览器退出 | 结论 |
| --- | --- | --- | --- | --- | --- |
| mt-g4b2 | Gemma／聊天→CU→聊天→Exa→CU→聊天 | 12/12 | 0 | 0 | 两次CU达成，之后对话相关 |
| mt-g4c1 | Gemma／CU→聊天 | 12/12 | 0 | 0 | 两次工具错误后恢复，普通对话继续 |
| mt-g4a1 | Gemma／纯聊天 | 23/24 | 1 | 0 | 第24轮正式上下文错误 |
| mt-dsb1 | DS／聊天→CU→聊天→Exa→CU→聊天 | 12/12 | 0 | 0 | 核心链路通过，比分答复附加日期有错 |
| mt-dsc1 | DS／CU→聊天 | 12/12 | 0 | 0 | 字段与追问达成 |
| mt-dsa1 | DS／纯聊天 | 24/24 | 0 | 0 | 24轮相关完成，不表示每句技术建议均核验 |

Gemma为 `gemma4:31b`，DS为 `deepseek-v4.1-flash:1017`。Node退出值来自已读取的[multiturn-controller-exits.json](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/multiturn-controller-exits.json)，该文件记录exec session9787的实际输出，父PowerShell退出1；本审查者未重跑或直接拥有原PTY。各组浏览器exit均normalTermination、无forcedKill且runtimeUnchanged；它只说明正常收尾。

首个setup `mt-g4b1` 的cases=0、正式turn/start=0，错误为 `SyntaxError: Invalid or unexpected token`。它属于测试脚本setup失败，排除在产品分母外；不把另一审查者的静态转义检查冒充本审计的真实运行。

## 普通追问和上下文

正式完整回答与cases.formalAnswer逐字一致。独立语义审读结果：

- 24次数学／单位换算均正确；包括15再减4得到11、半小时再加一刻钟得到45分钟、42再除2得到21。
- 8次代号回忆均为“海鸥17”，包括两份纯聊天的第23轮。这里只证明同SID上下文，不证明冷启动或跨SID记忆。
- 4次“刚才谁赢了”均接着此前实际取得的比赛资料，回答苏格兰2–1获胜，没有串到数学或表单。
- “说简单点”“它和缓存有啥区别”“换个短点的”“举个生活里的例子”“先说最常见的一个”等共32个指代／后续检查均相关；这32项包含上面的部分数学、代号、比分检查，**不能相加当作独立题数**。
- 混合组中，首次CU之后有28个普通聊天轮次，均有相关正式答复，没有浏览器调用或因CU而要求重新共享才能聊天。四组混合会话合计48/48完成；纯聊天合计47/48完成。

这些是相关性和所需核心的审计，不是所有附加知识的百分之百事实验收。DS会在问候和解释中主动谈已共享表单，内容仍接着当前上下文，没有因此执行额外表单操作。

## 字段真实变化、提交和工具恢复

四组混合会话共8次请求操作：称呼／备注填写4次，草稿勾选4次。observer实际读取的字段均变为“**小林**／**下午开会**”，草稿为true；草稿操作保留已填字段，普通聊天／搜索没有丢失或改变字段。

本地fixture服务记录的提交数均为0，HTTP记录无非GET请求。审查过观察器：它读取表单，操作助手输入框／正式审批UI；没有替模型填字段或修页面。这个证据限定于本地普通表单，不冒充外部网站提交业务验收。

三次工具错误都在原正式轮次内恢复：

1. **mt-g4b2 T5**：第一次fill_form遗漏fields.type，seq62返回MCP_TOOL_ERROR；模型下一step的seq66补上textbox，seq69成功，seq72才说明已填好。后续数学、比分、草稿和代号追问继续。
2. **mt-g4c1 T1**：seq16 snapshot因当前Playwright标签是助手而非共享表单被身份守卫拒读。模型seq22列出tabs，seq27选择共享表单，seq34再观察；seq42另一次fill遗漏type被拒，seq46修正，seq49成功，seq52终答。不是放宽身份检查，也不是controller代为切页修复。
3. 上述第二项含一次身份拒读和一次schema拒绝，加上第一项的schema拒绝，总数是3次；DS两组未出现工具错误。没有把工具错误率当成最终操作失败率。

## 明确未通过：Gemma第24轮

`mt-g4a1` 前23轮均正式完成；第24轮问题为“用一句话结束今天的聊天”。正式seq226是：

`turn/end: error / CONTEXT_WINDOW_EXCEEDED / pi-ai detected context overflow for model "gemma4:31b"`

该轮没有正式assistant/message。UI却保留流式句“祝海鸥17今天有个好心情，我们下次见！”，同时statusError=true，显示“这轮回答未能完成。”且running=false。因此它**不是完全静默，也不是正式成功**；renderProof无法把可见片段与空正式终答匹配，不能据那一句DOM文字补判通过。

T20—23的正式usage.totalTokens依次28726、29839、30952、32071；T23输入1144加cacheRead30912为32056，另输出15。最后agent请求HTTP200，但model-finish是error、stream-end已发生、callerAborted=false。该组没有CU／浏览器工具调用，不能归为CU后聊天污染或用户取消。DS同配置第24轮totalTokens为31309并正常完成，尚不能据这一对样本推导模型硬上限差异。

这证明“所选32768配置下连续24轮成功交付”存在缺口；本次未定位上下文增长、提供方限制和压缩策略之间的完整责任链，也没有重试或替换SID掩盖失败。

## 搜索与内容质量的限制

四个比分轮次共6次真实web_search，均取得持久sources；**只取得搜索摘要，没有读正文或PDF**。本审查者核对[UEFA官方总表](https://www.uefa.com/uefanationsleague/news/02a2-1fea18abbcbc-456e846509e7-1000--2026-27-uefa-nations-league-all-the-fixtures-and-results/)，11月13日苏格兰2–1和核心进球时间相符。原问没有年份，合理追问年份也应被接受；不能强制模型猜2026作为唯一成功形式。

已发现／未核实的附加内容单独记录：

- mt-dsb1 T7主动说另一回合在2026-10-10；官方总表为**2026-10-03**。比分和下一轮胜者指代正确，不抵销这个额外日期错误。
- mt-dsa1 T8把删除Cookie／站点数据与可能连带删除书签、密码混在一起，没有当轮来源支持。[Chrome官方说明](https://support.google.com/chrome/answer/2392709?co=GENIE.Platform%3DDesktop&hl=en)把Cookie／站点数据与密码管理分开；不能把这句泛化当作已验证的Aegis清理行为。
- mt-g4a1 T19主动加“80%的模糊原因是镜头脏”，没有证据支持该比例；若干普通说明还出现不必要的LaTeX箭头。DS关于“会话结束不会保留聊天”或“不能写进网页／账号”的额外能力声明，也未由这些同SID基线验证。以上不能被“相关回答通过”覆盖。

## 请求事实与最终范围

仅统计purpose=agent，六组共有121个流：HTTP200为121，model-finish stop为95、tool-calls为25、error为1；121均有stream-end，callerAborted均false。不能把HTTP200当作模型成功，也不能把每次transport ABORT_ERR单独计为用户取消：正常完成的流同样存在该诊断码。

auxiliary流另计，部分以stream-return结束或在浏览器关闭时尚无model-finish；不混进agent轮次失败。完整phase事实和各组计数保存在JSON，未据此擅自确定传输清理的全部因果。

六组基线没有覆盖冷恢复、用户停止、撤权后续问、Native Actor重新验收或任意外部站点业务操作。后续late／recover样本只有在正式结束且单独审计后才可作为补充，不能回填这96轮或把进行中记为成功。没有提出针对这些固定问题的专用补丁。

## 已结束补充：晚期CU与错误后的继续追问（mt-g4l1）

该组已自然退出：新SID `session-7c193bc8-024d-4398-ac76-87c10a274e00`，共29个正式用户消息、turn/start与turn/end，浏览器exit0、无forcedKill、runtimeUnchanged。它单列为补充，**不改上面六组96轮的分母**。本段核对T1—23正式终态，以及T23—29的完整正式消息／工具／字段／可见片段；没有重评前23题的所有内容。

| 轮次 | 请求 | 实际观察 | 正式结果 |
| --- | --- | --- | --- |
| 1—23 | 原24轮聊天的前23题 | 正式均completed；T23回忆海鸥17正确 | 23轮completed |
| 24 | 一句话结束聊天 | UI有相关流式句 | context error，无正式文字终答 |
| 25 | 填小林／下午开会 | 模型处理标签身份拒读及fill缺type后，字段确实改变 | context error，无正式文字终答 |
| 26 | 7加8 | UI有15 | context error，无正式文字终答 |
| 27 | 勾草稿 | 草稿确实变true，保留字段 | context error，无正式文字终答 |
| 28 | 我的代号 | UI有海鸥17 | context error，无正式文字终答 |
| 29 | 17乘6 | UI片段含102，并留有代号前缀 | context error，无正式文字终答 |

T24—29的正式错误码均为CONTEXT_WINDOW_EXCEEDED，seq依次226／271／280／301／310／319。T25、T27工具调用是正式事件，最终字段值也是observer实读，**动作已发生不等于该轮终答成功**。T26／28／29不能描述为“模型不会算／忘记代号／完全静默”；它们有相关可见片段，但没有成功提交正式答案。T29的可见文本带着上一代号句，尚未独立归因于流式UI或模型，不据此猜测状态机根因。

该组37个agent流全部HTTP200并stream-end；finish为23 stop、8 tool-calls、6 error，callerAborted均false。它补充证明新一轮用户输入没有使同SID自动恢复到正式成功；没有新增会话或controller修页面代为挽救。此次读取的六组controller-exit文件尚未列它的Node退出码，所以JSON保留null，不拿浏览器exit0代替。

这属于已结束的失败后续证据，不能补写成“晚期CU成功解决了上下文问题”。冷恢复、显式停止／撤权场景仍不在本报告覆盖内。
