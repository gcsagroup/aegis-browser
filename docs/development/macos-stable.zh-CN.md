# macOS arm64 稳定更新

受保护的 `main` 合入四段产品版本变更后，`macos-stable.yml` 等待同一提交的 CI 和 Secret Scanning 通过。编译复用自托管 Mac 的固定目录。签名在 GitHub 提供的临时 `macos-15` Apple Silicon 虚拟机上执行。自托管 Mac 在相同构建目录运行 Agent 与更新器原生测试。独立的临时 Apple Silicon Mac 无需签名凭据，只读挂载最终公证 DMG，以临时资料启动浏览器，检查运行时 Chromium 版本和页面实际渲染结果。两个阶段核对启动器及浏览器 Framework 的 arm64 指令段摘要。上传 GitHub Release 的独立 Ubuntu 作业核对同一源码、原生回执、启动回执及 DMG 摘要。

开关 `AEGIS_MACOS_STABLE_RELEASE_ENABLED=true` 后，产品版本合入 `main` 只编译、签名、公证并保存验收产物，不发布正式版。正式发布需要手动调度 `release`。

不带证书的试跑使用手动操作 `ad-hoc`。它即使在正式开关关闭时也能调度：编译后在托管 `macos-15` 上用 `codesign -` 生成 `GCSA-aegis-<版本>-mac-arm64-ad-hoc.dmg`，不导入 Developer ID，不公证，不签名 Sparkle，也不发布。正式 `package` 作业仍要求证书。

## 本机签名与测试包

本机日常构建和发行打包共用 [Developer ID 证书指纹与团队](../../scripts/release/macos-developer-id.py)。默认从登录钥匙串选择唯一匹配且有效的身份。找不到证书时停止签名。更换证书前应核实团队、签名要求与旧版钥匙串访问权限，再更新固定指纹并运行签名回归。

未公证的 Developer ID 测试包使用独立预发布标签，文件名标注 `unnotarized`。不嵌入 Sparkle 更新配置，不上传更新清单，不改动正式发布标签。发布前核对 App 和 DMG 的签名，挂载后用独立资料启动，随包提供 SHA-256。系统可能阻止用户打开未公证的包。

本机 Sparkle 签名工具可通过 `--account` 访问专用钥匙串账户。用 `generate_keys --account app.gcsa.aegis -p` 读出公钥核对。公钥可以作为环境变量保存，私钥保留在钥匙串。本机配置不会给 GitHub 托管作业提供签名权限。正式发行仍须通过下列公证与验收流程。

## 首次配置

| 位置 | 名称 | 用途 |
| --- | --- | --- |
| 仓库变量 | `AEGIS_MACOS_STABLE_CHROMIUM_ROOT` | 当前构建及补丁验证专用的持久绝对路径，首次为空。与在用或人工维护的 Chromium 工作区分开 |
| 可选仓库变量 | `AEGIS_MACOS_STABLE_SEED_ROOT` | 复用既有 Chromium checkout 的 Git 对象，可指向已验证的 `/Volumes/CI/gcsa-ci/aegis/macos-cd-265/chromium`，目标仍为新的托管目录 |
| 仓库变量 | `AEGIS_MACOS_STABLE_DEPOT_TOOLS_DIR` | 在线编译 Mac 的固定 depot_tools 绝对路径，可指向已验证的工具目录 |
| 仓库变量 | `AEGIS_MACOS_STABLE_RUNNER_LABEL` | 上游自托管 Mac 的现有标签 `aegis-upstream` |
| 仓库变量 | `AEGIS_LINK_PRODUCTION_PORTAL` | Aegis Link 的真实生产 HTTPS 来源 |
| 正式 Environment 变量 | `AEGIS_APPLE_TEAM_ID` | Developer ID Application 所属 Apple 团队 |
| 正式 Environment 变量 | `AEGIS_SPARKLE_PUBLIC_KEY` | Sparkle 的 Base64 格式 Ed25519 公钥，会嵌入每个正式应用 |
| 正式 Environment secrets | `AEGIS_MACOS_DEVELOPER_ID_P12_BASE64`、`AEGIS_MACOS_DEVELOPER_ID_P12_PASSWORD` | 含 Developer ID Application 证书及私钥的 PKCS#12 文件的 Base64 和导出密码 |
| 正式 Environment secrets | `AEGIS_MACOS_NOTARY_APPLE_ID`、`AEGIS_MACOS_NOTARY_PASSWORD` | 可用 notarytool 的 Apple ID 和应用专用密码 |
| 优先的正式 Environment 凭据 | `AEGIS_MACOS_NOTARY_KEY_ID`、`AEGIS_MACOS_NOTARY_ISSUER_ID`、`AEGIS_MACOS_NOTARY_KEY_P8` | App Store Connect API key。三项必须同时配置；只配一部分会失败，不会退回 Apple ID |
| 正式 Environment secret | `AEGIS_SPARKLE_PRIVATE_KEY` | 官方 generate_keys 导出的私钥文本。与嵌入应用的公钥配对 |
| 仓库变量 | `AEGIS_MACOS_STABLE_RELEASE_ENABLED=true` | 配置完成后开启自动发行 |
| 同一变量的三平台发行模式 | `AEGIS_MACOS_STABLE_RELEASE_ENABLED=stage-only` | 手动调度 `stage`，生成经过签名、公证和隔离启动验收的 Mac 归档，交给三平台发行流程 |

Chromium 上游三平台任务使用 `stage`。首次成功后，从 `acceptance` 作业取回 `macos-validated-stable-<run>-<attempt>` 及其摘要。再次对同一提交调度时，计划会回读原验收作业和归档编号。该操作的产物保存在 GitHub Actions，正式产品 tag、Release、仓库 Latest 和公开 appcast 由三平台发行步骤在全部资产通过验收后处理。

正式 Environment 名为 `aegis-macos-dmg-stable`，部署分支仅允许 `main`。仓库启用主分支保护、必需检查与审查。如果每次签名前设置了 Environment 人工审批，工作流会在该步骤等待。在使用 runner 准入 hook 的主机上，授权受保护上游 `main` 的 `macos-stable.yml / build`。分发证书、公证与 Sparkle 私钥仅提供给临时签名机相应的步骤。

首次启用前，手动运行 `macOS Stable` 的 `runner-check`。它在正式开关关闭时也能运行，使用与编译相同的 job ID 和标签，只读取在线 Mac 的工具、SDK、源码状态及实时卷容量。确认初始空目录有空间容纳源码和编译输出。对原有 CI 卷，新的稳定源码根可使用 `/Volumes/CI/gcsa-ci/aegis/macos-stable/chromium`。如果作业在 checkout 之前被拒绝，应核对这台 Mac 实际安装的 `/Users/quinn/actions-runner-aegis-upstream/hooks/job-started.sh`。

编译与签名之间使用当次 Actions artifact ID 和输入清单 SHA-256，绑定源码提交、产品版本、Mac 安装序号及未签名归档。正式签名和 ad-hoc 签名都回读包内版本。正式作业嵌入 Sparkle，签署所有可执行组件，分别公证、装订和验证 App 与 DMG。封存步骤核对签名作业交付的 DMG 摘要，再签署 DMG 和 appcast。独立的最终启动验收回读签名 App 的产品版本、安装版本及 Chromium 版本，并把 App 的代码摘要与原生测试回执对照。

## 版本分配

桌面产品版本使用规范的四段 `X.Y.Z.N`，前三段在 0 至 65535 内，`N` 为 1 至 9999。同一 `X.Y.Z` 内增加 `N`，首次进入更高的 `X.Y.Z` 时使用 `N=1`。自动跟进 Chromium 沿用当前系列。关于页的新标签显示完整的 `X.Y.Z`，历史标签仍可构建。

`kProductVersion` 和全局递增的 `kMacInstallSerial` 在同一个版本头中维护，升号工具一并生成桌面补丁。旧提交缺少安装序号时取 `S=N`。手动分配前核对现有上游候选和渠道版本，若有高于源码的已用序号，使用 `bump-mac-product.py --mac-install-serial <S>` 传入大于已用序号的值。

Sparkle `sparkle:version` 与 App 的 `CFBundleVersion` 使用相同的 4/2/2 编码 `(9000 + S // 10000).(S // 100 % 100).(S % 100)`，`S` 的范围为 1 至 9999999。换组演算示例为 `9.2.0.378 / 9000.3.78 → 9.2.1.1 / 9000.3.79 → 9.2.1.2 / 9000.3.80`。appcast 的 `sparkle:shortVersionString` 保留四段产品版本。旧预览线及桥接版的 `CFBundleShortVersionString` 使用 `0.8.0`。切换后取产品版本前三段。内核版本单独写入 `AegisChromiumVersion`。

## 渠道与恢复

Ver 7.5（348）的更新器从仓库 Latest 识别严格按 `v主.次.修订.构建` 命名的 Release，第一次安装需要按旧版界面提示完成。macOS stable 正式发行包含 `GCSA-aegis-<四段版本>-mac-arm64.dmg` 和已签署的 `appcast.xml`。新版使用固定更新源 [macOS appcast](https://raw.githubusercontent.com/gcsagroup/aegis-browser/macos-stable/appcast.xml)。iOS、Android 和旧三段 Mac 发布流程保留各自的平台标签。

当前主线已达 `12.0.0.451`。保持 12.0 系列递增。产品版本进入更高系列时，产品构建号可以从 1 开始，安装序号必须高于已分发的全部版本。发布前核对稳定渠道、预发布和本地分发记录，禁止复用已占用的安装序号。

历史方案中的 `10.1.0.395` 和 `0.8.0.1` 仅供旧记录校验。两者均低于当前基线，不得用作本轮发布目标。保留旧标签与 appcast 的验证逻辑。

发布器读取精确源码提交的版本头，将验收回执、DMG 和签名 appcast 与该版本对照。封存收据沿用 v1，以原始字节的 SHA-256 绑定 appcast 和 DMG。公开前核对产品版本和 Mac 安装序号分别前进，重跑同版本须使用同一份签名产物。发布器逐件回读资产，再通过 GitHub Contents API 的原文件 SHA 更新 `macos-stable` 分支。

四段 Latest 始终作为共享产品版本下限。缺少 appcast 时，发布器只用匹配该标签的 Mac ARM64 DMG 核对安装序号，并以精确标签提交的显式安装序号为准。缺少显式序号时，只有本地历史能确认标签提交属于已核实的旧 stable 主线范围，才沿用 `S=N`。只有 Windows 或 Android 安装包的 Latest 只约束共享产品版本。无法识别的 Mac 安装包或更新清单会阻止发布。

受保护的 `main` 在正式签名前会核对上一版的安装序号。未打标签时，macOS 单平台发布可在当前产品版本和安装序号相同的连续主线提交中复用原验收归档。联合首发的 `stage` 优先复用当前 `main` 提交的验收归档。若只有较早提交的验收归档，联合首发须分配新的产品版本和 Mac 安装序号后重新调度 `stage`。已确认验收但原归档无法核实时，重跑原工作流的失败作业。

发布中断后，优先在原 Actions 运行选择 **Re-run failed jobs**。同次编译留下的封存资产保留 30 天，同名资产存在时会比对字节摘要。重新手动调度时，原标签对应的源码与独立 Mac 最终验收作业必须可核实，发布器按已通过验收的 artifact ID 取回产物。草稿里的零字节未完成上传可重新传输。正式 Release 已完成而更新源尚未更新时，重跑会复用原始签名资产，包括沿用历史序号规则的包和回执。发现后续产品问题时，以更高的产品版本和 Mac 安装序号发布修复。关闭仓库级开关可暂停后续发布。

上线验收用独立用户资料核对旧版 Latest 下载和首次安装，再用已安装的 Sparkle 版本核对跨系列更新、签名、替换、重启及用户资料保留。记录实际安装前后的产品版本、`CFBundleVersion` 和 Chromium 版本，两条路径均检查 Gatekeeper。

`runner-check` 另报告 Mac 上游候选验收配置是否存在、源码路径是否匹配以及验收程序是否可执行。该探针只输出布尔状态。首次稳定包使用仓库内的原生测试与最终 DMG 启动验收；后续 Chromium 上游升级 PR 仍须另行通过适用的完整功能合同。
