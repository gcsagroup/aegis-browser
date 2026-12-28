# 可选数字预算诊断

默认关闭。该日志只说明最终输入计数后的**预算许可或拒绝**，`allowed` 不证明生成 HTTP 已发送、收到响应或完成任务。它没有 session/逐 attempt 关联，不能按“最近请求”与聊天、标题或压缩调用配对。

在专用隔离 Profile 的受控启动环境设置：

```powershell
# 示例路径，不是真实用户 Profile。必须等于 Node Host 的实际 --data-root。
$env:AEGIS_ASSISTANT_BUDGET_DIAGNOSTICS_ROOT = 'C:\Temp\AegisBudgetTrial\Default\AegisAssistant'
```

该值必须是绝对路径，规范化后与本次 Host 的 `--data-root` 精确相同。它不是浏览器 `--user-data-dir` 的父目录开关，也不能指定日志输出路径；其它 Profile 不会开启。测试结束可清除该环境变量。Native 继续清除 `NODE_OPTIONS/NODE_PATH`，不通过预载入代码开启诊断。

固定本地文件为 `<dataRoot>/runtime/budget-facts.jsonl`，最多256KiB，达到上限后丢弃新的诊断记录；不会外传。只记录数字、布尔值和固定阶段/结果枚举，不包含正文、页面内容、URL、密钥、认证头或异常原文。未知计数记为 null。文件及异步观察器失败不改变预算结果、异常、超时、取消或重试策略；诊断 I/O 不被预算路径等待。日志属于尽力写入，缺行不能当作未调用或成功证明。

默认路径不创建诊断事实、不写诊断文件；仍执行原有计数/预算逻辑，也仍有函数分支开销，不宣称完全零执行开销。

控制验证位于 `tests/budget-diagnostics.test.ts`：未完成的异步 observer 不阻塞预算返回；默认、启用和坏文件 sink 的实际计数/生成请求 Buffer 逐字相同。配合原 `token-budget.test.ts` 覆盖窗口/输出上限、边界、计数失败及官方 Client 取消。验证使用 loopback 假计数/假模型，不代表真实模型质量或 Native 窗口验收。
