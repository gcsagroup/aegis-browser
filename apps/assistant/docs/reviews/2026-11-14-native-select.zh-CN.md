# 原生 HTML 单选：接入与验收

结论：接入原生 HTML 单选能力，补上此前只能观察却无法可靠选择的控件。真实 Gemma 已自行调用并正确选择部门；三步报销仍未完成，不能据此宣称常规 CU 已全部可用或长任务提速。

## 职责和边界

- Renderer/APC 提供每个真实 select 的选项 value、text、selected、disabled；text 是现有 APC 文本，不冒充全部视觉 label。
- Native 仅导出当前已授权观察中的普通控件。隐藏选项及隐藏 optgroup 的原始值在 DOM/样式负责层过滤，不在 Host 用文字黑名单过滤。
- 模型通过 `browser_select_option(source_id, ref, node_id, value)` 明确选择目标和精确 value；Host 不按问题猜字段或选项。复用 DSH 执行、会话首次确认、现有授权与取消链。
- Native 先校验缓存观察中的单选、完整值、唯一匹配和禁用状态，再交现有 Actor。Renderer 在实际 SetValue 前再检查 live single、connected、enabled、精确值唯一及实际暴露状态。
- 新 `require_unique_visible_option` 开关默认 false，仅 Aegis 开启；上游 Actor 默认调用及 Clone 行为保持。不是另建 JS/CDP 执行器。
- 原生 SetValue 产生可信 input/change；页面脚本仍可能自行响应事件。工具没有额外提交动作，也不能保证网站事件不会导航或发请求。
- 每个控件最多64项，继续受既有单节点/总文本、512节点和150KB最终JSON边界约束。多选、列表或值不完整、隐藏/禁用/重复值均拒绝；不得猜被省略值。
- 动态 Renderer 拒绝仍沿现有保守停止/unknown/执行器退役链，不新增自动恢复码或重试。跨文档续接不在本提交范围。

`browser-use` 只同步工具路由：点击、普通填写、滚动用原工具，单选用新工具并从实际 select_options 取 value。没有添加“继续努力”提示、完成门禁或针对测试网页的逻辑。

## 可维护性和来源

实现基于固定 Chromium 源码 HEAD `ffd9db13ba93b51821dc2a42d38c5681b7ea7b9b`，没有照搬最新接口。八个新增 overlay 属于 Actor SelectToolRequest/SelectAction/Renderer SelectTool，以及 Blink WebSelectElement、HTMLOptionElement 的既有源码位置；其相对固定上游的改动是可选 guard 传递与共享资格检查。官方同步入口增加这八个明确文件，不放宽目录白名单。

隐藏判断在 APC 采集与 live 选择复用同一 Blink 谓词。局部选项截断与全局遍历停止分离，避免第65项导致有余额的后继输入框、按钮消失。共享检查不依赖关闭下拉 popup 的选项独立 LayoutObject。

## 实际验证

候选冻结 R3 的26项输入经独立校验全匹配；主线精确导入这些文件，加一项必要 Skill 路由同步。构建 receipt 原字节导入，没有重写历史路径或伪造构建证明。主线使用官方入口完整 GN 生成，构建证明为 `assistant-dev-20261113T220653217Z/receipt.json`。

主线和实际测试候选的构件 SHA 相同：

- chrome.dll：`f7e4f7ef867743742140f3dceaa234884dc8718792e11864e572b0368c3b0568`
- assistant_action_browsertests.exe：`893d942c46b923395963ac8125507adc7aad6ea8f418c5a600c4e1dcdbb0daa2`
- blink_unittests.exe：`2aa59a06846d2c355ea59830f52e4bb5ee9280db7eb0066cbb82571af7f750ea`

| 验证层 | 实际结果 | 口径 |
| --- | --- | --- |
| 主线官方 Node 构建及受控回归 | build PASS，69/69 PASS | 当前所选七个测试文件，不能写成候选的另一组70项 |
| 候选 Node R3 回归 | 70/70 PASS | 含直接 select 取消后当前中断上下文、下一普通轮清除及变异红绿；测试集合与上一行不同 |
| 新选择/viewport集合 | 19/19 PASS | 14个合成观察＋5个真实 Browser/Actor 用例 |
| 既有观察/操作/普通页面回归 | 36/36 PASS | 与上一行有5个Select用例重叠 |
| Blink 观察与编码 | 4/4及1/1 PASS | 实际 Renderer/DOM/APC 执行 |
| 去重后的 Native 测试 | 55个不同测试 PASS | 60次执行，不重复计重叠用例 |
| converter unit 对象 | 仅编译通过 | 未独立执行 components unit；不计测试PASS，相关presence行为另由真实Native用例覆盖 |

真实用例覆盖关闭下拉框普通选项、空值/精确值、selected/disabled presence、可信事件、隐藏及CSS optgroup、同值歧义、观察后 multiple/duplicate/隐藏样式变化、取消/撤权/旧ref。默认 Actor 对照允许的动态变更，在 Aegis guarded 路径不产生选择或事件。没有测试重试或调大模型超时。

## 真实模型结果

均使用 Gemma、隔离 Profile、loopback CDP、真实 Native/Host/Client/侧栏；没有桌面CU、生产账号或对外业务操作。

**报销 T03：FAIL，282.223秒。** 模型自行调用一次新选择工具，Native applied；后续观察确认市场部已选中，并实际进入步骤2。最终未保存草稿、未提交审批，正式终态为本地 `CONTEXT_WINDOW_EXCEEDED`，不是本次已经证明的上游HTTP400。具体完整input/reserve和服务端耗时拆分未取得。

该轮有24次观察、31次填写、1次点击、1次选择，没有显式滚动调用。node113从未出现在24份观察中，却被反复填写19次并全部拒绝。不能因此推断113真实存在或只是离屏；也不能把APC rootScroller.x/y当作浏览器scrollX/scrollY。Native拒绝未经确认目标正确，模型规划与工具事实组织仍需继续改善。

**主线共享 MDN 长页三轮普通聊天：主要要求PASS。** 12.802/14.963/7.782秒，均一次正常轮次结束、零工具，保留各轮时间、地点和事项，未串入旧时间；书签解释主要正确。此证据不等同于零准备I/O，也不足以宣称性能完全中性。

候选与主线相关模型测试均正常 OS exit0、GTest/XML结束、无强杀、runtime前后哈希相同。这证明测试收尾，不代判报销成功。所有记录只保留在本机隔离目录。

## 剩余边界及证据

未证明所有 CSS、inactive/throttled document、BFCache、巨型列表、自定义下拉、跨域iframe、PDF或跨文档连续操作。已有静态单选功能不能代替范围与业务完成验收；本轮没有人工窗口验收。

本机证据根 `.artifacts/realistic-cu-20261114/select-trial/`：independent-review-r2.md、final-evaluation.zh-CN.md、四组native-select-*、main-controlled.txt；真实记录在 runs/select-expense1、select-chat1、main-v7-chat1。导入清单在 `.artifacts/build/imported-reviewed-select-r3-20261114/adoption.json`。原阶段失败、旧构建及边界审查均保留。
