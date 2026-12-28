# 实时下行吞吐窄修方案：先审查后实施（2026-11-27）

结论：已经受控复现“每个数据片段一次请求往返”带来的积压。本方案仅修产品HTTP载体的打包与解包，不改模型、SDK、对话队列、停止、继续、权限、Native或UI文案。最终候选的DS正文显示红例仍保留；不能只修改验收等待时间。

## 已确认事实与未知

- 真实解压包DS T6正式完成并回答17，5.309s后界面仍缺正文，8.044s后才完整。T8正式用户停止及时、待发消息保留；735ms单次恢复guard未点击，不足以判定永久不可继续。
- client http-transport的单个logical stream每个read响应只接受1packet，server transport每id只消费1packet。控制状态与正文事件是不同官方流，可能不同步追平。
- C原样受控实验使用相同512个小delta、相同官方Host/Client/实际产品HTTP carrier，只给每fetch响应增加名义0/8/15ms。Host→Client终态约6ms/3.82s/6.30s；正文完整约4ms/3.79s/6.24s后到。三组无丢字、序号唯一递增、无retry、清理后零活动资源。15ms取消的Host停止及时，Client正式停止事件仍晚1.57s。详见stream-packet-rtt-audit。
- 这些是受控延迟，不是实测Native RTT；当前app fetch直连loopback HTTP，不能把每个read描述成Native stdio RPC。实际DS全部延迟的来源尚不能唯一归此。

## 复用依据

根已独立读取固定源码归档 `deepseek-harness-66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db`，package.json声明0.2.2-rc.1、MIT、Node>=24.9；无.git，不声称本轮验证了远端tag。

该归档experimental/liveshare的viewer-dispatch.ts:489–520明确解决同类逐值往返，以首值后的bounded drain、保留唯一pending pull、frame.values实现合批；viewer-carrier.ts:272–287逐值检查取消并yield回原始官方Client协议。当前产品未安装此实验包，内部闭包不能直接import；只借现成机制，不升级SDK或引入整套LiveShare。

其64值/每pull4ms是该实现取舍，不是行业标准；不能照搬成12流累计等待，也不能忽略Aegis原4MiB字节上限。常规有界缓冲/背压原则见[WHATWG Streams](https://streams.spec.whatwg.org/#model)。Node文档也说明highWaterMark是阈值而非绝对内存上限，本方案需要明确字节/个数检查，不能以一个参数冒充硬限制。

## 最小职责与边界

1. `stream-carrier.ts`仅增加共享合批常量：每stream每response最多64值；首个可用packet结束原空等后，整个read共用4ms后续收集等待预算，不重置，不增加执行状态。
2. server transport继续每流唯一iterator.next/一个待发packet；`demand`返回现有pending promise，以便在本次read的总收集预算内观察下一包。首值后有限drain；未就绪、terminal或本次空间不够的packet保留到下一poll。超预算的pending next不能丢弃、另开next或吞错误。
3. 同id仍在响应中只出现一次；普通data可带`values`，Client仍按原值序逐个交给官方SDK，原单值格式保留用于兼容及临近最大帧边界。不要扩大成长期多包队列或应用ack/replay机制。
4. 响应以最终JSON UTF-8字节计数，原4MiB不抬；单值换values会多封装字节，必须真实计算。若旧合法大帧无法放入新封装，保持旧单值路径；不可裁剪JSON或先消费再丢。未装入的head packet仍归原stream。
5. 合批等待使用整个read的有限预算，不对每流/每个后续值重新给满等待。已有值立即有资格返回；慢生产者不等待满64个。多个流轮转，避免持续快流或尾部大帧饥饿。
6. 等待前后核请求/view lifetime，合批后核原stream对象仍属同view/id；取消后的迟到packet不能冒充新流。Client每个value yield前检查signal。data先于end/error；所有失响应仍交现有官方generation/cursor恢复，不自行重放用户任务。
7. 不主动取消旧read以塞入新订阅，不抬原5000ms Client读deadline/1000ms server空读等待或任何模型超时。

## 验证门槛

- 先补真实载体回归：512小delta在受控响应延迟下的积压红例、正文精确/序号/终态、取消及后续普通问答。
- 协议负例：空/超量values、value与values混用、非法/未知id、4MiB边界、大帧在尾部、终态前后、取消时正在drain、等待超预算与后续取回同一个pending、不同流公平和慢消费者；不能只照实现写断言。
- 风险相称运行现有http/stream恢复/Native提交边界；如更改有限载体状态转移，补对应TLA有限合同，不冒充真实网络证明。
- 实现独立审查两轮；先受控后同一最终产物两模型真实Native十步，5秒完整显示判据保留。恢复点击增加有界就绪观察并记录耗时，原735ms单次NOT_RUN不覆盖成通过。
- 最后才更新候选/清单/解包身份；现clean压缩包是固定失败基线，暂不分发。

本文件为实施前计划。尚未修改生产，也未把参考源码当作产品已经接入。