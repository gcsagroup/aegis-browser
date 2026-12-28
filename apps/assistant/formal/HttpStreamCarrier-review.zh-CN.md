# HttpStreamCarrier：有限合同、源码映射与四配置结果

状态：**已对照当前三份生产源码校准模型，SANY exit0；仅这四配置的实际结果全部符合预期。** 一个新模块、一个正向和三个命名故障配置；没有加入既有全量 runner，没有重跑 51 个模型。生产源码未因形式模型更改。

模型是人工写出的 carrier 合同抽象，不是 TypeScript 自动提取或实现证明。它不能证明真实网络延迟、UI 调度、完整 DOM 在 5 秒内到达、浏览器后台限流、模型输出或业务成功，也不保证永不结清的底层 Promise 最终退出。运行于 Java 的 TLC 与产品 Node24 无逻辑替代关系。

## 范围与状态所有者

两个 logical stream id、各 epoch 0/1（只允许一次同 id 重开）；每代只有 data1、data2、terminal3。第一流的数据成本为 1/1，第二流首值成本为 2；response byteBudget=2、每流每响应 batchLimit=2，刻意制造“先发小包，尾部大包本轮装不下”的交错。成本是抽象编码成本，不是实际 JSON/UTF-8 字节计算。

状态链：上游单一 pending next → 已 resolve 的单 head → 当前 HTTP response 的同 id data.values → 仍可能迟到的 in-flight response → 当前代消费者。response 用 id→sequence 函数表达，因此同 id 只一个 frame；terminal 不与该 id 的前序 data 混装。消费者每次只接一个 value，允许取消/同 id 重开发生在同批两个 yield 之间；不合并或改写原始业务值。

- pending 属于 stream **实例（id+epoch）**。取消旧实例后仍可有一个尚未 quiesce 的旧 pull；新实例可以有自己的 pull，旧 resolve 不得写进新 head。
- readEpoch 是本次 response 捕获的流代次；取消/重开不擦掉在途响应，以便实际探索旧响应到新同 id 的竞争。这是抽象身份，可对应已捕获 slot/LiveStream 的对象引用，不要求新增 wire epoch 字段。
- head 因 byte/count 剩余预算不足而未发时应原样保留；不把“未装入本响应”当作“已消费”。
- cursor 默认跨 read 轮转；若首 head 放不下本响应剩余空间，则保留它并把它设为下一 read 起点、结束本轮。EligibleHeadGetsTurn 只检查一个持续 eligible、可以独占整个响应装下的 head 不会连续两轮被跳过；这是有限的等待机会安全性质，**没有假设网络最终返回，亦未声明无条件活性**。

## 性质及负例预期

| 配置/性质 | 预期含义 | 当前状态 |
|---|---|---|
| HttpStreamCarrier.cfg | 类型、single pending/head 互斥、数量/字节预算、唯一 id frame 形状、FIFO、terminal 不超前、活实例已产出包不丢失、epoch 隔离、跨 read 轮转机会 | 实际 exit0 |
| drop-head | 故意在 head 超过本轮剩余 bytes 时删除它 | 实际 exit12，NoLostHead |
| old-epoch | 故意忽略 response 捕获代次，将旧 values 交给已重开同 id | 实际 exit12，NoEpochLeak |
| no-rotate | 故意停用默认轮转和阻塞首head优先，固定起点，使尾部成本2 head连续两轮无机会 | 实际 exit12，EligibleHeadGetsTurn |

负例只有 TLC 日志明确点名预期 invariant 且 exit12 才算有效；语法错误、初态为空、变量未赋值或超时不算检出缺陷。FIFO/TerminalAfterData 检查的是接收顺序，NoLostHead 还覆盖“头已从上游取得但不在 head/batch/delivered 任一处”的遗失。

原草稿的手工 witness 已由本轮各命名反例检出相应性质。old-epoch 原始 trace 明确为 State8 FinishRead → State9 Cancel → State10 Reopen → State11 DeliverValue；这就是响应快照已提交之后，Client 最后守卫仍必需的窗口，不是服务端提交前过滤的全分支证明。

SinglePending 的实现相关性依赖映射：模型只有一个每实例 pending token，StartPull 的 guard 禁止第二次 next；这是需要对照生产代码的规则，不是对 JS Promise 数量的自动检测。

## 源码人工映射（本轮已核）

| 模型输入/动作/状态 | 当前事实与新实现需对应位置 | 对齐门槛 |
|---|---|---|
| Ids / epoch / live、Cancel / Reopen | client/http-transport 的 downlink/slot 实例身份；server/transport 的 View→LiveStream 实例及其 closed/controller | 用对象身份或等价代次守卫，不能只按字符串 id；旧 read/cleanup 不得写/删除新实例 |
| StartPull / ResolvePull、pending / head | server/transport 当前 demand/nextPacket；新 bounded drain 的 pending next 与保留 head | 每实例最多一个 next 在途；取消后的旧 resolve 只结清旧实例 |
| BeginRead / TakeHead / Advance | server readStreams 的 read cursor、有界 drain；stream-carrier 计数/byte 边界 | 一次 read 有界收集；同 id 批量不变成业务数组；超剩余预算不消费 head |
| batch / UniqueFrameShape | 新 HTTP frame data.values；client 的校验与逐值 yield | 每 id 至多一个 frame；terminal 与 data 保序；禁止重复 id 模拟合批 |
| BeginRead / Advance / cursor / skipped | server 默认跨 read 轮转，以及首 head 过大时设其为下次起点 | 当前模型已按实际策略修正；限定固定两个id的读取机会，不能反推任意订阅成员变化的公平性 |
| FinishRead 的最后过滤/提交边界 | server 对所有已收集原实例统一过滤，再同步构造 Response | 仅抽象此边界，不完整展开 unknown lost、正常 terminal close 或所有JS分支 |
| DeliverValue / EndRead / readEpoch / delivered | client response 回包、slot 对象校验、openStream 每值 yield；官方 Client 后续 cursor/投影 | 同 id 重开不能接旧包；检查每值间取消；不跨 stream 宣称全局事件顺序；terminal 后不再 yield 本代 data |

### 2026-11-27 实现对齐记录

已实读当前三份生产源码及 `docs/reviews/2026-11-27-http-stream-throughput-plan.zh-CN.md`，只修模型差异，没有要求产品迎合规格：batchLimit 改为每流上限；BeginRead 默认轮转，Advance 对放不下的首 head 保留且优先下一轮；已有值后允许结束该流的机会收集，对应全 read 4ms 用尽。模型没有毫秒时钟，不证明4ms计时是否准确。

当前精确映射：server `transport.ts:467–480` 的单 pulling/packet → StartPull/ResolvePull；`:542–552` 总 deadline、默认cursor及超空间head优先 → BeginRead/Advance；`:564–578` per-stream values drain → TakeHead/Advance；`:581–588` 最终owner过滤、同步Response提交、之后才正常terminal close → FinishRead 的最后身份过滤/提交边界。client `http-transport.ts:202–208` 唯一id校验及原slot身份 → readEpoch/Accept；`:288–294` 每value signal检查 → DeliverValue 允许批中取消。

`NoEpochLeak` 的关键仍是**响应已同步提交后才取消/重开**这一窗口的 Client 最后守卫；不能用它冒称已经证明所有 server 分支。模型没有单独展开 owner=undefined 的 lost、服务端已收集A而等待B的每个JS分支、实际terminal close回调或4MiB legacy wrapper兜底的字节算式。这些由实际 source review 和定向实现测试负责。模型的active/live合并了实例取消对两端的影响，不等同于 server Map 在正常terminal提交后仍必须保留对象。

官方机制参考另见 `.artifacts/execution-process-20261127/http-carrier-official-source-reference-v1.zh-CN.md`：固定 rc.1 LiveShare viewer-dispatch.ts:489–520 的首值+有界 drain、单 pending 保留 terminal/error；viewer-carrier.ts:272–287 的逐值 yield。模型不导入整套 LiveShare/Relay，也不扩到 Host 任务状态、权限、模型、冷恢复或重放队列。

## 实际运行（复用既有工具，只选四例）

参照现有 `.artifacts/settings-repair-20261126/run-stage-closeout-formal.ps1` 的 Java17、TLC jar、每例独立 tmp/meta、日志和 exit/invariant 双重判定；不修改该 runner。工具为 `.artifacts/formal-20261124/java/zulu17.70.201-ca-jre17.0.21.1-win_x64/bin/java.exe` 与 `.artifacts/formal-20261124/tla2tools-cbd.jar`。

本轮从 `apps/assistant/formal` 运行，模块名固定 HttpStreamCarrier，分别选 `HttpStreamCarrier{,.drop-head,.old-epoch,.no-rotate}.cfg`，每例 fresh metadir，workers1、Xmx512m。实际 Java17.0.21.1 / TLC2.19；SANY2.1 正常解析和语义检查。命令模板：

```powershell
& $taskJava ('-Djava.io.tmpdir='+$freshTmp) -XX:+UseParallelGC -Xmx512m -cp $taskJar tlc2.TLC -workers 1 -config HttpStreamCarrier.cfg -metadir $freshMeta HttpStreamCarrier
```

实际限定 runner 与全部原件在 [run-01](../../../.artifacts/formal-20261127-http-carrier/run-01/results.json)：`run-carrier.ps1`、`sany-01/{HttpStreamCarrier.tla,sany.log,exit.txt}`、每例 `tlc.log/exit.txt/tmp/meta`、input-at-run 全部源码/spec/cfg快照、input-hashes-before/after、tool-hashes、summary.json。旧草稿另存 draft-before，不覆盖成已验证版本。

| 配置 | 实际 exit / 指定失败 | generated / distinct | 结果 |
|---|---|---:|---|
| safe | 0 / 无错误 | 21,235,579 / 6,054,007 | 完整有限图，depth94，2分36秒 |
| drop-head | 12 / NoLostHead | 1,513 / 754 | 有效命名反例 |
| old-epoch | 12 / NoEpochLeak | 6,862 / 2,995 | 有效命名反例 |
| no-rotate | 12 / EligibleHeadGetsTurn | 152,300 / 48,744 | 有效命名反例 |

运行期间 spec、四份cfg、三份生产源码 SHA 均未变化（summary.json drift=[]）。模型 SHA256 为 `95c7bd699b409774d0daa0252cdce9c150a20aeeca6a39db7c4b176c97fbf17b`。三份对应源码：client/http-transport `710e5a7ef054729715f097d501a50248a68889b044c41c474b9f6ba98521ebdc`；server/transport `40921e303ed021e5a0d8c1cf8550d8e1f7cf6829a6a3d3faa7fc16b83ba68f61`；stream-carrier `d443f4d8fafe0da7c7f9e56fef5ece3988f60d69f44851c24813623575149f06`。

这次完整遍历与三个反例只验证所述有限抽象，没有自动证明 TypeScript、任意多流/订阅进出、所有server分支、任意大包、真实4ms或DOM5秒。有限 byte/cap 只用来枚举竞争边界，不是实际4MiB/64值规模证明；正常 terminal 关闭、unknown lost、legacy wrapper兜底、资源退出和真实模型仍依赖相应实现测试及原生验收。
