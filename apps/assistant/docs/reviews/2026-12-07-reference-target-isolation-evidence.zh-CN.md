# 无关资料变化不再阻断原目标：验证记录

本阶段只修 v3 只读来源的校验粒度，已通过独立机制与限定真实路径审查，目录仍为既有10页；Native 协议、共享权限、CU 和正文预算均未扩大。目录分页、扩容及整体最终三遍验收没有完成。

## 原问题与修改

原实现每读 A 都重验冻结集合 A/B；无关 B 关闭、撤销或导航会连带拒绝 A。本地 `captureReference` 与 Native 已有按文档/授权边的校验，问题在 Node 消费者把整集合校验再次套在目标读取前后。

现在初次绑定仍冻结完整基线；只有首次准备成功的 v3 请求可读取或交付目录。实际读 A 时只取原数组中准确的 A 对象，fresh proof 必须与原基线的 context/tab/document/url/edge 一致。fresh revision 只供本次 Native 读取，不替换原基线。已接纳请求的目录准备验证原 binding、活 lease、Surface/Context 与 Native view；目录是提交时元信息，不提供新的实时读取权限。v1/v2/source-bound 保持原语义。

实施前方案及两次独立复审见[方案](2026-12-07-reference-target-isolation-plan.zh-CN.md)和[审查](2026-12-07-reference-target-isolation-review.zh-CN.md)。审查发现的首次准备窗口和 availability 短路顺序问题均先准确复现，再修复，没有以流程通常串行为由跳过。

## 受控与构建证据

所有日志位于仓库 `.artifacts/notice-closeout-20261206/`：

| 证据 | 实际结果 |
| --- | --- |
| `reference-target-red.log` | 原实现13个定向用例，7通过、6失败；失败准确落在无关 B 变化及远窗关闭阻断 A |
| `reference-target-admission-red-detailed.log` | 暂停初次 post-bind proof；尚未 prepared 时 availability、元信息和真实协议正文均被错误放行，准确复现本阶段首稿缺口 |
| `reference-target-availability-red.log` | 原 Surface 关闭后，布尔 availability 入口错误抛 service-lost；准确复现本阶段首稿短路回归 |
| `reference-target-green-source-availability.log` | 三个源码测试文件58/58通过，含独立 Native-coalesced / local-unacknowledged ABA、迟到正文、原 RID 不扩集合、初次绑定竞态及上述新反例 |
| `reference-target-build-reviewed.log` | 使用既有 `scripts/build.mjs` 的最终标准 JS 构建通过（含类型检查） |
| `reference-target-formal-reviewed.log` | 最终构建10个正式测试文件120/120通过；包括官方 Host/Client 元信息、HTTP 接纳、创建消费者和原共享服务合同 |

一次新测试为后续恢复 RID 误重装 gate 而超时，保留于 `reference-target-green-source-final.log`；修正测试 hook 仅装一次后，原负例与恢复断言均保持。这个超时不归为产品缺陷。此阶段没有修改 Native，沿用 `assistant-dev-20261207T041736130Z/receipt.json`，未重复编译或重跑上一阶段 Native40。

## 真实侧栏资格

使用实际 Aegis mounted textarea/send/Enter、官方 Client 和 Ollama `deepseek-v4.1-flash:1017` low；Native ScenarioDriver 在独立后台窗口执行固定用户手势，未使用 CUA/CDP 或注入模型/工具结果。测试传输只在首个真实模型 POST 处暂停；先核 A/B 都出现在正式提示，再关闭准确的无关 B，确认原 RID 仍运行后释放真实请求。没有用下一轮成功替代原 RID 的实际正文成功。

- `navigation/free-b-40`：三轮正式 completed。B 关闭检查点 seq13 之后，原 RID 在 seq15 及后续真正读取 Coffee 非空正文；下一 RID 真读新建 Tea；第三轮转题56。35张整浏览器 compositor PNG，另有7张页面观察图。进程0、gtest1/0/0、运行时6文件哈希不变、Client清理错误0、凭据扫描0。根代理亲看图4/19/35。此时 dist 与最终版仅差 availability 短路顺序，故单独保留为前一冻结版本证据，不能算最终版本验收。
- `navigation/free-b-41`：最终 dist 的反向场景在第一次发送之前，测试器读 `controller.sidebar.ack` 遭 Windows EBUSY。原 FAIL 和三张整窗截图保留，`requestId=null`，不具备产品执行资格。只把该准确发布者纳入原测试器有界只读轮询；不重放输入、不延长原时限、不改产品。见该目录 `qualification-review.json`。
- `navigation/free-b-42`：最终 dist 反向 Tea/Coffee 三轮正式 completed。首轮两页元信息均实际进入正式提示；任务中关闭 Coffee 后，同 RID 真读 Tea；新开 Coffee 后下一 RID 真读新文档；第三轮转题54。23张整浏览器 compositor PNG，另有7张页面观察图。根代理亲看图4/13/23；结束时当前行、共享数量和活页一致。进程0、gtest1/0/0、运行时6文件哈希不变、Client清理错误0、凭据扫描0。此版本 `dist/src/browser/native-client.js` SHA256 为 `5F4553277AE2909FB476D51B4A7EE40CCA01143C23BF7B08738DAF2ED8E4C857`。独立真实资格终签另见审查。

42的实际传输有8次 agent 主请求 low；另1次同 Flash 请求 none，与 `model-request-facts.jsonl` 的 stream5/purpose=auxiliary 时间对应。它是辅助请求，不是主回答调档，不将所有服务 POST 都写成 low。40/41/42退出时日志中仍有官方 Client 控制流因取消而中止的记录；三次进程/gTest及Client清理均正常，截图未见前端错误，保留原日志，不以这些日志文字制造新的模型失败结论。

独立审查亲核最终42的原始事件、源码/构建哈希和关键截图后签本小阶段通过；资格另写40/42各自 `qualification-review.json`，没有修改原 report。42图4在 Native 已关闭 Coffee 的当时帧仍短暂显示旧当前行/共享2，图13已更新为 Tea/共享1。此观察如实保留，不能把本次读取通过说成每帧共享投影均零延迟；本阶段不据此扩修 UI。

Ollama 可用性独立核实：主 `OLLAMA_API_KEY` 的 Flash low 实际请求200并回答56；`OLLAMA_API_KEY_2` 返回429月额度耗尽。只使用主 Key，未调用被禁止的模型。记录 `ollama-availability-20261207.json`；可用性请求不计 Aegis 业务验收。

## 后续边界

本阶段是目录/读取预算分离的前置修复。目录超过10、只读分页发现、容量保护值、全部创建入口、冷恢复、跨窗实际引用、来源图标、剩余灰字、Markdown勾选状态、宽UI退出清理及最终三遍综合验收仍按原台账推进。当前测试通过不代表这些未完事项已修好。
