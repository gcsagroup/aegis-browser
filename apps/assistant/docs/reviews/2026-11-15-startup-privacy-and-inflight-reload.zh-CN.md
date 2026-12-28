# 启动、设置错误、诊断隐私与在途 Reload 验收

本轮在 `codex/assistant-foundation`、基线 `b97d871c6121e6466a24d1a19412b2fb54979f97` 上继续。DSH 实际为 `0.2.2-rc.1`，Pi 为 `1.5.0`；没有升级依赖、修改模型/提示词/超时/重试，也没有增加执行状态机。源码根为主仓库，Native 基础 revision 为 `ffd9db13ba93b51821dc2a42d38c5681b7ea7b9b`。

## 结论与事实归属

- 已确认的泄漏入口是启动及部分设置 catch 直接展示原始 `error.message`，而不是所有错误均来自模型。最初合成 canary 复现了启动 fetch、无效 boot JSON、模型设置拒绝及归档错误中的私密内容回显。
- 原 JSONL 下载返回官方完整 Session 日志，可能包含问题、网页和工具内容。现在下载派生技术诊断副本；官方原始历史及恢复能力不改。Markdown 仍是用户明确选择的可见对话内容导出。
- 在途 CU 的真实 Native/Renderer Reload 验收已补充，目标是确认既有撤销与停止门有效，不以“动作返回成功”代替最终页面检查。本轮没有改生产取消机制。

| 责任方 | 接收与处理 | 输出及边界 |
| --- | --- | --- |
| Client 展示层 | 接收 SDK 结构化错误/HTTP 状态，在已核实的调用边界分类 | 固定中文原因、恢复步骤、错误码；不显示原始 message、cause、响应正文或内部地址 |
| Host 启动入口 | 跟踪实际加载、配置、Host、监听、就绪回执发布阶段；读取有限系统错误码 | 在既有 startup timing 中记录 phase/code/systemCode，不保存异常文本、配置或堆栈 |
| 官方 Session 日志服务 | flush/read 已提交事件 | 原日志仍是事实源，派生导出不能更改轮次、工具执行或恢复状态 |
| 诊断副本 | 按正式 schema 选择技术字段，关联 turn/step/callId | 保留排障关系与计量，省略内容；显式独立格式且不可用于恢复 |
| Native Runtime/Actor | Reload 开始撤销旧 surface，执行既有停止 ACK 门 | 原请求停止且不能复活；新页面需新 bootstrap，用户新请求使用新 owner/观察引用 |

## 最小实现

### 启动与设置

`client/error-notice.ts` 只承担展示合同。启动按 bootstrap、资源、Client、会话等阶段给出固定提示；已观察到的 HTTP 状态保留，未知原始错误不向 UI 透传。设置明确区分已拒绝和结果未确认：未确认不能写成“肯定没切换”，也不能暗中重发。归档失败先提示核对历史列表。

`host/startup-diagnostic.ts` 在既有启动时间线增加有限失败事实。模型配置不存在、访问被拒、格式错误、模块未就绪、Host/监听失败有独立类别。监听成功之后的 ready-file 发布失败归 `readiness/STARTUP_RECEIPT_UNAVAILABLE`，避免把磁盘问题误报为监听失败。真实子进程用缺失配置、损坏配置和 ready-file 被目录占用验证；正常启动仍不发起模型/搜索网络请求。

独立审查进一步复现了失败后清理的二次异常逃出安全边界，以及重复读取变值 getter 绕过错误码校验。最终退出与信号停止复用同一个固定失败处理；两个清理项用 finally 独立结算，不递归删除冲突目录。回归确认路径不外露、目录内既有内容保留、临时回执清除；异常码只读取并校验一次。两项 RED 及修正后 GREEN 均保留。

Native 提示只陈述它能确认的启动超时、进程退出或通道断开，不再笼统归罪模型配置；运行中断开会提醒先核对原任务以免重复。Native 尚未消费 Host 的细分类别，因此 UI 不能凭进程退出反推最底层原因；管理员可核对安全启动时间线。

### 有用但不包含内容的诊断

借鉴成熟项目的数据分层做法，而不是把所有数字、ID 和字符串一起抹掉：

- [VS Code Chat Debug View](https://code.visualstudio.com/docs/agents/agent-troubleshooting/chat-debug-view) 明确调试信息/导出可能包含提示、代码和路径。由此把用户内容导出与技术排障副本分开；没有直接复制其完整实现。
- [OpenTelemetry 敏感数据指南](https://opentelemetry.io/docs/security/handling-sensitive-data/) 强调由实现方识别数据边界、选择/删除字段。这里按已核实字段语义取值，不凭一个全局 URL 正则判断安全。
- [Sentry 服务端清理说明](https://docs.sentry.io/security-legal-pii/scrubbing/server-side-scrubbing/) 说明敏感字段规则与扩大匹配的取舍。本轮选择有限技术字段，未知载荷明确省略，没有接入 Sentry 服务。

保留：事件 seq/time、turn/step、正式会话/消息/RPC 随机 ID、外部 call ID 的稳定别名、工具名和关联、结构化拒绝/取消原因、HTTP 状态、retry/compaction 元数据、流 time0/dt/片段长度，以及 SDK 原样报告的 input/output/cache/reasoning/total tokens。它们可用于辨认同一请求、重试、停顿和超限，不把总 token 自己重算成另一个口径。

省略：问题、网页、思考、文件内容与名称、控件标签/输入值、原始错误、请求头、凭据、端点、路径、任意 provider metadata。provider/model 路由与外部未知标识使用文件内稳定别名；不能因为形似 UUID 就信任其来源。未知事件/工具保留区分和省略标记，不套用已知工具字段。

工具事实先由实际 `turn+step+callId` 关联，未知调用替换分类，结果消费后删除关系。错误工具正文不解析。此 Map 仅存在于一次导出中，不是执行状态或新的历史库。读取长度/偏移、控件类型/勾选/禁用、字段长度等只取已知协议的有界位置；敏感控件不留字段长度。超过解析界限有 `partial-size-limit`，其他 Native 错误暂归一般类别，不为本轮复制一整套 Native 枚举。

## 实际验证

私有证据根为 `.artifacts/privacy-recovery-20261115/`。原始 Profile、stderr、模型配置与 journal 不提交、不上传。下表中的假模型用于执行链验证，不是 Gemma 能力/准确率测试，也没有桌面 CU。

| 检查 | 结果 | 说明 |
| --- | --- | --- |
| 最终完整构建 Node 回归 | PASS，546/546，0 失败/取消/跳过，182.946 秒 | 普通聊天、多轮、附件、授权、取消、设置及导出；覆盖最后 readiness/清理修正。此前候选 545/545 为独立保留的较早切面 |
| 最终启动退出/诊断/错误边界定向 | PASS，17/17，0 失败/取消/跳过，6.560 秒 | 真实 Host/Client、子进程、编译产物；含正常启动、ready 发布冲突及清理和变值错误码 |
| 独立诊断纯投影复核 | PASS，7/7；同场 canary 通过 | 审查者实际执行，不以作者自评代替审查 |
| 两个负向 mutation | PASS，均抓到真实断言失败 | 仅在独立编译副本放开 UUID 来源约束、抹掉流 dt；共享源码及运行时不变，不把导入/语法失败当有效反例 |
| Native 增量构建 | PASS，receipt `assistant-dev-20261115T053839138Z` | 测试 EXE/浏览器构件运行前后 hash 一致；编译本身不计测试通过 |
| 在途 CU Reload | PASS，1/1，最终运行时 18.812 秒 | 首次 trusted input 后 Reload，非 Stop/Esc/revoke 代替；正式两请求、四次浏览器工具，旧请求 aborted，新请求 completed，无自动重放；此前运行时另一次 9.069 秒通过，未做负载一致的性能对照 |
| 连续两次 Reload + 历史/普通发送 | PASS，1/1 | 同 Host/partition/SID/Native binding/历史/未发送草稿；正式仅两条用户消息，无新会话冒充恢复 |
| 既有 Native/Renderer | PASS，58/58，71 秒，每例一次 SUCCESS | 标准 TestLauncher，每例独立进程、0 重试；与最终 Native 构件一致 |

在途输入用实际页面的 trusted input、keydown/keyup、当前值验证，触发时值长严格介于 0 与 100。Reload 通知栈中 Actor 已停止、旧 owner 仍在但禁止 Begin；随后收到相同 owner 的停止 ACK。原目标 RFH 保持存活，其值与事件计数在观察窗口内不变，按键释放成对。旧 bootstrap 返回 403。新问题读取新观察引用，实际填写 `fresh-ok`，不能只靠模型宣称成功。

最终在途运行目录为 `inflight-2026-11-15T06-00-59-826Z/`，1967 个运行时文件前后身份一致；连续 Reload 为 `.artifacts/reload-regression-2026-11-15T06-01-34-037Z/`。完整 Node 为 `node-full-commit.log`，Native/Renderer 为 `native-regression/summary.json`。这些均是私有本地证据，不作为公开诊断包。

测试最初误等尚未 flush 的磁盘 user/message，导致从未触发 Reload 就失败；这是测试身份取证时机错误，不是产品取消失败，也不能记 PASS。修正后只读实际 runner 的 session/request，再将 XML `cancelled_rpc` 与最终独立正式 journal 及模型实际 context 对账；没有强制 flush、手动 Stop、延长超时或改产品状态来凑通过。首次构建辅助函数类型错误、审批超时未执行、测试持久切面未建立等失败记录均保留；经核实只修测试/类型合同。

## 独立审查与边界

诊断审查真实发现并关闭了路由泄漏、未知工具数字泄漏、实际工具结果配对遗漏、retry/compaction 事实遗漏及跨轮复用 ID 借旧 schema 五类问题。启动/设置、Native authority 分别由独立审查者读取当前代码；实际源码审查、执行结果与真人验收分开记录。

- 本轮不增加模型调用或自动重试；没有做新的 Gemma 性能 A/B，不能声称减少推理时间或提高难题准确率。
- 诊断副本不是完整自然语言匿名化器、原始备份或任意巨日志性能保证。内容误解类问题仍需用户自行选取并检查 Markdown/截图。
- 本机官方完整历史仍可能含用户资料；Markdown 仍是用户明确选择的内容导出。其他未覆盖的 UI catch、手工收集的原始日志不能因此称为全产品已脱敏。
- Native 实际生产 child stderr 当前指向 NUL；测试专门捕获的原始 stderr 可能含合成 bootstrap，私有保存。不能据此声称正式安装版默认持久化相同内容。
- 未验收物理桌面 Esc、Host/浏览器重启持久性、Renderer 完全断连无 ACK、全环境网络配置或所有连续快速 Reload 竞态。这轮通过范围限受控真实 Native/Renderer 链路，仍需用户日常体验。

可复现：固定 Node 运行 `apps/browser/scripts/test-assistant-reload-inflight.mjs <receipt.json>`；脚本只创建新隔离 Profile/loopback 假模型，核验 Native、实际 app/SDK/Node 的前后身份（非完整供应链证明）。本报告不公开私有原始日志。
