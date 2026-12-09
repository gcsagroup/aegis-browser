# 后台普通文本控件方案独立审查

结论：可以按该窄方案开始真实 Native 红测与实施；未发现必须扩大设计或先新增权限机制的阻塞项。本记录只审方案与当前源码，不代表实现、构建或真实侧栏验收通过。

## 已核实的调用链

- `assistant_browser_broker.cc:3940` 的工作页 fill 固定以 `background_value_control=true` 调用既有 runner；不是用户点预览后就切到前台键盘填写。Broker 原有 RID、工作页、当前文档及控制身份校验仍负责“可对哪里操作”。
- `assistant_page_actions.cc:1590` 通用 fill 类型已含 telephone/email/url/textarea；但 `:1670` 的后台旧值 CAS 准入只接受 text/search，并要求完整 `field_value`。它负责从本次观察选择精确节点、旧值与单次替换请求。
- `type_tool.cc:505` 先将目标强制视为 WebInputElement，`:516` 后台分支再次只接 text/search；`:545` 后写入前重新解析并检查，`:568` SetValue 后确认同一控件/文档/类型/实际值。这解释了 textarea 和另三类全新节点仍失败的能力边界。
- `agent_observation.cc:346` 的 IsTextControl 已包含上述普通类型，`:600` 已保存完整可用旧值；隐私截断仍标 incomplete。无需为此另开正文或字段读取通道。

扩展的是已经授权 fill 的控件类型，不改变工作页/跨页权限。PageActions/TypeTool 同时被旧 source/linked 路由复用；这些调用者现有 Broker 准入不得改成任意节点入口，旧值 CAS 和敏感策略继续在真实写入端执行。

## 实施必须保留的细节

1. 仅将通用目标、Value/SetValue、IsEnabled/IsReadOnly、Frame/Document、autocomplete、前后同节点校验提升到 WebFormControlElement。input 分支继续执行现成 IsValidValue、FormControlTypeForAutofill 与 HasCustomPasswordHistory；不得因 textarea 不能转 WebInputElement 而一起删除 input 专有保护。textarea 仍显式只接 kTextArea，不接受 select、contenteditable 或其它表单类型。
2. textarea 的长度必须按转换后 WebString.length() 与 MaxLength() 比较，不能用 action text 的 UTF-8 字节数。此构建的 Blink HTMLTextAreaElement 使用 String.length() 计算 API 长度，LF 计一个单位；MaxLength=-1 表示没有上限，0 是真实上限。可用 maxlength=2 的单个补充平面字符与再加一字符覆盖边界，避免中文误拒。
3. CR 拒绝发生在 SetValue 之前；LF 原样接受。固定 Blink 的 SetValueCommon 会把 CR/CRLF 规范化成 LF，故不能写后将规范化值谎报为原请求值。单行 input 仍维持现有禁 CR/LF 与 IsValidValue。
4. 使用现成 SetValue(send_events=true)，不换成 SetValueWithInputEvents、JavaScript 或键盘。该 API 对 input/textarea 分支直接写值及派发 input/change，没有主动聚焦调用；另一 API 的文档明确包含 Focus/KeyDown/KeyUp/Blur，不能混用。
5. 页面 input/change 回调可能改值、换类型、移除节点或销毁 tool。既有 weak 检查和写后精确核对继续保留，未知结果不得自动重复写。原值等于目标值时 Blink 可不派事件，不能把“每次必有1个事件”写成通用成功合同。

以上是现有方案的具体落地条件，不要求新建控件权限层或扩展任务调度。

## 必要验证边界

方案已有的真实 Broker→PageActions→Actor→Renderer 红资格方向正确：分别观察全新的 tel/email/textarea 后填写，旧产品须准确在该动作拒绝，而非先因错误 ref、未入场或旧 SID 失败。修后至少覆盖 tel/email/url 与含 LF 的 textarea 正例；后台另有用户活动页，值、真实事件和用户活动页/焦点独立核对。source/linked 旧准入不变，复用现有合同，不要求重做全系统测试。

负例应在观察后改变旧值、readonly/disabled、密码/密码历史或敏感 autocomplete；textarea 本身也须覆盖敏感 autocomplete、超长与 CR 的零写入拒绝。页面回调改写的资格必须确认输入确实发生、结果没有被自动修回。保留原停止/接管/文档与 epoch 负例；类型扩展不允许放宽这些断言。

此阶段只承诺普通文本字段能力。checkbox、时间、完整表单业务完成及网站提交仍不能由“fill 成功”代替验收。

## API 与规范依据

实际 API 以固定 Chromium 构建源码为准：`third_party/blink/renderer/core/exported/web_form_control_element.cc:131` 分派 input/textarea SetValue；`:227` 暴露 MaxLength；`html_text_area_element.cc:609` 规范化 LF，`:784` 长度检查；`html_input_element.cc:231` 原 IsValidValue。未使用当前主干 API 代替所编译版本。

HTML 的 [maxlength 与 API value 规则](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#limiting-user-input-length)区分 textarea 换行规范化和用户编辑约束。本方案在原生单次写入前主动施加长度限制，是为了维持精确写入合同；不把未触发浏览器交互式约束验证误报成整张表单已经有效。

## 首版实际实现与红资格复审

已直接比较 `.artifacts/notice-closeout-20261206/background-text-baseline/` 与当前两处产品源码。PageActions 仅将原后台 text/search 白名单补齐 telephone/email/url/textarea，仍要求本次观察提供完整旧值。Renderer 将通用 native 写入目标提升为 WebFormControlElement；连接、启用/只读、Frame、DOM 目标、非 Enter 替换、交互限制与旧值 CAS 均保留。背景类型判断之后，input 分支仍精确限制五种单行类型并执行 IsValidValue；textarea 仅 kTextArea，拒 CR、允许 LF，maxlength 使用 WebString.length()。date/range 仍单独要求 WebInputElement，没有把其它表单控件纳入 native-value。

更正一个 API 归属细节：HasCustomPasswordHistory 实际声明于 WebElement，而非 WebInputElement，当前直接对 control 调用有效。FormControlTypeForAutofill 仍保留 input 曾为 password 的保护；autocomplete cc-/one-time-code 的写前重新检查也涵盖 textarea。不能因为类型提升就认为敏感历史检查已经被删除。

SetNativeValue 只调用一次原 SetValue(send_events=true)，其后弱指针、同一控件连接/Frame/Document/type 和实际值比对保持；未增加 Focus、SetValueWithInputEvents、JS 值赋入或键盘回退，页面回调改值仍不可 applied，也没有修回循环。此小 diff 未发现必须先修的产品问题。

已亲核标准 test-only receipt033457371Z 的红日志与 summary：普通 text/search 之后，SCOPED_TRACE 明确 tel，Broker 请求准确返回 invalid-target，随后缺 action 断言失败；实际1次 FAILURE、零重试。更早033228586Z仅测试构造函数/trace编译失败，不是产品红。

新增独立 include 的三项回归源码具备真实工作页/用户活动页、现成 ViewOwner/RID 和 Actor→Renderer 资格，逐次 fresh Observe 后填写六类控件；Unicode maxlength=2、相同值不重复事件、旧值被改、敏感 autocomplete、password 历史、readonly/disabled、CR、非法 email 与页面回调改值分别覆盖。回调改值的最终值及一次 input 断言可阻止“被改写后自动修回”假通过；当前只读审查不代替后续真正运行。未运行构建/测试、未修改产品，正式绿、条件变异恢复及真实侧栏自然表单仍待根代理提供证据。

## 实现与 Native 层限定终签

已直接解析 `background-text-selected.json` 与原始 `background-text-formal-summary.json`：预选36项和实际执行36项集合完全一致，各仅一次 SUCCESS，零重试，没有新增3项替换掉旧保护测试的情况。summary 的 all_tests=491 是发现目录，不是本次491项通过；日志实际为36/36、156秒，process code0。

三项新例实际通过：六类普通控件及 Unicode/等值无重复事件、观察后旧值或敏感状态改变时零写入、非法值/CR/超长与页面事件改值不报 applied。旧33项包含普通前台填写、native date/range 及反馈、跨窗口受控后台填写、密码拒绝后可继续、撤权/停止/迟到输入、同文档导航交接、同 Actor 接管与 Done 后必须新观察等对应风险边界，均保持通过。

标准 receipt=`assistant-dev-20261207T033930245Z`、status=built。现场实算 test EXE SHA 为 `9CFDB233804ECB79CC01FF85B72F180681EF38DB56C416CC527D6E2220DE392C`，与 receipt 的 verificationArtifacts 及 formal-process 一致。两处产品源码和新测试 include 在 canonical 与构建树中均与该 receipt 精确匹配，deferred=false。

据此，本小阶段的实现与 Native 层可以限定通过，未发现新增 Required 阻塞项。资格为实际旧产品 tel 准确拒绝→当前36项绿；本阶段未另做新增 guard 条件变异，不记录成已做 mutation。真实 free-b-37 侧栏尚在进行，此处不签自然需求完成、完整表单完成或真实模型体验；也不据 Native fill applied 推断提交和业务成功。

### 后续真实资格的范围

free-b-38 已独立核实第一轮真实电话、邮箱、textarea正常填写，图39最终表单符合该轮要求；第二轮纠错却因已填电话/邮箱的观察旧值被脱敏为不完整而拒绝，随后模型重新打开表单，清空了其它字段。故只签初次普通字段填写，不签任意已有值编辑或整张表单纠错。具体官方序列、截图和接管资格见 [工作页预检回执审查](2026-12-07-workspace-preflight-notice-review.zh-CN.md) 的 free-b-38 节；其 businessAcceptance=false必须保留，不用先前applied覆盖最终状态。
