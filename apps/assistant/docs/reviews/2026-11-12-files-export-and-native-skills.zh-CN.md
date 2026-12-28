# 会话导出、文件读写与原生 Skill 核对

2026-11-12，分支 `codex/assistant-foundation`。本轮未使用 Computer Use，也未操作用户真实窗口。

## 已实现的产品路径

- 对话菜单：复制会话为 Markdown、导出 Markdown、下载官方 Session JSONL。
- 设置与隐私：复用现有模型/思考和共享管理入口，说明本机保存、模型/搜索服务接收范围、撤销共享与历史保留。没有永久删除/GC/临时聊天后端，因此不添加假开关。
- ＋上传：PDF、DOCX、PPTX、XLSX、CSV、TXT、Markdown、JSON、HTML、RTF、ODT/ODS/ODP；PNG/JPEG/WebP 延用已有图片准入。未发送文档是按 CID 保存的本地草稿，发送时使用 DSH 原生文件 receipt。
- 模型阅读：`read_document` 列文件、读范围、字面查找、列页/幻灯片/工作表/段落结构。每次结果明确提取状态、范围、续读位置与未覆盖内容，不等同于完整读懂资料。
- 生成下载：`create_file` 生成相应文档，通过 DSH 附件服务保存；正式工具结果记录真实引用，界面据此展示下载卡。同名版本使用不同阅读句柄，句柄不是 URL，Host 不替模型暗选版本。

保留并完成此前待验的用户反馈：首轮标题生成后固定、普通文字避免 LaTeX 箭头、将“来源数量”明确为“本轮资料数量”、说明不支持的共享标签页。直接共享 `file://` / PDF 标签页与“上传文件后解析”是不同能力，不能混为一谈。

## 谁负责什么

DSH 继续负责文件 CAS、上传 receipt、消息准入、会话事件、模型执行和持久历史。JSONL 导出使用官方 `dsh-session-log-export@0.2.2-rc.1` 的 flush/read API；Markdown 复用现有可见消息投影和固定游标分页，不另建历史库。

产品只增加文件格式策略、隔离解析/生成、受控文件工具、按会话校验的下载传输与界面。未开放通用 Shell、工作区读写、MCP、子 Agent 或网页操作工具。

转换使用锁定的 officeparser 8.7.1、pdf-lib 1.17.1、fontkit 1.1.1 与本地 Noto Sans SC 字体。文件阶段使用私有 Node 24.22.1；未替换系统 Node。库需要此安全运行时，不能在旧运行时上忽略 engines 后声称受支持。

当前限制：单文档20 MiB，每次4个文档，提取最多200万字符，单次读取12000字符，生成源文本12万字符；每 Host 最多两个处理 Worker。超时45秒、堆384 MiB，并限制 ZIP/XML/表格展开。只提取可解析文字与表格，未接 OCR，不保证图片、图表、动画、公式计算结果和复杂版式完整。旧 DOC/PPT/XLS、音视频和任意压缩包暂不支持。CSV 风险格值加单引号时明确提示变化，不声称无损或能保证所有表格软件都不执行公式。

## 查出的真实缺陷与处置

| 问题 | 修复及验证 |
| --- | --- |
| 把历史 Inbox 插入当永久读取权限 | 只认正式用户文件及成功生成结果；被撤销队列文件不授权的回归通过 |
| A 草稿异步完成使 B 的加载代次失效，卡住普通发送 | 非当前 CID 不刷新当前视图；真实界面加延迟 IDB 提交的跨 CID 回归通过 |
| 摘要校验在文件尾失败，HTTP 却发送正常 EOF | 已开始响应的失败必须断开传输；同长度损坏附件的真实 HTTP 下载会失败，不会被当作完整文件 |
| 首轮上传后 `read_document` 不可见 | DSH 顺序是 claim→选择工具→pre-step→提交 user/message。用官方 claimed 信号准备当前 turn 的工具可见性；执行仍只认正式文件。实际 Host/UI 首轮读取通过 |
| 模型把 CAS digest 拼成下载链接 | 模型得到名称、非 URL 阅读句柄和下载卡事实；实际下载由正式元数据驱动。真实 Gemma 已改为指向卡片 |
| 两个同名文件无法区分 | 提供稳定句柄，重名返回候选；真实 Host/UI 两版本生成后按句柄读取指定版本通过 |

独立审查者先后读了调用链、实际源码与测试日志；发现问题后修正并复核，无剩余源码提交阻断。这不代替窗口验收。

## 实际验证

- 类型检查及标准助手构建通过。
- 全套 **429/429** 通过，无跳过；之后最终文件改动再跑 **26/26** 受影响测试，覆盖同名版本、目录读取、资源容量回收、中文编码、跨会话拒绝、撤销权限、跨 CID 草稿和损坏传输。二者不是同一轮，不把26个新增/受影响结果冒充已进入此前全套。
- 13种文档格式均做实际生成→解析往返，包括中文 PDF；空白 PDF 明确无文字，损坏文件拒绝。UTF-16 和 GB18030 兼容读取、CSV 引号/换行和公式风险标记通过。这不是 Microsoft Office 版式验收。
- 原生侧栏增量编译完成，源码哈希与构建 receipt 匹配；只允许存活可信助手页 origin 的 Blob GET 下载及原生文件选择。普通 HTTP/data/file 下载、弹窗和任意文件路径仍不开放。

真实模型为配置中的 `gemma-4-26B-A4B-it-uncensored-FP8-W8A16`，Thinking 关闭；为隔离主任务，标题调用在本次 smoke 中关闭。没有改服务超时或增加重试。

| 场景 | 本次耗时 | 实际工具 | 结果 |
| --- | ---: | --- | --- |
| 普通聊天 | 7.145秒 | 无 | 正常结束 |
| 简单 Python append/extend | 26.915秒 | 无 | 概念及例子正确，正常结束 |
| 生成 Markdown（最终版本） | 3.338秒 | create_file | 有真实36字节附件，回答指向下载卡，未拼内部 digest 链接 |
| 读取上传 CSV | 3.023秒 | read_document | 正确回答蓝杯库存3；无工具错误 |
| 共享12000字符长网页背景后的普通聊天 | 10.206秒 | 无 | 正常写祝福，没有为文件或网页额外调用工具 |

耗时是这些单次任务的观察值，受输出长度、服务负载等影响，不是严格性能对照，不能据此声称加功能后变快或零延迟损失。长网页背景来自受控 Host 数据，真实模型调用不等于真实浏览器页面采集验收。新增生成工具定义占用少量输入上下文；普通聊天没有因此增加模型轮次。

日志、原始 usage、源码哈希和构建身份在仓库 `.artifacts/reviews/assistant-files-20261112/`。原生构建 receipt 为 `.artifacts/build/assistant-dev-20261112T083106302Z/receipt.json`。

## 仍待验收或未覆盖

真实 Aegis 窗口中选择文件、生成后真正落盘下载、系统下载列表显示，仍需用户手工确认；未启动 CU。还未承诺浏览器/助手服务完整重启后的未发送附件草稿恢复、Office 复杂排版或扫描 PDF。此前本地网页那次完整输入 Token 计数失败与低频服务停流没有在本轮归因或宣称修复。

## DSH Skill 调研结论（本轮未启用）

固定参考源码确认有成熟的原生链：`dsh-skill` 注册表、`dsh-skill-filesystem` 指定目录发现、`dsh-tool-skill` 摘要目录与模型按需加载/用户前导 `/name` 注入，以及 `dsh-client-ui-skill` 的候选和呈现。自动发现不等于加载全部正文或执行脚本；原版 UI 插件依赖自己的输入组件，需要给当前自绘界面薄接入口。未来目录应关闭默认根，只访问明确的 Aegis 技能目录。

官方 Office 技能共7个：office、office-docx、office-pptx、office-xlsx、office-render、office-export-pdf、office-recalculate。其工作流还依赖脚本执行及 LibreOffice Kit；不能直接挂上后声称当前受限文件工具全兼容。可复用机制或把工作流映射到实际具备的工具，不因此开放通用系统权限。

没有在所核版本找到现成的电商选品或“保证长文主动补读”官方 Skill。用户要求电商选品、澄清和推荐流程暂不加入，本轮未加入；Skill 自动加载及 `/` 调用目前仍是下一阶段候选，不宣称它能保证 Gemma 持续补读。

依据：[官方 Skill 实现](https://github.com/deepseek-ai/deepseek-harness/tree/fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159/packages/skill)、[官方 Skill UI](https://github.com/deepseek-ai/deepseek-harness/tree/fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159/packages/client/ui-skill)、[OfficeParser](https://github.com/harshankur/officeParser)、[ADR-010](../ADR-010-files-and-conversation-export.zh-CN.md)。参考源码提交不冒充 npm 构建提交，实际运行依赖以锁文件与验证记录为准。
