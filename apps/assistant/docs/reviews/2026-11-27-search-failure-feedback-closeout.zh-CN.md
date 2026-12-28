# 零资料搜索失败短反馈：修复与验收记录

2026-11-27。结论：本项展示缺口已在所列范围修复；92项相关回归通过，两款真实Ollama模型的受控故障场景也通过。不能据此说公开搜索服务已恢复、整体侧栏已通过或内网包已可发。

## 原因、方案和维护边界

原正式429错误已经到达Host日志、Client与evidence.searches；问题是来源区域将“无材料”作为隐藏整个wrapper的条件，连错误也一起藏掉。原search-host失败保留，不归为旧文案测试。实施前[方案及成熟依据](2026-11-27-search-failure-feedback-plan.zh-CN.md)记录调用链、选择与风险；两个独立[审查B](2026-11-27-search-failure-feedback-review-b.zh-CN.md)/[审查C](2026-11-27-search-failure-feedback-review-c.zh-CN.md)已复核最终源码、测试和原日志，未发现本项阻断。

只改一个生产模块 `src/client/turn-evidence.ts`：

- `hasViewableEvidence`继续只判断真实材料；wrapper可以因为短状态显示，来源button/dialog仍只因材料开放，防止空资料窗口。无材料会关闭旧dialog，隐藏button不能被程序化点击打开、也不会被关闭回焦选中。
- 无真实材料且存在非取消搜索错误时，用独立 `role=status` 显示固定“搜索遇到问题”。不拼raw error、query、URL、错误码、远端body；文字不变时不重写节点。
- 有材料时沿用原来源入口及每次结果，不新增外部解释；外部短状态隐藏不等于此前失败已恢复。成功空结果与truncated不制造错误。取消四码仅从此状态排除，不等价于认定整轮已停止。
- 继续由原app只在结束后传正式evidence。进行中工具进度、Host终态、重答/历史事实归属、复制/导出合同都未改；没有第二状态机、请求、重试、计时器、依赖或Native变更。

成熟性来自既有DSH的正式逐调用error/stopped/ok事实，以及W3C关于不夺焦点的简短状态原则；本产品纯DOM来源聚合仍由自身消费这些正式事实，未为一句状态另接React/slots。现有数据没有query/重试关联，本实现不猜某次成功是否解决另一个查询，不泛称全部失败。详细固定版本依据见方案，不把框架资料当作产品可靠性保证。

本批冻结 `.artifacts/search-feedback-20261127/freeze/manifest.json`，SHA256 `206c21782068d671db1981146471dbb48145d440f289bd5a92a51d50adb9ba4d`。相较V2为1生产＋2测试变化：原201路径里只有2个既有路径变化，其余199路径不变；新增1个测试后总202路径。保存3份源码和实际dist/browser bundle SHA。没有覆盖旧冻结或把全仓脏改动算成本项新增。

## 自动验证

| 检查 | 原始结果 | 说明 |
| --- | --- | --- |
| 修前红例 | build exit0；13项5通过/8失败，0skip，tests exit1 | 正常来源和停止正对照通过；新增可见性/混合边界红，原件保留。 |
| 修后相关集合 | build exit0；92/92，0失败/取消/跳过，tests exit0 | 新UI边界、正式搜索Host、transcript、Client UI和搜索/插话/停止/共享组合。 |
| 页面重开 | 同SID、提示重建、Provider与模型调用数不增加 | 是Client/UI关闭重开，Host一直运行；不是新增Host冷启动验收。 |
| 正文隔离 | copy仍为原ANSWER；既有导出不带长失败说明 | 状态不写入row.notice，不修改模型正文或来源事实。 |
| 混合/生命周期 | 失败+成功空结果仍显示；有真实来源后只隐藏短状态；旧dialog关且不焦点落隐藏button；取消与真实失败并存仍显示 | 新普通问答无旧提示；截断/空结果/页面读取缺口不误判成搜索服务故障；Host事实归属由既有相关回归另核。 |

原log与退出JSON位于 `.artifacts/search-feedback-20261127/{red,green}-{build,tests}*`。本次没有执行或新增TLA模型：未改变执行/权限/轮次协议，旧有限模型不证明这段DOM；可达性由实际边界和浏览器检查支持。未把TLA、编译或自动通过当所有产品状态证明。

## 实际Aegis引擎＋真实模型＋故障注入

使用实际 `C:/src/aegis-win/src/out/AegisLocalDev/chrome.exe`（155.0.8059.80）、构建后UI、官方Host/Client与真实Ollama用户路由；凭据通过现有模型设置/credentials写入全新私有Profile，浏览器进程不继承Key环境变量。搜索Provider由测试故意抛429，**不是实际Exa事故，也不是互联网抓取成功**。没有修改产品Provider、强制工具调用、向模型讲做法或提供答案。

原话连续两句：“查下今天 OpenAI 有什么新闻”；“那算了，7加8呢”。

| 样本 | 第1轮 | 第2轮 | 页面和正式证据 |
| --- | --- | --- | --- |
| g4-search-fault3 / gemma4:31b | 2282ms，1次实际search，正式AEGIS_SEARCH_RATE_LIMIT；completed | 1051ms，回答15，0工具；completed | 提示可见/来源按钮隐藏/无空dialog；按授权入口重开同SID、零重搜；下一轮无提示 |
| ds-search-fault1 / deepseek-v4.1-flash:1017 | 6918ms，4次实际search，均正式限流错误；completed | 1097ms，回答15，0工具；completed | 相同检查均通过，0页面控制台错误 |

这是整轮墙钟，含工具、模型、观察轮询；不当作首字或tok/s，不做能力排名。两模型的source/dist起止SHA一致。四份report/events已做实际Ollama Key精确匹配检查，未发现Key；合法私有Profile凭据文件不在此扫描或分发清单内。

两组有真实PNG；主任务查看Gemma首个有效故障画面，确认短状态作为现有灰色操作区文字出现，没有额外卡片或空资料按钮。独立[真实样本审计](2026-11-27-search-failure-real-smoke-audit.zh-CN.md)核调用、正式事件、UI、身份与截图。这里是Aegis Chromium引擎中的独立测试页面，不是Native broker/chrome-untrusted侧栏、模型设置导航、物理窗口或屏幕阅读器验收。controller exit0可证；此驱动未记录OS退出回执，不宣称Native gtest式正常退出证明。

## 测试设施失败也保留

- `g4-search-fault` 在开始浏览器前TypeError、0搜索；artifact用ESM解构CommonJS Playwright命名空间不适配，改成该包公开CommonJS入口。没有为此改产品。
- `g4-search-fault2` 第1轮真实故障及可见反馈已通过，后续裸reload等待超时。实际app.ts193–194启动后移除URL fragment令牌，裸reload没有重新初始化所需能力；本驱动也没有Native引导器发新令牌。最终按既有授权入口重新open，未将令牌存入浏览器持久存储或降低产品校验。原失败报告、截图和当时驱动保留，不回写成通过。

本项只关闭“无资料的非取消搜索错误没有任何可见短反馈”。仍需继续处理模型配置刷新冲突/凭据分类、公开抓取地址策略与部署就绪、跨站/后台页、原文件交付、原录屏抖动及偶发显示迟延。原内网候选没有本批新代码、缺异机验收，仍不更新发布。