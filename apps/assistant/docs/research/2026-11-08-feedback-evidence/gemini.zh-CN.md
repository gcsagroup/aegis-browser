# Gemini in Chrome：公开用户反馈独立台账

调研日期：2026-11-08。仅公开网页、原帖与 Reddit 公开 JSON 元数据；未登录、未操作第三方产品、未改产品代码。

## 结论与证据边界

这些小样本更支持三个产品判断：用户喜欢在页面旁直接问、不来回复制；上下文断开、权限自述矛盾和入口误触会破坏这种便利；读取到了页面，也不代表最后答案或计算就可信。它们不足以代表总体满意度、故障率或当下所有版本的能力。

核心样本 8 条，来自英语 Reddit 社区，存在自选择偏差。部分是特定评论而不是主题帖，日期与场景按该条评论计算。下文“用户报告”只表示原文确实这样说，不代表我方复现。设备、地区、订阅或版本没有写明时一律标未知。无一条足以单独证明当前 Live、视频理解或 auto browse 的全部能力边界。

日期不从“几个月前”或抓取时间倒推。精确 UTC 日期来自原帖公开 JSON 的 `created_utc` / `created`；另附元数据链接。个别日期未能核准则明确保留未知。

## 8 条原始反馈

### 1. 在 Mac 的 Chrome 里让 Gemini 与 ChatGPT 交叉检查，省去复制，但页面共享偶尔断开

- 日期：2025-12-28 09:44:50 UTC，原帖元数据。
- [原帖](https://www.reddit.com/r/ChatGPTPro/comments/1pxnjvy/how_to_use_chatgpt_and_geminiai_simultaneously/) · [公开日期元数据](https://www.reddit.com/r/ChatGPTPro/comments/1pxnjvy/how_to_use_chatgpt_and_geminiai_simultaneously/.json?raw_json=1)
- 场景：作者明确使用 Chrome for Mac；同时订阅 ChatGPT 和 Gemini，具体 Google 套餐未知。地区、Chrome 版本未知。描述的是文字侧栏，不是 Live 或 auto browse。
- 用户报告：在 ChatGPT 网页旁打开 Gemini 侧栏，针对当前可见对话比较答案、追问，不必把两边内容来回复制。作者觉得这种协作非常方便；但 90 分钟内两次需要重新连接或共享当前页。
- 可确认与未知：原文能确认其操作叙述与主观评价，不能确认掉线根因或比较速度。ChatGPT 使用 Thinking 模式，不能据此得出 Gemini 侧栏客观更快。读取网页展示的推理文本也不等于读取另一模型的内部推理。不要把 Mac 体验自动推广到 Windows。
- 对我方的启发：保住“边看边问”的省事收益，同时让当前共享是否仍有效可见，重连应能沿用原聊天。

### 2. 喜欢跨 Chrome 窗口的完成通知，点击能回到原来位置

- 日期：2026-03-19 04:14:02 UTC，以下特定评论元数据；不是主题帖日期。
- [评论原文](https://www.reddit.com/r/GeminiAI/comments/1r1xoeu/comment/ob8xi8p/) · [公开日期元数据](https://www.reddit.com/r/GeminiAI/comments/1r1xoeu/comment/ob8xi8p/.json?raw_json=1)
- 场景：作者在讨论移动端缺少后台完成提示时，明确称赞 Gemini in Chrome 的不同窗口通知与点击返回。OS、地区、订阅、Chrome 版本未知。
- 用户报告：Chrome 里的通知让其知道任务结束，并能回到先前的工作位置；评价积极。
- 可确认与未知：这是该评论的 Chrome 正面体验，不能把主题帖的移动端失败算到 Chrome。没有任务时长、通知触发条件或完整后台恢复证据，不能据此承诺任何长任务都能续跑。
- 对我方的启发：后台提示的价值是把人带回正确聊天和任务位置；仅弹一条泛通知还不够。

### 3. 右键“Ask Gemini”位置容易误触，尝试关闭却未奏效

- 日期：2026-05-21 07:44:42 UTC，原帖元数据。
- [原帖](https://www.reddit.com/r/GoogleGeminiAI/comments/1tjddwn/how_to_remove_ask_gemini_from_right_click/) · [公开日期元数据](https://www.reddit.com/r/GoogleGeminiAI/comments/1tjddwn/how_to_remove_ask_gemini_from_right_click/.json?raw_json=1&limit=1&depth=1)
- 场景：桌面 Chrome 右键菜单。OS、地区、套餐、具体 Chrome 版本未知。
- 用户报告：入口处在其常用操作附近，多次误点；过去关闭 AI Innovations 能去掉，后来自己的操作没有奏效。
- 后续情况（主调研者另打开整帖复核）：作者编辑给出关闭glic flag的“WORKING SOLUTION”，部分回复称有效；另有明确写2026-09-08的后续评论称不能完全关闭。只记录不同时间的用户报告，不承诺当前开关效果，也不采用停更或安装旧版浏览器的建议。
- 可确认与未知：能确认其误触和关闭失败叙述，不能据此说所有版本都无法关闭，也没有证明具体策略或实验造成该现象。未复现原帖所用设置。
- 对我方的启发：工具栏、右键、侧栏入口要有取舍，不为提高曝光侵占用户已有菜单习惯；控制入口的设置应清楚。

### 4. 界面显示正在查看某页面，模型却声称看不到，随后又改口

- 日期：本次未核准原帖的精确发布日期，不使用搜索引擎时间代替。
- [原帖](https://www.reddit.com/r/Chatbots/comments/1tlw7h3/gemini_in_chrome_insisting_it_cannot_do_something/) · [公开元数据入口](https://www.reddit.com/r/Chatbots/comments/1tlw7h3/gemini_in_chrome_insisting_it_cannot_do_something/.json?raw_json=1&limit=1&depth=1)
- 场景：通过 Ask Gemini 对当前页提问，用户看到 `Looking at [页面标题]`。OS、地区、套餐、版本未知；没有说使用 Live 或 auto browse。
- 用户报告：模型先否认能访问当前页面，用户发官方帮助链接后模型改口。作者认为这些相互矛盾的解释损害信任。
- 可确认与未知：这只证明帖子记录了“界面与模型自述冲突”的体验，不能用模型的否认证明浏览器没有接入页面，也不能用它后来的承认证明这轮实际读到了页面。帖子没有我方可独立核验的数据通道证据。
- 对我方的启发：共享、读取成功、读取失败由浏览器和 Host 的真实状态说明，别让模型凭常识回答自己的权限。

### 5. 之前有用的侧栏入口突然消失，用户不知道是资格还是设置变化

- 日期：2026-01-05 22:03:10 UTC，原帖元数据。
- [原帖](https://www.reddit.com/r/Bard/comments/1q4zmmm/gemini_in_chrome_disappeared/) · [公开日期元数据](https://www.reddit.com/r/Bard/comments/1q4zmmm/gemini_in_chrome_disappeared/.json?raw_json=1&limit=1&depth=1)
- 场景：作者此前已使用 Gemini in Chrome，之后入口消失；尝试 US English 与 AI Innovations 设置。OS、真实地区、订阅、版本未知。
- 用户报告：此前功能有用，消失后按网上方法操作仍未恢复；评论区还在询问是否必须有 AI Pro。
- 可确认与未知：不知道是账号资格、地区、灰度、设置、网络还是其他原因。作者问套餐问题不代表作者就是 Pro 用户。评论提出的 QUIC、flags、Linux 等解释没有得到验证，不采为根因或操作建议。
- 对我方的启发：缺能力时应给具体、可诊断的状态，避免按钮无声消失或让用户靠猜套餐资格排障。

### 6. 想在 Chrome 保留 Dia 式页面对话，但在其地区使用不稳定

- 日期：2026-10-25 01:21:35 UTC，原帖元数据。
- [原帖](https://www.reddit.com/r/diabrowser/comments/1xepc6l/is_there_a_way_to_chat_with_a_webpage_in_chrome/) · [公开日期元数据](https://www.reddit.com/r/diabrowser/comments/1xepc6l/is_there_a_way_to_chat_with_a_webpage_in_chrome/.json?raw_json=1&limit=1&depth=1)
- 场景：作者熟悉 Dia 的页面/YouTube 对话，希望转回 Chrome 且无需复制内容或切换页面。具体国家、OS、套餐、Chrome 版本未知。
- 用户报告：其所在地的 Gemini 侧栏不可用或表现随机，使用 VPN 一段时间后偶尔能用；希望找到没有付费墙的类似方式。
- 可确认与未知：不能从一个未指明国家的帖子推导当前官方地区名单，也不能确定是网络还是资格问题。原帖中“视频总结便利”的成功体验主要属于 Dia，不能写成该用户成功验证了 Chrome 视频理解。不建议绕过地区或组织限制。
- 对我方的启发：用户需求是低摩擦页面协作；真正的可用性说明、网络错误和资格错误也属于体验的一部分。

### 7. 能摘出制造业务页面的数量，后续合计仍算错

- 日期：2025-11-19 17:03:26 UTC，以下特定评论元数据；主题帖是更早日期。
- [评论原文](https://www.reddit.com/r/GeminiAI/comments/1ozq6t9/comment/npp38o5/) · [公开日期元数据](https://www.reddit.com/r/GeminiAI/comments/1ozq6t9/comment/npp38o5/.json?raw_json=1)
- 场景：作者在公司的制造业务门户里试用新出现的 Gemini in Chrome。尝试 Fast 和 Thinking；作者自己只“猜测”是免费使用，因此套餐未知。OS、地区、版本未知。
- 用户报告：认为企业门户结合侧栏有潜力；但一次例子里正确列出了数量，最后加总错误，第一印象不佳。
- 可确认与未知：原始业务页面、输入数字和完整模型输出不公开，无法独立核算或给出错误率。这是结果可靠性的个案，不是网页提取必然失败的证明，更不是当前模型能力的普遍结论。
- 对我方的启发：页面读取成功与推理/计算成功必须分开；数值任务应保留可追查的来源和中间数据，后续计算能力应有独立验证。

### 8. 对页面、图片、社交内容随看随问感到惊喜

- 日期：2026-01-20 12:14:11 UTC，原帖元数据。
- [原帖](https://www.reddit.com/r/Bard/comments/1qhzifv/gemini_integration_into_chrome_browser_is_just/) · [公开日期元数据](https://www.reddit.com/r/Bard/comments/1qhzifv/gemini_integration_into_chrome_browser_is_just/.json?raw_json=1)
- 场景：作者称在看视频、图片、社交站点时让 Gemini 参考当前标签，以补充缺少的背景信息。OS、地区、订阅、版本未知；具体模式未写明。
- 用户报告：这种页面旁即时提问改善浏览体验，评价非常正面。
- 可确认与未知：可采的是作者对低摩擦上下文问答的喜爱。不能把“实时”措辞当作持续视频流、连续逐帧理解或 Live 的技术证明；附近评论说只能读字幕也不能据此定为所有版本事实。未将帖内截图当作已验证的端到端输入证据。
- 对我方的启发：基础页面对话的价值可以很高，不必靠庞大功能列表表现能力。

## 不纳入核心结论的线索

1. [侧栏显著快于网页端的帖子](https://www.reddit.com/comments/1qgkor2/)：作者把体感归因于 Nano、NPU 或本地推理，并作数据不离设备的解释。本次没有官方机制证据支持这些因果与隐私断言；体感可以记录，技术解释不能继承。
2. [输入框失效帖](https://www.reddit.com/comments/1ucjfwq/)：有关 uBlock 的评论互相不一致，禁用仍失败的叙述也存在。根因未知，不归咎隐私保护，不建议全局关闭拦截器。该源由主调研者另行核验，本台账不重复展开。
3. [Pro 突然限额帖](https://www.reddit.com/r/GeminiAI/comments/1snq6gl/sudden_limit_on_pro/)：原帖主要是通用 Gemini Apps，Chrome 与共用限额来自评论，不足以作为 Chrome 侧栏付费用户亲历限额样本。本台账不采具体额度数字。
4. Google 支持论坛的 Live 无声音与 auto browse 假完成线索：搜索结果能看到描述，但直接打开仅得到论坛外壳，本次未取到足够原文。排除，不能以搜索摘要替代最终证据。
5. 通用网页版历史丢失、Android/iOS 后台退出等投诉不归入 Chrome 侧栏。第 2 条只采同帖内明确讲 Chrome 的那条评论。

## 应借鉴的 3 点（我方判断）

1. **把省复制、少切换作为首要收益。** 样本 1、8 的正面体验和样本 6 的迁移需求都指向这个方向。对 Aegis 应先把聊天、当前页和多页共享做稳；这些样本没有要求我们扩大第一版范围。
2. **让离开任务后能回到正确聊天。** 样本 2 的完成通知受到欢迎，样本 1 的重新共享则暴露连续性代价。借鉴的是清楚的状态和返回路径，不是照搬 Google 的通知、资格或窗口实现。
3. **浏览器提供可信状态，答案提供可追查依据。** 样本 4 的权限自述冲突与样本 7 的计算个案分别说明：模型不能负责宣布自己获得了什么权限，也不能凭读到了数字就宣布结果可靠。共享集合、实际读取与历史引用应区分。

## 不应照抄的 3 点（我方判断）

1. **不复制打断肌肉记忆的入口堆叠。** 样本 3 是明确警示。入口数量、默认位置与可关闭性要按实际使用验证，不能以曝光量替代便利。
2. **不让模型自述代替权限、动作或完成回执。** 样本 4 只能说明信任成本，不能证明 Chrome 真正读不到页。Aegis 应从 Host/浏览器事实显示读取或执行状态；快照也不能包装成持续监视。
3. **不复制不透明的可用性门槛。** 样本 5、6 反映用户不知道为什么能用或不能用，原因本身仍未知。我们应区分网络、鉴权、额度、服务能力与组织策略；不从这些帖子导出当前官方地区名单、付费额度或“必须永久免费”的产品承诺。

## 对当前项目的范围约束

本台账是下一阶段取舍的输入，不是新需求清单，不重新选择 DSH 底座，不改变已经确认的会话/标签共享规则，不表示我方已复现任何 Gemini 故障，也没有完成 Aegis 原生窗口验收。正文引用、通知、计算工具等超出已实现部分的方向，均需另立范围与验证。
