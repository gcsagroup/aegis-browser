# 内置通用助手：交互机制与用户原帖台账

调研 / 访问日期：2026-11-08。用途：为 Aegis 内置助手做取舍，不是竞品满意度排名。

## 结论

1. 优先借鉴显式共享集合、关联链接延续会话、侧栏与展开视图共用会话。**全浏览器能随时打开助手，不等于所有任务应该共用一段聊天。**
2. 不把地址栏默认交给聊天，不用模型猜测替代用户明确的搜索动作。Dia 的原帖说明这会打断原本很快的浏览流程；该帖后续也报告了可改回搜索的设置，不能继续笼统说它无法关闭。
3. 自动操作有真实价值，也有真实返工成本。应比较“手动耗时”与“交代任务 + 监督 + 修正 + 恢复”的总耗时，优先低风险、重复、较长的流程，不因一个正面或负面帖子宣布自动化普遍好用或普遍无用。

## 方法与证据边界

- 本次实际打开了下列官方页面和 6 篇用户原帖，并阅读正文及相关回复；未登录、未安装、未操作这些产品，未调用它们的模型。
- 官方帮助用于确认交互、版本和开放范围；用户原帖用于确认有人具体遇到什么，**不证明普遍发生、当前仍发生或根因已确认**。
- Reddit 页面常只展示相对时间。表中绝对日期如来自搜索索引，明确标出，不能作为精确版本锚点；未可靠确认的日期不补猜。
- 这是目的性选取的少量定性样本，不能推导成功率、用户占比或满意度分数。
- 四者讨论的是浏览器自带的助手，非要求用户另装普通扩展。原生入口仍可能依赖云端服务、账户、地区、套餐和灰度，不能把“内置”理解为离线或拥有任意电脑权限。

## 每个竞品最多两个值得研究的机制

| 产品 | 机制一 | 机制二 | 现实成本与适用边界 | Aegis 取舍 |
|---|---|---|---|---|
| Dia Chat | 用 @ 选择页面；Mac v1.14.0（2026-01-15）支持 @ Tab Group 一并附加组内页面 | v1.6.0（2025-11-20）明确展示对标签页的读取、打开、关闭等调用记录 | U1 抱怨地址栏默认 Chat 打断搜索；后续用户报告可设置 Prefer Search Engine。Mac/Windows 发布线不同，不能假设功能齐全一致 | 借鉴明确资料入口和可见操作记录；不照搬默认地址栏 AI 路由 |
| Brave Leo | 回形针菜单显式选择、移除多个页面；官方多标签帮助称 Desktop/Android v1.81+、免费可用，模型上下文仍有限 | 侧栏可展开成完整页面，继续同一段聊天；历史在本地，存在明确的删除/隐私窗口边界 | U2 抱怨从按标签页使用变为全局同一会话，独立任务串在一起；U3 记录过有版本号的 YouTube 提取卡住及后续改善 | 借鉴共享集合、同会话双视图；不照搬全局单聊天，不把读取失败当成模型仍在思考 |
| Edge Copilot | Context Clues 结合浏览器上下文，用户可在设置中开关；其自动选取范围不等于用户逐个选择的共享集合 | 明确区分 Chat only 与 Browse with Copilot；操作时有可见指示，可中断/接管 | U4 认为上下文设置和自动附加资料难理解，实际版本/根因未证实。动作能力另有地区/套餐/企业预览门槛 | 借鉴聊天与动作分开、可见接管和策略拒绝说明；不默认吞入历史，也不把投诉当作已证实隐私绕过 |
| Comet | 从 Perplexity 回答打开链接或来源时保留原线程在侧栏（官方 2025-11-13 更新） | 多站点、多标签操作与操作前批准（同一官方更新） | U5 早期用户觉得简单任务比手动慢、状态不清；U6 同一讨论同时有跨站长流程好评和 Jira→GitHub 返工报告。不同版本、模型、套餐不可混为一次测试 | 借鉴关联浏览连续性；自动操作有条件后置，先验证低风险重复流程是否真正省总时间 |

官方依据：

- Dia：[入门](https://www.diabrowser.com/getting-started)、[持续更新记录](https://www.diabrowser.com/changelog)、[v1.6.0：Conversations, context, chat（2025-11-20）](https://www.diabrowser.com/release-notes/1-6-0-conversations-context-chat)。上述 Mac 功能不能据此推断 Windows 同版已开放。官方“快”“安全”等描述不当成独立评测。
- Leo：[使用帮助（页面更新 2026-03-31）](https://support.brave.app/hc/en-us/articles/20958609786637-How-do-I-use-Brave-Leo)、[多标签上下文（页面更新 2025-08-06）](https://support.brave.app/hc/en-us/articles/38614934646029-How-to-Use-Multi-Tab-Context-with-Brave-Leo)、[聊天历史](https://support.brave.app/hc/en-us/articles/32663367857549-How-do-I-use-Chat-History-in-Brave-Leo)。BYOM/套餐可改变模型和限额；不把路线图里的将来功能当作已发版。
- Edge：[开始使用](https://support.microsoft.com/en-us/edge/copilot/getting-started-with-copilot-in-microsoft-edge)、[Context Clues](https://support.microsoft.com/en-gb/edge/copilot/how-context-clues-work-copilot-edge)、[消费者 Browse with Copilot](https://support.microsoft.com/en-us/edge/copilot/browse-with-copilot)、[企业使用说明](https://support.microsoft.com/en-us/microsoft-365-copilot/using-microsoft-copilot-in-edge-at-work)。访问时消费者动作说明限定 Microsoft 365 Premium 美国消费者逐步开放；企业版本为选择加入的有限预览，不外推到所有 Edge 用户。
- Comet：[2025-11-13 更新](https://www.perplexity.ai/changelog/what-we-shipped-november-14th)、[设置帮助（页面更新 2026-09-14）](https://www.perplexity.ai/help-center/comet/en/articles/11642841-key-settings-to-get-you-going)、[Max 说明（页面更新 2026-07-16）](https://www.perplexity.ai/help-center/en/articles/11680686-perplexity-max)。不采用厂商更新中的内部百分比作为独立成功率；也不把 Perplexity Computer / Personal Computer 的电脑权限算到 Comet 侧栏。

## 六条用户原帖：读到什么，不能推出什么

### U1 — Dia：聊天默认入口干扰搜索，后续用户报告可修改

- [原帖：Can I disable the “chat mode” when I search something in the URL bar?](https://www.reddit.com/r/diabrowser/comments/1n6q8sh/can_i_disable_the_chat_mode_when_i_search/)
- 作者：HumanityFirstTheory。检索索引日期为 **2025-09-02**；可读原帖主要显示相对时间，版本未提供。
- 正文直接描述：

> I keep typing stuff into the search / URL bar and forget to set the search mode to "Google" instead of "AI Chat" which constantly ruins my flow.

- 作者喜欢浏览器外观、偶尔聊天，反感的是搜索意图被默认 Chat 接管；回复也有“复制查询、再粘贴、再次误进聊天”的具体流程。
- 同帖后续 koctake 的回复：

> Apparently they changed this - finally customizable.
>
> You can change Dia’s behavior so that opening a new tab defaults to searching (instead of Chat).

- 回复给出的路径是 Dia → Settings → Advanced → Address Bar → **Prefer Search Engine**。这证明至少有用户报告了后续解决入口；本次未找到对应官方发布版本，不把该路径当作所有平台/版本已核实的菜单。
- 对 Aegis 的意义：助手有明确独立入口；保留搜索的确定性。**不能只引用早期抱怨、隐去同帖已能设置的后续回复。**

### U2 — Leo：全局可见变成全局同一聊天，破坏分任务

- [原帖：Leo now functioning across tabs, how to go back to tab-dependent?](https://www.reddit.com/r/brave_browser/comments/1vdyy3d/leo_now_functioning_across_tabs_how_to_go_back_to/)
- 作者：chickenandliver。访问日 2026-11-08；页面相对时间与索引相对时间不一致，**绝对日期、OS、版本未可靠核实**。
- 正文关键句：

> This breaks my workflow as I prefer (and got used to) Leo working with each tab independently.

- 作者描述变化前按页面问答，变化后同一聊天跟随所有标签；回复举例在资料解释与另一页编程之间切换，希望两项任务分开。

- 另一位回复者建议 `brave://flags/#brave-ai-chat-global-side-panel`，作者称恢复了期望行为。回复者维护者身份未核实；flag 只作当时的用户 workaround，不承诺当前永久可用。
- 对 Aegis 的意义：保持“关联页同 CID / 独立新页新 CID / 显式可增删共享”，不是退回每一页绝对隔离，也不是全局合并聊天。帖子证明的是该用户任务被破坏，不证明所有 Leo 用户都偏好逐标签隔离。

### U3 — Leo：提取失败与模型思考必须分清，且记录后续修复

- [原帖：Youtube summarization stopped working](https://community.brave.app/t/youtube-summarization-stopped-working/619613)
- 作者 Tritonio，**2025-05-20**；报告 Brave **1.78.102 / Chromium 136.0.7103.113**，Qwen 与 Sonnet 上都出现，普通网页可用，YouTube 总结持续转圈。
- **2025-05-23** 社区支持确认已升级处理；**2025-06-13** 有 Brave **1.79.123 / Chromium 137.0.7151.104** 仍失败的报告，并有支持跟进。
- **2025-07-01** 作者报告 **1.80.114** 中这个具体问题已改善/修复，但仍怀疑存在过早读取到空字幕且不重新读取的问题；后一根因是用户推测。
- 对 Aegis 的意义：应给出读取阶段、失败原因和重新读取入口，不能一直“思考中”。**不是 2026 年当前 Leo 必坏的证据**；也不应由此直接删掉视频功能，只说明字幕/提取链路要单独验收。

### U4 — Edge：用户难以判断上下文开关到底影响了什么

- [原帖：Copilot sidebar — this is becoming a huge problem](https://www.reddit.com/r/MicrosoftEdge/comments/1s814kc/copilot_sidebar_this_is_becoming_a_huge_problem/)
- 作者 Common_Heron4002。检索索引日期为 **2026-03-30**；具体 Edge 版本、OS、企业策略未提供。
- 用户报告关闭相关上下文设置后仍看到浏览器资料、重复提示和自动资料转换，多个研究窗口中的范围难以保持清楚。
- 官方帮助说明 Context Clues 可关闭；投诉缺少可复现配置与维护者诊断。**只能记为用户感到控制范围不透明，不能说已经证实关闭后仍偷偷读取，更不能当作隐私漏洞报告。**
- 对 Aegis 的意义：页面、共享集合、实际本轮来源分别可见；用户能核对这轮到底读到了什么。设置状态与实际资料回执要能对照，避免仅靠模型口头解释。

### U5 — Comet：早期重复步骤不一定比手动快

- [原帖：Comet feedback — feels half baked, not very useful](https://www.reddit.com/r/perplexity_ai/comments/1mdimvq/comet_feedback_tldr_feels_half_baked_not_very/)
- 作者 Agababaable。检索索引日期为 **2025-07-30**；精确 build / 套餐未提供，属于早期阶段。
- 正文及作者回复给了具体任务：定时写 Pastebin 记录、收集页面中的音乐人、操作日历；报告遗漏页面可见项目、任务状态小窗不清、手动等待/滚动使总耗时过长。
- 有回复者认为可用、可能与任务表达有关；这只是另一用户判断，不能据此确认提示词或硬件是根因。原作者也反对为了普通任务反复编写元提示词。
- 对 Aegis 的意义：自动化需要可见进度、结果检查和低成本接管。**不能把早期帖子投射为当前 Comet 仍有相同缺陷，也不能把所有快速手动操作强行改成 Agent。**

### U6 — Comet：长流程的正面收益与返工反例同时存在

- [原帖：completed like ~100 steps in 5 mins](https://www.reddit.com/r/perplexity_ai/comments/1osbxwp/yo_comet_is_actually_insane_now_completed_like/)
- 作者 NetFair7058。检索索引日期为 **2025-11-09**；OP 自报一次约 5–6 分钟完成 Google Cloud/API/OAuth、笔记等跨站流程，并主观认为更新后改善。**没有独立任务录像、完整产物验收或 OP 的精确 build，不是性能基准。**
- 同一讨论有正面回复：查看 Canvas 作业和评分等小型固定流程可用；也有反面回复：从 Jira 建 GitHub issue 后，很多条目仍需修正。
- 另一位评论者 blalond 自报 **141.1.7390.108 / Perplexity build 25831**，询问自己是否已更新。这不是 OP 的版本；**不能写成“build 25831 已完成 100 步”。**
- OP 猜测底层用了某 computer-use 模型，是模型/用户推测，不采纳为架构事实。官方 2025-11-13 更新可确认多站点改进方向，不能由此验证较早原帖对更新与自身体验之间的因果解释。
- 对 Aegis 的意义：允许把长期重复、低风险、有验证结果的工作交给 Agent；在快速手动步骤、容易误操作或需大量监督的流程中，应让用户轻松直接完成。**不能只引用 U5 说自动化无用，也不能只引用 U6 说自动化已成熟。**

## 转成 Aegis 的选择

### 现在借鉴

- 普通浏览保持原流程，助手用明确入口调用；当前页、已共享页面、本轮实际读取来源可分辨。
- 链接打开的新页延续已有任务；独立新页保持独立聊天。会话规则要稳定、能解释，不能随全局侧栏重构悄悄改变。
- 用户可显式加减共享页；只有已共享资料进入本轮。侧栏和未来展开工作区应指向同一会话与官方运行状态。
- 源文读取失败、模型推理、动作等待批准、已停止是不同状态；结果由真实记录说明，不靠助手自述“已经成功”。

### 有条件借鉴

- 批量、重复、较长的网页动作：先做低风险范围、可见工作页、暂停/停止/接管和结果核验，再比较端到端是否省事。
- 上下文组、选区快捷提问、历史回忆：都要有明确作用范围、可关闭和可清理入口；不因“方便”默认扩大阅读权限。
- 辅助模型、长期记忆、队列/steer、复杂工作区是后续候选，不因竞品有就立即采用。本用户已选择单轮在途、不排队，不能被竞品功能表推翻。

### 舍弃或后置

- 全局只有一段聊天、地址栏默认 AI 接管、自动把浏览历史当作环境背景。
- 为展示“Agent 感”引入不透明后台任务、微型状态窗、无终点思考、未经验证的成功叙述。
- 第一版堆语音、营销推荐、模型选择、工作流市场等入口；这些功能未必不好，但不服务当前“简洁直观、正常聊天与共享标签页”的优先目标。

## 本轮未知与排除

- 未运行竞品，未验证真实键盘焦点、动画、性能、账户/地区灰度与当前所有设置路径。
- U2 的精确日期/版本、U1 设置引入版本、U4 的实际配置及根因未知；保留未知，不用模型猜。
- 官方文档给的是功能可用范围，不是读取质量、操作成功率或隐私效果的独立证明。
- 不采纳把模型“我检查过源码/我已读取”当证据的投诉；也不把 Brave Leo 与 Ask Brave 混淆的帖子当 Leo 跨会话泄露证据。更不把竞品隐私描述宣传成 Aegis 新 DSH 链路已接通的能力。
- 本文没有修改产品代码、依赖、构建产物或产品配置，也没有据此扩大功能范围。
