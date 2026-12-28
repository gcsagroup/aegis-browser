# 长网页检索：独立标题入口 v4

结论：接入一个已确认的通用工具层修复：正文命中占满前20条片段后，仍独立返回最多20个真实匹配标题的读取入口。它修复的是“扫描已经找到标题，结果却没有交付标题位置”，不是替模型决定查询或答案。新的 CU 填写工具和观察格式实验没有稳定收益，不接入。

## 原因与职责

旧 Native find 扫描已加载且可访问的主页面正文，同时计算完整命中数，但只在收集前20个片段时记录所属章节。因此 GET 的前部目录/正文片段耗尽额度后，后面的 §9.3.1 标题不会进入返回的 sections。模型仍可换查询或续查，但没有获得本次扫描已知的章节入口。

- Native 沿原扫描，独立收集有真实 heading 及合法 owner 范围的 sectionIndex/offset；最多20个不同 owner，额外标题只设置省略标志，继续原扫描。
- Node 校验唯一性、字节范围、返回片段之间的一致性、preview/pool 精确对应；不重新猜标题。
- Host 沿既有 sections 生成快照绑定 ref 和 citation；工具说明只解释新增字段，不改变通用提示词。
- 模型决定是否读取、读哪里、怎样解释。preview 不是正文已读，也不是覆盖全部页面的证明。

原 literal 命中数、前20片段、nextOffset、4MiB/100000节点扫描预算、授权/撤销、页面身份及已有读取机制不变。find 新增 headingPreviews/headingPreviewsTruncated；read/outline 不出现这两个字段。Native/Node 协议一起升到4；旧v3只关闭补读工具，普通共享页聊天仍可运行，不猜测兼容。

## 实际验证

1. 固定 Node24.22.1：旧实现对新行为有真实失败记录；候选最终三组51/51通过，包括后部标题、嵌套 owner 顺序、上限、非法载荷、read/outline、v3拒绝、旧ref/撤销/导航/停止及历史冷恢复。接入 Main 后重新构建并实际运行同组51/51，0失败/跳过。
2. 官方 Native 构建完成；实际 PageText 22/22、原 Observation/Action 28/28通过。CLI→编译后Node的两个跨层查询验证旧 literal 字段不变、后部标题入口可用、目标正文完整读取。单元和合成APC不能代替真实Renderer业务验收。
3. 独立 Profile、真实 Aegis Renderer/APC、官方 Host/Client、同一 Gemma 配置及连续四轮问题，实际读取 RFC 正文。每臂同一会话，未重新建聊天冒充恢复；运行前后产物哈希稳定。候选与基线的4项UI、Skills一致，只有page-read/page-tools执行代码和对应Native实现有意变化。
4. 独立审查者重算正式事件、读取范围、完整正文 oracle、token及运行身份。未只凭答案或编译状态判通过。

| 问题 | 旧版外层耗时 | 候选外层耗时 | 交付变化 |
|---|---:|---:|---|
| 共享长网页普通计算 | 6.318s | 7.617s | 两者42，零工具 |
| GET 请求体限定 | 93.941s | 58.558s | 旧未读目标节；新实际收到§9.3.1完整正文并回答主要限定 |
| 七个400～410指定状态码 | 70.665s | 62.005s | 旧只有计划/表头；新读到七项完整定义，交付七行及正确章节号 |
| 后续普通计算 | 3.515s | 4.457s | 两者42，零工具 |

候选GET少3次工具循环；同一个GET查询、同358命中/前20片段下，新增元数据给出目标位置，随后模型实际读取该位置，支持机制收益。七code新轮查询从15.5变为400，旧v3对400也能返回目标标题，故该题改善不能全归因于新字段。旧题只有计划，与新完整表不属于等质量性能对比。

主生成12→10次；主输入累计非缓存82357→43471，缓存读取257216→179424；主输出1170→2010 token。输入累计不是唯一上下文或费用。旧另一次成功压缩13.160s、输出304 token，候选无压缩。两臂均零工具错误、零正式溢出/终态错误；这四轮没有测试物理Esc或普遍取消质量。普通题本次各慢约1秒，样本不足以判断稳定退化或承诺提速。

## 仍未解决与明确舍弃

- GET答案仍漏源服务器不得依赖私人约定的独立限定；表格漏401的WWW-Authenticate MUST要求，部分401/403/409/410表述过度。两题都没有交付工具已提供的可点击出处。工具读取成功不等于答案完全正确。
- 原生仍只有当前已加载、可访问HTML范围；不扩展为整个网站、PDF或动态内容完整性承诺。
- CU紧凑文本格式和更多平铺结构元数据先导都出现重复无效参数，未采用。拆分browser_fill在基础表单略有波动，但CRM反复click、没有填值，最终本地上下文预算拒绝；未采用，也不能用单次失败证明某一因素必为根因。
- 不增加超时、重试、固定输出上限、全局强制工具、完成门禁或新的适配层。

## 可维护性与来源

实现是原find输出中的有界结构补全，不引入另一套检索、缓存或阅读状态。Anthropic的[工具设计资料](https://www.anthropic.com/research/writing-tools-for-agents)支持用有意义返回值、真实轨迹、耗时/token/错误及保留题验证工具；其结论不能代替本项目实测。Playwright MCP的[结构快照查找与表单工具](https://github.com/microsoft/playwright-mcp)可作为下一步CU工具设计参考，不代表应迁入其完整执行器。DSH社区[dsh-read-url](https://github.com/2672243194/dsh-read-url)的分页/续读思路可借鉴，但不能通过另行HTTP获取绕过Aegis的页面授权与身份。

私有证据根：`.artifacts/realistic-cu-20261114/observation-structure-research/`。主要材料：`heading-preview-implementation-review.md`、`heading-v4-live-comparison.md`及同名evidence/recalc脚本、`heading-main-adoption-provenance.json`、`heading-main-node-green.log`、`native-heading-v4-green/`、`native-heading-v4-actions/`。原始业务run位于相邻`runs/live-rfc-r02`和`runs/rfc-heading-r01`，不作为公开诊断包上传。

候选官方Native receipt为heading工作树`assistant-dev-20261114T044027069Z/receipt.json`，chrome.dll SHA256=`8c41d3bd9339ddf47531fe7c3e4e3ed4e93a6323d84834a677749ae6cfbba2d7`。接入Main仅复制上述已审查的4个产品文件和4个测试文件，逐字校验；Main官方plan `assistant-dev-20261114T054301708Z/receipt.json`确认当前Csrc输入全部与Main想要的文件一致，0个待更新文件。不重复构建未变化的Native，也不把plan当成新增测试通过。
