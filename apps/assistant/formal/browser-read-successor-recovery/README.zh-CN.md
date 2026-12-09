这是独立有限合同模型，不是源码精化。起点仅为：同 SID/RID、一个 tab、owned browser proof 已证明 TargetDoc、首次 ACK/pins 完成、首 APC 读取在途。OldDoc/TargetDoc 是包含 profile/window/tab/docID/完整 URL 的 scope key；不同 key 不必不同 physicalDoc，也可仅是 #URL 不同。模型不检查导航生产者种类，不证明某个实现已覆盖 new-document 与 same-document 两种前件。

首 capture 冲突先处理已有 exact successor：已收到则直接使用原 ACK 等待，不另做同步；尚未收到且仍是原 browser owner 才进入一次 facts-sync，不增加 fresh-capture 预算。Native 写入帧与 Client 接收帧分开，队列最多 7 帧。已写 Pending/Ready 必须先于后写的 catalog 回执接收，这是 NativeChannel IO FIFO 的合同假设；同步不生成事实，也不等待尚未生产的未来 Ready。

catalog 回执后仍无匹配后继就关闭；已有匹配 Pending 可以走原 ACK 等待，Ready 可直接到达或沿 Pending→Ready 到达。同步失败、Stop、撤权、owner/scope 变化都关闭，迟帧不能复活。最多一次完整 fresh capture，必须重新取得 pins 和正文；旧 APC 迟回只排空。多事实可在 failed batch/ACK 等待期合并；锁 revision 后的新变化、第二 capture 冲突都关闭。source/pins 数字是匹配版本标签，不表示 Native 全局 catalog/read-permission 数值相等；权限 epoch 单独建模。

预登记 9 项：1 个正常安全检查；稳态成功、分帧 error 先处理但 facts-sync 后恢复、两次源更新只重捕获一次这 3 条成功可达见证；5 个故障分别检测旧 body 发布、Stop 后复活、跳 fresh pins、跳 facts-sync 过早退役、Ready 误用旧缓存 key。

实际结果（2026-11-30）：源码候选 `2d775e99` 与独立审查对齐后，SANY 通过，9项预登记结果全部匹配。安全检查 exit0，51,393个生成状态、22,706个不同状态、深度25；3项成功可达见证和5项故障变体分别得到指定不变量的预期 exit12。不能将其表述为“9项安全检查全通过”。合并见证是两次源更新、只发送最后版本的 Pending/Ready、一次重捕获，不是声称客户端逐条接收了两套不同版本通知。

模型 SHA256 为 `b5493543d26fa0d459244d088787e45c3dd9a1171742273377b301b46486998f`。完整实验的16份冻结输入、逐条原始日志和结果保留于 `formal-read-successor-recovery-a-v5`；结果 JSON SHA256 为 `48895edd9c529b3648439b56c8ae3dc5e742784876d7503415834e7833b33dd5`。本目录保留模型、9份配置与预登记清单；没有移植依赖外部冻结清单的实验 runner。

从本目录运行 TLC 时，可用下列通用命令逐项检查 `expected.json` 指定的配置；`$tlaJava`、`$tlaJar` 和全新的 `$tlaOutput` 由调用方填写。成功可达见证刻意令“不存在成功发布”的不变量失败，不能只以进程非零就判断产品失败。

```powershell
& $tlaJava -Xmx512m -cp $tlaJar tla2sany.SANY ReadSuccessorRecovery.tla
& $tlaJava -Xmx512m -cp $tlaJar tlc2.TLC -workers 1 -config safety.cfg -metadir $tlaOutput ReadSuccessorRecovery
```

CHECK_DEADLOCK FALSE 关闭全部 deadlock 检查，不证明没有卡死。无公平性、eventual success、任意 IPC 重排、整个 agent 或 Native 执行证明。FIFO 按帧接收允许 catch 在 read-error 后立即运行，也允许先收到后继再 catch，没有声称逐条模拟 Node data/microtask。相同版本 Ready 重复抽象为不新增尝试，Ready→Pending 降级的全部异常顺序仍靠既有源码/回归，而非此模型覆盖。

历史保持：v1/v2 冻结未运行；v3 原始 9 次 exit76 为 string/record 表示错误，不是产品反例或安全通过；v4 仅作 hasOutput+always-record 表示草稿，未执行。v5 保留此修正并加入已证 split-frame 同步阶段，不改旧冻件/日志。尚不将此模型当作真实网站任务验收。
