# 真实 Aegis 日常连续链路：本阶段结果

2026-11-28。结论：70未插桩助手产物的7个连续日常任务、71同其源码的停止后待发恢复已完成；随后70普通“继续任务”再次出现无关网页授权，原红保留。以此失败请求做同条件对照后，仅收窄按钮提示语义，72原真实场景一次复测通过。两种继续和各版本分别记账，**不能据此宣称CU误选根除、整个agent或全部网络故障已验收。**

所有新请求只用官方 `deepseek-flash`、thinking enabled、reasoning_effort low。凭据取用户环境变量，在新建隔离测试 Profile 内通过现有 SDK 配置；没有修改用户 Profile、提交、推送或分发。用户普通窗口CU无法确认网址后，未旁路控制那个窗口；本表来自另开的真实 Chromium Native harness，实际渲染侧栏、Native broker 和真实网页，但不冒充用户亲自操作的窗口验收。

## 同一会话实际七问

`flash-daily-03`：Session `session-638344b5-230e-4974-8b3f-fcef76cb1277`。时长为该场景开始至正式 `turn/end`，含界面提交和工具时间；是这一次样本，不是模型首字速度或性能承诺。

| 自然需求 | 时长 | 实际完成情况 | 原错误与边界 |
| --- | ---: | --- | --- |
| 帮我找一下 ResNet 论文的原文来源。 | 11.8秒 | 实际 web_search，给出CVPR/arXiv等来源；没有CU授权或擅自切当前页。正文承认只得到搜索摘要，没有冒充全文。 | 2次 Firecrawl Local 抓取被地址策略拒绝；相关错误保留。链接均非逐个打开验收。 |
| 在当前标签页打开 https://arxiv.org/abs/1512.03385。 | 2.1秒 | 原标签真实导航、commit/shown，原SID不变。 | 只证明打开并展示摘要页，不证明已读取PDF。基础导航按既有独立能力边界执行，不附加DOM CU授权。 |
| 这篇论文主要提出了什么？ | 2.8秒 | 原请求确实收到共享的arXiv摘要，回答残差学习及摘要实验结果，并说明不是PDF全文。 | 有背景知识扩展，不能称逐句都由摘要证明。 |
| 在新标签页打开 https://docs.python.org/3/tutorial/errors.html，给我看看。 | 4.6秒 | 真实新页前台显示、同SID绑定、自动共享；原arXiv页保留。 | 随后额外的 find_in_page 出现1次参数错误和1次同RID新页补读范围拒绝。模型如实说明该轮未核正文，没有假报已读；这处同轮补读仍不是完整CU通过。 |
| 刚打开这页里的 add_note 是干什么用的？ | 5.2秒 | 新请求使用真实共享范围，find_in_page及read_page取得内容；回答异常附注、traceback显示和例子。 | 同文档/版本的实际HTML细节读取成立，但read采用20800偏移，并非原find ref返回偏移；不能写成原ref逐字传递通过。不等于文件、OCR或任意跨页任务。 |
| 9减2呢？ | 0.8秒 | 先实际UI撤共享，再重新打开选择器核对可见checkbox未选中；该问题自己的RID/材料排除该页，正确答7，无工具。 | 模型额外说了与页面无关，保留为风格冗余，没有为这次题目改提示词。 |
| 在当前标签页打开 https://arxiv.org/abs/1512.03385。 | 2.4秒 | 当前Python标签真实跳到arXiv，目标CDP标签未换，SID不变；不是前面另一页已在该URL的假成功。 | 手动撤共享状态仍保留，不擅自重新分享。 |

七轮正式原因都是 completed，正文在实际DOM与正式模型输出吻合，未出现回答已完成却挂“未完成”错误的现象。搜索、正常共享阅读与基础导航分别核对，不能把“7任务完成”改写成“全程零工具错误”。模型配置为API布置，不替代设置页添加/编辑全链UI验收。

实际HTTP共有17次，均为固定Flash/低思考且HTTP200；按正式model-request-facts关联为16次agent调用及1次辅助调用，不是17轮用户对话，也不以HTTP200代替工具或业务成功。正文DOM一致只证明呈现完整，不证明回答中每句都由当前资料支持。

## 停止后恢复与后续普通聊天

最终 `pending-flash4` 使用71：其399项源输入逐字同70；只在独立构建的 app.js 首载加入受限测试探针，70原产物未改。实际顺序是：

1. 真实Python errors页，发“详细介绍一下世界航天的发展历程。”，看到两次实际正文增长。
2. 同页官方Client排队“先不写了，9减2呢？”，点真实UI停止；正式原轮user-aborted、原待发仍未领取。
3. 原标签切到真实classes页，保持原SID；点UI继续处理待发消息。
4. 原待发ID/RPC仅消费一次，原question owner唯一；回答“好，航天那篇就先不写了。9减2等于7。”，没有续做旧文。
5. 再问“11加6是多少？”正确答17，无新工具或CU授权，界面可继续输入。

原待发请求的prepared事实仍是scope-changed/unavailable、sources为空。实际HTTP与正式事件关联到同一RID/turn/step；新classes文档的8段真实正文均未进入这个旧请求。新页面元信息可以出现，后续新RID正常共享阅读不被永久禁止。新的UI门同时要求直属notice隐藏且文本为空；来源弹层中的事实仍保留。截图经实际查看，不只读测试PASS。

探针只提供官方Client观察和明确的单次排队布置，**不是排队UI验收**。没有新增Host/Client、第二队列或执行器，详情见 [探针边界](2026-11-28-native-test-probe-boundary.zh-CN.md)。此前两个零模型的Native准备失败、68成功时暴露的附文、69修前红例全部保留，未倒改成成功。

## 归因和剩余项

普通继续的72复测单独留档为 `flash-task72-btn1`：实际点击Stop后正式user-aborted，五次idle均无自续；点击空草稿继续按钮后只准入一次新RID，实际HTTP唯一续写叶为“继续刚才未完成的任务。”，关联原SID/turn2/step1；完整航天正文及后问17已呈现在DOM，0工具/授权，正常退出0。它与70的被停前缀不同，不能充当同历史因果试验；对照以此前严格单叶6样本为准。72正文开头仍说共享页只是本地空页，因此不能说所有页面前言消失。没有为此继续加试或过滤模型句子。

| 项目 | 归属与处置 |
| --- | --- |
| 搜索暗中转CU | 已确认产品机制问题；删除隐藏搜索回读桥，保留模型显式选工具。最新真实搜索0CU；原无关CU不应全部归模型。 |
| 普通续写偶发无关CU | 70真实再红，模型browser_observe→授权，拒绝恢复及17不能抵红。失败请求AB六样本完整200，双方CU0/3；原句A1为合理搜索（无正文），A3/A5有本地状态前言，短句三份均无。72仅改通用task句及旧历史exact展示，构建0及16回归通过；原按钮真实场景单次通过，0工具/授权、完整原文及17。仍有较短页面资料前言，不称根除。Skill、pending与权限未改。 |
| 停止后echo卡继续、归属/材料错、旧控制提前确认/吞拒绝 | 已按正式Client/Inbox与原消息身份修复；受控回归、真实71和有限模型各覆盖自己的边界。不是创建新队列来绕开DSH。 |
| 成功回答的自动找补附文 | 已确认Client/导出呈现问题；70仅删两处自动附文，原来源事实及真实失败保留。27项相关回归通过。 |
| Firecrawl Local地址策略 | 本次两错证明地址安全门拒绝；当前另行DNS复核见198.18/15假IP，会与公开地址策略冲突，但未保存历史两次解析IP，不能锁定历史唯一DNS根因。未放开SSRF防护，也未用HTML浏览冒充PDF解析；部署网络侧仍待处理。 |
| 新页同轮补读 | 新页展示/绑定/自动共享已完成；模型额外读取的参数和同RID材料范围仍有限制，下一轮读取通过。单独登记，不掩盖为全链路无错误。 |
| 旧非DSH的全项目自然语言分流 | 清理仍未完成；部分候选触及完整性/保存回执被自动审批拒绝，未实施，其余候选已精确回退。后续需要受控方案，不得为了删关键词去掉安全合同。 |
| 复杂CU与未覆盖UI | PDF/OCR/下载/上传、完整图片链、任意多页点击、同URL自主选页、所有编辑发送组合及设置全链用户验收，不能由本次七问和待发场景代替。已有其他版本证据保留版本归属。 |

原版GLM报告20项源码复核和三个现成真实Native风险用例记录在 [GLM复核](2026-11-28-glm53-agent-review-recheck.zh-CN.md)。这次只把日常影响最大的任务加上真实模型证据，不把外来报告全盘采信或全盘否定。

## 证据入口与验证层级

- 原始结果：`.artifacts/glm-user-experience-20261128/flash-daily-03/`、`.artifacts/immediate-steering-20261128/pending-flash4/`；截图和Native关闭回执在 `.artifacts/settings-repair-20261126/runs/` 对应Tag。
- 普通继续原红、新AB与复测：`.artifacts/immediate-steering-20261128/flash-task70-btn1/`、`.artifacts/glm-user-experience-20261128/flash-task70-ab01/`、`.artifacts/immediate-steering-20261128/flash-task72-btn1/`。72相对70仅1个生产文件和3个测试变化；七问及pending不冒称全部在72重跑。
- 日常七问独审：`.artifacts/glm-user-experience-20261128/flash-daily03-independent-audit-c-v1.{json,zh-CN.md}`；核对原始正式记录、七段实际正文文本、17次请求、源码/Native/运行时和自然退出，不把正文文本完整等同于全部DOM属性或逐句事实溯源。
- 继续路径独审：`.artifacts/immediate-steering-20261128/pending-flash4-audit-b-v1.{json,zh-CN.md}`、`.artifacts/glm-user-experience-20261128/task70-matched-independent-audit-c-v1.{json,zh-CN.md}`、`task72-button-independent-audit-c-v1.{json,zh-CN.md}`。最终工作树核对：`.artifacts/immediate-steering-20261128/final-root-verification-v2.json`，399输入匹配72、仅4项相对70变化、固定Native无残留进程、HEAD未变。
- 完整目标独审：`.artifacts/immediate-steering-20261128/full-goal-completion-audit-b-v4.{json,zh-CN.md}`，逐项确认本阶段核心证据齐备，可按影响范围收口，不要求重跑未受影响的17个请求。保留说明中的“原prompt”均指除72 task按钮句以外的其余prompt，三份Skill不变；不是声称全项目所有授权工作完成。
- 构建：70/71均项目标准build退出0；输入manifest SHA均为`ec912fd0b9a6543200d8ece196cee83877802f4bbc09afef3cf33bf7ddb889a5`；实际Native固定receipt `assistant-dev-20261128T073212349Z`，无本阶段原生代码改动。
- 实现回归：搜索/CU6/6、原27组合27/27；恢复11/11；扩大82项81过1旧夹具红→该文件67窄迁移2/2；70来源/恢复/导出27/27。不同批次不加成“最新全量通过”。
- 有限形式检查：[accepted echo专项](../../formal/AgentInbox-accepted-echo-review.zh-CN.md)，六项均符合事前预期，故障负控确有非空反例；不是全状态产品证明。
- 原生关闭：本次两个最终场景均正常退出0、无强杀，前后输入/运行时身份一致。测试通过、真实Native业务、内容核对和用户亲自验收分开记录。

成熟机制依据及采用/未采用范围见 [机制对照](2026-11-28-recovery-mechanism-references.zh-CN.md)。本次保持DSH为正式会话/Inbox/轮次事实所有者，产品只补材料/权限/呈现边界，不引入另一框架或另一执行内核。
