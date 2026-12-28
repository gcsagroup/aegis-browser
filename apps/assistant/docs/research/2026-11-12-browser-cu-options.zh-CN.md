# 浏览器 CU：DSH 插件、Skill 与 CodeBuddy 选型续研

结论：有可借鉴的现成 Skill，也有已发布的 DSH 浏览器插件。优先用 DSH Playwright provider 做隔离基准；正式 Aegis 优先评估现有 Chromium Actor 动作设施，通过原生受限工具接入 DSH。Skill 教操作流程，不能补出执行器、授权或可靠结果。

本轮只读研究，未安装 provider、未启动浏览器自动化、未控制桌面、未接入任何新动作工具。当前产品 `pageActions:false` 仍然有效。

## 已确认的范围与代码身份

- 用户于本轮明确选择 **页面可见操作与目标高亮即可**，不再要求移动系统真实光标。目标是浏览器内点击、滚动、切换、填写；整机控制不在首阶段。
- Aegis 参考提交 `530c7a3`，助手实际锁定 DSH `0.2.2-rc.1` 相关发行单元。刚完成的历史来源修复与 CU 分开，不以其测试证明 CU 可用。
- CodeBuddy 当前本机 checkout 为分支 `codex/audit-prompts-fable52-20261112`、HEAD `d69d3738`；存在他人未跟踪文件，未修改、启动或构建。此身份取代旧调研中的旧 HEAD，不代表它是远端最新或用户当前运行的二进制。
- CodeBuddy 的 `runtime/harness/package.json` 仍锁 DSH `0.2.1-alpha.2`、`@playwright/mcp@0.0.83`。不能直接搬其 Host API 进本项目。

## 方案比较

| 方案 | 实际提供什么 | 对 Aegis 的建议 |
| --- | --- | --- |
| DSH `dsh-browser-use` | 互斥登记 provider 名称，自己没有模型工具或动作 API | 沿用官方职责边界，不误当完整执行器 |
| 官方实验 Playwright MCP provider | 每个 live Session 的 MCP 工具、隔离 launch 或独占 attach、共享资源生命周期 | **隔离原型首选**；不能原样全局挂载到所有普通聊天 |
| 官方实验 Chrome DevTools MCP provider | 同一共享 runtime，偏浏览器检查与 DevTools | 排查、比对的备选；不是另一套标签授权方案 |
| 官方实验 Stagehand native | 导航、截图及由独立模型执行 act/extract 等 | 当前优先级低：增加推理、凭据和计量链路，暂不引入第二套判断 |
| Microsoft Playwright CLI Skill | snapshot/ref、具体交互命令、会话与状态检查 | 借鉴精确引用及分层说明；CLI/Shell、文件和外部进程不直接开放给产品模型 |
| Qwen 官方示例 browser-use Skill | 短的 observe–act–verify 流程，浏览器与桌面任务分工 | **最适合参考首版产品 Skill 的篇幅与结构**；改成 Aegis 实际工具名，实测 Gemma 收益 |
| Vercel agent-browser | CDP 执行器、短 refs、发现型 Skill 和按需参考 | 可比较返回体和工具成本；不照抄其全局优先路由、Shell 授权或另起整个执行环境 |
| CodeBuddy browser_control | Electron WebContents 内的 AX 观察和 CDP 操作 | 参考目标核对、遮挡拒绝、焦点和派发/验证区分；翻译为本项目原生合同 |

DSH 官方 browser-use 的职责及 provider 列表见 [官方子系统说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/browser-use.md)。[Playwright provider](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/experimental/browser-use-playwright-mcp/README.md) 明确区分 launch、attach 与冷恢复。

本轮查询 npm 注册表，四个 DSH 候选均确实发布 `0.2.2-rc.1`；Playwright provider 固定上游 MCP `0.0.80`，Chrome DevTools provider 固定 `1.9.0`，其 peer 与当前相关 DSH 发行单元匹配。这只是发行元数据兼容，不是安装、服务装配或实际运行验收；最新版 CLI 文档也不能冒充固定旧 MCP 的实际 schema。

## 为什么不能直接装上插件就算完成

1. DSH provider 的 MCP 在 Agent 创建/恢复期间启动和发现工具；启动失败会影响该次创建/恢复。挂进所有普通聊天会把浏览器进程成本和故障一起带进去。
2. attach 的互斥是当前资源管理器中对整个外部浏览器的占用；忙时该次激活继续但没有浏览器工具，不会在后续 turn 自动补领。它不能表达“同一 Aegis 中多个 CID 各自只操作获授权标签”。
3. 官方 provider 暴露上游工具目录，配置没有 Aegis 的动作白名单或标签权限。不得靠 Skill 写一句“只操作共享页”代替执行边界。上游 [Playwright MCP 文档](https://github.com/microsoft/playwright-mcp#security) 也明确它本身不是安全边界。
4. 资源属于 live Agent。冷恢复重建连接，日志不会恢复 cookie、页面或旧节点 ref；Aegis 原有 Profile 和标签身份仍须由浏览器事实负责。
5. 用户共享供读取的资料不能自动等价为任意页面操作授权。首版须明确动作适用范围，复用已有会话/文档校验；不推导额外桌面、Shell 或其他会话权限。

## CodeBuddy 值得借鉴的具体实现

独立浏览器链是 `runtime/browser-tool.mjs` → 主进程请求 → `ui/desktop/src/workspace-panel/browserControl.ts`，与 `runtime/harness/playwright-entry.mjs` 指向的 Playwright MCP 是两条路径。

- observe 取得 `Accessibility.getFullAXTree`，保留可操作节点和 checked/selected/disabled 等真实状态；过长时标 truncated。
- click/type 必须使用已观察的 backend node。type 先 `DOM.focus`，再 `Input.insertText`；不把“窗口在前台”当输入框有焦点。
- click 取得节点几何位置，并通过包含 ShadowRoot 的命中检查拒绝遮挡；不盲点文字节点。
- 动作返回 `dispatched:true, verified:false`，要求以随后页面状态核对；派发不是用户任务成功。
- nodes 集合在主文档导航时清空，但它没有本项目 document token、读取批次或动作 AbortSignal，不能代替 Aegis 的完整目标与取消校验。
- selectOption 含受控脚本改值/事件派发；它不是系统鼠标动作。当前用户允许页面操作，因此可评估其页面行为，但仍要核对实际状态和作用范围。

`runtime/harness/skills/computer-use/SKILL.md` 面向 Windows/macOS 桌面 MCP，依赖已连接的桌面控制工具，不能直接当 Aegis 浏览器内 Skill 使用。其观察、焦点、未知提交不重放等原则可以保留。

## 正式接入应由谁负责

```mermaid
flowchart LR
  M[Gemma 决定下一步] --> H[DSH 正常工具执行与日志]
  S[按需加载浏览器 Skill] --> M
  H --> T[受限页面观察与动作工具]
  T --> N[Native 校验 Profile/窗口/标签/文档与操作范围]
  N --> A[Chromium 执行动作并显示目标高亮]
  A --> R[真实动作结果和新观察]
  R --> H
```

现有 `aegis_actor_bridge.cc` 已将 click/type/scroll 等转换成 Actor ToolRequest 并调用 `PerformActions`；执行前有观察、文档和节点检查，是应优先评估的设施。复用底层动作及观察，不重新挂回旧 `AegisAgentService` / AgentTask 的语义任务体系；DSH 继续负责模型执行循环和正式终态。

当前 `assistant_browser_broker.cc` / `native-channel.ts` 的窄合同没有页面动作；读请求取消后的立即拒绝也不能直接作为动作停稳证明。接入时必须分别报告未执行、已派发/已应用、结果未知、取消已停稳；未知提交先重新观察，不自动重放。

现有产品已经支持图片附件，旧文档中“只能 text”的描述不再适用；但本轮没有验证部署模型的截图定位可靠性。首版用真实结构引用定位，截图作为必要补充，不把整个流程建立在未验收的坐标推测上。

## Skill 怎么用，以及下一步验收

Skill 参考 [Qwen browser-use](https://github.com/QwenLM/qwen-code-examples/blob/main/extensions/computer-use-vision/skills/browser-use/SKILL.md) 的短流程与 [Playwright Skill](https://github.com/microsoft/playwright-cli/blob/main/skills/playwright-cli/SKILL.md) 的 ref 使用，不直接照抄 Shell 命令、产品专用授权规则或全部参考文档。Vercel 的[发现型 Skill](https://github.com/vercel-labs/agent-browser/blob/main/skills/agent-browser/SKILL.md) 可借鉴按需展开思路；其“优先于所有内置工具”的路由不适合普通聊天。

建议先验证一组小而通用的操作：观察当前授权页、点击展开、填写但不提交、滚动后读取、切换已授权标签。每次工具可以返回动作后的必要状态，减少模型为同一结果额外观察；导航或节点变化后旧 ref 必须失效。

先用受控执行测试确认目标、取消和回执，再用 Gemma 对比有/无短 Skill。分别记录动作是否落到正确目标、结果是否核对、跨页是否串目标、耗时/首 token/输入输出/调用数/错误；普通聊天与共享长页的简单问题必须同测。默认组合不引入浏览器子进程或动作工具启动成本。

首批对抗项：节点变化、页面遮挡、导航后旧引用、并发其他 CID、取消已派发动作、用户在操作时介入，以及没有动作权限时失败关闭。高亮应标示真实将操作的目标，不能画一个指针代替动作证据。

上述是已收敛的研究与建议，不是 CU 已实现或 Skill 已让 Gemma 稳定执行的结论。

证据：`.artifacts/reviews/browser-cu-options-20261112/` 保存本轮 npm 版本/peer/integrity 元数据和上游 Skill 原文哈希。DSH 固定源码副本为 `fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159`；在线 master 文档和本地固定源码分开核查。独立审查复读了 provider/runtime 和 CodeBuddy 动作链，确认需保持上述初始化、权限与冷恢复边界。
