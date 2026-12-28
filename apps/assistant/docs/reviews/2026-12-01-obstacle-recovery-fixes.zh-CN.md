# 遇阻恢复：已确认缺陷修复与原生复现记录

日期：2026-12-01。源码 HEAD `e77937677116a368a53136feef5a4c755283087d`；本文件逐项记录工作树候选，不代表已部署到用户预览。

## 一、空抓取正文被归为返回资料：已修候选

### 为什么修

`inspectPublicRead` 先按外层 text 非空设置 returned，单个 JSON 文档即使 `markdown: ""` 也因此为 returned。模型收到的是“公开网页正文读取回执”，既有 empty 已表示没有可用目标正文；这里混入报文元数据，会使模型和过程投影收到不准确的正文状态。

最小输入无须模型或网络，修改前已稳定复现；正式 Host → 官方 MCP → 下一次模型请求也能复现。不是将所有工具成功改成失败，不是依据网页出现“登录”“验证码”推断受阻。

### 怎样修，谁负责

- 只在现有 `src/public-read.ts` 最终分类，识别**可完整判读的单个文档**且 markdown 为空或空白，返回现有 empty。
- 原始 MCP `isError`、正文、警告与日志保持各自含义。failed、unknown 仍优先；判读预算、多块聚合和普通搜索文本合同保留。
- Host 正式回执与 Client 操作投影复用同一解析函数。没有另建状态库、工具、重试或路径选择规则。模型仍决定下一步。
- empty 不被伪装成站点明确阻挡；本次没有新增失败站点提示。正常正文带警告仍为 returned。

这是对已存在事实分类的窄修。MCP 将协议/工具错误与结果内容区分，未规定本产品的 empty 分类；不能把本修法宣称为 MCP 官方强制实现。[MCP 工具结果与错误合同](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)

### 实际验证

| 验证 | 结果与边界 |
|---|---|
| 修改前纯函数回归 | 新空正文例失败：returned ≠ empty；原日志保留 |
| 修改前 snapshot145 标准构建与官方 Host/MCP | 构建通过；4个新增场景中3个空正文失败，非空带警告正控通过 |
| 修改后纯函数 | 10/10，通过；它们也包含于下述124项，不重复累加 |
| snapshot146 标准 `node scripts/build.mjs` | exit0，421个冻结输入保持一致，使用原锁定且匹配的补丁依赖 |
| 相关6文件回归 | 124/124，零失败/取消/跳过；包括5个新增Host场景、同轮空→可用→新轮隔离、大结果重投影、原预算/多块/搜索/图片来源/UI投影 |
| 独立方案与实现复审 | 已完成，未发现确定阻断；复核了146实际日志与冻结输入哈希 |
| 真实模型与真实 Aegis 网站任务 | 本项尚未以真实模型/实站验收；受控 ResearchModel 只证明反馈送达，不证明模型一定换对方法 |

证据根：`.artifacts/obstacle-recovery-20261201/`。保留 `public-read-unit-red.log`、`public-read-host-red-145.log`、`public-read-unit-green.log`、`public-read-regression-146.log` 及相应退出记录。构建回执为 `.artifacts/core-repair-20261129/build145.exit.json`、`build146.exit.json`。

独立记录：[方案](../../../../.artifacts/obstacle-recovery-20261201/public-read-plan-review.zh-CN.md)、[实现与146复审](../../../../.artifacts/obstacle-recovery-20261201/public-read-implementation-review.zh-CN.md)。

## 二、回车已显示结果却自行停下：已复现并修复一种机制，候选待完整验收

两次用户原始会话已确认：不是用户主动 Stop，Native unknown/inputStopped=false 后 Host 退役。现在仍不能断言是用户手势、加载状态或 Actor 回调竞态中的哪一个；不通过删除安全门或把 unknown 改为成功来修。

已新增真实 Native 单叶机制探针 `AssistantSubmitApprovalBrowserTest.ApprovedEnterFetchNavigationBeforeNativeReply`：实际获批 Enter → 可控 fetch → 新文档；独立请求计数、真实导航时间、Native 回执、止写 ACK 与现有读取协议分别记录。若 R1 前置未命中，明确记未覆盖；探针 SUCCESS 不等于用户问题修好。方案已独审，读取协议错误另设硬门。

初始阶段只新增原生测试；后续匹配对照锁定一处 Native 判定缺陷，才修改候选表达式。Host 的退役、停止与只读延续策略没有改变。

### 基线实际结果

- 首轮 C++ 编译发现测试自身两类 API 用法错误：捕获 lambda 使用普通 BindOnce、lvalue Dict.Set 链式调用；已按 Chromium 现有测试 API 修正，原失败日志保留，不算产品红测。
- v2 只编 `assistant_action_browsertests` 成功，输入哈希保持一致；用户当前 chrome.exe/chrome.dll 哈希均未改变。标准同步回执单独保存，不冒称完整浏览器重新构建。
- 一个基线用例实际通过：主页面不在加载、无主导航竞争；真实 Enter → fetch → 新文档，导航开始约48.7ms，Native回复约1.382s，返回 document-changed/inputStopped=true；后继正文与真正 action-end ACK 均满足断言。
- 这没有复现用户的 unknown。只能否定“异步 fetch 后导航一定丢手势”的泛化判断，不能排除原始站点还存在不同的手势或时序情况。
- 首次 launcher 汇总 XML 没保留 RecordProperty。原辅助脚本把缺属性默认归类正常，已将该记录另行审计为未分类，未当修复证据。随后复用同一测试程序，以 Chromium 的 `--single-process-tests` 直接保存完整 GTest XML；该开关只改变测试启动器，真实 renderer 仍保留。不得与浏览器 `--single-process` 混淆。

证据：`native-test-build.log`（首轮失败）、`native-test-build-v2.log.receipt.json`、`native-r1-first/run-audit-v2.json`、`native-r1-direct/result.xml` 与 `facts-v1.json`。两个成功运行是同一个基线用例，不重复计算独立覆盖。

当时准备的下一项匹配对照只改变**派发时**子 frame 仍加载，Observe/Prepare保持基线，从而核查整页IsLoading与主导航冲突是否被混为一谈；在拿到下面的对照结果之前没有修改产品守卫。

### 匹配对照与已实施窄修

该对照后来实际命中：

| 条件与结果 | 修改前 | 修改后 |
|---|---|---|
| 主文档已解析、无未提交主导航、子frame仍加载 | 满足 | 满足 |
| Enter / fetch / 结果页请求 | 各一次 | 各一次 |
| 导航手势、发起frame与实际结果正文 | 校验通过 | 校验通过 |
| 派发日志 | sourceLoading=1、candidate=0 | sourceLoading=1、candidate=1 |
| 正式 Native 回执 | unknown/inputStopped=false；约60–66ms返回，两次稳定复现 | document-changed/inputStopped=true；按新文档交接 |
| action-end ACK | true | true |

只将 `DispatchAction` 的导航候选门统一为已有普通点击使用的 `may_navigate && !HasUncommittedNavigationInPrimaryMainFrame()`，删除按 ordinary_click 分叉使用整页 IsLoading 的旧判断。子frame加载不等于主导航竞争。没有新增工具、特判网页/词语、自动重试或恢复状态机。

这只改变已获批动作的导航交接资格，不能直接授权新文档或证明用户目标完成。手势、发起frame、导航ID、控件指纹、许可、停止/撤权、POST与重定向保护均保留。navigate、reload/history调用者自身的IsLoading前门也没有借此修改。

v4编译只更新测试目标，用户chrome.exe/chrome.dll保持原哈希。原红例完整通过，包含原先的退出清理断言；同样代码的7项保护加普通Enter基线中，7项通过、1项在业务断言之后因AX COM引用清理失败。合并原红例，当前为**9个不同Native用例：8完整通过、1退出清理失败**，不宣布全部通过。

失败叶 `ApprovedEnterStopsAfterWindowLosesForeground` 的 `submission-expired`、输入0断言均通过，未进入本次修改的DispatchAction；唯一失败为 `content_test_suite_base.cc:89` 的ghost_count=1。重复仍相同。后来以同叶、同参数、只反向候选表达式重建v5，旧判定也仅因同一AX清理失败。只能说明该样本不是本次表达式单独引入，不能定位泄漏责任方或把失败转为通过。原断言不屏蔽。

临时基线随后精确恢复；v6标准同步、测试构建与修复v4的测试exe同字节，最终child/base两叶均完整通过。复跑不增加唯一覆盖。之后确认用户预览已退出，才经既有`assistant-dev.ps1 -Action build`完成v7浏览器标准构建，未关闭任何用户窗口或覆盖用户Profile。

当前实测证明这是一种可重现机制，不证明原始点评两次都由此造成；当时没有源页面loading字段。新对照也不覆盖Observe/Prepare本来就发生在加载中的情况。

证据：`native-r1-child-red/`、`native-r1-child-red2/`、`native-r1-base-v3/`、`native-r1-child-after/`、`native-protection-summary.json`、`native-focus-control-repeat/`、`native-focus-old-gate/`、`native-r1-child-final/`、`native-r1-base-final/`、`focus-comparison-restoration.json`。独立审查见[候选门实施审查](../../../../.artifacts/obstacle-recovery-20261201/navigation-candidate-gate-plan-review.zh-CN.md)、[最终证据复审](../../../../.artifacts/obstacle-recovery-20261201/navigation-candidate-gate-final-review.zh-CN.md)。

## 三、本轮边界

- 旧 Enter 重复审批候选仍独立保留；不能借其既有158项回归宣称本次自动中断已解决。
- 本轮开始用户预览为 snapshot139；后续观察到用户已退出，才构建v7。真实隔离Native侧栏多轮使用snapshot151/153，思考菜单使用154；未复用或清除用户登录/Profile。
- 视觉辅助、模型下载、整轮恢复合同、站点验证均没有借本次窄修实施；[ADR-023](../ADR-023-obstacle-recovery-observation-boundary.zh-CN.md)仍为提案。
- 临时原生构建发现的两项其它修改只读保留，单独记录哈希，不覆盖、不归为本次修复。

后续思考档位、真实多轮、用户干预和形式验证汇总见[本轮验收清单](2026-12-01-overnight-acceptance.zh-CN.md)。
