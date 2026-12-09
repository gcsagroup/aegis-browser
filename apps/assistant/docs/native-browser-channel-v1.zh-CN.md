# G3 原生读取窄通道 v1（实施合同）

状态：实施中，未验收。沿用 ADR-005 的 Host／Client 事实归属；本合同只描述浏览器与其专用 Node 子进程之间的读取载体，不代替 DSH 的会话或运行协议。

## 载体和生命周期

采用父子专用 stdin／stdout 字节通道，4 字节 little-endian 无符号长度＋UTF-8 JSON，单帧最多 1 MiB，版本恒为 1。stdout 专用于帧，Node 诊断走 stderr；不新增浏览器 HTTP 监听或反向长轮询，不给 UI 现有 bearer 增加 native 权限。Native 句柄只继承给该子进程；读写 I/O 不占用当前 Launch／ready／退出等待序列。Profile 释放或通道损坏关闭在途读取，子进程退出使管道读写结束。

浏览器通过显式 `--aegis-assistant-native-channel=stdio-v1` 决定启用，再仅给其 Node 子进程设置 `AEGIS_ASSISTANT_NATIVE_CHANNEL=stdio-v1`。开发启动脚本默认传该开关，`-ChatOnly` 可保留纯聊天验证。普通直接启动 Host 的测试没有原生能力，继续 unavailable。

## 信封

请求：`{version:1,kind:"request",id,method,payload}`。

响应：`{version:1,kind:"response",id,ok:true,result}` 或 `{version:1,kind:"response",id,ok:false,error:固定短错误码}`。

事件：`{version:1,kind:"event",method,payload}`。

id 为 1–80 位 ASCII 字母／数字／下划线／连字符，Native 与 Node 各自使用随机 UUID。双方拒未知 version／kind／method、额外信封字段、非法 UTF-8、截断或超大帧。每次请求有 10 秒上限，最多 16 个在途；取消发送 `request/cancel` 事件（payload 仅 `{id}`），接收方丢弃晚结果，不把物理取消变成第二个模型停止状态。

## Native → Host

- `surface/open` 请求：`{surfaceId,capability,contextId,scope:{profileId,windowId}}`。均由原生生成，capability 为新随机 64 位小写十六进制 UI token，与服务 bootstrap token不同。Node 注册成功回 `{accepted:true}` 后，浏览器才用该 token 加载现有 `/` 助手页。
- `surface/closed` 事件：`{surfaceId}`。撤销该视图 token／HTTP Peer 及新增操作，不撤销已经绑定到窗口 Context 的已接受输入。窗口／Profile 身份均不从 UI 获取。
- `context/closed` 事件：`{contextId}`。真正窗口关闭或原生范围销毁，撤销该 Context 的读取。Profile／通道销毁也关闭所有 Context。

窗口 Context 在同一个 BWI 存活期间保持稳定，保存明确 BWI 弱引用、文档跟踪、按会话的授权及在途读取。View 重开可更换 surface/token，但指向相同 Context；历史与草稿仍复用当前 Host 的原 origin／内存分区。不查询全局活跃窗口。Surface 是临时界面连接，不能拥有后台已接受工作的读取生命周期。

## Host → Native

- `context/describe`：`{contextId}` → `{document:BrowserDocument|null,reason?:固定原因}`。BrowserDocument 沿用现有六字段 `profileId/windowId/tabId/documentId/url/title`；读取当前所属窗口的活动页，非 HTTP(S)、PDF、错误页、无效主文档、跨 Profile／迁窗均不能成为可读 document。此步骤只取元信息，不取正文。
- `context/share`：`{contextId,sessionId,enabled,document:BrowserDocument|null}` → `{enabled,revision}`。enabled=true 必须核对仍为当前的同一个文档；false 立即撤销该窗口／会话的在途权限，真实权限变化才增加 revision。原生自己持有授权，不信 UI 自报身份。相同文档的重复授权幂等。
- `context/read`：`{contextId,sessionId,requestId,document:BrowserDocument,revision}` → `BrowserPageSnapshot & {truncated:boolean}`。Snapshot 沿用既有 version/sessionId/六字段/capturedAt/text。只读该 Context/session 已授权的当前文档，前后校验窗口、标签、WebContents、WeakDocumentPtr、URL 和 grant revision；截断明确标记。禁止 HTML、Cookie、任意 JS、截图或操作命令。

同文档 SPA URL 变化也使旧读取失效。源标签导航／关闭／迁窗／撤销后晚回包不得用于本轮输入。已经冻结并进入 DSH 的来源不被导航改写，正在生成的回答不因此取消。单独关闭侧栏不取消已接受输入的准备；读取仍依赖真实窗口、文档及授权存活。

## Host 产品层和 UI

Node 仅将经 native surface/open 登记的 UI token 配对到该 surface。原 bootstrap token 可用于既有纯聊天测试，但没有页面范围；页面不能在 view/open 或 prompt 中自报 surface/window/tab/snapshot。

现有 HTTP View 与 token 的配对在服务端完成。正式 prompt 派发前，仅把 `(sessionId,requestId)` 从 live Surface 固定到其可信 Context；相同 requestId 不得换绑到其他窗口。G3a pre-step 凭该 Context 引用读取新鲜授权资料，关闭 Surface 后仍可继续，仍走官方 runtime-context 持久事件。新的外部请求必须持有 live Surface，不能自行选择 Context。

G3 先实现当前页：UI 显示当前页标题和可读／未共享／不可读状态，可取消、重新共享；未共享或当前页面不支持时仍能普通聊天。共享意图在同一窗口／会话的视图重开期间保持，导航不因其本身重新打开用户取消的共享。当前页规则先完成并验收，多标签与逐标签会话绑定随后接。

UI 的共享状态请求走现有认证 HTTP 的受限产品入口，由 Host 产品模块处理；传输层只验证 View／会话范围和派发，不拥有页面状态机。正文仅来自原生通道，HTTP 不能上传“原生快照”。

## 正文范围

继续复用直接 APC，不启全局 PCES 自动提取／落盘。新增默认关闭的 `exclude_form_and_editable_content` 和 `main_frame_only` 选项：renderer 在 flatten 前排除表单控件、继承可编辑内容和 iframe；browser collector 在 main_frame_only 下不请求子 frame。只投影静态 text_data，不转发 APC 其他字段。覆盖 textarea 子树、pointer-events:none contenteditable、display:contents、shadow DOM 与普通正文旁搜索框的反例，原选项默认行为不变。

原生回包正文最多 48,000 UTF-8 字节，G3a Host 仍按本轮 12,000 JS 字符预算进一步截断；这不是 token 精算。真实窗口读取、超时、撤销、导航竞争和权限隔离分别验收，不用通过编译代替。
