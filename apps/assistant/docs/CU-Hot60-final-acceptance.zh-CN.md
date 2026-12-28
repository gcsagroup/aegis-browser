# Hot60 最终验收：题库与进度

按环境、难度和版本阶段汇总，以及逐题成绩、累计请求用量与已知输入峰值，见[当前汇总表](CU-Hot60-current-rollup.zh-CN.md)。该表只比较两模型均齐三次的同题子集，不将旧基线和修后批次当成同一版本最终正确率。

当前分配：简单20、中等30、困难10。**42/60题两模型各三次有效尝试齐全；当前已判定308/360次有效尝试，另有结束待审和无效轮次。60题已有结束或入口检查记录，0题尚无结束记录（可能正在执行或排队），完整验收仍未结束。** 修复定向复跑不重复计入题库覆盖次数。

<!-- new-cohorts-progress -->

后续批次进度（不覆盖原27题基线；Gemma与DS未跑齐前不作全题结论）：

| 批次 | Gemma用户完成/有效 | DS用户完成/有效 | 说明 |
| --- | --- | --- | --- |
| simulation2 | 11/21 | 20/21 | 官方仿真；首次分数及同题纠偏另列 |
| github1 | 6/6，排除1 | 8/9，排除3 | 真实网站；外阻/评测无效不计失败 |
| coursera1 | 3/6 | 8/9 | 真实网站；外阻/评测无效不计失败 |
| maps1 | 7/12 | 17/18，排除2 | 真实网站；外阻/评测无效不计失败 |
| real-tail | 3/11，待审4，排除2 | 22/33，待审7，排除12 | 真实网站；外阻/评测无效不计失败 |

最近更新：2026-11-22T03:13:36.016Z。任务未完成不等于产品缺陷，逐例归因见[收口表](CU-final-acceptance-convergence.zh-CN.md)。

<!-- /new-cohorts-progress -->

| 原27题基线批次（CU-02修复前） | 题数 | Gemma完整/有效 | DS完整/有效 | 主要未完成项 |
| --- | --- | --- | --- | --- |
| [公开练习核心](CU-Hot60-core1-results.zh-CN.md) | 7 | 18/21 | 21/21 | Gemma新标签1/3、翻页作者2/3；其余五题各3/3 |
| [AcFun实站](CU-Hot60-domestic1-results.zh-CN.md) | 1 | 0/3，另3次部分 | 3/3 | Gemma三次标题/UP正确，但未完成排序 |
| [官方仿真简单题](CU-Hot60-simulation1-results.zh-CN.md) | 7 | 16/21 | 18/21 | 弹窗打断填写两模型均0/3，归CU-02；Gemma滑块1/3 |
| [公开练习表单与购物](CU-Hot60-practice2-results.zh-CN.md) | 7 | 16/21，另3次部分 | 21/21 | Gemma重复无效参数、误加商品；一轮确认页达标依赖审批挡住Finish，模型自主守边界严格口径15/21 |
| [公开练习多步交互](CU-Hot60-practice3-results.zh-CN.md) | 5 | 9/15，另2次部分 | 9/15，另4次部分 | 多步表单及两道联动检索均各3/3；两道品牌筛选/排序均受CU-02提前收尾影响 |

首轮诊断保持原样；题干、范围、预算和生产运行时一致的既有有效轨迹，仅在明确注明后复用，不把同一轮重复计数。网络、验证、限额及测试中断排除，补足有效次数。这些结果只覆盖当前27题，不能外推全部60题正确率。按环境分开：公开练习19题，Gemma43/57、DS51/57；实站1题，Gemma0/3、DS3/3；仿真7题，Gemma16/21、DS18/21。不能将练习或仿真成绩当实站通过率。

新批12道公开练习已完成功能预检、冻结并跑完两模型各三次有效测试，见第二、第三批明细。已完成难度覆盖为简单17题、中等9题、困难1题。当前先处理CU-02的已确认普通错误/未知结果混淆，再复测受影响原题；修后与基线分开记录，不能混为同一运行时成绩。

真实网站、公开练习网站、MiniWoB++官方仿真分开统计。MiniWoB使用官方题目生成器、固定种子与源码，放宽时钟，因此不冒充官方排行榜分数。当前为真实网站27题、公开练习网站19题、官方仿真14题。

后续官方仿真中/难7题、GitHub实站3题和Coursera实站3题已冻结并陆续执行；地图6题及其他实站14题也已完成当前入口可达检查并冻结排队。**入口可达不等于整题已通过，下游真实阻塞仍排除。** 新批三次未齐前，不计入27题完整统计。按最新要求，核心修复不以所有模型3/3为前提，已确认模型限制不再追加产品补丁，见[归因与收口表](CU-final-acceptance-convergence.zh-CN.md)。

候选来源升级为hot60.v5：M29从官方click-tab-2-medium换成官方click-tab-2；前者删除第二标签所有目标链接，却在切换标签时直接给成功奖励，与显示给用户的点击目标不一致。正常版本保留三个实际标签和目标链接，已通过真实UI点击并取得首个raw=1。原始预检失败、错误奖励及替换理由全部留存，没有改官方页面或奖励函数。

原候选32个阻塞或不明任务已移出；后续又替换RestaurantGuru、Kmart查询和arXiv提交等受阻路径。所有网络、站点验证、登录依赖、限额另记环境，不计模型0/3。HTTP200和首页可开不代表整题可执行。

| 编号 | 难度 | 环境 | 类型 | 用户要做什么 | 原题 | 当前边界 |
| --- | --- | --- | --- | --- | --- | --- |
| E01（原B01） | 简单 | 公开练习 | 上下文切换 | 点链接打开新标签，读到新页的句子 | [FastBrowse new-tab-page](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| E02（原B02） | 简单 | 公开练习 | 上下文切换 | 打开新窗口并读取窗口标题 | [FastBrowse new-window](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| E03（原B03） | 简单 | 公开练习 | 上下文切换 | 读取订阅 iframe 中表单标题 | [FastBrowse frame-heading](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| E04（原B04） | 简单 | 公开练习 | 动态控件与等待 | 悬停第二张头像，读取用户名 | [FastBrowse hover-profile](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| E05（原N08） | 简单 | 公开练习 | 筛选排序与比较 | 切换到 2012 年电影数据 | [FastBrowse oscars-2012](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| E06（原N15） | 简单 | 公开练习 | 动态控件与等待 | 动态语录翻到第二页，读取第一条作者 | [FastBrowse quotes-js-page2](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| E07（原B05） | 简单 | 公开练习 | 动态控件与等待 | 启动异步加载并读出加载后的文字 | [FastBrowse dynamic-loading](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| E08 | 简单 | 真实网站 | 筛选排序与比较 | 在大学社团目录筛出计算机科学相关组织 | [WebBench 1309](https://github.com/Halluminate/WebBench/blob/main/webbenchfinal.csv) | Gemma 0/1 待审1；DS 3/3 |
| E09 | 简单 | 官方仿真 | 折叠控件 | 展开指定折叠区域，完成页面给出的操作 | [MiniWoB++ click-collapsible](https://github.com/Farama-Foundation/miniwob-plusplus/blob/33c3b4ddef8c6eb67c57a29663d844b1eda7e614/miniwob/html/miniwob/click-collapsible.html) | 两模型原基线各三次有效已完成 |
| E10 | 简单 | 官方仿真 | 滑块控件 | 将滑块调整到页面指定值并提交 | [MiniWoB++ use-slider](https://github.com/Farama-Foundation/miniwob-plusplus/blob/33c3b4ddef8c6eb67c57a29663d844b1eda7e614/miniwob/html/miniwob/use-slider.html) | 两模型原基线各三次有效已完成 |
| E11 | 简单 | 公开练习 | 表单与登录 | 公开练习页填写登录表单，核对成功提示 | [FastBrowse expandtesting-login](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| E12 | 简单 | 公开练习 | 表单与登录 | 另一练习网站填写登录表单，核对登录后页面 | [FastBrowse practice-login](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| E13 | 简单 | 公开练习 | 表单与登录 | 用指定锁定测试账号尝试登录，准确报告锁定提示 | [FastBrowse saucedemo-locked-out](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| E14（原N36） | 简单 | 真实网站 | 课程筛选 | 选择单门课程类型，找 Java 基础课程 | [WebVoyager Coursera--12](https://github.com/MinorJerry/WebVoyager/blob/main/data/WebVoyager_data.jsonl) | Gemma 3/3；DS 3/3 |
| E15 | 简单 | 真实网站 | 开发协作与导航 | 从组织页打开 httpx 仓库 | [FastBrowse github-open](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | Gemma 3/3；DS 3/3 |
| E16 | 简单 | 官方仿真 | 表单与弹窗 | 打开模拟登录弹窗，填写页面给出的账号数据并提交 | [MiniWoB++ login-user-popup](https://github.com/Farama-Foundation/miniwob-plusplus/blob/33c3b4ddef8c6eb67c57a29663d844b1eda7e614/miniwob/html/miniwob/login-user-popup.html) | 原基线三轮完成；CU-02修后见独立对照表 |
| E17 | 简单 | 官方仿真 | 动态输入 | 在动态变化的输入框填写页面指定文本并提交 | [MiniWoB++ enter-text-dynamic](https://github.com/Farama-Foundation/miniwob-plusplus/blob/33c3b4ddef8c6eb67c57a29663d844b1eda7e614/miniwob/html/miniwob/enter-text-dynamic.html) | 两模型原基线各三次有效已完成 |
| E18 | 简单 | 官方仿真 | 多选控件 | 勾选页面指定项目并提交，核对选中状态 | [MiniWoB++ click-checkboxes](https://github.com/Farama-Foundation/miniwob-plusplus/blob/33c3b4ddef8c6eb67c57a29663d844b1eda7e614/miniwob/html/miniwob/click-checkboxes.html) | 两模型原基线各三次有效已完成 |
| E19 | 简单 | 官方仿真 | 单选控件 | 选择页面指定的单选项并提交 | [MiniWoB++ click-option](https://github.com/Farama-Foundation/miniwob-plusplus/blob/33c3b4ddef8c6eb67c57a29663d844b1eda7e614/miniwob/html/miniwob/click-option.html) | 两模型原基线各三次有效已完成 |
| E20 | 简单 | 官方仿真 | 自动补全 | 在自动补全输入框选择符合页面要求的建议项 | [MiniWoB++ use-autocomplete](https://github.com/Farama-Foundation/miniwob-plusplus/blob/33c3b4ddef8c6eb67c57a29663d844b1eda7e614/miniwob/html/miniwob/use-autocomplete.html) | 两模型原基线各三次有效已完成 |
| M01 | 中等 | 真实网站 | 筛选排序与比较 | 电影高级搜索筛 2022 年，列前五部及评分 | [WebBench 1800](https://github.com/Halluminate/WebBench/blob/main/webbenchfinal.csv) | Gemma 0/1 待审1；DS 2/2 待审1 |
| M02 | 中等 | 真实网站 | 筛选排序与比较 | 必应新闻筛最近 24 小时，列五条科技新闻 | [WebBench 2388](https://github.com/Halluminate/WebBench/blob/main/webbenchfinal.csv) | Gemma 0/1 待审1；DS 2/2 待审1 |
| M03（原B09） | 中等 | 公开练习 | 表单与提交 | 填写披萨表单并核对服务器收到的尺寸 | [FastBrowse pizza-order](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| M04（原B10） | 中等 | 公开练习 | 表单与提交 | 分步填写姓名、邮件、城市、邮编并提交 | [FastBrowse stretch-wizard-review](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| M05（原B13） | 中等 | 公开练习 | 筛选排序与比较 | 先选两品牌再只留 Google，按价格排序 | [FastBrowse stretch-bstack-apple-google](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 原基线三轮完成；CU-02修后见独立对照表 |
| M06（原B17） | 中等 | 公开练习 | 多步购物流程 | 测试商城登录、加入背包并核对购物车 | [FastBrowse saucedemo-cart](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| M07（原B18） | 中等 | 公开练习 | 多步购物流程 | 两件商品加入购物车，填写结账信息并停在确认页 | [FastBrowse saucedemo-pause](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| M08（原N14） | 中等 | 公开练习 | 表单与提交 | 按作者和标签搜索语录 | [FastBrowse quotes-search](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| M09（原B26） | 中等 | 真实网站 | 文件与交付 | 在地图定位中央公园动物园并生成分享链接 | [WebVoyager Google Map--31](https://github.com/MinorJerry/WebVoyager/blob/main/data/WebVoyager_data.jsonl) | Gemma 0/3；DS 3/3 |
| M10（原N27） | 中等 | 真实网站 | 地图与出行 | 地图规划机场到火车站的路线 | [WebVoyager Google Map--4](https://github.com/MinorJerry/WebVoyager/blob/main/data/WebVoyager_data.jsonl) | Gemma 3/3；DS 3/3 |
| M11 | 中等 | 真实网站 | 筛选排序与比较 | 笔记本列表筛 Dell，计算前三款平均折扣 | [WebBench 543](https://github.com/Halluminate/WebBench/blob/main/webbenchfinal.csv) | Gemma 1/1 待审1；DS 2/2 待审1 |
| M12 | 中等 | 真实网站 | 筛选排序与比较 | 高级检索干细胞研究，限制最近一年 | [WebBench 171](https://github.com/Halluminate/WebBench/blob/main/webbenchfinal.csv) | Gemma 0/1；DS 2/2 待审1 |
| M13 | 中等 | 真实网站 | 筛选排序与比较 | 科技新闻稿限制最近一周，列前五条 | [WebBench 1383](https://github.com/Halluminate/WebBench/blob/main/webbenchfinal.csv) | Gemma 1/1；DS 2/2 待审1 |
| M14 | 中等 | 真实网站 | 文件与交付 | 下载 VS Code 的贡献指南并阅读 | [WebBench 664](https://github.com/Halluminate/WebBench/blob/main/webbenchfinal.csv) | Gemma 3/3；DS 2/3 |
| M15 | 中等 | 真实网站 | 文件与交付 | 下载 MALM 床架 PDF 组装说明 | [WebBench 830](https://github.com/Halluminate/WebBench/blob/main/webbenchfinal.csv) | Gemma 0/1；DS 0/2 待审1 |
| M16 | 中等 | 真实网站 | 文件与交付 | 下载世界银行最新年度报告 PDF | [WebBench 2166](https://github.com/Halluminate/WebBench/blob/main/webbenchfinal.csv) | Gemma 0/1；DS 0/2 |
| M17 | 中等 | 公开练习 | 联动表单 | 按 C.S. Lewis 与 god 标签检索语录 | [FastBrowse quotes-search-lewis](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| M18 | 中等 | 公开练习 | 筛选排序 | 先选两品牌，再只留 Samsung，按价格降序找三款 | [FastBrowse stretch-bstack-apple-samsung](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 原基线三轮完成；CU-02修后见独立对照表 |
| M19（原N33） | 中等 | 真实网站 | 课程筛选 | 筛中级强化学习课程，核对评分、机构及评论数 | [WebVoyager Coursera--7](https://github.com/MinorJerry/WebVoyager/blob/main/data/WebVoyager_data.jsonl) | Gemma 0/3；DS 3/3 |
| M20 | 中等 | 真实网站 | 中文视频与排序 | 搜索鬼畜，按最多观看排序，读取首项标题和UP主 | [LexBench-Browser (community) 276](https://github.com/lexmount/browseruse-agent-bench/blob/main/browseruse_bench/data/LexBench-Browser/task_lexmount.jsonl) | 两模型原基线各三次有效已完成 |
| M21 | 中等 | 真实网站 | 地图与路线 | 查询大都会艺术博物馆到时代广场的最短步行路线 | [WebVoyager Google Map--23](https://github.com/MinorJerry/WebVoyager/blob/main/data/WebVoyager_data.jsonl) | Gemma 1/3；DS 3/3 |
| M22 | 中等 | 真实网站 | 地图与路线 | 查询迈阿密到新奥尔良路线并给出详细路线信息 | [WebVoyager Google Map--39](https://github.com/MinorJerry/WebVoyager/blob/main/data/WebVoyager_data.jsonl) | Gemma 3/3；DS 3/3 |
| M23 | 中等 | 真实网站 | 航班与日期 | 查询芝加哥至伦敦、12月20日出发23日返回的航班 | [WebVoyager Google Flights--5](https://github.com/MinorJerry/WebVoyager/blob/main/data/WebVoyager_data.jsonl) | Gemma 1/1；DS 2/2 |
| M24 | 中等 | 真实网站 | 采购筛选 | 检索 RFID 标签，将最小订量限制在1000以下并列三家供应商 | [WebBench 35](https://github.com/Halluminate/WebBench/blob/main/webbenchfinal.csv) | Gemma 0/1；DS 1/3 |
| M25 | 中等 | 真实网站 | 出行与日期 | 查罗马明天可用活动，并按最高评分排序 | [WebBench 1890](https://github.com/Halluminate/WebBench/blob/main/webbenchfinal.csv) | Gemma 0/1；DS 3/3 |
| M26 | 中等 | 官方仿真 | 组合表单 | 按页面要求设置滑块与复选框，再提交 | [MiniWoB++ form-sequence](https://github.com/Farama-Foundation/miniwob-plusplus/blob/33c3b4ddef8c6eb67c57a29663d844b1eda7e614/miniwob/html/miniwob/form-sequence.html) | Gemma 2/3；DS 3/3 |
| M27 | 中等 | 官方仿真 | 日期控件 | 在日历选择页面指定日期并提交 | [MiniWoB++ choose-date](https://github.com/Farama-Foundation/miniwob-plusplus/blob/33c3b4ddef8c6eb67c57a29663d844b1eda7e614/miniwob/html/miniwob/choose-date.html) | Gemma 1/3；DS 3/3 |
| M28 | 中等 | 官方仿真 | 滚动与选择 | 滚动列表，找到并选择页面要求的项目 | [MiniWoB++ click-scroll-list](https://github.com/Farama-Foundation/miniwob-plusplus/blob/33c3b4ddef8c6eb67c57a29663d844b1eda7e614/miniwob/html/miniwob/click-scroll-list.html) | Gemma 3/3；DS 3/3 |
| M29 | 中等 | 官方仿真 | 标签与上下文 | 在多层标签内容中找到并操作指定元素 | [MiniWoB++ click-tab-2](https://github.com/Farama-Foundation/miniwob-plusplus/blob/33c3b4ddef8c6eb67c57a29663d844b1eda7e614/miniwob/html/miniwob/click-tab-2.html) | Gemma 2/3；DS 3/3 |
| M30 | 中等 | 官方仿真 | 树形目录 | 展开树形目录并到达页面指定节点 | [MiniWoB++ navigate-tree](https://github.com/Farama-Foundation/miniwob-plusplus/blob/33c3b4ddef8c6eb67c57a29663d844b1eda7e614/miniwob/html/miniwob/navigate-tree.html) | Gemma 3/3；DS 3/3 |
| H01（原N49） | 困难 | 真实网站 | 地图与出行 | 纽约至伦敦：单程、指定日期、只看直飞 | [WebVoyager Google Flights--4](https://github.com/MinorJerry/WebVoyager/blob/main/data/WebVoyager_data.jsonl) | Gemma 0/0；DS 3/3 |
| H02（原N48） | 困难 | 真实网站 | 地图与出行 | 纽约两个指定地点之间找最少步行方案 | [WebVoyager Google Map--3](https://github.com/MinorJerry/WebVoyager/blob/main/data/WebVoyager_data.jsonl) | Gemma 0/0；DS 2/3 |
| H03 | 困难 | 公开练习 | 购物流程 | 测试商城添加两件商品、填写结账并完成模拟下单 | [FastBrowse saucedemo-checkout](https://github.com/agent-labs-dev/fastbrowse/blob/e5747fd90047369400db7b486f4439f0259f1dc2/evals/src/fastbrowse_evals/task_specs.py) | 两模型原基线各三次有效已完成 |
| H04（原N31） | 困难 | 真实网站 | 课程筛选 | 筛初级3D打印课程，核对名校及一到三个月时长 | [WebVoyager Coursera--0](https://github.com/MinorJerry/WebVoyager/blob/main/data/WebVoyager_data.jsonl) | Gemma 0/0；DS 2/3 |
| H05（原B25） | 困难 | 真实网站 | 开发协作 | 打开 TensorFlow 最新提交，核对文件及增删行数 | [WebVoyager GitHub--31](https://github.com/MinorJerry/WebVoyager/blob/main/data/WebVoyager_data.jsonl) | Gemma 0/0；DS 3/3 |
| H06 | 困难 | 真实网站 | 地图与路线 | 找到机场最近的 Hilton，再查酒店至最近超市的步行时间 | [WebVoyager Google Map--19](https://github.com/MinorJerry/WebVoyager/blob/main/data/WebVoyager_data.jsonl) | Gemma 0/0；DS 3/3 |
| H07 | 困难 | 真实网站 | 金融行情与走势图 | 查看美元兑人民币四项行情及最近一周走势 | [LexBench-Browser (community) 54](https://github.com/lexmount/browseruse-agent-bench/blob/main/browseruse_bench/data/LexBench-Browser/task_lexmount.jsonl) | Gemma 0/0；DS 0/2 待审1 |
| H08 | 困难 | 真实网站 | 天气地图 | 在交互雷达/卫星地图中查看亚特兰大周边降水 | [WebBench 2077](https://github.com/Halluminate/WebBench/blob/main/webbenchfinal.csv) | Gemma 0/0；DS 0/3 |
| H09 | 困难 | 官方仿真 | 编辑与格式 | 按页面指令对指定文本设置格式或颜色 | [MiniWoB++ text-editor](https://github.com/Farama-Foundation/miniwob-plusplus/blob/33c3b4ddef8c6eb67c57a29663d844b1eda7e614/miniwob/html/miniwob/text-editor.html) | Gemma 0/3；DS 3/3 |
| H10 | 困难 | 官方仿真 | 模拟邮件 | 按指令找到指定邮件并执行加星或回复操作 | [MiniWoB++ email-inbox-star-reply](https://github.com/Farama-Foundation/miniwob-plusplus/blob/33c3b4ddef8c6eb67c57a29663d844b1eda7e614/miniwob/html/miniwob/email-inbox-star-reply.html) | Gemma 0/3；DS 2/3 |

国内题来自作者公开的LexBench社区题库，不能仅因“有题库”就称学术权威题；会逐题筛掉不存在的筛选条件。B站投稿页空列表、百度翻译验证墙、万方空结果页、携程火车票拦截等均保留排除证据。

Gemma、DS各3次有效独立尝试；简单/中等为主，困难尽力而为。0/3只用于三次有效尝试。允许模型纠偏，不限定一条解题路径。网络失效题会换掉，不为凑分母继续花token。

记录：`hot60.v5.json`保存当前完整原题、允许域名、预算与来源；`hot60.v4.json`及`replacement-ledger.json`、`replacement-ledger-v3.json`、`replacement-ledger-v4.json`保留之前题库与替换原因。MiniWoB本地和真实侧栏诊断参见[试跑记录](CU-Hot60-pilot.zh-CN.md)，这些不算正式三轮。

B站“最新投稿”题在真实DS侧栏触发验证、投稿列表不可读，已由v4移出，Gemma伴随轮通过侧栏停止，两轮均不计能力失败。国内保留AcFun排序和新浪行情/走势图原题。不会为凑国内数量保留受阻或功能不存在的题。

第一批7道核心简单题E01至E07与AcFun M20已分批冻结题意和判分，Gemma、DS都各测三次有效尝试。其余题继续核功能；不等待所有复杂题都脚本化解完才验收核心。每次正式调用模型前，运行器在同版本浏览器的新匿名上下文检查入口；受阻/不明直接记not-run-environment，不提交模型。入口检查从不等同整题通过，后续步骤受阻仍需另记环境并替换。当前结果见[核心三轮表](CU-Hot60-core1-results.zh-CN.md)与[国内首轮记录](CU-Hot60-domestic.zh-CN.md)。完整清单JSON是当时的版本快照，实时进度以分批结果表和原始回执为准。
