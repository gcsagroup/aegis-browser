# 32 页共享目录阶段证据

结论：新 Native/Node 已接通每窗口每会话 32 个成员；同一次请求的本地可读来源与显式远窗引用合计至多 32，显式远窗选择本身仍至多 10。真实侧栏已完成 12 个自动共享页面的发现、非前 10 页正文读取和换话题。该结论仅限本阶段，不代表整个助手已验收。

方案：[阶段方案](2026-12-07-directory-capacity-32-plan.zh-CN.md)；独审：[方案与实现审查](2026-12-07-directory-capacity-32-plan-review.zh-CN.md)。完整机读凭据见 `.artifacts/notice-closeout-20261206/directory-capacity-proof.json`。本轮无重构 DSH、模型关键词分流、工具顺序约束或重放操作。

## 原因与修复

原先 `10` 同时承担成员容量、远窗选择和 Native proof 批次。只改一个常量既不能扩容，也可能错误放宽 CU/关页等保护。本轮以显式 `sharedDirectoryVersion=1` / `sharedDirectoryLimit=32` 协商，Registry、普通创建消费和完整 pins 使用成员预算；proof、CU、关页和显式远窗选择保留 10。旧无能力 Native 保持 10。

全部来源仍在本 RID 准备时冻结。先记录所有来源所属 context 的目录版本和原授权边；所有 proof 按至多 10 项串行核对；lease.ready 以后完整复核，再关闭全部 catalog 版本区间。非饱和单调版本相等证明存在共同截面，最后同步核 owner/本地身份并 prepared。不偷读正文，不延迟到第一次读取才续权，不添加累计正文 10 次限制。

状态传输只省略重复 `sharedTabs`，不合并读取 document 和截图 captureDocument。明确选择 compact 的 View 使用新格式，默认 View 仍收到完整格式；HTTP carrier 将新格式还原成完整结果，现代创建及应用二次解析均兼容。旧脚本仅承诺原 10 页范围，不宣称旧 UI 能使用 32 页，也不在写入完成后仅因编码返回假失败。

独审取得并保留三类有效红例后修复：

- 只有 `pageReadSupported=true` 而无有效读取协议版本时，新能力被误接收；现要求完整有效配对。
- 本地可读来源为空时，远窗 await 后才读取 origin 目录版本，会漏掉其间已确认新增的本地资料；现与本地候选同同步段冻结 origin 版本。
- picker 仍用旧 10 页门禁，导致第 11 页禁止发送；另将远窗选择满 10 错用于禁止添加本地页。现分开总目录与远窗选择门，提示文案使用实际容量。

## 分层验证

| 层级 | 实际结果 | 证据与边界 |
| --- | --- | --- |
| JS 标准构建 | `scripts/build.mjs` exit 0 | `directory-capacity-final-build.log`；包含类型检查 |
| 最终 built 组合 | 17 文件、227/227，exit 0 | `directory-capacity-node-formal-final.log`；包括官方 Host/Client、HTTP 断连/清理、旧引用、capture 身份与 JSDOM checkbox |
| 新冻结专项 | 24/24 | 独立 `directory-capacity-32-review/final-source-24.tap`；仅内存移除闭合门后 7 个指定用例失败，未改磁盘产品 |
| Native 标准构建 | exit 0 | `.artifacts/build/assistant-dev-20261207T060011788Z/receipt.json` |
| Native 正式 | 40/40，每项一次、retry 0、进程 0 | `directory-capacity-native-formal-{summary,process}.json` / `.log` |
| 真实产品 | 三轮 completed，25 整窗截图 | `navigation/free-b-44`；Ollama 主 Key、Flash low，真实 mounted textarea/发送/Enter，禁止 CU/CDP，不注入工具或答案 |

Native 新用例真实创建 33 个 HTML 标签，经实际 RPC 接受 32 页 pins、按 10/10/10/2 核完所有来源并读取非首批正文；32 个一起 proof 仍拒绝；第 33 页 pins 拒绝，原目录版本及既有授权保持。未更改 PageActions/renderer 或原 CU/关页限制。

真实 free-b-44：用户 NewTab 连开 Coffee 等 11 页，与原 Tea 合计 12 页，均自动共享；用户切回 Coffee。第一轮自然问共享标题网址，模型自主调用目录工具，完整返回 12 页。第二轮问燕麦正文，实际 read_page 读到 tab-12 的 11,962 字正文（另一次正文读取也成功），不只依赖元数据或模型记忆。第三轮转问 9×6，回答 54。全程用户当前页保留 Coffee，3 轮无工具错误，root 已亲看整窗 13/17/21/23/25，无新增灰字或红字。

Native 退出 0、gtest 完整，14 个运行文件前后哈希一致，官方 Client 清理错误为空、凭据扫描命中 0。实际 32 页 Native/受控框架与真实 12 页分别记账；不能把真实页面数写成 32。独立真实末核结果见 review/proof 的最终标记。

## 原始失败与资格边界

- wire 首次源测试 3/4：测试 token 不满足原 32 字节最短保护，修正测试 token 后 4/4；未放宽产品保护。
- 第一批 built 218/218 早于后补 UI/严格依赖用例，不用于最终新增用例覆盖；最终统一 227/227。
- 第一次 Native 控制器日志文件名与 Node 重定向冲突，写日志 EBUSY；原 gtest summary 40 项成功保留。改控制器输出路径后完整重跑同 40 项并取得进程/日志/summary，不归为产品失败，也不默认为第一次进程资格合格。
- Stop 专项曾额外要求未取得 token 时已有 navigation-end ACK，继而在 request/cancel 写队列尚未 flush 时读取；两次是测试 oracle 不符合现有协议。独审保留无效中间日志，最终明确等待精确 RPC 的 cancel 帧且不声称已证明 Native 清理 ACK。
- free-b-44 raw report 的 `businessAcceptance=false` 模板不改；另文件只签本阶段。其旧 scope 模板含“请求延迟/中途加资料”，本次未做这种扰动；以实际 mode、事件和截图为准。

## 尚未计入收口

32 是有限容量，不是所有输入组合的无限承诺。长字段 JSON 压力已证明 compact 省字节，但 64/128/256 仍是纯序列化测算；所有极端字段、图标和大量未共享页组合的 Native/流字节压力尚未做完整产品验收。满额新增页的明确提示仍待后续处理，不能默称已解决所有溢出体验。

原目标的未覆盖创建入口、冷恢复、跨窗完整业务验收、来源图标/灰字余项、Markdown checklist 状态丢失、宽场景退出清理以及最终固定版三遍全模块真实组合仍保留。不额外打包，不启动普通旧预览，不把这三轮窄测试计为最终三遍整体通过。
