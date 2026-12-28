# 多轮修复后真实复测：独立审计

2026-11-26阶段；独立核读至北京时间2026-11-27。结论：**两个29轮样本均58/58正式完成，实际压缩5次，旧的上下文溢出本轮没有再现；恢复组不能全记通过。** DS恢复组在Stop后的数学问题正式回答正确，但结束后至少5.091秒没有显示该轮答案，后续最终UI才出现。

本次只读四组已结束的cases／journals／model-request-facts／退出文件及冻结源码，不重测、不构建、不启动模型／浏览器、不改产品。基线文件保持独立。完整正式回答、seq、材料与工具事实、文件SHA256见[后测审计JSON](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/multiturn-postfix-audit.json)。

## 样本与统计

| 样本 | 内容 | 正式终态 | Node退出 | Native退出 | 审计结果 |
| --- | --- | --- | --- | --- | --- |
| mt-g4l2 | Gemma29轮，晚期CU | 29 completed | 0 | 0 | 核心内容／字段／显示均达成 |
| mt-dsl2 | DS29轮，晚期CU | 29 completed | 0 | 0 | 核心内容／字段／显示均达成 |
| mt-g4r1 | Gemma8问题＋1次UI撤销共享 | 7 completed＋1预期user aborted | 0 | 0 | 拒绝、停止、后续数学、撤销共享均命中 |
| mt-dsr1 | DS8问题＋1次UI撤销共享 | 7 completed＋1预期user aborted | 1 | 0 | 正式协议及控制命中；Stop后数学显示超5秒未匹配 |

退出值分别读取[multiturn-postfix-controller-exits.json](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/multiturn-postfix-controller-exits.json)和各Native输出exit.json；四个Native均自然收尾、无forcedKill、runtimeUnchanged。它们不是同一种退出事实。

四组内各自固定SID，journal.id与cases.sid及各行一致；正式用户消息、turn/start与turn/end为29／29／8／8，**UI撤销共享不是第9个模型问题**。合计74个正式问题：72 completed、2次预期用户中止、0个意外terminal error；另2次UI控制均成功。需完整显示的72个正常答复中71个命中，DS恢复T6未命中原5秒观察窗口。没有未命中的控制被补判成功，也没有已经证实的driver缺陷可用于抹去该失败。

## 实际压缩与当前问题

五次事务均有同一compactionId的start／summary／end，summary.llmStreamCall=true；时间内各对应一个auxiliary流。不能把标题等所有auxiliary都算作压缩。

| 样本／轮次 | start／summary／end seq | 耗时 | 当前原问seq／原文 | 边界核对 |
| --- | --- | --- | --- | --- |
| Gemma T17 | 158／159／161 | 1800ms | 163：半小时是多少分钟 | 压缩后才提交原问，答30 |
| Gemma T24 | 227／228／230 | 1872ms | 232：用一句话结束今天的聊天 | 原问保留，正式一句话完成 |
| Gemma T29 | 308／309／311 | 1771ms | 313：17乘6等于多少 | 原问保留，答102 |
| DS T18 | 167／168／170 | 3576ms | 172：再加一刻钟呢 | 仍接前文30分钟，答45 |
| DS T25 | 243／244／246 | 3325ms | 237：把称呼填成小林，备注填成下午开会 | 当前原问已先入档，仍未被shadow；工具后续完成 |

已逐一核shadowedSeqs：全部归属已结束的先前turn，当前user seq均未列入；正式原问与测试发送文本逐字一致。五份摘要均保留“海鸥17”，压缩后的回忆也正确。摘要里的Current Work／Next Step会描述被压缩的旧前缀，例如“讲笑话”或“42除2”；它不是新的当前用户请求。本轮实际回答没有因此串题。

以上是正式消息、shadow列表、真实压缩事务及后续回答的交叉证据；本审查没有另抓原始提供方HTTP请求正文，也不声称所有历史资料均无损保留。

## 核心对话、字段和恢复

两份29轮完整正式答案的简化追问、数学链、代号回忆均相关。晚期T25字段实际变成“小林／下午开会”，T27草稿实际变true且保留字段；T26为15、T28仍是海鸥17、T29为102。Gemma一次fill遗漏type后修正；DS处理标签身份拒读，并在后续读取目标错误后修正，均未靠controller替填。

恢复组的两次允许填写也实际达成；所有组的fixture提交计数为0，HTTP记录没有非GET请求。只证明本地普通表单，不扩大为任意站点业务验收。

- **拒绝不写**：两组T3均有正式approval/decided=rejected及拒绝回执，备注仍为“下午开会”，没有变成“明天开会”。两份正式终答都说明没有完成修改，没有谎称写入；下一题7＋8正常答15。
- **实际输出后Stop**：两组点击时running=true，Stop可见且未禁用，已有20／13个可见字符。官方终态均为aborted、reason.kind=user，随后idle；对应agent流callerAborted=true。不是未命中，也不是test-driver超时强停。被主动中断的长文不要求全文显示或正常完成。
- **停止后数学**：两组正式答案均为9×9＝81且completed；Gemma显示命中，DS显示延迟如下。
- **UI撤销共享**：真实点击remove-single后，单页与汇总共享UI隐藏；之后两题的正式receipt均status=not-shared、sources=0、shared=false、pageRead=false。两组在此条件下仍能解释缓存、从同SID历史回忆海鸥17。撤销当前页面不等于清除已交付历史。

两组仍有附加内容质量限制：例如Gemma照片建议自发加“90%”比例且无证据，普通说明仍出现LaTeX箭头；本审计的核心正确不等于这些额外知识已逐句验收。

## DS恢复T6：已锁定边界，根因未定

T6正式assistant/message seq109是“9乘9等于81。”，随后completed；没有数学错误或权限拒绝。controller从结束后99ms开始取样，直到结束后5091ms的所有样本都是0字符，且没有turn6可见节点；因此renderProof=false、该组controller退出1是真实记录。

后续最终UI中turn6有正确12字，turn5也已显示1957字中断长文。故它不是已证实的永久丢失；也不能把后来的出现回填成原窗口内通过。测试一直使用同一turn选择器，后续能找到目标，目前没有证据把这项归为driver选择器错误。

只读冻结源码后，当前可证伪的机制如下：

| 候选解释 | 支持 | 限制／反证 |
| --- | --- | --- |
| 同owner旧stream batch挡住新订阅 | client/http-transport.ts:186—240拍固定batch后await，新subscribe在reading=true不会唤醒旧请求 | server/transport.ts:34、493—535的空闲read上限是**1000ms**；5000是client超时。单个健康旧poll不能独自解释超5秒 |
| 后台headless panel影响rAF | MCP切到表单可能使辅助HTTP panel在后台；本次未记录visibility | app.ts:1244—1254在收到正式turn/end时同步render，不能先认定只是rAF；也可能是eventSource尚未收到终态和新轮事实 |
| 长文停止后的交付／渲染积压 | 旧长文当时只显示少量字符，后来补齐；短答案同时晚出现 | 现存记录没有对齐bridge请求ID、响应、Client收事实和render时刻，仍不足以确定是哪段队列 |

现有http-transport.test.ts:274的slow／fast案例直接调用server read(slow,fast)，没有覆盖client已经pending旧batch时新fast订阅的时间窗口。这是覆盖缺口，不是该根因已被证实。

下一步若继续诊断，应关联bridge读批次与请求／响应时刻、Client eventSource收事实、schedule/render时刻以及panel visibility。当前不改源码、不延长门槛把原失败涂绿，也不把尚未确定的机制包装成已完成修复。该显示时延是本阶段保留项；冷启动、Native Actor及无限长对话能力仍未由这些样本验收。

## 同条件 DS 重复样本 mt-dsr2（独立补记）

已读取 cases/journals、controller-exit 与 Native exit：同一 SID `session-fe1638db-32a1-4728-8b31-d8162126580e`，7 个正常问题正式 completed 且完整 DOM 吻合；另 1 个在真实可见 15 字、running=true 时点击 Stop，正式 reason=user。拒绝修改后备注仍“下午开会”，全程提交 0；真实 UI 取消共享后，后两问 receipt 均 not-shared、sources0、shared=false、pageRead/pageActions=false。controller 与 Native 均自然 exit0，runtimeUnchanged=true。普通数学答偶尔附旧操作说明属于冗余，未发生误拒、静默或继续执行旧操作；缓存科普中的简化不作为全内容权威验收。

T6 正式 end `1795709067633`，首个完整 UI 观察 `1795709067789`，间隔 **156 ms**，visibility=visible、focused=true。该样本未重现 dsr1 原有 5091 ms 窗口内无节点问题；原失败和未知根因完整保留。

被动网络按 request ID 独立关联：43804 ms 的请求跨度里，`/bridge/stream/read` 2720 次，记录到 2719 个 response/end，均 HTTP200，另 1 次在采集末尾没有 response；read end 最大 1022 ms。16 个 canceled=true 实际为 `/bridge/stream/open` 8 次和 `/bridge/stream/cancel` 8 次，耗时 3–15 ms，**没有 read canceled 记录**。未采请求/回包正文，所以不能指认是哪条逻辑流或正式答案在哪一包交付。高频 read 可作后续性能观测线索，目前没有同条件红例支持直接改代码。
