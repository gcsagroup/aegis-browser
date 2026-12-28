# CU 状态控件：成熟实现对照与修复验证

本轮聚焦已复现的工程缺陷：标准 ARIA 开关按钮被误判为提交控件，且没有向模型提供准确的选中状态。它与此前问卷中裁剪隐藏 radio 的状态缺失分别记录，不能互相代替验收。

## 实际基线

CUA-Bench Basic 1.0 固定提交 `6762bcf63b616c6de86ab7b2309686150913105b`，仅取三个 variant 0 的原始 description。在 Aegis 的隔离 Profile 中运行原始任务 HTML 的浏览器移植版；不是官方 Linux 桌面跑分，不提供评分或控件 ID 给模型。

| 原题 | 修复前实际结果 | 总耗时 | 主模型请求 | 工具调用 | 页面结果 |
| --- | --- | ---: | ---: | ---: | --- |
| typing-input | PASS | 11.892 秒 | 5 | 4 | 输入与目标相符 |
| select-dropdown | PASS | 10.377 秒 | 5 | 4 | 实际选中 Apple |
| toggle-switch | FAIL | 161.595 秒 | 46 | 45 | Notifications 仍关闭；零 applied、零可信点击，却声称完成 |

开关题中，24 次独立点击提议被 `submit-control` 拒绝。真实 HTML 是未指定 type、未关联 form、带明确 `role=switch` 和 `aria-checked` 的 button。Native 将其当成默认 submit 类型；Blink 的原生控件分支又先于既有 ARIA 控件分支，未提供开关状态。161 秒主要花在重复模型轮次，不能解释为一次请求生成了 161 秒。每题修复前仅一次，不能据此估计稳定成功率。

## 借鉴内容与职责

| 成熟实现 | 核对到的做法 | 本轮取舍 |
| --- | --- | --- |
| [Playwright setChecked](https://playwright.dev/docs/api/class-locator#locator-set-checked) | 已满足目标即返回；实际点击后核对状态 | 现有 `browser_set_checked` 已采用最多一次点击再核对。修生产者事实，不加自动重试或 JS 强制赋值 |
| [browser-use 0.13.10](https://github.com/browser-use/browser-use/blob/0.13.10/browser_use/browser/watchdogs/default_action_watchdog.py) | 读取点击前后 checkbox 状态 | 借鉴明确状态反馈，不照搬其 JS fallback 或供应商适配层 |
| [W3C button switch 示例](https://www.w3.org/WAI/ARIA/apg/patterns/switch/examples/switch-button/)及 [HTML button 规范](https://html.spec.whatwg.org/multipage/form-elements.html#the-button-element) | button 可以具有开关语义；真实 form owner 决定原生提交关联 | 复用 Blink 已有 ARIA 控件表示；关联 form 的真实 submit 仍拒绝，ARIA 不能授予权限 |
| [agent-browser 快照](https://agent-browser.dev/snapshots)及[差异](https://agent-browser.dev/diffing)、[browser-use step state](https://github.com/browser-use/browser-use/blob/0.13.10/browser_use/agent/message_manager/service.py) | 当前状态与历史进展分开，支持精简和变化核对 | 作为后续上下文隔离对照依据，本轮不同时更改压缩和输入组织 |
| [DSH tool-result-pruner](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/compaction/compaction-tool-result-pruner/README.md) | 持久化替换保留原事件及来源关系 | 后续应优先复用正式替换机制；通用头尾裁剪不能直接当成安全的页面 JSON 精简 |

Blink 接收真实元素和原生 form 所有权，输出已有 APC checkbox/radio 表示与明确 checked 值；Browser 保持会话、文档、授权、敏感控件和提交限制；Actor 在实际点击前重新检查真实目标、命中元素、label 关联及 flat-tree 祖先；DSH 继续负责模型轮次和停止。没有新增模型工具、提示词、供应商适配、超时、重试或恢复状态机。

普通按钮、文字、fieldset 上默认的 `is_checked=false` 不再作为已知状态输出。没有状态的控件保持未知。对没有关联 form 的默认 button，只给明确单个状态角色和有效 true/false 状态的有限表示，不放开普通 Submit/Next、input submit/image、缺失或 mixed 状态。

新增 Actor opt-in 默认关闭，只由 Aegis 点击开启。检查覆盖初始验证、执行前及 mousemove 后到 mousedown 前；保留原 Cancel/up 清理和真实停止回执。动态拒绝仍走原有 unknown/停止流程，不能伪造已停止或已完成。

**时点边界：**检查不是整次 click 的原子事务。页面在 mousedown 或之后的处理器中仍可能自行改变表单或触发网络操作。没有为任意页面脚本新增全局拦截或回滚，不宣称能阻止所有 JS 副作用。

## 验证状态

本轮 Native 构建 receipt 为 `assistant-dev-20261116T102528340Z`，源码基线 HEAD 为 `dfc100f221b21a59d227bd731eef19adcb60ae4f` 加本轮未提交改动。以下均已实际执行，不把编译结果代替测试。

- 已实际完成旧实现的缺陷回归 RED：标准无 form 开关被拒绝，实际状态未变，可信点击为零。
- 已独立源码审查并修正动态负例的停止回执预期及 Shadow DOM slot 祖先检查。
- Native 精确选择的 92 项全部执行并通过，没有漏跑、跳过或重试；正文读取 22/22 通过。覆盖实际状态按钮、三种角色的两种布尔状态、真实及外部关联 form、无效状态、mousemove 后变化、覆盖提交按钮及 Shadow DOM slot 激活祖先。
- 同题三轮共 9 次真实 Gemma 主任务均满足页面终点，零工具错误、零重复提议、零压缩和超限。每次有独立 Profile、正常进程收尾、runtime 和控制器前后哈希。
- 保持相同 r8 助手 runtime。9 个已改助手源码/测试文件与通过 213 项自动测试的隔离快照逐文件匹配；该旧测试结果不代替本轮 Native 或业务验收。

| 原题 | 修复前一次 | 修复后三次 | 修复后耗时中位数／范围 | 工具调用 |
| --- | --- | --- | --- | --- |
| 输入 | PASS，11.892 秒 | 3/3 PASS | 11.935／11.721–19.565 秒 | 都为 4 次 |
| 下拉 | PASS，10.377 秒 | 3/3 PASS | 13.478／10.412–16.537 秒 | 都为 4 次 |
| 开关 | FAIL，161.595 秒 | 3/3 PASS | 11.684／10.354–12.559 秒 | 从 45 次降到 3–4 次 |

开关每轮只有 1 次可信点击，其余四项设置未变，完成陈述与页面相符。`browser_set_checked` 顶层回执为 verified，而非 Native applied；不能把顶层 applied=0 误解成没有执行。累计已报告输入（含缓存）从 1,184,287 降至中位数 31,217，单次输入峰值从 45,696 降至中位数 8,728。这是该任务减少空转的实测收益，不能外推为所有 CU 节省同一比例，也不等于等比例计费或计算减少。

输入中位数接近旧单次基线，下拉时间有波动：本轮工具往返中位数 1.281 秒，旧值 1.354 秒；模型请求阶段中位数 10.673 秒，旧值 8.853 秒。服务端排队、网络及纯计算没有分别测出，不作进一步归责，也不为几秒波动改变超时或重试。

第三轮另测同会话修改及保持现状，均通过；两次随后的普通聊天零工具调用。共享公开 RFC 长页的三轮普通聊天也零工具调用、同一 SID、正常终态和收尾；这些仅证明没有 CU 副作用，回答内容另外核对。取消测试实际覆盖“首次修改提议后点击停止”：正式 aborted、停止后页面稳定，再点发送位置的继续任务按钮，在同一 SID 将姓名及真实两行备注完成。该测试没有证明中断发生在物理鼠标按下期间，不冒充真实 Esc 手动验收。

此前用户完整 Selenium 表单原题补测一遍：52.653 秒、12 次工具调用，姓名、真实换行、Three 下拉、两个复选框和单选组均符合目标，其余字段保持；下一轮保持 Default checkbox、再聊普通问题也正常。它仍只是这次的一遍，不能宣称偶发反复点击已经根除。

这组三题使用此前 Tailwind 3.4.17 浏览器试跑外壳，保持了前后对照一致。后续全 68 变体另用固定 v1 官方 wrapper 的 Tailwind browser 4.x 和 Iconify 3.0.2 依赖单独运行，不把两组环境的成绩混合。官方 Linux 桌面仍因 Docker Engine 未运行而 BLOCKED。

原始日志、截图、构建 receipt、控制器及逐工具指标留在私有 `.artifacts`；不上传为公开诊断包。不披露模型服务地址、密钥或用户网页正文。
