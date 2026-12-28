# 2026-12-02：气泡附件点击查看

本文件保留早一阶段的文字提取预览结果，不能作为最新产品合同。随后用户要求优先正确打开、不支持就明确说明，已改为Markdown排版/原文切换，TXT/CSV/JSON查看原文；PDF、Office和HTML暂不提供原版预览，只保留保存原件。生成、模型读取和下载能力未因此撤掉。最新验证见[Markdown与文件查看](2026-12-02-markdown-and-file-viewing.zh-CN.md)。下文94项和四步原生结果属于旧阶段，不与新阶段相加。

## 结论与产品边界

用户气泡中的文件改为“文件图标＋文件名”，移除KB与下载按钮。点击在助手内弹出只读“文本预览”，关闭返回原对话；保存原文件放在预览窗口里。图片保留现有点击放大、适应窗口、滚轮缩放与关闭逻辑。生成交付文件的下载卡没有改成预览卡。

这是文件文字内容的预览，不是PDF页面或Office原排版查看器；扫描件可能没有可提取文字。预览不调用模型，不执行附件HTML、脚本或宏，也不把文档送往外部Office转换服务。原文件保存继续保留既有先准备字节、再显式点击保存的合同。

## 职责与复用

- `file-attachment.ts`只负责当前正式附件的按钮、dialog、分页和生命周期；文件引用与SID由现有消息视图注入。同名文件不共用全局缓存；缓存仅随该视图存在。关闭/重开使用不同controller，旧解析和旧保存操作不能回写新弹窗；销毁/切会话会清理。
- `/bridge/session/file-preview`与原`/bridge/session/file`共用严格字段校验、view会话范围以及`sessionFilesWithStoppedHistory`的精确SID、attachmentId、文件名查找。只对已授权CAS引用调用现有`attachmentBytes → fileCodec`，不是新文件库或新解析器。DSH正式流已有最终长度/SHA校验。
- 解析沿用现有2并发、45秒、384MB Worker内存、20MiB原件、200万提取字符及禁网配置；HTTP只返回`text/status`。Client核类型、状态和长度后，以`textContent`显示，每段12000 UTF-16单位，分页不拆代理对；翻段不重新解析。不更改页面CSP，不嵌入活动HTML或外部frame。
- 从`file-card.ts`提取现有下载button/status/dispose供生成卡与预览footer复用，未复制第二套下载流程。没有修改模型路由、提示词或浏览器操作策略。

## 实际验证

| 层次 | 结果与限制 |
|---|---|
| 标准构建 | `node scripts/build.mjs`通过，沿用固定依赖和补丁；未改Native，无浏览器重编 |
| 新增定向 | 8/8通过：气泡精简、纯文本不执行HTML、Unicode分页不丢字、关闭重开迟回隔离、partial/no-text、显式重试、旧下载按钮失效、生成卡原行为，以及真实Host/Client读取和保存 |
| 授权与字节 | 实际TXT预览及原件保存相等；XLSX预览含原表格值；foreign view及错误文件名被拒，损坏CAS预览返回422，不冒称成功 |
| 相邻回归 | 10文件94/94，0失败、取消、跳过，87954.3ms；含拖放、文件、图片/放大、草稿、停止、编辑与既有格式解析 |
| 真实Aegis | 原4次用户动作链保留：图文读取→普通追问→带附件消息编辑分支→普通追问。新增真实鼠标点击文件、正文三行精确匹配、关闭重开缓存、再关闭；气泡没有small/下载图标，modal中显示文件名及“文本预览”，保存按钮在modal里 |
| 预览请求 | 仅一次`/bridge/session/file-preview`，请求SID、SHA、文件名与原正式附件相等；重开不重复解析；零`/bridge/session/file`原件下载；无新增正式user/assistant/tool/turn事件，prompt数未变 |
| 真模型与清理 | 原4用户动作共6主响应流，逐响应保持Ollama Flash显式low；另有标题、连接探针等辅助请求，不能称只有4次模型API。0未捕获侧栏异常、0观察器错误，Native自然exit0、不强杀，冻结输入前后相等 |

实际文字预览的窗口与操作在真实Aegis中执行；文件授权与解析经真实Host/Client/TCP验证。JSDOM的open/close单元测试不冒充原生焦点和窗口布局。原生测试没有点击保存原文件；完整保存字节证据来自受控提供方的真实HTTP/UI测试。未另外补测已停但未物化输入的preview专例，当前复用已停历史下载的相同授权过滤。

## 来源、身份和证据

- 产品参考：Slack把消息文件预览与下载入口分开：[官方文档](https://slack.com/help/articles/201330736-Add-files-to-Slack)；Teams支持应用内打开和关闭返回原位置：[官方文档](https://support.microsoft.com/en-gb/teams/files/edit-a-file-in-microsoft-teams)。这是可借鉴的常见模式，不宣称所有产品有唯一标准。
- 当前锁定DSH rc.1安装包的attachment与client-file-upload实际导出已核对：负责持久附件、读取与上传，不提供现成Office原排版查看器；没有改安装后的SDK。
- 快照`.artifacts/file-preview-20261202/runtime`，430项输入清单SHA `74268e2adb4cfc3e1cfbad2b3061c28eb3032dd62a7e64b8fe0cf4d62cc1a17c`；复用既有Native收据SHA `1694622da223646944cc901e878502e3b2cf7e4c78548834d412991f122e2077`。未提交、未推送、未启动供用户验收的常驻窗口。
- 工件根`.artifacts/file-preview-20261202/`：`build.log`、`targeted-1.log`、`green-adjacent.log`、`frozen.json`、`fp-native-01/report.json`及实际journals/截图；`file-text-preview.png`、`edited-attachment-answer.png`已由root目视核对。
- 首次构建失败是新增单元fixture的品牌AttachmentId类型未标注；修正测试类型后标准构建通过。原日志`build-test-type-error.log`保留，不当作产品红测或产品修复证据。
- 方案独审`plan-review-b.md`，实现独审`implementation-review-b.md`，Native控制器独审`native-controller-review-b.md`；实际效果独审`effects-review-a.json/md`再次核对真实预览请求SID/SHA/文件名、原TXT字节、父子物理JSONL与观察副本、图片像素和六次Flash/low主响应；未发现新阻断。完整父日志前后前缀比对仍是运行中控制器断言，未另存before原件，不冒称独审再次完成时间比对。

本阶段结论只覆盖上述附件查看与相邻链路，不关闭此前独立的AX退出、旧全套偶发超时或复杂网站CU验收项。
