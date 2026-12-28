# 编辑、接纳与新会话加载的修复前方案

基线 2272e865；沿用工作树中上轮形式规格与红例，保留全部原日志。用户已明确授权修复、真实 Aegis 侧栏复测及剩余红例定位。

产品边界已确认：聊天、搜索、共享阅读先达到内网试用门槛；复杂网页操作单独验收；首批 3–5 名同事定向使用。本轮仍修三项已确认问题，不将复杂 CU 的未验部分改成通过，不发布或向同事发送包。

## 责任与方案

| 问题、已确认原因 | 最小修复与原生能力 | 失败及边界 |
| --- | --- | --- |
| 编辑只保留 text/image，漏 FileBlock | 从被编辑的原始 user/message 保留有序 image/file；复用 fileReference、fileFormat、FILE_LIMITS 和官方 attachments.readFileStream，再交 admitPromptContent、官方 fork/followup | 先校验额度再顺序流式验读，不攒整文件、不复制 CAS；缺失、损坏、取消不落新 child 输入。已接纳 child 的恢复优先查官方 witness，不回滚已发生事实 |
| 旧编辑回执只比当前 SID，A→B→A 仍通过 | 捕获现有 selectionIntent；每个相关 await 后核同一选择意图、SID 与原 Native selectionKey。保留服务器 openHistory CAS | 子分支已经保存就保留在历史；不抢后来的选择，不自动重发。Native watch 已打开 child 时旧回调退出，不反向撤销 |
| claim 后、普通 user/message 前不在 SDK 去重查询范围 | Host 纯查询复用当前队列、原普通日志，加本 Session own seq 的正式 Inbox inserted RPC；现有同 SID dispatch fence 内调用，已接纳只返原 accepted | 不修改 SDK、不建 claimed Set/TTL 表/第二队列；入口鉴权、view/session scope、取消检查保留。Stop/remove 不使原 RPC 再次入队；新意图用新 requestId。保留 SDK first-acceptance 和继承历史语义 |
| 新 Native SID 晚于 Client 初始目录，retain 在 try 外同步抛，留下加载界面 | 用官方 sessions.refresh 建立已知身份，再调用 retain；两者仍属于当前选择生命周期，异常进入已有可重试失败界面 | 不预创建测试 SID，不靠 sleep；防 shared refresh 加入旧读取、迟回切会话、关闭及同步 throw。界面等待沿现 binding deadline，不改变模型/工具运行期限 |

文件准入的官方合同已经核读：dsh-attachment 的 admitPromptContent 对 FileBlock 透传，不检查文件额度；dsh-attachment-local 的 readFileStream 在完整消费末尾验证长度和 SHA，并传播取消。因此只补 file filter 不足以交付。

请求接纳的官方合同已经核读：dsh-api-session-controller README 的 queued/logged 重传返回原接纳；其 hasPromptRequest 实际仅查询当前两队与普通 user/message。正式 Inbox splice 已同步进入 Session 日志，正好覆盖缺失窗口。补充查询只承认本 Session 新增的接纳事实，不改变 fork 继承 pending/普通输入的原有规则。语义是“同一请求不增加副作用”；[AWS 的幂等重试实践](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/)也强调调用者请求标识与重试副作用的关联，但本轮不照搬其参数冲突协议、不扩大 SDK 合同。

普通会话持久性仍由官方 Session/flush 负责；不声称未 flush 即可抵御任意掉电，也不声称模型生成新的 tool call 时具有业务副作用去重。

## 修改前审查

- 文件/回执：作者 tool_loop_plan_review 核官方附件与 Native CAS；根核读原始源码后批准，保持两处产品边界。
- 接纳：作者 cu_failure_budget_review 核官方 Gateway、单一 interceptor、Session own seq 与归档/继承规则；根核调用入口、owner peer、scope 与官方原始判断后批准 Host 纯查询方案。
- 初始化：mcp_actionability_probe 用同 factory、实际官方 Client 捕获 retain 的同步 unknown-session，并与生产 main 装配对齐；B 与根独立核等待/过时代次和资源释放。方案审查后再改，原矩阵不改变业务断言。

## 验证顺序

1. 保留三个最小红例及初始化红例；先落回归，再修事实所有者。
2. 统一标准构建；先跑编辑、接纳、初始化及标题定点回归，避免一开始全量重复。
3. 跑相关跨模块集合与原 27 格搜索矩阵，原未完成项逐格记录；只修标题等待前提，保留严格结果断言。
4. 独立审查源码差异、原日志和副作用；必要的形式模型按新机制更新，旧快照不改。
5. 当前源码/runtime、固定 Aegis 二进制、隔离 Profile，真实侧栏结合 Ollama Gemma4/DeepSeek 走编辑前后组合；受控故障注入、真实模型、可见窗口与普通人工验收分层记录。
6. 没验到的仍标未验；不以编译、形式图或单次工具成功代替文件可读、目标正确、正式终态和用户实际看到的内容。
