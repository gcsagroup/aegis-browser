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

编译与签名间的传输绑定当次 Actions artifact ID、源码 SHA、产品版本和归档摘要。签名作业检查应用内四段版本并嵌入更新框架，再签署所有可执行组件，分别公证、装订和验证应用与 DMG。Sparkle 私钥对最终 DMG 和更新清单签名，应用内公钥独立验证安装包。首次上线前，用测试身份的连续两个构建演练检查、安装、重启及用户数据保留，然后用真实签名包验证 Gatekeeper 和 348 升级。

## 渠道与恢复

Ver 7.5（348）从仓库 Latest 下载严格按 `v主.次.修订.构建` 命名的 Release，第一次安装需要按旧版界面提示完成。该版包含 `GCSA-aegis-<四段版本>-mac-arm64.dmg` 和已签署的 `appcast.xml`。新版使用固定更新源 [macOS appcast](https://raw.githubusercontent.com/gcsagroup/aegis-browser/macos-stable/appcast.xml)。iOS、Android 和旧三段 Mac 发布流程保留各自的平台标签。

发布器逐件回读资产下载地址、大小和 SHA-256，完成后通过 GitHub Contents API 的原文件 SHA 更新 `macos-stable` 分支。每次产品版本与第四段构建号都须递增。外层短版本在发出 `1.0.0` 之前固定为 `0.8.0`，构建号仍由第四段换算。同版本绑定同一源码与签名产物。配置分支或 tag 规则时，应允许该工作流创建新的四段产品 tag 和更新渠道分支。

发布中断后，优先在原 Actions 运行选择 **Re-run failed jobs**。同次编译留下的封存资产保留 30 天，同名资产存在时会比对字节摘要。重新手动调度时，原标签对应的源码与独立 Mac 最终验收作业必须可核实，发布器按已通过验收的 artifact ID 取回产物。草稿里的零字节未完成上传可重新传输。正式 Release 已完成而更新源尚未更新时，对同一源码重跑会复用已经签名的公开资产。发现后续产品问题时，应从已知正常的源码生成更高构建号的修复版本。关闭仓库级开关可暂停后续发布。

`runner-check` 另报告 Mac 上游候选验收配置是否存在、源码路径是否匹配以及验收程序是否可执行。该探针只输出布尔状态。首次稳定包使用仓库内的原生测试与最终 DMG 启动验收；后续 Chromium 上游升级 PR 仍须另行通过适用的完整功能合同。
