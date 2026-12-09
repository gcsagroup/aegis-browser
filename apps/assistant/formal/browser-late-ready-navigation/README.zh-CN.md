# 晚到网页交接与导航入口

有限合同模型：固定同一个 SID/RID 和来源标签，Host 已完成步骤前刷新，之后最多两个网页版本事实到达，下一次 current 导航消费既有交接。

`LateReadyNavigation.tla` 与八份配置保持本轮冻结输入的原字节。它补充 `BrowserCuNavigationHandoff` 与 `browser-actor-route-lease`，不替代 TypeScript、真实 Native 或真实模型测试。

## 对应的实现与边界

- `NativeBrowserNavigation.run` 先校验 URL、来源与准备取消，再调用 `stopInput`。
- `NativeBrowserClient.navigateBrowser` 在该回调内复用 `refreshActionContext`，完成真实旧输入 ACK、fresh pins 与同 owner 的来源版本交接，再从 map 采用新 binding，走原导航检查。
- Native 的来源 stamp 守卫不放宽。旧入口在 ready 尚未消费时结束 CU，会被 `old-entry.cfg` 捕获。
- 准备取消发生在握手前时，旧 CU 保活；握手中取消沿现有失败关闭结束旧 CU，但不取消整个 turn，也不派发导航。Stop、撤权或 owner 改变不能被晚到事实恢复。
- 模型允许协调途中版本再次变化并保守拒绝；没有新重试循环或公平调度。

这里只按 **current** 路径映射，未建模新标签创建、new 的 EndCU、activate、真实表面/选择标识、`active` 引用计数、IPC 或官方 Inbox。不证明源码等价或用户业务完成。实现对 new 的来源同步、以及同步后又来 ready 时的具体清理行为，须另看实际回归，不能用本模型背书。

## 本轮实际检查

| 配置 | 预登记结果 | 实际结果 |
|---|---|---|
| safety-all | 安全不变量通过 | 727 个生成状态、459 个不同状态，无反例 |
| witness-ready / witness-dispatch | 指定可达性反例，exit 12 | ready 可达；ACK/pins/lease 与最新 source 一致后的派发可达 |
| witness-prep-before / witness-prep-during | 指定可达性反例，exit 12 | 两种取消可达，均不把准备取消伪装成整个 turn 的停止 |
| old-entry | `NoWrongEndOfReady` 反例，exit 12 | 旧入口未消费 ready 就结束 CU |
| skip-pins | `ConsumedHandoffIsTrusted` 反例，exit 12 | 未取得 pins/lease，却声称消费交接 |
| ignore-stop | `AuthorityEndIsFinal` 反例，exit 12 | Stop 后由晚 ACK 错误恢复旧权限 |

上述八个预登记结果符合，**不是八个产品测试通过**。见证配置故意取反不变量以证明路径非空，故障配置故意注入错误；exit 12 是这些配置预期的反例。

模型没有 WF/SF，不能证明 ACK 一定抵达、等待一定结束或任务最终成功。`CHECK_DEADLOCK FALSE` 关闭全部死锁检查，不能排除异常卡住；可达性见证也不等于无饥饿或无死锁。

## 复验

使用 Java 17 与已验证的 TLC，在本目录分别运行：

```text
java -cp <可信 tla2tools.jar 的绝对路径> tlc2.TLC -config safety-all.cfg LateReadyNavigation
```

其余配置替换 `-config` 参数，并按上表核对命名反例，不能只看非零退出。本轮实际 Java SHA256 为 `2be49ef29a019945efd670be3abb23353edd683e8cd187cd899782c97ba3c96c`，jar 为 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`。

原始冻结输入、运行日志及语法失败历史保留在本轮 `formal-late-ready-navigation-a-v2` 证据目录；首次 v1 仅语法检查失败，未运行 TLC。v2 仅修语法括号，配置与期望保持原样。
