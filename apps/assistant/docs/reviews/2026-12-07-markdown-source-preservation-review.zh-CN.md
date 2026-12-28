# Markdown读取保真：窄方案独立审查

结论：可实施，未发现阻塞。仅在worker既有原文本parse分支加入md，比修Office AST、另造任务列表解析器或为模型写补救提示更直接。当前只读审查，不改产品、不跑测试/UI/模型、不构建。

实际责任链已核：`host/file-tools.ts`先根据正式会话附件授权文件；read_document读取附件bytes后调用fileCodec(parse)。`files/codec.ts`保留20MiB输入、两个处理槽、45秒、384MiB worker及取消后terminate。`files/worker.ts`已将md列入decode范围并拒绝NUL，但parse目前不进txt/json原文本分支，转OfficeParser.parseOffice再ast.to(text)，会把原Markdown的任务勾选、链接和代码标记变成渲染文字。source预览及generate(md)原本就直接保留文本，不需一起改。

最小改动只扩该原文本分支到md，复用UTF-8/UTF-16 BOM及GB18030兼容警告、2M提取字符上限、空文本状态与现单一“正文”区间。原始HTML/代码围栏只作为字符串，不执行或加载资源；worker禁fetch等既有保护不动，不能顺便让CSV/HTML改变解析语义。

read_document的read、find及outline全部基于同一个parsed.text与sections；find使用indexOf，read用slice，offset是既有JS字符串位置。MD回原文后CRLF与标记都计入同一坐标，单一正文区间完整覆盖即可，不必为此新增heading解析、正则或ref协议。旧AST段落标签不应作为保留原文件的理由。

必要验证按风险收敛：先取得旧parse丢勾选的准确红，再断言新parse结果等于解码后原MD全文，含[x]/[ ]、link、fence与换行；不只检查一个标记。保留编码/NUL/字数与取消边界的既有回归，Host层读取/查找/outline的offset可回切同一文本，真实侧栏上传后检查正式read_document工具结果，而不是只看模型声称已读或预览显示正常。

Agent的解析cache仅按attachmentId/name存在本进程Map，旧结果不会因更新dist自动重算。真实新实现验收应使用新Host/新上传，保留历史原工具结果，不把旧缓存当新实现资格，也不为此新增迁移或重写历史。

本方案不涉及完整文档研究后端、复杂Markdown渲染、Native或全模块验收；实际实现与红绿及真实侧栏证据另行限定终审。

## 实现及正式测试复审

结论：本次实现可通过，未发现必须修改项。与证据目录`markdown-input/worker-before.ts`逐行比较，产品只在既有raw分支加入`format === 'md'`及说明注释；Git相对分支基线的其他worker变化来自既有阶段，不能混算为本次改动。Office格式、生成与source预览均未因本次修改改变。

已亲读`markdown-input/red.log`：旧正式dist真实worker上3项为2FAIL/1PASS，两个失败准确显示任务列表变成`- Review`/`- Plan`且链接目的地、围栏及CRLF丢失；二进制、超长与预取消保护原本通过。不是模块加载或前置失败。

正式`markdown-input/formal.log`为61/61，零失败、跳过和取消。新增Markdown测试断言完整原文相等，覆盖大小写勾选、嵌套任务、链接目的地、代码围栏、表格、CRLF、UTF-8 BOM、UTF-16两种字节序及GB18030诚实警告；同时保留NUL、提取字数及预取消拒绝。实际挂载App通过正式上传、Host/Client及受控模型执行三次`read_document`，持久工具结果的read全文、find的精确位置与outline完整正文区间均与上传源一致。这属于官方链路受控测试，不能冒称真实模型验收。

已复核`host/file-tools.ts`原权限入口、附件字节读取与worker限制仍在；Markdown只作为字符串返回，不执行围栏、HTML或链接。主进程20MiB/2处理槽/45秒/worker内存和终止规则未改，worker的NUL/2M字符/禁fetch未变。已有正式组合继续覆盖其他文件、编码、并发容量、取消、损坏文件及未授权附件。

当前产品身份：worker.ts SHA256 `60559586741DB61E35FBD45DE38184D9FB7490E0AE7249DCCB6D51EAD478BF86`；正式worker.js `C0ECDAFE4F6A6D06B7CE5E7782726C7803F208E6BA4273668B990A967BE44828`，dist包含相同md条件。真实新Host/新附件侧栏证据待独立末核；本节不签该部分或整个目标完成。

## 真实侧栏free-b-48限定终审

结论：该次Markdown上传、正式读取及后续对话链路通过。已亲读原`official-client-events.json`，并查看整浏览器图6、8、10。新Profile/Host中的正式用户消息seq8携带47字节`ui-note.md`附件；真实Flash自主调用`read_document` seq15，seq16返回非错误原全文`# UI note\n\nOwner: Lin\n\n- [ ] Review\n- [x] Plan\n`，与47字节输入及其附件SHA256完全相等，offset0/end47/nextnull，警告为空。不是预览内容或模型自行推测。

首轮seq19根据原勾选正确区分Plan已完成、Review未完成，图6可见对应表格；第二自然追问seq29仍准确给出Review，图8可见未勾选标记；第三换题seq38回答54，图10无红字或灰字遗留。三轮正式终态seq21、31、40均completed。仅此范围判断可继续，不能从三轮推断所有附件或全系统已完整验收。

已独立计算17个运行文件在before/after及当前磁盘的SHA256全部一致；其中worker正式身份与上节相同。原Native060011788Z测试EXE SHA256与report一致，Native退出0、gtest1/1且零失败，cleanup为空、凭据扫描为空且测试凭据已移除。主模型请求为Flash low，目录中单独auxiliary请求使用none，不混算为主模型切强度。

本轮是实际挂载侧栏、真实renderer File/drop上传与真实Ollama模型，未执行OS文件拖拽。10张整窗中本审查实际看了6/8/10。原`report.json`保留`businessAcceptance:false`与`REQUIRES_REVIEW`，独立资格另存`free-b-48/qualification-review.json`，不改写原报告。此终签只关闭Markdown语义丢失及该真实链路，不涉及其他未完成项目或全目标三遍验收。
