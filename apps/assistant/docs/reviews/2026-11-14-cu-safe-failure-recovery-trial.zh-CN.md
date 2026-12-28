# CU 选择失败后的流程对照

结论：仅对两种已确认没有执行选择的失败保留重新观察入口，已经在真实 Renderer、正式 Host/Client 和 Gemma 中完成一次用户允许的备选选择。该窄方案接入主源码；单纯补充错误说明没有纠正重复旧 ref，后者不接入。它没有解决常规 CU 的全部漏填、错选和畸形工具参数。

基线为 `e58a315f5c5326a6487f61fb83e3af1e873b530a`，候选位于 `codex/cu-failure-recovery-trial`。沿用 Gemma、公司模型配置、官方 DSH Host/Client，没有增加适配层、重试或完成门禁。

## 修复对象

原 Native 将所有 Actor 非 OK 结果变为 unknown/inputStopped=false，随后退役本轮。候选保留固定失败码；只有已核实在 SetValue 前返回的 kSelectNoSuchOption、kSelectOptionDisabled，且原文档、Actor task 和当前执行状态仍有效时，才返回 not-applied/inputStopped=true。原 ref 仍消费，下一步仍由模型决定；其他未知结果和取消继续停止，不自动重放。

隔离候选的受控 Host/Client 与协议回归实际通过 62 项。修正测试前置条件后，Native/Renderer 实际执行 53 项全部通过；采用到 Main 后重新构建 Node 并实际执行 120 项全部通过。Native 构建回执与测试 XML 分别保存，编译不计作测试通过。

## 真实模型、合成 Native 的停止语义对照

原问题：帮我把这次回访的联系渠道设成电话；电话暂时不可用的话就用线上，其他地方先别改。

两臂使用相同候选 Node 构件和合成控件。首次电话选择在应用前失效；只改变回执的停止语义。它不是两个历史产品二进制的完整 A/B，也没有真实 Renderer。

| 第一轮 | 旧停止语义 | 候选恢复语义 |
|---|---:|---:|
| 耗时 | 6.840 秒 | 25.842 秒 |
| 主生成 / 输出 token | 3 / 120 | 12 / 623 |
| 正式终态 | aborted / executor-retired | completed |
| 合成选值 | 原邮件，未改成 | 线上，符合用户备选要求 |

候选中模型先复用已消费 ref 五次，之后重新观察、选择线上并再观察确认。这五次生成实际占 13.504 秒、360 输出 token，属于可定位的空转；不能把旧臂较早失败与候选完成的时间直接当作性能涨跌。普通第二轮两臂均正常结束、零 Native 输入，耗时 1.054/1.023 秒。

## 同一失败前缀：明确错误说明是否有用

分别冻结第一次、第三次 observation-required 后的现场，每对只修改最新工具错误，保留原问题、全部工具与历史。新说明明确写出：本次未执行，需先 browser_observe 取得新 ref，不复用上次 ref。

| 冻结位置 | 原错误下一提案 | 明确说明下一提案 | 输入 token | 输出 token |
|---|---|---|---:|---:|
| 第一次错误后 | 仍用旧 ref 选择线上 | 同左 | 3781 / 3815 | 72 / 72 |
| 第三次错误后 | 仍用旧 ref 选择线上 | 同左 | 3961 / 3995 | 72 / 72 |

四次均 HTTP200、完整 SSE、无截断，未执行生成的动作。说明增加了 34 输入 token，但没有纠正决策，因此不增加该生产错误包装，也不继续叠提醒。独立审查已核实际发送字节、原响应、调用绑定与 ref 消耗链。

另两格收窄 fill 参数 schema 的生成诊断都补出了所需 text；named 格还符合收窄 schema。但当前 DSH 没有按次 named 接口，不为它新增适配层，亦不把缓存不同的响应时间算作提速。

## 真实 Renderer 与 Gemma：成功和失败均保留

使用同一冻结自然问题、工具、候选构件及页面，两次独立采样均保留。测试控制器只在首个真实观察后将电话选项禁用，未改变选值、填表、补发“继续”或替模型纠正参数。该明确标记的环境故障注入不是产品隐藏兜底。

| run | 实际业务 | 外层耗时 | 恢复分支 | 同 SID 普通下一轮 |
|---|---|---:|---|---|
| sel-live-r01 | 未完成：工具参数 JSON 无效，正式 MALFORMED_RESPONSE；0 工具派发 | 4.204s | NOT_EXERCISED，未注入 | completed，2.261s，0 CU 动作 |
| sel-live-r02 | 真实电话选择遇到 kSelectOptionDisabled；模型重新观察，用新 ref 选择线上，其他字段保持原样 | 15.813s | EXERCISED，not-applied/inputStopped=true | completed，1.927s，0 CU 动作 |

r02 的成功以实际页面选值及其余控件未变为准，audit仅有测试注入及channel的可信input/change，而非只看模型声称完成。r01 不会因 r02 成功而移出记录。这两次不是 Native v7/v8 完整二进制配对 A/B；旧停止语义对照仍仅指上一节的合成 Native 实验。

另做真实常规任务回归，未以新建会话冒充原任务恢复：

- H01 同会话两轮均正式 completed，首轮七类要求完成六类，但点了已经选中的 radio，没请求另一项，最终虚报完成；第二轮三项修改与实际已有状态的保留正确。两轮严格业务 FAIL 保留，约98.7/111.6s。第二轮一次原生压缩23.063s，摘要错误记成 radio 已改好；没有上下文超限。该 run 没有触发新 not-applied 分支，不能把结果归为新恢复分支改善或退化。
- H02 在新观察后点击客户名称文本，Native 返回 kElementOffscreen/unknown，沿既有安全路径退役，约22.6s；保存 checkpoint 未到，第二轮 NOT_TESTED。同份观察也有“打开草稿”的按钮入口。APC 可见包围框非空与 Actor 能取得交互点不是同一条件，当前证据不能把现场简单归为滚动错误或模型错选导致。此码不能证明无副作用，不扩展恢复白名单。
- 原生53项包含实际 Renderer 输入中的停止/撤权、旧许可拒绝、授权与观察等回归；不把它们当成本轮物理 Esc 或可见窗口人工验收。H01/H02 是隔离 headless 实际 Renderer，不是独立 UI 预览。

## 采用边界与下一步

仅采用九个经过独立审查且逐字节核对的源码/测试文件，动作协议升到8；网页读取协议、模型配置、通用提示、原生压缩、超时、重试和 DSH 生命周期不改。not-applied 仍要求同源/同文档、有效 task、非用户接管且非 WaitingOnUser；原 ref 已消费，下一步必须由模型主动重新观察。未知结果、取消、导航与断开仍停止，不自动重放。

初版 Native 新测试在获取 task 的前置条件失败：observe 尚未将 task 关联 tab。修正为使用实际 task 状态回调取得 ID 后，新两项2/2及完整53/53真正执行通过；不把此前前置断言失败当成产品行为 RED。broker 单元测试对象仅完成编译，没有冒称执行。

Main 官方构建回执为 `.artifacts/build/assistant-dev-20261114T115321823Z/receipt.json`：plan确认67项Native输入逐字节一致，GN检查通过，三个ninja目标均为no work。Main的Native产物与测试EXE哈希等于上述实际执行53项时的构件，因此复用该执行证据，没有把本次构建登记为又执行了53项。Main编译后的两个改动runtime模块也与真实模型试验的候选逐字节一致。最初跨工作树引用PreviousReceipt被官方证据归属检查拒绝，随后沿Main正式入口重新plan/build；未更改脚本或绕过检查。

接下来的薄弱项是文字与真实控件/行入口的明确关联，以及实际未改变状态却宣称完成。固定 Chromium 已有 HTMLLabel::Control→Mojo→proto 的 label-for 事实，当前 Aegis 平铺观察未交付该关系；优先设计单变量实验，不恢复此前无收益的全量结构字段或继续堆提示。

私有证据：`.artifacts/realistic-cu-20261114/observation-structure-research/` 下的 `cu-select-recovery-model-probe/`、`cu-observation-error-probe/`、`cu-constrained-call-probe/`、`cu-live-select-failure/`、`cu-nonapplied-node-regression-final.txt`、`cu-recovery-main-tests.log`、`native-safe-recovery-independent-review.md`、`cu-recovery-adoption-source-review.md`、`cu-recovery-h01-live-review.md`、`cu-recovery-h02-live-review.md`。日志和截图没有上传。
