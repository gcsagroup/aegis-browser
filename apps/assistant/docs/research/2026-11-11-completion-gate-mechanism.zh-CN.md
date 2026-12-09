# Completion Gate：只读机制核验

对象：作者固定提交`ab75d3bf9c7ee8874dd91e6f10639dee1327cc73`、`dsh-completion-gate@0.1.3`。本地6个核心文件与该提交blob匹配。核对实际安装DSH`0.2.2-rc.1`；没有安装、运行插件或改变产品执行链。

## 可借鉴的实际机制

- 官方`agent/turn-stopping`提供收尾边界；监听返回后，驱动重新检查正式inbox。无需改造核心Agent循环即可追加被明确委托的工作。
- 官方`steer()`进入`next-step`，可以在本轮继续；`followup()`进入`next-turn`并唤醒，当前轮仍先结束。作者早停恢复用后者，代码readiness阻断用前者。两者不能混称“阻止当前回答收尾”。
- 正式队列变化记录为`agent/inbox/spliced`，被领取后成为带来源的`user/message`。这条复用路径比自建重放队列或聊天数据库更合适；返回不代表异步持久化已经flush。

以上是已核源码合同，不是本产品已实现恢复。助手正文在钩子之前已经产生，追加工作不能撤回已显示的文字。停止钩子本身也不证明当前一定是自然stop；固定循环在有结束原因且无next-step工作时调用，不能仅见钩子就排除输出触顶。

## 原插件不能直接接入的边界

| 核对项 | 真实代码及影响 |
| --- | --- |
| 事件读取 | 作者`turnEvidence()`读`agent.session.events`，不存在便用空数组。当前Session没有这个公开属性；`snapshotEvents/eventAt`又是明确禁止新增调用的弃用接口，不能简单改名解决。需使用当前支持的查询/事件合同并验证。 |
| 未完成检测 | 合并最后助手正文与reasoning，匹配英文`I need to`、`next step`、`in parallel`等正则。不等于结构化证据缺口，不区分引用/否定/解释，也不适合中文普通聊天。 |
| 有界性 | 默认3次仅约束早停followup分支；coding readiness的steer分支没有对应总上限。不能把配置名当整条恢复链的上限。 |
| 状态持久化 | continuation、baseline、attestation等在内存Map；设置落盘不等于恢复计数和任务身份可冷恢复。重启后的边界须另验。 |
| 取消与新输入 | 作者异步检查后仍可能steer，没有再次验证signal；固定SDK中止后的唤醒会转下一轮。迟到恢复和新目标的优先级是需复现的风险，尚未进行运行验证。 |
| 能力面 | 整包涉及Git状态、检查命令、coding提示和管理路由；不是单一网页补证组件，不属于当前浏览器默认能力。 |

出处：[作者事件/措辞检测](https://github.com/AGSQ11/dsh-completion-gate/blob/ab75d3bf9c7ee8874dd91e6f10639dee1327cc73/src/index.js#L60)、[计数及续轮](https://github.com/AGSQ11/dsh-completion-gate/blob/ab75d3bf9c7ee8874dd91e6f10639dee1327cc73/src/index.js#L239)、[停止处理](https://github.com/AGSQ11/dsh-completion-gate/blob/ab75d3bf9c7ee8874dd91e6f10639dee1327cc73/src/index.js#L274)、[插件注册](https://github.com/AGSQ11/dsh-completion-gate/blob/ab75d3bf9c7ee8874dd91e6f10639dee1327cc73/src/index.js#L388)。本地DSH owning source为`dsh-agent/lib/types/runtime-types.d.ts`、`dsh-agent-loop/lib/index.js`和`dsh-session/lib/types/index.d.ts`。

## 当前决定与实验边界

先吸收正式停止边界、消息来源和队列职责；不引入原插件或自然语言探测。先完成两RFC题的恢复实验，再决定是否需要最小、一次性的收尾辅助。

原始失败已封存，并重新验证同一Native构件可读目标原文。新实验从同一已失败正式截点建立隔离分支，比较原题重试、明确补读提示、人工真实范围，每种每题重复两次。另有2种普通问题各重复两次，共4个保护回合。

这些是显式反馈后的恢复实验：原题重试并非初次请求字节重放，人工给ref不算自主定位改善，成功续读也不自动代表理解或最终结论正确。没有默认恢复策略，不能由本次对照宣称通用补读问题已修好。模型请求串行、无自动重试，240秒watchdog仅为评测控制，走官方取消。

输入冻结与试验记录：`.artifacts/reviews/rfc-premature-close-20261111/plan.json`、`manifest.json`，正式运行目录`candidate-2026-11-11T08-29-03.523Z`。16回合已完成，实际收益和耗时见[Gemma恢复报告](../reviews/2026-11-11-gemma-rfc-recovery.zh-CN.md)；实验反馈有效不等于默认自动恢复已经实现。

## 本产品的续轮授权边界

`src/host/browser-context.ts`只在每轮第一个step，从实际用户消息的`rpcId`准备本轮网页scope。没有这个请求身份时，会置为`unavailable`、`requestId=null`；`page-tools.ts`据此拒绝读取。

因此不能将社区插件的`followup()`原样接入，再假设它自动继承旧轮网页授权。同轮`turn-stopping → steer`可以作为候选，仍须验证取消、新用户输入、正式来源、真实停止原因和只恢复一次的边界；不能为了让续轮可读而绕过浏览器授权。

## 目前缺少的触发事实

当前合同包含已共享来源、节选标志、读取权限、快照引用和分页入口，没有结构化的“当前任务依赖哪些资料、还缺哪个关键结论”。三种事实不能混同：

- 页面节选，不能证明普通祝福或算术需要补读。
- `nextRef`非空，只证明模型已选范围还有正文，不能证明剩余部分影响当前答案。
- 工具可调用，不能证明此时必须调用。

所以停止钩子不是缺口探测器。当前不加入默认门禁或措辞检测。后续若验证一次收尾复核，先限定人工明确标注的资料任务，在正式历史中记录干预和耗时，由模型判断是否还需取证；不能把实验资格暗中扩成产品对所有聊天的自动路由。模型明确委托的范围内，工具可确定性续页与核对范围，但这条路线本身不能解决首次零调用。
