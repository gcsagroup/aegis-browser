# services-only 解压包 DS 首轮失败独立审计

结论：`dp-dsf1` 必须保留为失败。第六题真实插话已被同一轮正式接收并回答 17，但完整正文超过既定五秒显示期限；第八题真实 Stop 和待发消息保留成立，恢复入口在不足一秒的观察窗口内未就绪，第九题没有实际点击或提交，第十题未运行。不能用 Native 测试进程 exit 0 抵消控制器 exit 1，也不能据此认定待发消息丢失或永久无法恢复。

本审查只读取既有报告、正式 journals、UI 采样、截图、驱动及当前源码；没有重测、改产品或放宽断言。输入主要位于 `.artifacts/execution-process-20261127/dp-dsf1/`，Native 产物位于 `.artifacts/settings-repair-20261126/runs/dp-dsf1/`。

## 运行身份与范围

- SID：`session-4cf89124-72a3-44d1-a062-d45d8d07665a`；模型：`deepseek-v4.1-flash:1017`；新 `services-only` 服务配置与实际 DSH 用户模型路由。
- runtime：`C:/Users/admin/AppData/Local/Temp/AP27-unzip-clean/Aegis-Pilot-20261127/assistant`；Node 同一解压包，SHA256 `66e43517e90be6151a17e2e739f001501a582214938477886281dd31113ffe54`。
- driver SHA256 `edc02663339f5780634348a28ff22a6266d1cf1f2658f672a14b0a4ec51393f6`；helper SHA256 `76544634992f283658e02c6d95ca35524b6c37059ea8b8208c791b9770296af3`。驱动已使用全部显示段聚合，不能套用旧版只取首段的 oracle 解释本次失败。
- receipt：`assistant-dev-20261126T181032321Z`；Native XML 为 1/1，exit 0、无强停、runtimeUnchanged=true，自然关闭用时 290ms。使用既有 test-only AX 自动激活隔离条件，不证明普通用户 AX 收尾。
- 控制器 `.exit.json` 为 exit 1。十项计划中七项自动断言通过，一项失败，两项 NOT_RUN。内容通过与 coverage 分别记录，不把未运行记成功。

## 正式事实与显示的时间差

| 项目 | 正式日志 | 可见证据 | 裁定 |
| --- | --- | --- | --- |
| T6 插话 | seq131 next-step 入队；seq136 正式 user/message 为“先别写长文了，11加6呢”；seq138 正式回答“11 加 6 等于 **17**。”；seq140 turn6 completed | UI 持续 visible/focused，五秒采样正文持续增长，未全文吻合 | 插话内容正确，完整显示期限真实失败 |
| T6 后续显示 | seq132 原长文与 seq138 短答属于同 turn 的两个正式段 | 正式 end 后 +5309ms，去空白后 3813/4223 字；下一题采样 +8044ms，两段共 4223 字与正式消息渲染结果完全吻合并含 17 | 完整显示时刻介于两采样之间；不是永久丢段 |
| T8 停止 | seq161 next-turn 插入 `744eb630-b7db-4f54-a803-a82a3d0b6ae4`；seq164 于 `1795725602527` 正式 user aborted | Stop 真实点击，停止辅助等待约 315ms；同一 pending ID/文字仍可见 | 停止成立，待发未丢失 |
| T8 结束后的 UI | 正式停止时短文已结清 | +593ms 仅 218/498 个去空白字符；+891ms 287/498，仍在追赶；灰色 Stop 和“本轮结束后处理”仍显示 | Client 显示边界尚未追平的证据；不是 Host 仍在生成的证明 |
| T9 恢复 | 没有 turn9、Inbox claim/remove 或新工具 | 正式 end 后约 +735ms，仅调用一次 resume guard，46ms 返回 false；send disabled、action=send，没有实际点击 | NOT_COVERED；本轮无法证明成功恢复或永久不能恢复 |

全文比较使用正式 assistant/message 经现有 `renderMarkdown` 渲染后的 textContent，按驱动既有去空白规则，与同 turn 全部 UI 段聚合比较。没有以截断的首段 DOM 代替完整答案。

## 源码能解释什么

`src/client/app.ts:1653–1670` 要同时取得 idle 状态和正式 `turn/end`，才提供 continuation。若状态已 idle 而事件窗最新边界仍为 `turn/start`，`settlingTurn` 会显示禁用 Stop，暂不提供继续；`pending-input.ts:32` 只有收到 paused 投影才把 badge 改为“已接收，等待继续”。这些合同与截图一致，支持“状态流先到、正文/终态事件流仍在追赶”的假设。

但驱动未记录当时 Client 的事件窗口 seq、transport ID/包时间、send.hidden 或 stop 状态字段，因此不能仅凭截图证明唯一根因。T6 五秒显示失败已成立；T8 的后续入口只观察不足一秒，证据强度不同。HTTP 每流每次只交付一包的机制另见 `2026-11-27-http-stream-throughput-plan-review-b.zh-CN.md`，尚待受控对照及实际载体证据。

## 其余通过项与测试边界

remember/search/fill/reject-notes/math-after-cu/recall/stop-with-pending 的原自动断言通过。授权填入“小林 / 下午开会”，后续拒绝没有改写；submissions=0。没有额外正式工具或表单提交可支持“停止后偷偷执行”的说法。搜索工具真实调用不等于所有来源正文均取得，仍以各次正式工具结果为准。

当前 stop 驱动的 `paused.oldText` 在正文尚未追平时取自 218 字 DOM；没有恢复操作，后续同段也自然增长至 288 个原始字符。因此，未来若单用该早期字符串与恢复后 DOM 的不同判“旧长文续写”，会混入普通延迟显示。应把已收到的正式停止边界/完整旧消息作为观测基线；本审查没有改驱动或原结果。

本轮仍缺：同条件载体吞吐对照、实际 Client terminal 到达时间、待发恢复真正点击后的独立验证及末题取消共享。不能借此前 legacy 配置的 10 步通过补齐此次缺项。
