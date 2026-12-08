# Native conversation seed 合同独立审查

结论：经下列修订后，这个小阶段可以实施。只扩展既有 conversation-view 的 seed 事务，复用当前实际页证明、Grant 和分阶段元数据通知即可；不需要另一套共享库、幂等账本或任务调度器。本审查不代表后续实现已通过，也不把此前快照 Native 回归或 Host 命名创建 6/6 计为 seed 验收。

本次直接阅读 AGENTS 职责约定、seed 合同、实际 broker/TabData/旧 rebind/pins/物理 runner 和新增四个测试源；没有改产品、没有并发构建或运行 Native。

## Required：已由根代理采纳的合同修订

1. **新 SID 冲突不能漏掉 physical binding。** 旧 rebind 在 broker:4815-4819 同时检查 grant、binding 与 shared。仅检查 grant/shared 会把本窗已有但已取消共享的 Y 当新聊天重新种页。修订为本窗已有任一种关联或等于当前 SID 均拒绝。跨窗已有 Y 的消费者策略留后续，当前不把历史 select 与 fresh seed 混为一条操作。
2. **busy 不能只看 ViewOwner 或 BrowserMutationPending。** 后者在 2213-2224 只覆盖物理 UI、部分控制阶段和 starting/rpc，并不保证 runner 已停止；要只读查看真实窗口 actions_.find 的 runner->idle，idle 包含 request/task/busy/stopping。不得调用会创建/替换 runner 的 PrepareActionRunner 来做判断。
3. **SourceBind 尚未 dispatch 的活请求也必须挡 seed。** RequestOwnerCurrent:2239-2241 对 SourceOwner 不检查 conversation stamp；NavigationOwnerCurrent:2257-2266 的物理 selection/source/binding 又被 seed 保留。因此成功 SourceBind、尚无 runner/rpc 的旧请求能在新 Y 后继续操作。根代理选择 seed 对全部有效 RequestOwnerCurrent（Source/View）统一 busy，保留 ended tombstone 不误挡；普通 select 的旧合同不变。过期 Source anchor 若请求仍活，保守等待显式 end 可接受；本审查没有证实需要为此自动终止请求或放行的永久卡死路径。
4. **容量与 revision 检查必须在提交前且针对真正目标。** permission_revision 和 catalog_revision 溢出均拒绝；只对实际匹配的 seed 页检查 shared 64。源已失效/无源不应因某个无关页满额而失败。Y 的空 grant 仍占 grants 64，达到上限可按限定拒绝，不驱逐 A 或另一个聊天。单次一个 pin 自然满足当前 kMaxSharedTabs=10，无需顺手扩容。
5. **state 读回不是永久命令回执。** ACK 丢失后看到 Y 可以确认当前选择；若已经是 Z，不能推断 Y 从未提交并重做 Y。空 grant Y 保留一次提交事实、防重复 seed；后续 pins 显式撤销也不能被 seed 重放恢复。Native/Host 重置后的恢复不在本阶段冒充已完成。

## 原子提交与通知：沿现有方式的小 helper

原 SetShared:265-278 是“写 metadata 后立即同步 Notify”，达到 64 还会驱逐旧提示；Changed:1112-1136 也不是纯版本增量，会 CheckCurrent、结束失效 runner 或取消 capture。故不能采用“先写 Window/Grant，再 Changed，最后 SetShared”的半提交顺序，也不宜只裸增 catalog revision 然后绕开现有通知链。

采纳的最小做法是仿 CommitBranchMetadata:280-314：小 `CommitSharedMetadata` 先同步写 metadata，返回仅保留弱 WebContents 的通知 closure；旧 SetShared 调用该 helper 后立即 Run，保留原有外部语义；seed 在预检 shared 容量之后使用同一 helper而不立即通知。同步提交窗口 SID、全窗 Surface epoch、Y grant 和 metadata 之后，再调用 Changed。这样任何通知顺序都只能看到全部新事实，Changed 也能在自己的回调之前发布新 catalog revision。

Changed 之后必须使用 weak/relookup；不能保留 Context/Surface/raw data 引用继续使用。metadata 通知 closure 和完整结果应预先构造，最后只运行安全 closure/局部 reply。不要在可能重入的 metadata Notify 后再按“全部 ViewOwner”清理：合法观察者可以立即用新的 Y/stamp 成功 ViewBind，新请求不是旧请求。若后续还有退休步骤，目标必须是提交前冻结的旧 Surface/stamp 或旧 binding 对象，不能扫到新 epoch。

目前普通 select 在 preview CheckCurrent 之后 Retire 全 ViewOwner 的风险此前没有被实际资格证实；WorkspacePagePreview::Complete 的回执通过 PostTask 交付，不能仅凭“可能回调”就扩大修它。seed 新增同步 metadata 通知有明确重入入口，先为该新路径建立资格并保证没有后置 RetireAll；共享公共代码若确需修改，也应由相同合格失败证明，不做无边界清理重构。

## soft-skip 与权限边界

原 view stamp/hide/Surface/context 越界仍是整次拒绝。源 descriptor 格式错误应 protocol 拒绝；格式合法但不再匹配冻结的源标签、source stamp 或 selection stamp时，允许选新 SID、写空 grant，seededTabId=null，不能用新当前页替换。

合法 descriptor 指向他窗/他 Profile/未知 tab 时，需要在实现前固定一种语义：视为未匹配而 soft-skip，或作为源越界硬拒绝，均不允许产生 foreign/shared/doc grant。它与 Surface/context 本身越界是不同输入层级，测试不能在运行后改期望。当前合同若选择 soft-skip，应明确两个窗口/当前新页均无补权。

匹配页的 HTML proof 沿 TabDocument:1706-1733 生成；NTP/PDF/错误页只建立真实 tab membership，不制造 DOM 文档。不要借旧 rebind 的 StartConversation：它会删除旧共享和换 binding；不要借 context/pins 普通容量路径：它在 5193-5209 可驱逐旧 grant，也会按运行中导航逻辑 End Actor。seed 需要的是复用事实类型和校验，不是调用具有其他语义的旧 mutation RPC。

保留 A 的 grant 内容/revision、shared/binding、任务与工作页元信息。没有正在输入的 owner 时，不能为了种 Y 主动 End A 或复制 A 的操作授权给 Y。Y 从一个新 grant 得到读取能力，CU 仍走原独立门禁。

## 实施资格与当前测试缺口

已读四个新增 seed 测试源码：基本原子通知、源切换/导航不改投新页、ViewOwner busy/旧 stamp/已存在 Y、shared 64 不驱逐与无源绕开无关页满额。它们是构建中的红测，不计通过。

根代理已接受补充以下小而必要的资格：

- 成功 SourceBind 且无 runner/rpc 时 seed busy；原 token 仍可用；exact end 后 seed 才成功。
- metadata 外部观察者在 Broker 观察者之前注册（可在真实 tab 插入之前注册、仅 seed 时 armed），确认新 SID、所有 Surface stamp、Grant/metadata 与新版 catalog 同时可见。当前测试观察者晚于 Broker，不能单独证明早订阅版本边界。
- 通知回调内成功 ViewBind 新 Y；seed 返回后该新 token 不被旧 epoch 清理误退。另一个通知销毁 broker/源页只检安全与精确结果，不伪称销毁后仍有授权。
- 实际 HTML 正例必须从 seed 后的 grant 经真正 reference scope/read 读到预期正文；现基本测试的 NTP membership 不能替代 HTML 读权资格。物理 runner 运行/取消中、跨窗/错源、same URL 新文档、fresh binding 冲突与两种 revision 满额仍按合同逐项补齐。

首次空 view 的 DSH create promise、返回不同 SID、Client/Host admission、UI 新聊按钮和真实侧栏验收继续留消费者阶段。此阶段不更改通用 create 权限，不解除旧任务/多窗口门禁，也不宣称实现了新的恢复与容量体系。

## 实际实现独立复审（标准 green 验证前）

结论：与 `.artifacts/notice-closeout-20261206/seed-baseline/` 的三份冻结源文件逐项比较后，当前没有新增 Required 产品代码缺陷，可以继续标准 Native green 构建/回归。审查者没有改 Native、没有并发构建/测试，没有把进行中的构建算成功。

### 已核对的实现边界

- seed 只扩展既有 conversation-view operation，精确接受 currentSource=null 或规定的三个标识字段；普通 state/select 的字段合同和返回值保持，seed 多出的 seededTabId 不出现在普通 state/select。没有增加 surface/open 能力、TS、UI 或新普通 create 权限。
- seed 在写入前检查当前 SID、该窗 grants、所有 tab 的 binding/shared 冲突；满 grant 64、permission/catalog revision 溢出或匹配目标 shared 64 都先拒绝。没有调用旧 pins 的逐出逻辑或旧 StartConversation。
- 有效 Source/View navigation owner 统一 busy；BrowserMutationPending 和实际窗口 map 中非 idle runner 也 busy，只读取现有 runner。未创建、替换或 End 任一物理 owner；ended tombstone 不作为 busy 依据。
- 合法但失配的 source 不借最新当前页；原 tab、selection stamp、source stamp、实际 window/Profile/插入身份必须共同匹配才种页。HTML proof 由 TabDocument 产生；否则仅有 membership。无源/soft-skip 的空 grant 防止同 Native 生命周期内重复 seed。
- CommitSharedMetadata 修改集合、返回 weak WebContents 通知；原 SetShared 复用并立即 Run，添加/删除/no-op/原有限制保持。seed 预检防止其已有 64 上限路径逐出旧聊天。
- metadata、Y grant（新 revision）、窗口 SID 和全部本窗 Surface stamp 在任何通知前完成。结果先复制；Changed 先发布 catalog 版本后才运行其回调；其后核对 weak/context 身份。退休目标是提交前冻结的 Surface+stamp，不再泛指所有 ViewOwner；最后 metadata 通知后只有局部回执，不再访问 Context/Surface/Broker。
- Seed 新增 Y 不改 A 的 grant/revision、物理 binding、旧 shared、workspace owner 或 action permission。新 Y 初始观察恢复被明确关闭，不借这一 grant 制造额外的首次读取恢复权限。

### 七项用例的实际资格

已阅读 fixture CurrentSource/Seed 与七个 ConversationSeed 测试。CurrentSource 从实际 catalog 取得 tab/navigationStamp/selectionStamp，不按 URL 构造假权限；Seed 通过同一 Native RPC 测试入口。

四项初始红日志已经实际查看，旧实现准确因不识别 seed 返回 protocol-error；不是 0 匹配。其余三项为实现期追加的通知/HTML/错源资格，不冒充已经在旧实现单独跑过的红测。

七例覆盖：保留旧 shared 与 binding、全窗 stamp、NTP 不授 CU、切页/导航 soft-skip、Source/View 活请求拒绝且旧 token 不变、exact end 后成功、旧 stamp/已有 Y/显式取消后不重 seed、目标 shared 64 不驱逐与无源、提前注册的 metadata observer、新 Y lease 在通知内建立后仍有效、通知内销毁 Broker、HTML reference scope/read，以及切回 A 的原 grant revision 保持。

HTML 用例确实经过 `reference-scope` 再 `reference-read` 获取 EXACT-SEED-REFERENCE，未以 NTP membership 代替。A 的原 grant revision 通过切回 A、重新取得只读 scope proof 对比；没有以读取新 Y 成功推断 A 一定没受损。

### 仍应准确限定的资格

- 七例中物理 owner 目前主要由 Source/View 活租约证明；没有独立“无 navigation lease、仅物理 runner active/stopping”的运行资格。grants 总数 64 与两种 revision 溢出也尚未在这七例中各自执行，只有代码预检和目标 shared64 用例；可以补现成定向资格，不为此扩大 Actor 系统重构。
- early observer 检查了新 SID/metadata/catalog 版本并建立新 Y lease；HTML grant 在另一用例中检查。若要宣称“回调内已证明 Y HTML Grant 可用”，仍需相应回调内 scope 查询，不以两例相加冒充这一时点的断言。
- weak WebContents 通知保证 Run 之前源页已销毁时跳过；Notify 执行中同步删除同一个 TabData，仍受 `base/callback_list.h:139-141` 的 CHECK(!iterating_) 限制。旧 SetShared 已有这一约束，本次不是新增回归，当前 teardown 只证明 Broker 销毁安全；不要写成任意源页同步自毁均已验证。没有发现需要为这一未证实产品路径扩改所有 observer 的理由。
- 源越界选择了 soft-skip，测试确认未向他窗或本窗最新页补权；Surface/context 越界仍沿原硬拒绝。其他 Profile 完整实例、PDF/错误页、丢 seed ACK 后 Z 的回读与真实 UI 消费仍分别按合同补证据，不能把当前七个 Native 用例当完整产品闭环。

## HTML 用例补充资格复审（新增断言运行前）

本次只读复审 `ConversationSeedGrantsOnlyTheExactHtmlReference` 新增的同 URL 导航与物理 owner 部分；没有读取临时 mutation 条件作为 canonical 产品结论，没有改 Native、构建或运行测试。此前 `conversation-seed-green-native.log` 末尾确为 27/27，属于补充断言加入前的构建；本段不把该日志算成新增行已经执行。

- **同 URL 新文档有真实资格。** `assistant_reference_browsertest.inc:169-175` 先冻结实际 CurrentSource，再真实 NavigateToURL 到同一 URL，明确断言 sourceStamp 已变，随后用旧 descriptor seed 并要求 seededTabId=null。它没有借 URL 相同推断文档身份相同。建议紧邻补一条实际 TabData 的 `shared().contains("chat-reloaded")==false`，直接核对未向当前新文档补 membership，不只检查返回字段；这是测试补强，当前没有因此认定产品缺陷。
- **无 navigation lease 的物理 owner 已独立建立。** 该用例在首次 ViewBind 之前，通过实际 HTML documents pins、task action-permission 和 action-begin 建立 page-B/seed-physical owner（192-203）；此前没有 SourceBind/ViewBind。seed 要求 busy，State 精确保持，并以同 RID、原 revision/permissionRevision 再次 action-begin accepted 检验 owner/权限仍可继续（204-207）。实际 `AssistantPageActions::Begin:289` 对 StoppedFor 明确拒绝，故这一正断言可以识别拒绝 seed 时偷偷 End 旧操作，而非仅断言收到 busy。
- **释放后的正例明确。** 测试实际等待 action-end 的 inputStopped=true，然后才要求相同候选 chat-Y seed 成功，继续执行既有 reference-scope/reference-read HTML 正例与旧 A revision 保留（208-239）。没有为过测跳过物理 owner 门禁。
- **仍未覆盖 stopping ACK 窗口。** 新段没有让 renderer stop 回复挂起，也没有在 action-end 发出而 inputStopped 尚未确认时重入 seed；它证明 active owner 与已确认释放两端，不能宣称覆盖中间 stopping 状态。`grants` 总数 64、permission_revision/catalog_revision 溢出仍没有在这七例中各自执行；原目标单页 shared64 测试与这些不同，不互相替代。以上保留为准确的未验证边界，不扩 Actor 或容量实现。

这两个补充资格可以随精确恢复后的标准构建和完整 27 项执行。其通过与实际 mutation 拒绝/恢复证明应另行记录，不追溯修改旧 green 日志含义。

## 最终证据核对：Native seed 基础限定完成

已独立读取 mutation JSON、mutant 失败日志、恢复后完整日志、最终补强日志和三份标准 receipt，并重新计算当前 canonical broker/include、同步 include 及输出目录全部九个产品 artifact 的 SHA；本审查没有运行新构建或新测试。

- `conversation-seed-mutation.json` 的条件实际为 sourceStamp `==` 改 `!=`，定向日志为 1 个真实用例失败、不是构建失败或零匹配；恢复后的 broker SHA 当前实算为 `5E7565162666D1A1CF0D58387582C288829B96E16C41FFFD3E1D557C92B80F22`，与 mutation 前备份完全一致。
- 恢复 receipt `assistant-dev-20261206T180156600Z` 为 built；`conversation-seed-restored-test.log` 实际完整 27/27、退出成功，包含同 URL 新文档与无 navigation lease 的物理 owner 增强资格。
- 最后建议的 `!shared().contains("chat-reloaded")` 已在 canonical include:176-177，不能追溯算进上次复制。随后独立标准 receipt `assistant-dev-20261206T180630681Z` 为 built，`conversation-seed-qualified-native.log` 精确匹配该 HTML 用例、1/1 通过。canonical 和同步 include 当前 SHA 同为 `F4948AE56465FC045F9A7246066E0C902D18195C5CBEC13D669E0CEB794A9B24`。
- 直接比较初始 green `175150564Z` 与最终 `180630681Z` receipt：九个产品 artifact 的内容 SHA 全相同。再对最终输出目录九项逐一实算，全部与最终 receipt 匹配；没有以 mtime 或记录文件自身代替内容身份。测试二进制新增断言属于后一次资格，不把完整 27 与补强 1 相加成 28 个独立用例。

据此允许将此 Native seed 基础小阶段限定完成，没有需要继续扩展 Native 的新增 Required。stopping ACK 中途、grants 总64、两种 revision 溢出、同一 CallbackList 自毁等已列未覆盖边界保持原限定；先前间歇 AX ghost 未复现仍不等于根治。

本阶段没有 advertised seed 能力、没有 JS/UI 初始化消费者、没有真实模型或侧栏验收。下一步初始化方案的 Required 已另列在 `2026-12-07-window-conversation-initialization-review.zh-CN.md`，不因本次 Native 通过而自动放行或宣称普通新标签已不再 mint 正式聊天。最终可用 receipt 为 `180630681Z`；mutant `175811864Z` 不得作为可用构建启动。
