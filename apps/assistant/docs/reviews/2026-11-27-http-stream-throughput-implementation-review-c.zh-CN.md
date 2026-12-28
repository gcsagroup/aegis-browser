# HTTP 下行合批实现独立审查 C（2026-11-27）

最终源码复核：跨流交错P2的统一归属围栏已修，当前源码未见新阻断；最终目标回归与真实UI验证仍另计。初步静态审查遗漏的交错及其2项真红保留在下文。改动只在产品 HTTP carrier：保持官方值的内容、顺序、终态和取消来源，以有界 values 减少往返，没有新增执行状态或重放机制。此结论为静态源码复审，不替代根正在运行的 green 回归或后续真实两模型/UI复测。

## 症状、原因与修复职责

原512单字快速burst的正式红例证明：Host已经完成、正文和序号均正确，但增加每fetch名义8ms响应等待后，Client正式end仍晚8.295秒；不是编译红，也没有丢字或模型重试。早先另一受控生产节奏下出现3.82/6.30秒尾延迟，两组证据不混作相同计时条件。根另保留了真实DS界面尾延迟；受控结果不能独自量出真实DS全部成因。

server transport接收一组逻辑流id，从每条官方iterator取得原始值，按响应字节和收集预算合包；client http-transport只解包并按序yield原值给官方Client；stream-carrier只存双方共享预算。SDK、Native、权限、模型配置、提交/停止/继续业务调用链未改。diff也没有涉及这些接口的实际判定。

复用依据已直接核读固定本地rc1源码归档：packages/experimental/liveshare/src/host/viewer-dispatch.ts:489–520 的 bounded drain/单pending保留，以及 packages/experimental/liveshare-protocol/src/viewer-carrier.ts:276–283 的逐值signal检查。产品没有安装该实验能力，也没有直接import其闭包。64值和4ms属于本次产品配置，不是行业标准；此实现将4ms收紧为整个read共享，不照搬参考实现的每pull等待。

## 关键边界核读

- **唯一pending与生命周期**：server:459–500仍每stream一个iterator、一个packet；demand在已有packet/closed时不拉取，pending存在则复用同一promise。完成回调先清pulling再唤醒；关闭先删map、置closed并abort，迟回不再回填。read在整个异步drain期间占用view.wakeStreamRead，并在finally释放；request/view终止会中止等待。
- **4MiB及大帧兼容**：server:90–103只对opaque值JSON编码一次；:551–577使用同一序列化文本的UTF-8字节，纳入values包络、值间逗号、响应数组括号及帧间逗号。旧合法单值不能容纳额外包络时仍走legacy value；下一值放不下时不消费head。上限未提高，JSON未裁剪。
- **总等待预算**：server:508–518的waitForPull只等待deadline剩余量，finally移除timer/listener；:542只建一次deadline，循环不重置。已过预算仍可取当前已就绪首值，但不会再为后续值等待。4ms是调度预算，Windows timer或同步编码的实际墙钟并非硬实时4ms。
- **公平与顺序**：:543–552跨read轮转起点，遇本次空间不足的head将游标留给它下次优先。每响应同id仍仅一个frame；终态不混进values。发现terminal即留在stream.packet，下次read才发送并关闭，保证先data后end/error。
- **客户端解包与取消**：client:18–27拒绝空、超过64及同时value/values的数据帧；原有总响应4MiB、唯一id、已请求id校验保留。:287–309每个value yield前检查combined signal，仍用现有独立cleanup回执；已在本地batch中的后续值不能越过取消继续交付。慢消费者最多保留当前frame及原有一个ready slot，没有新增长期多包队列。

维护影响：一次fetch可使Client连续处理更多原始值，短时解析/回调工作增加；数量和最终字节上限明确限制了这种突发。单值text/valueText和响应组装仍有临时字符串开销，4MiB是序列化响应上限，不应被描述为整个进程内存上限。前后端carrier应随同一构建交付；保留legacy接收/大帧路径不等于旧Client能理解新values格式。

## 验证建议与结论边界

本审查建议优先补可复现的机制边界：慢第二次next跨过预算后下read复用同pending且最大并发next=1；data之后的end/error在后read准确交付；UTF-8临界旧帧刚好fits而values多封装字节放不下；前流占满时尾部大帧下read能前进；drain期间关闭并同id重开不返回旧对象数据；并发第二read仍409。它们是针对新增异步边界的验证建议，不是已发现的产品缺陷；不应为覆盖而添加题目特判。

本人本轮未构建、运行测试、Cloud、模型或GUI，未修改产品/旧测试。先前本人新增7项正式回归在旧实现上按标准入口build0、3pass/4fail，红日志与哈希已保留；当前green结果由根另行提供。本审查三份源码哈希及准确本地官方参考路径见 .artifacts/http-stream-throughput-20261127/implementation-review-c.json。后续必须保持正文完整、正式终态和5秒真实UI判据，不能只放宽等待时间或将ready/Host end替代Client实际交付。

## 跨流异步边界补充红例

B审查指出：A的envelope已收集后，read仍可能await B的第二次next；这期间取消A或取消后以同id打开新流，当前server只在收集A当时核owner，最终响应不会再核A。本人新增stream-batching-lifecycle.test.ts，用与既有HTTP测试相同的真实Host+hostile Proxy iterator装配，明确在B第二next挂起后才退役A；没有真实模型或性能断言。

标准build exit0；仅新文件运行一次，2项0pass/2fail（0skip/0cancel）。两个实际响应都包含原A的original-a，B仍收到自己的b-first/b-second，各iterator最大pending next=1。该红来自最终服务器响应归属，不是fixture未交错或超时。单纯client slot身份围栏可能继续挡住退役流；本次没有证明用户可见泄漏，但服务器已违反计划的生命周期合同，不能用下游围栏代替本层正确性。

P2定位为server/transport.ts红基线:576–580：应把已收集帧与其原LiveStream identity关联，全部异步drain结束后统一核map仍指向该对象；unknown lost只在最终仍无流时保留。正常terminal须在最后owner核后再关闭并发送，避免关闭自己后误被过滤。无需改SDK、重放或权限状态。原始build/tests/源哈希留在.artifacts/http-stream-throughput-20261127/lifecycle-red-*。当前结论为待修，不把此前7项green误写为此交错已覆盖。

## 最终 owner 围栏第二轮复核

已读server:545–589实际窄修：收集项携带id和原LiveStream对象；所有异步drain结束后:583统一核当前map实例。无owner的lost仅在最后仍无同id流时保留；不能把后来新开的流说成lost。:584先同步创建Response快照，随后:585–586才关闭已获准发送的terminal，因此正常terminal不会因为本层提前删除自己而被误过滤。最终围栏到Response快照之间没有await；A的旧data/terminal不会穿过对B的异步等待。此前预算是保守计算，过滤退役项只会使最终响应变小；旧read也不消费replacement的packet。

源码判定该P2已修，原两红证据不覆盖。新增bounds三例已独立读：UTF-8恰满4MiB旧帧仍原样、忙流不能让尾部大帧永久饥饿、过大opaque值转换完整error，判据针对外部合同。根的前一版7项green实际为19次read、终态尾延迟127.03ms；那是最终owner修复前的受控green。最终owner版build exit0，五文件目标回归当时仍在根运行，本审查未再运行，不能提前写最终全部通过。

本轮最终源码SHA256：
- client/http-transport.ts：710e5a7ef054729715f097d501a50248a68889b044c41c474b9f6ba98521ebdc
- server/transport.ts：40921e303ed021e5a0d8c1cf8550d8e1f7cf6829a6a3d3faa7fc16b83ba68f61
- stream-carrier.ts：d443f4d8fafe0da7c7f9e56fef5ece3988f60d69f44851c24813623575149f06
