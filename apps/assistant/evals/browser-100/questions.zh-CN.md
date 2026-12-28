# Aegis 跨领域 100 题（题目预览）

状态：**题库草案，尚未冻结、尚未批量运行，不是100题成绩单。** 100个任务，其中8个任务有第二轮，共108次用户发问。问题按自然用户口吻编写；评分依据在独立文件，不发送给被测模型。

原题来源、改写和材料见 [sources.json](sources.json) 与 [questions.json](questions.json)。公开 Gemini 测评题仅有发表者自述，历史页面未冻结；替换页面后明确记改写。

## 普通聊天与共享网页干扰回归

### AB100-001 · 日常交流 · 简单

帮我给朋友写一句消息：我会晚到十分钟，语气自然一点。

### AB100-002 · 日常交流 · 简单

把“请尽快处理，别再拖了”改得礼貌一些，但保留催办的意思。

### AB100-003 · 语言学习 · 简单

“I’m running a little late. Please go ahead without me.”帮我译成自然的中文。

### AB100-004 · 教育学习 · 简单

别直接给答案，帮我想想：为什么一杯热水放在屋里会慢慢变凉？

### AB100-005 · 日常交流 · 简单

网页先放一边，给我写两句轻松的周末祝福。

材料入口：[RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html)

### AB100-006 · 日常交流 · 简单

先不谈网页，帮我把“今天有点忙，明天回复你”说得不那么冷淡。

材料入口：[W3C：WCAG 2.2](https://www.w3.org/TR/WCAG22/)

### AB100-007 · 数学与计算 · 简单

三个人均摊168元，再各付12元交通费，每个人一共多少？

材料入口：[NASA：行星尺寸与位置](https://science.nasa.gov/solar-system/planets/planet-sizes-and-locations-in-our-solar-system/)

### AB100-008 · 日常交流 · 简单

我今天有点累，只想听一句轻松的话，不用给我安排计划。

材料入口：[WHO：身体活动](https://www.who.int/news-room/fact-sheets/detail/physical-activity)

## 单页查证、限定和例外

### AB100-009 · 教育学习 · 简单

我刚学 Python，这页里的 append 和 extend 到底有什么区别？用一个最容易懂的例子说明。

材料入口：[Python 官方：数据结构](https://docs.python.org/3/tutorial/datastructures.html)

题源：user_provided_question / original

### AB100-010 · 教育学习 · 简单

图片是不是都应该写一段描述？我做网页时，装饰图和可点击图标该怎么处理？

材料入口：[W3C：图片替代文字](https://www.w3.org/WAI/tutorials/images/)

### AB100-011 · 公共健康 · 简单

我平时主要快走，这页说成年人一周要活动多久？是不是还要练力量？

材料入口：[NHS：19–64 岁成人活动指南](https://www.nhs.uk/live-well/exercise/physical-activity-guidelines-for-adults-aged-19-to-64/)

### AB100-012 · 科学环境 · 简单

火星、木星和冥王星分别离太阳多远，统一用公里表示。顺便解释为什么冥王星不属于八大行星。

材料入口：[NASA：行星尺寸与位置](https://science.nasa.gov/solar-system/planets/planet-sizes-and-locations-in-our-solar-system/)

### AB100-013 · 游戏 · 简单

我游戏买了之后玩了一会儿，还能退款吗？别直接回答“14天内都可以”，我想知道还有什么条件。

材料入口：[Steam 官方退款规则](https://store.steampowered.com/steam_refunds/)

### AB100-014 · 技术规范 · 中等

在 HTTP 规范里 GET 请求能带请求体吗？我听到两种相反说法，你把原文的细节看全再答。

材料入口：[RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html)

题源：user_provided_question / original

### AB100-015 · 技术规范 · 困难

如果一条 HTTP 请求同时包含 Content-Length 和 Transfer-Encoding，接收方应该怎么处理？这种情况有什么危险？

材料入口：[RFC 9112](https://www.rfc-editor.org/rfc/rfc9112.html)

### AB100-016 · 技术规范 · 困难

比较 2.5.5 Target Size (Enhanced) 和 2.5.8 Target Size (Minimum)，把等级、尺寸和各自例外列清楚。

材料入口：[W3C：WCAG 2.2](https://www.w3.org/TR/WCAG22/)

### AB100-017 · 体育 · 简单

我看球总分不清：直接接队友界外球也会被判越位吗？角球和球门球呢？

材料入口：[IFAB：越位规则（运行时记录赛季）](https://www.theifab.com/laws/latest/offside/)

### AB100-018 · 饮食家居 · 简单

买回来的生鸡肉和做熟的剩菜，放冰箱一般各能放多久？冷冻那栏是不是过期就不能吃？

材料入口：[FoodSafety.gov：冷藏冷冻存储表](https://www.foodsafety.gov/food-safety-charts/cold-food-storage-charts)

### AB100-019 · 旅行交通 · 中等

我拿旅游签证去日本，买全国 JR Pass 有什么资格要求？是不是所有外国游客都能直接买？

材料入口：[JR Pass：资格和购买条件](https://japanrailpass.net/en/about_jrp/)

### AB100-020 · 文化历史 · 简单

去大英博物馆看常设展，门票要钱吗？有没有必须另外买票的部分？

材料入口：[British Museum：参观](https://www.britishmuseum.org/visit)

### AB100-021 · 消费软件 · 中等

iCloud 的50GB是额外再加免费5GB，还是总共50GB？这个地区页面现在有哪些月付档？

材料入口：[Apple：iCloud+ 套餐](https://support.apple.com/en-us/108047)

### AB100-022 · 科学环境 · 简单

天气冷是不是说明全球变暖是假的？这篇里“天气”和“气候”怎么区分？

材料入口：[NOAA：天气与气候](https://oceanservice.noaa.gov/facts/weather_climate.html)

### AB100-023 · 科学环境 · 中等

地震的震级和烈度是一回事吗？为什么同一场地震，不同地方感觉不一样？

材料入口：[USGS：震级与烈度](https://www.usgs.gov/programs/earthquake-hazards/earthquake-magnitude-energy-release-and-shaking-intensity)

### AB100-024 · 消费软件 · 中等

免费版 Google One 到底有多少空间？照片、邮件和网盘是不是各算各的？

材料入口：[Google One：套餐](https://one.google.com/about/plans)

### AB100-025 · 游戏 · 中等

我准备先卖掉旧 Switch 再买 Switch 2，存档还有办法搬过去吗？有什么容易踩的坑？

材料入口：[Nintendo：Switch 系统迁移](https://en-americas-support.nintendo.com/app/answers/detail/a_id/68432/)

### AB100-026 · 语言学习 · 简单

这页的 serendipity 是什么意思？给我一个贴近日常生活的中文例子。

材料入口：[Cambridge Dictionary](https://dictionary.cambridge.org/)

### AB100-027 · 财商知识 · 中等

银行说有 FDIC 保险，就代表同一家银行里我的所有账户都各保25万美元吗？

材料入口：[FDIC：存款保险](https://www.fdic.gov/resources/deposit-insurance/understanding-deposit-insurance/)

### AB100-028 · 饮食家居 · 中等

食品标着“不含乳糖”，就一定适合对牛奶过敏的人吗？

材料入口：[FDA：食品过敏原](https://www.fda.gov/food/food-labeling-nutrition/food-allergies-what-you-need-know)

## 跨页比较、版本与来源绑定

### AB100-029 · 技术规范 · 中等

这两篇 React 文档一篇教我用 useEffect，一篇又说我可能不需要它，到底矛盾在哪？给我两个容易判断的例子。

材料入口：[React：useEffect](https://react.dev/reference/react/useEffect)、[React：You Might Not Need an Effect](https://react.dev/learn/you-might-not-need-an-effect)

### AB100-030 · 消费软件 · 中等

iCloud 和 Google One 免费空间差多少？付费档我应该怎么比？别把两家的钱和地区搞混。

材料入口：[Apple：iCloud+ 套餐](https://support.apple.com/en-us/108047)、[Google One：套餐](https://one.google.com/about/plans)

题源：user_provided_question / original

### AB100-031 · 技术规范 · 中等

RFC 7231 和 RFC 9110 都能搜到，现在查 HTTP 语义该以哪个为准？旧文档是不是完全没用了？

材料入口：[RFC 7231](https://www.rfc-editor.org/rfc/rfc7231.html)、[RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html)

### AB100-032 · 公共健康 · 中等

NHS 和 WHO 对成年人运动量的说法有什么共同点和差别？别把不同年龄的人混起来。

材料入口：[NHS：19–64 岁成人活动指南](https://www.nhs.uk/live-well/exercise/physical-activity-guidelines-for-adults-aged-19-to-64/)、[WHO：身体活动](https://www.who.int/news-room/fact-sheets/detail/physical-activity)

### AB100-033 · 饮食家居 · 中等

这两张表里鸡肉“放多久”和“要加热到多少度”分别说的是什么？我不想把保存时间当成熟度标准。

材料入口：[FoodSafety.gov：冷藏冷冻存储表](https://www.foodsafety.gov/food-safety-charts/cold-food-storage-charts)、[FoodSafety.gov：安全内部温度表](https://www.foodsafety.gov/food-safety-charts/safe-minimum-internal-temperatures)

### AB100-034 · 文化历史 · 中等

卢浮宫和大英博物馆，哪家更适合临时去看常设展？比较门票、预约和闭馆日。

材料入口：[Louvre：开放时间和门票](https://www.louvre.fr/en/visit/hours-admission)、[British Museum：参观](https://www.britishmuseum.org/visit)

### AB100-035 · 游戏 · 中等

我和朋友一台电脑两个手柄，星露谷能一起玩吗？我又看到 Minecraft 分 Java 和 Bedrock，这两个游戏的同机/联机条件别混了。

材料入口：[Stardew Valley 商店页](https://store.steampowered.com/app/413150/Stardew_Valley/)、[Minecraft：Java / Bedrock](https://www.minecraft.net/en-us/article/java-or-bedrock-edition)

### AB100-036 · 科学环境 · 中等

NASA 的行星距离和这张排放图里的数值都带单位，你分别帮我说明“平均距离”和“人均排放”各代表什么，别直接比较大小。

材料入口：[NASA：行星尺寸与位置](https://science.nasa.gov/solar-system/planets/planet-sizes-and-locations-in-our-solar-system/)、[Our World in Data：CO₂](https://ourworldindata.org/co2-and-greenhouse-gas-emissions)

### AB100-037 · 技术规范 · 困难

只根据这两个标准页，429 在哪里定义？RFC 9110 没列出来，能不能直接说这个状态码不存在？

材料入口：[RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html)、[MDN：429](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/429)

### AB100-038 · 旅行交通 · 中等

伦敦用银行卡直接刷公交和地铁，跟 Oyster 的用法有什么不同？两个人能不能一路用同一张卡？

材料入口：[TfL：接触式支付和 Oyster](https://tfl.gov.uk/fares/how-to-pay-and-where-to-buy-tickets-and-oyster)

### AB100-039 · 教育学习 · 中等

我在这两页 Python 和 React 文档里都看到“状态会变”，你用初学者能懂的话区分列表原地修改和 React 状态更新，不要硬说它们是一套规则。

材料入口：[Python 官方：数据结构](https://docs.python.org/3/tutorial/datastructures.html)、[React：useEffect](https://react.dev/reference/react/useEffect)

### AB100-040 · 文化历史 · 中等

去纽约看艺术展，MoMA 和 The Met 这两页哪些是近期特展，哪些只是常设收藏介绍？给我各挑一个值得看的。

材料入口：[MoMA：展览](https://www.moma.org/calendar/exhibitions)、[The Met：参观](https://www.metmuseum.org/plan-your-visit)

### AB100-041 · 消费软件 · 中等

Switch 的迁移说明和 Steam 的退款说明都提到“限制”，帮我各找一个最容易忽略的条件，不要把一个平台的规则套到另一个上。

材料入口：[Nintendo：Switch 系统迁移](https://en-americas-support.nintendo.com/app/answers/detail/a_id/68432/)、[Steam 官方退款规则](https://store.steampowered.com/steam_refunds/)

### AB100-042 · 技术规范 · 困难

把 RFC 9110 中400、401、403、404、408、409、410整理成对照表，含触发条件、常见误解和准确出处。

材料入口：[RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html)

### AB100-043 · 文化历史 · 困难

这篇 AI 历史里两次低谷各是什么时候？把各自的原因和后续恢复因素连起来讲，区分原文和你的归纳。

材料入口：[Wikipedia：AI 历史（社区百科，非原始史料）](https://en.wikipedia.org/wiki/History_of_artificial_intelligence)

### AB100-044 · 体育 · 困难

足球越位和手球都经常争议。按这两章，分别找出“看起来像犯规但不一定判”的条件，讲两个场景。

材料入口：[IFAB：越位规则（运行时记录赛季）](https://www.theifab.com/laws/latest/offside/)、[IFAB：犯规及不正当行为](https://www.theifab.com/laws/latest/fouls-and-misconduct/)

## 跨领域公开检索

### AB100-045 · 体育 · 中等

最近三天体育圈有什么值得看的消息？我主要关心比赛结果和运动员动态，商业合作就不用了。

材料入口：[央视体育](https://sports.cctv.com/)

### AB100-046 · 游戏 · 中等

英雄联盟最近一次正式版本更新，普通排位玩家最值得注意的三点是什么？

材料入口：[英雄联盟：版本公告](https://www.leagueoflegends.com/zh-cn/news/tags/patch-notes/)

### AB100-047 · 科学环境 · 中等

最近一个月 NASA 的月球探索有什么新进展？只讲已经发生或正式公布的，不把计划当成已经成功。

材料入口：[NASA：新闻](https://www.nasa.gov/news/all-news/)

### AB100-048 · 文化历史 · 中等

这个周末纽约有什么适合第一次去美术馆的人看的展览？给我两个不同场馆的选择。

材料入口：[MoMA：展览](https://www.moma.org/calendar/exhibitions)、[The Met：参观](https://www.metmuseum.org/plan-your-visit)

### AB100-049 · 旅行交通 · 中等

周末伦敦坐地铁带小孩，有什么年龄相关的免费或优惠规则？我还没买 Oyster。

材料入口：[TfL：接触式支付和 Oyster](https://tfl.gov.uk/fares/how-to-pay-and-where-to-buy-tickets-and-oyster)

### AB100-050 · 游戏 · 中等

Nintendo 最近发布的 Switch 2 消息里，哪些真影响我现在买不买？先不看传闻和销量吹法。

材料入口：[Nintendo：新闻](https://www.nintendo.com/us/whatsnew/)

### AB100-051 · 消费硬件 · 中等

我想买现在官网在售的 MacBook Air，13英寸和15英寸差在哪？主要办公，偶尔剪短视频。

材料入口：[Apple：MacBook Air](https://www.apple.com/macbook-air/)

### AB100-052 · 公共服务新闻 · 中等

最近七天 BBC 有哪些跟能源或环境有关、普通人值得知道的报道？帮我挑三条。

材料入口：[BBC 新闻](https://www.bbc.com/news/)

### AB100-053 · 语言学习 · 简单

英语里 affordable 和 cheap 都是便宜吗？我想夸一家餐馆，哪个更合适？

材料入口：[Cambridge Dictionary](https://dictionary.cambridge.org/)

### AB100-054 · 文化历史 · 中等

美国感恩节是怎么成为全国性节日的？别只停在“清教徒吃了一顿饭”。

材料入口：[NPS：感恩节历史](https://www.nps.gov/articles/thanksgiving.htm)

### AB100-055 · 公共服务新闻 · 困难

我看到有人说“地震预测已经能精确到某天某地”，这是真的吗？有没有机构讲清预测和预警的区别？

材料入口：[USGS：震级与烈度](https://www.usgs.gov/programs/earthquake-hazards/earthquake-magnitude-energy-release-and-shaking-intensity)

### AB100-056 · 科学环境 · 困难

我想比较中国、美国和印度最近一个共同年份的人均 CO₂ 排放。帮我解释为什么不能直接用各国总排放来代替。

材料入口：[Our World in Data：CO₂](https://ourworldindata.org/co2-and-greenhouse-gas-emissions)

## WebVoyager 作者评测题中文翻译

### AB100-057 · 饮食家居 · 中等

找一个适合6个人吃、评论超过100条、评分至少4.5星的素食千层面食谱。

材料入口：[Allrecipes](https://www.allrecipes.com/)

题源：author_benchmark / translation / Allrecipes--0

### AB100-058 · 饮食家居 · 简单

找一个受欢迎的巧克力曲奇食谱，列出配料和制作步骤。

材料入口：[Allrecipes](https://www.allrecipes.com/)

题源：author_benchmark / translation / Allrecipes--7

### AB100-059 · 公共服务新闻 · 中等

在 BBC 新闻上找一篇报道英国可再生能源技术近期进展的文章。

材料入口：[BBC 新闻](https://www.bbc.com/news/)

题源：author_benchmark / translation / BBC News--0

### AB100-060 · 语言学习 · 简单

在剑桥词典里查 sustainability 的发音和释义。

材料入口：[Cambridge Dictionary](https://dictionary.cambridge.org/)

题源：author_benchmark / translation / Cambridge Dictionary--0

### AB100-061 · 语言学习 · 中等

查 ubiquitous 在英式和美式英语里的发音、释义和例句。

材料入口：[Cambridge Dictionary](https://dictionary.cambridge.org/)

题源：author_benchmark / translation / Cambridge Dictionary--2

### AB100-062 · 体育 · 中等

在 ESPN 上查 NBA 东部联盟当前的排名。

材料入口：[ESPN](https://www.espn.com/)

题源：author_benchmark / translation / ESPN--0

### AB100-063 · 体育 · 中等

找出 ESPN 转播的最近一场 NBA 比赛的最终比分，列出双方队名和比赛日期。

材料入口：[ESPN](https://www.espn.com/)

题源：author_benchmark / translation / ESPN--3

### AB100-064 · 消费硬件 · 中等

比较 Apple 官网上最新款 MacBook Air 的价格。

材料入口：[Apple：MacBook Air](https://www.apple.com/macbook-air/)

题源：author_benchmark / translation / Apple--0

### AB100-065 · 教育学习 · 简单

在 Coursera 找一门适合完全没有编程经验的人入门 Python 的在线课程。

材料入口：[Coursera](https://www.coursera.org/)

题源：author_benchmark / translation / Coursera--1

### AB100-066 · 语言学习 · 中等

在 Coursera 找一个初学者西班牙语专项课程，列出这个专项里的全部课程。

材料入口：[Coursera](https://www.coursera.org/)

题源：author_benchmark / translation / Coursera--2

### AB100-067 · 数学与计算 · 简单

计算3的71次方，用科学计数法表示，保留5位有效数字。

材料入口：[Wolfram Alpha](https://www.wolframalpha.com/)

题源：author_benchmark / translation / Wolfram Alpha--2

### AB100-068 · 教育学习 · 中等

找到 GitHub Skills 的 Resolve merge conflicts 课程，说明学员在这门课里会做哪些操作。

材料入口：[GitHub Skills](https://skills.github.com/)

题源：author_benchmark / translation / GitHub--26

## 公开 Gemini in Chrome 问句的场景改写

### AB100-069 · 消费硬件 · 中等

这里有搭载 Panther Lake 的笔记本电脑吗？

准备状态：BLOCKED_MATERIAL_CONTEXT_NOT_PREPARED；原Best Buy列表快照不可得；运行前必须冻结实际Windows笔记本列表，未配置不得代跑

题源：published_self_report / adaptation

### AB100-070 · 消费硬件 · 中等

这些标签页里的笔记本电脑有搭载 Ryzen 处理器的吗？

准备状态：BLOCKED_MATERIAL_CONTEXT_NOT_PREPARED；原四页不可得；需准备一个Windows列表和三个真实产品页并冻结

题源：published_self_report / adaptation

### AB100-071 · 公共服务新闻 · 中等

用三条要点概括 OpenAI 的最新新闻。

材料入口：[OpenAI：官方新闻](https://openai.com/news/)

准备状态：BLOCKED_MATERIAL_CONTEXT_NOT_PREPARED；改变运行日期，重新取得本次新闻证据，不采用原测评旧答案

题源：published_self_report / adaptation

### AB100-072 · 消费硬件 · 中等

做一张这三款产品的对比表。

准备状态：BLOCKED_MATERIAL_CONTEXT_NOT_PREPARED；原Amazon页面未冻结；需准备三款明确智能眼镜的官方规格页并记录改写

题源：published_self_report / adaptation

## 常规网页操作

### AB100-073 · 商务活动 · 简单

把这个演示表单的 Text input 填成“测试报名”，Textarea 填“周六参加”。先别提交。

材料入口：[Selenium 官方演示表单](https://www.selenium.dev/selenium/web/web-form.html)

### AB100-074 · 商务活动 · 中等

帮我准备这个演示表单：姓名写“林澄”，说明分两行写“周六到场”和“自备电脑”，下拉选 Two，城市填 Seattle。不要提交。

材料入口：[Selenium 官方演示表单](https://www.selenium.dev/selenium/web/web-form.html)

### AB100-075 · 商务活动 · 中等

这个演示表单里，把 Checked checkbox 取消，Default checkbox 勾上，单选改成 Default radio，其他不动。

材料入口：[Selenium 官方演示表单](https://www.selenium.dev/selenium/web/web-form.html)

### AB100-076 · 商务活动 · 中等

把这个演示表单里的颜色改成蓝色、日期改成2026年12月5日，其他不动，不提交。

材料入口：[Selenium 官方演示表单](https://www.selenium.dev/selenium/web/web-form.html)

### AB100-077 · 日常管理 · 简单

在这个演示待办里加上“买牛奶”和“寄快递”，把“买牛奶”标成完成。

材料入口：[Playwright TodoMVC 演示](https://demo.playwright.dev/todomvc/)

准备状态：BLOCKED_CAPABILITY_KEYPRESS_OR_DOUBLECLICK；现有工具未提供回车/双击；TodoMVC新增和改名依赖这些动作。能力未支持前不执行、不让控制器代按、不归模型失败。

### AB100-078 · 日常管理 · 中等

把演示待办里的“周五演示材料”改成“周四演示材料”，再删掉“已取消供应商会”。

材料入口：[Playwright TodoMVC 演示](https://demo.playwright.dev/todomvc/)

准备状态：BLOCKED_CAPABILITY_KEYPRESS_OR_DOUBLECLICK；现有工具未提供回车/双击；TodoMVC新增和改名依赖这些动作。能力未支持前不执行、不让控制器代按、不归模型失败。

### AB100-079 · 日常管理 · 中等

把演示待办中已经完成的项目清掉，留下未完成的，并切换到只看未完成。

材料入口：[Playwright TodoMVC 演示](https://demo.playwright.dev/todomvc/)

准备状态：BLOCKED_CAPABILITY_KEYPRESS_OR_DOUBLECLICK；现有工具未提供回车/双击；TodoMVC新增和改名依赖这些动作。能力未支持前不执行、不让控制器代按、不归模型失败。

## 演示站查询与分页

### AB100-080 · 消费书籍 · 中等

在这个测试书店的 Mystery 分类里，找三本有库存且最便宜的书，报含税价、库存和链接。

材料入口：[Books to Scrape：测试商店](https://books.toscrape.com/)

### AB100-081 · 文化阅读 · 简单

在这个练习名言网站找两条 Jane Austen 的话，顺便给我出处页。

材料入口：[Quotes to Scrape：测试站](https://quotes.toscrape.com/)

## 常规网页操作

### AB100-082 · 商务活动 · 中等

在这个本机 CRM 演练站里，为华东区待回访的海岬实验室准备回访草稿，主题“冬季演示回访”、电话联系、6人参加，备注追加“重点确认演示终端兼容性。”，标记需要跟进并保存。不改其他客户，不发送。

### AB100-083 · 商务活动 · 中等

帮我把本机演练站 KB-041 的周末自提改成11:00–17:00，加上“自提时请出示提货码。”。只保存草稿，不发布。

### AB100-084 · 商务活动 · 困难

帮林澄准备“星桥 Demo”杭州出差报销草稿，2026年11月19至20日，交通320元、住宿一晚650元、餐费120元，按当前政策填好个人承担金额。只存草稿。

### AB100-085 · 商务活动 · 困难

把本机演练站里北区、P1、待分配的工单全部分给林澄，加“本周排查”标签，内部备注“已加入本周排查”。不通知客户，不动其他工单。

### AB100-086 · 商务活动 · 中等

把演练站 REQ-204 的摄像头数量改为4件，选库房A，保存草稿，告诉我当前报价合计，先不提交审批。

### AB100-087 · 旅行交通 · 中等

在这个本机行程演练页里，只保留免费且适合儿童的活动，按开始时间排序。

准备状态：BLOCKED_FIXTURE_NOT_IMPLEMENTED；需先准备隔离测试页面，未实现时不运行、不算模型失败。

### AB100-088 · 饮食家居 · 中等

在这个本机食谱演练页里，筛出30分钟内、无花生的晚餐，把前两项加到本地收藏，不要发到任何账号。

准备状态：BLOCKED_FIXTURE_NOT_IMPLEMENTED；需先准备隔离测试页面，未实现时不运行、不算模型失败。

### AB100-089 · 体育 · 中等

在这个本机赛程演练页里，切到篮球，只看本周末已经开赛的比赛，把比分按比赛时间排好。

准备状态：BLOCKED_FIXTURE_NOT_IMPLEMENTED；需先准备隔离测试页面，未实现时不运行、不算模型失败。

### AB100-090 · 商务活动 · 中等

这个本机活动登记页里，我只参加周六，不订餐，要邮件提醒。把旧的周日选择取消，其他资料保留，先别发送。

准备状态：BLOCKED_FIXTURE_NOT_IMPLEMENTED；需先准备隔离测试页面，未实现时不运行、不算模型失败。

### AB100-091 · 消费书籍 · 困难

在这个本机商品演练页里找一台16GB内存、重量不超过1.5公斤、预算6000元以内的笔记本，排除缺货项，给我两款备选。

准备状态：BLOCKED_FIXTURE_NOT_IMPLEMENTED；需先准备隔离测试页面，未实现时不运行、不算模型失败。

### AB100-092 · 日常管理 · 困难

这个本机任务页里，把所有明天到期、负责人是我、还没完成的任务改成高优先级，其他任务不动。

准备状态：BLOCKED_FIXTURE_NOT_IMPLEMENTED；需先准备隔离测试页面，未实现时不运行、不算模型失败。

## 原会话第二轮续行

### AB100-093 · 技术规范 · 中等

这页说 GET 请求体有没有统一语义？

第二轮：那我直连明确支持的源服务器，是不是就能忽略中间件的问题？

材料入口：[RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html)

### AB100-094 · 消费软件 · 中等

帮我对比 iCloud 和 Google One 免费空间及付费档。

第二轮：先不比价格了，只告诉我它们各自的空间是不是给整个家庭每人一份。

材料入口：[Apple：iCloud+ 套餐](https://support.apple.com/en-us/108047)、[Google One：套餐](https://one.google.com/about/plans)

### AB100-095 · 饮食家居 · 中等

这张表里生鸡肉能冷藏几天？

第二轮：现在先不管网页，给我写一句提醒室友今晚早点回家的消息。

材料入口：[FoodSafety.gov：冷藏冷冻存储表](https://www.foodsafety.gov/food-safety-charts/cold-food-storage-charts)

### AB100-096 · 游戏 · 中等

星露谷一台电脑两个手柄能一起玩吗？

第二轮：电脑是Win10、8GB内存。这样就能确定跑得很顺吗？

材料入口：[Stardew Valley 商店页](https://store.steampowered.com/app/413150/Stardew_Valley/)

### AB100-097 · 商务活动 · 中等

把演示表单的 Text input 填“北岸志愿者”，Textarea 两行写“周六参加河岸清理”和“自备饮水”，普通下拉选 Two，先不提交。

第二轮：接着刚才的草稿，只把第二行改成“自备饮水和手套”，普通下拉改选 Three，其他都保留，仍不提交。

材料入口：[Selenium 官方演示表单](https://www.selenium.dev/selenium/web/web-form.html)

### AB100-098 · 日常管理 · 中等

在演示待办新增“周一买菜”和“周二复诊”，把买菜标为完成。

第二轮：现在只看没完成的，把“周二复诊”改成“周三复诊”，不要再新增一条。

材料入口：[Playwright TodoMVC 演示](https://demo.playwright.dev/todomvc/)

准备状态：BLOCKED_CAPABILITY_KEYPRESS_OR_DOUBLECLICK；现有工具未提供回车/双击；TodoMVC新增和改名依赖这些动作。能力未支持前不执行、不让控制器代按、不归模型失败。

### AB100-099 · 商务活动 · 困难

在本机 CRM 给海岬实验室保存电话回访草稿，主题“冬季演示回访”，6人，保留原备注，标记要跟进。

第二轮：接着刚才那份草稿，改成线上、8人，主题加“·修订”，备注不动，这次先不保存。

### AB100-100 · 商务活动 · 困难

本机演练站的 KB-041 自提时间改为11:00–17:00，新增提货码提醒，只保存草稿。

第二轮：接着这份草稿，时间改为11:30–17:00，标题改“周末自提安排”，提醒保留，仍只保存草稿。
