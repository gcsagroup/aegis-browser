# 内网候选包完整性元数据：独立审查 B

> 后续补证：包 chrome.exe CLI 已实际短启动并渲染空页/设置初始骨架；qa3 的测试隔离配置链与四轮包 Host 通过。此前“实际包启动仍未通过”针对原 Playwright 路径及普通窗口验收，不能读成包可执行文件完全不能运行。最新完整边界见同目录 `2026-11-27-package-startup-boundaries-review-b.zh-CN.md` 文末，原失败未覆盖。

2026-11-27，`tool_loop_plan_review`。结论：**本次 Medium 完整性标签处理的范围和机制合理，现有字节核对未见产品代码或依赖被篡改；但实际包启动仍未通过，不能据此交付或宣布 Native UI 已修复。** 原始 8ms Temp EPERM 保留；处理后的包浏览器复测另以 180023ms launchPersistentContext 超时、exit 1 结束，属于尚未定位的后续启动问题，不应合并成一个原因或据此继续扩大 ACL 修改。

本次只读处理脚本/JSON/日志、包与来源文件、启动脚本、依赖清单及 probe 转录；只做既有文件哈希与目录属性读取，没有运行包、Node probe、MCP、浏览器或模型，没有执行 icacls/fsutil、改 ACL 或系统策略。历史 Low 标签事故只用于提醒核 EXE/DLL/文件身份，当前结论依赖本轮证据；不从旧事故推定本次 Chrome 故障根因。

## 范围和信任边界

实际处理记录是 **32 个文件总计：30 个 .exe/.dll/.node，加 2 个 Start-Aegis 启动器**，不是 32 个 PE 再加 2 个启动器。`runtime-integrity-repair.json` 的 32 项与当前包中同类范围完整匹配，无遗漏；全部记为 singleLink=true，标签从 inherited Low (NW) 变成 explicit Medium (NW)。

`normalize-candidate-images.ps1` 将绝对目标限制在新 `.artifacts/lan-pilot-20261127/portable/Aegis-Pilot-20261127` 子树，对每个文件拒绝 ReparsePoint、要求 fsutil 枚举仅一个硬链接，并在处理前将 PE 哈希与其来源核对：Node 对已测试的源 Node，browser 对固定 receipt 输出，其余 PE 对旧候选副本。启动器是有意版本化文件，只做处理前后字节不变。命令逐文件调用 `/setintegritylevel M`，没有 `/T`、目录 ACL reset、grant/deny、继承级别改写或策略关闭。当前包完整递归只读检查也没有发现重解析点。

完整性标签属于 SACL 的 mandatory ACE，与 DACL 权限不同；微软说明 `/setintegritylevel` 设置的是 integrity ACE。这个处理允许已核字节的可执行副本按正常 Medium 用户身份运行，不是赋予管理员 High 权限，也不是关闭 Windows 的完整性机制。[微软 MIC 文档](https://learn.microsoft.com/en-us/windows/win32/secauthz/mandatory-integrity-control)、[icacls 文档](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/icacls)。

本轮没有处理前后完整 SDDL/DACL 快照，所以**不能声称已逐 ACE 独立证明所有 DACL 完全同值**。可确认的是实际脚本的窄命令/路径边界、记录中的完整性 ACE 变化、独立副本检查，以及以下当前字节一致性。不需要为补足这句更强声明重跑或扩大权限处理。

## 独立字节核对

本审查者重新计算了全部 32 个当前文件的 SHA-256，均与 repair JSON 一致；其中 30 个 PE 再与上述 golden/源 Node/旧包来源逐个比较，全部一致。所有目标解析后仍在新候选根内。

另独立核到：

- `assistant/package.json`、`pnpm-lock.yaml`、`runtime-version.json` 在新包、旧包、工作区三方完全一致；依赖 pin 未因本次标签处理变化。
- 新包 `assistant/dist` 的 **277 个文件**逐一与当前工作区对应 dist 比较，漂移 **0**。这包括新 services-only 配置入口与现行 Client；没有借修元数据替换产品 JS。
- 新包 Node SHA 为 `66e43517e90be6151a17e2e739f001501a582214938477886281dd31113ffe54`，等于已测试 v24.22.3 源文件；它是相对旧包 v24.22.1 的明确打包选择，不属于标签处理带来的隐式字节变化。
- 包 Chrome/资源与 receipt 的对应身份保持：chrome.exe `61c4f30f…e6229fc`，resources.pak `5d251251…30daf`。模板仍显式 services-only + Exa + Local scrape/map，无模型 seed/Key。

这些核对不是整个 node_modules 树的逐文件供应链重审；本轮没有重新安装依赖或改锁文件，也没有用“哈希相同”替代安全元数据和实际窗口验证。

## Temp 机制证据与两个失败

`compare-node-permissions.cjs` 只测试 mkdtemp/清理、工作区写入和 whoami 的完整性 SID。`runtime-integrity-probe-observations.json` 明确注明是根从已有执行回执转录，未保存成独立原始 stdout；本审查者读取并核对脚本与转录，没有重跑。因此进程观测按**已有回执的转录证据**记录，不冒充本审查者亲测：

| 路径 | Node | 进程完整性 SID | Temp / 工作区 |
| --- | --- | --- | --- |
| 源 Node，处理前对照 | v24.22.3 | S-1-16-8192（Medium） | ok / ok |
| 新包 Node，处理前 | v24.22.3 | S-1-16-4096（Low） | EPERM mkdtemp / ok |
| 旧包 Node，对照 | v24.22.1 | S-1-16-8192（Medium） | ok / ok |
| 同一新包 Node，处理后 | v24.22.3 | S-1-16-8192（Medium） | ok / ok |

在用户身份相同、源/新包 Node 字节相同且处理后字节不变的对照下，标签与进程完整性/Temp 写入变化吻合。微软的机制是新进程完整性受用户与可执行文件完整性的较低者约束，Low 进程不能写 Medium 对象，即便 DACL 允许；这支持原 Node Temp EPERM 的解释。[微软 MIC 的进程创建与写入边界](https://learn.microsoft.com/en-us/windows/win32/secauthz/mandatory-integrity-control)。它不证明所有 Chrome 子进程或当前剩余超时都由同一原因造成。

1. 原 `packaged-browser-settings-report.json`：8ms、EPERM mkdtemp、exit 1。失败在 Playwright 的 Node 创建 artifacts 临时目录时，**不能称 Chrome 渲染器已经启动并失败**。
2. `packaged-browser-settings-medium-report.json`：180023ms、launchPersistentContext 超时、exit 1。它已越过原 mkdtemp 错误，但未取得设置页 UI。保存的 message 只有启动日志前 400 字符，没有足够子进程/握手证据区分 Browser、DevTools、Host 或其他失败，根因仍未知。没有基于这个超时放宽阈值或扩大 ACL 的证据基础。

`Start-Aegis.ps1 -CheckOnly` 的 exit 0 只证明当前 Node 版本/依赖元数据/固定发行完整性声明与必要文件存在、模板可生成；check-runtime 本身不启动 Native 窗口，也不测试 Temp、完整模型请求或 MCP 正文读取。因此它与上述实际启动失败不矛盾。

## MCP 的已证与未证

包内 Node/SDK/Local 的真实协议连接已完成，冷/温 connect 为 **15162/1319ms**，官方 Local 3.41.0 原始 tools/list 有 **31 项**。这证明包内 SDK 路径、stdio 服务连接和调用传输成立；31 项是上游原始目录，**不是模型已获 31 项权限**，产品允许能力仍须由 Host 白名单核对。

两个包内 probe 均对 Python 公共文档发出实际 scrape，回执为 isError=true、outcome=failed、publicAddressPolicy=true；不能称为已成功抓取公开网页、网络正常或业务链路全通。当前没有理由为让它绿而删除服务、关闭 public-only 或放宽权限。

## 收口前最少实测

- **先定位剩余真实包启动超时**：保留两个原失败，补足实际子进程/启动阶段/握手日志后判断；再核真实包窗口和 renderer、无 seed 设置入口与正常关闭。Temp probe、版本或 CheckOnly 都不能替代这一项。
- **沿实际用户启动入口验证**：Start-Aegis.cmd/ps1、新正常用户 Profile、包内 Node/assistant；无公司卡时设置可用、Send gate 正确，经授权的用户配置流程能发现/测试/保存/选模型并真实对话、冷重开。已有开发树 Native 测试不能自动算新包通过。
- **服务按两层验收**：实际 Host 的模型可见 schema 保留 web_search 与允许的 scrape/map，随后分别核真实搜索和一次成功的公开正文获取；当前 policy 拒绝单列，未解决前不能填正文成功。
- **最终交付载体复核**：最终打包/解包会建立新文件身份与继承元数据，应在普通目标目录用实际交付入口核窗口和关键文件身份。不要为了避免继承问题修改仓库父目录、系统 Temp、全局策略或旧包。

上述是候选交付所需的最小闭环，不是新增架构或要求重新跑无关全量测试。当前没有发现本次窄标签处理越界的证据；实际包启动与公开正文获取仍是未完成的产品验证。

## 本轮关键证据身份

- `runtime-integrity-repair.json` SHA-256：`a3e358da8948af4374403c597aef3d92eb0c76fdc3e8f69a783bcb4878844544`。
- `normalize-candidate-images.ps1` SHA-256：`0d3aba70b6abf13d12820d24d8b9fd3a8735d69d1a5d56c3ebf07b7a5bf93de7`。
- 全部当前记录及包检查位于 `.artifacts/deployment-pilot-20261127/`；候选为 `.artifacts/lan-pilot-20261127/portable/Aegis-Pilot-20261127`，旧候选路径未作为修改目标。
