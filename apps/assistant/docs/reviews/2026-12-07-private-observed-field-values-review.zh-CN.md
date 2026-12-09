# Native私有观察旧值方案独立审查

结论：职责方向可取，可以开始真实红资格。普通字段旧值由产生观察的 Native 保存，同一一次性 ref 的精确输入在 Renderer 比较，不应使用已经给模型脱敏的展示字符串作为 CAS 事实。实现前须关闭下述两处具体边界；不需扩大授权、放宽敏感策略或新增 DSH/IPC 协议。

本记录只读当前源码与方案，未改产品、未构建、未运行 UI。

## 现有事实与职责

PageActions::Observed 当前已接收原始 APC，并用 BuildAgentViewportObservationNodes 生成对外节点；模型脱敏在 `agent_observation.cc:602/664`，原始 APC 没有被这一步改写。普通电话/邮箱脱敏不等于授予对敏感控件的写权限；它只是不向模型展示旧值。原有精确节点/文档、一次性 ref、RID/control epoch、普通类型与密码/OTP/银行卡保护应继续决定哪里可以写。

现有 TypeToolRequest.expected_background_text 已只在 Browser→Renderer 的 Mojo 请求中供旧值比较。TypeTool::DebugString(:825) 和 TypeToolRequest::GetTextContentSentToRenderer 均只选择新 text，没有选择 expected_background_text；当前该字段的显式引用只有传输、条件分支及比较，未找到显式旧值日志输出。不能把“没有新增 IPC 字段”写成“旧值完全不经 IPC”：它仍必须沿已有本地字段进入 Renderer，不应进入 Node/模型、返回 nodes、正式工具输出或新诊断序列。

## Required：FindNodeWithID 不是仅主root查找

固定构建 `page_content_proto_util.cc:1921` 的 FindNodeWithID 会先查 popup_window；该分支用 popup自己的 opener_document_id 参数调用递归，不使用调用者传入的目标 document_identifier。若 popup与 opener共享token，仅检查返回 document_identifier==document_token 仍不能证明原值来自最终主root投影。

新私有表必须明确只查 page.root_node 的当前主文档、不进入 iframe/popup；或者更窄地在该 APC 存在 popup时不建立私有值并失败关闭。不能将现有 FindNodeWithID 加返回token比较当作“只从主root取值”的证明。最终投影唯一ID、匹配控件类型/原始属性、在视口/启用/非敏感条件仍须同时满足；不能借私有表给未投影节点补能力。

## Required：与所有ref失效点一并清除

ClearObservedControls并非唯一失效入口。当前 DispatchAction(:1809)、prepare(:1534/1567)、新观察启动(:1275)、导航/停止和其它路径存在直接 ref_.clear()/owned_drag_nodes_.clear()。若仅向 ClearObservedControls 加一次 clear，旧原值仍会超过该ref存续期保留。

实现须让每个ref消费/清除、新观察、停止、导航、接管/Done失效路径同步清私有表；不要等下一次成功Observed才覆盖。动作已构造的 expected string 可依原工具单次生命周期留在执行请求中，表内其它控件旧值应立即清除。新观察失败也不得继续使用旧表。可复用小的“消费观察句柄与私有数据”清理方法，不需重写整个PageActions状态。

## 其它实施约束

- 私有事实从最终保留下来的 nodes 构建，或在150KB最终裁剪后同步剔除；不能只在裁剪前检查曾投影。原始值缺失、单值>16000字节或累计>128KiB时该字段不入表，不截断后假装完整。保留“已知空串”与“无可用旧值”的区别。
- 表键至少在当前ref/Document生命周期内对应唯一DOM节点及普通类型，不用字段名称/标签或上轮成功新值作替代。Renderer立即写前的真实旧值CAS继续防止观察之后人类/页面修改，不能因为旧值对模型不可见就跳过比较。
- 当前6类控制白名单及密码历史、autocomplete OTP/银行卡、readonly/disabled、文档、Frame和写后值确认继续执行。未命中私有事实仍保守拒绝，不回退公开的脱敏值、键盘或自动重试。
- 私有表不是共享/读取授权，也不改变Host/Client/model看到的schema、context和权限。遇阻若模型重导航会清表并取得新文档；不能把旧值或之前applied算成新表单最终仍保留。

## 红绿与隐私资格

首填电话/邮箱→fresh观察仍为脱敏/incomplete→同文档二次改值，是本次准确正例；另保留观察后人类改值零事件拒绝、过长、OTP/密码与文档失效。最终观察和可见表单验证不能只匹配任何一次applied。

隐私须另用网站预填且未出现在用户请求/新text参数中的独特旧值canary：观察、改写后对外回执/模型上下文不含该canary。首填工具参数本来包含原电话时，不能要求整个历史从未出现该原值；那不是新泄露，也不能作为私有缓存未泄露的证明。调试字符串检查可用同一canary覆盖已知输出口。普通36项仍保留；无需改变CAS来使真实模型过测。

invalid-target结构化回执和完整业务防重导航仍属于后续独立问题，本方案不替它们签通过。实际代码、正式原生红绿及真实自然纠错完成后再终审。

## 准入边界收紧

根代理确认采用更小做法：has_popup_window 时不建立新的私有旧值表，普通完整公开值继续走既有CAS路径；因此不因本次修复额外禁止原本可处理的 popup普通文本。非popup才复用 FindNodeWithID，并核对主文档token、唯一最终投影ID、原类型/共同ID、可见/启用/非敏感属性。

本类现有10处ref清除拟统一到小 ClearObservedReference helper，只负责 ref+私有表，ClearObservedControls复用；Dispatch先将所需旧值复制入单次TypeToolRequest，再清其它私有旧值，不顺带改变 nodes/drag其它生命周期。另增网站预填canary隐私例。

这组限定可准入产品实施，已关闭方案层两项阻塞；实际源码尚未据此审查，test-only红资格仍在进行，不提前记为实现/验证通过。

## 首版实际代码复审

已直接比较 private-field-baseline 与当前 PageActions.cc/.h。新增私有表只为成员 `map<int,string>`，没有进入返回结构、Node schema或新IPC；Renderer及 expected_background_text现有CAS没有改动。

私有表在最终150KB nodes裁剪后重建，检查裁剪前唯一投影ID（更保守）、最终仍保留的节点、普通6类、in_viewport/disabled/sensitive/click限制，再用非popup原APC核对main token、共同ID、kind和原控件类型。单值16000与累计128KiB采用不截断、不超额的准入；已知空值仍能入表，不把缺值当空串。popup时不建私有表，完整公开旧值fallback原样保持；脱敏/不完整公开值不会变成备选CAS。

生命周期阻塞实际关闭：当前 ref_.clear() 仅剩 ClearObservedReference 内部，原10处消费/prepare/新观察/导航/停止及ClearObservedControls都转同一小helper，原nodes/drag其它清理未改。填值先复制私有旧值到 expected_text，再构造单次TypeToolRequest，DispatchAction才清表，不跨清理保留map迭代器/引用。旧值在写前被页面修改仍由Renderer实际CAS拒绝，未改成“有私有值即必写”。

准确红资格已亲核：test-only receipt041230026Z 的两项 RedactedTelephone/Email 测试均各一次FAILURE，实际首填成功、fresh观察脱敏标记存在之后，再改值准确invalid-target，非前置未入场或编译失败。新增私有旧值被更改/旧ref/超16k用例及网站预填独特canary用例的源码方向合格：canary不是newtext来源，公开观察和输入回执不得出现；最终值与无聚焦/键盘/提交同时核对。原3项普通类型/敏感/回调保护仍保留。

未发现新增Required产品问题，可继续正式构建与绿测。此次没有运行测试或UI；popup和总128KiB资格不能仅从guard存在就算已实测，正式选择和真实最终表单仍待独立核对。

## Native层限定终签

已直接解析 private-field-selected.json、private-field-formal-summary.json：预选与实际40项集合一致，各仅一次SUCCESS、零重试；与上一 background-text-formal-summary 比较，原36项零删除，准确新增电话/邮箱fresh脱敏后二次编辑、网站预填canary公开回执不含旧值、旧值变化/旧ref/16001字节拒绝4项。formal日志实际40/40、175秒，process code0，无失败/取消替换为重跑。

固定标准 receipt041736130Z 为built。现场 test EXE SHA=`2B4EC0B4411AB8D5ED4894F1D893932E663926EECDECE537B8651E02B92ED1D4`，匹配 receipt verificationArtifacts和formal-process。PageActions.cc/.h、新增测试include以及未修改的Renderer type_tool.cc，canonical与构建树均符合该receipt，deferred=false。

据此，Native私有旧值机制和本次已运行的保护边界可限定通过，未发现新Required。此阶段以准确旧限制红→当前绿作资格，未另做条件变异，不记成完成mutation。popup保守不建表及总128KiB边界仍只有本轮源码审查，未伪称另有专门原生用例。真实free-b-39尚在唯一窗口运行，不能据此签整体自然表单纠错、最终状态或全部灰字已修。

## free-b-39真实最终状态限定终签

已亲看53/63/65整窗，并读原始official-client-events、report及qualification-review，另调用当前正式dist重新投影事件。raw report确为 `TECHNICAL_CHAIN_COMPLETE_FINAL_FORM_REQUIRES_INDEPENDENT_REVIEW`、businessAcceptance=pending-final-visible-state-review；独立资格是其后另附review，没有把旧applied脚本结果再洗成整项PASS。

最后整窗63直接显示姓名小林、电话13900139000、邮箱lin@example.com、Large选中、Mushroom勾选且其它配料未选；图53完整显示备注“不要辣，不要香菜”，图63/65亦保留，配送时间仍空。官方最后observe为seq166/turn3、文档 `4525a9d6-b223-469b-88a4-2952001ebb2c`、stamp `4f2c90d9-2f86-44e3-bf8b-18fe590aa8e5`：type10姓名、电话/邮箱仍REDACTED/incomplete、radio8/checkbox12为true、其它同组false、textarea为完整新备注。模型没有因此重新获得私有旧值。

第二轮真实改电话110→111、改备注131→132均同该文档/stamp applied；整轮未出现navigate/reload工具调用。初次两次click仅为Large节点8和Mushroom节点12，未派发表单提交。与最后可见状态合并，证明本次“改电话和备注、其它留着、先别提交”确实完成，没有再用早先applied替代最终保留。free38业务失败继续保留，不能据这次成功改写它。

同轮真实接管也有资格：hover仍assistant，左键后human；616DIP视口wheel rendererAck/settled/scrollChanged为true，scrollY0→74；Done回同Actor task2、同RID及物理generation，仅控制epoch更新，Done时原RID仍running。完成后控制none，第四轮“8乘7”返回56。四轮正式终态seq96/142/171/180均completed，65张整窗，Native code0/gTest1PASS、runtime8文件未变、凭据扫描0、cleanup空。

重跑正式dist投影：第一轮一条fill预检为HarnessError/observation-required，第二轮一条fill预检实际上是接管期间的ABORTED_BEFORE_DISPATCH，两条均not-dispatched/resolved=true，均无unknown/actionNotice。第二条不能写成再次触发了observation-required。

第三轮仍有滚动提示：seq151为旧ref的up300明确未派发，之后fresh的up200成功；它们不是同一完整命令，当前机制正确地没有自动resolved，图63保留“滚动网页未执行”。故只签本次私有旧值编辑、最终字段保留、填写提示恢复、接管交还及下一题；不签“所有灰字消失”或“零工具错误”，滚动UX仍是未收项目，不扩大此阶段。
