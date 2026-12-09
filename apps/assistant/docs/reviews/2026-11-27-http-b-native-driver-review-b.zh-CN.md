# b 解压包 Native 十步驱动独立预审

结论：相对 `real-native-continuous-smoke-deployment-v1.mjs`，十题、正式终态、同 SID、审批拒绝不写、实际字段/提交检查、五秒正常正文显示、Stop 与后续业务判据未减弱。新增恢复就绪观察及取 ready 后旧文基线合理，原停止快照另存。启动前有两项应补齐：固定 b 配置路径当时不存在；就绪等待需要点击前的实际耗时硬检查，不能只依靠通用 until 的循环期限。

本次只读两个 artifact 驱动及 helper、现有产品同步渲染合同和有限文件 hash；没有启动 Node/Native/模型、做 GUI/CDP 操作、改驱动或产品。以下为运行前审查，不是十步验收。

## 实际差异和通过的边界

- driver 只更换为固定 `C:/Users/admin/AppData/Local/Temp/AP27b-unzip-clean/Aegis-Pilot-20261127b/assistant`、b deployment 路径，增加版本/就绪预算元数据与 resume 前状态观察。
- launcher 仅更换为 b 包 Node 及 b driver，仍 CreateNoWindow、独立输出、显式 key 环境传递/清理、不在参数打印凭据。Node 路径的实际 hash 与既有被测 Node 相同；driver 在读取 Key 前断言 process.execPath 正是该解压 Node。
- Host/model-settings/markdown imports 全部来自 b 解压包，JSDOM 仅作测试 oracle。helper 保持原 deployment-v1 字节身份，读取 AEGIS_TEST_RUNTIME_APP/WORKSPACE_CONFIG/NODE 后使用本轮路径，manifest.runtime 也指向实际 runtime。Native headless、fresh Profile、own loopback fixture、test-only AX 隔离、leak/退出及运行前后 hash 检查未变。
- 同一份 full 计划仍为十题，steering 的正式 receipt 后答案、真实 Stop 和 pending ID、恢复后不重放/不产生浏览器工具、末题取消共享回执仍在。readiness 未就绪或一次 click guard 返回 false，则 FAILED、不发送恢复请求、不执行后续题。
- 原正常 completed 消息仍由正式 assistant/message 渲染结果与全部同 turn DOM 段聚合比较，未加长原五秒观察。内容中的 17/42 正则仍只是自动门槛，完整模型答案与“不续旧长文”仍需独立人工/日志审计，不把正则单独当语义验收。

## 两项执行前置

1. driver 固定读取 `C:/Users/admin/AppData/Local/Temp/AP27b-rel-check/deployment.json`。首读时该路径不存在；b Node/runtime 文件存在且 carrier JS 与仓库最终 dist hash 匹配。若根任务尚在准备配置，应先完成该文件并核其 services-only/实际 b 包服务路径，再启动；这是 setup 条件，不是产品故障。
2. helper 的 `until(fn,5000)` 在每次调用 fn 前看截止时间，但最后一次 state() 若迟回并返回 true，会直接放行，即使实际已超过五秒。新增 readiness 因而需要在一次 click 前对 `resumeReadyElapsedMs <= 5000` 做硬检查；越界保持 FAILED 且不 click。记录真实耗时及原采样，不延长等待来掩盖失败。

没有要求重写通用 helper 或已有 renderProof。原 renderProof 同样是协作式循环期限而非能中断 CDP 的硬实时计时，这是继承测量限制，本次差异未把它放宽；实际采样 elapsed 仍需在运行后独立核对。

## 为何 ready 后旧文基线合理

readiness 只读取状态，要求同 SID、idle、空输入、send 可用且 action=resume-pending、owner SID/turn 匹配、原 pending ID/文字仍可见。它不发送请求，不伪造 UI 状态，也不主动促使旧任务继续。

现产品 `app.ts:1247–1257` 收到正式 turn/end 后同步 renderTranscript，`:1434` 在正文 DOM 更新后 renderControls。因而实际恢复入口可用是比“Host 文件已经 ended + DOM running=false”更强的前置；旧正文能在点击前被正确渲染。取该时刻全部旧 turn 显示段作后续 no-replay 基线，避免把停止后正常追赶的旧字符当重放。原 `paused.oldText` 仍另存 `oldTextAtStop`，不能覆盖原失败样本或只保留新快照。

若实际运行出现新旧正式轮次、额外模型请求、未授权浏览器动作或 ready 前文字异常增长，仍须查完整 journals；新基线本身不能宣告这些异常都不存在。

## 本次实读身份

| 文件 | SHA256 |
| --- | --- |
| 首读 b driver | `d8032979fc594bb2fc12af0e9b06aedbe149abc6c77f02cb12fabb6b7abb3744` |
| b launcher | `7f6a54b1da21eb74d4e089256c02873b0889f22044c85e3eb616e9762d41e7ae` |
| deployment-v1 helper | `76544634992f283658e02c6d95ca35524b6c37059ea8b8208c791b9770296af3` |
| 实际 b Node | `66e43517e90be6151a17e2e739f001501a582214938477886281dd31113ffe54` |
| b dist/client/http-transport.js | `7bc8b0acb33eb4cbff21736f9e012f53bde5da110db00dc8e112f1edf2d53b66` |
| b dist/server/transport.js | `6c9e61438efd2b3d3d3c5a10b88967d6e299d2733e571604cbeb0164a091fb2a` |
| 冻结 manifest 文件 | `881a16d72f560b0e99892a4e972514a9a85f85817b5a6d583837266af99bb570` |

这里只核 manifest 文件本身与上列有限文件，没有重新遍历全部 220 路径。9 闭包静态执行及 43 测试/TLA 的本轮成功由根任务提供，本预审没有重跑，也不借它们证明真实 Native 两模型已通过。

## 两项前置补齐后的最终窄复核

已只读复核补正，**两项前置均闭合，没有启动阻断**。可按原题顺序运行两模型；这里仍不代表它们已运行或通过。

- 当前 b driver 在测得 `resumeReadyElapsedMs` 后立即断言 `<=5000`，随后才读取 settled 旧文并点击；越界走原 catch，FAILED 且不调用 resume。生成器 `.artifacts/http-stream-throughput-20261127/prepare-native-b-driver.mjs` 包含同一断言，没有修改产品或放宽既有五秒正常正文判据。
- 实读 `.artifacts/http-stream-throughput-20261127/check-only-b.exit.json` 为 exit 0，Profile 是固定 `AP27b-rel-check`；原日志末尾确认生成了该 deployment.json。
- 实际 JSON 顶层仅 `mode/search/firecrawlMcp`，mode=services-only，search=exa-mcp，无 model/baseURL。Firecrawl executable、cwd 和 chrome 路径均为实际 b 解压根；npm 的空 rc 和 cache 正确位于独立 `AP27b-rel-check/runtime`，不是旧包，也不应误称所有配置路径都在解压包内。未输出凭据。
- 实读 `node-b-permissions.json`：Node v24.22.3、integrity RID 8192，Temp/workspace 写入记录均 ok；可执行文件 hash 仍为上表 `66e43517...`。这是对根任务原运行记录的核读，本审查没有启动 Node 或修改标签/ACL。

最终运行前身份：

| 文件 | SHA256 |
| --- | --- |
| 最终 b driver | `18c215c65fd8137a8f94b85d680763470e10793566891726e653d221d5a738f5` |
| b launcher（不变） | `7f6a54b1da21eb74d4e089256c02873b0889f22044c85e3eb616e9762d41e7ae` |
| deployment-v1 helper（不变） | `76544634992f283658e02c6d95ca35524b6c37059ea8b8208c791b9770296af3` |
| prepare-native-b-driver.mjs | `c3b5b8650792d2e04848aa0b0d18862e3e89aba4012f56ec4ab1f59fc9d7862a` |
| 固定 AP27b-rel-check/deployment.json | `228d1e90cafe17ffb7a86bc958d2ccbcc71417f98b2cc99f71d2d973df3b29ba` |

首读缺失配置及 soft until 的发现仍保留在前文。原 `dp-dsf1` 失败/未覆盖不被此预审覆盖，后续应审本轮正式 journals、完整答案、UI 采样与实际退出。
