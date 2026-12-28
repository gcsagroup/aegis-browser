# Attached 原文件交付入口止损复查

日期：2026-11-26。结论：本次两处策略改动合理，未发现源码阻断项；其效果是关闭 attached 模式下不成立的会话原文件交付入口，不是修复浏览器下载能力。

## 核查范围与依据

本次只审查 [playwright-workspace.ts](../../src/host/playwright-workspace.ts) 的 saver 注册条件和 available 判定，以及 [playwright-natural-entry.test.ts](../../tests/playwright-natural-entry.test.ts) 末尾三个新用例。工作树还包含此前阶段的改动，不纳入这次两行策略变更的结论。

独立读取了 Host → browser-context → workspace policy → 官方 NativeToolExecutor / ToolExecutionPipeline 的实际调用链，并核对安装包中的 browser runtime、MCP client 工具同步实现及 [官方下载 control 原始报告](../../../../.artifacts/settings-repair-20261126/download-attach-control-nz0D4L/report.json)。没有修改产品或依赖，没有构建、启动浏览器或调用模型。

control 的 attach-default 未产生 Playwright Download。attach-events 虽产生 Download 且 path() 返回成功，但返回的 pw-artifacts 路径实际 ENOENT；611 字节原件位于 native-downloads。launch 返回的临时文件存在且哈希与原件一致。这支持当前默认 attached 合同不能宣称原件已交付到会话，不能外推为所有可能的 CDP 下载配置均不受支持。

## 策略边界

- Host 用 options.playwrightEndpoint !== undefined 决定 playwrightSharedOnly；browser-context 以 === true 传入策略。仅 executable 的 launch 为 false，策略默认也是 false，未改变 launch 的注册路径。
- if (!sharedOnly) 才安装本地 saver，避免 attached 会话从注册层宣称成功后提供原文件下载卡片。
- available 在 sharedOnly 时只排除 saveLinkTool。它被模型 schema 描述和 tools/pre-execute 共同使用；snapshot、read_pdf、click 等原有工具仍在原集合中。
- availability 拒绝位于文档探测、审批、admitted ticket 和工具 body 之前。官方 pipeline 即使没有工具定义，也先运行 pre-execute；策略 deny 生成正常 isError 回执，随后可进入下一次模型生成，不必进入未知工具查找或下载监听。
- documentProbe 的豁免同时校验 agent、专有 toolSet 身份及 probe 名称，模型构造旧 save_link 调用不能利用这个豁免。
- 本项目 browser runtime 明确配置 reconnect: { enabled: false }。tools/list_changed 仍会刷新上游工具，但不会重新安装产品本地 saver；当前官方 coreBundle 不含 browser_save_link。未来即使上游增加同名工具，available 仍会过滤描述并拒绝执行。此处未新增重连状态。
- 代码没有修改普通 browser_click、下载策略或文件交付实现，也没有新增 timer、Browser.setDownloadBehavior 或全局浏览器行为。

## 三个测试是否覆盖实际边界

三个新用例复用正式 startAssistantHost、官方 Client 和明确受控的 FixtureModel，MCP 使用真实上游目录发现；attached 指向不可用的 loopback endpoint，保证不靠真实页面动作制造成功。

1. 目录用例从实际模型 GenerateOptions 收集 schema，再在测试主体断言 attached 无 save_link，而 snapshot、read_pdf、click 仍存在。它检查实际输出，不复写 available 公式。
2. 旧调用用例由模型流实际发出 save_link，经过官方工具批次和持久 tool/call、tool/result。backend spy 替换的是该 Host 内真实取得的 run_code_unsafe / click 定义；storage spy 只观察该测试 Host 的保存入口。旧实现红例已记录 backendCalls=1，证明探针能够捕获进入官方后端的行为，不是永远为零的独立假函数。修复后应在进入这些入口前拒绝，并继续同轮收尾与下一轮聊天。
3. launch 正例核对仍向模型提供 save_link，并且不会为了目录检查发起下载。原件字节交付另由已有六项真实 MCP / 浏览器受控测试覆盖。

复查提出的唯一测试补强已落源码：旧调用按其名称找到正式 tool/call，再按 callId 找结果；明确要求现有策略拒绝文案且排除 UNKNOWN_TOOL。这样仅删除本地 saver、却遗漏执行门时，不能靠未知工具错误误过测试。无需增加与当前 Provider 配置不符的自动重连场景。

## 已有验证与待核项目

- [第二版红例日志](../../../../.artifacts/settings-repair-20261126/attached-file-guard-red-tests-02.log)：2 fail / 1 pass。目录错误为 true !== false；旧调用进入 backend 为 1 !== 0；launch 正例通过，失败直接对应预期合同。
- [第一轮 green 日志](../../../../.artifacts/settings-repair-20261126/attached-file-guard-green-tests.log)：9 pass / 0 fail / 0 skip。包括六项 launch 文件交付回归（attachment、inline、button、stopping-click、stopping-download、storing）和三个新用例。
- [补强后的最终日志](../../../../.artifacts/settings-repair-20261126/attached-file-guard-final-tests.log)：3 pass / 0 fail / 0 skip。已额外读取 dist 中的实际编译产物，确认其中包含 callId 关联、策略拒绝文案和排除 UNKNOWN_TOOL 的断言，以及产品的两处门禁，避免把旧产物的 green 当成最终验证。
- 构建与测试由主 agent 执行，本审查没有重复构建。最终读取的源码 SHA-256：playwright-workspace.ts 为 377824bf25383822766b75e4982e07e3eeadf2f9bb4e2daa3cccdc4bc4d08828；playwright-natural-entry.test.ts 为 8ed28eb7f0f432718ee201ba44b91a81d6b9ec0cc1f4c9bdfa5334a142ea02de。
- 本轮没有新增真实 LLM 或 Native 窗口验收。最小产品复测仍是 attached 原件请求能如实收尾、不伪称已有会话下载卡片，以及普通 click 下载保持可用。普通浏览器下载完成不能冒充会话原件交付。

本次结论限于能力收回、稳定拒绝、普通能力保留及上述受控回归；不宣称 attached 原文件交付已修复。
