# macOS CD 方案（SDD）

状态：方案稿，2026-12-08。本文只定目标形态、退役计划和验收门，不改 workflow 与脚本，也不代表任何一条路径已经真实签名、公证或发布。

## 1. 决策

- **唯一正式渠道**：`macos-stable.yml`。四段产品版本 `v主.次.修订.构建`，Sparkle appcast，独占仓库 Latest。
- **四段是唯一正式线**：`macos-stable.yml` 已接入。无证书试跑用 `ad-hoc`；正式包仍走带 Developer ID 的 `package`。三段 Bot 的工作流和调度脚本已从本工作区删除，上游开关已关闭。
- **开发自测入口保留**：`macos-delivery.yml` 继续用于 Access 测试和 ad-hoc / Developer ID 内测 DMG。它不创建 Release、不公证，也不是发行渠道。
- 本文取代 [macOS Delivery](../../development/macos-delivery.zh-CN.md) 中 Bot、候选和 Promote 的部分。操作细节仍以 [macOS arm64 稳定更新](../../development/macos-stable.zh-CN.md) 为准。

## 2. 现状

| 线 | 版本 | 编译 | 签名与公证 | 发布 | 真实运行 |
| --- | --- | --- | --- | --- | --- |
| `macos-delivery.yml` | 0.8.0 alpha | self-hosted 已有 `.app` 或 Rebuild | ad-hoc / Developer ID，不公证 | 无 | 未记录 |
| Bot：`macos-delivery-bot.yml` → `macos-dmg.yml` | 三段 + build | self-hosted arm64 | 自托管机上签名；发布钥匙串或临时 P12；notary profile 或 Apple ID | `candidate/macos/<version>-<kind>.<build>` prerelease；上游 Promote 为 `v<三段>`，`make_latest=false` | 未部署 hook，未真实公证 |
| `macos-stable.yml` | 四段 | self-hosted 固定目录 | 托管 `macos-15` 临时机；P12 临时钥匙串；仅 Apple ID + 应用专用密码；`notarytool --wait`、`stapler`、`spctl` | GitHub Release + `macos-stable` 分支 appcast，独占 Latest；`stage` 只产 Actions 归档 | 上游 `runner-check` 已在 `aegis-mac-arm64` 通过（run 48037117289，2026-12-08，`55db0fb2`）；package / acceptance 从未执行，未完成首发与升级演练 |

已知耦合：Promote 作业同样要求 `AEGIS_MACOS_STABLE_RELEASE_ENABLED == 'true'`，并与 stable 共用 Environment `aegis-macos-dmg-stable`。

上游 `gcsagroup/aegis-browser` `main` 的接入与状态（2026-12-08 核对）：

| 项 | 接入 | 状态 |
| --- | --- | --- |
| `macos-delivery.yml` | `22ff7f28`，2026-11-11 | 开发自测入口 |
| 三段 Bot 线 | #205（`697e9dbd`），2026-11-19 | `AEGIS_MACOS_DELIVERY_ENABLED=true`。唯一产物是 prerelease `candidate/macos/0.8.0-ad-hoc.1`（2026-11-27），没有 notarized 候选，也没有三段 `v<x.y.z>` 正式 Release |
| 四段 stable 线 | `d1ac330c`，2026-11-30 | 仓库变量 `AEGIS_MACOS_STABLE_RELEASE_ENABLED` 不存在，只能跑 `runner-check`；没有四段 Release |
| 仓库 Latest | — | `ios/1.0.3-release.20`（2026-11-17）。348 只认严格四段 `v` tag，目前查不到 Mac 更新 |

因为 `AEGIS_MACOS_STABLE_RELEASE_ENABLED` 不存在，上游 Promote 作业的条件已经不成立，实际无法执行；Package 和 Tag release 仍然可用。

## 3. 目标形态

```
push main（kProductVersion 变更）→ candidate；手动 candidate | promote | release | stage | runner-check
  plan        ubuntu       仓库/分支/发起人准入，同提交 CI 与 Secret Scanning，决定 build / reuse / recover / promote / runner-check
  build       self-hosted  固定 Chromium 目录编译，原生测试，产出未签名输入及摘要
  package     签名机       Environment aegis-macos-dmg-stable：签名（Xray 先签后封存）、公证、装订、Sparkle 签名
  acceptance  macos-15     无凭据干净机只读挂载最终 DMG：启动、版本、渲染、arm64、Xray
  candidate   ubuntu       写运行清单，以 candidate/macos-stable/<四段> 发 prerelease；不动 Latest 与 appcast
  promote     ubuntu       Environment aegis-macos-stable-promote 审批后，同一 Release 改为 v<四段> 并设为 Latest，原子更新 appcast
```

- 签名机默认是托管 `macos-15`，可切换为自托管签名机（第 12.2 节）。
- 候选是公开 prerelease，资产长期保留；Promote 不重新编译、不重新签名，只改同一 Release 的身份（第 12.3 节）。
- `stage` 保持现状，仍只产 Actions 归档，供三平台发行使用。
- 签名凭据与发布审批分属两个 Environment：`aegis-macos-dmg-stable` 只给 package，`aegis-macos-stable-promote` 只给 promote。退役后前者不再被三段 Promote 共用。
- `package` 与 `acceptance` 每次在 GitHub 云上分配全新的 `macos-15` Apple Silicon 虚拟机，作业结束即销毁，不落在自有 Mac 上；截至 2026-12-08 尚未分配过。`build` 固定在自托管 `aegis-mac-arm64`（标签 `aegis-upstream`）。

### 3.1 版本命名与构建号

| 项 | 规则 | 依据 |
| --- | --- | --- |
| 唯一来源 | `apps/browser/overlay/chrome/browser/ui/webui/help/aegis_github_update.h` 的 `kProductVersion`，同文件 `kProductVersionLabel` 为展示文案。当前 develop 与上游 `main` 均为 `8.0.0.362` / `Ver 8.0 (362)`，尚无对应 Release | — |
| 格式 | `主.次.修订.构建`，四段十进制，无前导零（`0` 本身允许） | `scripts/release/macos-stable-package.py:54`、`scripts/release/macos-stable-publish.py:20` |
| 下限 | 整体大于 `7.5.0.348`，且第四段大于 `348` | `macos-stable-package.py:56`、`macos-stable-publish.py:384` |
| 只能前进 | 与渠道当前版本完全相同（同版本重跑），或整体更大**且**第四段严格更大 | `macos-stable-publish.py:92` `ensure_forward` |
| 构建号范围 | 第四段 1–9999999 | `apps/browser/scripts/macos_sparkle.py:40` |
| tag / Release | `v<四段>`，例如 `v8.0.0.362`；正式版并设为 Latest | `macos-stable-publish.py` |
| DMG | `GCSA-aegis-<四段>-mac-arm64.dmg` | `.github/workflows/macos-stable.yml` |
| `AegisProductVersion` | `Info.plist` 自定义键，等于四段产品版本，打包时校验 | `macos-stable-package.py:176` |
| `CFBundleShortVersionString` | 四段产品版本的前三段，例如 `8.0.0`，符合 Apple 的三段规则。`embed()` 写入，`validate()` 校验。未经 `embed()` 的本地构建和 ad-hoc 包仍是 Chromium 写入的四段内核号 | `apps/browser/scripts/macos_sparkle.py` `short_version()` |
| `AegisChromiumVersion` | `embed()` 把 Chromium 写入的原短版本（例如 `158.0.8127.89`）转存到这个键。补丁 0639 让 `CurrentlyInstalledVersion()` 优先读它，没有时回退到短版本。否则升级检测会拿 `8.0.0` 和运行中的 `158.x` 比较，判为回滚并提示重启 | `apps/browser/patches/0639-fix-macos-installed-version-reads-aegis-chromium-key.patch` |
| `CFBundleVersion` | 由第四段 `b` 换算：`(9000 + b // 10000).(b // 100 % 100).(b % 100)`。例如 `362` → `9000.3.62`，`348` → `9000.3.48`，`12345` → `9001.23.45`。三段整数，符合 Apple 规范，随 `b` 单调递增 | `macos_sparkle.py` `bundle_version()`，正式包在 `embed()`，ad-hoc 在 `stamp_app()` |
| `CFBundleShortVersionString` | 产品版本前三段。`8.0.0.362` → `8.0.0`。这是 Apple 的用户可见版本，不再填写 Chromium 的 `158.0.8127.89` | `macos_sparkle.py` `short_version()` |
| `AegisChromiumVersion` | 打包前外层短版本里的 Chromium 四段版本，例如 `158.0.8127.89`。升级检测只比较这个键；缺失、三段产品版本或主号小于 100 时，回落到正在运行的内核版本，避免把 `8.0.0` 当成企业回滚 | 补丁 `0639` |
| 框架路径 | 启动器使用编译期 `CHROME_VERSION_STRING` 定位 `Versions/<内核版本>`，不读 Info.plist | 固定提交的 `chrome/app/chrome_exe_main_mac.cc` |
| appcast | `sparkle:shortVersionString` 为四段产品版本，`sparkle:version` 为换算后的 `CFBundleVersion`。Sparkle 以后者与已安装 App 比较 | `macos-stable-publish.py:65-68` |

**构建号全局递增约束**：

- 第四段是全渠道唯一的 Sparkle 构建序列，任何四段版本发布都必须比上一个已发布版本的第四段大，主、次、修订号变化时也不归零。例如 `8.0.0.362` 之后发 `8.1.0.362` 会被拒绝，应发 `8.1.0.363`。
- 同一四段版本只能绑定同一源码与签名产物；重跑复用原资产，不重新编号。
- 编号只增不复用：撤回或放弃的版本号不再使用，修复版取更高的第四段。
- `CFBundleShortVersionString` 只能由 `short_version()` 取产品版本前三段。四段 tag、`AegisProductVersion` 和 `Ver 8.0 (362)` 保持不变。
- `CFBundleVersion` 只能由 `bundle_version()` 生成，不得手写，也不得改用 Chromium 的 `BUILD.PATCH`（例如 `8127.89`）。`9000` 起点使其高于 Chromium 风格构建号；这一点是推断，代码注释只说明保持 4/2/2 长度。
- 正式包和 ad-hoc 包都在签名前写入短版本、构建号和 `AegisChromiumVersion`。ad-hoc 不写 Sparkle 公钥。
- 换算公式一旦有已发布版本即冻结，修改会破坏 Sparkle 的版本比较。
- 递增由 `apps/browser/scripts/bump-mac-product.py` 修改 `kProductVersion` 与 `kProductVersionLabel`，经 PR 合入 `main` 触发发布。

## 4. Bot 线能力并入清单

| 能力 | Bot 线现状 | stable 线处理 |
| --- | --- | --- |
| 公证认证 | notary profile 或 Apple ID | API key → notary profile（仅自托管签名机）→ Apple ID，第 12.1 节 |
| 私钥不出机 | 自托管机上的 `AEGIS_MACOS_RELEASE_KEYCHAIN` | 签名机选择器，复用 `macos-developer-id.py` 已有的发布钥匙串与指纹核对，第 12.2 节 |
| 候选 prerelease | `candidate/macos/*` | `candidate/macos-stable/<四段>` prerelease，第 12.3 节 |
| 发布审批 | Promote + Environment | 独立 promote 作业 + Environment `aegis-macos-stable-promote`，第 12.3 节 |
| ad-hoc / host-signed 内测包 | `macos-dmg.yml` | 由 `macos-delivery.yml` 承担，不进 Release |
| Bot 回执 / Complete | Delivery App 回写，核验 attempt、作业、摘要 | 不迁移 Delivery App；把核验内容固化为运行清单 `macos-stable-manifest.json`，第 12.4 节 |
| fork 演练 | fork `main` 全矩阵 | fork 以测试身份跑到 candidate，禁止 promote，第 12.5 节 |
| 发起人准入 | 仅仓库管理员可调度 | plan 核对手动调度者的仓库权限，第 12.4 节 |

## 5. 退役步骤

| 步骤 | 时机 | 内容 |
| --- | --- | --- |
| R0 冻结 | 立即 | 上游与 fork 将 `AEGIS_MACOS_DELIVERY_ENABLED` 改为非 `true`，停止 Package 与 Tag release。上游 Promote 已因 `AEGIS_MACOS_STABLE_RELEASE_ENABLED` 未设置而无法执行；stable 开启前必须先完成 R0，否则开启 stable 会同时放开 Promote |
| R1 盘点 | 立即 | 列出上游与 fork 已有的 `candidate/macos/*` 和三段 `v<x.y.z>` tag/Release，记录 SHA 与资产摘要。保留不删，Release 说明标注“已退役渠道”。确认 Latest 未指向它们；348 只认严格四段命名，不会误装 |
| R2 删代码 | 本工作区已删除三段 Bot 文件；上游 `main` 要等这次改动合入后才生效 | 已删除 `.github/workflows/macos-delivery-bot.yml`、`.github/workflows/macos-dmg.yml`、`scripts/release/macos-dmg-delivery.py`、`scripts/release/test_macos_dmg_delivery.py`、`scripts/release/test_macos_delivery_bot_summary.py`、`scripts/ci/macos-delivery-bot.mjs`、`scripts/ci/run-macos-delivery-bot.sh`、`scripts/ci/tests/macos-delivery-bot.test.mjs`。`scripts/ci/macos-operator.mjs` 只删 `controller`、`bot-dmg`、`dmg` 三个 context，保留 `delivery`，同步 `scripts/ci/tests/macos-operator.test.mjs` 和 `scripts/release/test_macos_dmg.py` 中对这些 context 的断言。同步 `eslint.config.mjs`、`scripts/ci/self-host-job-started.py` 的放行项、[CI 路由](../ci-routing-sdd/SDD.zh-CN.md) 的 `macos-contracts` 列表和 Platform CI 合同 |
| R2 保留 | — | `scripts/release/macos-dmg.py`（stable 的签名计划与 Xray 封存在这里）及 `test_macos_dmg.py`；`scripts/release/macos-developer-id.py`（`macos-stable.yml` 的 setup / cleanup 使用），只删除发布钥匙串分支 |
| R3 清配置 | R2 合入后 | 删除变量 `AEGIS_MACOS_DELIVERY_ENABLED`、`AEGIS_MACOS_RELEASE_KEYCHAIN`、`AEGIS_MACOS_NOTARY_PROFILE`。`runner-check` 目前回退读取 `AEGIS_MACOS_CHROMIUM_ROOT`，须先改代码再删该变量和 `AEGIS_MACOS_DEPOT_TOOLS_DIR`。macOS 不再使用 `aegis-ios-bot` Environment。重新部署 Mac 上的 hook 副本 |
| R4 文档 | 与 R2 同 PR | 更新 `docs/development/macos-delivery.zh-CN.md`、`docs/development/ci.zh-CN.md`、`docs/github-browser-updates.zh-CN.md` |

## 6. 签名与密钥

- **Developer ID**：P12 只放 Environment secrets，只注入 package 的签名步骤，写入临时钥匙串，作业结束清理。在 `plan` 和 `runner-check` 中增加证书有效期检查：剩余不足 30 天告警，不足 7 天拒绝签名。续期使用同一 Team ID 的新证书。
- **公证**：优先 API key。建议新增 `AEGIS_MACOS_NOTARY_KEY_ID`、`AEGIS_MACOS_NOTARY_ISSUER_ID`（Environment 变量）和 `AEGIS_MACOS_NOTARY_KEY_P8`（Environment secret）；三者齐备时使用 API key，否则使用 Apple ID。
- **Sparkle EdDSA**：私钥只在 Environment secret 中，另做两份离线备份并登记保管人。Developer ID 证书与 EdDSA 密钥不能在同一个版本里同时更换，必须先发一个只换其中一项的过渡版。上线前对照 [Sparkle 文档](https://sparkle-project.org/documentation/) 复核这条规则。
- **泄漏处置**：关闭 `AEGIS_MACOS_STABLE_RELEASE_ENABLED`，按 Apple 流程吊销证书或轮换 Sparkle 密钥，再从已知正常的源码发高构建号版本。

## 7. Access 核心（Xray）

- **仅 fork `develop` 已接入**：`649d1e76`（fork PR #509，2026-12-07 合入 `develop`）后，stable package 通过 `run_sign_commands` 执行 `macos-dmg.py` 的签名计划：先签 `Helpers/xray`，再封存运行清单，然后签 Framework 和外层 App，最后核对封存后的摘要未变。截至 2026-12-08，fork `main` 与上游 `main` 均未包含该提交；上游 `runner-check` 所用的 `55db0fb2` 不含此流程。须随 develop → main 晋升进入上游，作为 G3 的前置条件。
- **唯一签名入口**：正式包的 Xray 签名与封存只由 `macos-dmg.py` 签名计划执行。已核实 `apps/browser/scripts/build-release.sh` 在 `--stable-input` 和 `--ad-hoc-dmg` 下跳过 `sign-chromium-app.sh`（第 196 行），stable build 阶段不签名也不封存，没有重复封存的问题。`sign-chromium-app.sh` 只在不带这两个参数的本地 Darwin 构建中运行，与 `macos-dmg.py` 共用 `scripts/licenses/third_party_notices.py` 的封存与校验函数，保持现状。
- **缺口**：`macos-stable-acceptance.py` 没有检查 Xray。需要在最终 DMG 上验证 Xray 的签名 Team、清单摘要，以及从 Finder 默认 Gatekeeper 启动后核心实际拉起。对应 [浏览器运行验收 #253](https://github.com/gcsagroup/aegis-browser/issues/253) 和 [签名核心验收 #277](https://github.com/gcsagroup/aegis-browser/issues/277)。

## 8. 更新渠道与发布控制

现有能力：仓库开关暂停发布，四段版本和构建号单调递增，问题版本靠更高构建号前滚修复。

补充以下控制，均写入 `macos-stable-publish.py` 生成的 appcast：

| 控制 | 方式 | 优先级 |
| --- | --- | --- |
| 撤回 | appcast 指回上一项（Contents API 原 SHA 条件写入）。只能挡住尚未升级的用户，已升级用户仍须前滚 | P1 |
| 分批推送 | `sparkle:phasedRolloutInterval` | P2 |
| 强制更新 | `sparkle:criticalUpdate`，仅用于安全修复 | P2 |
| 系统下限 | `sparkle:minimumSystemVersion` 与构建身份一致 | P2 |
| beta 渠道 | `sparkle:channel`，由 D2 决定 | P3 |

撤回流程：关开关 → appcast 回退并回读 → 定位问题 → 发高构建号修复版 → 重新开开关。

## 9. 验收门

| 门 | 通过条件 | 证据 |
| --- | --- | --- |
| G0 离线合同 | `Platform CI / macos` 合同通过 | 托管 CI 运行 |
| G1 机器就绪 | 上游 hook 已部署并放行 `macos-stable.yml / build`，`runner-check` 通过 | runner-check 日志与布尔报告 |
| G2 演练 | 测试身份连续两个构建：检查、安装、重启、用户数据保留 | 两次运行的归档摘要与安装记录 |
| G3 首发 | 真实签名公证包：Finder 默认 Gatekeeper、从 348 升级、Xray 启动、appcast 回读 | Release、appcast 提交、验收回执 |
| G4 退役完成 | R2–R3 合入，Bot workflow 不再存在，G0 仍通过 | PR 与 CI 运行 |

内部 ad-hoc 包、离线合同和 `stage` 归档都不能替代 G3。

## 10. 任务

| 编号 | 内容 | 依赖 |
| --- | --- | --- |
| T1 | R0 冻结、R1 盘点 | — |
| T2 | 上游 `runner-check` 已通过（`aegis-mac-arm64`，run 48037117289）。剩余：首个 `stage` 确认 build 模式被 hook 放行，且 `macos-15` 能拿到 Environment 凭据 | G1 |
| T3 | 公证支持 API key | — |
| T4 | Developer ID 有效期检查 | — |
| T5 | acceptance 增加 Xray 检查 | — |
| T6 | appcast 撤回（P1） | — |
| T7 | 测试身份演练 | T2，G2 |
| T8 | 真实首发与 348 升级 | T3–T7、T12、T13，G3 |
| T9 | R2–R4 删除代码、配置和文档 | G3，G4 |
| T10 | 分批推送、强制更新、系统下限（P2） | T8 |
| T11 | 把 `macos-delivery.zh-CN.md` 中的 fork 签名与 GeoSite 编译段落移到各自文档 | — |
| T12 | 晋升到上游 `main`：fork `develop` → fork `main` → 上游 `main`，至少包含 `649d1e76`（fork PR #509，Xray 先签后封存）。晋升后在上游 `main` 重跑 `runner-check`，并确认 `test_macos_stable.py` 与 `test_macos_dmg.py` 的 Xray 用例在 Platform CI 通过 | T7 前完成 |
| T13 | Latest 归属：`scripts/release/android-github-release.py` 没有显式设置 `make_latest`，GitHub 对正式 Release 默认设为 Latest，Android 发布会抢走 Latest，导致 348 找不到 Mac 更新。改为显式 `make_latest=false`，并在合同测试中断言。iOS 已是 `makeLatest: False` | T8 前完成 |
| T14 | 候选与提升：`candidate`、`promote` 操作，移植三段 Promote | 第 12.3 节 |
| T15 | 签名机选择器 | 第 12.2 节，D1 |
| T16 | fork 演练 | 第 12.5 节，D3 |
| T17 | 运行清单与发起人准入 | 第 12.4 节 |

## 11. 待决

- **D1 签名位置**：GCSA 的 Developer ID 私钥能否导出为 P12？能则保持托管临时机签名；不能则增加自托管签名机选项。
- **D2 beta 渠道**：候选 prerelease 已可供人工下载测试。是否还需要 Sparkle `sparkle:channel` 的 App 内 beta 更新？
- **D3 fork 测试身份**：演练使用哪个 Developer ID、哪对 Sparkle 测试密钥，以及 fork 是否允许公证。
- **D4 开发入口**：`macos-delivery.yml` 长期保留，还是在 stable 稳定后收敛到 `stage`。
- **无证书试跑**：手动 `ad-hoc` 不导入 Developer ID，产物文件名带 `-ad-hoc`，不能进入 publish。
- **D5 已决定**：`kProductVersion` 合入 `main` 后只跑 candidate（编译、签名、公证、验收），不发布。手动 `release` 才走现有 publish。独立的 promote 作业还没接入。

## 12. 落地设计：四段线吸纳三段线

原则：四段线的 build、acceptance、Sparkle、appcast 和恢复逻辑不变，只在签名、候选、审批、核验和演练五处吸纳三段线。每项默认关闭或保持现行为，变量不设置时行为与今天一致。

### 12.1 公证认证（T3）

- `scripts/release/macos-stable-package.py` 的 `notarize()` 改为调用 `notary_auth(environment, signer)`，按顺序选择：
  1. API key：Environment 变量 `AEGIS_MACOS_NOTARY_KEY_ID`、`AEGIS_MACOS_NOTARY_ISSUER_ID`，secret `AEGIS_MACOS_NOTARY_KEY_P8`。P8 写入 `$RUNNER_TEMP`，权限 0600，签名钥匙串清理时一并删除。
  2. notary profile：仅自托管签名机，变量 `AEGIS_MACOS_NOTARY_PROFILE`，存放在发布钥匙串中。逻辑移植自 `.github/workflows/macos-dmg.yml:259-267`。
  3. Apple ID：现有的 `AEGIS_MACOS_NOTARY_APPLE_ID` / `AEGIS_MACOS_NOTARY_PASSWORD`。
- 任一档的变量只给了一部分就直接失败，不降级到下一档。所选档位与 notarytool 提交 ID（App、DMG 各一个）写入运行清单。
- 证书有效期（T4）：`macos-developer-id.py` 选定身份后读取证书 `notAfter`，剩余不足 30 天写入 Step Summary 告警，不足 7 天拒绝签名。`runner-check` 对自托管签名机做同样检查。

### 12.2 签名机选择器（T15，取决于 D1）

- 新仓库变量 `AEGIS_MACOS_STABLE_SIGNER`：`hosted`（默认，即现状）或 `self-hosted`。
- plan 输出 `signer` JSON，package 改为 `runs-on: ${{ fromJSON(needs.plan.outputs.signer) }}`：
  - `hosted`：`"macos-15"`，导入 P12 临时钥匙串，即现状。
  - `self-hosted`：`[self-hosted, macOS, ARM64, <AEGIS_MACOS_STABLE_SIGNER_LABEL>]`，使用 `AEGIS_MACOS_RELEASE_KEYCHAIN`。`macos-developer-id.py setup` 已支持该变量，作业不导入、不删除这个钥匙串。
- 自托管签名时，Environment 变量 `AEGIS_MACOS_DEVELOPER_ID_FINGERPRINT` 固定证书指纹，setup 和签名前各核对一次。
- 建议签名机与编译机 `aegis-mac-arm64` 分开。同机时，host hook 只放行受保护 `main` 的 `macos-stable.yml / package`。
- acceptance 无论哪种都留在托管 `macos-15`，保证验收机上没有任何凭据。

### 12.3 候选与提升（T14）

操作语义：

| 操作 | 作业链 | 结果 |
| --- | --- | --- |
| `candidate` | plan → build → package → acceptance → candidate | prerelease `candidate/macos-stable/<四段>`，`make_latest=false`，appcast 不变 |
| `promote` | plan → promote | 把已有候选转为 `v<四段>` 正式版并更新 appcast，不编译、不签名 |
| `release` | candidate 链 + promote | 一次跑完，promote 仍需审批 |
| `stage` / `runner-check` | 不变 | 不变 |

- **tag 前缀**：用 `candidate/macos-stable/`，不用 `candidate/macos/`。这样退役完成前，三段线的候选查找不会扫到四段候选，两种命名也不会混淆。
- **candidate 作业**（ubuntu，`contents: write`）：下载 acceptance 归档，生成运行清单（第 12.4 节），创建 annotated tag `candidate/macos-stable/<四段>` 指向源码 SHA，tag 消息记录清单的 SHA-256。随后建 Draft prerelease，上传 DMG、`appcast.xml`、`sparkle-seal.json`、`native.json`、`smoke.json` 和清单，逐件回读大小与摘要无误后再公开。移植 `scripts/release/macos-dmg-delivery.py` 的 `_find_candidate_release` 与 `create_dmg_tag_release`。
- **promote 作业**（ubuntu，Environment `aegis-macos-stable-promote`，required reviewers，部署分支只允许 `main`，不含任何签名 secret）：
  1. 读取候选 tag，确认是 annotated、指向的源码与 plan 一致，清单摘要与 tag 消息一致。
  2. 逐件核对 Release 资产与清单；版本满足 `ensure_forward`。
  3. 创建 annotated `v<四段>` 指向同一提交，把同一 Release 改为 `tag_name=v<四段>`、`prerelease=false`、`make_latest=true`，资产 ID 不变；候选 tag 保留，作为来源证据。
  4. 调用现有的 `sync_release_channel` 更新 appcast，并做匿名 Latest 回读。
  逻辑移植自 `macos-dmg-delivery.py` 的 `promote_candidate`（83 行）。
- **为什么可以原样转正**：appcast 的 enclosure 固定是 `releases/download/v<四段>/<dmg>`（`macos-stable-package.py:88`），改名后地址生效；Sparkle 签名只覆盖 DMG 字节，与地址无关。代价是转正后候选的下载地址失效，测试人员要改用正式地址。
- **恢复**：plan 新增 `promote` 模式。候选 Release 存在且清单有效时，`release` 或重跑直接进入 promote，不受 Actions 归档 30 天保留期限制。现有 `reuse` / `recover` 保留。

### 12.4 运行清单与准入（T17）

- **运行清单** `macos-stable-manifest.json`，schema 为 `aegis.macos.stable.v1`：
  - 来源：repository、sourceSha、四段版本、`CFBundleVersion`。
  - 运行：run ID、attempt，以及 plan、build、package、acceptance 的作业结论。
  - 签名：签名机类型、Team ID、证书指纹、公证档位和两个提交 ID、Xray 运行清单摘要。
  - 资产：每件的名称、大小和 SHA-256。
- 清单只由 candidate 作业生成，只认同一 attempt 的作业输出。promote、`reuse`、`recover` 一律以清单为准；跳过或缺失作业、过期归档、来源不符都按失败处理，不自动重新调度。这条规则沿用三段 Bot 回调的核验。
- **发起人准入**：`workflow_dispatch` 时 plan 查询调度者在仓库的权限，`promote` 和 `release` 要求 `admin`，其余操作要求 `maintain` 及以上。push 触发不受此限，由分支保护负责。

### 12.5 fork 演练（T16，取决于 D3）

- plan 放行 `quinn521/aegis-browser`，前提是 fork 设置了 `AEGIS_MACOS_STABLE_FORK_REHEARSAL=true`。fork 只允许 `runner-check`、`stage`、`candidate`，拒绝 `promote` 和 `release`。
- fork 包使用测试身份：`macos_sparkle.embed(..., test_feed=...)` 已支持测试 Bundle ID 和独立用户目录，正式安装因此不会收到 fork 的更新。签名使用 D3 选定的 Developer ID 与 Sparkle 测试密钥。
- fork 没有签名凭据时，只跑到 build 和原生测试，不生成候选。
- fork 的 runner 标签、Chromium 根目录和 depot_tools 用 fork 自己的仓库变量，host hook 另行放行。

### 12.6 交付顺序

| PR | 内容 | 任务 | 行为变化 |
| --- | --- | --- | --- |
| PR1 | 公证三档认证、证书有效期检查 | T3、T4 | 无新变量时不变 |
| PR2 | acceptance 加 Xray 检查；Android `make_latest=false` | T5、T13 | 验收更严 |
| PR3 | 运行清单、发起人准入、candidate / promote、新 Environment、appcast 撤回 | T17、T14、T6 | push 改为跑到 candidate（D5） |
| PR4 | 签名机选择器 | T15 | 默认 `hosted` 时不变；D1 定为可导出 P12 则不做 |
| PR5 | fork 演练 | T16 | 仅 fork |
| — | 晋升到上游 `main` | T12 | — |
| PR6 | 退役三段线 | R2–R4、T9 | 删除 Bot 线 |

每个 PR 在 `scripts/release/test_macos_stable.py` 和 Platform CI 的 macOS 合同中补对应用例；PR3 需同步 `scripts/ci/self-host-job-started.py` 和 [CI 路由](../ci-routing-sdd/SDD.zh-CN.md)。

落地运行顺序：

1. 上游 `runner-check`。
2. fork `candidate` 演练（G2）。
3. 上游手动 `candidate` 8.0.0.362。`kProductVersion` 已在 `main` 上，push 不会再触发，首发须手动调度。
4. 审批 `promote`，得到 `v8.0.0.362`。
5. 从 348 升级验收（G3）。
6. 执行 R0 后开启 `AEGIS_MACOS_STABLE_RELEASE_ENABLED=true`，再做 PR6。
