# AI 助手 UI 入口、状态与组合验证矩阵

本清单已从当前代码提取侧栏、模型设置和本地视觉设置的可达交互，并与已有测试及本轮真实记录对应。**已有大量组件/受控 Host–Client 覆盖，不等于所有真实 UI 状态均已自动验收。** 清点之后已补跑 K0/H/I/K3/J 和原生设置 g3；实际看图发现并修复截图被误归为未知写操作的显示缺陷。最新总结果见[验证记录](2026-12-02-ui-media-validation.zh-CN.md)。

范围止于 AI 助手侧栏及 `chrome://settings/aegisAi` 的模型、本地视觉两部分；不包含手势、阅读外观等别的浏览器项目。首次清点的源码和测试声明/行号/SHA 列在 `ui-inventory-source.json`；该 JSON 是声明索引，不能当执行报告。当时统计为 18 件主要入口文件、234 件测试文件声明、77 件相关 Native 叶声明，其中多件是权限/导航机制测试。后续新增的file-drop入口与测试单列在U36及拖放验证文档，不把旧声明数冒充最新执行计数。

## 阅读规则与事实边界

- 表内“已有自动化”指存在对应测试源码。DOM 测试常用真实官方 Host/Client 加受控模型或 mock carrier；它能验证生命周期、错误和乱序，不能冒充真实 Ollama/原生窗口。
- “真实记录”列只列可查到的具体运行。`g2-e1/e2` 各 6 轮、`f1/f1b` 各 3 轮、`ga/gb` 各 6 轮，原报告正常退出；其逐项输入/日志/输出的效果审查另见相应 effects-review 文档。历史成功不能自动覆盖此表新组合。
- `g2-ia` 真实照片显示、主题和下载由 root 的画面/正式记录核实；原 DOM 哈希观察器被 CSP 拒绝，灯箱/滚轮当轮未走到。0 LLM 独立 Chrome 缓存预检已过，不等于 Aegis V2 已过。
- 后续 `g2-i2a` 已实际跑完，独立 `i2a-independent-effects.json` 从原87条正式事件重算：同 SID 4轮 completed、4件主题 CAS/实际 DOM 缓存原字节、4次灯箱 fit/wheel/reset/close、2原GUID真实 History COMPLETE/Pillow 解码、普通63无旧工具，Native正常exit0/runtime前后hash相同。详见 `i2a-independent-effects-review.zh-CN.md`；这补上 V2 的实际缺口，原 I1a false-red 仍保留。
- `core-suite-v1.tap`、`core-suite-v8.tap` 是原全套日志，不是本表执行结果；v8 仍包含超时失败，不能称当前全部 UI 自动化全绿。后续定向修复/复跑需引用自己的精确产物。
- 已直接读当前 `ui-automation-dom-v1/report.json`：冻结 final-v1、99 件 UI/Host 测试文件，789 tests / 783 pass / 6 skip / 0 fail / 0 cancel，exit0。六个需浏览器的 original-file-delivery 叶随后由独立 Chrome 真实 renderer 实跑 6/6（`ui-file-delivery-chrome.log`）；菜单布局的独立 Chrome renderer 1/1（`ui-composer-renderer-chrome.log`）。这几层都不是 Aegis Aura 窗口/真实云模型；下表把其能力上限保留。
- 当前没有“归档恢复”入口，也没有侧栏历史自由文本搜索框：`history-search-*` 是状态/结果容器命名。不能写自动化去点一个不存在的控件，不能把 Host 搜索 API 测试当 UI 搜索覆盖。
- 新补真实记录：`g2-k0b` 11项菜单/滑条检查；`g2-k2b` 31项历史/文本块/共享/编辑/重答/导出组合及4次主操作；`native-settings-ui-g3` 两叶受控鉴权的真实设置界面。原K2a共享预期错误、S1远程CDP特权入口错误均保留，不判产品缺陷。
- 旧全套两项超时按相同冻结断言各定向复跑3次，6/6通过，但未复现原全套并行负载、未证明历史超时根因。详见 `ui-old-timeouts-recheck-v1`；不据此删除旧失败。
- J1真正画面另发现截图完成后误报未知写操作。修复只补现有三处显示映射；修后新runtime的12相邻文件135/135通过，J1原日志重放/隔离反向变异检验通过，fresh `g2-j2`原三问也实际完成且三轮DOM无误提示。789项为修前基线总量，135项为修后定向回归，不相加冒称924个不同用例或再次全套绿。

## 侧栏与对话

| ID | 实际入口 / 负责模块 | 普通与异常/交叉状态要验 | 已有自动化源码 | 本轮真实证据 / 仍缺 |
|---|---|---|---|---|
| U01 | `#loading-state/#loading-retry`；startup/boot | 冷启动、慢连接、断网重试、快速换 tab；加载层不能挡住已就绪界面或吞草稿 | app-startup、http-session-stream-recovery、session-open-state-app | 真实多组启动已有；故障注入后的真实窗口点重试未逐项覆盖 |
| U02 | `#input/#send`；app/compact-text | 空白禁发、IME Enter 不误发、Shift+Enter 换行、连点只收一次、发送后新草稿不被迟回擦掉 | app-behavior、text-draft-app、draft | E/F/G 真发送已运行；原生中文 IME、键盘组合不是这几组事实 |
| U03 | `#stop/#stop-current-task` | 运行时 Stop、准备阶段 Stop、停止后换话题/继续；不能依靠 Stop.hidden 判断是否运行（有草稿时显示立即引导） | app-behavior、interjection-app、stopped-history-preparation、guide-image-admission-app | E 的真实引导已运行；精确 hook 冷恢复另为受控证据，不混作普通 steer |
| U04 | 正在运行时 `#send`“立即引导” | 当前请求运行中输入、准备/采样两种时机、已发派读可完成、新话不回放旧写；强度草稿下轮才生效 | interjection-app、input-delivery 相关 app 测试、model-picker-app | E1/E2 真实跨 step 答 27、后续编辑答 72；空 assistant/attempt 不足以证明远端物理停止 |
| U05 | `.input-pending` 排队行 | 编辑、更新、移除、立即引导、Ctrl+Enter；运行中换 SID、晚回执、附件来源 | queue-dock-app、task-continuation-app、continuation-app | 当前实际多窗口/linked sources 会选择 queue；本轮 E 普通 steer 不覆盖所有排队行按钮 |
| U06 | `#new` | 无发送空会话、运行中、创建失败/迟回、先选历史再返回、保留别的会话草稿 | app-behavior、app-initial-draft、session-open-state-app | K3真实新建空会话→历史父→编辑子→父/子历史，精确SID及来源状态通过；创建失败/迟回仍为受控证据 |
| U07 | `#more` → 历史列表 `[data-session-id]` | 空/多历史、滚动、换 A/B、点旧 detached 行无效、弹层外点/ESC/Tab、运行不混 SID | app-history、history-menu、history-literal | 已有 Host–Client 受控；当前全窗口键盘/长列表布局需真实点 |
| U08 | 历史行右键 / Shift+F10 / ContextMenu | 在 B 上操作 A，当前 SID 仍是 B；关闭回焦 A 行；背景会话不能借机自动激活或生成 | history-menu、app-history | K3真实右键打开历史菜单已过；Shift+F10/ContextMenu键和跨A/B背景目标组合仍未补全 |
| U09 | `#archive-conversation` → 归档 dialog | 取消/ESC 保留、确认 captured A、运行会话拒归档、归档后只读可导出、清理本地草稿不再写回 | app-history、text-draft-app、conversation-settings 相关测试 | 归档**恢复按钮不存在**，只记录能力缺口，不宣称恢复通过 |
| U10 | `#copy-conversation` / `.copy-answer` / 用户复制 | 完整历史分页、当前可见版本、无内部指令/思考/秘密；剪贴板拒绝可重试、不会借复制发模型 | clipboard、history-menu、conversation-export | 多为 mock clipboard；还缺真实系统剪贴板读取一致性，不能只看“已复制”文案 |
| U11 | `#download-conversation` → 导出 dialog | 格式切换、准备/关闭/失败/重试、晚回不替换新弹窗、文件 bytes 与完整历史 | conversation-export-ui、conversation-export、diagnostic-export | K3真实导出所选重答版本，原GUID/退出后History COMPLETE/496字节/SHA/完整内容通过；错误迟回仍为受控证据 |
| U12 | `.edit-question` → editor → 更新 | 编辑取消保原文，空值禁发；编辑前后换强度/共享页/图片/历史，官方 fork、父分支保留、原输入锚准确 | edit-question、edit-question-files、edit-resend-interleavings、edit-resend-native | E1/E2 已真实普通问题 fork→72；图片/文件编辑与换页叠加仍主要受控 |
| U13 | `.retry-answer`、回答版本 previous/next | 运行时禁用、原 SID/turn 重答、切版本不重新请求、复制/导出取所选版、晚重试不夺新 SID | app-behavior、transcript、model-picker-app、interleaved-replay-app | K3真实72→重答72→版本选择→复制/导出→编辑子分支25，原父历史保留；复制有实际write成功/UI，未读系统剪贴板全文 |
| U14 | Markdown/code/math 与流式文本 | 首文本/多段按上到下、代码复制、长表/长 URL 横滚、数学渲染失败不崩、更新不闪动 | app-markdown、markdown、math、transcript-flow-app、stream-batching 系列 | 真实论文与 Office 输出已有；窄栏长表/代码+图片的视觉布局未穷尽 |
| U15 | `#messages/#jump-latest` 与滚动 | 用户上翻不被流式抢回；嵌套阅读滚轮不拖外层；新问题锚、缩短/拉伸侧栏、DPR、跳最新恢复尾随 | conversation-viewport、composer-popover、transcript-flow-app | 多为计算/DOM；真实滚轮、窄栏+弹窗复合仍值得实际 Native 点 |
| U16 | `.execution-process` 与波浪/搜索图标 | 运行一行、阶段真实、并行同类可合并、结束只用时；没有展开按钮；失误不伪称远端完成 | execution-process-app、execution-group-streaming、execution-retry-feedback-app | J1看图发现只读截图被误判未知写操作，三处映射修复后新回归/135相邻叶及真实J2三轮无误footer通过。E/F/G/I另有过程输出；持续动画/完整流式顺序仍不能只凭最终静态图全部验收 |
| U17 | `#session-statistics` | 无数据隐藏、tok/s/cache/context 分母分别正确、中心对齐、短 hover、断线与新会话不留旧统计 | session-statistics、session-statistics-view、session-statistics-latency | E/F/G 正式 header/用量存在；真实 hover/窄栏布局不由数值测试保证 |
| U18 | `/` 技能列表 `#skill-picker/.skill-option` | 空/加载失败不卡聊天；IME、前缀、Arrow/Enter/Esc/Tab、选择只改普通草稿；不强制模型工作流 | skills.test.ts:139–163 的 built app DOM 叶：ArrowDown/Enter 只插草稿、inline slash/IME、显式 send 后技能内容进模型而不露正文 | K3实际Native技能列表、Arrow/Enter插入草稿且不发模型已过；临时seed Host的skills:false不能代表后续Native不开技能。各技能完成业务和全部IME组合未因此验证 |

## 模型、共享与授权

| ID | 实际入口 / 负责模块 | 普通与异常/交叉状态要验 | 已有自动化源码 | 本轮真实证据 / 仍缺 |
|---|---|---|---|---|
| U19 | `#model-toggle` 合并模型/强度面板 | 0/1/多提供商、分组/无结果/长名称、当前勾选、禁用/失败重载；菜单搜索只过滤不发请求 | model-picker-app、model-picker-lifetime、model-picker-preparation、composer-popover | 多轮实际 Flash low 已核；真实 many/empty/错误重载+窄栏仍需最小 UI 组合 |
| U20 | `.model-search/[data-model-key]/#model-back/#model-select` | 搜索、Arrow/Home/End、Esc 回焦、不劫持输入左右键；和历史/＋/共享详情/skill 互斥 | model-picker-app、model-picker-lifetime、app-history | K0b实际可信输入测互斥/Esc/回焦、模型搜索无结果及返回；K3稳定动画后320/480视口真hit-testing通过。长目录所有键盘组合未穷尽 |
| U21 | `#reasoning-range/[data-effort]/#thinking-toggle` | pointer 连续预览/松手一次提交/cancel 回滚；键盘一次一档；默认≠关闭≠不支持；切模型/SID 不串；滑动不请求 | reasoning-control、model-picker-app、ollama-reasoning、catalog-reasoning | K0b真实25次fractional input、同节点/焦点、release吸附及Home/End/ArrowLeft通过，正式事件无生成/模型选择。取消、多模型不可用状态仍主要受控，物理手感须真人 |
| U22 | 模型变更 / 无视觉 A→视觉 B | 切模型正式选择确认后再发、旧失败提示消失、图片草稿保留；模型能力由正式配置而非模型名决定 | model-picker-app、image-app、image-material-host、guide-image-admission-app | 既有 vision 真实历史单列；本轮媒体批次并未重新覆盖 A→B OCR，不可从 Flash 单模型推断 |
| U23 | `#add-pages/@/#page-picker` | 空/多页、搜索/更多/返回、达到上限、加载中/关闭页/旧回执；选择当前正式 tab/source/doc | native-browser-app、browser-context-view、sharing 相关 native-browser-app 叶 | 导航组已有多次真实共享；当前 all UI 仍要实际空/多页/滚动/取消 |
| U24 | `#shared-single/#shared-summary/#shared-details` | 0/1/多、移除、折叠、长标题不露全 URL/无默认灰底；单页与多页只验**实际可见**元素；共享迟回不回滚新 SID | native-browser-app、browser-context-view、browser-context-retention | K3真增删至单页、看图无整URL/默认灰框，六次新鲜来源状态严格核SID/tab/doc/shared集合；历史不自动授权，手动共享后的编辑分支继承。hidden旧文字不当矛盾 |
| U25 | `#picker-linked/#continue-shared-conversation` | 跨窗口来源快照、linked refs 只读、对方关闭/换页/撤权；继续按钮绑定准确 SID，正常会话不偷换分支 | native-browser-app、task-continuation-app、session-open-state-app | 多为受控；Native 两个真实窗口完整选择/撤销+回焦尚缺当前实测 |
| U26 | `#quote-preview` / quote 移除 | 引用重点与全文授权分开；撤销页仍可保留已接收历史而不恢复读权；长引用、多个、上传并存 | native-browser-app、browser-context-retention、persistent-drafts | 框选截图不等于文字引用；真实长选文/取消/跨窗口仍需独立点 |
| U27 | `#browser-mode` 与 permission `[data-approval-id]` | 本任务灰/会话蓝/拒绝、原 SID/RID/site、一次点击、超时/换会话/断线隐藏旧问题；搜索不误弹 CU 授权 | action-approval-ui、action-approval-host、native-approval-feedback、action-approval-recovery | 原生导航/多轮授权已有；root 仍须区分现真实测试策略，受控批准不代表用户已批准 |
| U28 | `#revoke-page-actions` | 只 confirmed grant 可见、撤销中禁重复、晚失败不污染新会话；不以撤销假装未发生过动作 | settings-dialog、native-approval-feedback、native-browser-app | Node Host/Client 受控明确；真实撤销→新普通问题→重新授予的 UI 组合未全覆盖 |
| U29 | `#conversation-settings-open/.model-configure` | 菜单消失、连续点击合并、同 Profile 复用设置页、设置返回原 SID/原草稿 | settings-dialog、settings-navigation-generation | 最新 `native-settings-ui-g3` 两叶实测有路由与返回侧栏；不要用 CDP 强开 chrome:// 绕权限 |

## 图片、资料、文件与大文本

| ID | 实际入口 / 负责模块 | 普通与异常/交叉状态要验 | 已有自动化源码 | 本轮真实证据 / 仍缺 |
|---|---|---|---|---|
| U30 | `#capture-region` → Native 框选 | 真 Aura 输入、拖矩形、多选/完成/空选 Esc、切 tab/失焦/取消/撤权、图和草稿归属；显示十字与远程叠影分开 | capture-multi-app、capture-draft-removals；Native viewport 下列 5 叶仅覆盖模型截图 | H2真Aura两次drag，3红圆/4蓝方精确PNG、空多选Esc完成、删首图后只发蓝方、正式ImageBlock/模型输入/CAS全过；不代表远程双十字或全部失焦状态已真人验收 |
| U31 | 图片上传/粘贴/删除 `.image-draft` | 文件选择取消、类型/大小/批量限额、已有草稿、新增/删除与迟回、关闭 X 居中和 hover；刷新重新读 | image-app、image-drafts、persistent-drafts、capture-draft-removals | H2真Native草稿图实际加载/删除/唯一正式上传已过；粘贴和所有大小边界主要受控，不用模型viewport screenshot替代 |
| U32 | 发送后的 `.user-images` | 正式附件未就绪等待、精确 ID/ref、只加载一次、切 SID/consumer rebase 保图；非视觉拒后切 B 可发 | sent-image-readiness-app、image-app、image-material-host | H2发后实际图/Blob缓存字节/独立Pillow像素匹配正式附件，仅剩4蓝方，已删红圆未混入；A→B视觉模型切换不由Flash单模型代表 |
| U33 | 公开图片 `.public-images figure/button.image-thumbnail` | 当前 turn/step/call/CAS 与来源一一对应、头像/站标不能算目标照片、第二主题不得复用旧图、部分 skip 不按 index 猜 | find-images-host、source-images、public-images、turn-images-segmentation | I2a 四件真实图已按正式来源/call/CAS和实际 DOM Blob 字节严格闭合；独立打开4显示图/2下载图；一件峡谷日落游客照片是选择质量边界，不称最佳景观图；原I1a保留 |
| U34 | `dialog.image-lightbox` | 缩略图不撑满、灯箱完整 fit、横竖长图、滚轮缩放边界、按钮/reset、resize、Esc/关闭回焦、无额外模型任务 | image-lightbox、sent-image-readiness-app、turn-images-segmentation | I2a 四次真实 fit/wheel/reset/close 已过且 no新模型任务；超长竖图/OS多缩放/resize/ESC回焦仍不可从这四次全部推定 |
| U35 | `button.source-toggle` → `.sources-dialog/.source-filter` | 无来源隐藏、网页/搜索/全部、不可用选择禁用、长来源/重读片段/错误、外链当前协议、Esc/Tab/回焦 | native-browser-app、search-results/source-related tests、app-markdown | 真实搜索/论文有来源，但筛选和 dialog 滚动未逐个点击；没有可见数字不等于 aria 不可含条数 |
| U36 | `#upload-documents/#document-input/.document-draft`，全区域拖入 | 选择取消、TXT/CSV/DOCX/XLSX/PPTX/PDF、拒绝格式/限额、重复上传、选 A 后切 B、不共享本机路径 | file-app、file-drop、file-codec、file-references、text-draft-app | F/G选择器证据保持原归属；后续已补全区域拖放，60项回归及真实Aegis PNG/TXT、图片弹窗CSV拖放另验通过，见[拖放记录](2026-12-02-file-drop-validation.zh-CN.md)。仅添加草稿，未自动发送 |
| U37 | `.file-card` 下载/保存 | preparing→ready→真实保存、取消/失败可重试、dispose 释放 URL；多件文件区分 turn/call/meta/正式 CAS | file-app、file-downloads 相关模块、file codec/references | Ga/Gb 生成 MD 真卡片、GUID/History/字节；不能把“已发起下载”或文件 exists 直接叫完成 |
| U38 | 图片原图下载（聊天工具结果） | 两张各自原 GUID、状态 complete、退出后 History COMPLETE/interrupt0/字节解码，原图可与规范化 CAS hash 不同 | native-browser/download host tests、core-b4 controlled oracle | I1a及I2a均实际2原图保存；I2a已独立直接读原Profile History只读SQLite、Pillow解码/字节/SHA/URLchain；可下载不代表所有应用/任意URL都可用 |
| U39 | `.text-block/.text-block-dialog` | ≥4000字或>80行折块、完整查看/复制/编辑/保存/删除、超限保留、IME、Tab/Esc、滚动不卡；文本仍是普通输入而非附件 | compact-text、text-draft-app、text-drafts-store/http | K3真6K→完整查看→编辑取消/保存6008字→移除，精确全文和零模型事件通过；此前核心阶段另有16K/16001/64K合成paste记录。64k为现有总限，均不当OS粘贴/长期性能SLA |
| U40 | 草稿恢复 `#draft-recovery-notice/#draft-keep-text` | 字/图/文档/引用冷恢复，缺失材料不静默发送；明确保留纯文字后才解锁；新编辑胜过迟恢复、归档不写回 | text-draft-app、persistent-drafts、app-initial-draft | 当前真实 UI 冷重开综合缺口；组件已有严格缺 ID/迟回/跨 SID 反例 |
| U51 | `#attachment-notice/#dismiss-attachment-notice` 与 `#status` | 过量粘贴/部分接收有明确摘要，关闭只收起提示不删除已保留材料；换 SID 不留旧错误，真正需处理的错误不被“去找补”误删 | image-app.test.ts:67–71 实际 DOM 叶验证保留前10张、提示可关闭、发送保留前缀；error-notice/app-behavior | 本轮未用真实 Native 一次粘贴超量图，故不宣称 OS 剪贴板这一分支已验。当前选图共享上限和传输图片批次限制是不同概念 |

## 模型服务与本地视觉设置

| ID | 实际入口 / 负责模块 | 普通与异常/交叉状态要验 | 已有自动化源码 | 本轮真实证据 / 仍缺 |
|---|---|---|---|---|
| U41 | `#assistant-connections/#assistant-new` | 0/多连接、单个圆角配置卡、一次一个编辑器、切 2 关闭 1、dirty 放弃确认的取消/确认、默认按钮状态 | model-settings-form/lifecycle/removal/state-budget | 最新g3 `NativeSettingsRoutesAndEditor` SUCCESS；多连接+长名称窄窗口仍值得实际点 |
| U42 | `#assistant-name/url/protocol/key` | 通用 Example、不回显 secret、协议标点、type=url/required、空 Key 保留已保存值、改坏 key 验证；DOM/错误不泄漏路径/Key | model-settings-form、model-settings-host、model-probe、model-settings-discovery-errors | g3 `ControlledInvalidKeyCannotReplaceSavedConnection` SUCCESS：受控鉴权服务，明确非真实提供商所有鉴权行为 |
| U43 | `#assistant-discover` → discovery dialog | 点击即“正在获取模型”、请求拒绝/超时/本地化；未先填名称/模型也可获取；取消草稿、不保存迟回结果 | model-settings-form/lifecycle/refresh/discovery-errors | 最新g3包括真实Native载体+受控模型列表；真实Ollama获取另有历史证据，不混作这两叶全部真实服务 |
| U44 | discovery search/toggle/check/apply | 0/多/重复模型、搜索、全选/取消全选、已添加保留、无选择、错误后改草稿、Esc/close/cancel 回焦 | model-settings-bulk、model-settings-form、model-settings-refresh | 大目录长滚动与真实键盘焦点尚缺当前原生组合；不要恢复已删“测试模型”旧区域 |
| U45 | `#assistant-model-list/search/add-model` | 0 手动添加、ID/显示名行编辑/删除、>6 搜索、上限/长 ID、列表独立滚动、模型能力刷新保留自定义名称/预算 | model-settings-form/bulk/capacity/refresh | g3包括目录；完整多行窄栏/错误边界主要受控，不能只测两模型 |
| U46 | `#assistant-save/#assistant-close-editor` | 创建与编辑区别；保存先验证、坏 key 不覆盖、取消旧配置仍可用、好 key 成功收起；写入期禁取消、验证期可取消且晚结果无效 | model-settings-host、model-settings-lifecycle、model-probe | 最新169462 receipt上g3两叶2/2 SUCCESS，有实际PNG，坏Key拒保存/取消旧配置有效。使用受控鉴权API；目录能获取不等于聊天Key有效，保存必须最小probe |
| U47 | provider default/remove 与状态恢复 | 默认迁移、移除确认/取消、旧对话保留、目标不可用模型需切换；stale revision/断线重载草稿保留、晚旧读取不能覆盖 | model-settings-removal、model-settings-state-budget、model-settings-lifecycle | 基础 Native 两叶不等于所有 CAS/移除异常真实验收；用受控 carrier 证失败，不需每次真服务付费 |
| U48 | `#assistant-vision-enabled/status` | 默认 off、未安装不可开启、已有包 installed-off 可开、忙时关闭取消本地推理；不改模型表单 revision，不伪称重新验证成功 | local-vision-settings 9 叶、local-vision host/runtime tests | 本地 CPU 视觉本阶段未定型；不能因 UI switch 通过宣称模型质量/耗时可接受 |
| U49 | 视觉 download dialog/cancel/progress/retry | 明确包/下载大小/本地执行/结果可交主模型、取消不下；真实 received/total；校验完仍 off；cancelling 禁重试，错误不后台推理 | local-vision-settings 9 叶；Native `MANUAL_LocalVisionDownloadAndOptIn` | 既有手动昂贵 Native 叶有历史下载链；本轮收口不应为逐个按钮重复下载约 1.6GB |
| U50 | 设置生命周期：离页/hidden/重进 | status poll hidden 停/可见重取；dialog 禁轮询打断；detach取消迟回；保存中切路由遵循 dirty，别重画整个模型表单 | local-vision-settings、model-settings-lifecycle、settings-navigation-generation | DOM/mock carrier 已有；真实设置页/侧栏往返+本地视觉 dialog Esc/回焦待最小 UI 组合 |

## 组合设计与剩余边界（已执行部分见上表）

root 串行复用现有 NativeHarness、正式 Host/Client/日志、同一 frozen final-v1 和新 built receipt；测试动作只走可见 UI。未授权/页面不可用则分类，不改断言、CSP、权限或模型策略。现有 `K0`/`H`/`I` 工作优先沿各自原 controller，避免重复跑一套同场景。

1. **K：无模型的菜单/草稿/布局闭环。** 用至少两条已经正式发送的测试会话，真实打开历史、右键/键盘菜单、复制/导出取消、归档取消。＋→模型→共享详情→历史逐个互斥，窄栏/拉宽后 Tab/Esc 回焦，草稿/弹窗滚动不抢外层。若归档确认，先在专门可丢的测试会话，核日志仍可导出且列表排除；不假设有恢复按钮。真实系统剪贴板验证须取实际内容，不只查状态文字。
2. **K：模型/思考草稿。** 通过真实 range pointerDown/move/up/cancel 和键盘验证低→高→低；整个编辑过程不新增模型 header/response。选模型后 panel/aria/官方 projection 一致；不可用/二档模型只在真实目录有该能力时选，缺前置单列。正式发送已由 E 证明一部分，不再为每个按钮多付费。
3. **H/I：图片路径。** H 是真实框选/上传/发送后图片，I 是公开图/下载/灯箱。先以已通过的缓存 helper 取当前 SID/精确行的实际已加载 Blob 原字节，正式 CAS 哈希不放宽；灯箱滚轮与 fit/reset/ESC 全部走同张图，不发新模型任务。I 原 false-red 保留，V2 另名、新 receipt、新 identity。
4. **K：大文本与材料草稿。** 一段中等长度（约 4–8K）的自有文本触发块，不发给模型：打开→滚动→编辑→取消/保存→复制→移除；与小型自有文件、共享页同时存在，再切 SID/重回，保留各自草稿。超限/持久化失效/迟回反例复用已有受控测试，不为了视觉性能硬填64K或模型窗口。
5. **S：原生设置两叶复用。** 通过既有 `AssistantSettingsBrowserTest`/可信 SettingsScript 进 ShadowDOM，保持 CDP chrome:// 权限门。新增/编辑/获取/选择/坏Key拒保存/取消旧配置可用/好Key保存收起/回侧栏这些最新g3已实际过；剩余many/dirty确认取消/Tab/Esc/视觉dialog组合不补算。不重装模型、不绕过载体、不用mock UI代替。
6. **X：失败与乱序的归属。** 断线、超时、乱序、CAS conflict、材料缺失使用现有受控官方 Host/Client 或 mock carrier 测试并独立标记；真实模型不受控时不靠“长输出”“工具提示”人为拖慢。不因 UI 一次点不到就修改产品，先核 selector/可见条件/owner。

每条实际运行应保存：新 receipt + binary/test/source pin、当前 SID/turn/request、操作前后可见控件/aria、必要图片、正式日志、错误分类、退出状态与 runtime SHA。下载一律实际 GUID/History COMPLETE+字节；绘制/组件 mock、独立 Chrome preflight、真实 Aegis 和真实模型分别计账。现有清单不是“所有 UI 验收通过”证明。
