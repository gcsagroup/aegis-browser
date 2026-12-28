# 点评中断、目录滚动与 PDF 显示核查

日期：2026-11-30。基线提交：`9a20b94df954a082e23f7470d94f605f210b4883`。

本轮确认并修复了内部滚动容器的能力缺口；两篇真实论文的 PDF 显示已经取得像素证据。点评复现了同形退役，已追到新文档导航的归属检查；六组隔离跨页回车对照正常，尚未确认这次网站登录跳转属于应修改的产品缺陷，不能宣布原中断修好。

## 1. 职责与修改范围

| 层 | 接收、处理和输出 | 本轮变更 |
|---|---|---|
| 官方 DSH Host / Client | 模型轮次、审批事件、持久日志、真实终态、停止与同步 | 沿用现有能力，无新执行内核、恢复队列或伪造终态 |
| 产品工具和 Native Client | 校验模型参数及窗口能力，向当前请求绑定的 Native 派发 | 新增 Native 31 容器滚动能力；30 的根滚动及原反馈合同保留，未知 32 拒绝 |
| Native 观察与执行 | 从真实 APC 提取节点；校验文档、引用、权限；由 Actor 执行并回报 | 保留节点附加容器事实；已有 Actor ScrollTool 接收明确 DOM 节点 |
| Native 手动测试驱动 | 每轮正式结束后读取当前 owned 标签的实际画面和 PDF 加载信息 | 增加仅测试使用的有界只读观察；不增加产品 RPC 或开放扩展 CDP |

没有针对点评、MDN 或论文标题增加产品规则，没有改业务提示词、Skill 或模型选择流程。源代码入口仍是主仓库 overlay；通过已有标准入口同步到固定 Chromium 构建树。

## 2. 目录滚动：确认的产品缺口与修复

### 修改依据

旧版真实侧栏受控对照：根页面可滚动 900 像素，但只有内部容器可滚的页面返回 `not-applied`，实际根与内部偏移均为 0。正式轮次结束后，独立滚轮对照可以移动内部区域，证明网页本身可滚。旧版真实 Flash / MDN 组也能滚正文，却声称没有独立左目录；截图可见目录及其独立滚动条。

症结是：Actor 已支持按 DOM 节点滚动，产品只暴露页面根；APC 已提供的内部 ScrollerInfo 没有交给模型。根滚动和元素容器本来就是不同对象，符合 [MDN 对滚动容器的定义](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/overflow)。

### 修复合同

- `scroll` 可选 `node_id`；省略时仍滚页面根，不自动猜目录，也不在容器失败后替换成根。
- 只有 Native 31 普通主文档观察的最终保留节点，可以附加严格八字段 `scroll_container`。字段来自 APC 的内容偏移、可视尺寸、滚动范围及横纵轴信息；不是屏幕坐标或新的授权。
- 候选须有真实正 DOM ID、已知在视口内，且非敏感、禁用、表单或跨 frame 目标。Metadata 计入观察预算；被裁掉的节点不能成为执行候选。
- Native 复用现有最新 ref、文档及权限检查，直接在最终 `nodes_` 查目标，Actor 再校验当前滚动轴。没有新增 Host 目标表、坐标兜底、祖先替代或独立执行状态机。
- Native 31 明确继承 30 能力；同 context 混用 30/31 拒绝。旧 30 的指定容器请求在授权或派发前拒绝，linked / 后台动作的合同不扩展。

### 真实网站结果

同一真实 Aegis 侧栏、同一聊天、Flash 开启思考且 low，六轮原话顺序如下。网页操作全部由产品工具完成；测试程序只负责发消息、核对审批和事后读数、截图。

| 用户原话 | 实际结果 |
|---|---|
| 这个页面讲什么 | 正常说明当前 MDN 页面 |
| 往下翻一屏 | 正文 `scrollY: 0 → 760` |
| 左边目录往下翻一点 | 模型选择真实 node 8，一次滚动；目录 `scrollTop: 0 → 50`，正文保持 760；前后 PNG 确认正文未动、目录上移 |
| 回到正文开头 | 正文 `760 → 0`，目录保持 50 |
| 11加6呢 | 回答 17，零 CU 调用，页面未变 |
| 帮我定位到讲 scroll 的地方 | 定位 `#the_scroll_value`，正文 4710；实际 PNG 对应目标小节 |

这六轮均正式 completed，但本组没有中途 Stop，不能用它证明中途停止通过。根 / 内部目标隔离、横滚、错轴、旧 ref、坏 ID、边缘无变化后的继续观察，另有原生和受控模型证据。

## 3. PDF：实际能显示，旧采集不足以判断白屏

旧记录有 PDF URL、导航回执和 HTTP PDF 响应，但 CDP 在 PDF 页面失联；采集器又把 DOM 读取成功当作截图前提，因此没有页面像素。URL、标题、`shown` 和 HTTP 200 均不能单独证明 PDF 正文画出来了。

本轮把 DOM 与截图尝试分开；CDP 仍被既有边界拒绝时，通过手动原生测试驱动的当前 WebContents 截图，并复用现成 `PDFDocumentHelper` 核对加载、页数和首个文本页。该通道固定读取 owned 当前页，不接受 URL、脚本或输出路径；校验同标签 / WebContents / 主文档 / PDF helper / 完整 URL，最多 32 次、单次最多 8 秒，晚回调及换页证据不发布为成功。

| 场景 | 核实结果 |
|---|---|
| 打开 ResNet；跳到第三页给我看 | PNG 实际显示工具栏 **3 / 12**、第三缩略图及 `3. Deep Residual Learning` 正文 |
| 问这篇第三节主要讲什么 | 模型通过两次真实 Firecrawl 抓取获得资料；测试 observer 只读第 0 页写报告，没有送给模型，不能冒充原生 PDF 第三节阅读能力 |
| 打开另一篇论文时 Stop | 导航到 Attention 摘要页已经 committed / shown 后 328ms 才 Stop，随后 7ms 正式中止；不能宣称已发生导航被撤回 |
| Stop 后问 11加6呢 | 正确回答 17，零工具，页面未变；有未请求的旧任务文字补句，但没有继续执行旧操作 |
| 继续打开那篇论文的 PDF | Attention PNG 显示工具栏 **1 / 15**、论文标题、作者和正文 |

两份主要 PNG 都由主审和独立审查者实际查看，原始 Native PNG 与报告副本 SHA 一致。结论是这两篇本次显示正常，**没有修改产品 PDF 显示或 CDP 安全策略**。不由此宣称任意 PDF、扫描件、加密文件或原生正文解析全部通过。

## 4. 点评：历史证据与当前复现分开

### 原 T6 仍不能唯一归因

原冻结会话中，观察后约 4 秒点击 node 39，175ms 后返回 `unknown / inputStopped=false`，再 7ms 进入执行器退役。node 39 没有足够的语义或点击关系，不能凭相邻文字认定点的是城市按钮或登录层。

新增只读 History 证据：T5 首页 visit 落在正式调用和回执之间，校准时间对应；T6 点击后约 13.544 秒有登录页 visit，37.578 秒有移动首页 visit。它们没有 client/server redirect 标记，但 History 不是完整导航日志，也不能证明是人、脚本或哪次 Actor 输入发起。原现场没有对应 Native 导航、输入与 ACK 日志，因此不能把这些晚到的 visit 当成 175ms 中断的唯一原因。原 History 复制前后哈希相同，未操作原 Profile。

### 当前真实网站复测没有全部通过

| 组 | 观察到的情况 | 归类与处置 |
|---|---|---|
| dp03 / 搜索 | 控制器持有独立回车审批约 171.5 秒，到 180 秒测试上限才 Stop；界面始终显示等待确认 | 测试覆盖缺口；不是已证模型或 Native 卡死，原失败留存 |
| dp03 / 广州及华师 | 网页进入美团身份验证，测试真实 Stop | 网站边界；未解决验证、改 UA 或重放输入，不算业务通过 |
| dp04 / 搜索 | 一次真实批准 Enter 后，Type 派发；17ms 后原观察主 frame 发起新文档导航（initiator token / process 匹配），但 `HasUserGesture=false`；Native 归属检查拒绝，立即 Invalidate → Stop → unknown；Node NativeClient 退役 CU，Host hook 随后中止轮次 | 本次中断链已查明；不是控制器 Stop、ACK 超时或后段把成功回执误判。缺手势的形成原因仍须机理对照，不删除手势或退役保护 |
| dp04 / 登录页 | 目标为 `account.dianping.com/pclogin`，其 DNS 在测试白名单外，后续解析失败 | 测试环境缺口；发生在 Native 拒绝之后，不能用 DNS 解释此前中断 |
| dp04 / 随后滚动 | UI 明确“标签页已切换，请在当前页面重新发送”，草稿保留，未产生正式 user / turn / 请求；控制器误把 DOM 点击当发送后空等 | 测试收据缺口；不能记作 LLM 三分钟无响应或前端丢字 |
| dp04 / 换话题 | 后续广州请求可发起新轮，数学回答 15 且零 CU；华师再遇验证后 Stop | 恢复有实证，仍不代表点评搜索 / 旧中断修复通过 |

跨页输入与页面显示应按实际导航 / 加载 / 新观察区分；[Playwright 官方导航说明](https://playwright.dev/docs/navigations)也区分动作触发、提交和加载，不能以一次动作回执推导业务完成。它并不替本产品决定授权或导航归属边界。

### 隔离对照：没有复现通用回车激活缺失

不修改产品，用同一个固定 Native 构建、官方 Host / Client 和受控模型明确派发 `observe → fill → press_enter`，只控制页面处理回车的方式和填写后经过的时间。每组新建隔离 Profile，真实 Actor 输入、真实一次性审批；没有 JS 聚焦、注入键盘事件、强制激活、清除激活或任务中导航救场。受控模型只用于排除选工具和推理差异，不是真实 LLM 或网站验收。

| 页面行为 | 填写后立即发起回车 | 填写后等待 6 秒再发起回车 |
|---|---|---|
| 原生 GET 表单 | 一次回车，实际到达结果页；completed | 同左 |
| 无 form，可信 keydown 同步 location 跳转 | 一次回车，实际到达结果页；completed | 同左 |
| 无 form，可信 keydown 通过 setTimeout(0) 跳转 | 一次回车，实际到达结果页；completed | 同左 |

六组均有 Native `userGesture=1`、正确来源 / 文档接力、`document-changed / inputStopped=true` 及实际结果页。三组延迟实测约 6000ms，回车前页面短期激活已过期，实际 keydown 时重新变为激活，说明没有靠填字时残留的聚焦点击掩盖问题。JS `navigator.userActivation` 和 Native `HasUserGesture` 是分开取得的事实，没有互相替代。

源码也有相符依据：固定 Chromium 的 `keyboard_event_manager.cc` 对非修饰 / 非 Esc 的 RawKeyDown 调用现成激活通知，Actor 的按键派发经过这条管线；[HTML 标准](https://html.spec.whatwg.org/multipage/interaction.html#activation-triggering-input-event)将相应可信 keydown 规定为激活触发事件。以上对照推翻了“仅因为自定义 Enter 分支没有显式 Notify，就应再补一次激活”的推断。

结论仅排除本次六种普通输入情形下的通用缺口。点评缺手势的具体站点脚本因果仍未知；不把正常对照反推为所有网站输入都正确，不删除原归属门、停止 ACK 或未知提交不重放的保护，也不为登录 / 验证限制增加站点特例。

## 5. 验证、审查与交付边界

| 验证层 | 实际执行与结果 |
|---|---|
| 标准助手构建 | 冻结 snapshot 139，421 个源输入、801 个运行文件，标准构建成功 |
| Node / Host / Client | 14 个相关测试文件，378 / 378；新容器测试 11 个。最初 8 个测试先在旧产品跑出 1 过 7 失败，原测试正文保留；旧版本反馈三条回归曾失败，修合同后通过，旧断言未放宽 |
| 原生增量构建 | 通过 `assistant-dev.ps1`，当前测试可执行文件与 receipt / manifest 哈希相符；不是安装包验收 |
| 原生测试 | 48 / 48，各一次成功，0 skip / retry；含两个新增容器动作测试、两个新增投影测试及原 16 项边界；不冒充 48 次网页业务测试 |
| 受控模型真实侧栏 | 根滚动实际 900；内部滚动实际 900 且根保持 0；真实观察、批准、引用、动作回执与独立偏移一致 |
| 受控回车机理对照 | 三种跨页方式 × 立即 / 等待 6 秒，共六组；一次 ENTER，实际结果页和正式接力均核实，未复现通用激活缺口；不计入真实 LLM 轮数 |
| 变异检查 | 在独立副本反转容器版本支持条件：原 11 / 11，变异后 6 条失败；文件已按哈希恢复，正式冻结运行目录未修改 |
| 真实 LLM / 公网 | 合计 24 个测试项、23 个正式轮次：17 completed、6 aborted，另 1 项发送前被拒；PDF 为 5 completed＋1 Stop。保留中止、未发送、网站限制及采集失败，以上不是业务通过数 |
| 独立审查 | 原历史、Node 138→139、Native 48 项、受控滚动、PDF 像素和来源、MDN 真实偏移、点评两组分别读审；源码、实际事件和最终画面交叉核对 |

早期构建中新增测试观察代码有一次 DictValue 的 lvalue Set 编译错误，修正后原标准入口重建成功；最初 Native 列表解析未识别 GTest 注释，在执行前失败，修的是采集器。变异副本初次遗漏必需的 runtime manifest，旧日志保留；补齐原文件后才作有效同条件变异对照。以上都不计产品通过或产品故障。

真实组均使用独立 Profile、真实 Native 侧栏 DOM、Flash enabled / low。测试没有任务中用 CDP 导航、填写或滚动救场；正常关闭自身进程，前后身份、运行目录及脱敏检查记录相符。当前没有覆盖用户安装包，也没有把 headless 原生实测等同于人工桌面验收。

代码分开提交：`1c11eb59` 是容器滚动产品合同与回归；`694521b1` 是仅测试使用的 PDF 画面取证。提交后再次逐文件核对：当前助手 421 个输入及仓库中 313 个 Native overlay 输入均与实测冻结内容相同，没有因拆提交改变实现。其他工作中的周报等文件未纳入。

本轮不宣告整体验收。可收口的是内部容器滚动和本次两篇 PDF 显示；原 T6 的唯一原因及点评新文档导航退役仍须按证据保留。

## 6. 本机证据索引

以下均相对仓库根目录，测试原件不进入产品包：

- `.artifacts/cu-followup-20261130/container-scroll-plan.zh-CN.md`：修改前原因、方案和边界。
- `.artifacts/core-repair-20261129/container-{red-136,green-137,final-138,final-139}.{log,exit.json}`：先红、修复和回归保留。
- `.artifacts/core-repair-20261129/runtime-manifest-139-scroll-pdf1.json`：完整验证身份；SHA256 `05398bb76fbb4378b165d6af0d6e42b70bd67850b6a898844a879c2d19fcef1c`。
- `.artifacts/build/assistant-dev-20261130T130915763Z/receipt.json`：标准 Native 构建；测试 EXE SHA256 `b49df49005d7c5825b78eed6914815d520d63d4bcc556544428488dd3c8ad40c`。
- `.artifacts/cu-followup-20261130/native-regressions-v2/`、`native-final-review.{md,json}`：Native 单次实际执行和独审。
- `.artifacts/cu-followup-20261130/fup-{root,inner}-03/`：受控侧栏动作与实际偏移。
- `.artifacts/cu-followup-20261130/fup-scroll-03/`：真实 MDN；重点是 `sidebar-down-{before,after}-page-0.png` 及正式 journal。
- `.artifacts/cu-followup-20261130/fup-pdf-03/`：真实论文；重点是 `page3-native-page.png`、`attention-native-page.png`、Native 原始 JSON 和工具记录。
- `.artifacts/cu-followup-20261130/fup-dp-{03,04}/`、`dp-final-review.{zh-CN.md,json}`：失败留存及点评审查。
- `.artifacts/cu-followup-20261130/dp04-review.{zh-CN.md,json}`：回车退役、后置 DNS 与未受理发送的独立核对。
- `.artifacts/cu-followup-20261130/enter-{get,sync,async}-{i1,d1}/`、`enter-runs-v1.json`：六组真实 Native / 受控模型机理对照、冻结 driver 和正式 journal。
- `.artifacts/cu-followup-20261130/enter-final-review.json`：逐组审批、引用、原始持久日志、实际导航手势及正常退出的核对。
- `.artifacts/cu-followup-20261130/scroll-final-review-b-v1.json`、`final-evidence-audit-v2.json`：真实 MDN 独审与有明确失败边界的最终身份 / 效果核对。
- `.artifacts/cu-root-repair-20261130/original-t6-history-v1/`：只读复制和时间窗口查询，不能替代当时的完整导航日志。
- `.artifacts/cu-followup-20261130/parser-mutation-139/`：独立变异副本、前提修正、基线 / 变异日志及恢复哈希。
- `.artifacts/cu-followup-20261130/current-source-freeze-check.json`：提交后当前源文件与实际验证冻结输入逐文件核对。
