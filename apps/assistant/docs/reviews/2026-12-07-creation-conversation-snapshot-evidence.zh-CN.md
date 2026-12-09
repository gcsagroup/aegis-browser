# 阶段 1b.2a：Native 创建时窗口选择快照

结论：纯 Native 创建事实前置已完成限定实现、独立审查、标准编译、20 项原生合同回归与实际 mutation 验证。新快照尚未交给 JS 消费，不能据此宣称普通新标签已经不再创建会话或已经自动加入所选聊天。

## 输入、输出与边界

真实创建入口接收实际 BrowserWindowInterface；现有 CreationScope 在创建开始前同步冻结这个窗口的选择副本。快照只显式交给该次确实创建的页面，不通过全局 creation_depth/隐式栈传给嵌套操作。

SID 事实仍只属于 Broker 的已有 WindowContext。tab_data 复用 Chromium CallbackListSubscription 查询：broker 同步按实际同 Profile、活普通窗口和 existing context 回答；全局只保存订阅，不保存 SID、不创建 Runtime/context/聊天。0 个回答、多于一个回答、非法值均无可靠快照；恰好一个空串表示确认尚无选择；恰好一个合法值表示确认的 SID。析构时 weak 失效与订阅解绑。

Creation 使用独立 optional<string> conversation_snapshot，不改旧 opener/task 的 source_session_id、source_kind。此字段暂不进入 catalog、restore extra_data、TS 或提示词；直接复用旧字段会立即触发旧 ensure 自动绑定/共享，新增 sourceKind 也会被现严格解析拒绝，因此没有这样偷换语义。

目前接入已有明确 NewTab、Duplicate、书签创建 Scope 和 user-gesture Capture。脚本 Capture 不取用户选择；任务保持原 SID/RID，不借外层用户 Scope。地址栏/右键新标签等其他入口仍留后续，未知不会凭晚期窗口选择冒充创建时归属。

同 Native tab 的 discard 复制整份 Creation；History/Restore 依原有逻辑重置快照。不会从相同 URL 或旧 restore 记录恢复新授权。

## 理论与源码依据

本机固定 Chromium 基线 ffd9db13ba93b51821dc2a42d38c5681b7ea7b9b：base/callback_list.h 的订阅支持自动撤销及通知期间撤销，不能在通知中销毁列表；实现使用进程期 NoDestructor 列表，不在通知中清空。ui/base/unowned_user_data/README.md 将 feature 的检索与所有权分开，但要求注册不比实际 host 活得久；本阶段复用已有订阅，避免另加窗口 feature 生命周期。tab_data 独立 source_set 只有 base/content/tabs 依赖，没有向 impl/Runtime 建循环依赖。

这些库机制支持生命周期实现；具体会话规则来自本项目已审 ADR-030，不把它写成 Chrome/Muse 规定的标准行为。

## 验证与独立审查

- 标准构建 receipt `.artifacts/build/assistant-dev-20261206T170742362Z/receipt.json`，built。
- `creation-snapshot-native.log` 实际 **20/20**；其中 4 项新增用例覆盖已选 A/物理 B、已知空选择、创建后选择变化仍冻结、嵌套两窗口与无参 Scope、真实 NewTab/Duplicate、catalog 不增加字段、0/多/非法/无痕/销毁订阅、discard/History/Restore，以及任务原 SID/RID。
- 新字段暂无 UI 行为，因此没有将这些 Native 元信息测试冒充真实用户新共享验收。书签/普通链接 Navigate 中切 SID、其余入口与现代消费者联调仍须补。
- 独立审查发现测试误用匿名 namespace 的三参数 DuplicateTabAt；改为公开二参数入口后才构建，没有修改产品 API 来迁就测试。

按 review skill 做真实 Native mutation：只反转 CaptureConversation 校验中的一个 empty 条件，仍沿标准脚本编译。定向用例在 `empty.has_value()` 正确失败，非清理失败或零匹配。随后逐字节恢复 canonical 源码，前后 SHA256 一致，再标准构建并实际重跑恢复的四例 **4/4**。

`creation-snapshot-mutation.json` 状态 `MUTANT_REJECTED_AND_EXACT_SOURCE_RESTORED`；源码备份、mutant 测试失败日志与两份构建回执均保留。最终恢复 receipt `.artifacts/build/assistant-dev-20261206T171741993Z/receipt.json`。恢复后的测试 exe SHA 与初始 20 项通过的 exe 相同，全部 9 个产品产物内容 SHA 零差异（时间属性可不同），见 `creation-snapshot-restored-binary-proof.json`。因此没有重复跑相同 bits 的全 20 项；恢复四例确实执行。独立审查者另外直接重算了源码与两个 receipt 的哈希。

本阶段不新增真实模型请求、不下载模型、不打开普通预览或打包。相关 1b.1 的最新真实侧栏六轮/25整窗截图与 JS组合95项在各自证据文档，不叠加成新的测试数字。

## 下一步

先审查首次/显式新聊共用的 Native seed CAS 和 pending 创建意图，再启用现代快照版本及停止按页 create；当前旧 ensure 仍未改。空 view 并发、取消/失 ACK、实际返回 SID、当前页截图、撤销与历史规则均须先定义。

已核对现安装 DSH 0.2.2-rc.1 的 named create，并以隔离官方 Host 实验验证：它只提供有条件的 blank 复用，不是永久幂等。详见同目录 `2026-12-07-dsh-named-session-seed-research.zh-CN.md`。下一步不自建永久创建 ledger，不放宽通用 UI session/create 的空 request 边界。
