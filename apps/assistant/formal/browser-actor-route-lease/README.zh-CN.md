# Actor 同文档路由与导航租约：有限合同

本目录保存实际经 TLC 检查的模型与 11 个配置，字节与 `.artifacts/core-repair-20261129/formal-actor-route-c-v1/run-01/input/` 一致。它补充 `BrowserCuNavigationHandoff`，不参与产品执行，也不是源码精化证明。

范围为一个 SID/RID、原物理文档、一个未使用的导航 lease、一次路由及至多一次外部扰动。同步路由处于 Acting；动作结算后的路由处于 Reflecting；仅 Observe 的 Created 不算执行范围。手势位两值均枚举，不从该位猜测真人接管，也不证明路由来自某次点击。

检查终态不复活、合法 scope 不被提前结束、ACK 前不安装 scope、晚 pins 仍须原 owner/权限有效、重新观察前不能输入，以及 history/新文档/跨源不继承此路径。Stop、revoke、显式接管、owner 与物理文档变化可在各阶段发生。

在本目录运行，沿用项目已核验的 Java 和 `tla2tools-cbd.jar`，为每次运行提供独立可写临时目录：

```text
java -Xmx512m -Djava.io.tmpdir=<临时目录> -cp <tla2tools-cbd.jar> tlc2.TLC -workers 1 -config safety-all.cfg ActorRouteLease
```

| 配置 | 预期及实际结果 |
|---|---|
| safety-all | exit0；8 条不变量，3,608 个不同状态 |
| stable-delayed | exit0；20 个不同状态 |
| witness-delayed / witness-sync | exit12；反向不变量分别找到迟到/同步成功轨迹，20/18 个状态 |
| negative-old-end / negative-gesture | exit12；捕获提前退休与把激活位一概当接管的抽象缺陷 |
| negative-created / negative-ack | exit12；捕获误认 Created 和跳过 ACK |
| negative-revive / negative-late-owner | exit12；捕获 Stop 后晚 commit 复活，以及 ACK 后 Stop、晚 pins 仍安装 scope |
| negative-old-ref | exit12；捕获没有新观察仍输入 |

见证和故障变异故意产生命名反例，exit12 符合预期。11/11 预登记结果匹配；不是 11 个实际产品任务通过。负控删除的是抽象合并门，不声称真实实现删一行便能绕过所有检查。

没有覆盖完整并发、多 RID 竞争、任意多次路由、真实输入采集、网络/绘制时限或 LLM 决策；没有公平性与最终成功保证，尤其不承诺任意 idle 真人点击都会触发接管。仍须用真实 Native 的同步/held、停止/撤权、旧引用和实际页面效果检查实现。

完整命令、工具 SHA、冻结输入和原始反例见上述 artifact 目录的 `freeze-c-v1.json`、`review-c-v1.zh-CN.md` 和 `run-01/`。模型检查期间生产源码由另一条已授权修复线更新，冻结回执如实记录该变化；TLC 始终只运行冻结模型，不能据此称实现已通过。
