# Aegis 上限、单位与超限行为

核对日期：2026-11-11。依据当前分支源码、固定 DSH 0.2.2-rc.1 / PiAI 1.5.0 和已核实的模型服务。章节查询 18/18、Renderer 7/7 已执行，浏览器已编译；真实窗口 GET 定向读取和新标签页正确跳转获确认。分页、生命周期和最新卡片边距仍待窗口验收，不能把一个章节的通过扩大为全部场景通过。

token、JavaScript UTF-16 长度、UTF-8 字节、图像像素是不同单位，不能互相直接换算。以下“字符”专指代码的 UTF-16 长度，不是汉字数或 token 数。

## 模型与生成

| 项目 | 当前值/边界 | 实际超限行为与缺口 | 代码/证据 |
| --- | --- | --- | --- |
| Gemma 部署上下文 | 65,536 tokens | 输入、历史、工具定义/结果、模板及输出共同受约束；不是网页单独配额。 | company-model.ts；已实际读取模型服务元数据 |
| Qwen 部署上下文 | 262,144 tokens | 本轮对照复用的服务；不是当前 Gemma 启动配置自动获得的容量。 | 对照 available-models.json / model-config.json |
| 单次输出 | 当前 Gemma 启动配置及新 Qwen 对照均未配置独立固定 maxTokens | 最终输出≤传入 ceiling，且≤min(部署窗口, tokenizer 声明窗口)−完整输入计数−4096。ceiling 还可能被上游估算收紧。旧 Qwen 备份中的4096是旧诊断帽，已退出正式对照；不能误认为现行默认。 | host/company-provider.ts、token-budget.ts |
| 安全预留 | 4096 tokens | 是容量预留，不是固定输出长度。空间不足明确失败，不发送该次生成。 | token-budget.ts |
| 输入 token 计数 | 最终官方 API payload 的 messages、tools、chat_template_kwargs；15秒期限 | 计数失败停止该次生成，不能盲发；现有界面仍偏通用错误提示。 | token-budget.ts |
| 模型请求超时配置 | 等待HTTP响应头120秒；等待下一条有效流事件60秒 | 固定 OpenAI SDK 收到响应头即清除120秒计时，流式正文没有该总截止；DSH 的60秒闲置不由任意心跳字节刷新。超时前正文在正式attempt中保留，界面已补显示恢复；同会话后续恢复已用实际HTTP/SSE验证。不能据此证明远端GPU立即停算。 | company-provider.ts / OpenAI 7.19.0 / [稳定性记录](2026-11-11-stability-and-card-layout.zh-CN.md) |
| 模型请求自动重试 | maxRetries=0 | 当前没有失败后自动换模型或无限重试。限流/额度/网络故障后的产品恢复仍需完善。 | company-provider.ts |
| 一轮工具并发 | SDK默认10个符合并行安全条件的在途工具调用 | 是并发量，不是工具总调用次数；不会因此保证任务收敛。 | dsh-agent-loop/lib/index.js |
| 一轮总步骤、会话总轮次 | 当前未设置固定总数 | 没有统一“最多N次就结束”的产品兜底；依靠模型结束、用户停止、错误/超时。不能宣称已经解决无限思考/循环。 | 固定 SDK 循环 / Host composition |
| 用户提交在途 | 运行中或已有待处理问题时，不再接受新的不同问题 | 返回busy，保留原问题；同一requestId另走正式幂等规则，不是无限排队。 | server/transport.ts / session service |
| 可选标题生成 | 64输出tokens、15秒、标题96字节；内部候选文本1024字符、排队12 | 是辅助标题预算，不是正文输出限制；失败保留fallback标题。正式双模型测试关闭标题生成。 | host/titles.ts |
| 文本历史自动压缩 | 当前未启用文本摘要 backend | 安装抽象 compaction 包不代表会自动摘要。上下文不足不能承诺自动压缩后继续；原会话日志保留。 | host.ts；dsh-compaction README |
| 外部服务RPM/日周额度 | 未知 | 无鉴权或一次测试成功都不证明无限额度；应按实际429/额度错误报告。 | 服务端策略未取得 |

## 文字、共享与网页

| 项目 | 当前上限 | 实际超限行为与缺口 | 代码 |
| --- | --- | --- | --- |
| 输入框 | 16,000字符 | UI限制输入长度；不是模型上下文容量。 | client/app.ts |
| 用户问题与引用等组合文本 | 64,000字符 | 过长拒绝发送，提示缩短；不静默截掉用户问题。 | browser/selection.ts、server/image-attachments.ts |
| 共享标签页 | 每会话10个 | 第11个不加入；保留原共享集合。Registry、Host来源验证、Native授权均检查；原子性回归已实际通过。 | context.ts、browser-context.ts、assistant_browser_broker.cc |
| 单段文字引用 | 8,000字符 | 拒绝过大引用，提示重新选择。 | browser/selection.ts |
| 引用数量/合计 | 10段；合计32,000字符；序列化引用结构≤46,000字符 | 拒绝新组合，不把片段截掉后声称完整。 | browser/selection.ts |
| 初始网页原生文本 | 48,000 UTF-8字节 | 初始节选超过时标记截断。不是完整页面大小。 | assistant_page_text.cc |
| Host初始入模网页预算 | 单来源≤12,000字符，**本轮所有共享来源合计也≤12,000字符** | 多来源按份额分配，保留truncated；不能解释成每页各12k。更多正文依靠模型明确调用工具；主动补读稳定性仍待验收。 | host/browser-context.ts |
| Host接收来源文本校验 | 单来源≤200,000字符 | 是接收合同的拒绝边界，不是入模预算或默认保留量。 | host/browser-context.ts |
| 网页查询扫描 | 扁平正文4MiB、最多100,000个遍历节点 | scanTruncated标扫描不完整。**当前是扫描前缀硬边界；nextRef只能在此前缀内分页，不能借续读越过4MiB/节点上限。** | assistant_page_text.cc |
| Renderer结构深度 | Mojo递归上限减8；当前192 | 助手要求完整遍历时，深度裁剪明确失败，不把缺树当全文成功。已知unsupported-page初始获取失败可继续普通聊天。 | ai_page_content_agent.cc、browser-context.ts |
| 页内字面查询 | 200 UTF-8字节 | 过长/空白查询拒绝；按真实原文坐标搜索。 | page-tools.ts / Native |
| find返回 | 一页最多20命中；每条预览最多600 UTF-8字节 | 有续查引用；扫描完成不表示正文都交给模型，预览不是完整章节。 | assistant_page_text.cc |
| outline返回 | 一页最多20真实标题 | 有下一页标题引用；重复/空标题不靠标题字符串去重。 | assistant_page_text.cc |
| read返回 | 一次最多12,000 UTF-8字节 | 已知范围内返回nextRef；complete只描述本次受支持范围，未知/尾段/扫描截断不得宣称全文完成。 | page-read.ts / Native |
| 附近前文 | 最多1024 UTF-8字节 | contextBefore可能在所选章节外，不计作该章正文覆盖。 | page-read.ts / Native |
| 标题显示 | 最多600 UTF-8字节 | titleTruncated明确标注。 | Native / page-read.ts |
| 章节目标验证 | 标题真实ID优先；最多16层section/article祖先；原ID≤512 UTF-16单元、编码fragment≤1536字节；每次提取最多100次慢解析 | 无法确认/预算耗尽只退空出处，保留正文；不是页面没有锚点。已有不同非空fragment不覆盖。 | Renderer / page-tools.ts |
| 来源及可点击URL | 4096字符校验；生成章节完整URL还校验≤4096 UTF-8字节 | 超长/危险URL不能作为新可点击目标；不因此抛弃原文读取。 | links.ts、page-tools.ts |
| 支持页面范围 | 用户共享主页面当前已加载、可访问HTML | PDF、跨域iframe、未加载懒加载/下一页不在第一阶段完整承诺内。不能自动用别页/外网代替“只读当前页”。 | ADR-009 / broker |

## 图片与框选

| 项目 | 值/性质 | 实际超限行为 | 代码 |
| --- | --- | --- | --- |
| 图片格式 | PNG、JPEG、WebP | 不支持的格式拒绝。 | images/policy.ts |
| 单图准入 | 5MiB；16,000,000像素；单边8192像素 | 在准入/框选边界拒绝过大图片，不假装已识别。 | policy.ts / capture |
| 每条消息 | 32张；总原图12MiB | 超限拒绝新增/发送；不静默丢掉图片。 | policy.ts |
| 每次添加批次 | 10张 | UI保留前10张并明确提示；不是默默丢掉后面的图片，也不是单消息只能10张。 | policy.ts / client/app.ts |
| 草稿总像素 | 64,000,000 | 超限拒绝新增。 | policy.ts |
| 规范化尺寸 | 每图≤2048×2048像素预算 | SDK缩放；不是所有图片共用2048²。 | host.ts / SDK |
| 图像编码大小目标 | 入库规范化4MiB；模型请求每图1MiB | 是品质选择的尽力压缩目标，不保证每个结果均小于目标；不能当硬拒绝帽。 | SDK image encoding |
| 模型请求图像预算 | 50个图像出现、base64总量20MiB | 正式image/offload优先卸载最旧输入图像；数量溢出按10次量子，字节按实际编码量判断后重试。原附件不删除，卸载决定进入正式日志。 | company-provider.ts / SDK |
| 单次多区域框选 | 最多32个区域；累计最多64次区域操作 | 达到操作界限结束选择；不冒充后续区域已捕获。 | assistant_capture.h/.cc |
| 框选资源租期 | 2分钟；取屏像素5秒请求期限；点选命中1秒 | 过期/页面变化取消并释放资源，要求重选。 | capture / region-picker.ts |
| 截图传输分块 | 每块128KiB | 分块传输并校验顺序、字节数和hash，不把帧上限当整图上限。 | native-client.ts |

## 搜索、呈现与历史

| 项目 | 当前上限 | 超限行为 | 代码 |
| --- | --- | --- | --- |
| 联网搜索工具 | 每次1个query、最多5来源、每来源摘要800字符、15秒 | 摘要与结果有截断/错误状态；不是读过全文。搜索服务本身最多接受10结果，但当前工具传5。 | host.ts / search |
| 搜索参数/响应 | query≤2000字符；响应≤1MiB | 拒绝过长参数或过大响应；保留明确错误类别。 | search/types.ts |
| 搜索附带限制说明 | Exa notices最多8条，每条400 Unicode字符；Host再限制合计3200字符 | 截短并标受限；不是额外抓到的原文。 | exa-gateway.ts / host/search.ts |
| 搜索全文抓取 | 当前fetch关闭 | 搜索只提供索引摘要，不会自动逐条读完整落地页。 | host.ts |
| Markdown富文本 | 100,000字符、6000 DOM节点、嵌套48层 | 超限降级为**完整纯文本**，不截掉答案；这与模型输出上限不同。 | client/markdown.ts |
| 历史搜索时间/并发 | 8秒；4路 | 预算不足明确不完整/失败，不宣称搜全。 | host/history-query.ts |
| 历史搜索扫描 | 10,000会话；每会话20,000事件、8MiB；总100,000事件、16Mi字符文本 | 是一次搜索预算，不是历史保存数量上限。 | host/history-query.ts |
| 历史搜索参数/结果 | UI/HTTP query≤256字符；内部≤500字符、16个去重词；默认20结果，内部页最大100 | UI目前展示前20并提示缩小关键词，没有自动取尽结果。HTTP另设12秒deadline，不能将截取结果当完整历史搜索。 | app.ts / transport.ts / history-query.ts |
| 复制整段历史 | 每页500条，按固定cut持续分页；未设置统一历史总字数帽 | 分页失败不交付“完整历史”假成功；系统剪贴板能力另受运行环境限制。 | conversation-export.ts |

## 传输与资源保护

| 项目 | 当前值 | 超限行为/含义 | 代码 |
| --- | --- | --- | --- |
| Native单帧 | 1MiB | 非法/超大帧拒绝或关闭通道；不是整页/整图容量。 | native-channel.ts |
| Native并发/排队 | 发送/接收入站各最多16在途；写队列64帧、约2MiB | 拒绝忙碌请求或断开异常堵塞通道；不是一生最多16/64次调用。 | native-channel.ts |
| Native RPC期限 | 默认10秒 | 超时取消，迟到结果不能变成成功证据。 | native-channel.ts |
| 原生标签目录 | 每页32条；聚合最多4096条 | 超出目录预算失败；不是禁止浏览器打开更多标签，也不是共享上限变成4096。 | native-client.ts |
| HTTP JSON请求体 | 外层512KiB，普通bridge校验256KiB | 实际请求受更严格适用边界约束；图片二进制上传走独立通道。 | server/app.ts、transport.ts |
| HTTP接收期限 | headers10秒、请求30秒 | 载体接收期限，不是整个模型回复的期限。 | server/app.ts |
| HTTP流帧 | 4MiB | 过大帧拒绝；不是整段回答4MiB后必丢弃。 | transport.ts / http-transport.ts |
| HTTP视图/上行窗口 | 32个视图；每view最多12个流；每上行队列32项；视图租期5分钟（活动续期），默认心跳30秒 | 超量拒绝，过期关闭载体；正式会话日志不由视图拥有，关闭view不等于已确认取消Host轮次。 | server/transport.ts / http-transport.ts |

## 应优先补齐的兜底

1. 本轮已按正式终态区分上下文不足、生成步骤触顶及触顶但无正文；保留历史和已有输出，输入栏状态不再展示原始模型错误详情。纯空白不再成为可复制答案。token计数失败、服务限流/额度不足等仍使用通用失败提示；未实现自动续写或文字摘要。
2. 网页节选、单次读取分页、扫描硬上限、未加载内容应分清。尤其超过扫描前缀时不能继续无效重试，应该明确缺失范围。
3. 不能因本轮失败就暗换模型、暗换来源、删除历史或把摘要当原文。若采用DSH文本压缩等恢复机制，另做正式事件/冷恢复/证据边界验收，不把安装了抽象包当功能已启用。

正式双模型评测的240秒每轮watchdog属于评测控制，不是产品上限；旧Qwen4096输出帽属于已退出pilot，均不得混入产品上限表。以上未声称已实现自动摘要、自动全文遍历、动态翻页或无条件持续生成。
