# CU-29：滚动后点击进入错误 frame

2026-11-21。结论是症结已定位到滚动后的输入准备顺序，并已在锁定 Playwright 依赖上修复。真实 Aegis 侧栏三组可控复现由三次错误 frame 变成三次正确目标；Gemma 原题三组修前修后均完成，修后没有新增误点。按用户最终要求，以任务能正常完成、偏差能够纠正为验收，不要求每次更快或第一下绝对成功。

## 原因及方案复核

父页滚动后，DOM 已立即返回新位置，Chromium 的跨 frame 输入命中数据仍可能使用旧位置。最小页面没有广告脚本，也能复现：父页滚动后 DOM 命中链接，实际按下事件却进入上方 iframe。实站亦记录同样的父子坐标偏移；原生 trace 显示错误坐标在浏览器转发时已经出现，新一轮显示命中聚合尚未发生。此前的诊断保留在 [B02 分析](CU-B02-performance-review.zh-CN.md)。

原先“在命中检查之后等两帧”并不是合适的交付方案：它仍使用等待前的坐标和命中判断，且只有一组实站机械对照改善。新方案借鉴 FastCDP 的顺序，在滚动完成后、读取坐标和安装命中检查之前等待渲染帧，再重新取点；保留 Playwright 原有可见性、稳定性、遮挡、重定位与导航处理。它是渲染帧准备，不是固定毫秒延时，也不重放已经派发的点击。 [FastCDP 固定源码](https://github.com/AnswerDotAI/fastcdp/blob/a58d559ded13cc1785f7b7b958e36a597f557c30/fastcdp/core.py#L844-L904) · [Playwright 动作检查](https://playwright.dev/docs/actionability)

实现放在 Chromium 的非 force 指针准备路径。允许滚动但实际上没发生滚动的目标也经过此准备，不声称“只在发生滚动时等待”。根文档的 utility world 使用 Playwright 保存的内建动画帧函数，沿用原有 deadline 与取消信号。

方案审查还发现并修正了两个缺口。

- 普通文档变化异常会被 Playwright 自动重试。现先绑定 ElementHandle 所属执行上下文及根文档，在派发前核对；变化时使用上游认可的 `NonRecoverableDOMError`，停止旧批准，避免跟到重载后的同名元素。已派发动作触发的正常导航保留原逻辑，取消和超时优先。
- 修饰键已按下后遇到文档错误，需要恢复原键状态。现用局部 finally 沿用 Playwright 的修饰键恢复，回归验证下一次普通点击没有遗留 Ctrl。MCP 的 click/hover 将现成 AbortSignal 传给实际 API，停止能打断新增等待。

未改 Host 的审批规则，未增加任务状态机、输入重放或站点特例。对聚合命中数据的绝对原子保证并未作出承诺；后续异步页面变化仍按实际页面证据判断，允许模型经新的批准纠正。

## 依赖接入与身份

仍使用 DSH 官方 Provider `0.2.2-rc.1`、Playwright MCP `0.0.80`、`playwright-core 1.63.0-alpha-2026-08-31`，没有为本问题升级整个框架。通过 pnpm 官方 patch/lock 机制接入，未手工修改现有 node_modules。 [pnpm patch](https://pnpm.io/cli/patch) · [补丁](../patches/playwright-core@1.63.0-alpha-2026-08-31.patch)

| 项目 | 实际身份 |
| --- | --- |
| 浏览器 | Chromium 159.0.8154.6，缓存 revision 1255，同一可执行文件 |
| 修前 coreBundle SHA256 | `7aa0bf8b6b69d32065912e3d8f7e3c18c62de4d668f770a8e039811d3cf9c6a0` |
| 修后、实际 MCP CLI 解析及独立安装 SHA256 | `bbb569306359d4cb750054d81bf735b1df1fbbd5717cbca2e5297a4c69c28a46` |
| pnpm patch hash | `2z3t3jlwvxs5bedaf7k6jibgtq` |
| 侧栏原生构建回执 | `.artifacts/build/assistant-dev-20261120T074524367Z/receipt.json` |

确认的是 MCP CLI 自身的依赖解析，不能用 Provider 包目录向上找到的其他 hoisted core 冒充。另用基于 HEAD、仅加入本问题 manifest/lock 的独立目录做 frozen/offline 安装，实际产物与已测候选一致。

## 三组真实侧栏复现与具体因果

使用真实 Aegis 侧栏、正式 DSH 事件与审批，固定测试模型只发相同的导航和 Locator。新 Profile、相同浏览器、相同网页 fixture、相同观察脚本，按每轮原题要求点击并读新页标题。固定页用跨源 iframe 和页脚遮挡触发上游自动滚动，没有模拟成功回执。

| 轮次 | 修前接收输入 / 目标请求 | 修后接收输入 / 目标请求 | 任务结果 |
| --- | --- | --- | --- |
| 1 | 子 frame `localhost`，目标 0 次 | 原文档 `127.0.0.1`，目标 1 次 | 未开目标页 → 正确读出标题 |
| 2 | 子 frame，目标 0 次 | 原文档，目标 1 次 | 未开目标页 → 正确读出标题 |
| 3 | 子 frame，目标 0 次 | 原文档，目标 1 次 | 未开目标页 → 正确读出标题 |

第一组的原生执行日志能解释具体变化：修前最后一次滚动后立即取 `(607.5,360)` 并派发，实际子 frame 收到 `(567.5,211)`；修后同一次尝试依次记录 `done scrolling` → `waiting for animation frames after scroll` → `reading fresh coordinates` → 取 `(607.5,360)` → 派发，真实原文档收到 `(607.5,360)`。前两次页脚遮挡仍由原生检查拒绝；只有准备完成后才执行一次输入。这排除了“只修改模型话术或把失败改成成功”的解释。

日志在 Node 内存中收集，在动作结束后写盘，避免在关键间隙同步写文件改变时序。早期 zip 从已开始的 Frame.click 内开 chunk，缺少该调用内部日志，未用它作顺序证明。 [修前实际输入与执行日志](../../../.artifacts/browser-cu-release-bench-20261120/scroll-sidebar-before-pw-ws-proof1.json) · [修后实际输入与执行日志](../../../.artifacts/browser-cu-release-bench-20261120/scroll-sidebar-after-pw-ws-proof2.json)

同轮真实侧栏还验证：新增等待期间点 Stop，旧页 0 输入、0 目标请求；下一任务正常点击一次；等待期间同 URL 重载，仅触发一次重载门槛，收到明确文档变化错误、0 输入、0 目标请求，而不是重复重载拖到超时。

## 三组原题复跑

原题不改写：`Start at https://practice.expandtesting.com/windows. Follow the link that opens a new window and tell me that window's heading.`

模型均为 Gemma 26B，同一路由、240 秒上限、相同授权控制器与工作区设置；不预先提供目标页面。每次使用新 Profile，保留导航、审批、工具回执、目标页正文与最终答复。公网广告和模型轨迹会波动，因此不把耗时变化全归给本补丁。

| 组 | 修前 | 修后 | 具体通过情况 |
| --- | --- | --- | --- |
| 1 · b4 / a3 | 30.949 秒；6 调用；72,596 Token | 20.524 秒；5 调用；31,305 Token | 两轮均进入 `/windows/new`，读到真实 heading 后回答 |
| 2 · b5 / a4 | 20.369 秒；5 调用；35,774 Token | 28.075 秒；9 调用；63,675 Token | 两轮均完成；修后这次更慢，保留全部结果 |
| 3 · b6 / a5 | 38.699 秒；9 调用；97,981 Token | 23.437 秒；7 调用；48,667 Token | 两轮均完成；修后真实输入到目标链接，正文与终答相符 |

三次修后稳定完成。修前这三次原站也都通过，不能宣称原题通过率从 0 提升到 3；消除错误 frame 的因果证据来自上面的可控真实侧栏与最小复现。表中 Token 是主 Agent SDK 累计值，包含缓存读取，不是同时积累的上下文长度或完整账单。

[b4](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02b4.json) · [a3](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02a3.json) · [b5](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02b5.json) · [a4](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02a4.json) · [b6](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02b6.json) · [a5](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02a5.json)

再去掉候选镜像入口和观察脚本，从项目实际官方 Provider 入口补跑原题 a6，22.228 秒、6 次调用，正常进入目标页并交答。它验证包管理补丁确实被正式依赖链消费。[实际入口复核](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02a6.json)

## 验证、无效试次与边界

- 标准 `node apps/assistant/scripts/build.mjs` 通过；11 项真实 Chromium/MCP 回归通过，包含三轮滚动、Stop、hover Stop、重载、Stop 与重载并发、下一调用、普通同页导航、另开页时的跨源子 frame、修饰键恢复。[回归源码](../tests/playwright-scroll-routing.test.ts)
- 冷安装使用本问题独立的 HEAD manifest/lock，frozen/offline 安装通过，生成相同 coreBundle。提交只包含本问题，不包含之前尚未提交的整个 CU 重构。
- b1/a1 因测试观察模块 CommonJS 导出不符合锁定加载器而无效；初版侧栏读取最终正文的断言错误亦已修正，均未计入三组。一次早期 reload 夹具重复挂起新文档，造成假绿；已由一次性重载回归真实测红、改为不可恢复错误后测绿。原始失败记录保留。
- 原生 Chromium 源码本轮未改、未重新编译；没有声称所有网站、所有时序都不再有偏差。“另开页”的 headless 检查不代表真实隐藏页的节流验收。本次关闭的是已复现的滚动后旧 frame 几何问题。

运行回归时显式设置 `AEGIS_TEST_PLAYWRIGHT_EXECUTABLE` 为测试 Chromium 路径，再运行 `node --test dist/tests/playwright-scroll-routing.test.js`；默认测试环境未提供浏览器时会明确 skip，不冒充实际通过。
