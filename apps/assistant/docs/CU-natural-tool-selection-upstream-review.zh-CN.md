# 自然选择工具与 Skill：成熟方案及 DSH 源码核对

2026-11-22。这是调研结论与下一阶段边界，尚未声称普通消息已能自动调用 CU，也没有新增模型路由器。

本文保留 `fb451d5` 的调研时点；后续普通消息入口、同轮请求及真实正反例验收见[自然 CU 接入记录](CU-natural-entry-acceptance.zh-CN.md)。下文“当前仍要求命令”均指调研基线。

## 结论

可以让用户直接说需求，由主模型选择是否调用网页工具。DSH 已有完成这件事的大部分底座：正式工具目录、模型调用循环、MCP Client、Skill 目录与按需加载。当前 Aegis 的明确障碍是产品 Host 把 Playwright 工具目录和本轮执行资格都限制在 `/browser-use` 消息；模型在普通消息里看不到这些工具。先解除这个入口限制，沿用已有请求绑定和审批，比新装一个“意图识别插件”更直接。

但“让模型选择”不能证明“必要时永不漏用、无须时绝不调用”。成熟产品也有目录缺失、错误触发及模型漏选报告。验收应分别测必要调用、无需调用、工具不可用三类，再查实际目录、调用、审批和结果，不能只看答案里的自述。

## 先分清四个概念

| 对象 | 负责什么 | 不能替代什么 |
| --- | --- | --- |
| Tool | 一个有参数、返回值的实际能力，例如搜索、截图、点击 | 工具名字存在不等于有本轮权限或能完成业务 |
| Skill | 告诉模型何时及如何组合已有能力；摘要先公开，全文按需读取 | Skill 不会凭空提供浏览器、凭据或写权限 |
| Plugin | 分发工具、Skill、配置或其他能力的包 | 安装不等于每轮都应使用，更不等于免审批 |
| Host | 送出当前可用目录，执行权限检查，运行工具并交付正式结果 | 不应只靠模型承诺遵守权限，也不宜另造一轮意图模型决定所有请求 |

成熟流程可以概括为：**Host 给出可用能力摘要 → 主模型根据任务选择或不选 → 必要时加载全文/工具参数 → Host 核权及审批 → 官方执行器执行 → 结果进入对话 → 模型核对完成情况。** 这里“按需加载工具定义”和“是否批准某次操作”是两个独立决定。

## 四家实际做法

| 系统 | 已核到的发现与选择方式 | 对我们有用的部分及限制 |
| --- | --- | --- |
| Claude Code | Skill 名称/描述供模型判断，使用时加载正文；MCP 支持 ToolSearch 按需暴露工具 | 目录写清用途，保留自动与手动入口。工具搜索依赖模型/网关协议，不是可随意复制的通用开关 |
| Codex | Skill 支持隐式调用，`allow_implicit_invocation=false` 可改为仅显式；当前开源实现的 ToolSearch 由模型提交查询，再搜索延迟工具元数据并供下一次请求使用 | 模型决定要找什么；检索缩小目录，执行层另核权。当前 main 源码不能当成本机桌面版本的精确实现 |
| Gemini CLI | 默认只注入 Skill 名称和描述，模型用 `activate_skill` 读取完整说明；源码将激活确认和实际执行分开 | 复用渐进加载与明确资源边界，不需要复制一套新的任务分类器；其部分 Skill 激活确认并非我们必须照搬的产品策略 |
| Grok Build | 官方文档提供 Skill、Plugin、MCP 入口，支持自动调用和仅手动标记；另有动作权限策略 | 证明其也区分能力与批准。这里只核了公开产品文档，未安装验证闭源运行时；不能用 API function calling 示例冒充完整 Agent 验证 |

依据：[Claude Skills](https://code.claude.com/docs/en/skills)、[Claude MCP](https://code.claude.com/docs/en/mcp)、[Codex Skills](https://learn.chatgpt.com/docs/build-skills)、[Gemini Skills](https://geminicli.com/docs/cli/skills/)、[Grok Build Skills/Plugins](https://docs.x.ai/build/features/skills-plugins-marketplaces)。

### 几个容易学错的细节

- Claude 当前 MCP 文档的默认模式是延迟工具、按需搜索；网上常见的“达到上下文 10% 才打开”对应其 `ENABLE_TOOL_SEARCH=auto` 阈值模式，不能把旧帖当当前默认。网关不支持 `defer_loading` 等协议时，文档另有兼容回退。
- 同名元数据并不保证跨实现同义。Claude 的 `user-invocable:false` 隐藏用户命令但保留模型可用；Grok Build 当前文档却写同时对人和模型隐藏。DSH 已安装文件系统 provider 实际解析两项独立的 `modelInvocable/userInvocable`。不能无核对迁移配置。
- Grok 的权限 Auto 处理动作审批，不是“何时需要 CU”的意图判断。我们继续保留现有逐次审批，不借自动选择扩大批准范围。[权限说明](https://docs.x.ai/build/features/permissions)
- Codex `detect_implicit_skill_invocation_for_command` 是识别已经生成的 Shell 命令是否访问 Skill 文件/脚本；它不是在生成前给用户任务做分类。只看函数名会得出错误架构结论。

源码锚点：[Codex ToolSearch 参数及说明](https://github.com/openai/codex/blob/1476a08f1b410e359e64becf2494bc248743e396/codex-rs/core/src/tools/handlers/tool_search_spec.rs)、[实际检索/暴露](https://github.com/openai/codex/blob/1476a08f1b410e359e64becf2494bc248743e396/codex-rs/core/src/tools/handlers/tool_search.rs)、[隐式访问识别](https://github.com/openai/codex/blob/1476a08f1b410e359e64becf2494bc248743e396/codex-rs/skills/src/invocation.rs)、[Gemini activate_skill](https://github.com/google-gemini/gemini-cli/blob/eecccfcd5aff25de5e78135ca20f7abe3f566955/packages/core/src/tools/activate-skill.ts)。

## DSH 当前是否已经能做，有什么插件

已核对本项目锁定、实际安装的 `0.2.2-rc.1` 包及构建产物，不只看最新 README。独立拉取的官方 DSH 源码为 `d98f5d68519215da48f3002da2cb9c9d2068d81d`；新主线多出来的配置不当作当前已具备能力。

| 现成官方组件 | 输入、动作、输出 | 本项目状态 |
| --- | --- | --- |
| `dsh-skill` + `dsh-skill-filesystem` | 扫描已配置目录、解释调用策略，输出当前 Skill 元数据及正文 | 已有，不需要安装第三方 Skill 路由器 |
| `dsh-tool-skill` | 在模型请求前发布 model-invocable 目录；模型调用 `skill(name)` 取得全文；目录变化、不完整标志以及 loader 失去可见性后的空目录进入持久事件 | 已挂载。产品构建只替换显式命令语法解析，官方发现、自然加载和持久化保留；实际安装版摘要默认上限 500 字符 |
| `dsh-tools`、官方 Agent loop | 工具注册和限制决定模型可见 schema、查找与真实执行；主模型提出调用 | 已有。目录必须在官方解析工具之前可见，不能等生成后再补一张目录 |
| `dsh-mcp-client` + 官方 Playwright Provider | 将当前工作区 MCP 能力送入正式工具注册和执行链 | 已接入；Aegis 的 slash 门槛挡住普通入口 |
| `dsh-llm` 的工具更新投影 | 按模型路由能力处理工具定义/历史；不支持增量更新的路由退回完整即时工具 | 已有；单独加 `deferLoading:true` 不会自动获得 ToolSearch |

本项目锚点：[产品组合](../src/host/product.ts)、[Skills 适配](../src/host/skills.ts)、[保留官方实现的构建](../scripts/build-skill.mjs)、[Host 挂载](../src/host/host.ts)。

官方依据：[Tool Skill 目录/加载合同](https://github.com/deepseek-ai/deepseek-harness/blob/d98f5d68519215da48f3002da2cb9c9d2068d81d/packages/skill/tool-skill/README.md)、[实现](https://github.com/deepseek-ai/deepseek-harness/blob/d98f5d68519215da48f3002da2cb9c9d2068d81d/packages/skill/tool-skill/src/index.ts)、[扩展点对照](https://github.com/deepseek-ai/deepseek-harness/blob/d98f5d68519215da48f3002da2cb9c9d2068d81d/docs/cookbook/extension-cookbook.md)。

在当前安装组件、官方仓库包列表和这次文档检索范围内，**没有找到一个现成、可直接启用的“通用意图识别/ToolSearch 插件”**。官方 cookbook 提供的是用 `ctx.tools.restrict()` 对齐可见目录与执行的扩展点，不是开箱即用的语义分类服务。这个有边界的检索结论不能扩大为“所有第三方插件都没有”。当前规模也没有证据表明必须先做工具搜索才能自然使用 CU。

## Aegis 实际卡在哪里

| 环节 | 已确认源码事实 | 影响 |
| --- | --- | --- |
| 用户消息进入 Host | Native 普通 `session/prompt` 已建立当前 session/request/surface 绑定，`workspaceActionSignal` 不要求 slash | Native 层并非要求用户显式输入命令才能发起动作 |
| 模型看见目录前 | `browser-context.ts` 的 inbox claimed 监听，仅对 `browserActionGesture(text)` 设置 `workspaceOffered` | 普通用户消息在首个模型请求看不到 Playwright 工具 |
| 本轮工具执行资格 | 同文件在 pre-step 也以手势设置 `workspaceRequest` | 只改提示词或只显示目录，仍可能实际不能执行 |
| 工具引导 | `playwright-workspace.ts` 写着仅在 `/browser-use` 后使用；不可用回执要求重新走网页操作入口 | 现有引导和用户期望直接冲突 |
| Skill | `skills.ts` 继续装载官方工具；当前 Playwright 部署只挂 `compare-evidence/read-evidence`，非 Playwright 配置仍可挂原 `browser-use` Skill | Skill 的自然加载已经存在，不代表网页能力已经自然开放 |

相关源码：[当前任务范围](../src/host/browser-context.ts)、[工作区工具政策](../src/host/playwright-workspace.ts)、[Native 请求绑定](../src/browser/native-client.ts)、[传输入口](../src/server/transport.ts)。本节先记源码，不把另一位审查者的报告当验证；已独立读取关键路径。

解除门槛时必须同时保留：当前用户真实消息、非编辑历史、非只有选区/附件的限定上下文、当前请求和侧栏存活、用户停止后失效、同一轮插入消息不得借上一请求执行权限。当前 `workspaceRequest` 在首步确定，同轮插话若换了 request，目录可能已给新请求而执行仍比对旧请求，形成“显示但不可执行”；不能把普通首轮修好外推到所有插话。官方 loop 是 claim → 解析工具 → pre-step；普通首轮目录必须按这个时序处理。不是去 Native 重新发明一套授权续期。

## 论坛给我们的启发，以及没有采用的建议

| 报告或讨论 | 能说明什么 | 不能说明什么 |
| --- | --- | --- |
| [Claude issue #85207](https://github.com/anthropics/claude-code/issues/85207)：slash 可用，整个会话缺少用户 Skill 列表 | 排查先看真正交给模型的目录，而非先加 MUST | 单次用户报告不能证明所有版本都有该缺陷 |
| [Claude issue #30387](https://github.com/anthropics/claude-code/issues/30387)：自定义 Skill 被理解却未调用 | 看得到和会选择是两种不同验收；需要模型实际轨迹 | 报告中的触发率不是受控对比或成熟系统保证 |
| [Reddit：用 MUST 强化触发](https://www.reddit.com/r/ClaudeCode/comments/1qrmqcb/skills_not_auto_triggering_found_a_fix/) | 描述确实影响选择，任务范围应写明确 | 没有证明强制词能同时减少漏用和滥用；不据此堆全局提示词 |
| [Reddit：缩小安装集合](https://www.reddit.com/r/ClaudeCode/comments/1rnxm5c/i_removed_63_of_my_claude_code_setup_and_it_got/) | 重叠能力、目录成本值得检查 | 不照搬帖中的旧版本阈值，也不采用未经控制的百分比成绩 |

另外查了 Stack Overflow 的 auto/required 与服务兼容问题。它们可提示检查真实 API 选项，不能用旧 SDK 的配置覆盖 DSH 当前合同。技术结论仍以官方文档和实际安装源码为准。

## 下一阶段采用的最小边界与验收

1. **先让普通问题看得见现成工具。** 去掉产品 slash 独占门槛，更新与它冲突的工作区说明；`/browser-use` 可保留为用户明确入口，不再是必要前缀。沿用当前 DSH Tool/Skill 和 Native 绑定，不增加关键词分类器、另一轮意图模型或自动重试引擎。
2. **不为了使用而使用。** 给定文本的总结/翻译、算术、普通问答不应开浏览器；最新事实可先用现有搜索；需要当前页面状态、筛选、表单、下载或看图操作才使用 CU。URL 出现在消息里不是强制导航条件。
3. **审批照旧。** 自动选择允许模型提出操作；每次导航、点击、输入、切标签仍按原策略批准。拒绝、取消及旧 request 不得被新入口绕过。
4. **用正反样本分别验收。** Gemma、DS 用无前缀的真实侧栏交互原题；另测普通文字任务零网页调用、只读资料优先已有路径、停止后新问题不复用旧请求、选区/附件/历史编辑不扩权。DS 文本路由不当作视觉验收。
5. **单独记录三个比率。** 应用工具场景实际选用率、不应使用场景的误用率、发起后业务完成率。目录未交付、审批不可用、模型误选、站点阻塞分别归因。工具进程预启动不是滥用；无必要的实际导航/操作才是。

验收不承诺任意模型百分之百判断正确；核心要求是产品不再人为漏供能力，调用仍有真实权限，模型选择失误可从正式轨迹识别。只有发生实际漏用/误用且能定位时才决定下一步，不先为每种任务造规则。
