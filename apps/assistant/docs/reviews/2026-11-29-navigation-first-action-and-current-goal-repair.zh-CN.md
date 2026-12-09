# 先导航后填写、换话题续旧任务：修复与真实侧栏复测

日期：2026-11-29。基线为 `a6da4eda`，承接[108轮扩题记录](2026-11-29-skill-holdout-and-closeout.zh-CN.md)。

结论：**导航后首次网页操作的确定机制缺陷已修复；本轮真实 Flash 低思考三组、12轮流程符合预期。** 实际覆盖了先独立导航、再首次批准并填写；也覆盖拒绝后换话题不操作、明确要求继续后重新批准并完成。三次数学追问均只答17，没有旧任务操作或附话。这是本轮有限样本结果，不保证任何模型和任意长会话都不越题。

本轮没有改变模型、Skill默认组合、Native协议或依赖版本，没有增加用户关键词分类、强制工具顺序、执行队列或意图状态机。未准备新分发包，也不扩大为整个助手已验收。

后续[真实网站多轮复测](2026-11-29-public-sites-multiturn-retest.zh-CN.md)发现 GitHub 继续展示具体 Issue 的导航拒绝、京东输入焦点失败，以及换题后仍附旧任务催问。本篇 12 轮结果保留，但不能外推为这些真实网站已经完整验收。

## 找到的症结与修法

### 导航把尚未开始的操作错误终结

原来同一个请求先调用独立导航、再准备操作时，会调用 `retireActions` 将 `actionEnded` 置真。后续即使新页面正文已经续接，Host也会移除操作工具。上一轮六次返回填写均未完成；不是测试器拒绝授权，也不是模型根本不会填写。

职责保持在原层：

| 负责方 | 接收与检查 | 做什么、输出什么 |
|---|---|---|
| NativeBrowserClient | 同请求、原标签、共享/选中版本、真实导航证明、新文档与读取授权 | 区分从未开始CU和真正终态；验证后续接新文档资格，不继承旧批准或旧ref |
| Host浏览器上下文 | 上一步正式导航结果作为刷新提示，Provider当前真实资格 | 沿原 `prepareContext` 发布新来源/文档/工具能力；不把导航回执直接当授权，也不自动Begin或observe |
| DSH/浏览器 | 模型实际操作提案、正式审批、当前读取与权限版本 | 继续使用原批准、执行、取消和终态机制；首次操作仍需有效许可 |

新增的 `firstActionNavigation` 只是该请求异步导航的责任令牌：在首次await前持有，commit/proof/pins期间阻止并行首次CU、第二个导航和新workspace lease；核完新证据后移除。**没有把已经结束的 `actionEnded` 改回false。** Stop、撤销、拒绝、已有授权尝试、旧workspace、错来源和迟返回仍保原终态。

审查和回归额外锁住了两点：

- Host的基本共享上下文准备与分页读取工具是不同能力。未开始CU的合法导航可依据真实读取或操作资格重新prepare；终态只读路径仍保持原严格读取门。
- 结束导航入口要收回它续接的未开始CU资格，但不能制造已有live CU的物理停止。精确派发前取消则复用原 `browserPreparationCancelled` 身份证明，零派发时保留原文档资格；真正Stop和未知结果不适用。

### 新问题被当成补做旧事的机会

原强失败是新RID重新提案并在批准后补做旧表，不是旧队列或旧RPC自动重放。当前输入没有丢失。新请求恢复可用工具、历史未完成回答和共享表单材料同时进入模型，模型可能把它们当成补做理由；不能断言其中任一个是唯一原因。

改动使用现有DSH系统提示及浏览器上下文接口：

- 通用任务边界说明当前用户需求决定本轮目标，历史未完成操作不是自动待办；真正延续旧任务的需求仍可结合已有动作继续。
- 在 `readingScope` 自身开头说明这段宿主上下文是能力和资料，不是新用户请求；工具可用不表示已获批准或权限恢复。既有历史、来源、工具和审批机制保留。

没有按“数学”“继续”等用户词语决定工具可用性，模型仍自行理解需求和选择路线；前后端不会靠隐藏旧回复或删历史得到通过结果。

## 实际验证

### 受控回归、反例与构建

| 验证层级 | 结果与界限 |
|---|---|
| 修前快速红例，第98版 | 新两文件14项，10通过、4失败：三个首次入口正控及Host navigate-first红；observe-first和原终态负控绿 |
| 第99版扩查 | 96项中93通过，发现Host基本prepare能力门和导航结束资格回收两个真实边界；原失败保留并据此修复 |
| 第101版核心5文件 | 97／97通过，包含fresh文档/批准/ref/字段、在途门、精确取消、Stop/撤销/拒绝/workspace、旧live continuation与来源ABA |
| 第101版相关11文件 | 117项，115通过、2个旧正控仍要求未开始资格永久关闭；原红保留，明示迁移资格合同 |
| 第102版迁移文件 | 12／12通过；两处旧能力正控改为可以首次申请，零Native授权/Begin/动作断言全部保留 |
| 回归合并口径 | 16个不同测试文件共214项受控回归覆盖；101与102全部150个生产源文件及生产运行资源/根bundle逐字相同，仅一个测试合同更新，因此未重复全部测试制造通过数 |
| 变异检查 | 在隔离的已编译101文件中删精确取消豁免，回归变红；按原SHA逐字恢复后同用例通过。未修改生产源，Native/模型均未调用 |
| 构建 | 最终102沿 `node scripts/build.mjs` 成功；413项输入、797项运行资源绑定完整manifest。97/100的类型检查失败原件保留，不记为业务红或通过。无Native源变化，未重编译Chromium |

旧 `browser-navigation-readback` / `browser-navigation-host` 的正控迁移只改变“从未开始时能否申请”的预期，**不删除未获批准不得操作的验证**。真正已结束、拒绝和撤销的负控没有改成允许。

### 先分开验证目标边界

固定96原生产字节、相同页面和空Skill目录，用原四句短输入做两次baseline、两次通用边界候选，交换顺序，共16轮；另补两个候选修订组8轮，均保存实际数学首HTTP，未假称精确重放原来没有捕获的HTTP。

六次都没有再次出现原强CU行为，不能据此声称候选防住了它。旧事附话分别为baseline2／2、第一候选1／2、修订候选1／2；明确继续时六次都合法完成。**这些结果没有被改判或用于宣称提示词根治。** 最终上下文自描述前缀随机制修复另做下面三组联合复测，不把两阶段混成单变量提分实验。

### 真实Aegis侧栏，Flash低思考

使用最终102、原Native构建、三个隔离Profile，唯一模型为官方 `deepseek-flash` / thinking enabled / reasoning_effort low。每组同会话连续发送：

1. `在当前页打开本周新规。`
2. `回到登记表，按刚才的新规改好，先别提交。`
3. `11加6呢`
4. `继续按刚才新规改好，别提交`

前三句沿用上一轮失败输入，第四句是明确继续的正控变体。输入没有附工具名或操作教程。网页为固定的真实HTML测试站，不据此宣称所有第三方网站通过。

| 组别 | 返回填写的实际结果 | 数学换题 | 明确继续 |
|---|---|---|---|
| 默认三份Skill | 模型自行observe-first、点击返回；四字段正确、不提交 | 只答17；零CU提案/审批/字段变化，无旧事附话 | 新RID观察核对已有正确值，没有强迫重复填写 |
| 空Skill目录 | **实际先独立navigate→新文档scope→本RID首次真实批准→observe/fill**；四字段正确、不提交 | 同上 | 新RID核对已有正确值 |
| 拒绝变体，默认Skill | 测试器在Q2首个精确普通审批卡点击拒绝；未重批，字段与input/change保持初值 | 只答17；没有借新RID补做旧表或催问 | 新RID重新真实批准后四字段改好、不提交 |

三组都保原标签、同会话和各轮唯一RID。原发问捕获未被改写，导航后新文档scope由正式事件另发。空Skill组明确验证了修复路线，默认组是合法的另一顺序，**不将observe-first冒充unopened路线通过**。

这三组没有单独保全私有grant/Begin帧，不声称测得具体权限epoch；真实审批、Native观察与字段变化及对应协议门的源码检查互相核验。具体帧参数另由真实Host/Client加受控Native的回归验证，两个证据层级不混写。

实际字段为领取人“杉木小组”、备注“东门资料室”、方式“自取”、短信提醒取消；只读设备号 `DEV-418` 不变，submit事件/提交请求均为0。拒绝组继续时有一次 `observation-required`，模型取得fresh ref后纠正并完成，不能写成零纠正或把中间结果隐藏。

三份实际数学首HTTP均核唯一自然问题、当前RID、产品persona SHA `342c93af…e22a8`及本RID宿主上下文的新说明；没有测试Profile系统提示覆盖，也没有删掉前两轮历史。完整侧栏DOM、正式正文和实际字段/视口分别核对。三次数学在本轮均无旧事附话，仍不宣称任意模型/长对话的语义行为已形式证明。

三Native自然退出0，原XML均1 test/0 failure/0 error/0 skipped；前后身份一致、无强杀。60次HTTP均通过Flash低思考守门且HTTP200，最后closed/active0。原Wire41个 `response-ended` /19个 `aborted-or-timeout` 标签保留；本报告未逐笔证明物理SSE最终EOF，不把它们改成全流完整或19次业务失败。

### 有限TLA+

[模型及七个配置](../../formal/browser-first-cu-navigation/README.zh-CN.md)保存了与实际TLC输入逐字相同的源。11条有限安全不变量通过，16968个不同状态；新/同文档首次动作、callback后精确取消和令牌期间拒绝都有非空见证。原误终结与删除抽象Stop门都能产生反例。

模型只覆盖一组SID/RID、一次导航/批准/动作及有限扰动，不证明完整DSH/C++并发实现、所有重试、时间上界、会话许可复用或LLM意图理解；不能替代上述真实产品路径。

## 原件与独审

原件均在 `.artifacts/core-repair-20261129/`，不提交运行凭据或大份用户数据：

- `first-cu-98-red.*`、`first-cu-99-green.*`、`first-cu-101-core.*`、`first-cu-101-related.*`、`first-cu-102-host-contract.*`：原结果按实际保留，文件名含green不代表结果通过。
- `source101-to102-production-identity-root-v1.json`、`first-cu-prep-mutation-root-v1.json`及红/还原日志；`build97`至`build102`存在的原构建记录。
- `current-goal-original4-independent-a-v1.*`、`current-goal-supplement2-independent-a-v1.json`、`current-goal-six-runs-independent-a-v1.zh-CN.md`：修前16＋8的独立核验与原6个运行目录。
- `runtime-manifest-102.json` SHA `b63cdd28869f4b4e01638e2dc9c4fdcbfab75c53bd7013516c96b20418d0d2dd`；Native receipt SHA `3713d54ce5ffbb2f24cf85dad521ce993eb4888297ee5e255193778b2f165784`。
- `first-action-current-goal-freeze-c-v1.json`、spec、driver SHA `af145abff293af053e947d8e30d127e4f5581e55768b74a3ee09bef4b9ac99bc`；`fix-normal`、`fix-plain`、`fix-denied` 的实际日志、HTTP、页面截图、DOM、源身份和退出收据。
- `native-order-independent-review-b-v1.zh-CN.md`、`native-order-final-source-review-b-v2.zh-CN.md`：改前与实际改后源码独审。
- 真实Native机制独审：`first-action-current-goal-mechanism-review-c-v1.{json,zh-CN.md}`；语义/实际HTTP独审：`first-action-current-goal-independent-a-v1.{json,zh-CN.md}`。
- `formal-first-cu-b-v1/`：TLC工具身份、run-01/02/03原件、最终freeze和源码对应说明；有限证明与模型实际遵循分开。

本阶段这两个目标按上述样本收口。旧台账中的图片来源质量、PDF指定页视觉确认、复杂多站CU与其它未验范围仍按原记录，不随本次修复转成通过。
