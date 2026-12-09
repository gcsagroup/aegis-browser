# 2026-12-02：助手全区域文件拖放

结论：已补上助手内容区任意位置拖入本地文件，标准构建、首次60项相邻测试及真实Aegis＋Ollama Flash低思考链路通过。之后追加关闭侧栏恢复、停止上传后显式重发、真实附件编辑分支联调，相邻测试扩大到62项全部通过，真实4次用户动作完成。拖入只添加当前会话的附件草稿，点击发送才正式上传；图片弹窗不被强行关闭。未把自动化拖放等同于物理文件资源管理器的鼠标操作。

## 实现与边界

- `client/file-drop.ts`只处理当前侧栏document的拖放事件与提示，不解释用户意图、不执行模型、不注册新上传服务。对话区、空白、标题、输入框和当前弹窗都在接收范围；浏览器主网页及其他窗口不在本document范围。
- 文件选择器和拖放复用`attachmentSession → addSelectedFiles → addImages / DocumentDrafts`。图片/文档继续走既有类型、大小、数量和内容校验；未新增附件数据库、队列或协议。两种草稿服务本来就不是一个原子事务，不能声称任一非法文件会回滚整个混合批次。
- DataTransfer仅在同步drop事件中读取FileList和目录条目；不读取或解析文本中的本机路径、URL、HTML，不递归目录。文件夹整批拒绝，纯文字/链接拖动保留默认行为。
- 全区域显示“松开以添加文件”，使用已有浏览器原生manual popover顶层机制，overlay和backdrop均不拦鼠标；不会关闭未保存的图片/文字弹窗。离开窗口、Escape、drop、blur、pagehide及dispose清理提示，Escape不阻止原有快捷键链。
- 接收时绑定当前ready会话，后续异步存储始终使用该SID。运行中允许添加下一条草稿；初始化、归档、附件准备/提交等不适合接收的阶段明确拒绝。文件选择器在A打开、返回时已切到B，会拒绝本次迟到选择；这是有意收窄旧入口，未宣称旧实现必然把A文件挂到B。

## 实际验证

| 层次 | 实际结果 |
|---|---|
| 修前回归 | 未实现拖放的标准构建上，新用例明确失败于`defaultPrevented=false`，保留`drop-red.log` |
| 标准构建 | `node scripts/build.mjs`成功，使用既有依赖、维护补丁和标准打包入口；未改Chromium产品源码，无需重编浏览器 |
| 定向与相邻测试 | 7文件60/60通过，0失败/取消/跳过；涵盖整区域接收、保护模式、普通文本/URL、目录/不可读、拖离/取消/dispose、混合双附件、当前SID、迟到picker、运行中加稿、非法文件保原稿，以及既有上传/编辑/草稿回归 |
| 反向变异 | 在隔离编译副本中反转Files识别条件，实际新单元测试失败；副本随后删除，正式源和编译模块未变 |
| 真实Aegis拖放 | 实际`Input.dispatchDragEvent`传本机fixture文件，3次drop均isTrusted且preventDefault：标题处目录拒绝；对话区PNG＋TXT接收；图片弹窗中CSV接收。未放开任何产品安全门 |
| 拖入不发送 | PNG/TXT成为草稿时正式prompt和上传请求均为0，原文字保留；弹窗中追加CSV也没有新增prompt或上传 |
| 真模型 | 原话“这张图是什么？文件里金额多少？”：Ollama Flash/low自主读取文件，答4个蓝方块、3820元、负责人林舟；正式FileBlock/原字节SHA/物理CAS、ImageBlock/Pillow像素及文件工具结果进入后续请求均核实 |
| 弹窗与后续 | 顶层提示可见，投放后原图片dialog仍open、CSV仅在当前会话草稿；关闭图片预览并明确移除CSV后问“现在9加16多少？”，答25，0旧工具 |
| 退出 | 0侧栏未捕获异常、0观察器错误；Native自然exit0、不强杀，runtime前后hash相同 |

两次用户发送不等于两次API请求：第一题有工具决策与读取后的续答，另有产品原生标题和连接探针。未使用个人DeepSeek Key、Kimi或本地视觉推理。

## 保留的测试问题与局限

- 首版两个跨会话测试没有等发送按钮就绪，失败在drop之前。已按既有测试方式等待真正可用，跨会话断言保留。
- 首版混合附件测试误用image-only的简化IndexedDB夹具；它把不同数据库共享成一个Map快照，不足以模拟并发图文存储。改用既有fake-indexeddb事务环境，仍保正式双附件、实际读取和零自动发送断言。原通用存储错误的具体内部throw未被定位，不把它直接归成产品缺陷或已证实的单一mock根因。
- 另一版测试误取模型请求的最后一个user消息；该位置可能是DSH追加的运行上下文。现按精确用户原话选所属消息，并独立核正式输入及后续工具结果，未降低图片/文件断言。
- 本轮实际是在Aegis内核中注入可信拖放事件，不是物理桌面资源管理器的手动拖动。远程桌面指针手感、多系统主题、超大批次实际OS拖动不补算。
- 不支持文件夹和旧二进制Office等既有不支持格式，不新增格式解析能力。

## 身份、证据与资料

- 分支`codex/assistant-foundation`，基准提交`e779376`，本轮未提交。相对上一冻结输入只改`app.ts`、`app.css`、新增`file-drop.ts`、`file-app.test.ts`及新增`file-drop.test.ts`，原image-only测试源已恢复。
- 新构建`.artifacts/file-drop-20261202/runtime`，428输入清单SHA：`8f636d2c2b29f41e0b086a5d4eaa6382ecf160789e116b3d32a26c26f47a0d49`。复用Native收据`1694622da223646944cc901e878502e3b2cf7e4c78548834d412991f122e2077`。
- 证据根`.artifacts/file-drop-20261202/`：`build-green-v3.log`、`green-v3.log`、`mutation.log`、`runtime-freeze.json`、`fd-native-01/report.json`、正式journals、原图片及实际UI截图；原red/green-core/green-v2日志均保留。
- 最终效果独审`native-drop-effects-review-a.md/json`另核物理JSONL与观察日志一致、正式图片及文件原字节、工具结果进入后续请求，并目视实际UI与首答语义；未重跑模型或修改原件。60项测试通过、标准构建通过、真实模型链路通过分别记录，不当作全部产品验收。
- 方案与实现独审：`file-drop-plan-review-b.md`、`file-drop-whole-pane-plan-review-b.md`在前阶段工件目录；当前工件内`implementation-review-b.md`与`green3-classification-review-a.md`区分源码审查、测试问题和真实执行。
- 浏览器模式参考：[MDN文件拖放](https://developer.mozilla.org/en-US/docs/Web/API/HTML_Drag_and_Drop_API/File_drag_and_drop)、[DataTransfer.files保护模式](https://developer.mozilla.org/en-US/docs/Web/API/DataTransfer/files)、[目录识别](https://developer.mozilla.org/en-US/docs/Web/API/DataTransferItem/webkitGetAsEntry)、[manual popover顶层显示](https://developer.mozilla.org/en-US/docs/Web/API/Popover_API/Using#using_manual_popover_state)。DSH文件降低为模型文本引用的合同核对了当前锁定rc.1的`dsh-llm/lib/types/types.d.ts`与`content.d.ts`；结构化文件仍保留在正式日志中。

本项通过不关闭前阶段AX退出、旧全套偶发超时等独立问题，也不表示所有网站CU均已验收。

## 追加跨模块联调

本次只增加两条有明确边界的回归及一个Native测试扩展，没有追加产品业务改动。新快照`integration-runtime`与上述真实运行版的166个产品源码输入逐SHA一致；两份428项输入清单之间只变更`file-app.test.ts`和`image-app.test.ts`。原冻结runtime未改。

| 链路 | 实际证据与结果 | 证据范围 |
|---|---|---|
| 拖入PNG＋TXT＋文字→关闭侧栏view→同一Host下新view打开原对话→发送 | 关闭前等待Host确认文字及双附件ID已保存；新JS realm共享原IDBFactory，未复制旧localStorage；原文字、图片ID、文档恢复，没有自动请求；显式发送后恰好一个正式ImageBlock及FileBlock，文件SHA相等，草稿清空 | 受控提供方＋真实Host/Client/TCP＋fake-indexeddb；不声称Host冷启动，也不声称本叶再次读取文件正文 |
| 拖入图片→上传途中停止→显式重新发送 | 第一HTTP载体的signal实际中止，0正式输入、0模型调用，原图片ID保留；显式重发后仅1次prompt、1个正式ImageBlock、1次模型调用，2次上传尝试，没有旧任务被释放后续发 | gate在HTTP派发前；不声称服务器接收部分字节后终止 |
| 真实Aegis编辑带图文消息→新分支→普通追问 | 原话“文件负责人是谁？”正式编辑指向原首问ID，子分支保留精确原ImageBlock/FileBlock；原父日志前缀未变，父分支后来的数学题未混入子分支；模型重新read_document取得含“负责人：林舟”的正文并进入后续请求，回答林舟；“8加7多少？”答15、0旧工具调用 | 真实Aegis Native＋Ollama `deepseek-v4.1-flash:1017`，逐响应核显式low；不是仅看UI或答案 |

- 标准`node scripts/build.mjs`成功；两条新增定向测试2/2，7个相邻测试文件合计62/62，0失败、取消、跳过，115609.5ms。证据`integration-build.log`、`integration-targeted-1.log`、`integration-green-all.log`。首次搭建快照时漏复制构建脚本，失败于入口不存在、未进入产品构建；补复制原冻结脚本后标准构建通过，原日志保留`integration-build-launch-error.log`。
- 真实新增run `fd-integration-01`保留前次3次可信drop和原两问的所有断言，再追加编辑及子分支追问，共4次用户动作、6次主响应流；另有原生标题、连接测试等辅助请求，不能报成只有4次API调用。
- 真实run 0侧栏未捕获异常、0观察器错误，自然退出0、`forcedKill=false`、runtime前后相同；本轮没有重编Native。根操作者目视核对`edited-attachment-answer.png`及`integration-final.png`的图片、文件卡、编辑正文、负责人及后续答案。
- 方案独审`integration-plan-review-b.md`，测试/控制器独审`integration-implementation-review-b.md`；独审发现的两个问题都属于测试载体：键盘缺Native虚拟键码，以及新增阶段末尾未重核uncaught数量。均只修工件，不改产品，不移除原断言。
- 新输入清单`integration-inputs.json` SHA：`0cc92d17f93044b48c797611502ecdfee4675b02928a75911945e6a952250874`。实际journals、物理图片/文件、截图及退出收据保留于`fd-integration-01/`；追加效果独审`integration-effects-review-a.json`独立核父子物理JSONL与观察副本完全一致、原始附件SHA/图片像素及六次主响应的Flash/low。子分支read结果seq18全文含林舟，进入seq23对应后续请求；不是仅按答案推断。完整父日志前后前缀相等由运行中控制器断言，未另存before原件，独审对此保留证据范围。

这轮跨模块联调没有发现新的产品缺陷。物理文件管理器拖放及远程桌面手感仍留给人工体验；本结论不扩大为整个Agent或全部网站的验收通过。
