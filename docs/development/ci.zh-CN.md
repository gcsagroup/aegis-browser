# DEV CI 与上游推进操作指南

本指南对应已配置的开发 Fork 的 DEV `develop`。它建立基础质量门和可核验的合并证据，不替代 Chromium 完整构建、真实网络、签名、设备或发布验收。

## 规则入口与本机配置

本指南的 `develop` 版本是日常开发、PR 审查、合并与公开晋升流程的唯一维护入口。历史方案只用于追溯，不另行维护同一套操作规则。镜像 `main` 可能尚未包含最新 DEV 流程，开始交付任务时应先刷新并读取 `origin/develop` 对应版本。

个人偏好和本机模型覆盖设置放在本机 `AGENTS.md`，通过 `.git/info/exclude`（或已有本机排除规则）忽略，不提交仓库。公开交付职责见下节；个人文件引用本指南，不复制整套分支流程。Git worktree 不会自动复制未跟踪文件；新工作区如需个人入口，应在本机配置并用 `git check-ignore AGENTS.md` 验证。已跟踪的文件不能依靠 ignore 隐藏，须单独处理，不能为清理而删除用户文件。

只有涉及开发交付、审查、合并或同步时才读取本指南；无关问答和不涉及交付的简单编辑不强制读取。

## 开发职责与独立审查

公开指南只规定交付职责、验证和审查门槛。维护者的模型选择、推理档位、本机目录及账号配置保存在未跟踪的本机配置或仓库设置中，不作为公开贡献要求。公开记录中的 `${LOCAL_WORKSPACE_ROOT}`、`${LOCAL_APPLICATIONS_ROOT}`、`${LOCAL_APPLICATION_SUPPORT_ROOT}` 为脱敏路径占位符，具体映射仅保存在本地证据索引。

- 实现者负责代码、测试与问题修复；复杂接口和状态变更先明确设计、不变量与验收用例。
- 独立审查使用新上下文并保持只读，对照原始需求、base/head、真实差异和测试证据；修复由原实现者完成，相关修改后重新独立审查最终候选，并携带先前发现。具体工具与模型由贡献者的执行环境配置，不增加公开工具链前置要求。
- 发现行为、安全或隐私风险时升级设计审查，不能以工具选择代替工程结论。
- 审查、测试、托管 CI 和服务端审批分别核验；修改或 rebase 后重新绑定最终 HEAD。
- 个人执行偏好不进入共享文档，不替代合并授权或必需检查。

所有 `feat(...)` 功能 PR 都必须在同一 PR 内同时交付两类可执行测试：**单元测试**直接验证新增逻辑、边界和错误返回；**回归测试**固定至少一个既有安全/兼容性不变量或本功能可能重新引入的历史故障。两类测试都必须在最终 HEAD 实际执行并通过，缺任一类不得合并；不能以静态字符串检查、仅编译通过、增加 mock 数量或其他模块的既有测试代替。若改动实际上只有文档，应使用 `docs(...)` 而不是用 `feat(...)` 绕过该门槛。

## Codex + 独立 Review + Codacy 三层职责

三层工具各自负责不同证据，不能互相替代：

| 层 | 主要职责 | 不能替代 |
| --- | --- | --- |
| Codex | 设计、实现、修复、测试执行、按本指南准备 PR 与证据 | 独立 Review、托管 CI、Codacy 服务端分析、GitHub 服务端保护 |
| 独立 Review | 在新上下文中对照原始需求检查最终 HEAD，重点发现行为、接口、安全/隐私、状态机、测试缺口和治理问题 | Codacy 的确定性扫描、托管 CI、必需检查、人类审批 |
| Codacy Production | 静态质量与安全规则、复杂度/重复代码及已接入指标的持续分析 | 业务语义 Review、真实运行测试、Chromium/设备/签名/发布证据 |

`.github/copilot-instructions.md` 与 `.github/instructions/ci-governance.instructions.md` 仅保留为将来显式调用 Copilot Review 时的可选审查提示；当前 personal develop 和 upstream main 流程不自动请求 Copilot，也不把 Copilot 结果作为 Ready、合并或晋升前置条件，不要求贡献者购买 Copilot 方案。仓库文件不能证明服务端 Review、保护或授权状态，相关状态必须实时回读。

日常 `develop` 路径为：Codex 在隔离分支实现并跑最终 HEAD 本地门 → GitHub PR 上进行独立 Review → `quality-gate` 和实际保护条件分别核验；个人 Fork 不接入 Codacy，Codacy 在上游晋升 PR 收口 → 合并到 `develop` → 再核验 S 的真实 push CI。任一 Review 或门禁发现问题都回到原实现者修复，新的 HEAD 使旧 Review/检查证据失效时必须重新覆盖。

上游公开 PR 使用同一套独立 Review 规则，并额外要求上游 Codacy、`quality-gate` 和适用集成证据。Copilot 自动 Review ruleset 保持停用；未来若重新启用，必须另行评审权益、费用、触发范围和证据身份，且不能据此绕过当前门禁。

PR 标题由独立的 `PR Title Policy` 元数据 workflow 自动守护。已经是非 `release` 的 Conventional Commit 标题时保持人工标题；标题为 `release: ...` 或非 Conventional 格式时，从 PR 提交消息（含 squash/merge commit body）提取候选：优先最后一个 `feat(...)`，没有 feature 时使用最后一个非 `release` Conventional Commit，并移除末尾 `(#123)`。找不到明确候选时不改标题。该 workflow 使用 `pull_request_target` 只为更新 PR 元数据，固定 checkout 目标分支的 base SHA、关闭凭据持久化，禁止执行 PR head 代码或读取仓库 secret。

## 分支职责与日常路径

个人 Fork 的默认分支保持 `develop`。日常从最新 `origin/develop` 建隔离 `codex/*` 分支，功能/修复 PR 指向 `develop`，使用 squash merge 并验证合并后 S 的真实 push CI。已知行为、安全或隐私缺陷及时修复；后移 Codacy 不等于后移所有 Review。

2026-09-22 起，晋升路径调整为 **develop → 独立晋升分支 → upstream/main → 回流 develop**。个人 `main` 只镜像上游，不能接收 develop 晋升、个人 README 维护或其他产品 PR。同步完成时必须满足 `origin/main == upstream/main` 的提交 SHA 完全相同，不能仅比较 tree 或排除 README 后的内容。镜像只允许快进，上游异常改写、个人领先或分叉都停止处理并保留提交，不自动强推。

三份 README、`.codacy.yml`、workflow 与其他源码采用共享版本，不再维护个人 main/develop 的 Codacy 徽章，不再在导出或回流时替换 README。徽章标注上游分析身份，不代表 develop 通过。2026-09-21 的 README 特例和 develop → 个人 main → 导出上游流程停止使用；历史 SHA/报告保留原身份。

个人 `main` 保留为后续发布 Action 入口。为了保持 SHA 镜像，未来 workflow 源码须先进入上游，再同步到个人 main；执行可通过仓库变量 `AEGIS_PROMOTION_FORK_REPOSITORY` 与 `github.repository` 的精确匹配限定个人仓库，签名与发布凭据仅配置在个人仓库受保护 environment。发布默认手动触发，校验 main 与 upstream/main、选定 SHA、适用测试及制品来源；镜像 push 本身不授权发布。当前流程变更不添加发布、打包、签名或上传动作。

`quality.yml` 继续验证 develop/main 的 Ready PR 与 push；Draft PR 暂缓自动测试，转为 Ready 后触发。检查身份按仓库、事件、SHA 分开记录。个人 main 的 push CI 不作为镜像同步的前置条件，避免循环等待；它也不能替代上游 S 的验证。服务端默认分支、保护和 Codacy 范围须独立回读，不能由 YAML 或徽章证明。

iOS 交付线由 `scripts/ci/ios-release-lines.json` 显式列出。1.0 维护线已整合，当前从 `main` 交付。新增维护线时须同时登记质量工作流的 push 分支。维护线 push、CI 身份校验和交付准入共用这份名单；质量 PR 目标仍仅限 main/develop。维护线的质量运行使用托管 `macos-15`，不扩大私有测试 runner 的分支准入。维护包必须绑定自身维护线的 tip 和该线的实际 push quality，不能借用当前 main 的绿灯；质量 push 不授权签名、上传或发布。

## Dependabot 第一阶段

`.github/dependabot.yml` 仅配置根目录 pnpm workspace（`apps/browser`、`packages/core`）的 npm 生态更新。常规版本检查为每周一北京时间 09:00，最多同时打开 3 个版本更新 PR；lint、Vitest、构建工具的 minor/patch 按工具族分组。major 单独审查，其中 Vitest 与 `@vitest/*` 的 major 保持同组，避免测试运行器和覆盖率插件拆开升级。提交与 PR 标题使用 `chore(deps):`。

配置不设置 `target-branch`，跟随仓库默认分支：开发 Fork 指向 `develop`，共享配置以后晋升到上游时指向上游默认分支。配置必须合入默认分支才生效；保留为未合并 PR 不代表定期更新已经启用。Fork 还需在 Settings → Advanced Security（或 Code security）中显式启用 Dependabot version updates；只提交配置不能证明该开关已开启。

Dependabot alerts 与 Dependabot security updates 是独立的仓库设置，需要分别开启并回读验证，不能由本文件推断。安全更新不受每周版本检查时刻和 3 个版本 PR 上限限制；Vitest 安全修复单独分组。仓库级安全更新可能针对依赖图中其他已识别的清单提出修复，不等于本阶段为那些目录启用了常规版本更新。

第一阶段不配置 GitHub Actions、pip 或隔离原型的常规更新，并显式排除原型与 iOS 测试 fixture。Actions 的批准 SHA、coverage.py 的重复版本校验和原型 `prototype-lock.json` 仍需联动维护；Node、pnpm、Python 固定工具链、Chromium、补丁与模型权重继续走各自验收流程。发现这些范围的安全告警或修复 PR 时按原合同人工处理，不能直接合并清单变更。

所有依赖 PR 保留现有本地完整门、独立 Review、最终 HEAD 的 `quality-gate` 和服务端保护，不自动批准或合并。服务端开关、配置合并、Dependabot 首次作业/PR、该 PR 的实际 CI 是四份独立证据；配置 PR 的 CI 通过不能替代 Dependabot 实际运行验收。若暂停常规版本更新，可将 `open-pull-requests-limit` 设为 `0`，仍保留 Alerts 与安全更新。

## 固定工具链与本地完整门

仓库在 `.mise.toml` 固定 Node `22.23.1`、pnpm `9.15.0` 与 Python `3.11.9`。使用 mise 时先安装并进入固定环境：

```bash
mise install
mise exec -- node scripts/ci/run-quality.mjs \
  --scope full \
  --base "$(git merge-base HEAD origin/develop)" \
  --report-dir ".artifacts/ci/local-$(git rev-parse --short HEAD)"
```

入口依次执行工具链预检、`pnpm install --frozen-lockfile`、`pnpm run quality:fast`、分语言覆盖率生成与校验、许可证元数据记录、修订 4 冻结文件校验、临时副本中的 13 项离线预览检查、CI 门禁回归、工作流验证与源码前后摘要比对。任一阶段非零即整体失败；报告写入被忽略的 `.artifacts/ci/`，不得提交该目录。

完整门必跑无凭据 Android 发布回归。`android-release-python-tests` 从 `scripts/release/test_android*.py` 发现至少一个用例，要求 `unittest` 判定套件成功，且至少一个完整用例触发 `addSuccess`。`ci:test` 执行 `scripts/ci/tests/android-*.test.mjs`。仅改 Android 的 Ready PR 也走完整门。

`ci:test` 按文件串行执行 Node 回归套件，避免多个创建真实子进程的 fixture 同时争用 runner CPU。V8 覆盖率退出回归仍使用真实 Vitest worker、原有的 500ms SIGKILL 兜底和全部退出码/覆盖率断言；串行调度不延长超时，也不接受失败结果。

## Lint、单元测试与覆盖率口径

根 `pnpm run lint` 使用 ESLint 9 flat config，当前 required CI 仍只分析 `packages/core/src/**/*.ts` 与 `scripts/ci/**/*.mjs`。它采用 JavaScript/TypeScript recommended 的正确性规则；`tsc --noEmit` 仍由独立 `typecheck` 执行。为了接纳现有代码，例外限制在具体范围：测试文件允许现有 `@ts-nocheck`、精度边界常量与字符串 escape；`privacy/pii.ts` 保留现有正则 escape；`structure-signature.ts` 保留两个空扩展 interface。新增 CI fixture 会证明合法代码退出 0、未定义标识符退出非 0。这里没有把 ESLint 描述成格式化器或完整风格门。

DEV 阶段另提供 `mise exec -- pnpm run quality:static` 作为本地只读静态检查入口；它尚未接入 `quality:fast`、GitHub required check 或分支保护。该入口对所有已跟踪 JavaScript/Node 文件执行 `node --check`，对 Python 执行 AST 解析，对 shell 执行 `bash -n`，对 workflow 执行 `actionlint`，并以 warning 级 `ShellCheck` 检查所有已跟踪 shell 脚本；同时运行 core `typecheck` 和扩展的一方源码 ESLint。扩展 ESLint 覆盖 browser/iOS/core 的 Node 脚本、iOS SharedWebExtension 与本地静态检查脚本；`third_party`、实验 prototype、文档预览脚本及 script-risk 的恶意/混淆 fixture 只进入全仓语法检查，不进入 ESLint 规则门。结果固定写入被忽略的 `.artifacts/static-checks/report.json`，便于连续本地调试比较；待该入口稳定后再单独评审 CI 集成。

基础 `quality` job 复用一次现有套件，不为覆盖率重跑整套测试。其报告目录包含 `coverage-manifest.json`，各语言分别记录 scope、报告路径、摘要与哈希，`aggregateCoverage` 固定为 `null`：

| 语言 | 本 job 的覆盖范围 | 报告与边界 |
| --- | --- | --- |
| TypeScript | `packages/core/src` 的 28 个生产 `.ts`；同次 Vitest 170 项单测 | LCOV、JSON summary、text；所有未执行生产文件仍进分母。Access 的 TS vectors 只校验共享结构，不等价于 C++ 行为覆盖。 |
| JavaScript | `scripts/ci`、core 工具与 `apps/browser/scripts` 中受控的 Node `.js/.mjs/.cjs` | c8 从同次 Node 子进程的 V8 数据生成报告，并用 `--all` 纳入未执行生产脚本；renderer/WebUI JavaScript 未测。 |
| C++ | `aegis_access` standalone 的 `access_route_planner.cc`、`site_proxy_rule_group.cc`、`request_ownership_registry.cc`、`request_dispatch_gate.cc` 与 `browser_request_metadata_seed.cc` | 同次 native binary 执行路由/协议组合同、RequestOwnershipRegistry、dispatch gate 以及 browser-owned metadata seed 的单元与回归合同，并使用匹配 clang/llvm profile 生成 LCOV；完整 Chromium、GURL/SQLite、GN/GTest 和浏览器集成证据仍单独记录。 |
| Python | `local-pypi-proxy.py` 与两个 Access vector generators | 固定 coverage.py 隔离 venv；复用 proxy 4 项测试和 native 生成器调用，另有两个拒绝 fixture，combine 后生成 XML/JSON/LCOV/text；两个 prototype worker 未测。 |
| Swift | `apps/ios` 的产品 Swift 文件 | 手动 `iOS Coverage` 在 iPhone 和 iPad Simulator 上测试并生成 xccov JSON。 |
| Bash / PowerShell | Linux kcov 与 Windows Pester | `Other Platform Coverage` 记录列明脚本的行为和行覆盖，并保存 Windows 安装器 fixture 报告。 |
| Java | `Driver.java` Android instrumentation 验收工具 | `Android Java Coverage` 在专用 API 36 emulator 上执行六项 fixture 并生成 JaCoCo exec/XML。 |

清单用 `SEPARATE_REPORTING_WORKFLOW` 标记 Bash、PowerShell 和 Java 的独立报告。Swift 标为 `MANUAL_REPORTING_WORKFLOW`。核验时分别查看各 workflow 的结论与测试 SHA。Chromium 原生集成、实机、签名和发布各自使用对应的验收证据。

HTML、CSS、JSON/data 与 GN/GNI 按静态/数据输入单列，不伪造行覆盖率。native 分类仍可对未知产品路径给出 `REVIEW_REQUIRED`；本质量工作不会把它改成 `NOT_APPLICABLE`。

`quality:fast` 执行 core、Mac 脚本、Agent UI、本地模型验证和共享合同。本地用 `pnpm run quality:android` 执行 Android 目标、UI 和打包守卫合同，用 `pnpm run quality:windows` 执行 WinRM 回环自测。`pnpm run quality:other-platforms` 依次运行这两组。`pnpm run quality:linux` 校验 Bash 父子进程 fixture 和覆盖率报告转换。JavaScript c8 `--all` 保留完整生产脚本清单，未执行的平台脚本也计入分母。

## Codacy Production 准备状态

根 `.codacy.yml` 已按官方 Java glob 语义精确忽略依赖、构建/生成输出与补丁运输文件，未整体排除 `third_party`，因此 `apps/browser/overlay/third_party/aegis*` 中的本仓集成仍可分析。配置文件不能启用 Codacy 工具；工具选择与仓库授权必须在 Codacy UI 完成。

Codacy 正式分析范围为上游 `gcsagroup/aegis-browser` 的 main 及以 main 为目标的 PR，个人 Fork 停止分析/回报；仓库内 `.codacy.yml` 仍保留供上游使用。仅关闭 develop 的 Analyze 开关不足以保证停止分析，因为新 PR 可能重新启用目标分支。配置个人仓库集成时保存历史与规则，先用可逆设置关闭个人分析和自动评审，验证新 develop PR 不产生 Codacy 检查，同时确认上游 fork PR 仍能分析。不要全局卸载 App 或无记录删除历史项目。

上游必须配置实际检查名 `Codacy Static Code Analysis`（Codacy Production App）与 `quality-gate`（GitHub Actions）为 required checks，维护者回读来源、状态与有效 HEAD。真实问题在晋升分支修复并加回归测试；误报记录规则、位置、理由和证据后在对应项目处理，不能凭本地判断把 ACTION_REQUIRED 记为通过。独立 Review 与适用的 Chromium 集成要求继续独立存在。

质量工作流只生成并上传 CI artifact，不加入 token 或 coverage upload job；Grade 徽章不是覆盖率上传证明。未来上传必须使用短期仓库级 secret，禁止给 fork PR 暴露 secret，并把覆盖报告绑定到实际被测提交：PR `pull_request` CI 测试的是 GitHub 合并候选 M，不是产品分支 H；develop/main push 则绑定 S。本地账号、密码、API token 与仓库 token 均不得进入仓库、日志或公开文档。

待提交工作树可以先运行一次，但提交后必须对最终干净 HEAD 重跑。只有报告的 `inputSource` 与 `finalSource` 相同、`result=PASS`，且最终 HEAD/树与报告绑定时，才是有效的本地证据。修改、rebase、冲突修复或重新生成锁文件后旧证据失效。

## PR、develop/main 与证据身份

开发 Fork 的 `develop` 与上游 `main` 共用 Draft/Ready 规则：`.github/workflows/quality.yml`、`cpp-unit-tests.yml` 和 `ios-release-validation.yml` 的自动 PR 测试 job 在满足仓库准入后，只在 `github.event_name != 'pull_request' || toJSON(github.event.pull_request.draft) == 'false'` 时运行。PR 必须显式带有布尔值 `draft: false`；Draft 或缺失该元数据时跳过测试，不分配测试 runner。三个 workflow 都监听 `opened`、`reopened`、`synchronize`、`ready_for_review`、`converted_to_draft`；转为 Ready 会触发测试，转回 Draft 则通过现有 PR concurrency 取消同一 PR 的旧运行。Quality 覆盖 develop/main，C++ 保留路径过滤。iOS Release Validation 在上游仓库接受指向 main 或 develop 的 Ready PR。PR Title Policy 元数据处理和 Codacy 策略独立，分支保护与 required checks 不因 Draft 暂缓而放宽。

自动 CD 检查仅在上游 `gcsagroup/aegis-browser` 运行，包括 iOS Release Validation、macOS Delivery 的合同和 Android Delivery Simple 的 push 合同。GitHub Actions 可在 Fork 显示跳过记录。这些作业跳过时不分配 runner。Fork 继续运行适用的 `quality-gate`、`gitleaks`、`platform-gate` 和覆盖率检查。手动验证及交付按各自入口准入。

quality 汇总 job 使用中性 ID `quality-summary`，条件为 `always() && (上述就绪条件)`，因此 Ready PR、push 和手动运行仍会在依赖失败时执行汇总。仅非 PR 或显式 Ready PR 使用 required check 显示名 `quality-gate`；Draft 或元数据缺失时配置备用名 `quality-deferred-draft-or-missing-metadata`。GitHub 可能直接显示跳过 job 的名称表达式；无论如何，跳过记录的检查名都不能等于 `quality-gate`，避免被计作必需检查通过。实际运行的 `quality-gate` 仅在唯一必需执行 job `quality` 明确为 `success` 时成功，结果映射必须恰好包含 `quality`；failure、cancelled、skipped、timeout 或缺失均不得放行。普通开发分支不重复执行 push 全量门。

本地 workflow validator 与 mutation 回归校验事件集合、严格 Ready 条件、汇总名称和失败传播合同。GitHub 上仍需以同一 head 的 Draft → Ready 实际运行验证触发与 check 身份；本地检查不能替代该托管证据。

常规 macOS 测试支持仓库级 opt-in：将 `AEGIS_SELF_HOSTED_TEST_REPOSITORY` 设置为当前个人仓库的精确 `owner/repo` 后，`quality`、`quality-gate` 与 C++ 单元测试使用 `[self-hosted, macOS, ARM64, aegis-test]`。变量为空、身份不匹配或 PR 来自外部 fork 时继续使用 `macos-15`。个人仓库部署两个独立测试 runner，预安装并核验固定 Node/Python；托管 runner 继续通过固定 setup actions 安装工具，本地 runner 验证预安装的 Python `3.11.9`，避免 setup-python 在 macOS 上强制使用托管账号路径。在本机 job-start hook 拒绝仓库身份不匹配、外部 fork PR 及非 `main`/`develop` 的 push/手动事件；拒绝时必须在返回前终止经本机路径与用户校验的所属 `Runner.Worker`，阻断包括 `always()` 在内的后续步骤；只返回非零不足以构成安全边界。无法确认所属 Worker 时阻塞作业并等待服务检查，不能继续执行。workflow 条件不能替代这个主机端边界。禁用变量即可让后续测试恢复托管路由，既有运行仍保留原 runner 与证据身份。iOS、Android、Linux、Windows、Chromium 构建和晋升控制器保持原路线；测试 runner 不使用 `aegis-upstream` 构建标签。

主机端准入按 workflow 文件名与 `GITHUB_JOB` 的组合匹配；`GITHUB_JOB` 是 YAML 中 `jobs` 的键，不是 job 的 `name` 显示名。例如 `cpp-unit-tests.yml` 使用键 `cpp-unit-tests`，检查显示名为 `c++-unit-tests`，不能互换。维护准入钩子时，验证合法 quality/C++ 作业可进入，同时验证错误仓库、外部 fork、错误 workflow/job 组合和不允许的 ref 仍被拒绝。

`Android Java Coverage` 和 `Other Platform Coverage` 支持指向 `develop` 或 `main` 的 Ready PR、这两条分支的 push，以及手动 `workflow_dispatch`。Draft 暂缓分配 runner，转为 Ready 会触发适用作业。同一 PR 的后续触发取消旧运行，每个 push SHA 和手动运行各有独立分组。协调者分别核对平台结果和服务端 required checks。

Android 先在 Linux 用 Git 对象确认被测 SHA，并核验 PR 的两个合并父提交。PR 以第一父提交中的规则比较完整差异，首次接入时执行平台测试。Push 按前一个提交比较差异，手动运行直接执行平台测试。

- `iOS Coverage` 通过仓库 Admin 手动启动。报告记录双模拟器测试和 Swift 覆盖率。
- `Android Java Coverage` 按 Android instrumentation 工具、打包守卫、相关脚本和 CI 入口变更分配模拟器。作业核验 normal 与 coverage 两种 APK 的 JaCoCo 边界，在同一 API 36 ADB transport 确认 AVD 身份后运行六项 fixture，并保存 tested SHA、实际 PR 父提交、JaCoCo exec/XML、原始 class 摘要与模拟器日志。报告的 `browserTested=false` 表示覆盖率范围为 instrumentation 工具。
- `Other Platform Coverage` 在上述 PR 与 push 运行 Linux Bash 和 Windows PowerShell 覆盖率。Windows 安装器 fixture 从被测提交读取 Chromium pin，并保存实际输入头文件的已核验哈希。

报告区分四种身份：

- `B`：目标 base 的精确 SHA；
- `H`：PR 最终 head；
- `M`：GitHub PR 合并候选，必须恰好以 B/H 为两个父提交；
- `S`：PR 合并后目标分支（`develop` 或个人 `main`）的实际提交。

PR 检查测试 M；develop/main push 检查 S。协调者必须从 GitHub API 回读最新 run/job、run attempt、check source、H/B/M/S 和冲突状态，不能仅信任候选代码生成的报告或评论。PR 同步、base 前移、rebase、修复或 run attempt 更新后，旧结果不能转用。

人工补跑只允许在 `develop`、`main` 或显式列出的 iOS 维护线上选择该次所选分支的精确 `target_sha`，同时提供其精确祖先 `base_sha`。这种 `workflow_dispatch` 结果保留事件类型，不伪装成 PR 或正常分支 push 结果。

## 保护与合并

开发 PR 保留 strict `quality-gate`、禁止强推/删除及现有 Review 要求。新上游晋升 PR 必须核验最后 H 的 Codacy、托管 CI、独立 Review、实际保护及适用 native 集成证据，不能用 DEV 绿灯替代。模型 Review 不等于 GitHub 人类 Approve；无法满足的服务端审批如实等待，不伪造批准。

个人 main 使用镜像专用保护：`lock_branch=true`、`allow_fork_syncing=true`、`enforce_admins=true`，禁止强推和删除。只通过 GitHub 的 upstream sync 快进，不用普通 PR 合并制造新提交；开发用 PR/审批/required-check 规则从个人 main 迁移到上游 main。切换前保存完整保护快照，逐项回读并核对叠加 ruleset。同步失败不得通过临时解锁或强推重试。

普通功能/修复 PR → develop 使用 squash；晋升 PR → upstream/main 与上游回流 PR → develop 使用 merge commit，保留来源与修复的祖先关系。仅在最终 HEAD 检查和 Review 齐备后由协调者合并；控制器不批准、合并或启用候选 auto-merge。已知 CI/Review 阻塞不得通过管理员身份绕过。

`Sync PR Merge Method` 使用 `pull_request_target: auto_merge_enabled` 处理同仓库的 `main` 或 `codex/backflow-<完整SHA>` → develop，以及 `codex/promote-<D完整SHA>-<B完整SHA>` → main。它按目标分支检出同仓库的固定引用 `refs/heads/develop` 或 `refs/heads/main`，用 `GITHUB_TOKEN` 检查当前的合并方式，关闭仍启用的 squash/rebase auto-merge，并在 PR 留言提示协调者在最终 HEAD 验收后使用 merge commit。控制器仅接受未启用 auto-merge 或使用 merge commit 的候选。

该 workflow 是异步纠正措施。它只能关闭尚未执行的 auto-merge，跨仓库晋升 PR 和手动合并仍由协调者核对合并方式。

## 上游晋升与修复回流

先将当前 upstream/main 回流 develop，经 Review 和实际 develop push CI 验证。冻结本批 develop 来源 D 和上游 base B（B 必须是 D 的祖先），创建独立 `codex/promote-<D完整SHA>-<B完整SHA>` 分支，初始 H=D，PR 目标为 upstream/main。后续 develop 可以前进，但不自动加入本批。

review 修复允许追加到候选分支，使 H0 → H1 → H2。来源 D/B 保持记录，所有新 H 都须重新覆盖本地/托管 CI、Codacy 与 Review。控制器只校验候选仍包含原来源并等待，不重建/覆盖分支、不强推、不把 branch name 中的 D 当作当前 H。base 前移时重新同步并验证 B/H/M；不把上一轮 M 的结果转用。新需求移到后续批次，修复者负责具体修复及对应回归测试。

对最终候选运行：

```bash
node scripts/ci/check-public-diff.mjs --base upstream/main --head HEAD
mise exec -- node scripts/ci/run-quality.mjs \
  --scope full --base upstream/main --public-base upstream/main \
  --report-dir ".artifacts/ci/upstream-$(git rev-parse --short HEAD)"
```

公开差异校验同时检查最终差异和每个新提交，拒绝 `AGENTS.md`、`agent.md` 及大小写变体的变动；不能先提交后删除或依赖 ignore 掩盖。

上游合并后记录真实 S 和 push CI。个人 main 快进镜像到上游已有提交，不制造同步 commit。之后从 S 创建 `codex/backflow-<S完整SHA>` 分支，PR 到 develop；允许为冲突追加修复，所有产品修复、测试和共享规则必须回流。回流使用 merge commit，再验证实际 develop push CI；下一批必须包含上游祖先且该 develop 来源验证通过。提前 backport 的重要修复保留映射，不能用局部 cherry-pick 代替最终祖先对齐。

上游晋升 PR 确认为 `MERGED` 且合并提交 S 已进入 `upstream/main` 后，由协调者清理该 PR 在来源 Fork 上的临时远端分支。按 PR 记录核对来源仓库、分支名和最终 HEAD SHA，确认没有其他开放 PR 使用该分支，再以该 SHA 为条件删除，并回读确认远端引用已消失。分支已不存在时记为已清理；若分支已前移、仍被其他 PR 使用，或 PR 关闭但未合并，则保留。清理范围仅限临时源分支，`main`、`develop`、受保护分支和本地工作树须保留。

### 串行控制器

`.github/workflows/promotion-orchestrator.yml` 只从个人仓库 develop 的 push、每 15 分钟 schedule 或 develop 手动 dispatch 运行，使用固定 concurrency。校验必填仓库变量 `AEGIS_PROMOTION_FORK_REPOSITORY` 与当前仓库完全一致、ref、事件和版本变量 `AEGIS_PROMOTION_AUTOMATION=direct-upstream-v2`；旧值 `enabled` 不启动新控制器，新值不启动旧控制器。PR、main、上游仓库或未知事件不能执行带写权限的转换。仓库变量缺失、格式无效、与当前仓库不符或指向上游时拒绝执行；具体 Fork 身份仅在仓库设置中配置，不写入共享源码。候选源码只作为 Git 对象读取，不在凭据环境执行。

自动创建的晋升与回流 PR 一律为 Draft。协调者完成准备并进入最终评审时才将当前候选转为 Ready；控制器不自动切换 Ready 状态。

每次只执行一个转换：

1. 刷新个人 main/develop、上游 main；分页列出活动 PR。任一该 fork 的上游 main PR、个人 main PR 或回流 PR存在时等待；多条活动路径需要协调者处理。旧导出 PR（包括迁移中的 #22）保留并阻止创建重复批次，不被自动改写。
2. 没有活动路径且个人 main 落后时，验证 ancestor、仓库 parent 和锁定保护，然后调用 `merge-upstream`；只接受 fast-forward/none，回读双方 SHA 相同。上游 push CI 失败不改变镜像的事实身份，但阻止后续新批次。
3. main 一致后验证上游 S 的 quality push run；develop 未包含 S 时创建回流 PR并等待。
4. develop 已包含 S 且存在实际 tree 差异时，验证 develop 精确 D 的 quality push run，再创建独立上游晋升 PR。无差异不创建空 PR。

`promotion-quality.mjs` 核对精确仓库/分支/SHA、quality.yml、push 事件、最新 run/attempt 以及唯一 quality、quality-gate jobs。另核对同一仓库、分支和 SHA 的 `secret-scanning.yml` 实际 push，要求其最新 run/attempt 的唯一 `gitleaks` 作业成功。两项检查均读取该 attempt 的全部作业页，数量与 GitHub 报告值不一致时阻断。任一来源缺失或运行中则等待，失败或身份不匹配则停止。发布候选前后重新核对远端 SHA，create-ref 冲突不改写已有分支；合法后续修复按祖先关系复用。已关闭未合并批次不自动重建。

`GITHUB_TOKEN` 仅 actions/contents read；`AEGIS_FORK_AUTOMATION_TOKEN` 负责个人 PR、候选 ref 与受保护的 upstream sync；`AEGIS_UPSTREAM_TOKEN` 负责上游 Actions/Contents 读和 PR 写。控制器只创建 Draft 候选，不请求 reviewer、不切换 Ready、不发布讨论消息或审批；这些转换由串行协调者在证据齐备后执行。任何 secret 不进入日志、PR 或源码。

### 迁移与失败恢复

启用前保存三个远端 SHA、保护/规则集、自动化变量及开放 PR。现存个人 main 的产品提交必须保留：优先使现有上游批次完成修复、必需验收并以 merge commit 合入，再快进个人 main。若 main 领先/分叉且无活动上游批次，控制器明确失败；另做可审查迁移，不能直接 reset 或强推。

代码、GitHub 保护和 Codacy 服务端接入分别验收；个人 fork 尚未停止分析或上游门禁未配置时保持 `paused`。迁移可能等待现有上游 PR 的 native 验收，不能把控制器交付等同于镜像已经完成。发生问题时暂停控制器并保留分支/PR/证据，按同一路径人工修复；不要恢复旧 develop → 个人 main 流程。

## Chromium 集成边界与故障分类

构建身份的补丁 lineage v2 从固定 base 开始逐提交回放，要求每一步的完整树等于对应 applied commit tree，且提交数量、单父顺序及固定选项下的 canonical stable patch-ID 全部匹配。原补丁哈希、header commit SHA、raw patch-ID 和 raw 比较结果继续保留；Python/Git 对等价 diff 的上下文分组不同可以产生 raw mismatch，不将其改记为 raw 匹配。build、finalize/verify 和 status 共用同一 v2 校验；仅最终树相同、仅 blob 子集相同或仅 raw ID 相同均不能放行。v2 不把历史 raw-ID 失败改写为成功，也不替代实际编译、运行和打包验收。

报告中的 `nativeIntegration` 采用保守分类：overlay、patch、C++/GN、Chromium 固定版本及关键生成/同步脚本变更为 `REQUIRED`；未明确分类的产品路径为 `REVIEW_REQUIRED`；纯文档和本基础 CI 变更可为 `NOT_APPLICABLE`。`quality:fast` 中的独立 native runner 不等于固定 Chromium workspace 的 GN/GTest 或浏览器集成证明。

目前没有为公开 PR 确认安全、隔离、可销毁的专用 Chromium runner，因此 C 层保持 `BLOCKED`。不得把日常电脑注册成公开 PR runner，不得让候选 PR 自选可信标签或 SHA，也不得与正在使用 `${LOCAL_WORKSPACE_ROOT}/aegis-chromium-151/src` 的任务并发 reset、重放或构建。后续控制器必须从可信端校验产品 H、Chromium/V8 base、patched tree、patch series、GN args、目标与退出码，并隔离凭据、缓存信任域和构建锁。

故障按第一处真实失败分类：

- 产品失败：测试、合同、构建或源码稳定性失败，交实现者修复并重跑；
- 基础设施失败：runner、额度、下载、缓存、账号或 GitHub 服务故障，同 SHA 最多补跑一次；
- 身份/治理失败：H/B/M/S、attempt、check source、保护或 review 不匹配，停止合并；
- C 层环境缺失：保留 `BLOCKED`，不能降级成基础门 PASS 或删除必要测试。

CI 故障期间暂停自动合并。修复配置走普通 PR；产品回退走可审查 revert，不强推 develop 或 main、不删除用户文件或本地证据。

## 分阶段 iOS 验证（第一批）

上游 iOS Release Validation 对 Ready PR 和符合分支过滤的 push 运行。Linux 合同先执行，再按目标分支规则决定是否分配 unsigned archive。规则由目标 base 的 Git 对象提取，合并候选必须精确绑定 B/H。首次接入时目标分支尚无路由器，保守执行完整 iOS 路径。最初的轻量名单只允许 `docs/plans/access-build-portability/acceptance.md` 两端模式均为 100644 的内容修改，并运行仓库文档合同。删除、重命名、模式变化及未知路径执行完整 iOS 路径。

合同失败时 archive 不分配 runner。归档及链接验收通过后上传可消费的 unsigned 制品，失败时上传独立诊断 artifact。每个 push SHA 有独立 concurrency 组。现有完整 quality、独立秘密扫描、双 Simulator 报告和真机验收继续按各自条件核验。本批交付 iOS 平台阶段依赖，quality-gate 尚未消费跨 workflow 的 iOS 结果，协调者须逐项核验适用 iOS 状态。

### 纯说明白名单的受控扩展

轻量路由以可信 base 的 `scripts/ci/platform-impact.mjs` 精确文件名单为准，不按标题、目录或 Markdown 后缀放行。当前包括原验收文档和 `docs/ios-webkit-protection.en.md`、`docs/ios-webkit-protection.zh-CN.md`、`docs/ios-webkit-protection.zh-TW.md`。只允许既有普通文件两端模式均为 100644 的内容修改；多个白名单文件可同时修改。新增、删除、重命名、符号链接、可执行位及混合未知路径均保留完整路径。

本批三语保护说明的机器消费者为 `check-repo-contracts.mjs` 的 Markdown 链接检查，已在 Linux 文档门执行。扩展前须检查文件内容、直接引用及动态消费者；以后新增读取者时，须重审其输入是否仍适用轻量路径。HTML 预览及脚本、fixture、翻译样本、生成的功能页面、冻结规格、证据目录中的 README/correlation、CI 与交付控制规则均不因属于文档而放行。规则变更自身走旧规则完整门，合入后通过真实 Ready PR 核验新名单的零 Mac 路径；push 仍跑完整门。

macOS 批次另加入 `docs/plans/macos-access-toolbar-bubble-NOTES.md` 和 `docs/plans/macos-access-bubble-session-NOTES.md`。两者仅说明既有工具栏交互与状态流；核对后未发现链接检查以外的机器消费者。相邻 NOTES、验收证据与交付指南不随之放行。iOS 与 macOS 白名单说明可混合修改，仍须全部满足相同文件身份条件；增加代码、消费者或未登记文档时取完整路径。

## 分阶段 macOS 验证（第二批）

Ready PR 由 `Platform CI / macos` 在 Linux 上执行 Access、DMG、Developer ID 和 stable 发布合同。平台计划校验合并候选的父提交，按目标分支的规则选择作业。共享产品、路由本身及未知路径会选中 macOS，混合改动取平台并集。Draft 跳过平台合同，同一 PR 更新会取消旧的 Platform CI 运行。

Linux 上的 Access standalone 与 DMG fixture 归为合同证据。手动 macOS 路径继续依次通过 admission、Mac 上的 Access tests、package，只有所需前置项成功才打包。Chromium 编译、GN/GTest、桌面运行、签名和公证分别验收。基础 quality 增加 Linux 可信影响范围门。只有已配置开发 Fork 内同仓 develop PR 的已验证白名单说明文档内容修改走 Linux 文档合同，其余 PR、未知或旧规则、push 和手动事件继续完整 macOS 质量门。quality-gate 在 Linux 运行可信目标分支的汇总器，保留原检查名与 push 的 quality/quality-gate 作业身份。每个 push SHA 独立分组。全仓零 Mac 和 5 分钟有效反馈须在规则合入后的真实文档 Ready PR 实测。

## 分阶段平台路由与观察门

`quality.yml`、`ios-release-validation.yml` 和 `platform-gate.yml` 为 PR 和 push 分别生成影响计划。`macos-delivery.yml` 仅在已配置分支的 push 上生成自动合同计划。各 workflow 的后续作业读取自己的计划。PR 验证合并候选的两个父提交，从第一父提交读取 `scripts/ci/platform-impact.mjs`。`Platform CI` 从同一提交读取 `check-platform-gate.mjs`，质量与 iOS 验证工作流从该提交读取 `fill-platform-route-defaults.mjs`。push 从被测提交读取规则，用 `github.event.before` 与被测提交比较。如果前者缺失、全零、与被测提交相同或不在其祖先链上，沿用 iOS 和 macOS 的完整路径。手动 dispatch 沿用已有入口。

`quality-gate` 继续按既有规则要求 `quality` 通过。独立的 `Platform CI` 在 Ready PR 及 `develop`、`main` push 运行，以 `platform-gate` 报告受影响平台的合同测试。观察期保留原覆盖率和发布入口，平台合同的失败结论独立显示。GitHub required checks 在实际 CI 验收后单独调整。

旧目标分支缺少补全脚本时，workflow 使用内嵌的兼容版本。只有缺失的字段才补全，显式输出的 `false` 会保留。缺失的 `integrate` 和 `deep` 跟随旧版的 `ios` 或 `macos` 结果。Android、Windows、Linux 的缺省值均为 `false`。

### 平台与验证深度

平台取所有改动路径的并集。Conventional Commit 类型决定阶段，scope 不参与。非 Conventional 或空主题、删除、重命名、模式变化和符号链接都会提高阶段。分类器自身变更时，五个平台都进入深度阶段。缺省补全脚本也影响五个平台，其普通内容修改按提交类型选择阶段。文档轻量路由仅适用于已准入 PR 中的白名单普通内容修改。

| 平台 | 选中路径 |
| --- | --- |
| iOS | `apps/ios/**`、`ios-*` workflow、`scripts/ci/{ios-,run-ios-,tests/ios-}*`，以及 `scripts/release/` 中以 `ios-`、`ios_`、`test_ios_` 命名的入口和已登记的 iOS 专用输入，例如 `verify-ipa.py` 和 `product_delivery.py` |
| Android | `apps/browser/patches-android/**`、`apps/browser/scripts/**` 内含 android 的路径、`android-*` workflow、`scripts/ci/{android-,run-android-,tests/android-}*`、Android 发布脚本及回归测试、`docs/development/android-github-public-releases.md` 及其 `.zh-CN.md` 版本，以及 `docs/**` 和 Markdown 之外的未知路径 |
| macOS | `macos-*` workflow、`scripts/release/**` 内含 macos 的路径，以及共享产品和未知路径 |
| Windows | `**/*.ps1`、`apps/browser/scripts/**` 内含 winrm 的路径、`scripts/ci/platform-tests/windows-*`、`apps/browser/scripts/ci/windows*` |
| Linux | `scripts/ci/run-shell-coverage.sh`、`scripts/ci/platform-tests/kcov-*`、`scripts/ci/tests/shell-coverage.test.mjs` |

共享产品包括 `packages/core/**`、`apps/browser/overlay/**` 和 `apps/browser/patches/**`。单独变更 `apps/browser/scripts/common.sh` 会选中 Android 和 macOS。iOS unsigned archive 使用独立的归档入口和 Xcode 构建阶段；混合变更按各改动路径取平台并集。

PR 从被测合并提交的第一父提交读取规则和汇总程序，并校验第二父提交等于事件 head。push 从被测提交读取规则，以 `before` 到实际落地提交计算完整差异。观察工作流在 push 起点缺失、为零或不可达时执行全部平台合同。其他调用方保留原有回退。PR 的可信 base 若尚未提供当前规则，观察门明确报告迁移待合入。路由产物保留 tested SHA、规则 SHA 和实际变更。

平台选择取实际消费者的并集。生产与构建输入按路径设置验证下限，提交主题可提高合同深度。安全相关 diff 形态、空主题、非 Conventional 提交以及规则变更使用保守阶段。轻量文档门仍只接受已登记文件的普通内容修改与原有仓库准入，删除、改名、符号链接及模式变化需要重新分类。

| 输入 | 合同与原生证据 |
| --- | --- |
| iOS 产品源码、工程、EmbeddedCore 准备脚本与锁，以及构建直接消费的共享资源 | Linux 发布合同、WebExtension 测试和适用的无签名归档。XCTest 和它直接消费的共享向量需要对应模拟器证据。 |
| Fastlane、Gemfile 或发布脚本 | 相关 Ruby/Python 合同。Apple 原生信任测试保留 macOS 路径。仅修改模拟器工具或普通发布合同可省去无签名归档。 |
| Android Chromium pin、GN 参数、补丁和相关脚本 | Android 主机脚本、pin 解析及发布回归。API 36 instrumentation 与真正 Chromium 构建分别验收。 |
| Windows 安装与卸载视图、补丁、PowerShell 或 WinRM | Windows runner 上执行现有安装器 fixture、WinRM 自测与 Pester。修改卸载视图时还需核验 Chromium 的卸载视图目标与同次构建资源。 |
| 共享 Chromium 版本、补丁与候选编排 | 选择读取这些输入的 Android、macOS 或 Windows 合同。桌面补丁序列由 macOS 和 Windows 共同消费。 |
| macOS 交付输入或未识别路径 | 完整基础质量门及适用的 macOS standalone 与 DMG 合同。 |
| Linux Bash 覆盖率入口、浏览器 shell 脚本及 kcov fixture | Linux 上运行现有 Bash 行覆盖率和行为检查。 |

iOS 合同在自己的 impact 成功且 `ios && integrate` 时启动，unsigned archive 再等待合同成功且 `deep`。Ready PR 的 macOS 合同由 `Platform CI` 根据计划运行。`macOS Delivery` 在 `main` 和 `promote/ios-access-closed-loop-2cd7` 的 push 上等待自己的 impact 成功且 `macos && integrate` 后运行合同。开发 Fork `quinn521/aegis-browser` 在这两个分支的 push 上均跳过 `impact` 和 `contracts` 作业。这些检查可与基础 quality 并行。手动验证和交付沿用各自的入口及准入条件。

平台合同和 `platform-gate` 目前是诊断结果，不是合并门禁。开发 Fork `develop` 的必需检查是 `quality-gate` 和 `gitleaks`；上游 `main` 另外要求 `Codacy Static Code Analysis`。上游规则集的 include 同时列出 `refs/heads/develop`，但上游目前没有 `develop` 分支，暂时没有影响；Codacy 只分析以 `main` 为目标的 PR（见「Codacy Production 准备状态」），将来若在上游建立 `develop`，需先对齐规则集与分析范围。`quality-gate` 只汇总 `quality`。iOS 合同、unsigned archive、macOS 合同、`other-platforms` 和 `platform-gate` 失败不会阻止合并，审查者需要单独查看这些结果。`platform-gate` 接入规则集的条件见下文「观察、启用与回退」。

基础 quality 成功且 `integrate` 为真时，Android、Windows、Linux 任一被选中就分配一个 Ubuntu runner。这个 runner 只执行选中的合同，每个平台单独显示一个步骤。多平台改动共用一次 checkout 和 Node 安装。一个合同失败后，其余已选合同继续运行。取消或环境准备失败时停止。步骤保留各自的失败状态，作业级 `continue-on-error` 让该作业提供诊断。Linux 合同执行真实 Bash 父子 fixture，并用样例验证报告过滤、零命中和缺项拒绝。kcov、Pester、Android instrumentation 和 iOS Simulator 的覆盖率报告及触发条件见本指南的「PR、develop/main 与证据身份」。

`Platform CI` 使用一次路由结果分配五个合同作业。Linux 和 Windows 复用现有覆盖率 workflow 的对应入口。汇总检查始终核对实际结果。被选中作业只有明确成功才可通过。未选作业记录为不适用，缺失、失败、取消、超时及被选作业意外跳过均应报错。iOS unsigned archive、Android 模拟器、全量 Chromium、真机、签名和发布使用各自的证据。

上游仓库变量 `AEGIS_WINDOWS_PR_RUNNER=aegis-windows-32` 启用组织 Windows runner。仅当 `gcsagroup/aegis-browser` 的同仓 Ready PR 由 `Platform CI` 选中 Windows 合同时，`windows / powershell-coverage` 才分配该 runner。常规 Windows 路由为 `windows-2025`。原生安装器、WinRM 与 Pester 检查仍以该次运行的被测 SHA 为输入，组织 runner 的作业时限为 20 分钟并计入现有 Actions 预算。

在组织的 `aegis-windows-trial` runner 组使用所选工作流准入。将 `platform-gate.yml` 中 Windows 调用的完整 SHA 对应的 `gcsagroup/aegis-browser/.github/workflows/other-platform-coverage.yml@<SHA>` 加入现有名单。更新 Windows 可复用工作流时，同步更新调用 SHA、合约测试的摘要和组织准入，并验证作业的 runner、组名与结果。上游使用 merge commit 保留被引用提交的历史。清除仓库变量即可将后续运行恢复到标准 Windows 路由。

### 观察、启用与回退

在真实后续 Ready PR 核验纯说明、Windows 卸载、Android pin、iOS 构建输入和混合变更。选择结果须与实际 runner 作业一致，同时验证汇总器能拒绝被选作业的失败、缺失和跳过。合并后核验实际 push SHA，记录测试前排队、执行时间及重复报告成本。启用前也须核验工作流定义的来源。GitHub Actions App 和检查名只识别结果的发布者。候选修改了工作流、复用入口或汇总策略时，单独核验受保护版本执行的结果；只有来源与实际 CI 均通过，才将 `platform-gate` 及预期 GitHub App 接入上游规则集，并回读已有保护与原必需检查。路由回归时用可审查的 revert 恢复已验证的路由，历史失败保留。

后续可引入维护者的可信 PR 标签，只允许提高验证深度。全量 Nightly 需使用同一冻结 SHA、仓内 pin 和独立的无凭据构建入口，先核验预算、runner、锁、空间与一次完整手动运行。当前定时 Chromium 任务负责上游版本监测。签名、公证、上传与发布使用各自已授权的交付入口。
