# HTTP 下行合批实现独立审查 B

结论：实际三文件实现遵守了窄载体边界，首读未发现字节超限、数据/terminal 乱序、重复 upstream next 或最大单值失去合法路径的问题。发现一个新增异步窗口的生命周期检查遗漏：先收集的流可能在后续流 drain 时被关闭，最终 response 没有再次筛掉该流的旧 data。建议补定向反例并收紧最终交付围栏；现有 Client 的旧 slot/signal 检查会再次拦截，因此不能把这个源码缺口直接说成已经发生的用户界面错误。

范围：对照 `.artifacts/http-stream-throughput-20261127/before/` 三份原件逐一 diff 当前三份生产源码，未相对继承 dirty HEAD。另读取新 `tests/stream-batching.test.ts` 的七项行为断言和既有 carrier 生命周期代码。没有改实现、构建、跑测试、启动服务或模型；未把根任务正在执行的测试提前记为通过。

## P2：早先收集的 data 缺少整个 read 结束时的 owner 复核

位置：`src/server/transport.ts:545–580`，尤其 `frames.push(...)` 后续还能进入另一 ID 的 `await waitForPull(...)`。

可产生的次序：A 很快产出首值及 done，A data 已放入 `frames`；轮到 B，B 的后续 pull 尚未就绪，read 在总预算内等待；此时另一请求取消 A（或关闭并重开同一 ID）；B 结束等待。代码只在 B 当次 drain 后核对 `view.streams.get(id) === stream`，最终返回前仅检查 request/view signal，不再检查已经装入的 A data。

因此，A 的旧 data 仍可能被 server 装入最终 HTTP 响应。这是本次在原同步取包循环中加入 await 后产生的窗口。view/surface 关闭会 abort 整个 signal，已有防护成立；这里针对单独 logical stream 取消，不能以 view signal 替代。

最小处理是对已收集 envelope 保留原 stream identity，并在最终 response 提交前剔除身份已失效的 data。正常 end/error 已主动 close 的 terminal、原本不存在 ID 的 lost 必须保留各自语义，不能简单过滤掉所有 map 中已不存在的 ID。取消数据已无需恢复，不要为此增加回放、重新塞入缓存或执行状态。

建议反例：A 已被收集、B 后续 pull 受控挂起，在该异步窗口取消 A，断言结果不交付 A 旧 data，同时 B 仍有原顺序值；另保留正常 terminal、同流 pending 唯一性与同 ID 替换的独立检查。这里未运行反例，不伪造红日志。

## 已核成立的实现边界

- `stream-carrier.ts` 明确 64 是每逻辑流每响应的值数；4ms 是首个 ready packet 后、整个 read 共用的机会收集预算。原 12 stream、4MiB response、1000ms 空读和 Client 5000ms deadline 没有提高。
- `streamPacket` 将原始 value JSON 编码一次，`valueText` 用于最终数组，UTF-8 value/完整 legacy packet 大小分别记录。最终 values envelope 的 prefix、`]}`、数组逗号与多 frame 逗号均纳入字节计算；不能容纳新 wrapper 时保留旧合法单值路径。没有截断 JSON 或修改业务值。
- `demand()` 保留一个 pulling promise；先清 pulling 再唤醒 read，避免新 demand 复用已完成 promise。未及时就绪的 pull、放不下的 head 与已到 terminal 均留在原 stream，下一 poll 消费；不是另开 upstream next。
- `wakeStreamRead` 在整个异步 drain 期间继续作并发 read 围栏，finally 才清。无包等待仍只一次原空读定时；drain 只用一个 performance deadline，慢流没有每值重置预算。
- read 起点 cursor 跨调用保留；若后续 head 太大，本次不消费，并把它设置为下一次起点。这与合法尾部大帧最终取得空间的目标一致，仍需定向测试，不以代码意图代替通过。
- Client 继续每 ID 唯一；严格拒绝空/超过 64 的 values 与 value/values 混用。单 ready envelope 逐原值 yield，每次检查 combined signal，原 slot identity 与 Remote structural failure 路径保留。没有把多值数组当成一个官方业务 value。

## 测试与未覆盖范围

已读取七项新测试：真实官方 Host/Client + 既有注入 fetch 的 512 小 delta、完整正式正文/终态/seq/零 retry；实际 producer Stop 与后续普通问答；legacy 与 values 顺序解包；一批内部逐值取消；空/过量/混合格式拒绝。测试以行为失败为判据，没有缺 API 的编译红；1500ms 是受控测试阈值，不替换真实 Native 五秒正文显示要求。

在本次首读时，新文件尚未覆盖 server 端的接近 4MiB、尾部大帧、公平轮转、超空间 head、terminal/failure 保留、同 read 并发拒绝、drain 期间取消/替换及慢消费者资源上界。根任务已计划补边界；这些通过前，不能将首批七项或构建成功升级为完整载体验收。

根因实验已经证明逐包往返可在受控条件下造成积压。修后仍须核同产物真实 DS 的完整正文、正式停止边界到达 Client、待发恢复实际点击及后续普通对话；此前 `dp-dsf1` 的失败/未运行保持原样，不能用受控结果覆盖。

## 本次实读身份

| 文件 | before SHA256 | 首轮候选 SHA256 |
| --- | --- | --- |
| client/http-transport.ts | `7909178c5f04fba1b5e1a56dcdd18853a868103f10687bfc0d12e2d2ca94a2b1` | `710e5a7ef054729715f097d501a50248a68889b044c41c474b9f6ba98521ebdc` |
| server/transport.ts | `94e47a9fa7779583d71ec44ab7ad7fd8c36a07f882ff66896acc5b0d1879a39a` | `f1763eef2f4fb49fc2c1dcd8e369adabbdc35395c1324c77030110af3993bf6f` |
| stream-carrier.ts | `f58c1b0637069f5cc384ad9cdaa1f5b61b8742219f7c86833a89abccf949d0a8` | `d443f4d8fafe0da7c7f9e56fef5ece3988f60d69f44851c24813623575149f06` |

此处为首轮实际源码审查，后续修正和红绿证据应追加，不能抹去这次发现。

## 最终 owner 围栏修正复核

再次实读当前 `server/transport.ts:545–590`；SHA256 为 `40921e303ed021e5a0d8c1cf8550d8e1f7cf6829a6a3d3faa7fc16b83ba68f61`。Client 与共享常量仍为首轮候选 hash，没有额外生产改动。

**源码上的 P2 已消除，未发现新的实现阻断。** 每个已收集 envelope 保留 `{id,owner,text,terminal}`；所有异步 drain 结束后统一比较原 LiveStream 对象。原本 unknown 的 lost 只在该 ID 仍没有新 stream 时保留；取消/同 ID 重开不能冒充旧 owner。正常 terminal packet 先保持原 stream 身份，待无 await 的最终 filter 与 Response 快照构造完成后，再同步启动其 close。因此正常 end/error 不会因自己的正常 close 被误删，旧 owner 也不会跨后续 sibling await 留在响应中。最终过滤只删帧，原最终 UTF-8 上限不会因此扩大。

全链职责仍为：HTTP owner 校验 loopback/Origin/capability → scoped View/Peer 和 surface 存活 → 单 logical stream upstream pull → 整 read 并发锁与 request/view signal → 最终逐 envelope owner 复核 → Client batch ID/slot identity 校验 → 每原值 combined signal 检查 → 官方 SDK generation/游标/正文与终态投影。没有新增执行、停止、Inbox 或 replay 事实。

已读取 `tests/stream-batching-lifecycle.test.ts` 与原 `lifecycle-red-tests.log/.exit.json`：两变体都在首轮 `f1763eef...` 实现上产生 A 旧数据，0/2，exit 1；测试用受控 iterator 和 unit clock 强制交错，不作真实时间吞吐证明。取消与同 ID replacement 两变体均保持单 next；后者还核后续读取能取得 replacement-a，而不是被旧 read 消费。

随后只读已经结束的 `owner-fence-tests.log/.exit.json` 与 build exit：build 0；五文件 36 项中 34 pass、2 fail、0 cancel/skip，exit 1，不能称全绿。该轮两项 owner 回归均绿，响应只含 B；三项字节边界也绿（原最大 UTF-8 单帧精确 4MiB、尾部大帧有限三轮内可交付、超限返回完整 error）。512 delta 精确全文/终态通过，尾延迟约 153ms。另独立读取 `stream-batching-bounds.test.ts`，确认这些断言保留真实 payload、响应字节与正常 terminal，并非只比较简化伪值。

两项失败已分别通知根任务，原红应保留：

1. 既有 slow-sibling 测试硬编码首响应 `value:'first'`，现在实际合法合批为 `values:['first','second']`。应调整载体 envelope 断言，同时继续验证原两值顺序、慢流取消不伤 sibling、lost 与最终 terminal，不能简单删断言。
2. 新 Stop 后问答测试在收到 turn2/end 后立即要求 control snapshot running=false，实际仍 true。官方 `ClientAssistantSession.handleRunning()` 由独立 control 流更新，不由 journal 的 turn/end 同步建立。源码/合同支持“需有界等到两个正式投影”的测试修订；此轮未记录具体后续 running 到达时间，不能仅凭这项失败认定永久 busy，也不能直接当作已验证恢复成功。保留原失败，后续须同时证明完整答案、正式 end 和最终 idle。

该轮测试是他人执行后本审查读取原始证据，不是本审查启动。最终相关测试全绿及同产物真实 Native 两模型仍未在本节验收。
