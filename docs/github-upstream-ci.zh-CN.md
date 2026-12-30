# GitHub 三平台 Chromium 候选流水线

目标是让 Mac ARM64、Windows x64、Android ARM64 的构建与验收独立连续运行，结果汇总到 GitHub。工作流需审核合入并接通构建机；三平台实际构建与验收全部通过前，不能报告线上自动升级已经接通。

## 两条工作流

- `.github/workflows/chromium-upstream.yml`：`main` 变更、每天北京时间 09:17（UTC 01:17）及手动触发，运行监控回归，独立核对三平台正式 Stable、公告和源码提交，保存结果。定时 job 只允许规范上游仓库 `gcsagroup/aegis-browser` 执行；Fork 即使默认分支也包含该 workflow，schedule 只会跳过 job，避免重复消耗托管 runner，仍可用手动/PR 入口验证。使用 GitHub 托管 Linux，不读取本机安装状态；云端报告没有本机 App 证据时，不能解除本机漏洞状态。GitHub 定时调度可能延迟，不能承诺严格一小时 SLA。运行按组排队，后来的检查不会打断已在执行的 Mac 验收；跨 run cache 只保存 `latest.json`、`last-success.json` 和 `state.json`，完整来源与历史证据只进入当次 artifact，避免每小时重复缓存整个证据树。首次切换会兼容恢复旧 `chromium-upstream-*` cache，再立即丢弃其中的 `runs/`、`sources/` 等历史体积数据，仅迁移必要状态，避免丢失 45 天窗口外仍需持续保留的漏洞记录。
- `.github/workflows/chromium-candidate.yml`：只允许手动触发，不因候选分支 push 自动消耗 GitHub 托管 runner。前置官方检查通过后，并行执行已配置的平台构建，一个失败不取消其他平台。每台机器沿用自己的固定源码与输出目录，不重新检出、清理或覆盖其他开发工作区。

候选执行顺序：核对该平台官方版本与候选双 pin → 对干净基线应用完整补丁 → 临时索引复现整个 Chromium/V8 源码树 → 核对已递增且提交的完整产品版本 → GN 检查 → 编译 → 原生测试 → 生成候选包 → 运行机器配置的实际验收程序 → 校验本次产物哈希与验收记录 → 上传日志与产物。

手动三平台候选工作流只读仓库，其产物供验证使用。不会绕过源码冲突或测试失败；失败时保留补丁名、Git 现场、日志及旧产物。补丁遇到语义冲突时需维护者修订；Mac 自动候选的触发与恢复见下节。

## Mac 上游自动更新

规范仓库 main 的定时检查比较 Mac 官方版本和固定提交，只有正式 Stable 前进才创建升级 PR。各平台读取自己的 pin，Android、Windows 独有的采集故障不影响有效的 Mac 结果。Mac 沿用共享桌面 pin；本流程仅构建、验收、交付 Mac ARM64。

- 可复用符合要求的 GitHub App，或[按所需权限预填新应用](https://github.com/organizations/gcsagroup/settings/apps/new?name=GCSA%20Aegis%20Upstream&url=https%3A%2F%2Fgithub.com%2Fgcsagroup%2Faegis-browser&public=false&webhook_active=false&contents=write&pull_requests=write)。仅安装到 `gcsagroup/aegis-browser`，允许 Contents 和 Pull requests 读写，不授予主线规则绕过权限。将数字 App ID 存入仅允许 `main` 部署的环境 `aegis-macos-upstream` 的变量 `AEGIS_MACOS_UPSTREAM_APP_ID`，将该应用生成的 PEM 私钥存入该环境的 Secret `AEGIS_MACOS_UPSTREAM_APP_PRIVATE_KEY`。不要将私钥提交到代码或放入普通变量。两个 GitHub 托管的 Ubuntu 控制任务分别申请限本仓库的短期令牌，读取验收证据与状态使用只读工作流令牌。
- 缺少任一配置时，监控仍会核对官方来源。有升级时，控制任务会列出缺项，在临时副本生成 `mac-preview-*` 附件并报告失败。附件中的 `preview.json` 记录主线提交、目标、预览构建号、补丁摘要和预期 Git 树，`candidate.patch` 供离线检查。预览不占用构建号，也不推送分支、创建 PR 或产生验收收据。补齐配置后，在受保护的 `main` 上重新运行「Chromium 三平台上游检查」。
- 设置仓库变量 `AEGIS_MACOS_STABLE_RUNNER_LABEL`、`AEGIS_MACOS_STABLE_CHROMIUM_ROOT`、`AEGIS_MACOS_STABLE_DEPOT_TOOLS_DIR` 和 `AEGIS_LINK_PRODUCTION_PORTAL`。首个路径是可信 Mac 上专用于该流水线的**空目录**，第二个是已有 depot_tools。可选 `AEGIS_MACOS_STABLE_SEED_ROOT` 指定现有可信 Chromium 工作区的根，仅复用该仓库的 Git 对象；需要让该种子持续可读。新的工作树、依赖和编译输出仍占用独立空间。候选与正式构建固定使用同一源码及输出目录，并由同一并发组串行执行。runner 应已安装 Chromium 所需的 Xcode、Homebrew Boost 和下文的真实验收程序。runner 服务环境 `AEGIS_CI_CONFIG` 的 `sourceRoot` 应等于上述根目录的 `src`。
- 新建 Mac 分支前，先核对本仓库指向 `main` 的开放跨平台 PR，分支格式为 `codex/upstream-主版本-stable-八位日期`。只有 Mac 版本和 Chromium 提交均与官方目标相同时才跳过重复建单，优先读取独立 Mac 版本文件。工作流摘要会注明原 PR，构建、原生验收和合并检查仍由原 PR 完成。已有自动分支按原流程继续。
- 机器人先开草稿 PR。相同官方提交复用同一分支；主线前进时核对旧候选内容并快进刷新。新构建号高于主线和现存自动候选。自托管 Mac 核对受保护主线生成的完整 Git 树后才检出候选，依次核对官方 tag、同步 DEPS、重放 Chromium/V8 补丁、编译、运行原生测试和隔离验收。写令牌和发布证书均不传给候选。如果候选含人工改动，控制器会停止提交；可经普通受保护 PR 审核修复，将修正后的补丁纳入主线再继续。
- 成功收据绑定候选的精确提交。控制器将 PR 转为可审查，在正常的主线检查全部通过后以该 SHA 合并；主线合入事件启动独立 Mac 稳定发行。验证或 GitHub 合并检查失败时，保留草稿或待处理的 PR 及 Actions 记录。同一失败候选不会每天重复构建。故障修复后在 **main** 手动重新运行上游检查，会为下一次真实构建分配新编号。主线检查仍在等待时可复用成功收据，继续正常合并。已合入的提交由下游处理签名和发布。
- 补丁冲突会保留在专用目录及本轮运行日志中的 `chromiumHead-patches.log` 或 `v8Head-patches.log`。维护者先保存冲突补丁和 Git 现场，再处理冲突并恢复已登记基线；脚本遇到人工改动或未完成的 `git am` 会停止，防止下次运行覆盖现场。

## PR Review 与 Codacy

上游 `gcsagroup/aegis-browser` 的 PR 使用独立 Review 检查语义、行为、安全与治理问题。Review 结论必须绑定当前 PR 最终 head，push 新提交后旧结论不能直接复用。仓库中的 `.github/copilot-instructions.md` 与匹配路径的 `.github/instructions/*.instructions.md` 仅供未来显式调用 Copilot 时提供可选提示，不代表服务端已启用，也不是当前流程门槛。

上游 main 的晋升 PR 必须通过 `quality-gate` 和 `Codacy Static Code Analysis`，并完成适用的集成验证与最终 Review；个人 develop 不接入 Codacy。个人 main 为上游精确镜像，后续发布 workflow 采用共享源码、个人仓库执行条件与受保护 environment，不在镜像上添加个人专属提交。

针对 `main` 的 Copilot code review ruleset 当前保持停用，个人 develop 也不自动请求 Copilot；不购买 Copilot 方案、不等待 Copilot 结果。上游 Codacy、`quality-gate`、独立 reviewer、适用 Chromium 集成、设备、签名和发布证据按各自范围继续执行。ruleset、Codacy 授权和分支保护均属于服务端状态，须由管理员/API 实时回读，不能由仓库文件或本地测试证明。

## GitHub 托管方案与当前边界

2026-09-16 用户选择优先使用 GitHub 提供的机器。上游监控及 23 项脚本回归使用公开仓库的标准 `ubuntu-latest`，不依赖自托管机器或 `AEGIS_BUILD_RUNNERS_READY`。审核分支推送可以验证实际云端执行；合入默认分支后才有每日定时运行。首次云端没有 `.chromium-root` 时记录源码路径为空，不伪造本机安装证据。

完整 Chromium 构建需要独立评估。GitHub 公布标准机器存储为 14 GB，托管任务上限 6 小时；Windows/Linux 可使用付费大规格机器。以下为 2026-09-16 官方价格快照，仅计算机器运行费用，不包含存储、税费或组织套餐：

| 平台 | 评估规格 | 每分钟美元 | 运行 2 小时 | 运行 6 小时 |
| --- | --- | --- | --- | --- |
| Android 的 Linux x64 构建 | 32 核、128 GB 内存、1200 GB 存储 | 0.082 | 9.84 | 29.52 |
| Windows x64 构建 | 32 核、128 GB 内存、1200 GB 存储 | 0.162 | 19.44 | 58.32 |

2 小时与 6 小时只是成本场景，不是已经测得的构建时长。大规格机器需要组织的 Team 或 Enterprise Cloud 套餐，公开仓库也收费。该表是早期成本快照。2026-10-13 已获单独授权执行 Windows 32 核试跑；最新运行编译超时，原生测试未执行。2026-10-14 预算已用满，付费监控暂停；不得按本文早期方案直接重跑。见 [Windows 实测记录](audit/windows-actions-2026-10-13.zh-CN.md)和[后续预算方案](plans/windows-build-budget-2026-10-14.zh-CN.md)。

Mac 大规格机器公布存储仍为 14 GB，完整 Mac 构建暂沿用现有环境。Android 托管 Linux 可运行模拟器测试，但不能替代现有 ARM64 真机验收；APK 构建、模拟器与真机结果分别记录。

现有 `chromium-candidate.yml` 是专用源码目录方案，保持就绪开关关闭，并且当前只保留 `workflow_dispatch` 手动入口。Windows 另有默认关闭的 `windows_hosted_trial` 托管试跑入口，以及 `windows_preflight_only` 标准机器门禁；前者仍须单独授权且预算足够，后者不会启动付费作业。其他平台不能仅更换 `runs-on` 就当作托管完整构建：仍需适配首次依赖准备、时限、缓存/产物交接、工具链与真实验收。三台 runner 真正验收并设置 `AEGIS_BUILD_RUNNERS_READY=true` 后，如需恢复候选分支自动触发，应作为单独可审查变更重新启用。下面的自托管注册说明保留为备选，不是免费上游检查的前置要求。

来源：[标准机器](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)、[大规格机器](https://docs.github.com/en/actions/reference/runners/larger-runners)、[时限](https://docs.github.com/en/actions/reference/limits)、[计费](https://docs.github.com/en/billing/reference/actions-runner-pricing)。

## 构建机接入

| 平台 | GitHub runner 标签 | 固定输出 | 候选产物 |
| --- | --- | --- | --- |
| Mac ARM64 | `self-hosted`, `macOS`, `ARM64`, `aegis-upstream` | `src/out/AegisRelease` | ad-hoc 签名 App 的 ZIP |
| Windows x64 | `self-hosted`, `Windows`, `X64`, `aegis-upstream` | `src/out/AegisRelease` | `mini_installer.exe`，非正式签名发行包 |
| Android ARM64 | `self-hosted`, `Linux`, `X64`, `aegis-upstream` | `src/out/AegisAndroid` | `ChromePublic.apk`，非 Play 发布 |

三台专用机器需预装 Python 3.12+、Git、对应 Chromium 工具链和系统依赖。Android 编译必须使用 Linux x64；实际验收另需连接专用 ARM64 测试设备。Mac 桌面、Windows UI 验收需要可交互的测试会话。不要将允许任意外部 PR 执行代码的通用 runner 用作这里的构建机。

首次机器准备：在独立候选目录检出该平台官方 Chromium 基线，同步其 DEPS、V8、工具链和项目额外依赖（包括平台需要的 libtorrent/Boost）；不要借用正在编译的目录。脚本会应用项目补丁；已有适配后的源码也可以使用，但必须与本次候选完整补丁树一致。依赖的首次安装和机器注册尚未由此脚本自动完成。

每台机器设置服务环境变量 `AEGIS_CI_CONFIG`，指向本机 JSON，例如 Mac：

```json
{
  "sourceRoot": "/Volumes/AegisBuild/upstream-candidate/src",
  "jobs": 6,
  "minFreeGiB": 100,
  "macAccessTestDir": "/Volumes/AegisBuild/acceptance/access-dev",
  "acceptanceCommand": ["/opt/aegis-ci/python/bin/python3", "/Volumes/AegisBuild/acceptance/run.py"]
}
```

`macAccessTestDir` 仅限 Mac，指向构建机批准的独立 DEV 测试目录。目录必须位于产品仓库、Chromium 源码和证据上传目录之外，包含可读的非空普通文件 `core-manifest.json` 和 `node.json`，不接受文件软链接。按 [Access 核心说明](../apps/browser/access-owned-core/README.md) 准备与本机二进制路径和摘要匹配的清单，节点配置仅使用获授权的测试输入。缺少配置时在构建前停止。两份文件均不提交、不打包、不上传。

Windows 使用相应 Windows 路径，Android 使用 Linux 路径。`minFreeGiB` 不得小于 30；监测低于阈值时中止进程树，保留文件。`.aegis-ci-lock` 位于源码父目录；已有锁时直接停止，只有确认原进程已退出才能由维护者处理遗留锁。源码目录必须由此 runner 独占，不能与本地构建或另一任务同时使用。

上游的本机自托管 Mac 仅承接 macOS 和 iOS 作业。上游通用质量检查和 C++ 单测固定使用 GitHub 托管机，忽略 `AEGIS_SELF_HOSTED_TEST_REPOSITORY` 的自托管选项。其他托管检查保持原路由。专用构建按以下配置调度。

- 核验专用机器、依赖和验收程序后，才将仓库变量 `AEGIS_BUILD_RUNNERS_READY` 设为 `true`。开关关闭时仍在托管机上验证编排脚本、核查 Chromium 官方版本并上传核查证据，仅跳过候选构建矩阵。
- 开关开启时保留上表的 Mac 路由。Windows 和 Android 各自还需配置 `AEGIS_WINDOWS_CANDIDATE_RUNNER` 和 `AEGIS_ANDROID_CANDIDATE_RUNNER`，值为对应专用机在表中标签之外的一个自定义标签，例如 `windows-build-01` 和 `linux-build-01`。仅允许小写字母、数字和连字符，须以字母或数字开头，最长 64 字符。不能复用系统、架构、`self-hosted` 或 `aegis-upstream` 标签。未配置的平台从矩阵省略，摘要列出缺失平台。部分构建成功不能作为三平台验收凭据。
- Windows 付费试跑额外要求 `AEGIS_WINDOWS_TRIAL_RUNNER=aegis-windows-32`，仍须显式授权、首次尝试并通过标准 Windows 预检。未配置时仅运行托管预检。PR 覆盖率使用独立的 `AEGIS_WINDOWS_PR_RUNNER`，不授权付费试跑。
- Android Delivery 单独使用 [Android 专用构建机配置](development/android-github-public-releases.zh-CN.md)。查询和处理既有制品仍走托管机。配置代表允许调度，无法保证机器实时在线。退役前须先关闭对应开关或清空专用标签变量。

## 各平台版本与补丁

默认读取 `apps/browser/CHROMIUM_VERSION`、`CHROMIUM_COMMIT` 和 `patches/`。若 Android 与桌面发布版本不同，在候选分支增加 `apps/browser/ci-pins/android.json`：

```json
{
  "version": "153.0.8010.36",
  "commit": "507c6ee3e2f3b2ca0e660547e5b9ea4820c67f4c",
  "patchDirectory": "patches/android"
}
```

这只是格式示例，不能仅新增 pin 冒充源码已经适配；`patchDirectory` 必须包含该平台真实的完整 `series` 和 `v8/series`。Mac/Windows 可用同名平台 JSON 独立配置。版本、提交必须同时匹配本次官方检查，旧 pin 不会被当成新候选编译。

每次真实构建前，升级执行器必须先同步修改并提交源码/overlay产品版本头、package.sh默认版本和Android的versionName/versionCode，并导出对应补丁。候选脚本只验证完整版本一致性，编号必须高于固定out中的既有构建号及Mac实际App版本；不再临时只改一处头文件。已完成候选且无相关源码或实际失败变化时不重复构建。跨平台发行使用同一个已准备的产品版本，各平台官方Chromium pin可以不同。

## 真实验收接口

Mac 候选会串行运行双跳 TLS、本站代理和重试导航、会话状态及弹窗模型的原生测试。每个测试程序都要执行用例，功能清单中的每组过滤器都要命中。结果及各程序的摘要记录在 `desktopEntryTests` 的 `p01-two-hop-tls` 和 `mac-access-site-proxy-session` 下。仍需在同一候选上实测开启、加载、故障、恢复和关闭本站代理，核对失败时不会回退直连。

正式输出 `AegisRelease` 禁止使用 DEV 节点。代理和重试导航的 35 项测试只在同一源码锁内、同一 Chromium/V8 源码树的独立 `src/out/AegisCandidateAccessTests` 输出执行。构建机需为这份增量输出预留空间。执行器以 `aegis.gn` 和 Access 的 `debug` 身份单独构建协调器测试程序，只有该程序接收本机测试输入。TLS、会话、弹窗和候选打包仍使用正式输出。测试程序的结果不能替代正式包验证。

协调器只读取本次执行的临时只读快照。执行器在运行前后核对快照和原始输入的 SHA-256，变更时停止验收，退出时清除临时快照。测试输出与上传目录禁止互相包含。完整日志、原始摘要和带随机值的输入摘要文件 `inputs.json` 保留在测试输出的 `receipt-*` 子目录。上传的摘要只含用例、状态、分项类型、构建标识及二进制、GN 参数、原始摘要和 `inputs.json` 的 SHA-256。执行器要求完整采集结果分项，即使顶层状态为 `SUCCESS`，出现 `result_parts` 中的 `skip`、失败或未知类型也会停止验收。

桌面候选会串行执行 `unit_tests` 的 `AssistantConversationTest.*` 和 `AssistantCaptureTest.*`，把用例与摘要记入 `assistantTests`。任一组未命中、漏跑、跳过、重试或失败都会阻止通过。Android 沿用移动端助手验收。

Mac 和 Windows 的验收程序还要从 `--baseline` 读取 `desktop-assistant-workpage`。核对本次安装包与安装路径后，将 `AEGIS_TEST_PLAYWRIGHT_EXECUTABLE` 指向隔离安装的浏览器可执行文件。在同一产品提交的 `apps/assistant` 目录按项目锁定的依赖构建测试，再运行以下命令。

```sh
node --test --test-concurrency=1 dist/tests/workpage-clear.test.js dist/tests/workpage-cu.test.js dist/tests/workpage-popup.test.js dist/tests/workpage-shadow.test.js dist/tests/task-continuation-app.test.js dist/tests/pending-continuation-recovery.test.js
```

逐项确认运行日志中没有跳过、取消或失败，保留单击与遮挡、拖动、会话中断和撤销授权的记录。部分恢复测试使用测试模型，仍需在实际安装包中核对授权提示、跨文档失效和恢复后不重复提交。全部通过后才能提交该功能的 `featureChecks` 和日志摘要。

候选会按平台编译功能清单声明的 `nativeTargets`，并把目标列表写入 `feature-baseline.json`。Mac 和 Windows 会串行运行手势单元测试及原生交互测试，分别核对 GuestView 和 OOPIF 两种 PDF 模式。每次调用保留独立的 Chromium 测试摘要。`result.json` 中的 `gestureTests` 记录用例、摘要路径和 SHA-256。平台包装器仍须启动本次产物，完成其余功能和权限验收。

`acceptanceCommand` 是由维护者在专用机器配置的参数数组，不经过 shell，也不接受 PR 文本作为命令。首项必须是专用机器上已存在、可执行的**绝对路径**；执行器禁止对该首项做 PATH 查找，以免本机 PATH 污染把验收替换成其他程序。执行器会追加：

```text
--artifact <本次ZIP/EXE/APK> --source <src> --out <out>
--evidence <本次证据目录> --receipt <acceptance.json> --run-id <本次运行ID>
--baseline <feature-baseline.json>
```

每次调用都会得到新的证据目录。包装器从 `--baseline` 指定的文件读取基线，在 `--evidence` 下写实际日志，并把相对日志路径写入 `--receipt`。执行器在包装器返回后复核安装包和基线，保留原始收据，并在 `result.json` 的 `runtimeReceipt` 中记录其路径和摘要。顶层 `acceptance.json` 使用相对整个证据目录的日志路径。

该程序必须实际执行平台验收，输出本次产物的记录：

```json
{
  "runId": "运行参数给出的ID",
  "artifactSha256": "本次产物真实SHA256",
  "checks": {
    "native_tests": "passed",
    "browser_smoke": "passed",
    "actor_permissions": "passed",
    "v8_security_regressions": "passed"
  },
  "evidenceFiles": ["runtime/browser.log", "runtime/security.log"]
}
```

不能手工填写通过作为替代。必须适配到已有平台验收程序并验证：Windows 可复用 `windows-agent-ui-acceptance.ps1` 和 `windows-protection-headless-acceptance.ps1`，Android 可复用 `android-agent-ui.mjs` 并实际运行设备上的原生测试，Mac 必须启动本次候选 App。两项 V8 回归及 Actor 权限测试也需保留真实日志；尚未配好的项目填 pending 或失败，不能跳过。

此接口的各平台包装程序依赖具体测试机器、设备、profile 和模型服务，本次没有虚构实现或通过记录。桌面两组独立原生测试由流水线直接编译并运行；Android 原生测试仅交叉编译，实际执行必须由设备验收程序完成。验收接口缺失或任意项目不通过，候选包仍保存，整个任务保持失败。

## 启用与完成标准

1. 使用仓库配置的 SSH 身份推送审核分支，审核合入后启用定时工作流。2026-09-16 核实 SSH 认证账号为 `GCSA-ToolsTeam`，推送预检通过；`gh` API 账号 `erjinyi` 的 `push=false` 与 runner 查询 HTTP 403 仅代表该 API 身份，不代表 SSH 推送权限。
2. 注册以上三个 runner 并配置独立源码、工具链及实际验收命令。
3. 发布各平台已经适配的候选 pin/补丁，手动运行一次完整工作流；检查每个平台的安装包、原生/设备日志和最终验收记录。
4. 三平台真实运行全部通过才算自动候选链路接通。正式签名、发布、安装升级继续作为后续独立步骤，不靠绿色编译结果替代。

当前本地 153 候选不由这些工作流接管或重复启动。

## 管理员首次注册操作

1. 用组织所有者或仓库管理员账号打开仓库 `Settings → Actions → Runners → New self-hosted runner`。这是 GitHub 仓库权限，不是要求把所有构建进程以系统管理员运行。
2. 按机器选择系统与架构：Mac 选 macOS/ARM64，Windows 选 Windows/x64，Android 构建机选 Linux/x64。Android 手机通过 ADB 接入 Linux 构建机，不注册为 runner。
3. 在对应机器的独立 runner 目录，依次执行页面生成的 Download 和 Configure 命令。注册令牌一小时有效，直接在目标机器使用，不提交到仓库或粘贴到讨论中。
4. runner 名称分别填写 `aegis-mac-arm64`、`aegis-windows-x64`、`aegis-android-linux-x64`；额外标签填写 `aegis-upstream`，保留自动生成的系统和架构标签。工作目录可使用默认 `_work`，不要填写现有 Chromium 源码目录。
5. 首次验证在已登录的测试用户会话启动：Mac/Linux 执行 `./run.sh`，Windows 执行 `./run.cmd`。Windows 桌面 UI 验收先不要选择作为系统服务运行。
6. 终端显示 `Listening for Jobs`，GitHub 页面显示 `Idle`，表示注册连接成功。记录机器名称及状态，随后由项目维护者配置独立源码、工具链、`AEGIS_CI_CONFIG` 和真实验收程序。注册成功不等于编译环境已经就绪。
7. 核验所有已选平台的环境及专用标签后再设置 `AEGIS_BUILD_RUNNERS_READY=true`；首次注册时不要提前启用。

如果看不到新增按钮，由组织管理员检查仓库管理员角色及组织的 runner 限制。自托管构建机仅接受本仓库受信任候选分支，本工作流没有外部 PR 触发入口。

官方参考：[自托管 runner](https://docs.github.com/en/actions/reference/runners/self-hosted-runners)、[Android 构建要求](https://chromium.googlesource.com/chromium/src/+/main/docs/android_build_instructions.md)。

## 已知平台回归差异

153 候选在 Mac 的 regress-crbug-542403045 已通过。sandbox/regress/regress-543557673 使用 --sandbox-testing；该版本 V8 在 SandboxTesting::Enable 对非 Linux 平台直接 FATAL，因此需要 Linux 上的 d8 执行。不能在 Mac/Windows 跳过后填写通过；平台验收应明确区分本平台原生测试和相同 V8 源码在 Linux 的共享安全回归证据，保存源码树、编译配置与日志。

## 2026-10-08：每日执行与持续功能基线

本地任务每天北京时间09:00执行一次，GitHub补充监控计划为每天09:17（UTC 01:17）。本地任务已通过计划任务工具修改；GitHub文件必须合入默认分支才改变云端计划。每日执行不承诺一小时内发现漏洞；发现后按严重程度优先验证，记录真实检查缺口。

完整发布是持续目标，候选工作流本身仍不能代替正式签名和三平台验收。当前发行前置项未满足时保持就绪开关关闭，保留最新已验证候选，不进行无意义重复Mac编译。

`apps/browser/release-feature-contract.json`维护需要保留的行为ID与平台范围。所有公开Aegis功能开关必须登记；没有开关的新功能也必须新增行为ID。稳定ID不得因上游冲突删除，平台差异必须有明确设计依据。当前清单是验收要求，不代表所列功能均已完成三平台验收。

后续新功能合入或上游pin/补丁变化后，候选脚本生成`feature-baseline.json`，绑定产品提交、产品版本、Chromium/V8源码树和功能清单摘要。真实验收程序必须读取`--baseline`，按当前功能清单执行并返回`productCommit`、`productVersion`、`sourceTree`、`v8Tree`、`featureContractSha256`，以及每个功能ID的`featureChecks`。每项至少包括`status: passed`、正整数`executed`、相对日志路径`file`及日志`sha256`。不能用零项、跳过或手工填写通过替代真实运行；同一真实回归日志可支持其实际覆盖的多个行为。验收包装器未支持此接口时应明确失败，不得通过自动生成通过记录来适配。

正式发行资格文件同样保存顶层`featureContractSha256`，并在每个平台记录相同摘要和该平台全部`featureChecks`。发布预检、准备及公开阶段都会核验；功能清单变化后，旧验收不能复用。源码有任何变化时，产品提交及源码树绑定也要求更新验收。新增功能须提交功能ID、测试入口、实际日志及平台适用说明，升级执行器对比上次已验证基线，补齐回归后再发布。

现有签名身份、仓库写权限、Windows安全阻断解除、Linux x64构建机与Android原签名/设备属于外部条件。应使用真实回读接入；开发证书、临时签名、ARM仿真或runner在线状态都不能代替正式发行资格。

功能清单的最近两次已提交版本会比较稳定ID和平台范围，自动流程拒绝删除旧行为。公开Release前还要求远端默认分支与本次被测产品提交完全一致；默认分支新增功能或任何提交后，应重新集成和验证，而非发布旧候选覆盖最新功能。
