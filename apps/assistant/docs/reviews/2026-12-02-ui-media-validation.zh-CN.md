# 2026-12-02：UI、截图与文件补充验证

本轮目标：核验当前助手侧栏及 AI 设置的用户界面，补测框选截图、文件上传、Markdown 产物和公开图片。现有 UI 已清点为 51 项交互/状态，并分别执行受控自动化、真实 Native 界面及真实模型验证。**实际看图查出一项新的产品显示缺陷：截图已经返回并答对，仍误报“执行操作结果未确认”。修复与回归另列下节，未覆盖项继续保留。**

## 范围与判据

- 当前代码分支 `codex/assistant-foundation`，基准提交 `e779376`。大批UI及媒体验证使用冻结 `assistant-final-v1`；新显示缺陷的修后版本为 `assistant-ui-screenshot-v2`，426件输入只改变两个产品源文件和一个测试文件，清单SHA为 `ae798c00a4b8fa3a56feaad4c5136d33a5055bb70cc00bb2d9b3b15c8c36ea42`。现有维护补丁与依赖均未改。
- 真实主回答使用 Ollama `deepseek-v4.1-flash:1017`、低思考、`OLLAMA_API_KEY_2`。配置连接探针和产品自身的轻量标题请求另外计数；临时配置 Host 关闭标题不代表实际 Native 子进程关闭了标题。所有场景使用独立测试 Profile，不读取用户 Cookie、聊天或其他产品凭据。
- UI 范围是当前 Aegis 助手侧栏、AI/模型/本地视觉设置及其可达弹窗，不把无关浏览器功能算成本轮 AI UI 验收。
- 分开记录：源码审查、DOM/受控模型自动化、真实 Native 界面、真实模型、实际文件/像素效果、真人观感。点击无异常、模型说完成、原生测试进程 PASS 都不足单独认定业务成功。

## 当前结果

| 部分 | 本轮实际检查 | 当前结论 |
|---|---|---|
| TXT/CSV/DOCX 上传 | 真实文件选择器上传三份中文文件；读取、时间/负责人/合计追问、生成 Markdown、普通算术，共 6 轮 | 正式附件、读取结果进入后续请求面、中文 Markdown 实际保存及内容核查通过。原测试后验有编码错误，保留原红并按原断言独立复核通过 |
| XLSX/PPTX 上传 | 真实选择器上传两份中文文件；预算/分工/截止时间追问、生成 Markdown、普通算术，共 6 轮 | 新控制器完整执行退出 0；两份正式附件及读取请求面、下载 History COMPLETE/精确字节/SHA/内容均通过 |
| Markdown 生成/保存 | 两份实际生成文件，不使用模型编造 URL；点击真实卡片完成准备和保存 | 两份文件可解码，含标题、表格、负责人、两项截止时间和 3820 元合计。生成能力不等于所有排版/复杂文档格式均已验证 |
| 公开图片 | 原话“给我两张火星的照片”→“这两张存到本地”→“再给我两张大峡谷的照片”→普通算术 | 已取得并显示 4 张相应主题照片；两张火星原图下载的原 GUID/正式 complete/History/真实图片解码通过 |
| 公开图片灯箱/滚轮 | 新控制器逐图核 DOM 实际资源与正式 CAS、打开/滚轮放大/适应/关闭 | I2a 同一真实会话 4 轮、4 张图片全部走完；原 GUID 下载与退出后 History/解码通过，0 issues/0 未捕获异常。根线程看图确认真实照片和完整 fit；前版 CSP 假红保留 |
| 用户框选截图 | 真实侧栏启动 Native picker→Aura 拖两块→PNG→草稿→删除首图→发送剩余图 | H2 完整通过：空多选 Esc 收尾、3 红圆/4 蓝方真实像素、删首图后唯一上传、正式 ImageBlock/请求面和实际 CAS 仅含蓝方，模型答 4 蓝方；下一题 15 且无旧工具。独审另核一次删除、五个状态回包中的同一删除墓碑和自然退出；不覆盖 OS 指针手感 |
| 主模型主动截图 | 不上传、不框选，只问“网页上半部分有什么，几个？”→“下半部分呢？”→普通算术 | J1 三轮真实回答均正确，前两轮自主截图，最后25无旧工具。同次正式message/CAS后验严格核实2个ImageBlock进入下一模型输入，正式PNG1036×840/10000字节为3红圆/4蓝方。原错误meta断言和失败报告保留；被动状态流未交付，不计该层通过。**业务链成立，但实际UI另有误footer，不能归成全是测试错误** |
| 全 UI 自动化 | 当前冻结版筛选出的 99 个 UI/相邻状态测试文件，清除云凭据，受控模型 | 首跑 783 通过、0 失败、6 跳过；为这 6 项配置独立 Chrome 后单独补跑，6/6 通过。合计 789 项，仍不替代真实 Native/真实模型 |
| 实际浏览器布局组件 | 在独立已安装 Chrome 中测真实 compositor/top-layer、520/360 窗口及运行中 resize | `composer-popover` 1/1 通过；明确是组件渲染测试，没有把它冒充完整 Aegis 侧栏 |
| 真实 UI 巡检 | 菜单/搜索/滑条/键盘/窄视口 | K0b 的 11 项检查通过，25 次可信拖动 input、松手吸附/键盘档位、菜单互斥/回焦、320/480/640 renderer 无横向溢出，零主回答请求；物理 Aura 拖宽与手感不由视口仿真证明 |
| 历史/编辑/重答/导出组合 | K3 沿真实侧栏 UI 选择技能、6K 文本块编辑、共享增删、新建、历史、重答及版本切换、编辑分支 | `g2-k2b` 31 项检查、4 次主操作完成，0 未捕获异常，自然退出且 frozen inputs 不变。六项新鲜来源状态核对：新建自动共享→历史不自动共享→手动共享→编辑分支继承→切父历史撤销→切子历史不恢复撤销权限；导出所选重答版本，实际 History COMPLETE/496 字节/SHA/内容均核实 |
| 原生设置页 | 沿现有可信 Native SettingsScript 进入真实 WebUI；添加/获取/选择/保存收起/编辑/坏 Key 拒保存/取消旧配置仍可用/回侧栏 | 最新 receipt 上两项原生测试 2/2 SUCCESS，已看保存收起、无效草稿、返回侧栏 PNG；鉴权由受控 HTTP 服务提供，**不冒充商业提供方全部故障验收**。远程 CDP 隐藏 `chrome://settings` 是安全规则，未为测试放开 |

以前全套 `core-suite-v8.tap` 中的两项超时，以相同 frozen 断言定向各重跑 3 次，6/6 通过；本轮 789 项中也通过。**未复现原全套负载，也未证实其历史超时根因，不把旧失败记录改绿。**

## 新查明并修复的产品显示缺陷

`browser_screenshot` 已能执行并让模型看到真实图片，但 `execution-records` 漏了该工具的只读描述和图标，默认归为未知写操作。`transcript` 按既有规则生成“执行操作结果未确认”提示。J1 的实际画面与正式消息同时证明：这项 UI 缺陷和测试程序的 meta 错误是两件事。

方案、实现均经独立审查。修复仅补三处现有显示映射：网页图标、“查看网页画面”的只读描述、进度 read 分类；不改 Host/Native/工具执行/权限/结果消息，也不把内部 unknown 改为 succeeded。真正未知的点击/提交仍保留警告。新 runtime 为 `assistant-ui-screenshot-v2`；与426件基线输入相比仅两个产品源文件及一个回归测试改变。

- 修前标准构建的新回归 **2/2失败**，准确抓到只读归类错误和“截图警告＋点击警告”混杂。
- 修后标准 JS 构建完成，12个相邻测试文件 **135/135通过，0跳过/取消**；这不是再跑一遍全部789项。
- 同一原J1日志投影重放：两处错误footer降为0，三轮答案逐字不变，截图仍是内部unknown，只读属性/网页图标/read分类正确。
- 将修复的readOnly条件反转，在隔离编译副本运行新增原测试，真实失败；测试能杀死该变异。副本已清除，正式源与编译模块未被修改。
- 新runtime真实J2已完整跑完原三问：3轮completed、2次正式截图、3轮DOM的turn-notice均隐藏且为空；逐轮同时核正式投影的page/read/只读分类，未知写提示未被全局删除。root实际查看三张回答PNG确认无误footer，图片内容与3红圆/4蓝方相符，末轮25且无旧工具；0issues/0侧栏未捕获异常，Native正常exit0/不强杀/runtime不变。
- J2首轮模型自主选择先`browser_observe`，触发CU授权。root按用户预先授权，点击当前测试会话真实“会话内允许”后继续；约133秒为测试等待批准，不能把UI首轮“用时2分16秒”当纯模型耗时。未强迫直接截图、未增加原180秒预算，后两轮正常完成。
- 最终独审另核J2原Profile物理JSONL共54条，与导出记录一致；复读正式Flash低思考输入、两次截图图片链，并实际查看三张UI图，未见本次修复阻断。独审未修改原件或再启动模型。它不能替代下文仍保留的AX旧失败与物理输入缺口。

## 已查明的测试程序问题

1. **中文路径 IPC 编码**：Node 以 UTF-8 写 JSON，捆绑 Python 默认按 GBK 读 stdin。原 Ga 因错误路径报 CAS 不匹配。对同一 Profile、文件、payload 和原 oracle 仅增加 `-X utf8` 后，原所有断言通过。五项真实跨进程正负控仍拒绝错名、篡改、取消下载和错误 GUID；没有修改产品、忽略乱码或放宽断言。Gb 使用独立冻结 V2，完整运行通过。
2. **图片 Blob 的观测载体**：产品合法 `img blob` 已显示图片，控制器另行 `fetch(blob)` 被当前 `connect-src 'self'` 阻止。I2a 已改为读取当前文档实际加载的资源，并与正式 CAS 精确比 SHA/字节，不关闭 CSP、不用任意同名图替代。
3. **Native 测试编译**：新增 Aura 输入测试代码的 `auto*` 不能从 Chromium 的 `raw_ptr` 元素推导。原真实编译红保留，按实际类型改为显式 `.get()`，仅影响测试源码。重新构建结果另行记录，不算产品缺陷或截图已通过。
4. **测试键盘缺少虚拟键码**：K0 原控制器的 Ctrl+A/Backspace 只带 key/code，实际事件 keyCode=0，未清空搜索框。独立 Chrome 的两支对照证明：原事件不能选中/删除；加真实 Windows 虚拟键码后实际选区与文本正确变化。原 K0 红保留；仅修测试事件，不通过直接改 input.value 冒充快捷键通过。
5. **观察器未启用 Page 域**：H 首轮空多选 Esc 与真实 upper 拖框 PNG 已通过，随后读取草稿资源时报 `Agent is not enabled.`。固定 Blink `InspectorPageAgent` 的 getResourceContent 明确要求 Page.enable，H 控制器漏了初始化；这不是 Aegis 用户助手被禁用。H2 只补初始化并完整重跑，全部像素/正式上传断言保留。
6. **历史共享预期写错**：原 K2a 误以为打开历史后仍应自动共享当前页。实际 `OpenConversation` 重新绑定标签并撤销旧共享，未额外授予新会话读取权限；正式用户消息也明确是未共享。K3 既验证历史不自动授权，也增加“手动共享后立即编辑分支继承”的正例，未删除原共享继承断言。
7. **特权设置页的测试入口错误**：S1 通过远程 CDP 等待 `chrome://settings` target，而现有 `cdp_target_filter` 只暴露合法 HTTP(S)/网页 Blob。该等待在现有安全合同下不可能成功，不能据此判设置白屏；改由现有可信 Native WebUI 测试验证，不修改安全规则。
8. **主动截图日志读取层错位**：J1 观察器把 `execute` 的结构化返回值误当成 DSH 一定会持久化的 `data.meta`。实际持久记录是 `render` 输出的来源 JSON 和图片 ImageBlock。核查必须从该正式内容取来源及附件，并继续验证后续正式模型输入与 CAS，不能为了断言新增产品日志或伪造 meta。

Native 新标准构建：`assistant-dev-20261202T020457878Z`，receipt SHA `1694622da223646944cc901e878502e3b2cf7e4c78548834d412991f122e2077`；CXX/LINK 完成，153 项既有只读输入保留。该构建的变化仅为测试驱动增加受约束的真实框选输入；其后的 H2/K/J/g3 分别保留运行结果，不把编译成功当业务成功。后来确认的只读截图显示缺陷仅改JS前端，无Native产品源码变化，因此复用同一Native收据，无需再编Chromium。测试观察器错误没有以产品补丁掩盖。

## 原始证据

- 工件根：`.artifacts/assistant-convergence-20261202/`。
- 文件：`g2-ga/`、`g2-ga-utf8-recheck/`、`g2-gb/`；原 Ga 报告未覆盖或改绿。
- 图片：`g2-ia/`、`i1a-root-effect-review.md`；原 UI 超时保留。
- UI 首跑及补跑：`ui-automation-dom-v1/report.json`、`ui-file-delivery-chrome.log`、`ui-composer-renderer-chrome.log`；完整可达清点见[UI 覆盖矩阵](2026-12-02-ui-coverage-matrix.zh-CN.md)（51 项，不等于 51 项真人验收），原声明索引为工件 `ui-inventory-source.json`。
- 真实 UI：`g2-k0a/` 保留键盘夹具红，`g2-k0b/` 是独立重跑；它的部分截图处在 fade 中间帧，K3 已另外等动画稳定/两帧/opacity=1，并核320/480视口的真实命中与边界。两组窄视口都只证明 renderer，不等于实际 Aura 拖宽。
- 框选：`g2-h1/` 保留 Page 未初始化的观测红；`g2-h2/` 为完整真实链，`h2-effects-review.zh-CN.md`、`h2-effects-audit.json` 为独立复核。
- 公开图片：`g2-i2a/`；`i2a-artifact-redaction.json` 记录受控产物脱敏。仅 helper stderr 有过期 owned capability 被移除，report/正式日志/图片/业务字段不改。
- 历史与编辑：`g2-k2a/` 保留原预期错误；`k2a-ownership-review.zh-CN.md` 记录根因；`g2-k2b/` 为经独审的新组合，保留正式会话日志、六次来源状态及导出实物。
- K3 独审：`k3-effects-review.zh-CN.md`、`k3-effects-audit-a.json` 另读物理 JSONL、逐轮官方 header、实际下载文件和退出后的只读 History；31条 checks 是检查记录数，不是31项独立功能。
- 设置：`g2-s1/` 保留远程 CDP 入口错误；`native-settings-ui-g3/run.json`、三张实际 PNG 为最新构建的原生两叶结果；`native-settings-ui-g3-log-redaction.json` 仅脱敏已关闭运行日志的一处本机 capability，Profile/CAS/PNG 不改。
- 主动截图：`g2-j1/` 保留完整三轮原记录及观察器红；同次执行的补核与独审另文件记录，不覆盖原报告。
- 主动截图后验：`j1-posthoc-independent.json`、`j1-posthoc-independent-review.zh-CN.md`；正式PNG副本在 `j1-posthoc-evidence-v2/`。root及独审均实际看图，不用数字关键词检查替代语义审查。
- 显示修复：`j1-screenshot-display-plan-review-b.md`、`j1-screenshot-display-implementation-review-b.md`；`screenshot-status-regression-red-compiled.log`、`screenshot-status-focused-green.log`；`screenshot-ui-repair-replay.json`、`screenshot-status-mutation.log`。另有直接用Node strip-only运行TS的无效前置失败，未当成产品回归红；正式红绿均走标准构建后的测试。
- 修后真实窗口：`g2-j2/` 保留3轮正式记录、2件正式图片、3张 `ui-verified-turn-*-sidebar.png`；`j2-root-approved-visible-question.json` 记录真实授权点击，不包含凭据。J2是新的真实运行，与J1后验重放分别计数。
- 旧超时：`ui-old-timeouts-recheck-v1/report.json` 及三份原运行日志。
- Native 框选测试审查：`region-capture-native-test-plan.md`、`region-input-implementation-review-b.md`。源码审查已发现并修正测试代码编译问题，不把独审当作编译或实际效果通过。

## 当前未覆盖边界

- 本地文件拖放缺口已在后续补上：整个助手内容区接收，60项回归和真实Aegis可信拖放＋Flash低思考链路通过。原五类文件仍是选择器证据，新的拖放结果单列见[全区域文件拖放验证](2026-12-02-file-drop-validation.zh-CN.md)，不混算。
- 远程桌面指针重影、实际鼠标手感、Aura 侧栏分隔条拖宽与 renderer 视口仿真分别看待。
- 系统剪贴板读回、原生中文 IME、物理窗口缩放/高 DPI、多种操作系统主题，本轮未完整覆盖。复制已实际调用并显示成功，但没有读系统剪贴板验证全文。
- 归档确认、所有排队行按钮、多提供商大目录与本地视觉下载进度的完整真实窗口组合仍主要依靠受控测试；本轮没有为覆盖按钮重复下载本地模型。
- 复杂文档中的公式、图表/嵌入对象、所有旧二进制 Office 格式，本轮五文件机制样本不能代表全覆盖。
- 真实提供方网络故障、网站登录/验证码和复杂 CU 已有独立记录；本轮不以 UI 测试代替它们，也不尝试突破网站限制。
- 前阶段原生 AX 批次退出引用残留仍未关闭；本轮各 Native 流自然退出不能替代原红的根因定位。详细上下文见[核心阶段结果](2026-12-02-core-convergence-results.zh-CN.md)。
