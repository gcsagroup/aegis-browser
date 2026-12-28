# 普通新标签自动共享消费者：独立准入审查

结论：按 `2026-12-07-created-tab-consumer-plan.zh-CN.md` 的窄方案可开始实现。此为当前源码与方案审查，没有运行 Native、模型或 UI，也不代表功能验收通过。

## 已核实的事实

- `assistant_tab_data.h:63` 当前创建快照只有可空 SID；`assistant_tab_data.cc:183` 在创建前取得该值。没有创建窗口代际或一次消费事实，不能直接循环读取此字段后补共享。
- `assistant_browser_broker.cc:1009` 为每个实际窗口的 WindowContext 生成随机 UUID，并保存实际窗口弱引用；Reset/新建 context 会产生新 ID。因此快照冻结 `{context_id, session_id, manual_version}` 足以验证窗口及当前 Broker 代际，无须新增另一个窗口所有者对象或 SID 主库。
- `assistant_browser_broker.cc:5245` 已维护每 SID 的手动共享高水位；`5296` 只在真正 manual 提交处推进。创建期间允许嵌套 UI 循环，故必须在同一次创建前查询中冻结水位，不能等 SetCreation 最终落地才读取。
- `context/pins` 的完整提交链位于 `assistant_browser_broker.cc:5177` 起，已覆盖原文档一致性、私有 Actor 保留、共享元数据、读取退休、v3 单目标授权代际与通知顺序。Native 在 Changed/SyncTabs 另行修改 grant 会重复这段职责。
- `session-service.ts:154` 的 syncMaterials 是 Native 共享事实的被动投影，不通过刷新重授权；现代 ensureSource 只处理物理关联，不生成正式聊天。消费者应继续复用这两个边界。

## 选用方案与必须保持的合同

1. Native 保管一次创建意图，Node 只消费能力明确支持的元信息。Node 先 verifySession，按冻结 SID 批量调用已有 pins 的 created 意图；不能取晚到的当前 SID，也不能复活旧按页 create。
2. Native 同时核对真实 context ID、原 SID、原 manual 水位、用户创建类型、实际同 Profile/窗口 tab 与未消费状态。A 创建后切到 Y，只能增加 A 的资料；跨窗、context 重建、手动共享已推进水位时拒绝旧意图。
3. created 仅允许增加准确目标，保留旧全部 pins 和旧文档；不借创建消费更新别页文档或授予 CU。所有验证、容量和溢出检查先完成，再在无外调提交点消费标记并提交原 grant 链，任何回调前须已是完整事实。
4. ACK 丢失只按 Native catalog 的已提交事实投影，不做本地乐观授权。拒绝、满额、未知 SID 或短暂并发不能让整个 refresh 或下一轮聊天失败。
5. discard 复制原快照及消费状态；detach 退休意图，拖回原窗口也不能复权；关闭后的 history/restore 不恢复该意图。脚本、任务、existing、unknown、KnownEmpty 不获得用户新标签的自动授权。
6. 原 RID 的冻结来源和十页预算不扩容；新资料留给下一次请求。私有 Actor 与 v3 读取的连续性仍由现有提交链证明，SourceBound/借用页等旧门禁不放宽。
7. 若其他既有路径已共享目标，created 的 same/no-op 可只消费真实意图，或由消费者忽略；不可先撤销再加入来完成消费，否则会错误轮换授权代际。

## 本阶段边界

当前十页上限不改。满额不驱逐旧资料、不假装已共享、不消耗未提交意图；这仍不是目录与读取预算分离的完整验收。后续手动共享按更新后的水位优先，不能因后来出现空位重放被取消的意图。

已接创建入口是 NewTab、Duplicate、书签及 Native 确认的用户链接。地址栏等尚未携带可靠快照的入口保持未知，不根据 URL、transition 或旧物理 binding 猜测；不能把本步完成写成所有入口都已覆盖。

先取得 Native/Node 的正负与乱序资格，再进行真实侧栏验证。旧 UI 冻结轮、退出失败、Markdown 勾选状态丢失和填表工具反馈缺口均继续保留，不由本阶段覆盖。

## 初稿代码审查：提交前须补的两处边界

此节记录初稿所见，未运行测试，也不把候选修补当成已验证。

1. `assistant_browser_broker.cc` 初稿 same/no-op 分支在 `Changed(context_id)` 后继续读取 `old->second.revision`。Changed 会同步检查 preview、退休 runner、检查 capture；这些已有外调可重入并销毁 context，不能跨调用保留 grant 迭代器。须在首个外调前冻结结果，之后按既有 weak/relookup 规则处理。资格应包括 same/no-op 创建消费的重入，而不只正常返回。
2. manual same/no-op 会推进高水位，使未消费的 `createdSharingSessionId` 从 catalog 消失，但初稿只对 created same/no-op 调用 Changed。新字段是目录事实，不能在同一个 catalog revision 下改变；否则分页及 watch 的版本合同不成立。须验证手动 no-op 否决 pending 创建时，目录版本同步变化且旧分页不能继续。

除此之外，初稿的 typed 快照、按 SID 分组核实、十页内批量、严格保留旧文档、Native 一次消费及无乐观投影的职责方向与准入方案一致。后续以实际回归和正式恢复产物为准，不提前终签。

### 初稿修补的源码复审

两项已在源码关闭，待正式测试：新 CatalogChanged 只推进目录版本并投递弱通知，不同步调用 preview、Actor 或 capture；same 分支先冻结结果，manual 与 created 的 no-op 均发布新目录版本。新增手动 no-op 用例还要求旧 revision 分页准确拒绝，重复同版本手动意图不再推进目录。

created 更新现在从 Native 原 grant 克隆旧 documents，Node 仅提交新成员的文档；旧文档不存在时也不顺带续权。现有 pure-add 比较继续拒绝旧 pins/doc 的变更，未发现该修补新增的权限扩大。应补真实 HTTP 文档资格证明新分支：旧 A 导航后 grant 文档被擦，新增 B 不应恢复旧 plain source-read 对 A 新文档的授权；显式夹带 A 新文档的 created 请求须拒绝且不消费意图。这里不禁止仍有 membership 的页面凭 fresh v3 proof 重新核对当前文档；reference 路由本来不依赖 grant.documents，不能写成“任何新文档都不能读”。此建议仅覆盖新分支，不要求重复无关大测试。

### HTTP 与真实创建命令资格的源码复审

新增 `CreatedSharingPreservesSourceGrantWithoutRenewingNavigation` 的目标准确：先以真实非空 A 文档 grant 读取正文，加 C 后 A 的 edge 与正文保持；再让 A 同 URL 换文档，夹带 A 新文档的 created D 请求必须拒绝且不消费 D，只提交 D 后旧 plain context/read 仍拒绝。最终结果须由正式 Native 运行确认。

ScenarioUserInput 的 new-tab 改为真实 `chrome::NewTab(kNewTabCommand)` 后用 NavigationController 的 typed LoadURL 请求目的页，补足真正用户命令的创建出处；回执仍只证明创建/选中，不声称加载完成。该测试入口不直接写快照、共享或 grant，属于资格修正。旧 free30 由 AddAndReturnTabAt 低层插页得出的负例继续保留，但不能据其断言已经覆盖真实 NewTab 命令；当时消费者尚未实现的源码事实不变。

## 实现层限定终审与首轮真实证据

已独立解析正式 Chromium summary：`created-consumer-native-formal-summary.json` 的 111 项均恰一次 SUCCESS，耗时合计 189100ms；与前一阶段 `material-v3-native-final-summary.json` 比较，原105项零删除，准确增加上述5项创建用例及1项 HTTP 文档资格。

正式 receipt 为 `assistant-dev-20261207T030027525Z`，状态 built。现场实算测试 EXE 为 `035D85E8BFC6229BA8F2ACC410270B6306266B746906F0517540B0C0E9C3B5D4`，匹配 receipt/proof；Chrome EXE/DLL 同样匹配。Broker、TabData、browser_commands、bookmark_utils_desktop 的6项相关 Native 输入在主仓 canonical 与构建树中均符合 receipt，未延期覆盖。

Node 正式组合13文件148/148、零失败/取消/跳过；相关3项源码、3项 dist 模块及 UI bundle 共7项现场 hash 全部匹配 `created-consumer-node-proof.json`。实际服务消费者条件变异使首个批量测试准确缺少 C/D 而断言失败，源码 SHA 已恢复。源测试组合不与正式组合重复累计。

据此实现层可限定通过；不等于全部浏览器手势、容量阶段和最终综合验收通过。

真实 free-b-34 由真实 NewTab 命令和实际挂载侧栏完成6组、4次自然 Flash low 对话，保存32张整窗。图6可见 Coffee 无手动 checkbox 即成为第二份资料；图14取消后切回仍只有原资料；图16新聊天的 Coffee/Chocolate 独立成组；图30回旧聊天只保留旧 Tea 资料。源码确认自动正例没有手动补共享，两个 SID 的正式事件单独保存；批准观察器仅响应已正式入库的 RID→SID。

第7组原始 FAIL 保留：实际 close-tab 回执为 accepted/dispatched=true、close-requested、settled=false，脚本错误要求同步 settled=true，因而没有执行后续 Y 历史断言。图32拍摄时目标 Chocolate 已消失，但该图不能替代尚未运行的历史检查。该轮 Native正常退出、gtest完整通过、运行文件不变、凭据扫描0；不能把6/7改写为7/7，也不能把异步关闭派发判为产品关闭失败。

## 真实创建消费者限定终签：free-b-35 / free-b-36

已独立核对两轮 report、官方事件、实际执行脚本、Native 回执及整窗截图，不以汇总 proof 代替原始证据。

free-b-35 的7组均 PASS，4次正式 Flash low 对话均 completed，两个 SID 的 journal 分开保存，35张整窗。修正后的 close helper 先接受实际 close-requested/settled=false，再等待 Native catalog 中目标 tab-3 确实消失，随后才点击 Y 历史。最后实际状态为 Y=`session-63d3b09a-bfc5-4cdc-bfd9-e7a284b0ebcf`、tabs 仅 Coffee/Tea、sharedTabs 仅 Tea；图35可见同一结果。故“关闭页后切回历史不复活”已有真实资格，旧 free34 的6/7仍原样保留。

free-b-36 使用一次显式 provider 传输 gate：首条真实 Flash POST 在正式 RID 已入场、原 Coffee 资料已冻结之后暂缓转发，真实 NewTab 命令打开 Tea；脚本没有手动 checkbox 或直接 pins 补共享，只等待真实 catalog 自动增加 Tea。03:14:51.853Z 的共享 checkpoint 仍为原 RID 运行中、事件序列13；gate 03:14:52.196Z释放。此为受控网络时序加真实模型，不冒称不受控竞态、renderer pending-read 或物理 CU。

官方 user/message seq8 的原 RID `52587db3-0c6f-4f37-af25-78443cf9c403` 仅冻结 Coffee；新增 Tea 后，seq26/28/33/35/50/55 返回同一原 Coffee 文档 `88606430-c453-4bb5-876d-07c1f721c783` 的真实正文，字符数分别11986/2711/4926/850/4293/3704，均晚于共享 checkpoint。seq60正常 completed。下一 RID `45663622-3fa2-42cc-81ed-edfbb4e9a486` 的 seq66 receipt 才包含 Coffee+Tea；seq75等真实读取 Tea 文档 `0a468e87-9d67-4e65-8d43-4ad151b2c80c`，seq107 completed。前后 Native 会话和 view stamp 保持、原 Coffee 五项文档身份保持，用户 active Tea 未被抢回。图4显示原回答仍运行且已共享2页；图43显示回答完成、Tea仍为当前页。

该轮首轮 seq39→40 有一次 read_page protocol-error，不能报告零工具错误。请求引用 offset37357/section20 在此前成功工具结果的结构化引用中没有 exact match，后续 seq49/54成功读回同一 Coffee 正文；本审查只确认已恢复，不据此认定产品缺陷已经排除或必须归因模型。截图名称中“still-on-coffee”是脚本遗留文字，实际断言与截图均为新增 Tea；以实际状态为准。

两轮 Native 均 code0、gtest1项完整零错误、非强制退出，运行文件内容未变、凭据扫描0、Client cleanup 无错误；各只有1份复用的 Flash low header 配置，不按对话次数伪计 header。free36保存43张整窗。

结论：本阶段可限定收口——已接入的真实 NewTab 创建自动随所属会话、取消不复活、新聊天/历史资料隔离、关闭不重建，以及在途 RID 原范围不扩张但下一 RID 可读新增资料。未新增 Required 阻塞项。十页上限与目录/读取预算分离、未接创建入口、冷恢复/持久化、旧 UI/P1 缺陷和最终三遍全量真实综合验收均未因此通过。
