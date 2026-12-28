# G5：联网来源、历史查找／最近关闭恢复、整段复制

用户于2026-11-08要求按“联网与可靠出处→历史查找及恢复→整段回答复制”实施，继续逐步独立对抗审查；随后告知CodeBuddy中有Exa／Tavily，找不到可先放下，并表示休息。Root不再请求普通实现确认，在独立分支内持续推进。模块取舍见[ADR-005](../ADR-005-search-history-copy.zh-CN.md)。

## 本轮接通的产品链路

- 搜索采用固定官方`dsh-web`／`dsh-tool-web@0.2.2-rc.1`。已配服务时模型只有`web_search`，每次最多1个查询、5个来源；没有注册全文抓取、通用MCP、Shell或网页自动操作。未配服务的组合保持0工具。
- 经用户授权只读定位CodeBuddy默认数据目录的配置：Exa启用、官方远程MCP且无鉴权；Tavily停用且未找到API key。没有复制密钥、调用其他工具或修改CodeBuddy。随后依据Exa官方说明接匿名限流搜索网关，固定`@modelcontextprotocol/sdk@1.32.2`仅作传输，不向模型暴露远端工具目录或instructions。Tavily／Exa HTTP API提供方也保留，须显式可信配置。
- 搜索来源来自正式`tool/result.meta`，可展开标题、网址、摘要、检索完成时间和已提供的来源日期；错误单独呈现，绝不冒充0结果。模型自己写的普通Markdown链接不自动成为已检索来源。来源重开仍来自官方日志，不重复搜索。
- 历史菜单新增聊天正文搜索，沿用官方Client API和SQLite派生索引。支持中文关键词，结果打开真实旧聊天；原生模式新开标签并加载旧CID，继续追问不混入另一个标签的聊天。
- Chromium最近关闭入口通过受控extra_data保存版本化CID，恢复插入前读回；不保存旧文档、共享、token或读取授权。恢复页须重新共享。普通浏览器URL历史及仍打开标签的完整冷恢复不在这个钩子的能力内，不按URL永久关联。
- 回答下方有“复制回答”，复制原始Markdown正文；代码块复制复用同一显式写入接缝。复制瞬间冻结文字版本，成功才显示已复制，失败可见，不读剪贴板、不复制隐藏网页或工具资料。

## 对抗审查实际发现与处置

1. **失效背景CID阻塞健康窗口，P2。** 原先初始化任一背景恢复页时找不到旧会话，整个窗口state失败。Root改为按标签隔离后台初始化故障；取消及窗口生命周期仍传播，当前选中的失效页仍显式失败，不创建替代聊天。回归覆盖健康→失效页拒绝→健康恢复，创建数0；独立复查通过。
2. **SDK执行远端输出schema，P2。** 原先调用listTools会让SDK编译并执行上游outputSchema。审查者纯内存复现恶意正则约945ms，20ms定时器无法中断。修复后完全移除目录发现及schema缓存，固定调用已知搜索；出站RPC只允许握手、受控取消和固定参数搜索。实际SDK回归确认危险schema未被获取／执行，structuredContent不能冒充我方来源。
3. **notice码点和UTF-16预算不一致，P2。** 8条astral字符说明可生成6407长度文本，使合法来源卡整体失败。Host统一3200 UTF-16单位安全截断并保留truncated；独立内存复现和正式Host用例均确认来源保留、没有尾高代理。
4. **依赖版本自检认错package.json。** SDK exports把package.json映射到dist/cjs内的模块格式文件，该文件没有version。版本自检曾报undefined；Root改为在已解析包内部回溯并核对name身份，再检查exact版本，不改SDK或跳过校验。增加真实SDK导出、普通包及缺失包回归。

历史搜索的权限回归特意从新view开始，不先list，防止列表已经授予所有ID而产生假绿；迟到查询使用实际TCP的旧正式结果延迟交付，不靠假结果验证UI。整段复制检查工具meta、按钮文案和私有页面测试上下文都不进入复制内容。

## 自动与真实服务验证

完整标准`pnpm test`最终为**140/140通过**，失败、取消、跳过均0，包含版本自检修复的新回归。初轮138/139的唯一失败是新增搜索框成为菜单首焦点后，旧测试仍预期select；按新的可访问入口修正焦点及Escape检查后通过，没有改变产品去迎合旧断言。最终日志为`.artifacts/reviews/assistant-search-history-2026-11-08/app-tests-final.log`；`check:runtime`也已通过，精确版本与发行完整性检查保持开启。

专项覆盖官方Host工具循环、正式来源meta和冷重开不重查、失败不装成空搜索、停止到搜索AbortSignal；SDK握手／JSON／SSE／物理取消／有界正文／限额及危险元数据；中文历史查找、Host重启后从原JSONL找回、未授权ID拒绝、真实旧聊天继续、旧查询不污染新草稿；Markdown与整段复制。默认自动测试均使用明确受控模型与HTTP／Native事实，不调用公司服务。

显式手动检查另用**实际内网Gemma＋真实匿名Exa＋构建JSDOM界面＋TCP＋官方Host／Client**：提问查找MDN HTTP状态码官方文档，真实选择搜索1次，取回5个来源，模型请求2次，正式终态completed，来源卡5条，回答引用实际返回的MDN原始URL；从Host启动计起整链耗时9573ms，不是单纯搜索延迟。Root已读正式日志和实际回答核对。证据从`apps/assistant/dist/.artifacts/manual-search/latest-*`归档到本轮`.artifacts/reviews/assistant-search-history-2026-11-08/`。这只证明该公开查询链路，不代表所有新鲜度、完整事实核验或模型行为已通过，也不是真实原生窗口验收。

## 原生构建与边界

0349补丁从固定Csrc HEAD叠加0343–0348后在独立index重放，6文件逐字匹配canonical，SHA256为d83357d0757a5d1e6992d9f5b8ff0e2c8f947eb6b81fda18eaa0022686217aa9。标准开发入口新增4条固定输入及固定CompileRestoreTestObject开关，不开放任意构建目标、clean、reset或终止浏览器。

回执`.artifacts/build/assistant-dev-20261107T182457825Z/receipt.json`为built：GN重新gen --check通过，生产Chrome增量11/11，聚焦测试对象及其生成依赖573/573；34个受控源码输入。测试对象编译不是执行6项C++测试，receipt明确`testsExecuted=false`；没有链接整个unit_tests程序。该阶段DLL SHA256为c0579f236a485db86c3f105fdfa968d61d9584fe796682b6149e267c52ef529b。

独立审查已核原生关闭顺序、Profile／开关门槛、JSON拒绝、同URL不同CID、GN依赖和脚本目标边界。实际Ctrl+Shift+T、关窗口恢复、真实剪贴板、真实链接点击和窄栏布局仍需用户窗口验收。普通URL历史自动关联、全量冷恢复、公司Gemma此前误称当前页的问题及i18n仍保留欠项。本轮没有因此宣称全部Gemini行为一致。

## 核查入口

公开查询的结果、正式日志和回答分别归档为本轮证据目录的`real-search-result.json`、`real-search-public-journal.json`、`real-search-public-answer.md`。`validation-result.json`和`final-input-manifest.json`绑定自动日志、实际源码与构建指纹；原生build receipt的productCommit是构建时旧HEAD，不能据此声称旧提交包含本轮源码，应核对34项canonical文件哈希。独立复查已确认140项标准回归及SDK包身份修复，没有新增阻塞。
