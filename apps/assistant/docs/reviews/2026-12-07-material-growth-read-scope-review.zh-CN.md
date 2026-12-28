# 新增资料与旧 RID 读取：只读取证审查

本记录直接核对当前正式源码、调查文档、受控帧脚本及其结果，不修改产品、不运行 Native/模型/大测试。结论：缺陷方向成立，但“新查 proof、仅忽略总 revision”还不能放行实施；当前 targetStamp 不记录共享撤销的 ABA，且读取中断存在多个独立写点。应先取得少量真实 Native 资格，再收紧具体改动。

## 谁持有什么事实

- Node `ConversationBinding`（native-client.ts:172-187）持原 RID 的冻结 `linkedReads`、原 proof、SID/View stamp、Native lease。同 RID 的重复准备复用同一个 binding 对象，不重新取新目录扩大目标；这是原目标集合的事实源。
- Native View lease 验证真实窗口、SID、Surface stamp、RID/owner 生命周期；它不另存 Node 的 A 来源列表。`ReferenceOriginStamp` 在真正 reference-read/finish 时带 RID 核实 owner。
- Native grant 是实际共享授权，`HandleLinkedReadScope:1975-2054` 在同一浏览器 UI sequence 核实每个请求文档仍被 grant pins 纳入、真实文档一致，并把 SID grant.revision 与 TrackedTab.linked_read_stamp 放到 proof。
- `linked_read_stamp` 是 Broker 的 TrackedTab 字段，不是 TabData 的 per-SID 共享版本。TabData 只持恢复 hint；其共享变化通知不等于轮换这个 stamp。

因此旧 RID 不读 B 应优先通过真实 Client/Node 的冻结目标入口验证。不能要求 Native 直传一个当前确已授权的 B 时也按原 A 集合拒绝，然后为满足一个原本不存在的 Native 合同扩大协议。

## 首拒绝与后续独立屏障

当前 `readConversationReference:3024` 先做 `checkLinkedScope`；后者2958先发送带原 expected 的 `context/reference-scope`，然后才比较 Node sourceRevision。Native2050把当前整个 proof 与 expected 完全比较。受控 fixture native.ts:394也如此；在文档不变、grant revision 因增加 B 变化的现诊断中，这个比较已足以先拒绝，之后 Node revision 条件不必执行。受控报告未记录每次完整 request/result，因此不把源码顺序冒称真实 Native 实测首个出口。

即使后续允许从这个比较继续，仍有以下彼此独立的边界：

| 写点/检查 | 目前增加 B 的影响 |
|---|---|
| Node checkLinkedScope:2963-2966 | 检查 live本地总数加remote及整个SID sourceRevision，原A不变也拒绝 |
| Node captureLinkedRead:2975-2977 | refresh后再比较原SID sourceRevision，仍会拒绝 |
| Registry.changed:124-128 / capture:287-323 | 任一共享变化均 abort 同SID进行中读取；出口又检查整个集合及总revision |
| Native pins:5442-5445 | 进行中的 linked/reference read 只要 grant总revision不同就被主动 FinishRead(not-shared) |
| Native read入场:5550附近 | 使用旧revision直接拒绝，尚未启动提取 |
| Native FinishRead:5728-5733 | 提取期间共享总revision变化仍拒绝迟到结果 |

原 Source-bound、CU、created/retired read 分支仍有其严格合同，不能一并改掉。此阶段只研究现代 conversation-reference 的冻结只读目标。

## 阻塞问题：目前 stamp 不足以排除撤销后重加

直接核对 SyncTabs元数据订阅1229、Changed1121、TabData SetShared/CommitSharedMetadata265-286，以及 InvalidateTab1397：共享hint变化只通知 Changed；导航、discard、detach及TrackedTab重建才会轮换目标 linked_read_stamp。pins 提交新grant及quiet metadata的5345-5450也没有按目标撤销轮换stamp。

因此 A在同一真实文档上取消后又重加，current proof 的 document/targetStamp可能与原A完全一致，只有 grant.revision 改变。若拿原目标集合查询不带 expected 的当前 proof，再仅接受新revision，就会把纯新增B与A撤销后重加混同；这是必须先解决的机制问题，不能靠“当前仍共享”自证没有经历撤销。

最小可考察方向是复用已有 TrackedTab stamp，在原授权目标真正撤销/身份失效时轮换，而不是新建一份来源授权主库。但这个stamp还被CurrentSource/CU使用，且是tab级不是SID级；另一个SID撤销可能导致更广的保守失效。它尚未有实际资格，不能在此审查直接决定修改。先真实记录 A→A/B 和 A→无A→A 的 stamp/文档/revision，确认现有机制差异。

## 可复用的窄方向及并发约束

现成 `reference-scope` 可针对 binding原A集合查询当前只读 proof，不改pins、不预读正文、不产生新聊天。但该 scope 查询为允许pre-bind使用，调用 ReferenceOriginStamp 时未带RID；它本身不证明旧Native lease仍活。真正 reference-read 入场及结果出口的 RID检查、Node binding对象/lease前后检查必须保留。

若后续真实资格证明可以沿用该接口，每次读取宜在局部冻结当次新proof与旧目标identity/stamp，而不是把迟到结果写回 `binding.linkedProof` 或重写冻结sourceRevision。两个并发读取/重复准备得到不同revision的回执可以乱序；晚旧proof不能覆盖新核验、更不能使原已撤销binding恢复。原binding对象、SID/view stamp、owner lease和原目标集合始终不变；未知/取消不触发动作重放。

还有一个冻结预算变体需保留：原8个本地+2个remote已达10，后来本地增1至9仍在本地共享上限内，但checkLinkedScope当前按live本地9+remote2得到11而拒绝。要保证旧RID仍只读原10，不能继续用新目录总数作为该RID读取预算；应在窄方案中明确预算依旧取绑定时冻结集合。此处不修改共享上限或扩容目录。

## 建议最小取证资格

1. 真实 Native 初始A文档、ViewOwner lease、原proof与成功正文读取；仅加B后对比旧expected拒绝、新查原A proof的stamp/revision、原lease是否仍活，精确标记首拒绝层。保持原Source-bound负例。
2. 同一真实文档A撤销后重加，记录stamp是否保持、旧expected拒绝与“仅忽略revision”候选会如何误接纳；另取同URL新document/导航、切聊天及lease end负例。这里只记录，不先放宽校验。
3. 原A读取提取进行中增加B，分别确认pins主动退休、Native finish以及Node Registry取消的实际先后；以明确待决门/回调建立准确资格，不能靠调sleep偶然撞到。
4. Native证明之后再补Node并发旧proof迟到/撤销与读取迟到、原RID不得读新B、下一RID能读A/B、混合冻结10上限变体。只读结果可重新观察，不由此给模型固定流程或重放已执行动作。

本记录未签修复实现通过，也不把此前私有Actor增长保活的真实free22证据当成读取proof连续有效。A/B引用分发、自动新标签共享、目录扩容和最终综合仍分开记录。

## 新增三项真实 Native 取证用例的源码资格

已直接读取新 `assistant_material_read_scope_browsertest.inc`、基类的 Rpc/ViewBind 与标准入口映射；未修改/运行正在构建的 Native。用例真实加载 localhost A/B，B预先后台存在，A真实Native文档、原View stamp和RID固定；共享变化走真实 manual v1 pins，没有写grant/造文档/Node或模型。未要求 Native 直传合法B也按A冻结集合拒绝，未扩大原有 Native 合同。

纯增例先以原proof读取实际A正文，再真实pins A→A/B记录前后proof；ABA例同时记录新增与撤销重加的document/stamp/revision，保持撤销、旧proof与旧read拒绝并用新proof再读A。两个正文断言还排除B正文混入。待实际执行后必须按具体失败出口归因；不能将setup/协议错误当纯增失败。

pending例直接 HandleRequest 发起实际 renderer read，并在 Pins 前明确要求 future尚未ready。基类 Rpc 是同步调用 HandleRequest，只有回执未到才RunLoop等待，因此当前pins资格不靠sleep或先排队另一个任务。若原read同步被拒、未真正进入待决，前置ASSERT应失败并单独列非资格；不能把它当“增加B导致读取被拒”。若实际走到pins的旧linked retirement再拒，才是所需准确红。

一处合同应保持开放：纯增例要求旧expected及旧revision继续被Native直接接受，比“产品同RID继续读取原A”更强。可以用它取得旧proof首拒绝的准确原生证据，但不能反过来强迫最终实现采用该合同；Node沿原集合查询fresh proof也可能完成用户行为，而Native仍严格拒绝旧expected。最终选每pin代际还是原接口重核，须结合真实矩阵和待决出口再审，不能由新测试先行决定协议。当前未发现阻塞这轮取证的源码问题，尚无Native执行结果。

## 真 Native 矩阵已核：两个准确失败，一个防撤销基线通过

已读取 qualified receipt004921730Z、原始log/summary与proof，并现场重算测试EXE SHA256为 `A4F4D591510AC2845E7B998AC3345BF009FF5C35CC8D739A3D807C6C6D011E49`，与标准receipt一致。三项各一次：纯增原proof scope在stale-document处FAILURE，pending前置未ready实际通过、加B后回not-shared准确FAILURE；撤销/重加旧proof仍拒绝的基线SUCCESS。前一个004536883Z编译失败没有执行，不混算产品红。

原始矩阵确认：纯增A document、targetStamp与View stamp均相同，grant revision由4到5；撤销重加后revision7而同一A document/targetStamp仍相同。先前只是源码推导的ABA缺口现在有真实Native事实支持；尚未修改读取权限。

## v3 候选方向审查

候选改为：保持expected完整proof及入场整grant revision严格；Node每次仅对原绑定集合取得局部fresh proof、与原授权目标composite stamp比较，不写回binding；Native既有Grant内为每pin保留有界授权代际，reference stamp由原TrackedTab文档stamp与此代际形成opaque组合。纯增B保留A代际，撤销/淘汰后重加A换代际，不轮换全局TrackedTab stamp；仅v3 reference进行中结果允许无关集合增长。方向可行，不需新增RPC、共享主库或历史ledger，可按Native与Node消费者再拆小步，但以下是实施必须满足的约束。

### Grant 写入口完整性

不能只处理context/pins的5404赋值。直接核对当前所有入口：

- 新会话seed4301/4325、branch4945/4975与rebind4998/5009均构造新Grant；新SID的每pin必须fresh，不能跨SID搬旧代际。
- 同SID pins5175构造next时，仅old.pins仍包含的原边可保留代际。same/no-op及已提交manual重试保持原代际，不因请求版本变化误退旧读取。
- detach/close1257/1272与旧rebind5004直接erase pins，也要移除对应代际；map键集合应与pins完全一致，避免存已关闭页面历史或今后恢复时复用旧边。
- 64grant eviction5398、整个context/Reset自然丢弃全部代际；重新建立grant时fresh。空grant无pin、无可读doc的pin同样按membership有明确代际，不能在scope/read查询时懒生成。
- InvalidateTab1445擦除doc但仍共享跟随tab；现全局TrackedTab stamp已轮换，组合后必须仍使旧document/同URL导航失效。不要用新增perpin代际替代或抑制原导航/CU失效。

代际须在现quiet grant发布点完整赋好，之后才外调；查询proof无写入。代际只属于已有Grant，大小受pins上限约束，不另记已撤销历史。

### 版本与并发边界

- Node仅精确origin Surface.referenceReadVersion===3且ConversationBinding启用新行为；1/2、Source-bound、read-linked、CU及Registry默认capture保留严格合同，未来4不可通过>=比较误开。local refs的2/3选择也应显式列举。
- Native现Surface并无下行版本ACK；新Native统一广告3时，其reference路径即v3。所谓“旧1/2仍严格”是新Node接旧Native/旧legacy接口的保证，不能冒称同一个新Native已经协商了两种版本。旧Host遇未知3应禁用该能力，不可静默降为宽松路径。
- 普通catalog/currentSource/Action的stamp仍是原TrackedTab stamp，仅reference只读proof使用composite，避免某SID撤销影响另一SID或CU；实际应用须有不同SID/原CU不变负例。
- 每次读取的fresh proof、原目标比较与最终复查都用局部对象；晚旧proof不能覆写binding或“更新”已取消promise。首尾保留同binding对象、SID/View stamp、Native lease有效性和原全目标集合检查。
- Native read入场继续整rev意味着fresh-proof→read之间恰好再次增B仍可能明确refused；这是新一次只读操作可重新观察的竞争窗口，不能承诺“任何新增均绝不失败”，也不能把它解释为RID永久损坏或自动重放动作。
- Registry粒度capture必须是显式v3模式，不能因传入target就改变行为，因为legacy readPage同样传target。本地用户已取消A、Native ACK待决时，local membership/目标取消仍立即阻止读取，不能用Native尚未撤销的fresh proof绕过用户手势。原默认整scope取消不动。
- 读取预算仍取原binding冻结最多10页；原8local+2remote后来local增1不应将原RID预算变11。新增B没有进入原read set，也不会据目录重建binding。

### 后续测试的准确计数

把纯增test1改为“旧expected仍拒＋fresh原A同RID可读”后，它是当前代码已应通过的正确合同基线；原scope红保留为首拒绝诊断，不能声称同一红断言由产品修绿。应另加ABA的fresh composite stamp必须变化的准确红，以及保持pending原断言不变。Node原症状仍是旧RID加B后A可继续，必须保留同一行为红绿与旧RID拒B/下一RID可读A+B；不以调整较强Native候选断言掩盖产品问题。

上述约束可以在小范围内实现；本记录只放行该方向，尚未审具体实现或签v3通过。优先完成Native代际/待决读保护，再接Node显式v3消费者，最后做真实侧栏，不启动普通新标签自动共享。

### 具体 v3 小阶段合同复审通过

已直接读取 `2026-12-07-material-reference-v3-plan.zh-CN.md`。该具体方案已将上述约束落实为Native代际/pending先行、Node消费者后接，不扩大自动共享/容量/CU；原先ABA阻塞已由Grant内per-pin代际正面解决，而不是忽略总版本。无新增架构阻塞，可进入限定Native实现，之后再读实际diff与真实资格。

两个实现点不能由helper隐式放宽：`PreserveReferenceStampsFrom` 只能在同SID pins更新中使用，不能对branch/rebind/seed搬旧SID的代际；这些新授权必须fresh。pending及finish应以linked_origin的view_stamp非空精确区分conversation-reference，不能只判断linked_origin存在而改变旧read-linked。其余full revision入场、旧expected拒绝、实际lease前后检查、默认Registry严格行为均已在方案保留。

正确合同基线与原较强诊断红分别计数、ABA新增准确红及pending旧断言保持的验证安排也合格。不需要再为本小阶段增加新RPC或重做整体权限架构；本次仍只是实施前放行，不是产品完成终签。

## Native 实际实现首轮独立审查

已直接读取 `material-v3-broker.diff`、完整当前Broker的构造/撤销/读入场/finish调用链与七项新增Native用例，未改构建输入或执行Native。新准确合同红010239560Z日志实际为一个正确fresh-proof基线SUCCESS、ABA新增stamp不等断言FAILURE、原pending实际not-shared断言FAILURE，各一次；不同于最初较强旧expected合同的三例，未混算。

实际AddPin/RemovePin维护pins、documents与授权代际，四个Grant构造及detach/close/旧rebind删除均已接入；只同SID pins发布前调用PreserveReferenceStampsFrom，seed/branch/rebind不继承。same/no-op回旧Grant，查询ReferenceStamp为const只读、缺失返回空，不懒建代际。所有现存pins直接增删入口已核对，未见残留旁路。

reference scope和read入场使用组合stamp，legacy read-linked仍用原TrackedTab值。pending和finish以view_stamp非空精确识别reference才允许整grant revision改变；未扩大到所有linked读取。实际read入场的整revision检查、ReferenceOriginStamp的真实window/Profile/Surface/SID/stamp/Native owner lease以及finish的原WeakDocument/物理tab检查均保留。当前未见新增UB或跨SID/CUstamp副作用的Required；仍待标准构建、七项绿、实际条件变异恢复及受影响原生回归，不能据源码先签Native通过。

## Node 显式目标粒度候选补审与保守边界

Node尚未实现。建议在现有sharing容器的当前成员中附短命symbol，而非增加另一份共享主库或撤销历史：同一成员持续存在保持symbol，真正remove后readd换symbol。这样用户本地取消已发生而Native首包未送达时，即使Native代际未变化，也不能让旧RID借后来重加恢复读取。原字段职责与默认整scope取消保持。

reads可由现控制器Set扩为当前控制器→目标ticket的Map，显式v3 capture仅检查所选doc和symbol；默认capture仍全取消。SessionService.share:522的预取消不能遗漏：enabled可传空changedReferenceTabs、disabled传本次tabId，默认旧capture仍取消，v3仅保留无关目标。NativeClient:444/473的其它cancelPreparation保持默认全取消。实现中undefined默认与显式空数组必须区分，不能用空长度把旧默认取消变成新豁免；legacy带target的capture也不能误入v3模式。

已指出并与根代理明确一项保守残余：reconcile manual返回false时会同步保守清空SID投影，再按Native恢复。若此时原A实际从未撤销，symbol仍会因本地暂时失去关系而换，旧RID可能失去原读取。根代理选择安全保守：不为了连续性保留旧symbol或另造临时授权，文字继续、下一RID恢复；本阶段保证仅限本地/Native原关系连续存续的无关资料变化，不宣称任意unknown投影后同一RID永远可复用。应补该失败旧RID、成功下一RID变体，避免影响整个聊天后续，也不把投影unknown清空错误归成纯增长失败。

### 七项 Native 正式首绿已核，尚待恢复及广回归

已独立读取正式receipt010809463Z与 `material-v3-native-first-proof/summary/log`：测试artifact SHA为 `AFBDE5ECB8072D4AD3D4C3AC7FECDE9DF930E5C89CDCA3DD362B5CFD3C833E4C`，七项各一次SUCCESS，实际exit0、6秒。纯增composite全同、rev4→5；ABA在document/TrackedTab stamp/View不变时授权后缀实际变化。pending加B不取消、pending撤销后重加仍拒、其它SID撤销与noop不变、同URL新document拒绝均有真实执行，不是仅编译。

此时根代理正在实际条件变异编译，因此未将当前canonical或当前EXE当正式产品再算hash。上述只确认七项首绿的历史执行事实；实际变异、正式源码/程序恢复及旧98+新7的105项仍待核，不提前签Native阶段通过。

## Node 第一版实际实现复审

已直接读取 `material-v3-node.diff` 及context/native-client/session-service完整相关调用点、受控fixture和25项边界源码/日志。sharing当前成员容器由Set变Map附symbol，原集合遍历已改keys，attach/rebind/restore/close及全部共享增删沿同容器；getter不建身份。默认capture记录undefined、changed仍整组取消；仅显式captureReference持目标doc/symbol，查询及结果校验并未放宽Native授权。

NativeClient仅精确Surface v3的ConversationBinding启用，首尾检查同binding/lease及原目标本地symbol，局部fresh proof由原linkedReads请求并逐项验证原context/tab/doc/url，再比较原origin/composite，未写回原binding。读取入场使用局部最新revision，预算取绑定原最多10，不按新目录。v2/legacy/source-bound仍走旧expected/sourceRevision/default capture路径；未来4禁用。Service.share的预取消显式[]/[tab]已接入，其它两处cancelPreparation仍默认全取消。未发现新的产品源码Required。

准确growth红在启用v3与fixture后，原A先真实可读，manual新增B后doesNotReject准确因stale-document失败；loader失败另存非资格。首轮25/25实际日志包含原v2边界与v3新增/撤销/文档/关闭/窗口ABA/end及下一RID、v2严拒/v3保活、Native ACK前本地取消、乱序proof不覆写、原8local2remote增长不扩11页。该层是实际adapter/framed受控Native，不是真浏览器/Host模型验收。

当时标准JS build日志已实际因fixture Grant增加referenceStamps而有两处旧quote测试空Grant构造TS2345；已通知根代理，未私自改文件，不把source25通过当build通过。未知投影清空变体、正式built组合、Node条件变异和真实侧栏尚未签。

### 两层 ABA 检查需各自独立资格

现Service withdraw-regrant会同时改变local symbol与Native edge gen，任何一层漏掉可能被另一层遮住。已要求小范围增加两条正负：Native权威撤销重加但只投影最终目录、本地symbol保持时，旧RID仍因composite变化拒；仅本地取消重加但Native原代际未变时，旧RID仍因symbol变化拒。每条保留原A可读与下一RID恢复，供针对性条件变异证明各检查确实必要。当前源码已各自检查，要求针对的是测试独立性，不冒称已经发现绕过漏洞。

## Native v3 限定终审：正式恢复及105项完成

已亲读实际Native变异脚本/日志/proof和正式恢复receipt011649183Z，previousReceipt是实际mutant011234989Z。现场重新计算canonical与同步构建树Broker SHA均 `45B90F2B332998E0FFD25C6977ACC0322CD734AED695F047ED36562BCABF4BC5`；测试EXE为 `AFBDE5ECB8072D4AD3D4C3AC7FECDE9DF930E5C89CDCA3DD362B5CFD3C833E4C`，与receipt一致。不是只恢复源码仍使用mutant程序。

实际变异将ReferenceStamp从composite变为仅文档stamp，精确ABA用例一项FAILURE，错误确为旧新stamp相等，非CRASH/零匹配或重试；源码finally逐字节恢复。正式最终summary解析105个case、105次SUCCESS、每项一次。与原quote-sharing最终98名称比较，删除集合为空，新增恰本阶段七项；实际log exit0、196秒。原98合同未删减来迁就v3。

据此可以限定签Native授权关系身份、reference待决结果保活阶段；入场整rev、原expected、跨SID/CU与旧read-linked边界均保留。Node正式组合与真实Flash尚未由此通过，普通新标签自动共享也未开启。

### Node新增独立资格与未知投影变体已核

已亲读新增三项源码和28/28 source日志。Native-coalesced用例在受控权威完成撤销重加、只投影最终catalog，并明确证明local symbol不变；旧RID因stale-document拒。local-unacknowledged仅改变本地membership，明确Native gen/revision不变，旧RID因not-shared拒。两项都保留原A成功和下一RID恢复，不让两层彼此遮盖。

unknown投影变体最初停留无关当前B，根本未实际reconcile，前置failed=false单独留 `material-v3-projection-precondition.log`，不记产品红。最终通过真实activate A进入现维护路径，hook必须观察原manual同version重复/退休之后才catalog抛timeout，failed=true资格明确；旧RID拒，下一RID重新读A且拒无关C。该测试确认已选择的保守边界，没有为它修改读取产品规则。

Node实际删除frozen targetStamp比较后，独立Native-coalesced用例准确Missing expected rejection、一项ASSERTFAIL，source字节恢复，现场SHA为 `74C588811749DC6BE6EEE944A1ED58E813E6DFE43EFEA79087C719020B7B32E0`。实验父shell因沿用预期红LASTEXITCODE返回1，资格由实际目标日志/JSON独立判定，不冒称脚本本身exit0。此为source-only受控Native实验；正式JS恢复/更多built组合与真实Flash仍分别核实，不将这28项称完整阶段终签。

## 真实 Flash runner 的时序与证据范围预审

已直接读取 `prepare-material-reference-real.mjs` 生成逻辑及实际runner。正式textarea发送后以官方user/message确定RID，才启动增长观察；relay在首条实际provider POST转发前hold，用户在Native原文档proof上新建Coffee，再点挂载侧栏真实共享checkbox，确认A仍在与B实际加入后finally释放。后续只要求真实模型自然选择读取，无工具名/步骤提示，不改模型消息、结果或权限。该主时序能验证同一个已绑定RID在新增B后继续读A。

但它不是“已经进入Native提取中的读”真实时序；后者仍由Native pending用例单独证明。只检查最终active Coffee也只能声称最终未离开，不能据此断言中间从未切前台；过程应结合整窗/事件复盘。

已要求在运行前补窄证据：成功读取不能只看!isError与args.source_id，至少核实际result的sourceId/documentId/url及非空正文、对应resultSeq，防空或未解析结果也算正文；现工具名称为read_page/find_in_page，旧locate_in_page不是当前可用名称。另在outer finally也释放relay gate，避免formal admission前失败而增长task未创建时悬挂；这是测试清理，不改产品。

原runner沿旧hash列表仅app/main/host-browser-context，缺本轮实际改动的dist/src/browser/native-client、context、session-service。已要求将这三项加入before/after冻结；否则runtimeUnchanged只能证明旧三文件，不足以证明本轮读取消费者bits稳定。当前只读了测试计划与代码，未将即将运行的free27算覆盖或通过。

## 本小阶段限定末签：正式组合与两组真实变体完成

已直接核 `material-v3-node-final-proof.json` 及原始built组合日志：16个受影响文件实际266/266，fail/cancel/skip均0，167381ms，标准build/test均exit0。现场native-client source为 `74C588811749DC6BE6EEE944A1ED58E813E6DFE43EFEA79087C719020B7B32E0`；三个后端dist为native-client `E4F8D2AB8F0D10B8DC700669DFB02BAD9F28F85192F427EE423B3BE4D91A2B83`、context `EE039A6C1E2F503D0D221383AFD2F39B3EB40CC90CE11862FCDBB7B59B89B5C0`、session-service `C9163A960EABCB87908E6C8CCE649E068A858B0F5CF5D8A94F06AF69AD1AF542`，均与正式proof一致。与前述Native105、各自实际变异及正式恢复分层记载，不把重叠的早期组合相加为额外覆盖。

runner已补实际source/document/url、非空正文及resultSeq严格判定，使用documentIdentity读取真实嵌套document，并加入全部本轮修改后端的六文件before/after冻结及外层释放门闩。free27实际上读到A，但脚本错取sharedTabs行顶层documentId导致硬比较失败，仍保留FAILED，不追认PASS；更早duplicate-syntax未执行也单独保留，不算产品红。

已亲核free-b-28报告/官方日志及整窗5/33：用户新增Coffee并实际勾选共享时，旧RID `4fb574f9-9c64-4f71-b2cb-d514d5ae4c73` 已正式入场，user8、share checkpoint13且running、end42。checkpoint前官方runtime-context冻结仅Tea A；之后read_page27→28、29→30、34→35、36→37分别返回同一A文档/Tea URL的非空正文（含实际Processing/History等），没有成功读取B。下一RID `2140e90c-f238-45bf-986d-de153c9018a8` user48/end76，read_page56→57等真正返回Coffee B正文。两次结束当前页仍Coffee，UI无red。

换向自然问法free-b-29也已亲核官方回执及整窗5/45：原Coffee A、新Tea B；user8/share13/end71，read15→16起六次非空A正文；下一user77/end121，read80→81起四次非空B正文。源id/document/url/正文/调用与回执seq均匹配，旧RID只读A、下一RID实际读B，用户仍在Tea页。两组共四个正式completed turn、33+45=78张整窗，均Native进程exit0、清理无错、六文件hash不变、测试凭据移除与扫描0。官方request/header沿同配置只记录一条，不冒称每轮都有新header；实际使用DeepSeek Flash low。

两组并非零工具错误：free28模型把headings_only与无query拼用，被精确拒绝后自行纠正；free29 seq45用offset35585却拼sectionIndex17，递归检查此前成功回执没有该完整ref。随后真实find返回Preparation的index22，正确ref读取成功。保留这两次模型参数错误与自救，不能当作共享版本失败，也不声称工具全程无错。没有据此新增产品修补或换用较宽断言。

因此可限定收口：v3在原文档、本地成员身份与Native授权关系连续存续时，新增无关共享资料不再使原RID永久失去原目标读取；原目标撤销/重加、文档变化、窗口/租约变化仍拒；新页不扩入旧RID，下一RID可读取新资料。未知投影清空仍按前述保守边界让旧RID失效、下一RID恢复。

真实时序明确使用首次provider POST转发前的显式延迟，证明新增后原RID继续读取，不冒称真实Native提取已在途；后者由原生pending用例证明。对前台只声明关键截图与结束均保持用户新页，不凭最终状态证明整个过程绝无瞬时切换。A/B引用分发、普通新标签自动共享、资料目录/预算其它阶段、冷恢复和最终固定版本三遍全目标综合，均不因这次末签提前通过。
