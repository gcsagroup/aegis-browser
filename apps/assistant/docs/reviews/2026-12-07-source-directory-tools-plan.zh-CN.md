# 冻结来源目录与分页工具：实施单元

状态：已独立准入并完成实现、正式自动组合和当前合法容量的真实侧栏验证，见[证据](2026-12-07-source-directory-tools-evidence.zh-CN.md)。承接已签的逐目标读取隔离，先接通 Node→官方 Host/工具/持久事件的目录合同，再独立开放 Native 的较大成员容量。此单元不提高现有10页共享上限，不新增正文累计页数上限。

## 最小职责切分

1. 复用 `ConversationBinding.linkedReads` 作为本 RID 已冻结、已完整证明的可读来源集合，保存一份不可变元信息目录和随机目录实例标识。目录只列当前已有读取协议可表示的来源；用户共享的不可读标签仍在原 UI 资料目录和独立当前页状态中，不伪造 document 或正文。阶段3b再处理较大成员目录/不可读项的完整投影，不以本步骤冒充全部容量完成。
2. `prepare` 的旧 `linkedSources` 仅作为有界预览，仍最多10项；新增稳定的小描述 `sourceDirectory:{version:1,total}`。预览之外必须可发现和读取，不能把截断当完成。当前只有10的旧 Native 不会因该描述而扩大成员权限。
3. 通过原官方 `defineTool` 扩展增加只读 `list_page_sources(cursor?)`，返回 `{version:1,total,items,nextCursor}`。页面最多32项，且整个 JSON 控制在16KiB UTF-8字节；超长元信息可使每页少于32。该元信息预算与HTML正文12000字节不是同一字段，16KiB可容纳现有字段长度守卫允许的一份极长Unicode元信息，而不截断网址。游标是目录实例+位置的非权限句柄，绑定原 SID/RID/binding；客户端只回传，不解析或拼接。没有新后台浏览器、MCP服务或运行状态机。
4. `read_page`/`find_in_page` 保持原工具名和正文协议。新增窄 provider 解析方法，从本 RID 原目录解析明确 source_id，绝不刷新成实时成员；目标正文仍走刚完成的原 source/edge/doc 校验。仅在可读目录确认的来源上允许首次 `read_page` 省略 ref，等同现有 linkedSources 行为。任意 ID、旧游标、另一 RID/SID、撤销、换文档、结束和迟到结果均不能续权。
5. 元信息准备、目录工具与 ID 解析均先验证 prepared 与原 owner；目录枚举不触发正文、Actor、授权、页面激活或创建。记录只含声明的 id/title/url/documentId；Native lease、proof/edge、本地symbol不进入模型或日志。
6. `snapshotContext`、payload能力、模型说明、正式 capture receipt 和客户端解析同时接通有界描述，保留旧上下文文本、单页正文、扫描、并发、工具和CU边界。历史只保留当时描述/实际工具结果，不重新激活目录或权限。

## 成熟机制依据

借鉴 MCP 官方 SDK 的服务器决定页大小、客户端仅回传 opaque cursor、nextCursor 表示续页的方式，仍使用本项目已安装的官方 DSH tools 注册能力，不接入另一套工具总线：[官方 SDK 分页说明](https://csharp.sdk.modelcontextprotocol.io/v2/concepts/pagination/pagination.html)。源代码真实合同以锁定的 `@deepseek-ai/dsh-tools` 导出和现有 page-tools 注册调用为准。

## 验证与关闭条件

- 纯目录合同：47项稳定分页、长中文标题/合法长URL的字节边界、重复游标确定性、空目录、非法/跨目录游标、不泄露额外字段。
- 真实 Native 适配器+framed受控事实：绑定/准备/列表/解析均零正文；目录冻结后新增不进旧 RID；撤销单目标不影响其他，旧目标仍拒；owner未prepared/关闭/结束/ABA及迟到目录结果拒绝；旧v1/v2不误开放。
- 官方 Host/Client受控模型：实际调用目录第二页、按返回的非预览 id 读正文，工具结果持久化；伪造ID/超预算/Stop仍拒；不得靠测试直接提供正文替代 provider.read。此项可用受控 provider 表达47项，明确不算 Native 容量或真实模型验收。
- 标准 JS 构建、相关回归、独立审查；真实 Aegis + Ollama Flash low只验证当前 Native 合法目录的完整链，记录真实模型是否选择目录工具。不得为强迫走工具给用户 prompt 教步骤。

完成本单元后，还须按容量测量、Native多批基线原子闭合及明确能力协商开放较大成员集；当前页不能被预览/目录容量悄悄排除。最终整体三遍完整验收仍保留。
