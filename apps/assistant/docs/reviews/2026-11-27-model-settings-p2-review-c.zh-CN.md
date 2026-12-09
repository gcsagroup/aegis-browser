# 模型配置 P2：第二独立实现审查 C

结论：实际 8 处生产差异未发现阻断问题。刷新采用用户明确放弃后整份重载，未把新 revision 配到旧草稿；凭据错误保留官方独立码，各出口只增加安全呈现；目录故障继续按 provider 隔离。本审查没有修改产品或测试，没有执行测试、构建、服务、浏览器或模型。自动验证由主任务执行，结果与限制见后文。

## 范围与身份

以 [实施前计划](2026-11-27-model-settings-p2-plan.zh-CN.md) 和 [.artifacts/model-settings-p2-20261127/source-before](../../../../.artifacts/model-settings-p2-20261127/source-before) 为逐文件比较基线；未将此前继承的 dirty 归于本阶段。

| 实际审查生产路径 | 阅读时 SHA-256 |
|---|---|
| apps/browser/overlay/chrome/browser/resources/settings/aegis_page/assistant_models.ts | 5a0523f21762b301b771837babf2bfa8442353195f5a45da146f994ce66e1c11 |
| apps/assistant/src/host/model-probe.ts | 8698145b47b1daa13ba5b43dfee84c496f90b8fef2c92dcadd5602be0240246d |
| apps/assistant/src/host/model-settings.ts | e0ee6222c06d8a2b9c7a28b48f8d3d5fbef314907075529b5e3edd7cb8265f13 |
| apps/assistant/src/client/transcript.ts | 506d2a5b0b413de149924e035d74814002a66b9fd98c9d95f0d1cd4f3c4097be |
| apps/assistant/src/client/task-progress.ts | 65d5cb63159a103d0d7914c454f20a3916428cede836e7b0375553ac6683d7ff |
| apps/assistant/src/client/model-picker.ts | 75601a886e5b8d6edfc97e3ab2cf7d9fc0b4aeed62bbc1dc977f4436ca7b0e19 |
| apps/assistant/src/host/diagnostic-export.ts | 904cf262072dfbe89767140933683bb872f36c66548bf41a2c1e7f615dfac239 |
| apps/assistant/src/host/model-request-diagnostics.ts | f71e6d3fb50b9604fa639da1d04b9ee6a90eca1c36a19068550210412381a582 |

## 刷新：问题、依据和修复边界

原问题是列表刷新了设置快照，而打开的编辑器仍持有旧 revision/字段，用户无法通过“重新读取”重新建立可提交的基线。旧版拒绝保存是必要保护，不能靠自动更新 revision 绕开。

[assistant_models.ts:187](../../../browser/overlay/chrome/browser/resources/settings/aegis_page/assistant_models.ts:187) 在请求前捕获是否编辑及 source.id；dirty 时确认，拒绝不发请求。确认也不立即清草稿：正式 state 成功、未 dispose 且 generation 仍匹配后，才更新协议列表与连接列表，并按原 ID 找新连接。不存在则关闭并提示移除，不能偷偷转新增；新草稿则建立空的新建基线。

[populateEditor:98](../../../browser/overlay/chrome/browser/resources/settings/aegis_page/assistant_models.ts:98) 同步替换 source、revision、模型映射/能力、名称/地址/协议、Key 提示及模型 ID，清空 Key 与旧发现候选。它不重新确认、不发请求、不取消已经完成的 state；原用户编辑入口仍先 invalidate。不存在“只抬 revision、沿用旧字段”的路径。

读取期间输入仍通过 [changed:150](../../../browser/overlay/chrome/browser/resources/settings/aegis_page/assistant_models.ts:150) 退休 pending generation；读取失败、关闭或 dispose 后迟回都不能落进 accept。run:59 的既有围栏与 32 秒截止未改，没有新增定时器、异步保存或合并状态机。clearEditor 清除 Key/source/maps 并隐藏表单；再次新建由完整 populate 建基线。

成熟依据是既有官方 settings 的 revision/CAS 合同：本机安装的 @deepseek-ai/dsh-settings/lib/index.js:508–511 在 ConfigEditor.edit 回调中再次比较 descriptor.revision；Host model-settings.ts 的前置比较也保留。本修复是明确放弃草稿后的读取交互，未改两层比较。新增实际 Host 用例将另一 provider 的外部写入放在前置比较之后、凭据读取等待期间，验证官方最终 CAS 仍拒绝且磁盘不被覆盖。这比只断言提交 revision 数字更能证明防丢更新边界。

维护影响：刷新成功现在会按确认语义丢弃未保存输入；拒绝、读取失败和迟回退休时保留。revision 仍属于整个 model-providers 条目，另一连接变化仍可能使提交冲突，这是保留的官方合同。普通 assistant 构建不能证明 Chrome 资源已部署，实际 Native 体验需另验。

## 凭据：事实所有者与安全映射

官方 INVALID_CREDENTIAL 表示已提供但格式不可用，MISSING_CREDENTIAL 表示指定引用未解析到值，AUTH 表示服务拒绝访问。直接依据是本机安装 dsh-llm/lib/types/error.d.ts:33–40 及 lib/index.js:1659–1662；完整同版源码还包括：

- C:/Users/admin/AppData/Local/Temp/aegis-dsh-full-frontend-rc1-20261126/deepseek-harness-66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/llm/llm/src/error.ts:44–51
- 同目录 packages/llm/llm/src/api-key.ts:15、36–40
- 同目录 packages/llm/llm/src/retry-policy.ts:18–24

已核实际安装包公开导出及 0.2.2-rc.1 版本；缓存完整源码是同版合同的补充，不将目录名当作 npm 字节来源证明。官方 normalizeApiKey 负责验证，不需要产品再写正则。原受控 probe 的 HTTP 计数为 0，却被产品映为 TRANSPORT；产品此前遗漏独立码才是这次修复对象。

[model-probe.ts:22](../../src/host/model-probe.ts:22) 保留两个码，并由 ModelProbeError 固定文案输出；信号取消、截止时间和 finally 清理顺序未改。没有增加网络、默认凭据回退或重试。[model-settings.ts:171](../../src/host/model-settings.ts:171) 位于 perform 的通用 catch，当前发现接口抛出的这两个官方码会安全映射；probe 已有 ModelProbeError 分支先处理。此分支只认精确 code，未序列化 message/cause/Key/引用名；没有修改 draftOf、save、凭据存储或保存不确定性机制。

[transcript.ts:57](../../src/client/transcript.ts:57) 对正式 turn/error 增加固定提示；未改终态、已收正文、轮次归属、历史或重连事实。未知码不会因 message 中含相似词被重新分类。两处诊断白名单仅增加固定官方码：导出不再降为 unknown/alias，请求事实不再省略此码；正文和未知扩展仍按原隐私规则省略。

[task-progress.ts:61](../../src/client/task-progress.ts:61) 只给已收到的正式 llm/retry 提供准确原因，不能触发重试。官方默认 normal 的可重试集合没有 INVALID/MISSING，本阶段未改 SDK、策略配置或该集合。显式 always/自定义策略确实产生重试时，进度才使用新标签。

## 目录失败与聊天失败明确分开

官方安装的 dsh-api-session-controller/lib/index.js:473–520 对每个 provider 单独捕获 listModels 失败，合法 groups 保留；pi-ai listModels 会先验证已配置 Key。仅坏默认连接时，产品 models.ready() 为 false，发送禁用，是目录不可用而非 turn/error。普通 prompt 不调用仅用于 selectModel 的 requireModel。

[model-picker.ts:86](../../src/client/model-picker.ts:86) 现在读取已有 failures.length 显示固定“有模型连接暂不可用，请打开设置检查。”；无失败且 groups 空才显示尚未配置。没有读取 failure.message 猜 Key、不把故障改为可用、不隐藏合法选项、不自动替换默认路由。官方 catalog.failure 没有结构化 LlmFailure.code，因此这里的泛化标签恰好保持了事实精度。

新双 route 测试按 goodId/fixture 精确选择，先验证坏默认 send disabled、HTTP0，再验证合法 route 的 group 与坏 route 的 failure 同时保留、默认未自动替换，最后经显式选路完成普通问答。另一个正式错误测试从合法目录建立同 SID，再由受控后台更换同 route Key，不主动刷新缓存目录；普通 prompt 因而真实可达官方 turn/error，纠正 Key 后继续同 SID。两者检验不同合法路径，没有把初始坏 Key 目录失败冒称聊天终态，也不把受控 HTTP 服务称为真实模型验收。

## 测试覆盖与验证限制

已完整阅读新增 [model-settings-refresh.test.ts](../../tests/model-settings-refresh.test.ts) 九项和 [credential-error-classification.test.ts](../../tests/credential-error-classification.test.ts)；核读 model-request-retry 新增两个码及 transcript 安全文案表；并核相关 model-probe、model-settings-form、model-settings-lifecycle、model-picker-lifetime 既有断言。没有声称本次逐行审完绿色集合的所有 14 个测试文件。

刷新九项覆盖拒绝零请求、读失败保留、输入退休迟回、clean/dirty 同 ID 完整基线、clean/dirty 删除不转新增、新建空基线、真实 Host 最终 CAS。它们编译实际 overlay TS/HTML，Host 例复用真实设置/凭据服务；Polymer/Native 代理行为与实际浏览器视觉仍是不同验证层。

凭据例使用官方 HTTP 适配器和实际 Host/Client/已编译 UI；三种非法合成 Key、发现/测试 HTTP0、正式错误零 retry/零工具、同 SID 纠正、双 route 隔离均有断言。诊断 sink 直接输入的用例只证明该出口的白名单/隐私合同，不能单独当作实际 observer 全链路验收；RetryFixture 明确是受控 adapter。

已读取主任务日志：

- [red-tests.log](../../../../.artifacts/model-settings-p2-20261127/red-tests.log)：22 项，7 通过/15 失败，exit1。
- [red-target-tests.log](../../../../.artifacts/model-settings-p2-20261127/red-target-tests.log)：修正 expectedStatusError 驱动后、仍在改产品前，正式错误文案单例依旧红：实际“这轮回答未能完成，请重试。”，不匹配 Key 格式提示。
- green-build 回执 exit0；[green-tests.log](../../../../.artifacts/model-settings-p2-20261127/green-tests.log) 首轮自然完成 111 项，110 通过/1 失败、0 跳过、exit1。唯一 #3 在纠正 Key 后等待新答案时，helper 先断言全局 status 无 error，遇到仍在的旧 lastAgentError 而提前抛；未到新正式终态断言。app:1676 确认旧错误优先于 admitting，这个失败不能直接归为新 Key 恢复失败，也不能未经复跑宣称恢复已通过。
- [final-target-tests.log](../../../../.artifacts/model-settings-p2-20261127/final-target-tests.log) 与回执已结清：同 SID 更正 Key 单例 1/1、exit0。修正后的等待允许旧错误在异步交付期间短暂存在，同时谓词要求第二个正式 turn/end、实际答案和最终全局 error 清除；仍断言最终 completed、HTTP 恰好 1 次、SID 不变、UI errors 空，没有删除恢复结果判据。这是独立目标复跑，不改写原 110/111 日志。

本次源码审查结论不等于发布验收。尚缺实际 Native 资源身份与窗口交互证据；未运行真实 Ollama、第三方 Key 或公网连接。没有新增本阶段产品阻断项。


## Native P2 后续独立补审（2026-11-27）

本节补充前文“尚缺 Native 资源与窗口证据”的后续状态：现已核实同一批新资源的真实 Chromium WebUI 标准配置链、真实 Ollama 问答及跨窗口设置复用。未运行任何新进程、模型、构建或网络；只读结束产物、源码、哈希和指定 sessions 目录，未读取凭据文件，也未输出 Key 或 URL fragment。

### 构建与运行身份

[新构建回执](../../../../.artifacts/build/assistant-dev-20261126T181032321Z/receipt.json) 为 built、nativeScope=all；sourceCommit 为 ffd9db13ba93b51821dc2a42d38c5681b7ea7b9b，productCommit 为 032a05dd223c74200e94becb8a696bd17ab67436。该回执自身标明 browserAcceptance=not_run、verificationArtifacts.testsExecuted=false，不能把构建当验收；后续两组 QA 是独立执行证据。

独立重新计算确认：

- ds3 与 routes1 各自 runtime-before/after 的 11 条 package/lock、实际 app/Host/Client dist、设置 TS，前后及本次磁盘当前值均一致，零漂移。这是列明路径的哈希验证，不是未列文件的完整供应链证明。
- 收据 9 个运行工件与 assistant_action_browsertests.exe 共 10 项磁盘哈希全部匹配；test EXE 为 861489c22cad0408cb4f64b310a3287bc6175f0f2da0540950ece8d12e5cb096，resources.pak 为 5d251251e694dbe3df0631b7e03189471d6c09eda59850fef76a16273a630daf。
- assistant_models.ts 的仓库源、C:/src/aegis-win/src 内 Native 输入与 wanted/canonicalWanted 均为 5a0523f21762b301b771837babf2bfa8442353195f5a45da146f994ce66e1c11，deferred=false。承载用例的 assistant_page_actions_browsertest.cc 两份源码也匹配回执且非 deferred，因此本节读取的断言与所执行测试二进制有明确身份关联。

### ds3：实际标准配置链与真实模型

[report.json](../../../../.artifacts/model-settings-p2-20261127/native-qa-ds3/report.json)、[result.xml](../../../../.artifacts/model-settings-p2-20261127/native-qa-ds3/result.xml) 和 runner-at-run 互相一致：只执行 MANUAL_ConfigureRealModelFromSidebar，1 case、0 failures/errors/disabled、exit0、未强制终止；runner 总用时 9.852 秒，XML case 用时 9.692 秒。Profile 为 UserTemp 中 AegisP2-native-qa-ds3，未使用用户常用 Profile。

已读 [用例源码:694](../../../browser/overlay/chrome/browser/ui/webui/aegis_agent/assistant_page_actions_browsertest.cc:694) 至 881；full_chain 并非孤立字符串，前面存在实际动作与断言：侧栏打开设置→无名称/模型 ID 时发现→选择已发现模型并真实 probe（属性记录 0.6 秒）→保存→重开编辑、Key 空且提示已保存→改名再保存→重新读取→回原 SID 且保留 SETTINGS_RETURN_DRAFT→选择指定用户 route 模型→真实问答→核磁盘正式 completed→另一同 Profile 窗口的未保存设置草稿被原文档复用。五个侧栏状态属性 ok=true，SID 一致；跨窗还断言文档未重载、窗口激活、两边标签数量不增加及未保存输入保留。

正式业务事实另核磁盘，不只相信 UI 或属性：活动 SID 为 session-1d56554f-bdf3-4d1d-87bf-43789a26e4e9，指定 session.v4.jsonl 的 SHA-256 为 53a42ff35dc83eea967d4f9418a3cd4316e4f608a65a7d846d97b55ce4bc77bd。该日志有 16 个正式事件：turn1/start、request/header、assistant/message、turn1/end；route 为 aegis-user 用户连接，模型 deepseek-v4.1-flash:1017，正文含“连接成功”，终态 completed，无工具执行或重试事件。另一个 SID 仅有 3 个初始化事件，没有模型轮次，不能计为第二次模型成功。

4 张截图已逐张目视：历史菜单有设置入口和原草稿；设置编辑器有保存连接及空 Key 提示；模型菜单有改名后的连接和对应模型；实际问答页有“连接成功”、已选模型和统计栏。它们支撑可见结果，完整终态仍以正式 JSONL 为准。

### routes1 与旧样本的准确分类

[routes1 修正报告](../../../../.artifacts/model-settings-p2-20261127/native-qa-routes1/report.json) 为 NativeSettingsRoutesAndEditor：1 case、0失败、exit0、未强制终止，总用时 5.752 秒（XML 5.613 秒）。源码断言直接路由、编辑器持续可见/同一节点、多轮导航、detach/reattach 只产生当前一次 state、刷新时控件位置稳定。它不配置云模型，也不作真实模型请求断言。

report-original-metadata 保留了 runner 最初通用的“真实 Ollama 全链”标签；现 report 已收窄 scope/status 并注明纠正，原数值、进程与 XML 事实未改。采用修正后的准确范围，不将其算作第二次云模型验收。

旧失败保持原样：

- ds1 使用两个 filter 加 single-process-tests，在同进程进入第二 browser test 时触发 g_instance_already_created FATAL；exit1，无完整 XML，不能算通过，也不能拿来判断本轮功能结果。
- ds2 有真实 probe、选模和实际答案属性，但 terminal_probe 为 journal-not-readable，最后因 journal-unconfirmed 与预期 completed 不符失败。独立读取其旧 Profile 指定 sessions 后确认两个 JSONL 路径长度均为 265 字符，活动 SID 的磁盘终态已是 completed。这支持“终态读取探针失败”这一边界；该用例在终态断言处中止，后面的统计/跨窗步骤不能追认为已完成，仍保留 exit1。

### 尚未被此 Native 样本覆盖的边界

ds3 在源码:762 先关闭编辑器再点重新读取；routes1 检查的是导航、编辑器生命周期与空闲刷新。这两组没有直接执行本轮新增的 dirty 确认放弃、同 ID 整份重载、读取中输入/删除或后续并发 revision 冲突。上述精细边界仍由前文九项实际表单编译/受控 DOM 与真实 Host CAS 用例提供证据，不能宣称也逐项通过 Native 窗口。

真实 Ollama 样本验证合法凭据的标准链；非法凭据、取消优先、默认零重试和诊断隐私依然以受控官方适配器/Host 测试为证，不向真实供应商发送合成坏 Key。以上补证未发现新的产品阻断，也不扩大为所有模型、所有 Native 交互或整产品验收。
