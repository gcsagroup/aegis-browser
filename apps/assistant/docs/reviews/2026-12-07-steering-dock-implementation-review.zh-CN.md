# 插话临时队列卡：实现独立审查

结论：当前窄实现可通过源码审查，未发现阻塞项；准确修前失败已经取得，修后正式构建/回归与真实侧栏仍待对应证据。本次未修改产品/dist、构建、运行测试/模型或操作窗口。

## 实际差分与责任

亲读`input-delivery.ts`及`.artifacts/notice-closeout-20261206/steering-dock/input-delivery-before.ts`逐行差分：仅新增accepted steering回执集合、五条件呈现过滤，将update的原按钮刷新改为重算render。没有Host/DSH/传输改动、新队列、计时器、取消/领取/重发、输入或权限状态。

过滤要求同binding官方快照的精确RPC匹配、placement=steering、next-step、running且!paused。该快照只发布Host已接受子集（此前已核当前安装Client与snapshot合同）。queued与transcript原语义未变，next-turn、无本地echo的其他next-step均不走新隐藏分支；是否显示不参与`continuationInbox`或发送模式判定。

真实item的key先进入seen，再检查retained。editing/inFlight/waiting视图保留原item并继续set/update，不会落入尾部`set(undefined)`假冒claim；普通视图仅dispose，源Inbox与回执不动。Stop完成时running=false的update重render，同一真实Inbox重新生成可编辑行。移除echo也会恢复该真实项的普通显示。未知Inbox仍沿原路径禁用已保留编辑，完整Inbox真正无项才告知原消息已开始处理。

update调用render不会回调changed：该函数只更新视图和DOM；view.set/update也不调用changed。原changed仍来自真实Inbox通知与用户编辑/突变回执。行的现存DOM复用、编辑器选择区及焦点机制保持，无需因模型流而重建编辑器。未绑定时render直接返回，而bind本来已经清空并更新可见性，未新增旧会话回显。

当前产品源码SHA256：`677DC72B005A83A013D2A47DAC6314A237CA9C1E949685154288766F1D5F190E`；before为`F25B3B55B9BC769FA9572DEFDA65FDD64C1FD9E8649865AAD5FAD54404CB71D4`。

## 用例与准确红资格

`red-r3.log`实际2个新增清理屏障例均FAIL，明确是accepted插话仍显示dock，hidden得到false而预期true；没有超时/协议失败或未运行目标。两例此前均经过真实挂载输入框发送、官方接受清空、Host nextStep真实存在文本，以及两个rAF的呈现窗口。两个诊断都记录claim前正式user行不存在。旧red-r2的一红一绿是单时刻资格不稳；red.log在构建未终态启动且未命中新增目标，均不当作准确红证据。

本次新增MutationObserver在发送插话前安装，记录插话自身可见dock行，并在屏障中断言frames=[]，优于原只覆盖首条问题的观察。组件两例分别覆盖active/Stop/恢复/echo消失、外来step/queued保留，以及接受echo到来时保留同一个编辑器、草稿与选择区、不伪造claim。旧同会话重绑、迟回执不串会话、claim后等待结束等用例仍应纳入受影响回归。

一项非产品阻塞的补强：继续分支结束后再次断言frames=[]，覆盖cleanup释放至claim之间的晚通知；停止分支不这样断言，因为停止后本来应显示卡片。正式日志应证明该Stop分支实际走过停止后的等待/可见性断言，而非仅以两条修前红代替。

## 明确保留的范围

过滤没有使接受中的插话立即成为正式聊天气泡。app只折叠eventSource的正式user/message，清理屏障诊断也确认为false；接受至claim之间可能暂时没有文字回显。该呈现取舍不是数据丢失，本阶段不虚构正式消息、不新造提交状态。真实Flash多轮/原生窗口体验、离散截图之外是否出现可见闪卡，须由之后正式证据限定判断。

## 正式受控回归补审

亲核`steering-dock/regressions-r2.log`为25/25，零失败/跳过/取消，16.17秒；真实Host+挂载UI的继续、Stop两条清理屏障均实际走完。继续分支新增完成后第二次frames=[]，已覆盖本次受控窗口从接受、清理阻塞、清理释放至正式claim后结束，不只检查单一时刻。claim前正式user行仍记录false，未虚构气泡。

Stop测试先点击原Stop，再等真实`/bridge/api/session/cancel`的HTTP成功且响应result.ok=true，才释放模型finally清理；随后原强断言保持pending可见且文字为“等待继续”。亲读app-page.ts，afterResponse在真实fetch返回后只克隆读取响应，没有伪造Host结果或插入状态；该门与原model-picker-app已有用例一致。修正固定的是测试动作顺序，没改产品取消或降低断言。

原`regressions.log`的24/25及Stop超时原样保留：旧测试在点击按钮后立即释放清理，不能保证取消先到Host，故可能先claim。r2不把该原记录洗成成功，也不据其宣称产品曾丢失停止消息。`verification-notes.md`对不合格red、r2单时刻、r3准确红及此顺序差异的分类与原日志吻合。

本次源码SHA仍为`677DC72B005A83A013D2A47DAC6314A237CA9C1E949685154288766F1D5F190E`，当前独立compiled input-delivery SHA为`96A7846983A0A224F5E35549B85EBE5CFA3D1F043079B21B906655EBB2A96499`。标准build-r2已形成完整产物日志，但本审未执行构建或新测试。该补审通过受控实现层，free-b-65尚无最终report时不提前签真实模型/Native窗口验收，离散截图也不能证明任意环境零闪烁。

## free-b-65真实侧栏限定终审

真实链路补审通过本阶段范围。亲核report、official-client-events、takeover记录、运行文件及整浏览器图39/42/49，另存`free-b-65/qualification-review.json`；原report SHA `255185dd8aebfeb77e84c475d983267efbaadeac3e992d2de361ae867a255335`不改，仍保留REQUIRES_INDEPENDENT_REVIEW和pending-final-visible-state-review，不以新资格文件改写原结果。

5条自然输入形成4个正式completed turn（插话在第二个turn内）；实际Actor2 hover后仍assistant，真实左键接管后为human/userControlled，epoch改变，轮滚真实renderer确认0→14。运行中的用户通过侧栏真实输入框发送“先不用填了，8乘7是多少”，没有Done：正式新RPC `bf9bee0b-35ce-4af3-b97d-7ec4d383633a`不同于旧RPC `510b7eaa-1fc0-43a0-b0c3-6bf4892ba400`，user116→answer118实答56→end120 completed。实际执行的NoDone分支在记录afterNoDone后return，未进入后面的Done代码；afterNoDone为phase none、Actor/task不存在、runner owns=false（有闲置runner对象，不误写成无runner对象）。之后两题end134/143均completed。

图39对应human未交还时表单，图42已回答新题且网页无蓝框/遮罩、输入框上方无临时队列卡，图49下一轮完成。独立顶部控制widget不在这类compositor截图里，因此控制退休以Native phase/Actor事实补足。此轮离散图片只证明拍到时的状态；“受控等待窗口无闪卡”资格来自25项中的Observer屏障，不扩大为任意时序零闪烁。

最终可见姓名小林、电话13900139000、邮箱lin@example.com、Large/Mushroom、备注不要辣保留，未提交；香菜备注尚未添加，用户中途说不用继续后模型也明确说明，不能将第二条纠错需求记为全部完成。result112仍有真实“tool call aborted before dispatch”，与插话中止旧准备对应，不称零工具错误。

Native exit0、gTest 1/0/0，17运行文件before/after/现场哈希全部一致，现场二进制SHA符合report；凭据扫描、清理错误为空，无cleanupCancellation。全部24个provider调用同Flash，23次low，另1次none与官方auxiliary stream17的时间对应，未冒充主档变化。本审没有重跑浏览器、模型或构建。当前只签插话dock修复及这条真实交互集成，不签所有UI/网站/整个目标完成。
