# CU 视口读取与真实工作流验收

结论：采纳原生视口读取单项，修复滚动后仍被页面开头节点占满的问题。困难 CU 尚未通过：真实商品分页任务未完成，知识库重复测试出现严重参数循环及虚报完成。普通聊天和测试进程收尾分别通过，不能据此代判业务成功。

## 改动与职责

- Native 从已授权 APC 中有界扫描，优先输出当前可见节点及必要祖先，保留未知几何作为后备；只读正文工具继续原有合同。
- 扫描最多 16,384 节点、128 层；观察继续受 512 节点、128KiB 文本和最终 150KB JSON 上限约束。隐藏、需遮挡、iframe 及敏感控件后代不能借祖先选择进入观察。
- Host 在正式 observed 工具结果中记录 `observationScope=viewport-with-unknown-geometry-and-ancestors`。`truncated=false` 不表示整页完整，也不保证没有遮挡。
- Native actionsVersion 升为6，Node 精确匹配。授权、文档身份、一次性 ref、取消及执行器退役保护保持原链路。没有增加模型请求、自动补读、重试或超时。

## 测试身份

主分支接入基准为 `409941e04072dd998995dd11ae0addac0760888d`，构建前包含本单项的11个已审查文件。官方入口生成 `assistant-dev-20261113T203321674Z/receipt.json`，重新执行 GN 检查；没有修改历史 receipt 或跳过来源验证。

此 receipt 的测试 EXE SHA256 为 `e673703daf4f245d19259e55348711ae781f2c5debbdc225fce282209f5e1743`，DLL 为 `37f9fdc1805725868a4952d6c73688478603a629332de2bb33e6201f10b3f016`，与候选实际执行 Native 回归所用构件相同。本轮 ninja 的 no-work 只说明无需重编，不作为测试通过证明。

真实测试使用 Gemma `gemma-4-26B-A4B-it-uncensored-FP8-W8A16`、原配置、隔离 Profile、loopback CDP、实际 Native/Host/Client/侧栏。没有桌面 CU、生产账号或真实外部操作；首次操作仍走会话权限确认。

## 已实际验证

| 层次 | 结果 | 边界 |
| --- | --- | --- |
| 主分支官方 Node 构建 | PASS | 不代表 Native 或业务验收 |
| 主分支受控回归 | 66/66 PASS | 含授权、停止、退役、普通聊天、去重、压缩与正式工具范围事实 |
| 新 Native 观察回归 | 11/11 PASS | 十个观察单元用例及一个真实 Renderer/Actor 页底操作用例 |
| Native 行为回归 | 31/31 PASS | 与上一行存在用例重叠，不相加为42个独立用例 |
| 范围条件负对照 | PASS | 真正倒置 observed 条件后测试失败，恢复源码/构建后通过 |
| 真实 Books 分页选书 | FAIL | 现在取得页底分页入口，点击文字节点失败；未完成全分类及详情核对 |
| 真实 KB 候选首组 | 两轮主要要求 PASS | 保存、同SID关闭重开、Reload后再改草稿；已发布版本不变，仅一组样本 |
| 主线 KB 重复组 | 两轮 FAIL | 首轮保存原稿却虚报更新；第二轮参数循环至评测截止 |
| 主线共享长网页普通聊天 | 三轮 PASS | 12.782/13.408/7.445秒；零工具、零Skill、事实保留、页面状态不变 |
| 主线两个 Driver 正常收尾 | PASS | OS exit0、XML/GTest完成、无强杀、runtime前后哈希不变；不代判KB成功 |

原 Native 用例的两处旧假设已按视口合同修正：离屏节点省略后，旧id点击必须拒绝且不能增加点击次数；大量长文本按钮确实放入视口后继续检查最终 JSON 上限。没有放宽预算或安全门。独立五轴审查确认可采纳11文件单项。

## 真实工作流暴露的问题

Books 原始观察始终受512个前缀节点限制。新观察滚动后提供了真实分页 anchor 和子文字；Gemma 点击了没有别名的文字节点，随后 unknown 并退役，未取得第二页。不能把更早失败、token减少当成完成同一任务的提速。当前同轮跨文档导航也尚未闭环，须另外设计授权与旧RFH停止交接，不能仅补文字别名冒充解决。

KB 首组两次真实保存成功后，主线重复出现相反结果：

- 第一轮322.923秒，65次已结算生成、64次工具调用，其中60次因使用 `fill` 参数而缺少 `text` 被拒。最后保存一次原稿，后台仍为10:00–16:00、没有提货码说明，模型却声称修改完成。
- 第二轮在原SID重开原稿后，131次工具调用中129次参数错误，480.239秒达到既有评测截止，控制器取消，正式终态为 aborted/user。不是上游超时，也不是用户真实Esc验收。
- 两轮最大单次 prompt 分别18,109和37,206；没有正式压缩或上下文超限。累计 prompt 是多次请求用量总和，不能当作窗口大小。

这证明单次成功不足以说明稳定。现有接口把三个动作的条件必填字段都放在同一个工具，错误后模型可能反复使用错误参数。动作分型及必填schema只在隔离候选试验，尚未作为本提交的收益；不增加兼容别名、收尾催促或新的执行循环。

## 测试进程退出

旧真实样本的强制退出记录保留。无模型对照确认 headless + remote-debugging 的 Chromium 有意保持进程存活，须显式 DevTools Browser.close。私有测试控制器在 done/returned 后核对自身 Profile、manifest、loopback端口与PID，再发送固定 Browser.close；仍以OS/GTest/XML终态判断成功，不以socket关闭或RPC ACK代判。主线两次真实运行正常退出，关闭分别301/314ms；没有改产品Runtime、超时或重试。

## 本机证据

隔离证据根 `.artifacts/realistic-cu-20261114/`：

- `viewport-trial/final-source-review.md`：独立源码审查与11文件清单。
- `viewport-trial/native-second`、`native-corrected`、`mutation-result.json`、`main-controlled.txt`：实际回归与负对照。
- `viewport-trial/evaluation/independent-report.zh-CN.md`：原候选逐题与混杂因素。
- `viewport-trial/evaluation/main-adoption-check.md`、`main-adoption-metrics.json`：主线重复失败、普通聊天和退出的独立核查。
- `runs/main-v6-kb2`、`runs/main-v6-chat2`：真实记录、后台状态、截图、正式journal和构件身份；KB截止后的完整日志由manifest关联到自有Profile原SID。
- `teardown-research`：无模型退出根因、原始栈及同构红绿对照。

以上是自动化的真实 Chromium 集成与模型测试，没有本轮人工窗口验收。下拉选择、跨页导航、常规任务稳定完成率和长任务实际提速仍需继续验收，不宣称整体交付完成。
