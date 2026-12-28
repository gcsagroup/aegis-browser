# AR08 有限形式检查收口（A）

结论：最终模型 `BrowserCuNavigationHandoff.tla` 的 SANY 通过，六配置全部命中事前登记结果：2个正向自然0，4个单门故障自然12且性质名称精确匹配。它验证的是批准中的 v2 browser/CU 交接合同；**不能据此宣称生产源码等价、真实CU组合已通过或AR08用户验收完成**。

## 最终身份与复盘入口

- 模型SHA256：`638bf4772da65a494c3006e4ab4510f681f312f024946e96ea9d922ffe07011e`。
- 事前期望：`.artifacts/acceptance-feedback-20261127/browser-cu-navigation-formal-a/expected-final-a.json`；run-02内 `preregistered.json` 与其哈希一致，模型/六cfg snapshot均与当前原件一致。
- 完整原始 SANY/TLC 日志、独立 tmp/meta、进程exit：同phase `run-02/`。复核输出 `raw-audit-final-a.json`，不是只据runner的matched字段判断。
- 使用既有 `formal-agent-coverage-20261127/run-module.mjs` 的精确派生，只改phase、单worker、每进程60秒、stable状态dump。Java和jar沿原固定SHA校验；单次约1秒，无超时/强杀。
- `TaskTabAutoShareHandoff` 13个与 `NavigationCreationHandoff` 5个旧tla/cfg逐项0漂移；未修改生产、Native、SDK或产品测试。登记时五个实现参考文件与最终离线核对0漂移；这只表明本次参考稳定，不是模型和实现自动对应证明。

| 配置 | 预期/实际exit | 目标性质 | generated / distinct |
|---|---:|---|---:|
| base | 0 / 0 | 全部正向安全性质 | 2501 / 1719 |
| stable | 0 / 0 | 可达正向，无外部失效 | 71 / 49 |
| ack-broken | 12 / 12 | InputAckBeforeLoad | 11 / 8 |
| cross-broken | 12 / 12 | NoCrossOriginProof | 17 / 14 |
| aba-broken | 12 / 12 | NoResurrectedContinuation | 25 / 22 |
| observation-broken | 12 / 12 | FreshObservationRequired | 40 / 34 |

四个mutation是故意破坏合同，不是四个真实实现缺陷；没有把已知AR08故障包装成mutation“通过”。原Actor policy block与current1真实失败保留，模型结果不关闭它们。

## 正例不是全拒绝

从stable原始TLC dump直接抽取：

- same-document：4个状态 `inputPerformed/inputSafe=true`，readGrant=1、observation=1、consumeCount=1、原RID、actionGrantCalls=0。
- new-document：2个同样条件的真实可达输入状态。
- cross-origin：3个 `browserSuccess=true`、proof=false、consumeCount=0、input=false 状态，验证浏览器展示成功与DOM权限续接可以分离。

三个独立witness文件保留在phase；其中same-document沿原documentId，但必须更新观察代次。ReplayProof和exact duplicate事件只记录再次到达，不重新消费，不把ready退为pending。

## 自审修正与原件保留

首稿把changeKind和origin作为独立枚举，包含了真实浏览器不可能的same-document跨源组合。首轮SANY/TLC仍全部命中，但这不应作为物理可达证据。已仅在Init排除此组合，重新登记新hash后运行run-02。首稿模型/期望/审计保留在baseline-v1，完整run-01及其input未覆盖。没有为了形式变绿修改生产或放宽性质。

## 合同边界

本模型只有一个SID/RID/source、一次current导航及一次后续输入。Native ACK是独立步骤，LoadURL前有门；commit与private proof、Node fresh catalog、读grant和观察各自分离。外部事件每条轨迹最多一种，位置不固定，并允许owner/manual/revoke可见值返回原值而epoch保持变化。

NoResurrectedContinuation检查**消费发生当时**的失效快照，FreshObservationRequired检查**输入派发当时**的授权快照；后来的撤销不会把已经合法发生的动作回溯说成未发生，也不能使后续旧proof重新生效。模型允许已派发导航在Stop后真实commit，不声称回滚。NativeEnded永不被本图动作清零。

以下仍必须由实现与真实验证承担：多Profile/window/SID、两个或更多导航的guide/back/fill整链、并行多种撤权、v1/非anchor/new路由、strict DTO/URL/stamp解析、真实renderer停止/owned handle、generic event先于RPC的完整合并、网络/DOM时长、模型工具选择、UI/审批、原题正文读取。固定RID与actionGrantCalls=0是所建模调用合同，不是对源码所有隐藏调用的证明；新的read grant不等于新action approval。

源码职责和待实现映射见同phase `source-mapping-a.zh-CN.md`。既有Native guide-current-01正控与即将实现的Native/Node红绿必须独立对照。没有网络公平假设；CHECK_DEADLOCK FALSE，正向成功只证明路径可达，不宣称任意网络或模型一定完成。

## 2026-11-28 时点补记：实现与组件验证已落地（source39 / Native18）

**前文为run-02截至2026-11-28 02:18（+08）的原始登记/检查记录。** 其中“批准中的”“待实现”“即将实现”均指该历史时点，不能当作当前源码仍缺实现；原六配置、期望、首轮与最终原始日志均保留，不改写为事后证明。当前七个TLA/cfg输入仍逐项等expected-final登记，模型SHA仍`638bf4772da65a494c3006e4ab4510f681f312f024946e96ea9d922ffe07011e`，本次没有重跑未变化TLA。

### 当前实际映射及实证

| 模型责任 | 当前实现位置（本次实际读取） | 独立组件证据与限度 |
|---|---|---|
| InputAck先于LoadURL | Native `assistant_page_actions.cc:2342` PrepareBrowserNavigation、2379 BrowserInputStopped：真实CancelTool→QueryVersion后才回调；broker.cc:2108 StartBrowserNavigation，2161唯一Navigate；2085的8秒deadline覆盖ACK | ACK等待/end/revoke/busy真Native case；不把Observe.inputStopped当此次ACK，不伪造Actor tool id |
| 浏览器commit与CU证明分离 | broker.cc:1914先核实际entry/doc/URL并快照browser receipt，1949附private proof；PageActions:2402实际browser handle确认、2413仅同origin/同tab/logical owner产四字段proof | 跨源redirect真实committed/shown但旧task不可继承；same-origin guide/back/fill与same-document hash正控。跨源/unknown/Stop仍终态，不声称回滚 |
| Node一次消费、owner/epoch与fresh事实 | `native-navigation.ts:25` strict project；`native-client.ts:644` acceptBrowserContinuation合surface/context/origin signal、fresh catalog/full URL/stamp/其它共享docs/action epoch，680写原唯一origin=browser槽；1765复用refreshActionContext | Node两P2以34正式红→35窄修关闭，39原回归保留；没有lastProof表或新RID/grant。匹配generic事件不倒退ready，冲突退休 |
| fresh read grant与fresh观察 | Native ConsumeNavigationGrant:2299、原Begin/observe；Node原refresh捕获/重开同RID，Host browser-context.ts:621刷新并可自动观察 | 新Host正控实际同RID/epoch1在docA小明→guide GUIDE-CONTINUED，两反控cross/no-proof仍无新doc输入。旧created工作页资格保留但换doc拒绝，独立于metadata分享 |
| Host发布给模型的scope | `host/action-tools.ts:630–642` v2原anchor路由；`host/browser-context.ts:303` navigationOnlyRequest定义，382/658两处复用 | **不在本TLA图内。** 37有效3例2P1F→39标准构建0、13文件221/221；实际next request由unavailable/body缺失变ready/body/freshref有据，而cross/no-proof仍拒 |

“Native18”是`navigation-late-creation-b/ar08-native-v3-01`的17个case（receipt184106865Z）加`ar08-native-same-doc-01`的1个case（receipt185858565Z），不是单次同testEXE的18项。此次离线逐个读取18份原XML及stdout：每项1test/0failure/error/disabled、run/completed、PASSED、报告exit0且无forced；XML hash逐项等报告。两receipt的四个Native生产文件均与当前canonical一致，新增hash case仅test差异。它们证明实际Native机制，不证明Host模型面或用户可见窗口。

Node/Host当前`browser-context.ts` SHA为`4e8d3ced78203f3a86d1d1d1f92003ab4310619ae425cce7b36a5ceef9698ff0`，逐字等snapshot39；221项原始log/exit与新三组trace已另核。完整身份及本次18 XML白名单复核在`browser-cu-navigation-formal-a/current-implementation-mapping-a.json`，SHA`5b9ffdd4404fd32f140e72bee8cb7267c13d3b7c3cade8c549bed65ce34c3d73`；Host红绿详见`navigation-late-creation-b/ar08-host-scope-closeout-a.zh-CN.md`。

### 形式边界不可扩大

**本规格没有Host current scope/capabilities/运行时模型上下文发布变量，所以六配置不能证明Host scope发布正确。** 37发现的合法Node续接之后被Host primaryNavigation清空，是图外真实缺口；六配置当时通过与该缺口并不矛盾。它由独立官方Host＋实际NativeClient受控红绿闭环，而不是“补一个TLA解释”关闭。模型把Native ACK、proof和fresh grant等式抽象成动作；未证明C++ pointer/renderer时序、字节解析、多次组合、真实模型选路或网络/DOM时长。真实同源两模型及当前最终六组的内容/机械/可见UI结论由主审和相应真实证据审计另列，本补记不扩大其验收范围。

### 最后Host helper维护性复核

结论：**无需回退，也不应为审美另加适配层。** 它是同一agent closure中的即时只读分类，一处定义、两处调用；不写授权、token、epoch、队列或续接缓存，也不重置终态。`wasUsed`只能证明用过导航，v2＋当前claimed RID＋严格true availability＋严格false ended的例外，复用的是NativeClient已验证private proof后的live状态。availability单独只是eligibility，不能脱离完整consumer链声称授权成立；旧Native/缺事实/缺proof/cross不会获得这项例外。

两处消费用途分别是终态工具栅栏例外和是否清空模型scope，共用分类消除了原相同判据分散维护问题。Native实际权限/owner/doc验证、Node私有证明消费、Host发布scope各有不同责任，不能把它们合成一个“允许CU”的影子布尔值。保留现只读helper比复制条件或缓存lastContinuation更小。现有requireObservedDocument、fresh context、Native输入授权、retired readback与公共finalizer仍各自生效；该helper既不新授权，也不提供失败fallback重发。
