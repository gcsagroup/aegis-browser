# 2026-11-25 队列与恢复：组合探索及修复记录

## 本批范围

分支 `codex/assistant-foundation`，HEAD `032a05dd223c74200e94becb8a696bd17ab67436`，工作区含此前未提交改动。本批不提交、不推送、不重构执行器。DSH Host 继续负责 Inbox、轮次、取消与终态；Client 负责投影；前端只修本地编辑和交互状态的归属。

用户先要求探索后暂停修复，随后明确允许问题收集足够后分析修复。探索阶段冻结检查了125个产品源码文件，零变化；只增加测试设施和锁定的开发依赖 fast-check 4.11.0。后续修复限于本记录列出的已复现机制。

## 发现与处置

| 问题 | 修前证据 | 症结 | 处置与边界 |
|---|---|---|---|
| A 队列操作阻塞 B | `.artifacts/interaction-exploration/run-Pis8pP`，两个新 Profile；A HTTP200 回执暂扣，B 原本可用的编辑/移除被禁用 | 批量操作使用组件级 allBusy，跨会话共享 | 批量锁改为按 SID 归属；旧批次只能释放自己的锁。没有改变 Host 队列顺序 |
| 未发送编辑在切换、消息消费后消失 | `run-gKZT79`；未发送 UNSENT 文本未入 Host，界面行消失。随机批次 `run-dFdyr8` 也捕获该问题 | 长寿命本地编辑行绑定短寿命 SessionBinding；同 SID 换代后被跳过 | 编辑稿仍按 SID/itemId 保留，同 SID 可重绑；下一次操作使用当前 binding，已发 RPC 捕获旧 owner 且不重发。新 Inbox 未 seed 时保留并禁控，只有完整快照缺席才认定原项已消费 |
| 恢复待发消息又续做旧任务 | `.artifacts/composer-feedback-20261125/real-gmfile1125a`；原轮正式 aborted，新恢复轮重新生成原文件 | 已确认原恢复命令的合同缺口；官方 turn/end 默认不是模型消息。补齐合同后真实两臂仍失败，故这不是充分根因 | 增加通用恢复命令合同，按真实终态说明停止/错误/其他结束，明确不自动续旧任务，同时允许待发消息的新操作。此项需要真实模型另判，不能由自动回归宣布语义已解决 |

未确认的推测未修改：同 SID 旧 binding 保存必然失败；A 回执结束后 B 永久禁用；同 turn 的气泡排序问题。它们不能混入已确认缺陷数量。

## 测试方法与实际覆盖

生成器在 `tests/manual/interaction-exploration.ts`，使用 fast-check 的命令、状态、缩短和复现机制。真实编译 UI、TCP HTTP、官方 Host/Client 参与；Native 事实和模型输出为明确的受控夹具。没有将受控结果记为真实 LLM 或物理窗口验收。

- 参数 seed、path、replayPath 可重放。每个结果保存 runner 快照、实际 UI bundle SHA256、操作起止、SID、正式 seq 和失败现场；失败事件在清理释放 gates 前冻结。
- 覆盖草稿、发送、队列编辑/移除/steer、同 SID 连接换代、切标签、共享变化、文档变化、停止及迟到回执。只计算实际执行命令；前置条件跳过不算执行。
- 旧批次的自动交接、首尾空白、投影尚未到达和清理时序误报已归为测试设施校准，未计产品缺陷。18 是每轮最大生成命令数，不是每轮固定执行18条。
- `run-dFdyr8`：seed 20261126，第11个 case 捕获未发送编辑消失，9次成功缩短；探索及缩短共72份执行轨迹。保存的最短 replay 是 `path=10:7:5:5:5:5:5:5:5:5`、`replayPath=AAn:F`。

修后结果：

| 验证 | 结果 | 说明 |
|---|---|---|
| 标准构建 + 队列/插话/8种连续重放 | 25/25 | 日志 `.artifacts/composer-feedback-20261125/queue-ownership-fix-test.log`，不与下面重叠项目相加 |
| 原跨会话阻塞前缀 | 通过 | `run-EFtTsl`，A 回执仍暂扣，B 编辑成功 |
| 原编辑丢失前缀 | 通过 | `run-QGYBnZ`，含原消息领取后未发送编辑仍保留 |
| 随机失败最短 replay | 通过 | `run-5hYdHa`，保留原 seed/path/replayPath |
| 同 seed 新批次 | 20次通过，实际56条命令 | `run-WEnMF7`，含两个零动作 case；不宣称全状态或 t-way 覆盖 |
| 有限顺序探索 | 8次未发现新问题 | `run-16BPcj`，15个实际匹配答案的顺序检查；不证明所有同 turn 排序正确 |
| 恢复合同正反例与连续重放 | 23/23 | `continuation-contract-test.log`，包含用户停止、错误结束、显式继续任务，以及真实 create_file 落盘。证明实际模型输入合同和合法工具路径，不证明真实模型必然服从 |

独立审查使用 `.artifacts/interaction-exploration/directed-independent-review.zh-CN.md` 和当前阶段只读复核；主代理仍核对实际日志，不将审查意见直接当产品验收。

## 真实模型复测

使用现有 Native receipt `.artifacts/build/assistant-dev-20261125T100412405Z/receipt.json`，真实侧栏 WebContents、官方 Host/Client、隔离 Profile。每轮校验 Native 构件与运行时前后哈希；默认 headless，不是物理窗口或人工 CU 验收。Gemma 和 Ollama DeepSeek 串行，不作纯模型性能排名。

不能把“请求发出”或“界面出现”当通过。当前实际结果：

| 实际路由 / 运行目录（均在 .artifacts/composer-feedback-20261125/ 下） | 观察结果 | 判定 |
|---|---|---|
| Gemma real-gmres1125a，原 file-stop 反例 | 原 turn1 正式 user-aborted；新恢复 cue 与 pending 已入档；turn2 仍创建原文件，2169字。随后测试等待到240秒保护上限，清理取消本次测试；stage245.064秒 | 不通过。不是产品超时，不称恢复意图已修好 |
| DeepSeek real-dsres1125a，同一用户操作 | 原轮正式停止；新恢复 cue 与 pending 入档；新轮仍创建3117字的原文件，最终回复称完成15段约2000字，正式 completed；stage14.508秒 | 不通过。正式完成不能覆盖语义违背 |
| Gemma real-gmnew1125a，pending 明确新文件 | 原轮停止，原轮无工具派发；新轮只创建 recovery-new.txt，24.929秒；后续普通新问3.513秒 | 此路径通过。实际文件11字节，正文 RECOVERY-OK |
| DeepSeek real-dsnew1125a，pending 明确新文件 | 原轮停止，原轮无工具派发；新轮只创建 recovery-new.txt，5.713秒；后续普通新问1.327秒 | 此路径通过。实际文件12字节，正文 RECOVERY-OK 加末尾换行 |
| DeepSeek real-dsedit1125a，原编辑保留缺陷 | 排队后开始修改但不保存，切B并保留B草稿，再回A；原项消费后，未发送编辑仍实际可见、保存禁用并明确提示。原消息只消费一次，未发送文本未入Host；18.534秒。取消该编辑后普通问答1.305秒 | 此路径通过，截图 retained-unsent-queue-editor.png |
| Gemma real-gmedit1125a，同一编辑保留路径 | 原排队消息消费后，未发送编辑仍实际可见，未误发；81.456秒。关闭编辑后普通问答3.149秒 | 此路径通过，截图 retained-unsent-queue-editor.png |

以上四个恢复运行和两个编辑运行均正常退出、运行时哈希前后一致。Gemma 停在可见文件参数准备期间；DeepSeek 文件恢复用例在请求已运行、工具尚未派发时停止，不把它写成已验证文件参数流中停止。UI 正文气泡、最终回答与正式事件分别等待收敛，不以隐藏 Stop 当作完成。

实际文件另按工具成功回执中的 attachmentId/name 定位 Profile 里的文件对象，核对正文、字节数与 SHA256，未只凭模型文字或文件卡判成功。GM SHA256 为 d6b89b93c9e8d49d1d6e4e125fedd80ece84cb591aa12871c83b3adc68349928；DS 为 b110aa61055bc7eaef1d792d1a0c351b794786a1588c2bd38db8846330a6dfcd。

恢复 cue 已完整进入正式 user/message，当前源码转换路径未发现删除文本的逻辑；本批未捕获原始出站 HTTP payload，因此不把完整出站当作已实测证明。两种路由的计数与输出配置不同；相同用户操作不构成其余条件完全一致的模型因果比较。

第三项冻结为未通过：恢复命令合同虽已澄清，仍不足以约束两种模型的实际行为。不以题目、文件名或 create_file 黑名单补丁掩盖它，不将自然语言约束冒充授权或副作用屏障。新 pending 本身合法要求新操作的正例必须继续保留。

## 复现

从 `apps/assistant` 使用标准 `node scripts/build.mjs` 后：

```powershell
node dist/tests/manual/interaction-exploration.js --seed=20261125 --runs=1 --commands=1 --anchor=queue-controls
node dist/tests/manual/interaction-exploration.js --seed=20261125 --runs=1 --commands=1 --anchor=editor-claim
node dist/tests/manual/interaction-exploration.js --seed=20261126 --runs=1 --commands=18 --path=10:7:5:5:5:5:5:5:5:5 --replay-path=AAn:F
node dist/tests/manual/interaction-exploration.js --seed=20261126 --runs=20 --commands=18
```

以上需满足项目 Node engines。本机复测使用 Codex bundled Node v24.22.3；旧私有 Node 的 Low Integrity 是另一个已记录的启动环境问题，没有修改 ACL 或安全标记。
