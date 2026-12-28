# 冻结来源目录工具方案独立审查

结论：这个分段可取，目录/正文/权限职责没有必要合并；本单元不等于Native共享扩容。准入时须先把首轮工具发现合同做实，分页和解析按以下边界实施。没有发现必须新建MCP、权限账本或Native协议的理由。本次只读，无产品修改、构建、UI或模型调用。

## 工具发现：复用真正早于pre-step的请求事实

已亲读固定DSH loop/lib/index.js：678先inbox.claim，681执行tools.resolve，693才agent/pre-step。因此新工具when不能依赖这一轮尚未生成的current().sourceDirectory。

但同包inbox.claim(:103~109)会emit agent/inbox/claimed；当前browser-context.ts:419已用该事件同步设置claimedRequest。现WorkspaceTools正是接收既有claimed getter，在when中调用provider.workspaceAvailable(sid,rid)。所以“首轮claimedRID也不可用”不能仅从tools.resolve先于pre-step推出。优先复用这条已存在事实，给page-tools传已有getter、用精确SID/RID发现目录工具；不要另加请求状态，也不要仅因同SID另一个窗口/旧RID有目录便声称当前RID有目录。

Required准入资格是官方Host第一条实际模型GenerateOptions.tools已经含list_page_sources，执行时又受本次精确SID/RID/描述/owner约束。若最终仍采用无RID的session级schema发现，必须明确它仅用于发现、不能代替执行授权，并覆盖同SID另binding存活而当前binding无目录时的严格拒绝；不要以工具“能注册”代替首轮实际可用。

## 目录与读取边界

- v3 binding保留同一冻结数组和随机目录实例。目录条目是提交时可由现协议表示的只读身份，不代表其后来仍有读权限；撤销目标的历史条目可以保留，但正文必须继续走原target/edge/doc/owner验证。不可读共享成员留在原UI目录，不能给它造假document或目录可读能力。
- 初次prepared门和既有binding赢家/租约边界继续复用。prepare、list、resolve均需原prepared、同binding/surface/context、SID/stamp与取消前后检查，空目录也不能绕开。列表不预读正文，不开Actor，不刷新来源，不活化历史；结束或关闭后不能用旧cursor换回元信息。
- 原linkedSources预览最多10和新的sourceDirectory描述必须一起进入snapshotContext/payload能力/正式capture receipt/Client解析。模型说明明确预览非全集，正文未读；不能只在开发provider中实现分页而让真实Host丢弃描述或不注册工具。
- source_id解析必须回到该RID原目录，不能解析当前共享列表。Host仅把经过目录描述与resolver确认的引用视为允许首次read无ref；不得顺便把resolveCreatedReadDocument的工作页也当无ref引用。provider返回的元信息也须验证、拷贝声明字段，不能携带edge/token/symbol。
- 当前Native10保持，47项官方Host测试只能证明受控provider→官方工具/持久化/真实provider.read的消费者链，不能写成Native47项容量或真实模型已验。较大成员及不可读成员目录仍是后续阶段。

## 游标与页预算

已核对方案所引 [MCP官方SDK分页说明](https://csharp.sdk.modelcontextprotocol.io/v2/concepts/pagination/pagination.html)：页大小由服务端决定，客户端回传opaque cursor，续页由nextCursor表达。本项目可借这一机制而保留DSH工具总线。

目录实例UUID与位置足以作非权限句柄，不需HMAC或新游标账本。必须严格解析实例、有限安全整数位置与范围，验证原SID/RID/binding；负数、NaN/非标准整数、跨目录、已退休及畸形cursor拒绝。重复合法cursor可确定重放同页，不能按当前共享集合重新分页。EOF明确为nextCursor=null，不能以空字符串或相同cursor表示结束。

方案已从12KB调整16KiB元信息页预算，与正文12000字节独立，合理。但仍须用实际UTF-8 JSON大小测量，包含version/total/items/nextCursor整个envelope；不能仅按字段数量或UTF-16长度推定一定fit。旧Host的sourceIdentity允许Unicode ID及标题转义字符，URL验证也不等于字节验证；单条若仍超预算，应明确拒绝该不合合同的条目/目录，不能返回空页附同cursor、静默跳过条目或截断URL后假装完整。应测试长Unicode URL及需要JSON转义的标题，而不只ASCII长路径。

每页上限32不构成正文累计32页限制。条目数可能因字节预算减少，nextCursor必须指向真实下一未返回位置；多页拼接不得漏项/重复/变身份。当前纯目录测试47项、17项长中文标题/ASCII长URL方向正确，不能拿它们代替上述最坏字节资格。

## 迟到与畸形provider

list及resolver在调用provider前捕获当前scope/请求，返回后检查signal/current仍同一对象。即使provider忽略取消，迟到页或身份也不能进入成功工具结果。页parser检查精确版本/键、总量与描述相符、条目声明字段/URL、重复ID、条目/字节上限和合法nextCursor；任意额外authority字段应拒绝，不能透传进模型或日志。Native实现负责全目录冻结唯一性，不要求Host另建整目录缓存来验证每次翻页。

正式受控Host正例须从第一轮模型实际发现工具、第二页实际返回非预览ID、该ID经provider.read取得正文、正式事件保留结果四段连起来；伪造ID、停止、owner/游标ABA和迟到页各保留负例。真实Ollama侧栏只测当前合法Native目录，不用提示词教工具步骤；若模型未选择目录工具，如实标未覆盖，不用“回答完成”代替调用资格。

在上述发现合同有实际资格、字节/生命周期边界明确后可小范围实施；此记录不是实现或验收通过。现阶段不选Native容量K，也不重跑无改动Native构建。

## 准入收紧已确认

根代理已独立核对并取消无RID session扫描方案：新独立installSourceDirectoryTool复用既有claimed getter，when仅查询provider.sourceDirectoryAvailable(sessionId,claimedRID)，Native适配器也只接受确切RID；current目录描述留到执行时核对。正式Host第一条模型请求的schema实证保留为必须运行的资格。

超预算单条元信息明确拒绝，不返回无进展空页；实际UTF-8 JSON计量仍保留。两处设计选择已闭合，方案可准入小范围实施，没有剩余方案阻塞。实际代码与测试、正式Host及真实Native合法目录链仍须分别审验。

## 首稿实际实现复审

已比较基线5文件与当前源码，并读新source-directory.ts/source-directory-tools.ts。Native适配器在lease创建之前构造目录，输入验证异常不会留下新Native token；目录依原binding存储，prepared/原owner验证复用上一阶段helper，列表与resolver没有触发正文/Actor/授权。sourceDirectoryAvailable用确切SID/RID及已prepared活lease，不再session扫描。v1/v2不构造目录，原scope/read授权未改。

纯目录复制并冻结4字段，严格版本/总量/字段/ID去重、UTF-8全JSON计量、32项及16KiB约束均存在；游标实例+位置与重复页确定性符合方案。Host工具复用claimed getter，执行前后检查scope/RID/取消并核页total；read_page新增resolver仅在目录描述存在且预览没命中时使用，校验返回项/id，不把工作页resolveCreatedReadDocument结果当允许无ref的目录来源。正式描述进入Host snapshot/payload及capture receipt，Client对描述至少做合法性检查。

69/69源码日志已亲核，包含纯目录和framed11项加原58；这些不能代替尚在补的官方Host第一轮schema/二页真实provider.read资格。fixture缺workspaceCurrentSource握手造成的旧unavailable记录不能算产品红或通过，修正消费所需能力后的qualified日志才有资格。

### Required：新工具的UI消费者遗漏

全src检索list_page_sources当前只有Host声明/说明，没有execution-records消费者。现describe默认readOnly=false、标签“执行操作”，outcome最终默认unknown，成功的合法目录页也会显示“执行操作结果未确认”副作用灰字。新工具应显式归为只读“查看网页来源/目录”，用共享parseSourceDirectoryPage验证合法返回再succeeded；畸形页保持只读失败，不把列目录当正文已读，也不能全局隐藏unknown。需把正式Host工具结果投影到projectTranscript（必要时挂载UI），断言成功无副作用灰字、没有增加正文证据。此为新工具消费者闭环，非另开UI修整范围。

### Required：拒绝无进展provider页

当前Host仅parse页/核total，没有拒绝非null nextCursor等于本次cursor。按本方案“同cursor确定重放”的不可变目录合同，这会导致provider不断返回同一页而没有进展；当前Native生成器正确不能替代Host畸形provider边界。可在工具执行处用当前参数本地拒绝，无需新游标账本；parser也应拒绝items.length===total却还有非null nextCursor的自相矛盾页。须用官方Host malformed-provider负例验证，不只测纯生成器。

其余未发现读取授权扩大。两项Required关闭及官方Host资格完成前，不签本实施单元完成；未改产品、未运行模型/UI/Native。

## 两项修补与正式官方链复审

已亲读当前实现：list_page_sources在execution-records显式归只读“查看来源目录”，仅共享parseSourceDirectoryPage认可的页为成功/空目录，畸形页为只读失败；不把列表当正文证据，也不让新的成功工具落入默认副作用unknown。task-progress与三语文案一致，旧普通Error/unknown处理未全局隐藏。第一项Required关闭。

Host执行现在拒绝非null nextCursor等于当前cursor，页parser也拒绝items.length===total但仍声明下一页；官方Host repeatCursor provider专门返回这个无进展情形，结果为错误且provider.read次数0。恶意extra edge页同样拒绝，私有canary不进入正式事件；不是仅靠Native生成器不会出错来替代消费端守卫。第二项Required关闭。

官方Host正例源码与实际正式日志已核：tools.when记录精确claimedRID且prepareCalls=0时可发现，首个GenerateOptions.tools确有list_page_sources；预览没有source32。模型先收到32项、再收到15项，之后source32经真正provider.read得到BODY，前3条模型请求没有正文；正式用户capture receipt保留{version:1,total:47}。正式结果投影前两条记录readOnly+succeeded且actionNotice为空。这是官方Host/Client加受控47项provider/FixtureModel的合格消费者证据，不能算Native47容量或真实模型主动分页。

停止负例在provider故意忽略signal且延迟返回时，官方cancel先结束该轮，迟到页没有新增成功结果，provider.read=0；随后新输入实际得到56。forged ID、malformed页和repeatCursor均不能成为正文证据。现framed目录归属/冻结/旧版本与原读取隔离、page-tools既有权限、旧预检unknown等组合保持。

`source-directory-formal.log` 实际169PASS、零失败/取消/跳过，46.5秒；标准JS构建日志完成，早先测试brand/故意malformed类型报错不算产品红。当前实际源码未发现剩余Required，可限定通过实现与正式自动组合。当前Native仍10上限、未改Native协议/正文累计上限；长字段测试不应被描述为所有最坏合法元信息都已覆盖。

真实free43尚在运行，实际模型是否选择目录工具、Native合法目录和后续正文链，等待原始日志与截图单独验收；不据169项自动测试签真实或全目标完成。

## free43 原始真实链终审（限定通过）

现已独立核对 `.artifacts/user-acceptance-20261205/navigation/free-b-43` 的原始 report、official-client-events、目录工具结果与当前产品哈希，并逐张查看整浏览器 `browser-window-6.png`、`14.png`、`16.png`。本轮未操作UI、未调用模型、未构建或重复测试。

第一条自然输入“我共享了哪些网页？把标题和网址列给我。”后，首模型工具schema实际含 `list_page_sources`，首prompt有目录描述；实际call/result seq15→16返回Tea、Coffee两项声明元信息，total=2、nextCursor=null，没有正文。两项documentId与各自真实来源一致。第一张关键整窗中回答准确列出两项标题/网址，当前页面和输入框当前页均为Coffee。

第二条自然输入询问茶的加工，seq30→31查找后，seq35→36及40→41对同一Tea文档实际读回1477、11985字符非空正文，四个工具结果均非error。整窗14中当前标签仍为Coffee，右侧有Tea加工正文及来源链接，没有切到Tea抢页，也没有“结果未确认”副作用灰字。第三条转问9乘6，第三轮正式completed且整窗16显示54，当前仍Coffee。原始三个turn/end分别为seq21、46、55，全部completed；不是仅以回复完成来推断目录/读取成功。

另用当前正式dist只读投影这些官方事件：目录记录为只读“查看来源目录”，第一轮不产生正文读取证据；三轮均无actionNotice，第二轮查找及两次读取均保持只读。图6/14/16与投影相符。全套本轮16张整浏览器PNG仍在；本审只亲看上述三张关键图，不声称逐张查看所有页面观察图。

`source-directory-proof.json`所列10项源码、10项运行文件和实际Native EXE哈希已逐项计算比对一致；Native仍为既有receipt041736130Z、EXE SHA256 `2B4EC0B4411AB8D5ED4894F1D893932E663926EECDECE537B8651E02B92ED1D4`，未更换Native协议。当前NativeClient源码为 `943F5CFFC6F7FB5E0FBD68FCAF9D37BC9D376DDA88EC69B3925367FE3F8A155A`，dist为 `9558FC55B02E2F501F0035F1AE2711B2A96D33BCF06A0BEF464353AC4CB95429`。原始报告与proof记录Native进程exit0、gTest1/1、运行时未变、cleanup空、凭据扫描零匹配。补充元信息/展示日志17/17、零失败/取消/跳过已核；与正式169项有重合，不相加成独立186项。

限定结论：本目录工具实现、正式自动组合及当前合法Native两个来源上的真实Flash低思考“自然发现目录→返回元信息→后续读另一后台来源正文→换话题继续”链可收口，没有新增Required。原始report仍保留 `businessAcceptance:false`/`REQUIRES_REVIEW`模板状态，不修改原始记录；此审仅给上述明确范围的独立验收结论。47项32+15分页仍仅为官方Host加受控provider/FixtureModel证据，真实43只有两个来源；当前Native共享10上限、较大成员/不可读成员目录、扩容及整个目标最终三遍综合验收均未据此签通过。
