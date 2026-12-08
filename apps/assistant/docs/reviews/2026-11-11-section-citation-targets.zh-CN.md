# 原文出处与章节跳转目标：实现中

结论：出处不能只增加一个看似精确的链接。工具需要交付真实位置，模型选择与结论相符的证据，界面打开用户点击的链接；“页面存在、工具取到、模型收到、理解正确、链接实际跳到目标”分别验证。用户明确此要求不限于长文本，引用样式不能替代证据获取或迫使普通聊天调用工具。

本记录对应 v3；查询测试已执行，转换测试对象已编译。Renderer 7 项定向回归已实际执行通过，Chrome 主程序也已完成编译链接。源码、受控测试与 Renderer 回归本身不构成真实页面验收。随后另有用户手动操作的 [RFC 定向读取及新标签页定位成功样本](2026-11-11-live-directed-reading.zh-CN.md)，不扩展为所有页面已通过。当前状态及模型失败分类统一见 [ADR-009](../ADR-009-long-document-retrieval.zh-CN.md) 与[BA 汇总](2026-11-11-ba-expanded-and-recovery.zh-CN.md)。

## Renderer 执行记录（2026-11-11）

原构建回执`.artifacts/build/assistant-dev-20261111T062854783Z/receipt.json`在新增回归的Mojo指针`!= nullptr`断言处真实编译失败；未把该轮记为通过。只将断言改为显式布尔转换，测试意图不变，经独立源码复核后提交`67aaf03`，保留全部缓存并沿标准入口继续。

新构建回执`.artifacts/build/assistant-dev-20261111T075318041Z/receipt.json`的`ninja-verify-3`成功只代表测试构件编译完成。随后实际运行以下7项，无重试，全部通过：Headings、HeadingRanksDoNotFollowAppearance、CompleteTraversalRejectsDepthPruningOnlyWhenRequested、HeadingAnchorsAreVerifiedAndOptIn、HeadingAnchorEscapesFragmentDirectives、ComplexHeadingAnchorsHaveDeterministicWorkLimit、HeadingAnchorsPreserveExistingFragments。

执行证据：`.artifacts/reviews/renderer-chapters-20261111/receipt.json`、`tests.log`及`results.json`。执行文件`blink_unittests.exe`的SHA256为`8E4CC39DE2790B03FF65F691003F15A8A3A3D2418C985FF8B61BA18BB3D840C0`；gtest与launcher均报告7/7成功、exit0。Chrome 构建回执最终为 built，产物 SHA256 `61C4F30FEA713B75856D19AF51C503D275293FFCA986471E79F3C5CE1E6229FC`，本次只读核对仍一致。转换测试对象未宣称已执行，真实窗口验收仍另记。

## 调研与选择

- 实际 APC 的 anchor_data.url 是已有 `<a>` 的 href，可能去别章或外站，不是标题自己的 HTML id。DOM node id 也不是可拼进 URL 的 HTML id。当前 v2 未提供可核验外部章节链接。
- Blink 原生元素片段解析位于 tree_scope.cc 的 FindAnchor，先尝试原始片段的 ID/命名锚点，再尝试解码；不能仅凭存在一个同名 ID 就断言编码后的 URL 会命中它。滚动目标还需有 LayoutObject。
- [Text Fragment 规范](https://wicg.github.io/scroll-to-text-fragment/)与[Chrome 说明](https://web.dev/articles/text-fragments)支持文字定位，但重复文本、块边界、导航条件和站点策略均有约束。现有 TextFragmentReceiver 公开 Mojo 仅支持当前选区、视口等；没有可直接接收章节 ref/DOM range 的通路。不能改变用户 selection 套用，也不能未经排除范围核验让生成器扩展到表单/编辑区上下文。

第一步沿原有 Renderer → Mojo → proto → Native → 正式 DSH 工具链补独立可选字段，不安装插件、增加资料库、偷偷抓其他页面或把标题伪装成 Anchor。

## 职责与数据

1. Renderer 只有 include_heading_anchors=true 才尝试；助手仅对显式 query 读取启用，普通初始资料准备关闭。真实标题先验证自身 ID，再沿最多 16 层 flat-tree 查找 section/article；候选需有可见布局对象。编码、原始 ID 预检及浏览器实际片段解析一起确认目标。
2. 元数据包含已编码 fragment 与 containing_section。上级容器只是较粗的定位，不是精确标题或前导位置。没有已确认目标则缺省；不能据此断言页面没有锚点。
3. named-anchor 慢路径每次 ContentBuilder 有固定 100 次预算；raw ID 预检拒绝 shadow ID 与后续重复 ID，编码后直接命中目标走 ID 快路径。额外工作有 O(100×文档锚点数) 上界，仍不是常数时间；预算确定而非按耗时截断，避免同内容版本随机变化。耗尽不影响正文读取。
4. 转换层、Native 与 TS 分别验证边界。Native 的版本身份纳入实际片段与目标类别；仅改 ID/类别也使旧引用失效。v3 每个 section 必须带 anchor 键（可 null），旧 v2 Native 不开放新补读，仍可给初始正文供普通聊天。
5. Host 只将原生已编码目标组合到冻结来源地址，保留路径和 query。不让模型传目标 URL，不将 URL 当权限。已有不同非空 fragment 时不替换，以免破坏站点状态；没有确认目标、完整 URL 超长等返回 citation:null，正文、内部 ref 和原来源 URL 不丢失。
6. sections.citation.kind 区分 heading 与 containing-section。现有 Markdown 链接路径可以呈现模型选择的 HTTP(S) 链接，但当前位置只验证捕获时的 DOM 目标，实际点击/滚动尚待真实浏览器验收。即使来源 URL 原 fragment 为空，动态脚本仍可能改变导航行为，不能宣称所有页面已保证跳转。

## 对抗审查发现与机制修正

首稿已退出以下错误假设：

- raw_ref 成员被误写成点访问，已改为 options_->。
- DOM 前兄弟为空不证明布局内容以前导标题开始。slot/shadow 和伪元素可改变实际阅读顺序；改为明确的较粗 containing_section，并用 flat-tree 祖先，不再声称前导。
- display:contents 祖先可解析但没有滚动布局对象；现在拒绝这种目标。
- 对每个 shadow/复杂标题调用 FindAnchor 可导致 H×L 扫描；加入真实 ID 预检、直接 ID 快路径和确定的慢查预算。
- 无条件覆盖来源 fragment 可能破坏 SPA 路由；Renderer 和 Host 都保守保留已有不同片段，不按路由字符串写特例。

独立审查分别复核 Renderer/转换与 Native/Host，已确认上述修正在源码层成立、没有发现新阻断。源代码复核不替代新原生编译和执行。

## 实际验证与仍缺的验收

- 标准 assistant 构建通过；第一次构建暴露测试 fixture 缺少新增 anchor 字段，已修正，不能称首轮全过。
- 原 page-read/page-tools-host 两组在新增引用字段后 35/35 通过；随后新增五个引用/验证用例通过；严格 v3 字段准入后 page-read 全组 22/22 通过；新增同 fragment、无目标和完整 URL 超长的回退组 1/1 通过。部分用例重复运行，合计 41 个不同用例，不是四组数量直接相加。包括冷恢复保持实际工具证据、取消/撤销/导航、旧版本普通资料路径，以及已有片段回退。
- 新增 Native 两项回归覆盖 fragment/containingSection 改变使旧 ref 失效及非法元数据拒绝；测试 CLI 接收 anchor 并输出实际 pageReadVersion。标准回执 `assistant-dev-20261111T060518646Z` 的新构件 SHA256 为 `DA3E041D7F99FE338E25016D325A87FF49D1380C61C8D31F7E3C15E2CDB911BF`，已冻结并实际执行，17/17 通过，含这两项。旧 v2 构件另存，不重写旧实验身份。
- 新增 Renderer 四项出处回归覆盖 opt-in、重复 ID/编码碰撞、较粗容器、display:contents、slot、特殊片段编码、慢查预算后正文/简单 ID 保留和已有片段保护；均已在上列7项执行记录中通过，不另加成11项。
- 新增转换两项回归覆盖真实字段保留与非法元数据拒绝。测试对象已编译，SHA256 `8E2EA3B3D1B0CA0EECAFFE86CD449C0A1FC76D8020D79D8501C418E8886E1788`；未链接/执行转换测试，不能记为测试通过。
- 实模型驱动候选准入已要求 CLI 实际版本等于 Host 版本且 section 有 anchor 键。旧冻结 v2 构件不能再被当作 v3；还必须在新构件中取得非空目标和真实 Renderer 证据，不能靠安全退 null 记成功。

原生同步/生成/Chrome编译、Native查询与Renderer实际回归已完成。真实RFC的heading目标提取、正常转换、完整阅读及用户新标签页正确定位已有单样本。仍需转换单元测试链接执行、其他真实页面与祖先目标、授权/快照拒绝、来源片段保护，以及模型稳定正确选择出处。转换对象不能当测试通过；当前标准构建入口只允许编译这个转换测试对象，本次没有扩成全量组件测试构建。普通聊天与短页结果见 BA 汇总；不把单样本或链接正确当作主动补读及总结准确性已整体改善。引用样式未另加persona提示。

### 后续链路验证与一次评测接线失败

- 旧 v2 Renderer 构件在新同步前执行 Headings、HeadingRanksDoNotFollowAppearance、CompleteTraversalRejectsDepthPruningOnlyWhenRequested，3/3 通过。构件哈希与原回执一致，证据在旧构建目录 `blink-phase1-execution.json`；不算四项新出处测试通过。
- 现有 Markdown 与实际应用/Host/Client 链路两组 17/17 通过，覆盖点击后继承聊天、切页后的旧点击拒绝和未配对回退。仍不是新原生窗口实际跳转。
- v3 首次实模型评测中，测试 CLI 新加的顶层 pageReadVersion 被测试传输原样扩入严格的 context/read 回包，触发 protocol-error。此字段属于 CLI 构件溯源，不属于浏览器回包；没有放宽产品解析器，而是在评测 seam 去除它、保留原始查询记录及构件版本准入。错误轮次被停止并保留，不能用于模型对照归因。
- 修正后同版本的真实 PiAI/Host/Client/Native 测试传输和本地 SSE 回放 4/4 通过，证据 `.artifacts/reviews/evidence-wire-replay/2026-11-11T06-19-41.327Z/`。它验证工具链、正文入模及终态，不代表远端模型质量。

### 独立审查新发现：标题过滤会吞掉合法命中

在隔离的显式按标题读取试验准入前，审查者发现通用 Native 查找缺陷：正文 `x` 紧接标题 `x x` 时，归一化搜索先遇到跨正文/标题的 `x x`。该命中被 headingsOnly 过滤，却仍按整个 needle 长度前进，吞掉标题内合法重叠命中。重复标题可能被误判为只有一个，甚至全部漏掉。主代理用旧冻结构件复现 ASCII/CJK 两种、2/27 标题四个样本，均漏检；证据 `filtered-heading-pre-fix.json`。不能将其当作模型不愿读取。

最小修复仅让被过滤候选从下一字节继续；已接受的命中仍保持原非重叠行为。新增两种文字各27标题回归，覆盖前20/续7及章节序号。独立源码复查确认原反例已修、UTF-8 映射与前进边界无新阻断。新构件 SHA256 `637D11231A0E87DD9215F921FCB7776AB23941AADC74B58F5FAF8704D2536087` 已冻结并实际执行18/18通过，四个旧反例也单独重放找全。首轮仅新测试值复制被Chromium警告即错误规则拒绝，改为const引用后编译通过；不称首轮全绿。

另对接近4MiB重复非标题正文、200字节查询做三次交错时间观察：旧构件约369–406ms，新构件约450–461ms。是含进程启动/JSON解析的定向观察，不是全部网页性能；候选检查增多有真实代价，不能称零成本。原始证据 `filtered-heading-fixed-verification.json`。此修复不改变原文/结构身份或协议版本，新旧 v3 必须用构件 SHA 区分。

为尽早验证真实缺陷，当时的受控 Ninja 曾按回执身份停止并等其编译子进程退出，缓存保留。后续从标准入口接续，最终 Chrome 构建已完成。隔离标题入口后来实际运行对照且未获得稳定收益，运行副本已退役；批量续读候选也已退出，详见[恢复与标题对照](2026-11-11-gemma-rfc-recovery.zh-CN.md)及[批量续读结果](2026-11-11-bounded-section-read.zh-CN.md)。旧构件记录没有补算为修复后的结果。
