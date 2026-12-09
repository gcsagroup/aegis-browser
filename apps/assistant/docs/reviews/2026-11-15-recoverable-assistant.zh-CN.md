# 可恢复性与安全错误提示：第一轮修复

本轮目标是让内置助手在故障后可理解、可恢复、不重复执行、不泄露原始诊断；不以独立收费或订阅功能衡量成熟度。公司统一模型服务当前仍是内测。基线为 `4560fc211ae57d3f04388c7a06dd7a3ac38e4061`，DSH 和模型配置不升级。

## 责任与已确认根因

| 责任方 | 接收、处理与输出 |
| --- | --- |
| 官方 DSH Host/Client | 接收请求、正式接收通知与 RPC 回执；拥有请求身份、聊天日志、轮次与停止状态。产品不凭回答内容猜测接收，也不自行重发。 |
| Client 编辑器 | 按正式接收事实清理当时的草稿 revision 和附件 ID；保留新编辑、其他会话的草稿，给未知发送/停止结果显示固定恢复步骤。 |
| Native 侧栏 | 拥有受管 WebContents、surface 与连接 bootstrap。重载开始撤销旧页面能力，成功提交后异步复用既有启动入口申请新连接。 |
| Native Runtime/Actor | 保留原 Profile Host、会话许可及 per-window 停止 ACK 门；换页面不等于旧输入已经停止。 |

F1：原界面只等成功 HTTP 回执才清稿。正式接收及回答可以先到；回执丢失后，界面仍保留原问题并报错，再次点击发送会生成另一个请求。官方 SDK 已有 `beginSubmission.onAccept/onRetire`，无需新增重放队列或任务状态机。

F3：Client 首次启动清除一次性 fragment；Native 原来把 Reload 后没有凭据的根页面直接显示出来，没有重新申请 bootstrap。不能用保留 token 或取消鉴权修复。

## 最小改动

- F1 使用官方 `onAccept`；成功 RPC 回执仍调用同一幂等入口，兼容切换历史期间 SDK 原 binding 已退休的情况。事件和回执谁先到都只清理一次，不等待丢失的成功回执才释放编辑器。
- 晚到的失败只纠正该次错误的展示，不修改 SDK 终态。保留未知发送，提醒先查看聊天记录；不暗中重新发送。未确认停止仍提醒检查任务状态，不能宣称已停。
- 图片预览交给官方 `onRetire` 或页面关闭释放，清稿不会过早销毁其 URL。文档和图片清理独立结算，一项失败不跳过另一项。
- 发送和停止错误不直接显示任意 provider/network 诊断。六条产品固定拒绝原因精确允许显示；其他错误使用固定中文步骤，不透传密钥、内部 URL 或本机路径。
- F3 仅识别受管主文档、固定 root、当前存活 service 的真实 Reload。导航开始先隐藏并关闭旧 surface；成功 commit 后在导航栈外复用 `Start → GetSurfaceBootstrap → OnBootstrap`，使用原 Host 的内存分区。navigation ID 与 generation 防止旧完成通知或异步任务复活旧页面。失败仍走既有安全错误及用户重试入口。

没有改提示词、模型、上下文预算、模型超时或重试配置，也不自动恢复原 CU 动作或重发 prompt。

## 已运行验证

| 检查 | 实际结果 | 边界 |
| --- | --- | --- |
| 新增提交恢复、隐私、图片预览及两项原回归定向 | PASS，7/7 | 真实官方 Host/Client、隔离 loopback HTTP、JSDOM 与受控模型，不是 Chromium 体验 |
| 最终完整 Node 回归 | PASS，527/527，0 失败/取消/跳过 | 原有普通聊天、多轮、附件、授权与取消等；没有性能 A/B 或真实 Gemma 质量结论 |
| Native 增量构建 | PASS，最终 receipt `assistant-dev-20261115T035835236Z` | 编译与链接成功，构件另核运行前后 SHA；首份构建及测试辅助函数的失败记录均保留 |
| 首次新增 Native 用例 | FAIL，尚未进入 Reload | 测试过早点了禁用中的发送按钮；假模型请求和正式用户消息均为零。仅修正测试等待实际命令可用，产品源码不变；没有增加超时或重试 |
| 测试同步辅助函数的两次编译 | FAIL，测试返回类型不一致 | `ExecJs` 返回 gtest `AssertionResult`；其 `operator!` 仍返回该类型。核对固定头文件后改为显式 `bool` 返回合同；失败日志保留，不计作产品运行失败 |
| 修正测试后的实际 Native Reload 用例 | PASS，1/1，10.328 秒 | 连续两次重载，同 Host/partition/SID/Native binding/历史/未发送草稿，随后普通发送；正式 journal 仅两条用户消息、不同 message ID 和 rpcId；假模型，不是 Gemma 质量或真人窗口体验 |
| 既有 Native/Renderer 回归 | PASS，58/58，70 秒，每例恰好一次 | 标准 TestLauncher 每例独立进程、单并发、0 重试，包含普通页面、填表、撤权、取消、跨页与观察预算；先前错误使用 single-process 参数导致测试框架单实例断言，原日志保留，不计成产品缺陷 |

最初全套候选为 525/527，真实发现了“切回同 SID 加载期间未清稿”和“具体页面切换拒绝被泛化”；修复两项后重跑为 527/527，旧失败保留。另一次定向 0/7 属于测试沙箱对自有 loopback 的 `connect EACCES`，经审批允许同一隔离测试后为 7/7；不靠代码重试掩盖。

## 仍需保留的边界

- HTTP 失败早于正式接收、且 SDK 已退休回调时，仍可能无法确认是否接收；界面保留问题并要求先核聊天记录，不凭正文去重或自动再发。
- Reload 中的真实在途 CU、连续快速 Reload、服务失效与晚 bootstrap 回调还需专门动态验收。既有 Actor 停止测试不能替代整条 Reload 触发链。
- 本轮只核同一个存活 Host 中的恢复，不保证 Host/浏览器重启后的临时图片句柄或内存分区草稿仍存在。
- 安全错误提示本轮覆盖发送、停止和提交准备路径；启动、设置及诊断导出等其他入口仍需逐项核查。Session 原始导出不是自动脱敏后的公共诊断包。
- 本轮明确抓取的私有 Chromium stderr 中，自动 sandbox console 提示的 source 含有合成测试 bootstrap fragment。不能声称整套原始日志无凭据，也不能据此断言正式安装版默认会持久化同一 stderr；原值不复制到公开报告，隔离日志不上传。统一诊断脱敏仍是后续验收项。
- 先前审查发现的 Unicode 文件名计量不一致、特定旧版状态恢复等未在本轮修改，不能据此声称任意旧状态或全部环境均已恢复。

独立审查读取实际 SDK、产品源码、固定 Native API 与测试证据；没有替代作者运行或业务验收。私有原始证据在 `.artifacts/robust-recovery-20261115/`；成功的实体侧栏测试为 `.artifacts/reload-regression-2026-11-15T04-01-34-992Z/`，不公开上传。

可复现入口：固定 Node 执行 `apps/browser/scripts/test-assistant-reload.mjs <assistant-dev receipt.json>`。该脚本新建隔离 Profile 和自有 loopback 假服务、校验构件、明确要求指定用例实际执行且不跳过，并读取自己的正式 journal；不连接真实服务、无需 CDP，不读取用户 Profile。第一次历史片段 probe 只是离线前缀证据，不能冒充真实旧 Native Reload 的对照成绩。
