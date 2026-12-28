# HTTP 逻辑流吞吐与有界批量方案独立审查

结论：当前载体存在可直接由源码确认的“每逻辑流每次 HTTP 响应最多一包”限制；持续小帧的交付速率受逐次 HTTP 往返限制。它与 DS 正式答案已结束而界面仍逐字追赶的现象相容，但尚不足以认定是该真实失败的唯一根因。最小修复应限于现有 carrier 的有界读取与 FIFO 交付，不改变正式 Host、Client、停止、Inbox、stream generation 或恢复职责。

本次只读源码、已安装官方 rc1 源码/声明/README、现有测试和 DS 产物；未运行受控实验、构建、产品或模型。受控 RTT 对照由另一审查任务独立开展，不在这里预先宣告结果。

## 已确认机制

1. `src/server/transport.ts:439–476` 的每个 LiveStream 只有一个 `packet`；`demand()` 最多一个 upstream `next()` 在飞，已有 packet 即停止读取。`readStreams():493–533` 按 ID 最多取一次，清掉 packet 后不发起下一次读取。即使 Host 已有大量现成小帧，仍要等下一次 HTTP 请求才能继续取该流下一帧。
2. `src/client/http-transport.ts:185–235` 每 view 只有一个进行中的 read；每响应最多 `batch.size` 个 frame，同 ID 唯一；每 slot 只有一个 `ready`。因此只放宽 server 会被 Client 拒绝或覆盖，必须同时修改两端 carrier 合同。批量可以保留每 ID 唯一 envelope，在其 values 内承载多个原始值；不必预先选择重复 ID 的协议。
3. `STREAM_RESPONSE_BYTES=4MiB`、`STREAM_LIMIT=12` 是当前载体边界；不能用抬大 response/frame 上限解决吞吐。现有响应按 UTF-8 编码字节计费，JSON 含数组/逗号开销，必须保留。
4. idle long poll 的 server 等待上限是 1000ms；Client 整个 HTTP 请求 deadline 是 5000ms。新增订阅不会重新组成正在等待的旧 batch，所以可有旧 batch 等待带来的额外延迟；不能把正常 server idle wait 一概写成五秒。它也不单独解释长正文持续积压。
5. 本产品 Native 页面是 `assistant_runtime.cc:372` 返回 `ready_origin/#capability` 的普通 loopback 页面，`app.ts:223` 使用当前 global fetch。没有证据表明每次 `/bridge/stream/read` 本身经过 Native stdio RPC；实际逐次 HTTP 延迟的来源与大小需要测量。

若有效往返为 R 毫秒，单热流在此合同下至多约 1000/R 包每秒（尚未计处理/调度时间）。Host 产生率更高即可积压。状态 snapshot 与会话正文为独立逻辑流；前者已 idle 不保证后者正文/turn-end 已交付。这个推导不等同于对真实 DS 样本的完整归因。

## 官方能力与可复用边界

安装的 `@deepseek-ai/dsh-client-connection`、`dsh-api-gateway` 均为 `0.2.2-rc.1`。

- 官方 `ClientTransportHooks.openStream` 允许 shell 提供等价逻辑流；`TypertGatewayWireStream.open(endpoint,payload,uplink,peer,signal)` 返回 AsyncIterable。该面没有公开 batch/read-ahead 参数，`streamInboxBytes` 是官方 mux 的 uplink 容量，不能误当此 HTTP downlink 批量开关。
- 官方 `lib/types/stream-server.js:207–217,261–295` 的 WebSocket pump 连续 for-await，并等待本地 send 回调；不需要每包 HTTP 请求。官方已负责按流取消、Remote error、Peer 和 mux。可以把这套责任划分作为基准，不能说 SDK 天生每 token 必须一次 HTTP。
- 直接改用官方 WebSocket 不是本阶段更薄的替换：当前 server/app 仅暴露本产品 private bridge，借 capability 定位 Native surface；每 view 有独立 Peer、sessions 和 approvals，另有 browser/approval watches。官方 `/api/remote.mux`、cookie/upgrade admission 不能绕过这些产品授权。当前没有一项配置可以把这些规则自动搬过去。
- 官方 Client 的 RemoteStream/RemoteJournalStream 已拥有 generation、游标、缺口修补和重开；carrier 不应新造 durable ack、重放或“完成”判断。官方 ClientAssistantStream 还要求正式 settlement 与流终止帧匹配，因此尤其不能跳过、合并或提前交付正文 end。
- 已独立复读固定完整 rc1 源码的 experimental liveshare `drainStream` / `frame.values`，详见下节。优先沿用每 ID 唯一的批量 envelope，避免新增重复 ID 协议。它不是当前已安装公共 helper，不能把实验实现的存在直接算作本产品 byte/fairness/cancel 边界全部成立。

成熟通用模式是有限内部队列、按需求继续 pull、单源读取不并发。可参考 [WHATWG Streams 的队列及背压模型](https://streams.spec.whatwg.org/#qs) 与 [underlying source pull 合同](https://streams.spec.whatwg.org/#underlying-source-api)：按 chunk 大小计费，pull 返回的 promise 未完成时不再次 pull。这只是设计依据；直接套 ReadableStream 的 highWaterMark 不会自动得到本产品的双 count/UTF-8 byte 硬上限或跨流公平性。

## 同版官方 bounded drain 的实读结果

固定目录：`C:/Users/admin/AppData/Local/Temp/aegis-dsh-full-frontend-rc1-20261126/deepseek-harness-66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db`。实验 package.json 为 `0.2.2-rc.1`；本地是无 `.git` 的解压内容，`66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db` 是固定目录所标的源码身份，本轮没有联网重新验证 tag 映射。

- `packages/experimental/liveshare/src/host/viewer-dispatch.ts:489–520`：首值先入 batch，连续 next；`stream.pending` 留存当前唯一 pull。遇 pending、done 或 failure 就结束本批，保留该 pull 给下次 poll，不吞 terminal 或 failure。drain 完还会重新检查 share/stream 生命周期。
- 同文件 `:643–665`：同一个 pull 与 timer/abort race，finally 清 timer/listener。取消不会另起第二个 next，也不把超时的 pull 丢掉重新读。
- `src/read-budgets.ts:17–34`：批量最多 64 值；**每次后续 pull** 最多短等 4ms。不是整个 batch 总共 4ms，没有 JSON byte cap，也没有 Aegis 多流 response 的公平分配。
- `packages/experimental/liveshare-protocol/src/viewer-carrier.ts:272–287`：收到 values 后逐值检查 signal、yield 原值，交回官方 Client 的业务 payload 不变。
- `liveshare/tests/viewer-stream-batching.spec.ts:11–59,62–89`：253 值 burst 的顺序/无丢值/有界批次与少量往返，以及 50ms 分隔的单值生产者先收到首值。这里只读测试，没有把它算成当前 Aegis 已通过。

这比新增长期多包预读队列更薄：Aegis 现有单 `packet` / 单 upstream pull 已可承接“首包后有限 drain、剩余 pull 留待下次”的机制。无需为了本阶段引入 liveshare Relay/共享/权限系统，或额外通用队列包。

## 最小可实现合同

建议仅调整 `stream-carrier.ts` 的载体预算、server 现有 LiveStream 缓冲和 client slot 交付。没有新增运行库、模型状态或产品事实。

1. **server 有限 drain**：优先沿官方首包后 drain，同流仍一个 `next()` 在飞，读取后续现成值；未及时就绪或放不下的唯一 packet/pull 留存，不丢弃后重新 next。达到帧数、字节或本轮调度预算就返回。不要 `Promise.all` 等全部流，不要 await 填满 batch；慢生产者只承担有界短等即可收到单帧。不需要新建长期多包队列；若选择额外预读，必须证明它比现有 packet 更必要。
2. **真正批量**：优先每个 ID 仍只有一个 envelope，以 `values` 数组承载本流多个原始值，openStream 按序逐值 yield；保持单 ready slot 也可避免多帧 Client FIFO 改造。不合并模型 delta、不改 index/seq/值、不把 turn/end 当 carrier end。给总 response 和单流数量明确上限；总字节仍不超过原 4MiB。若包内 data 与 carrier terminal 不能共存，terminal 留在下一次 envelope，不可为了省一次请求提前结清。
3. **公平与总等待**：按可用流轮转取包，热点流不能在一个响应内先吃满所有名额。响应空间不足时保留原队首，后续轮询不能始终从固定首 ID 开始，导致另一合法大帧永久饥饿。官方每值 4ms 不可逐流无脑照抄：12 流、每流至多 64 值时，等待可累积到秒级；需要本产品自己的整批总调度边界，避免 slow sibling 把已有首值/terminal 拖住。只保证同流保序，不人为建立跨流业务全序。
4. **client 按原顺序展开**：沿每 ID 唯一 envelope 时保留现有 ID 归属与唯一性校验，新增非空 values 与总数量/字节校验，逐值 yield 前检查 caller/view 取消；消费完该包前不覆盖其未读值。carrier terminal 不得越过本流未消费 data。请求只覆盖还有接收空间的流，不能无界读入。只有官方能力不能满足且有必要时，才评估同 ID 多帧 FIFO 的较大替代方案。
5. **预算真实有界**：count 与 UTF-8 byte 都要约束；小帧 count 防对象开销，大帧 byte 防内存。计入已序列化但放不进本响应的 head packet、在飞 pull 完成的一帧、Client 尚未消费的整批。高水位可能被一帧跨过，必须明确允许的最大超额，不能只给队列字段写 4MiB 就宣称整个 view 只占 4MiB。`value:X` 改成 `values:[X]` 会增加封装字节，应按最终 envelope 和整个 response 算，不能简单相加旧 packet 大小；原来恰好合法的最大单帧尤其要有明确边界或单值兜底。预算值是产品成本选择，不是行业标准；多流/多 view 上界应可算清。
6. **取消与失败沿原合同**：view/surface/caller 取消后，本地 waiting 要立即结清、有限队列清空、不再 pull；迟回帧不能复活被关 slot。server 关闭仍 abort upstream 并 return iterator，不让慢 return 阻断 sibling 的读取/取消。丢 HTTP 回包可能已消费批次，仍使受影响流失败并由官方新 generation/cursor 恢复，不补自建重放或把缓存重复交付。
7. **超大帧维持原拒绝**：单 frame 超原上限仍失败，经既有 `wireStream.failure`/lost 路径结清，不能切割 JSON 或静默丢帧；合法接近上限的大帧必须能独立发出。JSON parse/UTF-8 fatal decode 与 response byte 检查仍保留。

“只增加 server 取包 for 循环”“只让 Client 连续发 poll”“提高 response 上限”“为了凑满批等 50ms/等所有流”“以 idle 状态合成 turn/end”均不闭合上述合同。若采用标准 ReadableStream 简化单流预读，仍需证明包装取消会 abort 原信号、等待中的 next 可停、预算计量和 terminal 顺序；不要为抽象本身再引入通用执行/队列框架。

## 最少有意义验证

现有 `tests/http-transport.test.ts:250–335,337–430` 覆盖截断、正式 Remote failure、慢流 sibling、一次 next、取消、跨 view lost、late open 与 View recovery，未覆盖持续小帧吞吐与同流多值合批，必须保留原断言。

新增验证至少覆盖：真实官方 Host/Client 在相同注入 RTT 下现有载体与候选对照，按正式完整文本及 end 比较；多小帧批量、两热流加一慢流公平、接近上限大帧与小帧共存；slow producer 单帧无需等满；慢 consumer 达到 count/byte 后不再增长；values 顺序及其后 terminal 边界；caller/view/surface 在预读期间取消、慢 return 不阻 sibling；回包丢失后的官方恢复没有重复 durable 项；新 stream 加入旧 idle batch 的等待边界。

真实 DS 仍需另外证明正式消息与终态到达 Client 的时间、完整 DOM 五秒期限，以及 Stop 后 pending 入口最终可操作并实际继续。不能只凭吞吐受控测试、Native 外层 XML exit 0 或 Gemma 通过替代。

## 本次源码身份

| 文件 | SHA256 |
| --- | --- |
| src/client/http-transport.ts | `7909178c5f04fba1b5e1a56dcdd18853a868103f10687bfc0d12e2d2ca94a2b1` |
| src/server/transport.ts | `94e47a9fa7779583d71ec44ab7ad7fd8c36a07f882ff66896acc5b0d1879a39a` |
| src/stream-carrier.ts | `f58c1b0637069f5cc384ad9cdaa1f5b61b8742219f7c86833a89abccf949d0a8` |
| 官方 rc1 lib/types/stream-server.js | `c987d0669fc251d5e174b3ba7eb8b570dd96252fe07d4dd78403fa32fc5bbd72` |
| 完整源码 experimental/liveshare/src/host/viewer-dispatch.ts | `78f11e978cd29a03f9f7bf11c7b90a159c822feee93123d8d46bfabe56650f24` |
| 完整源码 experimental/liveshare/src/read-budgets.ts | `b36725b7bd7c8a045312268e7fb09643a15ec3326f25a9546c8c52f505e1e672` |
| 完整源码 experimental/liveshare-protocol/src/viewer-carrier.ts | `112044fe3bac66e31cfe87e6899fc0c53579a5c248f12ac3ab6f3d7befd32407` |
| 完整源码 experimental/liveshare/tests/viewer-stream-batching.spec.ts | `1987bd3cbb2b313dfb05e968e4bd1119ffd378ccca23d6989d47c722cf90e787` |

这些是审查时实读源码，不代表候选补丁已实施或真实模型验收通过。

## 根正式计划的实施前复核

已实读 `2026-11-27-http-stream-throughput-plan.zh-CN.md`。本节核对时三生产文件 SHA 与上表一致，仍是原实现。结论：**没有阻断，可按先红例、后最小三文件实现的顺序进行**。计划已采纳官方 bounded drain/唯一 pending、同 ID 唯一 values envelope、终态及放不下的包留存、最终 UTF-8 4MiB 和原大单值路径，未扩大为 WebSocket、长期队列或新执行状态。

实施前只需明确以下计量语义，避免实现者有不同理解：

1. 共享 count 常量写清“每 stream envelope”还是“整个 read”；另给整 read 的有限总收集/调度边界。短 drain 预算宜从首个可用 packet 后起算，跨所有 stream 共用且不重置；原 1000ms 空等与 Client 5000ms deadline 不变。否则空等耗尽短预算会让新来的正常 burst 永远退化为单值，或逐流重置把等待累积到秒级。
2. 公平游标跨 read 保留。仅在单次 read 内轮转，下一次仍固定从同一 ID 开始，不能保证尾部近 4MiB 合法帧最终能发出。测试应断言有限轮询次数内取得该帧，保留完整单值兜底及最终 response 字节断言。
3. 取消测试区分 HTTP poll 请求中止与 logical stream/view/surface 关闭：前者不能另开 upstream next 或新建重放；后者要立即中止本地交付、释放唯一 pending 所属生命周期。每值 signal 检查及合批后 identity fence 不可省。

根计划的“受控 512 delta RTT 复现”与“实际 Native RTT 未测、原 DS 根因未唯一确定”分层表达合理。随后已独立读取 `.artifacts/deployment-pilot-20261127/stream-packet-rtt-probe.mjs`、`stream-packet-rtt-probe-a1/report.json`、`stream-packet-rtt-audit.json` 与 `stream-packet-rtt-probe.exit.json`：

- 三组均产生 512 delta、正式全文精确 512 字符、durable seq 唯一递增、零 llm/retry；三组正式 completed，清理后活动 fetch/model 均为零。
- 名义附加每 fetch 响应等待 0/8/15ms 时，Host end→Client end 分别为 6.24/3820.65/6302.79ms，正式完整正文分别晚 4.57/3789.93/6240.57ms。Windows 实际 timer/生产时长并非固定；这些不是实测网络 RTT。
- cancel-15 真实中止受控 producer，正式 user aborted；Client end 晚 1570.44ms，后续普通问答 completed，清理为零。exit 文件为 0，stderr 空。
- 脚本直接 `Bridge.handle(Request)` 注入 fetch，不开 socket/DOM/浏览器/真实模型。编译后 carrier 两个 JS 的记录 SHA 与本次实读 dist 相同：client `746e24dcfe3056d71c60171bebb1da1b657917e2690ba0c467f8e9cccda137b8`，server `e5ae25dc9f422a673414ee1bd1849599315b87421f5d6a4c746da63afe3588fb`；它们不是上表 TS 源码 hash，不应混称。

这是对他人已运行原始证据的独立核读，没有在本审查重跑实验。足以确认受控条件下的逐包往返积压，不足以把真实 DS 全部延迟唯一归因给它。实际补丁、红绿回归、两轮实现审查与两模型同产物真实十步均仍是后续门槛；没有预先宣告通过。
