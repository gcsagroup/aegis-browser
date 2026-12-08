# 零来源搜索失败短反馈独立审查 B

2026-11-27，审查者 `tool_loop_plan_review`。结论：**未发现本次窄改的阻断缺陷**。实现符合已选范围：没有可查看材料且存在非取消搜索错误时，只显示“搜索遇到问题”；存在真实材料时沿用原资料入口和逐次结果记录。此次修复没有声称所有查询均失败，也没有把后续成功解释为全部失败已恢复。

本审只读生产源码、测试、官方已安装包、构建输出及根已执行的日志；没有构建、运行测试/模型/浏览器、修改产品或测试。生产审查对象为 [turn-evidence.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/turn-evidence.ts:1)，并对照 `.artifacts/search-feedback-20261127/turn-evidence-before.ts`；该 before 副本 SHA256 与先前冻结源码完全一致。

## 职责与边界

- [材料判断](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/turn-evidence.ts:10) 没有改变。wrapper、短状态和来源按钮分别显隐；`hasViewableEvidence` 没有因为存在错误而变成 true。`problem` 使用完整 `evidence.searches.some(...)`：失败后成功但零来源仍有短反馈；失败后取得真实材料则不新增外部说明，资料内仍保留之前的失败 section，没有删除或改写事实。
- [短状态](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/turn-evidence.ts:64) 固定为“搜索遇到问题”，不输出 query、错误码、服务正文、域名或推测原因。状态是 Client 展示，未写入 row.notice、正式日志、模型输入或新增状态库；原轮次停止/失败提示保持原职责，回答复制和 conversationText 导出不会因该 DOM 状态改变。
- [按钮、dialog、回焦](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/turn-evidence.ts:39) 均检查实际材料所决定的按钮显隐。失去材料时先隐藏按钮，再关闭打开的 dialog；close handler 不会回焦隐藏按钮。status-only wrapper 虽然可见，程序化点击隐藏按钮也不能打开空资料窗口。没有新增导航、查询或重试动作。
- 仅排除 `search-interrupted`、`AEGIS_SEARCH_CANCELED`、`ABORTED`、`ABORTED_BEFORE_DISPATCH`，按精确 code 判断，不匹配文字；后两项与已安装 `dsh-tools 0.2.2-rc.1` 的正式常量值一致。超时等非取消错误仍可触发短状态。成功零来源、仅 truncated、网页读取缺口不被改写为搜索失败。排除这些码是产品展示范围，**不证明整个 turn 一定 aborted，也不保证一定已有停止提示**。
- `role=status` 节点在创建时建立，update 仅在固定反馈文本改变时写 textContent。重复投影不会因本次新增代码反复重写该文本。新增单测确认同一节点保留；屏幕阅读器实际播报次数没有在本轮验证。
- [app.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/app.ts:1394) 仍在 ended 后交付 evidence，并以来源 wrapper 是否隐藏决定动作区是否可收起。`row.notice` 没被混入搜索反馈。旧版/重答继续使用该行 evidence，插话执行轮的汇总仍只在 tail 展示；没有通过全局“最后一次搜索结果”覆盖其他 query。新视图实例没有搜索错误缓存，下一轮证据由正式事件重新投影。

## 实际验证证据

| 原始记录 | 独立读取的结果 |
|---|---|
| `.artifacts/search-feedback-20261127/red-tests.log` 与 red exit JSON | 13 tests，5 pass / 8 fail，cancelled/skip 为 0，进程 exit 1；保留原红。 |
| 同目录 `green-build-exit.json` | exit 0；本审未自行构建。 |
| 同目录 `green-tests.log` 与 `green-tests-exit.json` | 92/92 pass，fail/cancelled/skip 均为 0，进程 exit 0，54.57 秒。不是对产品全部功能的成功率。 |

读完新增 [search-failure-feedback.test.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/tests/search-failure-feedback.test.ts:1) 八项及 [search-host.test.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/tests/search-host.test.ts:143) 实际差异。前者覆盖：零材料失败、失败后成功空结果、真实来源与失败并存、从已打开资料切回纯错误时关闭 dialog/不回焦隐藏按钮、四取消码及其与超时混合、无搜索/空结果/truncated/网页读取缺口、固定短文本不泄漏错误、重复节点稳定。

Host 集成用受控 provider 的实际 `AEGIS_SEARCH_RATE_LIMIT` 正式 tool/result 驱动真实构建 UI 与 TCP、官方 Host/Client：不是只断言隐藏 DOM 中有 `.search-sources`，而是断言 `.answer-sources.hidden=false`、`.search-status.hidden=false` 和固定短文本，来源按钮 hidden、程序化点击也不打开 dialog、零来源链接；同时原 `.turn-notice` 隐藏，回答复制严格等于完整模型原文。测试等待结束后的复制按钮可用；结合现行 app 动作区显隐条件，此处没有祖先因“零来源”隐藏的路径。

集成还检查 Client 页面关闭后重新打开，同 SID 的原失败状态可重建且搜索次数仍为 1、模型调用仍为 2；下一条普通问题的状态隐藏、不重搜。**此项只重建 Client/UI，没有 dispose 或重启 Host，不是 Host 冷恢复验收**。本阶段未新增专门的重答版本切换或不同 SID 集成用例；这些边界的本次结论来自现有投影/销毁代码没有新增共享状态，不冒充新实测。

green 还复用了搜索 interleavings、来源/转录等既有回归。92 项日志均通过；其中既有 Stop 用例证明真实挂起搜索收到取消、正式 turn aborted、不继续模型生成。它没有新增断言每种上游取消包装最终都会呈现同一种短状态，不能扩大为任意 provider 异常的取消分类证明。

读取当前 `dist/src/client/turn-evidence.js` 以及 `dist/browser/app.js`，确认构建输出含新状态节点、显隐/激活/回焦守卫及文本变化检查；browser bundle 的中文以 Unicode escape 表达。这排除了仅修改 TS 而未进入本次构建输出的情况。JSDOM dialog 支持只模拟 open/close，不能证明 Chromium 顶层焦点、实际像素可见性或辅助技术播报；本次没有真实 LLM 或实际窗口验收。

## 审查绑定

| 文件 | SHA256 |
|---|---|
| `apps/assistant/src/client/turn-evidence.ts` | `E44CBE40A2C043431E943C9E6102AD701E32CE57DD4DDD655597839A633F6DCD` |
| `apps/assistant/tests/search-failure-feedback.test.ts` | `DB383A4293B0D941E056A069C5B14297F9E86875D0E657C35B1F610805D4BFF4` |
| `apps/assistant/tests/search-host.test.ts` | `5205D761619690B25613D70470F6802ADCA419C112950FC4245E6E62DFF5D1D3` |
| `red-tests.log` | `4482261F4D5657FCBF598B299C031895C740F7293984878F503210443D019746` |
| `green-tests.log` | `9FB2275FBEDD2B6D3AD5D7EBDC7439B4099EC61CD3B7B97B3044BC7A44600791` |

不要求扩大为 query 重试关联、新运行状态、Host 持久状态或 TLA 全局模型。本次只修已有正式搜索证据在零材料时没有可见反馈的 Client 展示缺口。
