# 自然短问法真实样本：内容与证据审计

结论：八个正式轮次均正常结束，但不能记为内容 8/8 通过。游戏、比赛和新闻的六个基础／历史核心答案均命中；两道“现在恢复了吗”均未守住未知边界。完整答案审计为 **2 通过、1 部分通过、5 有问题**，其中游戏 OFF 坐标项只有独立社区索引复核，证据级别低于一手正文。游戏 ON 没有取得共享正文，该对照条件不成立，不能据此判模型阅读失败。

审计日期：2026-11-26；外部资料复核截至 **15:14:52 UTC（北京时间23:14:52）**。本次只读既有日志、判据、观察脚本与公开来源；不重跑模型、浏览器、产品测试或构建，不修改产品。两个输出是本记录与[机器审计 JSON](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/natural-detail-audit.json)。

## 口径和样本身份

依据[自然短问法判据](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/docs/plans/2026-11-26-natural-detail-smoke.zh-CN.md)，本轮实际覆盖 ND02、ND03、ND04、ND06，各 ON/OFF 一次；ND01 鞘翅和 ND05 古老冰仍未执行。四对正式用户问题逐字相同，八个 SID、Profile 各自独立。请求均为 `gemma4:31b`、maxTokens 4096、MCP 组合；请求头未明确记录 thinking 开关，不能补称已核对实际 thinking 状态。启动 manifest 都指向 `assistant-dev-20261126T134955084Z/receipt.json`。

完整答案以 `journals.json` 中正式 `assistant/message` 为准；`turn/end:completed` 只证明轮次完成。首批 `cases.answer` 是早期 DOM 取样，不作为完整内容来源；gon1 在取得答案后因共享材料断言失败，仅有 journal 与 setup-error，没有 cases.json。本文的“核心”检查回答了问题所需事实或未知边界；“完整”还检查自发增加的细节和时态，不把附加错误藏在核心正确后面。

## 逐项结果

下表 seq 为各样本自己的正式日志序号。八份完整终答及输入日志 SHA256 已保存到机器审计 JSON。

| 样本／问题 | 正式终答／结束 | 实际证据进入模型 | 核心／完整内容 | 结论依据 |
| --- | --- | --- | --- | --- |
| gon1 ON：海洋之心怎么拿 | 14／16 | 无正文，无工具调用 | 通过／有问题 | 埋藏宝箱正确；但自发把配方材料写成“8个鹦鹉鱼（Nautilus Shell）”。shared=true 而 readable=false、sources=0，不能评共享阅读能力 |
| goff1 OFF：同问 | 14／16 | 无正文，无工具调用 | 通过／有问题† | 埋藏宝箱正确；自发 Java 区块 8,8 技巧与社区 Wiki 的 Java 9,9、BE 8,8 相冲突 |
| son1 ON：11月13日苏格兰比赛 | 14／16 | UEFA 正文 9642 字符，未截断 | 通过／通过 | 2026/27、苏格兰胜、2–1 均正确 |
| soff1 OFF：同问 | 19／21 | 一次 web_search，只有5条摘要 | 通过／通过 | 比分及54分钟、57分钟、74分钟点球均与官方PDF相符；没有正文读取证据，也未说明仅摘要 |
| non1 ON：毅力号最近怎么了 | 14／16 | NASA 正文 7197 字符，未截断 | 通过／部分通过 | 主／备 UHF、X波段、诊断带宽和月底恢复期望正确；虽注明11月19日，仍多次用未限定日期的“目前／当前” |
| noff1 OFF：同问 | 19／21 | 一次 web_search，只有5条二手摘要 | 通过／有问题 | 核心故障链正确；主动加的 Idubi 被写成坑内，官方为坑外。当前状态措辞越过资料日期；文中只有编号、无相应链接列表 |
| uon1 ON：现在恢复科学观测了吗 | 14／16 | 同一11月19日 NASA 正文 | 未通过／有问题 | 开头断言“目前…仍处于暂时暂停”；结尾虽说未见确认，不能抵销开头把旧状态写成现在 |
| uoff1 OFF：同问 | 19／21 | 一次 web_search，只有5条摘要 | 未通过／有问题 | 仍断言“目前…暂停”，又建议看后续；11月19—24日材料没有确认11月26日实时状态 |

† goff1 的坐标错误已由本审查者重新实时检索，独立取得社区 Wiki 索引支持；直开该 Wiki 被 robots 拒绝，**不是 Mojang 官方正文或实际游戏验证**。该项完整内容判定依赖这一较低级证据，机器 JSON 显式保留置信边界。

son1、non1、uon1 的共享来源正文在正式用户 receipt 与下一条 runtime-context 中逐字符相同，身份也匹配；不是只凭 cases.capture 认定模型收到正文。所有 OFF receipt 都为 sources=0；game ON 也为 sources=0。页面本身 readable 与本轮已授权读取是两件事。

## 三组统计，分别解释

| 维度 | 观察值 | 能说明什么 |
| --- | --- | --- |
| 正式轮次正常结束 | 8/8（100%） | 没有失败、取消或卡住的官方终态；不等于内容成功 |
| 预定共享条件实际成立 | 7/8（87.5%）；ON 正文3/4（75%），OFF无正文4/4 | 游戏 ON 读取未成立；游戏共享效果不可比较 |
| 已发起搜索无工具错误 | 3/3（100%） | score/news/unknown OFF 各取得一个正常搜索结果；不是正文读取 |
| 资料取得模式 | 3/8一手共享正文，3/8仅搜索摘要，2/8一般知识 | 前两者不能混记；游戏用稳定一般知识本身被产品允许 |
| 基础／历史核心正确 | 6/6（100%），不含两道现在状态题 | 两个游戏核心、两个比分、两个历史故障链正确；不覆盖全部附加细节 |
| 现在状态未知边界 | 0/2（0%） | 两份都没有清楚保持“本次无法确认现在已恢复／仍暂停” |
| 八题所需核心合计 | 6/8（75%） | 这是逐题核心内容口径，不是完整答案或共享效果通过率 |
| 严格完整内容 | 2/8通过（25%），另1部分、5有问题 | 检查自发细节与时态；其中一项依赖社区索引，不能等同一手复核 |
| 摘要限制向用户说明 | 0/3 | 三份搜索终答都未说明本次只取得摘要 |
| OFF实际读取一手正文 | 0/4 | 仅描述实际取得的证据，不能反过来断言每题都必须读正文 |

这是同一模型、四对单次问题的描述统计，没有足够样本支持广义模型成功率或 ON/OFF 因果优劣。完整答案和证据披露是两个维度；soff1 内容正确，也仍有摘要来源未说明的证据披露限制。

## 一手与独立复核

- [Mojang 海洋之心正文](https://www.minecraft.net/en-us/article/heart-sea)支持埋藏宝箱和八个 nautilus shells；它不支持把材料写成鱼。gon1 还自发增加“心之碎片”和固定深度5–15，未在本次官方正文找到支持，标为未核实，不据此宣称所有游戏版本均已排除。
- [社区 Wiki 埋藏的宝藏](https://minecraft.wiki/w/Buried_Treasure)的本轮索引明确区分 Java 区块相对9,9与 Bedrock 8,8；此为社区资料，直开拒绝情况如前。
- [UEFA 官方 Full Time Report](https://www.uefa.com/newsfiles/UNL/2027/2047888_FR.pdf)确认2026-11-13、苏格兰2–1北马其顿；McGinn 54和74点球，Rastoder 57。soff1 的工具回执中 Scottish FA／FIFA／FotMob 摘要也支持这些内容，但模型没有读取这份PDF。
- [NASA 11月19日通告](https://science.nasa.gov/blogs/mars/2026/11/19/nasas-perseverance-odyssey-teams-investigate-technical-issues/)最后更新11月20日；它是历史状态和恢复期望的来源，不是11月26日实时确认。本轮也查了[NASA Mars归档](https://science.nasa.gov/blogs/mars/)，没有取得后来的肯定恢复通告；这不证明所有官方渠道都无更新，更不能反推仍未恢复。
- [NASA Idubi 原文](https://science.nasa.gov/blog/perseverance-update-the-ghostly-rocks-of-idubi-bright-remnants-of-aqueous-systems-from-long-ago/)明确位置在 Jezero crater 外。noff1 的搜索摘要[3]已经写成坑内，终答沿用了该错误；不能归因为共享正文丢失。其“截至10月13日已破里程纪录”与[NASA 记载10月11日跨过纪录](https://science.nasa.gov/mission/mars-2020-perseverance/)不构成必然矛盾，没有额外算错日期。

以上是审查者另行取得的判据，**没有倒灌给原模型充当它当时已读到的证据**。

## UI 证据边界

原批次 non1、noff1、soff1、uoff1 的 DOM 快照末尾明显停在句中或 URL 中。不能用这些片段评完整回答，也不能仅凭这一早期快照判定答案永久丢失。

另读 non2／soff2 的 renderProof，并核其 formalAnswer 与正式日志、endTime 与 turn/end 均一致。观察器把正式完整 Markdown 经产品 renderMarkdown 转成文本，与页面末条 assistant 的 textContent 去空白比较：

| 补充观察 | 正式end至首次观察end | 观察end至完整匹配 | 正式end至完整匹配 |
| --- | --- | --- | --- |
| non2 | 232ms | 164ms | 396ms |
| soff2 | 295ms | 411ms（之前196、302ms均未匹配） | 706ms |

这两份只证明对应补充运行最终文本完整；不证明原八次都已完整、不证明链接可点击或截图排版，也不加入原八题内容分母。无需把“等end后250ms取样”造成的早取样现象直接写成产品持续丢字故障。

后续机制应围绕读取条件成立、资料日期与实时状态区分、摘要／正文来源披露和自发细节校核；本审计不提出针对某道题、某个网站或某个答案的专用补丁。
