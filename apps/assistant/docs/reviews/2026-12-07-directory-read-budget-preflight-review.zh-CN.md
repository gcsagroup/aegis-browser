# ADR030目录与读取预算分离：独立前置审查

结论：方向可行，但当前实现不能仅提高共享常量后上线。最小可行切分是：**会话成员目录扩大到经压力确认的K；正式RID冻结完整目录元信息与原授权边基线；模型用只读分页来源工具发现非首屏；正文按原Native单目标读取，保留现有文本、扫描、并发与DSH压力预算；proof单批、CU工作页、关页批次继续各自的10。** 不新增“每RID累计只能读10个不同文档”的限制。目录、已读正文、输入控制三者不能共用一个上限或同一份可变集合。

本审只读当前源码、ADR及既有测试，未修改产品、未运行UI/模型/自动测试、未构建；只新增本文。没有重验JS127/Native40、Native041736130Z或free39。既有阶段的限定签由各自证据负责，本文不重复宣称那些结果。

## 一、需要先接受的硬约束与尚未成熟的设想

1. **目前的10不是单一职责。** Native pins成员、reference-scope批次、创建页计数、关页计划共用`kMaxSharedTabs`；工作页另有`kMaxWorkspaceTabs`。JS成员上限与Host sources/linkedSources上限又各自独立。全局替换会同时扩大授权和动作范围。
2. **现代提交仍冻结全部本地可读页并一次证明，随后全部塞进linkedSources。** 超10后会在接纳阶段拒绝，或被Host快照校验拒绝。把目录只截前10页虽容易过检查，却不满足非首屏发现、当前页独立和原集合冻结。
3. **v3确实能保留无关增长时的原目标，但当前Node每次校验整份冻结集合。** 已冻结A、B后撤销B，读A也会被集合检查挡住。大目录若沿用此做法，单页关闭/导航就可能使整轮来源读取失败；须转成原目标/小批验证，不能删除Native边权限检查。
4. **现有10不是累计正文页数合同。** 当前没有“每RID最多读取10个不同文档”的计数器，用户也未要求新增这种限制。本阶段保留sources快照上限、单次正文大小、扫描、并发与DSH压力控制；reference-scope每批10只是协议限制。目录第11页和后续来源必须可按需读取，不能为实现分页反而加一个新硬门。
5. **只有分页响应小，不代表pins整表提交小。** Native catalog已经每页32，但pins依然包含完整tabIds/documents。单帧1MiB、待处理16、发送队列64帧/2MiB是现有协议保护，不能为大目录顺手提高。
6. **不能延迟到首次读取才冻结授权边。** 如果只记tab/doc，在旧RID首次读前发生撤销再添加，新的proof不能变成旧RID的新起点。基线edge/doc必须在该RID冻结阶段建立；后续只比对它，不替换它。
7. **K尚不能从源码或既有数量测试推定。** ADR要求32/64/128/256与长字段压力；根负责当前压力前置。本文不给未经验证的K，也不以“总tabs解析容许4096/16384”冒充成员容量或UI性能保证。

建议先闭合上述合同，再动产品。当前未发现需要新聊天数据库、新任务调度器或通用授权路由；已有Native grant/edge、ConversationBinding与正式DSH工具扩展足够作为承载点。

## 二、当前链路与准确耦合位置

下表路径均相对仓库`C:/Users/admin/Documents/ChatGPT/aegis-browser/`，行号对应本审末尾记录的源码哈希。

| 文件与位置 | 当前接收、执行、输出 | 本阶段处置 |
| --- | --- | --- |
| `docs/ADR-030-conversation-and-shared-tabs.zh-CN.md:112–121` | 明确目录/正文/CU分别限制，模型能分页发现，当前页独立，压力后定保护值 | 是本阶段合同；84行“合计仍10”是前一小阶段边界，不应继续当大目录设计 |
| `src/browser/context.ts:3,149–154,254–261` | Registry对会话成员并集及替换集合执行10页保护 | 拆成目录成员K，不扩大正文/动作常量 |
| 同文件`:233–245` | sharedTabs包含活成员；sharedPages过滤可读HTTP(S)文档；referenceIdentity是当前成员边symbol | 目录用完整sharedTabs，正文候选用可读子集；空白/不支持页不能从目录消失 |
| 同文件`:294–355` | 旧capture无target会读所有页；v3 captureReference只读指定文档且核原symbol | 复用v3目标读取；大目录不能走无target全体capture |
| `src/browser/session-service.ts:152–182` | 从完整Native sharedSessionIds投影会话成员；不靠source绑定CID推断共享 | 保留事实来源与撤销优先，不另建共享主库 |
| 同文件`:187–209,560` | 创建消费与手动共享分别在10页时停止增加 | 改目录K；满额不能驱逐、假共享或把待消费意图算成功 |
| 同文件`:279–293,726–736` | pins构造并提交完整成员/文档；authorize也沿完整共享集合维护grant | 分辨成员提交和正文读取，不通过只提交选中10页将其他成员撤掉 |
| 同文件`:469–483,497` | 当前tab/document与sharedTabs分别投影；projectMaterials按窗口明确SID投影资料 | 当前页继续独立，目录分页不能改activeTabId/currentSource |
| 同文件`:657–678` | 任务页自动共享用`missing.slice(0,10-selected.size)`，输出partial/remaining | 这是成员接入限制；如果改K，仍不能改Actor/工作页创建上限。partial事实解析也需核对 |
| `src/browser/native-client.ts:838–846` | modern bind取全部sharedPages→localReads，合并显式跨窗→linkedReads，>10拒绝，再一次reference-scope | 改为冻结完整目录与基线，proof仍按≤10小批；不能先slice |
| 同文件`:1691–1717` | remote选择额度是10减本地sharedTabs数，包含不可读成员 | 对modern目录/显式选择单独定义额度；本地K不能令可选跨窗额度变负数。旧source-bound规则保留 |
| 同文件`:2972–3004` | v3校验整个linkedReads的symbol与proof targetStamp；旧路由还核总revision | modern按实际读取目标/列出页核验；旧source-bound/linked/CU不放松 |
| 同文件`:3006–3028,3061–3071` | 原目标读取使用fresh proof当前revision，和原edge比较；Native admission、finish都检查 | 保留真实再授权与迟回拒绝，按目标切分，不能把proof查询当正文读取或Native grant |
| 同文件`:3119–3127` | modern prepare不预读正文，但把全部linkedReads元信息塞linkedSources | 改为有界目录描述/首页及分页入口，不把K个源塞旧10源字段 |
| 同文件`:1198–1255` | browser_tabs要求sourceBinding/navigation，动态刷新当前共享元信息 | **不能直接复用为modern冻结只读目录**；只可复用输出清洗，不能借它扩大close/download操作范围 |
| `src/host/browser-context.ts:35–38,183,241,250,282–286` | 每快照sources及linkedSources合计≤10；sources快照总文本最多12000字符；pageRead依赖旧来源字段 | 保留旧来源/正文预算，新增小型目录描述及独立可发现能力；不扩大旧数组限制冒充切分 |
| `src/host/page-tools.ts:65–108` | find/read只从current来源数组或created文档解析身份，再调用provider.read | 新增从同RID冻结目录解析source_id的窄provider入口；不能去实时Registry替换目标 |
| `src/host/browser-tab-tools.ts:11–34` | official tools注册；browser_tabs元数据还在systemPrompt context整表JSON输出 | 新只读来源工具走现有注册点与正式tool/result；不要复用动态全表前缀 |

Native路径：`apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/assistant_browser_broker.cc`。

| 位置 | 当前约束 | 保留或切分 |
| --- | --- | --- |
| `:75–76` | kMaxSharedTabs=10，kMaxWorkspaceTabs=10 | 拆明确用途；工作页保持10 |
| `:328–356` | Grant的pins、documents、每成员reference_stamps；ReferenceStamp=文档戳+授权边戳 | 是本阶段最重要的复用能力；查询不创建或修复边 |
| `:2028–2031,2041–2098` | reference/read-linked scope一个UI序列中核≤10个目标，返回局部proof | **单批10可保持**；不是目录成员上限，也不应一次发送K个proof目标 |
| `:2747` | 关闭计划targets≤10，单次精确批准集合 | 保持10，不扩大关页批准 |
| `:3136,4832–4835` | 旧CU新建/子页数量保护 | 保持原10页控制合同，不能跟着目录K一起改 |
| `:3503,3709,4027,4156` | 独立workspace页数量保护 | 保持10 |
| `:4564–4576,4625` | catalog分页32、revision续页一致性，返回真实activeTabId | 复用目录采集；它是窗口所有标签目录，仍要按Native成员筛选，不能直接全给模型 |
| `:5202–5209,5221` | pins整表数量与created变更批次同用kMaxSharedTabs | 成员集改K，变更批次/单帧另定有界值；不可保留此处10而只改JS |
| `:5487–5506,5561` | 同SID更新保留未撤销edge，提交完整grant后先发布catalog revision，再清理/通知 | 保持提交顺序、manual水位、created消费与未知ACK对账，不趁扩容重写 |
| `:5643–5667,5833–5844` | reference read入场核活RID/view、当前grant revision、原doc/edge；finish允许无关目录revision变化但核原edge | 继续作为授权终审；有fresh proof不等于可以换原冻结edge |

这些是当前源代码事实，不表示本轮重新运行验证通过。

## 三、建议的最小实现合同

### 1. 独立常量和能力，不先定K

区分成员目录K、reference proof单批10、旧sources快照最多10、CU工作页10、关页批次10、目录返回页大小P及UTF-8字节预算。正文工具沿现有单次大小/扫描/并发/DSH压力预算，不建立累计文档计数。P是元信息分页大小，不是正文来源数；可复用catalog的32作为受压力验证的候选，不能先宣称32一定合适。

Native需明确协商现代目录能力/实际成员保护值；旧Native仍10，未知版本不猜兼容，不借actionsVersion整体大小推断。可以在现有surface/会话资料能力增加窄的目录版本与容量字段；不要求改变v3单目标读取语义。若实际证明旧协议无法表达所需快照，才增加对应窄操作版本，不全局改BROWSER_BRIDGE_VERSION。未完成协商、Host与UI消费前，不单独打开Native大成员cap。

### 2. 完整冻结元信息，正文按需

在现有ConversationBinding上持有本RID的不可变目录：按真实tab身份保存有界title/url、documentId或不可读状态、来源窗口、原成员symbol和Native edge/doc基线。目录来自该SID本地完整成员加本次明确选择的远程引用，去重规则仍用真实身份，不按URL合并。不要使用`sharedPages.slice(0,10)`；空白/PDF/不支持页可以存在并说明读取状态，不能假造正文读取能力。

冻结发生在正式提交的浏览器范围准备阶段，重复同RID只复用原目录；新成员只能在下一RID进入。目录增长、重排、当前页变化均不能给旧RID补项。标题更新不应改变稳定分页索引；身份/读取可用性变化不得用新文档替换旧目录文档。

**基线可复用v3 scope，但须闭合多批冻结竞争。** 用每批≤10取得所有原可读候选的edge/doc基线，内部保存；冻结前后核origin view/stamp及相关catalog代际一致。中途更改不能悄悄重取另一批新基线再当同一快照；应有界失败/重新准备这次尚未接纳的提交，并保留取消/重复接纳规则。需要具体确认catalog代际覆盖哪些变更；不能只比较来源数量、URL集合或SID。若不足以保证这段合同，需Native提供窄的快照代际校验，不能假设分批天然等于原子全表。

**最小可实施的冻结顺序（优先沿原catalog与v3 proof，不先增加Native目录库）：**

1. 服务在现有serialized队列内读取完整稳定catalog，形成候选目录F；记录每个涉及的真实context实例及原生catalog revision，不能只记JS `version/sourceRevision`。远程项还必须匹配这次显式选择；窗口全部标签不等于共享成员。
2. 为F的全部可读项按≤10串行取得v3 proof，记录每项Native baseline targetStamp与对应document；不读正文。不将任意失败项静默移出F，也不将新目录成员补进正在收集的F。
3. 对所有涉及context重新直读Native catalog（原有分页实现能在每次聚合中核revision）；与步骤1的代际逐一相等，并核相同view epoch、对象/lifetime。一次比较所有context的JS投影不够，因为Native通知延迟25ms；必须等真实响应，而不是等通知静默。
4. 创建/确认本RID原会话租约，安装前再检查signal、scope对象与RID竞争者；相同RID已有成功绑定时沿原winner，不用新F覆盖。若租约准备有await，应把最终代际验证放在最后一个相关await之后再原子安装；读取端仍每次重新核活lease与目标边，安装后的撤权可以立刻使原目标失效。
5. 只有所有前后代际相等的F可提交为冻结目录。检测到改变即丢弃整份未提交的候选与临时proof，不将多个时代拼接为一个“全目录快照”。重试仅限尚未正式接纳的准备阶段，必须有界且不能重新创建官方消息/RID、忽略Stop或替换已确认winner。

实现时复用现有binding的`prepared=false`与lease.ready，不把整个Binding延迟到ready之后才登记：现有NativeBrowserNavigation的isCurrent闭包依赖bindings里的同一对象。可以先登记原拥有者的待准备binding，再一次性提交其目录；等待期间另一同RID调用只能等/复用同一winner，不能安装另一套目录。这是现有准备状态的延伸，不需要第二个请求状态机。

支持此路径的源码依据：成员变化经`:5530–5535`提交shared metadata，`:5561–5562`先CatalogChanged后回调；显式manual/created即使成员no-op也在`:5417`推进catalog。rebind在`:5076–5078`先Changed；tab移出/关闭经`:1290–1316`撤销并触发已有目录变化；导航沿现有Invalidate/Changed更新文档戳。`CatalogChanged:1153–1161`原生revision同步增加，通知才延迟。必须以Native对抗测试证实上述所有相关变更都推进代际，不能把这段源代码检查当完整证明。

特别是`:1156`在INT_MAX饱和后不再递增。大目录冻结不能在饱和代际上用“前后相等”宣称无ABA；应在该状态明确拒绝新快照或使用已协商的不可复用epoch。无需修改正常读取语义来处理这一边界。若测试发现某种真实edge更换未推进catalog，补齐原有代际发布或给现有scope增加预期代际的窄验证；不能用JS symbol掩盖Native无通知的撤销再共享。

这个方案让F在开始/结束之间存在共同的Native稳定窗口，避免把第1批旧边与第N批新边组成没有共同时间点的快照。它仍是有界乐观冻结：持续用户变更可以使本次目录准备失败，不能承诺大目录采集无竞争拒绝；普通聊天应按既有明确缺资料路径处理，不能靠偷偷截首10维持表面可用。

bind/prepare允许读取元信息与proof，不调用context/read、reference-read或Actor，不预读K页正文。正式提示只带小型目录描述（总数、冻结版本/句柄、当前页状态、可选有界首页）；不把所有目录metadata每step追加到前缀，也不复制当前时间或不稳定排序。

### 3. 新增只读分页来源工具，保持旧工具责任

在已有官方工具注册点增加窄的只读资料目录工具；示意输入`cursor?`，输出冻结目录版本、total、items(id/title/url/可读状态)、nextCursor。实际cursor由Host/Node产生并核A/RID/目录实例与位置；不是Native授权token，不含lease、edge戳或完整内部proof。工具返回进入DSH正式tool/result，使模型能查第二页，UI可按同一元数据合同分页，但不将UI已翻页当模型已知。

工具可发现性在DSH tools.resolve时由claimed RID与已协商目录能力判断；执行仍核当前SID/RID、lease、取消与cursor。不能只在pre-step之后临时加schema，也不能将工具名不在系统提示误作安全保证。新工具还须审查`NATIVE_RETIRED_INFORMATION_TOOLS`等已有信息工具边界，不将“目录只读”写成绕过已结束请求的通行证。

Host `snapshotContext:180–186,254–259`只复制声明字段，未知新增目录描述会被丢弃；workspaceCurrentSource与旧linkedSources的状态组合也有单独校验。因此需同时扩展有界目录描述的类型、copy/parse、payload可用性与正式capture receipt（同文件`:948–952`）。持久历史可记录当时的目录描述/实际工具结果，但历史句柄不恢复Native lease、全量目录或旧RID权限，不把内部proof写入用户回执。

read_page/find_in_page继续用source_id。由provider在本RID冻结目录解析原document，而非current().linkedSources必须含全部K项；第11页无需模型猜URL或另开网页。目录工具枚举本身不消耗正文额度。仅列metadata不是“已读网页”，正式提示与引用不得混淆。

不能用现有browser_tabs替代：它当前是source-bound命令体系、动态刷新，还包含closeCandidate；现代conversation-view没有sourceBinding。也不能将只读目录查到的id直接授予browser_close_tabs、download或CU观察。模型动作仍沿既有workspace/精确授权入口。

### 4. 逐目标proof与正文预算

每次实际读目标A：先核原目录含A、原document/成员identity不变、同RID活租约；只为A或本次显式小批请求fresh proof，并与**原baseline目标edge/doc**比较；使用fresh revision进入原Native reference-read；完成后仍检查同RID与目标边。目录新增B不妨碍A，但旧RID不能借fresh proof读B。撤销再添加A即便同doc同URL也必须使旧baseline失效。

不要继续调用“整目录全部edge必须仍活”的checkLinkedScope来读取A；也不要为了避开它只删checkReferenceMembership。列表续页可以保留冻结顺序并明确原项已失效，或对受影响页返回明确stale；它不能把原项替换成最新文档、移入新成员、或靠cursor重新共享。结束/换view/Profile失效时，整个cursor立即失效。原目录中某项失效时，其他连续目标仍有前进路径，不能靠全部拒绝达到安全。

正文读取继续沿现有contentVersion/offset、单次文本大小、扫描范围、Native待处理/队列和DSH上下文压力合同；不预读K页、不将正文全文塞回目录提示。`browser/page-read.ts:2–4,93–96`现有限制扫描4MiB、单次正文节选12000 UTF-8字节、contextBefore 1024字节；与Host sources快照总文本12000字符不是同一计量，也不是全轮tool/result累计硬额度。find/outline本身会返回片段，属于正式已取得证据；列目录只含元信息，不能声称读过正文。合法读取第11个不同来源不应因为新增的累计页数门被拒绝。

任务自己创建的工作页仍从原请求回执发现，普通新增成员仍下一RID才进入原冻结目录，两条发现来源不能相互冒充。创建页读取、历史已读资料与普通来源继续各自原有读取/内容压力合同，不增加累计10页收费或槽位管理。

### 5. 当前页和溢出

当前页用已有activeTabId/currentSourceKey/WorkspaceCurrentSourceSelector独立投影与提交冻结，不从目录第一页反推。当前共享页即便排第K，也必须能经目录定位/按id读取；未共享当前页继续显示真实未共享，不能为满足“当前页可用”自动授予读权。若需要自动选取初始正文子集，应优先包含已授权当前页且明确剩余范围；本阶段更小方案是modern保持0页预读，根本不截正文首10。

达到K或UTF-8报文预算时，保留已有成员，新增未共享状态与未消费意图可见；不驱逐、不清空聊天、不伪造intentApplied。用户移除成员后可恢复同一未消费创建意图，继续沿现有manual水位和创建代际守卫。当前页行仍存在，不能把第K+1页从浏览器当前身份里抹掉。

## 四、Native/TS/UI容量边界与压力前置

| 边界 | 事实位置 | 为什么不能当一个数字处理 |
| --- | --- | --- |
| Native传输 | assistant_native_channel.cc:36–38,331,385–386 | 单帧1MiB、pending16、64写帧/2MiB；批次扩大会影响整个通道，不只是工具 |
| Node传输 | native-channel.ts:5,196–201 | 相同单帧与队列上限；JS字符长度不是UTF-8报文长度 |
| catalog聚合 | native-client.ts:1781–1813 | 每批≤32、聚合≤4096、revision/active/stamp不变及去重；是已有分页能力，不是会话capK |
| UI状态 | client/browser-context.ts:28–33 | tabs≤16384但sharedTabs≤10；大成员状态会整体拒绝，不能只改Native |
| UI共享/远程选择 | linked-source-picker.ts:34–40,73,108；client/app.ts:1232,1244,1362–1363 | 当前把本地成员数加显式远程选择数共同算10；应分开成员加入容量与单次选择/正文预算 |
| UI渲染 | client/app.ts:1106–1127 | 资料详情全列表建DOM并更新icon；即使网络32分页，UI仍可能全量渲染K |
| Host旧提示 | host/browser-context.ts:35–38,250 | 10来源与12000字符不能跟目录K放大；新分页描述需独立schema |
| 任务共享提示 | browser/session-contract.ts:149–157 | added仍≤10；若目录共享批可超过10需一致更新该事实schema，不能收到真实提交却丢弃提示 |
| 持久恢复提示 | Native assistant_tab_data.cc:280–288 | 每tab最多64个SID提示，是“一个页属于多少聊天”的另一维度；不能改成K或用它证明每聊天可放64页 |

32/64/128/256压力至少同时覆盖：长UTF-8标题/URL、相同域名和重复URL但不同tab身份、跨catalog32边界的修改/重试、完整pins与created小批、当前页位于尾部、UI分页翻页/取消共享/新聊、读取第二页、单帧与总队列字节、grant/edge内存与多RID冻结目录保留成本。不能只开256个短about:blank就决定K。若K下完整pins在最坏合法字段下超过1MiB，优先选有证据的更小K或拒绝并说明字节额度；需要更大时再设计原pins提交的窄分段原子事务，不能将多次部分pins当同一次完整替换。

```mermaid
flowchart LR
  N[Native成员目录 K] --> F[正式A/RID冻结元目录]
  F --> L[只读分页来源工具]
  F --> R[按原目标取得fresh proof]
  R --> B[既有正文大小 扫描 并发与DSH压力预算]
  B --> D[原Native reference-read与正式工具结果]
  W[独立工作页与动作授权 10] --> A[原Actor执行]
```

目录没有到Actor的授权箭头；proof也不更新目录成员。

## 五、最小分阶段顺序与可证伪验收

建议两个可独立审查的实现单元，最后才开放K能力：

1. **先在10成员内实现新目录描述/分页工具/冻结解析及逐目标proof**，与旧linkedSources路径按能力区分；先证明模型可以走第二个元信息页，枚举零正文，读取原目标才产生Native读。这样不同时调容量与授权语义。
2. **再接入压力已确认的成员K**，只改成员相关的Native pins/JS Registry/consumer/UI及能力协商，保持proof单批10/CU/close/body预算。绑定以完整目录freeze，不靠首10撑过Host。完整单帧不合格则不开放该K。

核心回归必须同时有可前进正例与拒绝反例：

- 11页、32边界与最终K：当前页最后；目录全部可发现，当前行/身份不丢；bind/prepare/list阶段Native正文读计数为0，Actor action-begin/输入计数为0；用来源工具发现第11页后只读它，正式日志有该真实正文。
- RID1冻结N页；随后增加页N+1、重排和无关关闭，RID1不能读取新增项、重复绑定也不能扩大；RID2可以发现新增项。读取持续未变A应可成功，不能以整目录全拒绝蒙混。
- **多批冻结ABA：** 持有第2批scope回执，撤销再添加第1批某项，恢复同tab/doc/表面成员集合，并让JS通知尚未交付。旧候选必须因Native代际改变而不能提交；新完整候选可成功。另覆盖view A→C→A、context实例替换、代际饱和、同RID两个并发准备者与迟到winner；禁止只核列表长度/URL集合、将各批proof拼接后直接prepared。
- 已冻结A/B，撤销B后读A仍成功；B旧cursor、旧doc、撤销再共享同doc均失败；相同URL新tab、新doc、view ABA、surface关闭、跨Profile、结束与迟回不得交付新正文。
- 合法第11个不同来源可读取；没有新累计页数门。单次超大正文、越扫描范围、过多并发、内容版本过期仍按原合同处理；目录分页不能绕过现有文本/DSH压力预算。
- 目录枚举零正文；find/outline片段与created工作页正文保持既有内容限制。纯聊天即使没有可读文档也正常接纳，不因全目录proof预取失败被改成模型失败。
- Native共享K与关闭批准10边界分开：11个关页目标仍拒绝；工作页第11仍拒绝；只读目录id不带入CU，旧write ref不因新目录增长变有效。
- K满额/字节超额不驱逐旧项、不假共享；第K+1当前页仍可见；移除一个后恢复合法待消费创建意图，manual撤销不得被迟回覆盖。
- 正式Host/Client消费分页结果并按第11页id读正文，完整tool/result能归档；模型页面标题注入不能改权限或要求自动浏览全K。无真实LLM资格时写清是受控模型/正式Host验证，不替代产品验收。

可复用回归入口：`tests/conversation-local-references.test.ts:28,72,110,125,162,177,192,243`覆盖本地零预读、无关增长不扩RID、同目标撤销、待决读取、乱序proof与两层withdraw/regrant；`tests/conversation-reference-receipt.test.ts:12`覆盖正式Host/Client持久化元信息且不制造权限；`tests/created-tab-sharing-service.test.ts:63–106`保留创建receiver、延迟/丢ACK、满额不驱逐；Native `assistant_reference_browsertest.inc`和既有pins增长用例提供真实edge、读与迟回入口。以上是本次读到的测试源码能力，未重新运行，也不以既有测试数当新阶段覆盖率。

## 六、审查身份与交付边界

HEAD为`e77937677116a368a53136feef5a4c755283087d`，工作树有大量已授权后续修改，HEAD不能代表本审读取的实现；以下SHA256用于复核行号：

| 文件 | SHA256 |
| --- | --- |
| ADR030 | `261F012C98B65B0A3A631366471012BEA19814F84B1528737172BA8E88300E26` |
| browser/context.ts | `C87BB73C899D989E7C054D0E226BA86C716530FF2895F273B71FE06FE0BB72B3` |
| browser/native-client.ts | `A1DC47BBE173C337F8B7F1F4E71B3962146853AC45140A43D4CB1796477691E3` |
| browser/session-service.ts | `1D2811E06178EED8FD4588713E087CD5CAC81CD0366824720AF45E47B2CB271E` |
| Native assistant_browser_broker.cc | `9FFDEE92AD1B7102E6232EEF9AA01240151D63B1A06306B3ED43775DC352E480` |
| host/browser-context.ts | `65B059CD4E3913D6D8066FAEF39273C4C5FCEFA60BDC2ABBE9408FA43612C34E` |
| host/page-tools.ts | `7D9B9D96D6268C931E0D751CF747F2FD48AE60DA2E34EC0E12D9EC80F86B2648` |
| host/browser-tab-tools.ts | `B8EEC9C811AB7A6B107D601F19C357FD311604FB21DBD8569C491E0D35BE7DDF` |

本阶段前置审查认可上述切分方向，不认可未经压力证实的K、全局替换常量、首10截断、实时目录替换冻结范围、未要求的累计10正文页限制、将全部readonly资料变成CU工作页等方案。实现前还需根根据压力结果选K，并将完整基线冻结的原子性/ABA与逐目标proof写成具体窄计划；无需重测上一阶段已限定签的消费者或模型展示来回答这些结构问题。
