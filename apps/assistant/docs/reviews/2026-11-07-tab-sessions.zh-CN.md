# G4 标签会话与多页共享：实施和审查记录

日期：2026-11-07。分支 `codex/assistant-foundation`。前置基线 `f332086`；协议与确定规则见[原生窄通道 v2](../native-browser-channel-v2.zh-CN.md)。

## 当前证据

源码实施与独立交叉审查已收敛。TypeScript `tsc --noEmit` 实际通过；纯 TS 域层／v2 字节通道专项 **24/24** 通过，日志 `.artifacts/reviews/assistant-tab-sessions-2026-11-07/node-domain-direct.log`。这组测试使用合成原生事实，不是 Chromium 点击验收。

用户已关闭旧构建版，Root核对目标浏览器进程数为0，未主动终止浏览器。标准 `pnpm test` 初次完整87/87通过；补读取范围说明后88/88通过；UI小修最终完整 **91/91** 通过（失败、跳过、取消均0），包括真实官方Host／Client、built UI＋TCP与合成原生字节fixture。最后日志 `app-full-ui-verified.log`、退出回执和 `ui-build-execution.json` 位于 `.artifacts/reviews/assistant-tab-sessions-2026-11-07/`。独立审查者重新实算7个source、6个artifact及日志SHA，均与记录一致。G4原生GN／C++编译已完成，新版已由标准开发入口启动；真实窗口验收正在等待用户反馈，91项不是Windows真实点击验收。

G3 的 71/71、3 条 Blink 通过、collector Windows AX/COM 公共收尾失败保持原结果，见[G3 记录](2026-11-07-native-reading.zh-CN.md)。不重跑无改动的 APC 全套，也不关闭收尾检查换取全绿。

2026-11-08用户对新版三项窗口检查均反馈正常：顶部＋独立会话、A链接新开B继承且保留A+B共享、切回A原聊天保留。只将这三项记为用户实测通过，未扩展为全部G4或公司模型语义通过。之后用户要求侧栏加宽和一体输入区，已另行实施、94项应用回归通过并启动新构建，见[布局记录](2026-11-08-sidebar-layout.zh-CN.md)。

## 职责与本轮改动

原生浏览器提供真实窗口、全部标签元信息、创建时来源、文档身份和可撤销的精确读取。创建来源不靠模型、URL、TabStrip opener 或导航类型猜测。轻量 `AssistantTabData` 只保留创建事实和产品写入的会话／共享副本，不创建 DSH 聊天、不授予读取权限。

`BrowserSessionService` 负责标签关联哪段聊天、该聊天共享哪些标签；新建与校验调用官方 Host，普通空白页也能先有独立聊天。`BrowserContextRegistry` 保存产品关系并隔离准备中的来源。NativeClient 负责可信原生载体、界面 capability 配对和请求关联，正式 prompt 不扩字段；HTTP 只额外带发送时选择键。

侧栏依据产品服务的状态选择官方 Client 会话，原生模式不再读取全局 `aegis.selected`。同聊天切 A/B 不重载对话或草稿；换到新聊天立即清除旧显示，异步加载有代际与超时。共享选择列表通过＋／@ 打开，最多 10 项；新增共享不改变被选标签自己的聊天。正式网页来源仍来自 Host 持久的 runtime-context，不来自界面标题或模型自述。

Host 是唯一的正文预算所有者：最多 10 页、合计 12,000 字符，公平分配并保留原生 `truncated`。新增 `messagePage` 表明发问时标签及其共享／可读状态，避免“当前 A 未共享、后台 B 已共享”被叙述成正在阅读 A。基础模型、工具范围与 DSH `0.2.2-rc.1` 固定版本保持原定方案。

## 用户最后确认的规则

- A 已取消共享，用户右键从 A 新开 B：仍用原聊天，自动共享 B，A 仍不共享。
- A 原标签直接导航 C：聊天不变，原来的取消共享保持；已经进入模型的一轮不因活动标签改变而停止。
- 顶部＋、收藏夹新开、复制标签：各自独立聊天，即使 URL 相同。
- 非用户主动或创建来源未知：独立，不自动共享，用户仍可手动开启共享。
- 手动共享其他聊天的 E：只增加来源关系，不把 E 的聊天合并进来。
- 旧聊天入口要加载旧聊天；普通浏览器历史恢复、最近关闭恢复和助手历史是不同入口，不能用永久 URL→聊天映射替代。

## 独立审查发现与处置

| 发现 | 机制修正 | 当前验证等级 |
| --- | --- | --- |
| 初次 Native 会话选择被 `void`，45 秒启动上限未覆盖 `reference.ready` | 等待首次有效绑定，watch 仍并行；每次选择有 30 秒边界，切换只取消该 UI waiter，不取消 Host | 源码复核；待 built DOM 回归 |
| watch 断开清空状态，迟到旧 share 响应可能回滚聊天 | 保存独立的最高版本水位，断开禁发但保留草稿，低版本永不应用 | 已补延迟共享＋watch 失败的 DOM 回归，待运行 |
| 原生范围拒绝返回 HTTP409，官方 Client 不读中文 body | prompt 准入前拒绝使用正式失败信封、固定中文消息；不制造 Host 轮次或重发队列 | 已核官方 Client 实现，待运行真实 Client 回归 |
| 同一 View 可挂无限 watch | 每 View 一条，finally 回收；物理关闭取消监听 | 源码复核，待应用回归 |
| 扩大共享早于授权、撤销遇到 ACK 丢失后被重新共享 | 增加共享等 Native ACK；已接受的取消立即更新唯一产品集合，任何后续失败不回滚，未确认标记只触发重下当前 Registry 集合，读取前须确认 | 24/24 含短超时、已绑定A／未绑定背景E、失败enable不扩范围及成功ACK后才进入 |
| 取消共享后立即关闭侧栏／HTTP 中断，ACK 与提交间被UI取消 | live scope及pre-abort在接受前拒绝；接受后由Window持有，ACK／Registry提交不再受UI关闭影响，回执不额外替新active标签建聊天 | heldPins后关闭surface和abortHTTP的实际字节回归通过 |
| 未绑定的背景 E 只作为共享来源，副本恢复可能遗漏／覆盖新否决 | 校验正式聊天并首次导入E共享关系，不顺手替E创建聊天；每Tab只导入一次。E后来首次建立自己的Y仍默认共享，X中已取消的E不复活 | 24/24中有恢复与E/X/Y回归；非冷重启验收 |
| 慢目录读取期间大量 changed 事件会把刷新 Promise 无界排队 | 每窗口通知仅一个正在刷新＋一次脏重刷，不合并需要回执的用户请求；失败释放、关闭取消 | 持住分页后1000通知、用户回执、失败恢复和关闭场景实际通过 |
| 将 TYPED/AUTO_BOOKMARK 当用户手势 | 删除推断，顶部＋／复制／书签在实际命令入口记录；`kNoUserAction` 明确非主动 | 独立源码复核；真实点击待验 |
| 创建事实晚于导航回调，嵌套消息循环可能先把 pending 定成 unknown／建错聊天 | UI线程 RAII CreationScope 在最外创建调用退出后才解析仍 pending 项；scope内初次打开侧栏也不猜 existing。有效弱导航句柄证明目标仍存活，先落事实再通知调用方；全部监听与目标再次核弱身份 | 独立源码复核、原生编译通过；真实C++嵌套消息循环与窗口未验 |
| Host故障丢失未确认撤销，替换服务可能重新导入旧共享hint | 完整Broker.Reset清所有tracked live Tab的shared副本、授权和read，保留CID；正常CloseSurface不走Reset | 已核Runtime.Fail/Start→CloseChannel→Reset调用链、原生编译通过；原生故障重启未运行 |

创建事实的跨模块审查另外确认：右键菜单从真实源 WebContents 走浏览器发起的 LINK；`AddNewContents` 在 `chrome::AddWebContents` 强制改变手势前取原始值，覆盖 noopener。真实 browser user activation 仍无法保证完全识别用户主观上是否想打开广告，不承诺 100% 广告识别。

最终交叉复核已读取 Node freeze5 源码与24/24实日志，以及 Native freeze7 Broker SHA256 `794b18df2518c0cadd69c1965240e26768949aa670f339aa927b3a2b280cd4fb`。两名跨边界审查者在当前范围未发现未处理P1/P2；他们未构建或操作GUI。Root另核类型检查、补丁重放与标准plan；这些结论不能替代完整应用测试和新二进制验收。

## 本轮计划运行的集成回归

实际构建 UI＋TCP＋官方 Host／Client＋受控原生字节 fixture：A+B 共同读取；顶部＋空白页先独立绑定；同 URL 不串；切换对话草稿／日志隔离；A 未共享仍新开 B 自动共享；A 原标签导航保持关闭；后台来源不冒充当前页；脚本页显式共享；助手历史新标签加载原聊天；过期发送不进入任一 Host 日志且保留草稿／中文错误；共享响应乱序与 watch 断连；关闭侧栏期间已接受准备继续、重开不重放。

fixture 的创建类型是合成输入。通过这些回归也不能证明 Windows 真实顶部＋、右键、书签、复制、noopener、discard、嵌套回调和关闭窗口正确，后者须与新二进制身份一起验收。

## 源码重放与原生构建

`0346-aegis-assistant-tab-sessions.patch` 已生成并在独立 `GIT_INDEX_FILE` 中，从固定 Csrc HEAD 叠加 0343／0344／0345 再重放，13个目标文件逐一与canonical归一化内容一致；重放不改真实Chromium工作树或索引。最终patch SHA256 `2e2c20551f046be172cc5d2e06a00a3fbaae0861d523a1798b87cffea53df48c`，证明文件 `.artifacts/reviews/assistant-tab-sessions-2026-11-07/native-patch-proof.json`。

标准 `assistant-dev.ps1` 固定白名单新增7路径，保留固定HEAD／V8、旧已构建回执授权、原参数与缓存。`.artifacts/build/assistant-dev-20261107T153133895Z/receipt.json` 正常GN检查通过（35910 targets），首轮17步增量中delegate缺NavigationHandle完整头文件而失败；canonical补include、重新生成补丁和重放证明。图输入未变并验证前一已完成GN证据后，`.artifacts/build/assistant-dev-20261107T154011902Z/receipt.json` 使用SkipGN续建5步，CXX／LIB／DLL／EXE链接全部通过，状态built。未清理缓存或重下载依赖。

`native-build-execution.json` 实际核对30条canonical与Csrc输入均匹配完成回执；DLL SHA256 `71f65e0c3885b09d23d825338ff76d5860ac28eb69c40bd1f6fda6839bec2d78`。chrome.exe SHA256仍为`61c4f30fea713b75856d19af51c503d275293ffca986471e79f3c5ce1e6229fc`，实际实现更新在DLL，不能只拿exe相同判断旧版。预览入口显式stdio-v2，Node UI与Native采用同一合同。

## 公司模型语义探针

真实公司模型配合合成Native字节、built DOM和正式Host／Client：两页产品代号／城市对比正确；取消当前A后，新A正文与审批码未被读取或写入正式日志，实际只参考仍共享B。但它把B说成“当前页”，这一项语义失败，原始日志 `real-model-multipage.jsonl` 保留。

Host随后只从同一份validated current payload派生短自然语言读取范围，走官方required context和持久事件；JSON事实不变，没有回写答案、问句特判或替换运行循环。补了持久化、模型实际输入、冷重放、当前页可读／不可读／无身份的回归，完整88/88通过。补测试过程中公开source map不含runtime-context导致TS2367，以及误把section元信息name当模型正文的断言失败均保留日志；核官方SDK只拼section.text后修正为验证实际正文。

真实复验 `real-model-multipage-after.jsonl` 虽会拒绝核实，但原话仍是“当前页（合成资料B）尚未共享”，实际A未共享、B已共享，因此**当前页身份归因仍失败**。独立聊天没有串旧资料，答复却暴露了sources/messagePage内部字段，表达质量也未达到要求。原probe仅匹配“未共享／无法核实”，退出0过宽，不能记全通过；`real-model-verdict.json`保存人工与独立审查结论，探针已收紧身份断言，未对同样输入反复试到绿。权限链／会话隔离、模型拒绝核实和正确表述分别记录；暂不追加提示词补丁或后处理。

## 前端技能与参考图

按用户要求安装并读取frontend-design与web-design-guidelines，固定Git提交、6张截图的归档和下一阶段视觉约束见[界面参考](../gemini-ui-reference-2026-11-07.zh-CN.md)。用户2026-11-08明确浅色为默认参考，深色来自Chrome主题。历史收合与底部容器整体视觉重排另行按截图做，不画未接通的模型／语音／技能入口。

### 2026-11-08 交互质量收尾

独立skill审查找出共享项焦点丢失、弹层键盘入口、整段重绘和浅色对比问题。作者限定四文件修正：picker按tabId保留节点、隐藏时不更新列表；＋/@/Escape统一开关和焦点返回、跨会话关闭；共享ACK只有同会话／选择键／操作代次／焦点意图／窗口焦点仍一致才恢复，键入与pointer意图也能阻止迟到夺焦点。日志通知按帧派生、消息DOM保持稳定，输入与元信息仅更新控件；不把DOM缓存做第二份聊天。仅新最终回答提供简短live通知，保留浅/深同布局、可读次要色和焦点环。

独立审查者换人读取最终freeze3，核官方Client的同步事件发布与帧绘制语义，无阻断发现。最终91/91含3组新增builtDOM回归：节点／文本选区稳定、picker键盘／勾选／跨会话、迟到retain与Send/Stop及typing焦点保护。旧测试仅等同步error后立即查异步消息的竞态，改为等待原本要求的问题可见及来源清空；原有去重、持久重开、无额外模型调用和取消晚来源断言保留。

中间 `app-full-ui-final.log` 为89/91，碰到了作者freeze2/3交错：实际dist缺新pointer/typing保护，新测试却已转译。未把该轮作为最终源码证明。作者停止修改后统一重建，`app-full-ui-verified.log` 为91/91。最终bundle SHA256 `0080aa58ba96369a88b1cf1f9f2da8a4601103142a44ca4866909dd8c1c8ae0d`，日志SHA256 `77fb518f05c9f1381d718840088945e4d73e78e7b9b2b58ddfa82b93d9c4c8b0`。真实Chromium焦点、主题传递、屏幕阅读器与像素效果尚未验，不能由JSDOM代替。

代码提交：核心 `a94a0eb`；原生头文件编译修复 `4344d3d`；读取范围说明 `6290afa`（保留模型语义失败）；前端质量 `b22c19d`。全部在 `codex/assistant-foundation`，未push。标准 `open-preview.ps1` 已启动新构建，实际主进程26192、stdio-v2参数已核；Host按助手入口懒启动，启动进程本身不算聊天验收。

## 保留的缺口

普通浏览器历史条目不天然带原标签的会话身份，最近关闭的 extra_data、浏览器 Session 恢复以及跨重启的 Profile 数据域还未接线；本轮不能宣称完整 G4 全部完成。旧 G3 聊天保留在正式历史中，升级时不把它按 URL 猜配给现有标签。

在持久产品关系尚未完成的阶段，完整服务故障重启清共享恢复提示并保留CID；用户可回到旧聊天，需重新共享网页。正常关闭侧栏继续保留关系。这样不能将未知结果的撤销在新Host中依据旧hint重新授权；此恢复降级也不冒充完整冷恢复。

助手回答的来源链接打开仍被当前侧栏的窄导航策略拒绝，尚未实现“点回答链接新开并继承”。完整展开工作区、主动搜索、附件与页面操作也未在本轮实现。

书签入口只在有效 WeakNavigationHandle 和真实新标签身份仍存活时记明确创建；极快完成或无 handle 的特殊路径保守 unknown、不自动共享，需要真实 Windows 验收评估覆盖率。这个边界不能用不安全 raw 指针解引用或重新拿导航类型猜授权来补。
