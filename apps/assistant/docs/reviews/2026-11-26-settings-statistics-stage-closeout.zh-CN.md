# 模型设置与 DSH 统计阶段交付记录

2026-11-26。产品分支 `codex/assistant-foundation`，HEAD `032a05dd223c74200e94becb8a696bd17ab67436`，含本轮未提交修改。只收口下面列明的阶段，不是全产品验收或内网包发布。

## 结论

- DSH 有完整 React Web 前端，Electron 共用 `apps/web`。已取得官方固定 rc.1 完整源码，实际读取 Web 启动、模型设置、目录服务、模型选择、统计实现；不能由单个组件未公开导出推断“没有前端”。参见 [完整审查](2026-11-26-dsh-live-statistics.zh-CN.md)。
- 真实 Aegis 隔离 Profile 已完成 Ollama Cloud 添加连接、无名称/ID获取模型、真实短消息测试、保存、编辑、重读、返回原 SID 与草稿、选模型、真实对话并取得正式 completed；跨窗口复用同一设置文档、保留未保存草稿。最新一轮还检查底栏统计。
- 统计直接复用固定同版 `dsh-token-meter` / `dsh-session-stats` 的 Host 服务及官方 Client 投影。产品只负责字段校验、订阅与显示；不数文本字符、不自建计时器、不建逐轮累计状态，不为三个读数迁移整套 composer。

## 职责与边界

Host 官方服务持有模型目录、Settings revision、Credentials、模型调用及终态、全日志统计；官方 Client 持有同步及投影；Native 持有 Profile、可信设置入口、文档及窗口身份。页面草稿与显示生命周期属于产品 UI。

`session-statistics.ts` 消费 `sessionStats`、`tokenUsage`、`contextPressure` 三个公开 face，并订阅连接 generation。切 SID 先解绑旧 face；dispose 移除自身三个 DOM 节点；旧回调以 binding/本地 generation 防越界。断线隐藏读数，无数据/无有效分母/非有限数值隐藏对应项。固定底栏留位，不随每次读数重建输入框。

速度为会话累计、有用量和解码时长的已记录样本，排除首 token 前的等待与工具时间；缓存为已上报输入桶的会话累计比例。上游缺字段无法由 UI 恢复，零值不当作可靠的 0% 显示。取消后仍可显示之前累计样本，不能称“取消这一轮的性能”。上下文沿用官方估算参考；官方投影容量/压力并非原子快照，跨模型时可暂含旧采样，不用于发送门禁或计费。

## 实际验证

证据均位于仓库 `.artifacts/settings-repair-20261126/`，未输出 API Key、请求正文或原始服务端错误。

| 检查 | 实际结果 | 范围 |
|---|---|---|
| JS 官方入口构建 | `statistics-build.log` exit 0 | TypeScript、官方 Client bundle、产品页面构建 |
| 统计 Host/Client 边界 | `statistics-tests.log` 2/2 通过 | 真实官方服务+明确受控模型；SID 切换、后台旧 SID、取消、断线、冷重放、同 DOM root 重新挂载、无模型冷启动；不是云端性能验收 |
| 扩大自动回归 | `statistics-regressions.log` 首轮 108/111 | 三项 FAIL 原样保留；独立审查后确认为旧进度/旧菜单/已删除设置 modal 的测试契约 |
| 校准后的关联回归 | `contract-alignment-regressions.log` 16/16 | 三个关联测试文件重跑；保留实际读取、A/B 复制导出定位、Native 停止 ACK、撤权、恢复重新审批与无额外动作等门槛；没有将两批结果相加冒充同次 111/111 |
| Native 设置完整链路 | `statistics-native/result.xml` 1/1，20.822s | 真实 Ollama probe 约 0.7s、真实聊天 completed、统计已出现且无横向溢出、同 Profile 跨窗口保草稿 |
| Native 页面文本反例 | `preview-before.xml` 1/1 FAIL；`preview-after.xml` 25/25 通过 | 嵌套 NAV→其他 paragraph→返回原 paragraph 不再跨导航扩展预览；canonical 全文及查询定位未改变 |
| TLA+ 既有 UI 生命周期 | `.artifacts/formal-20261126-ui/run-085154/results.json` 4 正向与 10 预期负向匹配 | 本轮设置/请求/选择器/重连的有限抽象；不冒充全部实现、网站、网络和统计所有状态的证明 |

Native 最新收据：`.artifacts/build/assistant-dev-20261126T093433226Z/receipt.json`，status=built。

- `chrome.exe` SHA256：`61C4F30FEA713B75856D19AF51C503D275293FFCA986471E79F3C5CE1E6229FC`
- `assistant_action_browsertests.exe` SHA256：`98FF82DABA4B7D5F0BD0ADA73EE31A544E46BDDBFE62E6C49EF99665B1380E64`
- 所测 `dist/browser/app.js` SHA256：`5FA4EB7D028C4BECF24C0086F19570F418ED4C35480AE80C8E9FBD8A28EEF881`

新增依赖仅 `@deepseek-ai/dsh-session-stats@0.2.2-rc.1`。相对此轮安装前 `package-before-stats.json` 增一项，锁文件相对 `pnpm-before-stats.yaml` 增 19 行；对 HEAD 的更大差异包含前置 dirty，不整份归因本次。

## 真实统计数值的独立核对

独立审查者读取本轮 SID `session-d9782c83-45fc-4379-8655-a3c83602b842` 的 19 条正式事件，使用已安装版官方纯 fold 在内存重放，不启动 Host 或发网络请求：

| 显示值 | 正式数据与算法 |
|---|---|
| 51.3 tok/s | seq15 outputTokens=4；官方首 token 到 message 为 78ms；4/0.078=51.3。首 token 前约 802ms 不在此分母 |
| 缓存命中 3% | inputTokens=6374（未命中输入）、cacheReadTokens=176；176/(6374+176)=2.687% |
| 上下文 20% | 上次 provider 输入 6550；后续 surface 估算增量 9；projectedTokens=6559；配置容量 32768 |

三值与 `statistics-native/screenshots/session-statistics.png` 和 XML 一致。仅四 token 的短样本，不能外推服务长期吞吐、稳定性或网络排队原因。辅助标题请求的生命周期不冒充本次业务轮次验收。

## 尚未关闭的事项

1. **未披露的模型能力仍未知**：后续已修复容量等元数据的透传与明确添加时采纳（详见下方补记），不再丢弃官方发现结果。当前官方 HTTP 列表解析不披露图片模态；Ollama 本次目录也没有可供采用的实际容量。此时 32768/4096/纯文本仍是产品默认，底栏分母是配置预算，不证明云端最大窗口。
2. **内网候选包**：需补齐 Firecrawl Local→标准 npx/npm→固定 MCP 的依赖闭包，重同步当前运行时、身份清单和无个人 Key 检查；当前尚未获得另一台干净机器验收，不称可发布。
3. **CU**：用户日志中未知工具/目录门控、跨站导航、连续失败收敛仍是开放项，未因为普通对话/设置通过就宣布修好。
4. **Gemma 慢输出**：客户端旧日志证明首保存文本前约25s及后续单字秒级间隔，但缺服务器排队/推理指标。用户同事报告附属服务故障重启，本阶段不请求 Gemma；不把它归因到上下文超限。官方重放压力45324/131072，压缩阈值91750；旧 turn10 精确 `/tokenize` 计数仍未知。
5. **展示与内部指令**：既有停止/继续、来源卡、控件等其余用户反馈继续按总台账完成剩余变体；当前有限通过不替代真实网站提取质量、所有视觉状态或完整冷恢复验收。

独立审查确认本阶段无新增阻断问题。原始失败、校准依据、独立核算与后续边界均保留；不为收口隐去未完成项。

## 后续补记：容量保留与候选包闭包

- `capabilities-before.log` 保留两项真实红例：受控 HTTP 经官方发现返回的容量在 Host 丢失；实际 Native 表单选择候选后重建成固定默认容量。方案先经独立审查，再补字段白名单与当前编辑草稿 Map；`capabilities-after.log` 9/9 通过。
- 官方已披露的有效容量在选择添加时进入草稿，手填/未知沿用默认；输出预算=min(已披露或默认输出、采用的上下文预算)，避免 context2048 配出 output4096。重新获取目录不会修改已采纳的草稿，换连接清候选、关闭清 Map，旧响应仍受原代次约束。
- 图片模态用例仅是临时替换 `host.llm.discoverModels` 方法的受控 facade 白名单测试；不是注册新发现提供者，也不代表真实 HTTP 解析已支持图片。未新增 Ollama 专用接口或参数控件。
- Native 构建收据 `assistant-dev-20261126T095116581Z` 为元数据更新版本；后续 `assistant-dev-20261126T101329626Z` 只增 Native 测试诊断。源码与候选 `app.js` SHA256 均为 `6EAF92F88B6520EC1C069EE6B02573B8B94135DB8CE78E4823559766BFB7E098`。
- 真实候选运行时/Node/启动器生成配置的样本 `candidate-menu-diagnostic/result.xml` 为 1/1、13.286s，通过完整配置、同 SID 实际回答及正式 completed、统计、跨窗复用。原 `candidate-native/result.xml` 38.092s 的模型菜单失败保留，不用后来的通过覆盖。
- 同诊断二进制再次复测 `candidate-menu-repeat-03/04` 都捕获到**点击当时 disabled=true 且没有 click 事件**，其后按钮恢复可用。此前较早的 ReadyApp 读数不等于后续另一个 EvalJs 的点击仍可用。只修测试驱动为同一个有界脚本等待同 SID/有效控件，focus后再核对并单次点击；产品禁用/关闭规则不放宽，修后 `candidate-actionable-01/02` 各1/1通过（13.694s/12.367s），第一例确实先等待禁用结束，两个样本均只产生一次模型按钮click并走到完整终点。最早无诊断样本不作精确根因追认。
- `candidate-menu-repeat-01/02` 是 WindowsPowerShell5.1 将 Native stderr INFO 按 ErrorActionPreference=Stop 中止驱动，原日志保留且不计产品 PASS/FAIL。QA runner 已限制 PowerShell>=7.2；使用官方说明的 stderr/exit code 合同，不吞 Native 非零退出。
- 标准候选依赖闭包已备齐：完整官方 Node24.22.1/npm11.19.1，ZIP SHA256对照官方SHASUMS；固定 firecrawl-mcp3.41.0 的独立本地依赖项目，npm安装禁脚本。启动器设置明确cwd、私有cache、精确版本与offline，采用两个独立空npm配置文件，不读取个人npm设置。
- `candidate-native/launcher-mcp-audit.json`：用启动器生成的实际配置、候选精确Node和官方MCP SDK，初始化和工具目录成功，约1460ms、31项原生目录；不等于产品授予31项工具，产品只暴露既有只读allowlist。
- `pilot-final-audit.json`：31763文件、1244464122字节，流式SHA256，未发现已知个人Ollama Key或非依赖目录下的Profile数据。零匹配仅对已知Key，不冒充所有未知凭据检测。首版把SDK源码目录credentials/sessions误报，原审计日志另留，修正范围后重扫。
- 真实抓取仍有环境阻断：受控公开页被BLOCKED_TARGET；5个公共站点系统DNS均落198.18.*，官方公开地址守卫拒绝，未改DNS/代理/hosts或绕过守卫。不把MCP初始化当网页抓取成功。

候选目录及manifest仍标明未达试用发布条件；没有打正式发布包、push或提交代码。全产品目标继续按总台账推进。

最终 Native 测试驱动收据：`assistant-dev-20261126T102430538Z`。独立审查者亲读两个最终XML、截图和点击trace，确认没有循环点击、放宽Native门禁或省略completed/跨窗检查。候选manifest已将历史“菜单失败待诊断”状态改成“本机模型配置/统计及offline MCP已验、未跨机器/未整体产品验收”；原失败、禁用点击红例与错误PowerShell驱动记录仍保留。
