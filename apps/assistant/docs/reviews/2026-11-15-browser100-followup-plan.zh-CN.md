# 跨领域100题：题源复核与后续验收边界

本文件保留执行前计划。2026-11-15该轮已收口，当前结果以[100题覆盖摸底报告](2026-11-15-browser100-sweep.zh-CN.md)及其逐题ledger为准；不继续按本文扩大准备或重试受阻题。

目前已有100个任务、108条用户消息的草案，正式100题尚未执行。先处理CU错误反馈链等当前薄弱项，再冻结候选和资料，分批验收。12道预备抽测已执行，分为两个SID；不能把它们当作正式100题成绩。

题库入口是 `apps/assistant/evals/browser-100/questions.zh-CN.md`，题目、独立评分和来源分别保存在同目录三个JSON文件中。正式运行仅发送自然用户问题和按计划共享的资料，不发送评分点、预期工具、答案或“现在使用某工具”的辅导。

## 题源核查

2026-11-15再次在线核对以下材料。外部网页只作为资料，不是执行授权。

| 来源 | 本项目如何使用 | 不能据此宣称什么 |
|---|---|---|
| [WebVoyager作者项目](https://github.com/MinorJerry/WebVoyager) | 当前草案含12条中文译题，固定原数据revision和许可；作者称原集为半自动生成筛选的643条任务，覆盖15站点 | 不能称它们是真实用户原话，也不采用历史答案当当前网页gold |
| [Google官方Gemini in Chrome帮助](https://support.google.com/gemini/answer/16283624?hl=en)和[官方auto browse介绍](https://blog.google/products-and-platforms/products/chrome/gemini-3-auto-browse/) | 参考跨标签理解、信息比较和网页任务场景 | 官方功能介绍不是公开题库，也不是本项目通过率基准 |
| [Android Authority实际体验](https://www.androidauthority.com/gemini-in-chrome-sidebar-test-3636732/)、[Tom’s Guide对比体验](https://www.tomsguide.com/ai/i-just-tested-chatgpt-atlas-vs-chrome-with-gemini-3-0-and-theres-a-clear-winner)和[鈴木啓一用户体验](https://note.com/s_keiichi/n/ncd31084dbb5e) | 已登记公开问句的场景改写，覆盖商品筛选与多页比较；原始零售页未冻结的题继续标准备未完成 | 不能称原样复现当时Gemini，也不能拿作者主观胜负当标准答案 |
| [BrowserGym作者项目](https://github.com/ServiceNow/BrowserGym) | 参考任务环境、基准分组和实际状态核验；当前未安装或接入 | 不能写成已接入BrowserGym或已跑它的排行榜 |

当前构成为81条本项目编写/改写、3条保留用户BA原问题、12条WebVoyager译题、4条公开Gemini场景改写。自行设计的题即使以W3C、官方游戏规则、机构政策为答案依据，也不会改称“官方认证题”。

## 执行顺序

1. 当前CU候选先以真实页面/后端末态核实，不把动作applied、模型宣称完成或编译成功当完成。错误反馈由事实所有者负责，测试不暗中代填、补字符或自动续读。
2. 冻结产品、Native、模型设置、网页快照与独立评分依据。先核浏览器实际可读材料；HTTP200不等于Renderer提取成功，更不等于模型已收到。
3. 普通聊天、共享长页时的普通聊天及已表现良好的简单题作为保护项，和薄弱项一起运行。每批原SID跨领域续聊，明确记录批次边界、压缩和旧资料回访；不以新SID当满容量恢复。
4. 逐步覆盖体育、游戏、出游、消费、饮食、教育、文化、公共服务、科学及技术规范，包括搜索、跨页比较、长文、CU与多轮。题目保持真实用户口吻，不教模型解题步骤。
5. 缺少fixture、当前执行器不支持、目标网页被阻塞的题保留NOT_TESTED/BLOCKED。六个新fixture、七题复用的五类旧fixture移植及公开Gemini题的实际上下文仍是准备项，不能凑入可执行分母。

报告逐题给核心完成、关键条件/事实、引用、工具必要性、真实末态、耗时、缓存/非缓存输入和输出、错误/超限与停止原因；主要目标完成后的小纰漏记PARTIAL或备注，不为措辞、篇幅等无关细节抬高失败率。只有质量相当的同题才比较提速。自然语言任务100题与取消、撤权、重复执行、断网等内部控制测试分开统计。

本次在线核查没有修改产品、安装新框架或启动外部账户操作。原始日志/截图留在隔离目录，不公开上传。
