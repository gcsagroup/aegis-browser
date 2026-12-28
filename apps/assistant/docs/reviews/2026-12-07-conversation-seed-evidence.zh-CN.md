# Native 新聊天种子：限定验证记录

本阶段只完成 Native 提交基础；没有在 surface/open 宣告新能力，没有启用 UI/Node 的新聊天消费路径。不能把本记录当成“普通新标签不再创建多余聊天”或真实侧栏验收。

## 修改与事实归属

- 原 context/conversation-view 增加受限 seed 操作；旧 state/select 不接收新字段。可信 Host 适配器未来必须核验实际正式 SID，Native 负责原 Surface/window epoch、冻结当前页、权限和实际提交。
- 新 Y 只关联仍匹配的冻结页；源切走、关闭、导航、foreign/未知 sourceId 时选 Y 但写空 grant，seededTabId=null。空 grant 也是一次提交事实，旧回执/重试不能复活共享。
- A 的 grants、shared、physical binding 和 Actor 所有权不迁移。已有 Y 关联、满额、活请求或物理 owner 在提交前拒绝，拒绝不主动 End。
- 小 CommitSharedMetadata 同步写事实，延迟弱通知；旧 SetShared 复用并立即通知。窗口 SID、所有 Surface epoch、Y grant 和 metadata 均先完成，再 Changed/退休冻结旧 epoch/最终 metadata 通知。

理论与实现核对见 [窄合同](2026-12-07-conversation-seed-contract.zh-CN.md) 和 [独立审查](2026-12-07-conversation-seed-contract-review.zh-CN.md)。DSH 正式创建单独沿官方能力处理，本阶段没有复制其 blank/session/writer 规则。

## 已执行红绿资格

- 标准红构建 receipt：`.artifacts/build/assistant-dev-20261206T174314654Z/receipt.json`，status=built。最初四个新增 Native 用例真实运行 **0/4**：旧实现不认识 seed，实际返回 protocol-error、未产生 seededTabId；不是未匹配到测试或编译失败。
- 标准绿构建 receipt：`.artifacts/build/assistant-dev-20261206T175150564Z/receipt.json`，status=built。日志 `conversation-seed-green-native.log` 实际 **27/27**，退出 0。包括原 20 个窗口/只读引用/创建快照资格与 7 个 seed 用例；没有真实模型调用。
- 前四红测之后才补入的三例不伪称经过旧版红测；green 时它们包括早订阅重入/Broker 销毁、HTML reference-read、foreign/关闭源。

| seed 用例 | 本次实际验证 |
| --- | --- |
| 保留 A、原子发布 | A/page-B 共享保留、Y 仅当前页；所有同窗 Surface epoch 更新；metadata 通知时 catalog 已升版；NTP 不继承 CU 授权 |
| 源切换/导航 | 创建等待期间切页、about:blank 导航只得空种子，不补新页；已用 Y 不能再次 seed |
| busy/旧戳/已有 SID | Source 和 View 活租约均拒绝并保留原 token；end 后可以提交；旧戳、已取消共享 Y、physical binding 冲突、额外 URL 字段均拒绝 |
| 单页 shared 满64 | 拒绝而不驱逐旧资料；无源 seed 不受无关满额页影响 |
| 早于 Broker 的 metadata 订阅 | 真正先订阅再插入；通知见新版 SID/metadata/catalog，新 Y lease 在通知中创建且返回后仍活；下一次 seed busy；结束后另一通知销毁 Broker 不崩溃 |
| HTML | 真正 TabDocument→seed grant→reference-scope→reference-read 读到 EXACT-SEED-REFERENCE；切回 A，原 grant revision 未改变 |
| foreign/关闭源 | 他窗 sourceId 不获共享；关闭冻结页后不给替代页共享 |

## 反向验证及补强运行：已执行

按 code-review-and-quality 要求，`conversation-seed-mutation.ps1` 真正将新增 sourceStamp 比较从 == 改成 !=，只用标准构建入口。定向用例在 `seeded.FindString("seededTabId")` 准确失败；随后 finally 逐字节恢复 canonical broker.cc，SHA 与备份一致。最终 JSON 为 `MUTANT_REJECTED_AND_EXACT_SOURCE_RESTORED`，mutant exit=1、预期断言命中、恢复后 exit=0。

恢复构建 receipt `assistant-dev-20261206T180156600Z` 实际完整 **27/27**，包括增强 HTML 的同 URL 新文档与无 navigation lease 的物理 owner：busy 后原 action-begin 仍 accepted，等待 action-end 的 inputStopped=true 后 seed 才成功。

审查追加的同 URL metadata 负断言晚于这次同步；因此另走标准构建 `assistant-dev-20261206T180630681Z`，实际只补跑该 HTML 用例 **1/1、exit=0**，没有把仅源码有该行当已跑，也没有重复刷整组数量。`conversation-seed-qualified-proof.json` 对比全部 **9 个产品 artifact**，与初始 27 绿构建内容 SHA 无差异；canonical 与同步的 include 文件 SHA 相同，broker 原始字节恢复相同。测试二进制因新增断言变化，记录为新资格；27/27＋补强1例不相加成28个独立案例。

据此将 Native seed 基础限定完成。最终可用标准 receipt 为 `assistant-dev-20261206T180630681Z`；**不能启动 mutant receipt 175811864Z**。本阶段无 Key、无真实模型、无侧栏验收，下一步仍是消费/初始化合同。

## 保留的限制

- 本阶段没有真实侧栏/Flash 验收，没有解决 Host 首次 create promise、普通标签消费、UI fresh 按钮、重启恢复或目录/读取预算分离。
- 没有单独挂住 renderer stop ACK 来验证 stopping 中途；没有实际灌满 grants 总数64或制造两个 revision 的 int 上溢。代码门禁与当前测试覆盖分开陈述。
- 弱通知支持调用 Run 前 WebContents 已销毁、或通知中 Broker 销毁；没有宣称支持 observer 在同一 CallbackList 正在 Notify 时同步销毁该 TabData。Chromium base/callback_list.h 明确禁止其 Notify 中列表自身销毁，这是既有约束，不在本轮无证据重写整个 observer 系统。
- 原来三项间歇 AX ghost 退出清理问题，本次 27 项未复现；没有改 COM/UIA，不能据此称已根治。
