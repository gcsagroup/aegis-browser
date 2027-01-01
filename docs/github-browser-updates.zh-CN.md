# 从 GitHub 检查和下载浏览器更新

本功能更新 GCSA-aegis 浏览器本身，与开发环境的 Chromium 上游检测无关。

## Windows x64 过渡

配置了发行公钥的新安装版使用 [Chromium 原生 Updater](windows-native-updater.zh-CN.md)。打开或刷新关于页即可自动检查、下载和安装，完成后提示重启。旧版本需手动安装一次新版，以下 GitHub 流程适用于仍使用旧下载器的构建。

## macOS 过渡版

Ver 7.5（348）读取仓库 Latest，严格匹配四段产品版本和 ARM64 DMG。从只读磁盘映像升级时，先退出旧 App，把已签名的过渡版安装到可写的“应用程序”目录。过渡版启动后会按 Mac 专用清单检查更新，关于页可以手动检查，安装提示由更新器显示。正式通道的首次启用与凭据见 [macOS 稳定更新](development/macos-stable.zh-CN.md)。

## 原 GitHub 下载流程

打开“设置 → 关于 GCSA Aegis”后，浏览器检查 `gcsagroup/aegis-browser` 的最新正式 Release。发现更高的产品版本时，自动下载当前系统、芯片对应的安装包，显示下载进度，并校验文件大小和 SHA-256。成功后显示“查看安装包”，可打开所在文件夹，退出浏览器后进行安装。

请保持关于页打开。关闭页面会取消尚未完成的网络下载；网络下载已经完成时，校验、系统来源标记与文件保存会独立完成。本轮不包含启动时定时轮询、静默安装、自动替换正在运行的 App 或自动重启。下载完成只表示安装包可供使用，不表示浏览器已升级。

GitHub 没有正式 Release 时显示“暂无可用的正式版更新。”；网络错误、请求限流、缺少对应平台安装包、校验失败分别显示原因，可重新检查。预发布、草稿、同版本及更旧版本不会触发下载。

## 发布约定

固定检测接口为 [GitHub 最新 Release API](https://api.github.com/repos/gcsagroup/aegis-browser/releases/latest)，发布说明在[产品 Releases](https://github.com/gcsagroup/aegis-browser/releases)。公开客户端不携带 GitHub Token、Cookie 或浏览历史。

桌面产品版本使用四段数字 `X.Y.Z.N`，对应 tag `vX.Y.Z.N`。同一系列内增加 `N`，进入新系列时从 1 开始。新桌面标签显示完整系列，例如 `Ver 1.1.0 (004)`。macOS 安装和 Sparkle 使用独立递增的安装序号，内核版本使用独立的 Chromium 元数据。详见 [macOS 稳定更新](development/macos-stable.zh-CN.md)。

准备同一发行候选时，在隔离产品工作树运行 `python3 apps/browser/scripts/bump-mac-product.py --product-version <四段产品版本>`。旧的 `--include-android` 仅适用于目标第四段仍能使 Android 的四位构建号及 `versionCode` 递增的场景。桌面换组回到 1 时，Android 沿用独立版本和标签。

Android 侧载包按 `ci-pins/android.json` 中的内核版本和 Android 补丁中的产品版本命名。打包时使用 `aapt2` 回读 APK 的包名、安装版本和 ARM64 架构，并记录具名包和侧载副本的摘要。正式验收还须验证原签名，并在既有安装上完成升级回读。

上传的资产必须严格匹配：

| 平台 | 安装包示例 |
| --- | --- |
| macOS Apple Silicon | `GCSA-aegis-1.1.0.4-mac-arm64.dmg` |
| macOS Intel | `GCSA-aegis-1.1.0.4-mac-x64.dmg` |
| Windows x64 | `GCSA-aegis-1.1.0.4-win-x64.exe` |
| Windows ARM64 | `GCSA-aegis-1.1.0.4-win-arm64.exe` |
| Linux x64 | `GCSA-aegis-1.1.0.4-linux-x64.tar.xz` |
| Linux ARM64 | `GCSA-aegis-1.1.0.4-linux-arm64.tar.xz` |

客户端要求资产状态为 `uploaded`，大小为正整数且不超过 2 GiB，GitHub API 的 `digest` 为 `sha256:` 加 64 位十六进制值。资产必须属于同仓库同 tag，禁止选择源码归档、重复同名资产或缺少校验值的文件。发布方应先上传全部安装包，再发布 Release，避免客户端看到不完整的发行版本。GitHub API 格式见[官方文档](https://docs.github.com/en/rest/releases/releases)。

升号工具同步修改版本头和 `package.sh` 默认版本，并导出可重放的 Chromium 补丁。Mac 构建从版本头生成 App 产品版本、标签和安装序号。正式打包检查包内版本与源码、输入回执一致，再写入预览短版本 `0.8.0` 和独立的 `AegisChromiumVersion`。框架目录继续使用编译期内核版本。

SHA-256 证明下载文件与 GitHub 发布元数据一致，不代替发行签名、公证或安装验收。安装包保留系统互联网来源检查。历史实现未包含自动创建 tag、上传安装包或发布 Release；2026-10-05 的自动发布授权已覆盖该范围，但授权不等于已完成实现或发行验收。

## 验证

原生测试目标：

```bash
# 在配置的 Chromium src 内执行，使用当前工作区匹配的构建工具。
autoninja -C out/AegisRelease aegis_github_update_unittests
out/AegisRelease/aegis_github_update_unittests
```

测试使用本地 HTTP 响应夹具和真实临时文件，覆盖版本顺序、降级拒绝、预发布、资产与重定向限制、损坏包删除、下载成功、404、限流重试和请求去重。关于页测试覆盖自动检查、刷新后重新检查、进度显示和下载定位入口。旧下载器完成下载后仍不提示重启升级。

2026-09-13 实际 GitHub 查询返回没有 Release；因此本轮线上验收只能覆盖“尚未发布”分支。正式安装包发布后的真实下载、签名、公证、安装后版本回读仍需单独验收。

## 018 界面整改后的状态

关于页与安全检查共用产品更新结果，显示 Ver 1.1 (018)，与 Chromium 内核版本分开。未检查、无正式版、当前正式版、本地版本较新和安装包就绪分别表述；下载与校验成功仍需手动安装。2026-09-13 的真实通道验收为无正式版，18 项原生测试通过；完整记录见[018 验收](ui-copy-acceptance.zh-CN.md)。

此处记录本地验收结果。App 模板与打包脚本中的版本仍需在下一次正式打包前同步核对；此次源码提交不代表已生成可发行的 018 安装包。

## 2026-10-05 发行资产一致性检查

`apps/browser/scripts/release-assets.py` 已接入脚本质量检查。它验证 Mac ARM64、Windows x64、Android ARM64 三个平台的真实文件、产品版本递增、名称、大小和 SHA-256，并可核对 GitHub 草稿或公开 Release 的回读 JSON。Android 保留现有打包名称，不套用桌面资产选择器。

构建清单格式如下；示例值必须由实际产物生成，不能用示例作为验收凭据：

```json
{
  "schemaVersion": 1,
  "repository": "gcsagroup/aegis-browser",
  "productVersion": "2.0.0.106",
  "previousProductVersion": "2.0.0.105",
  "productCommit": "完整的40位产品提交",
  "assets": [
    {
      "platform": "mac-arm64",
      "name": "GCSA-aegis-2.0.0.106-mac-arm64.dmg",
      "size": 123,
      "sha256": "实际文件SHA-256"
    },
    {
      "platform": "win-x64",
      "name": "GCSA-aegis-2.0.0.106-win-x64.exe",
      "size": 123,
      "sha256": "实际文件SHA-256"
    },
    {
      "platform": "android-arm64",
      "chromiumVersion": "154.0.8037.126",
      "name": "GCSA-aegis-2.0.0.106-chromium-154.0.8037.126-android-arm64.apk",
      "size": 123,
      "sha256": "实际文件SHA-256"
    }
  ]
}
```

```bash
python3 apps/browser/scripts/release-assets.py --manifest /绝对路径/manifest.json --asset-dir /绝对路径/dist
# 从 GitHub API 保存同一草稿的完整 JSON 后核对：
python3 apps/browser/scripts/release-assets.py --manifest /绝对路径/manifest.json --asset-dir /绝对路径/dist --release-json /绝对路径/draft.json
# 正式发布后的只读核对增加 --published。
```

退出码 0 只证明所检查的文件和 API 元数据一致；输出始终标记 `releaseReady: false`。本工具没有签名、公证、构建来源证明、远端 tag 提交核对、发布操作或旧客户端安装能力，不能单独打开正式发布门槛。必须另外完成三平台正式签名、实机回归、受保护分支合入、tag 来源核对和公开更新链路验收。测试夹具不算真实发行证据。

## 分阶段 GitHub 发行编排

`apps/browser/scripts/release-github.py` 使用既有 `gh` 认证，提供 `preflight`（默认只读）、`prepare`（同一草稿及缺失资产上传）、`publish`（再次核验后公开）三个阶段。它要求远端产品tag已经存在、指向被测产品提交，且提交已进入默认分支；不代替分支保护、合并审核、tag创建、签名、公证或安装验收。

每次执行都读取前三平台资产清单，并要求额外的验收凭据：

```json
{
  "schemaVersion": 1,
  "productCommit": "与资产清单相同的完整提交",
  "productVersion": "2.0.0.106",
  "platforms": {
    "mac-arm64": {
      "artifactSha256": "实际DMG摘要",
      "checks": {
        "build": {
          "status": "passed",
          "file": "mac/build.log",
          "sha256": "该日志的实际摘要"
        }
      }
    }
  }
}
```

以上只展示字段格式，**缺少其余平台和检查，不能执行**。三平台均须包含 `build`、`native_tests`、`security_regressions`、`permissions`、`profile_compatibility`、`device_acceptance`、`signature`、`update_failure_paths`；Mac增加`notarization`，Android增加`package_identity`、`signer_continuity`、`version_code_increase`、`install_confirmation`。所有检查均使用相同的`status/file/sha256`格式，指向凭据目录内真实非空日志并绑定本次安装包摘要。凭据必须来自实际平台验收程序，不能人工填写通过；当前尚未接齐所有平台的凭据生成程序。该工具核对文件一致性，不认证日志内容的真伪。

```bash
python3 apps/browser/scripts/release-github.py \
  --manifest /发行目录/manifest.json --asset-dir /发行目录/assets \
  --macos-stage /发行目录/macos-validated-stable \
  --qualification /发行目录/qualification.json --notes /发行目录/release-notes.md \
  --stage preflight --output /发行目录/preflight-本次运行.json
# 前提通过后依次执行 prepare、publish；每次使用新的 --output 路径。
```

输出文件必须不存在；脚本先独占该文件，再进行远端操作。资产目录的`.aegis-release.lock`防止本机重复启动。遇到遗留锁需先确认原进程已经退出，不自动删除其他进程的锁。上传中断后再次`prepare`会回读同一草稿，只上传缺失的资产；已有资产、说明或tag不一致时停止，绝不使用`--clobber`或覆盖旧包。API错误不当成没有Release。存在更高的正式四段产品版本时拒绝倒退latest。

从受保护的 Mac 工作流取回同一次验收的 `macos-validated-stable` 产物。目录内应有 DMG、`native.json`、`smoke.json`、`appcast.xml` 和 `sparkle-seal.json`。Mac 平台的 `checks.sparkle_seal` 必须引用该签名收据的文件路径和 SHA-256。封存程序用发行公钥验证最终 DMG，用固定 Sparkle 工具验证整个更新清单，再把两份摘要、产品版本和提交写进收据。联合发布读取该精确提交的版本头，核对两个验收回执和签名更新清单的 Mac 安装版本。

旧 Android 客户端从安装包标签还原 `X.Y.0.N`。三平台联合发行只接受 `Z=0`，单独的 macOS 稳定发行可使用非零修订号。

`prepare` 将三个安装包和签名清单放进同一草稿。`publish` 复核四份资产、发布说明、验收凭据及源码身份，公开后回读同一 latest 发行，再更新 `macos-stable/appcast.xml`，核对匿名更新源、latest API 和发行页面。如果渠道更新或公开回读中断，使用原输入和新的输出文件再执行 `publish`。重跑会核对原发行 ID，渠道已前移或同版本清单内容不同会停止。

公开前，默认分支必须与被测提交完全一致。公开后续跑渠道时可接受默认分支快进，原标签仍须指向已验收提交，公开的 latest 仍须是原发行。脚本把渠道回读结果记为 `publicUpdateChannelVerified`。旧客户端仍需在隔离资料中实际下载、验证签名、安装并回读新版本。完成这些步骤前，发行记录保留 `oldClientUpdateAcceptance: pending`。

2026-10-05：17项本地编排测试及14项资产检查通过，含临时文件CLI代表性输入、上传中断、缺包、损坏资产、权限/tag/默认分支错误、验收缺项、更高版本、旧证据输出和并发锁。远端调用使用测试替身，没有生成线上Release或真实签名验收凭据。

接口依据：[GitHub Release创建](https://cli.github.com/manual/gh_release_create)、[资产上传](https://cli.github.com/manual/gh_release_upload)、[Release修改](https://cli.github.com/manual/gh_release_edit)、[REST回读](https://docs.github.com/en/rest/releases/releases)。
