# iOS Delivery Actions operator guide / iOS 交付操作指南

In the upstream `gcsagroup/aegis-browser` repository, open **Actions**, select **iOS Delivery · Simple** or **iOS Delivery · Full**, choose **Run workflow**, and select the `main` branch. The original operator and any rerunner must have effective repository Admin access.

在上游仓库 `gcsagroup/aegis-browser` 打开 **Actions**，选择 **iOS Delivery · Simple** 或 **iOS Delivery · Full**，点击 **Run workflow** 并选择 `main` 分支。首次发起与重新运行均要求实际的仓库 Admin 权限。

## Signing mode / 签名模式

New packages default to **cloud** in both forms, the CLI, Fastlane and candidate
tags. Use **manual** explicitly for the existing certificate/profile fallback:
Actions **Signing mode → manual**, CLI `--signing-mode manual`, Fastlane
`signing_mode:manual`. Cloud packaging uses the admitted macOS runners configured
in the workflow without importing a Distribution P12. Cloud failure stops the attempt;
manual is an operator selection, with a new run ID and an unused build.

两个表单、CLI、Fastlane 和 candidate tag 的新包均默认 **cloud**。显式回退选择：Actions 的 **Signing mode → manual**、CLI 的 `--signing-mode manual`、Fastlane 的 `signing_mode:manual`。cloud 使用工作流指定且通过准入的 macOS runner，不导入分发 P12；失败后停止，由操作者核对状态并选择 manual、未占用 build 与新 run ID。

Signing mode applies only to **Package**, **Package and upload**, and **Draft**.
Leave it at the default for **Status**, **Wait** and existing-package stages;
those routes use the retained package evidence. Lightweight and ordinary
annotated tags select cloud; see the [explicit manual tag format](ios-cloud-signing-poc.md#current-signing-default-and-manual-fallback).

签名模式仅作用于 **Package**、**Package and upload** 和 **Draft**。**Status**、**Wait** 及已有包阶段可保持默认，按保留的包身份和签名证据处理。轻量或普通注释 tag 默认 cloud；显式 manual tag 格式见上述指南。

## Simple / 日常操作

Enter **Version** and **Build** separately. For a new package, choose **Product**. **Alpha** is internal-only, **Beta** supports internal and external testing, and **Release** supports release destinations through explicit stages.

分别填写 **Version**（如 `1.0.0`）和 **Build**（如 `35`）。打包时选择 **Product**。**Alpha** 仅供内测，**Beta** 支持内测和外测，**Release** 可通过独立阶段用于发布。

| Operation | English | 中文 |
| --- | --- | --- |
| **Status** (default) | Query the exact version and build in TestFlight. Leave **Product** at its default. | 查询指定版本和构建号的 TestFlight 状态，**Product** 保持默认。 |
| **Wait** | Wait up to 30 minutes for processing. Leave **Product** at its default. | 等待处理，最多 30 分钟，**Product** 保持默认。 |
| **Package** | Produce an IPA, dSYM and manifest for an unused build number. | 使用未占用的构建号，生成 IPA、dSYM 和清单。 |
| **Package and upload** | Check availability, package once and upload that IPA to TestFlight. Check **Status** before retrying after an uncertain result. | 检查构建号是否可用，打包后将同一份 IPA 上传至 TestFlight。结果不明时，先用 **Status** 核对状态。 |

**Status** and receipt-free **Wait** use only the exact version and build. Both are read-only.

**Status** 和不使用凭据的 **Wait** 均为只读查询，只需填写准确的版本和构建号。

Use **Alpha** for an internal-only build. Choose **private_alpha: yes** for the
protected Alpha subscription list or **private_alpha: presets** for the shared
install-ready test nodes. An authorized external test-node **Beta** uses
**manual / Package and upload / private_beta: external**. The encrypted catalogue
stays on the signing Mac and its approved digest is checked again before upload.

仅限内测的构建使用 **Alpha**。需要保护订阅节点的 Alpha 使用 **private_alpha: yes**，
即用测试节点使用 **private_alpha: presets**。带授权外测目录的 **Beta** 使用
**manual / Package and upload / private_beta: external**，签名和上传沿用原密文批准。

If **Wait** times out, the run fails and retains the last observed Apple state in its Summary and status artifact. Use **Status** or **Wait** again to check that same build; do not upload it again.

**Wait** 超时仍会失败，并在 Summary 和状态 artifact 中保留最后一次 Apple 状态。使用 **Status** 或 **Wait** 再次查询同一构建，不要重新上传。

### Private TestFlight Alpha / Alpha 私有测试包

Use **Simple → Package and upload → Alpha → manual → private_alpha: yes** on
the current upstream `main`, with a fresh version/build allocation. The
`private-alpha-package` job requires the usual unused-build check and exact-source
admission. The tag, Full, Bot, cloud-archive, ordinary package, and GitHub Draft
routes do not support private Alpha. A standard Alpha build still omits the list.

Packaging uses `aegis-ios-signing` and `private-alpha-store` uses `aegis-ios-store`
for upload. Keep both environments' approval and branch protections. Configure
`AEGIS_IOS_PRIVATE_ALPHA_RUNNER_GROUP` and `AEGIS_IOS_PRIVATE_ALPHA_RUNNER_LABEL`
as upstream repository variables. The group must restrict access to
`gcsagroup/aegis-browser/.github/workflows/ios-delivery.yml@refs/heads/main`.
Admission requires a named group other than `Default` and distinct custom labels
for the private runner and the shared `AEGIS_IOS_RUNNER_LABEL`.
Assign the label to exactly one ARM64 macOS runner in that group, using an OS
account dedicated to this workflow and separate from PR validation. Keep its
temporary storage on SSD with room for DerivedData and export. The read-only
unused-build check uses `aegis-ios-store` and skips its Actions artifact for
private Alpha.

These inputs belong only in `aegis-ios-signing` as Environment secrets,
with no repository or organization fallback. Do
not put their values in a dispatch field, variable, repo file, or receipt:

- `AEGIS_IOS_ALPHA_NODES_BASE64`: one-line base64 for an ordered UTF-8 JSON
  array of supported node share strings. The format admits 1–16 distinct
  entries, each at most 8,192 UTF-8 bytes, with a canonical JSON size of at most 131,500 bytes. It accepts
  the four VLESS combinations, VMess over WebSocket or HTTPUpgrade with TLS,
  Trojan over TCP/TLS, and Hysteria2 over QUIC/TLS. Duplicate query
  keys, ambiguous aliases and unsupported options fail the build. Each URI
  must have the same client UUID as the anchored node. For password-based routes,
  the test password must be that account UUID. The live subscription must still
  advertise each route with its exact password. VMess with an explicit none or
  zero cipher and Hysteria2 with disabled TLS verification are rejected. Use compact
  JSON: [GitHub limits each secret to 48 KB](https://docs.github.com/en/actions/reference/security/secrets#limits-for-secrets).
- `AEGIS_IOS_TEST_NODE_BASE64`: base64 for the existing anchored TCP/REALITY
  VLESS URI used by the shared quota session.
- `AEGIS_IOS_TEST_SUBSCRIPTION_BASE64`: base64 for the existing quota
  descriptor for that same client. The product validator binds it to the
  anchored node's SHA-256 and the live quota check must confirm the configured
  identity, active allowance and remaining traffic.

#### Where the two lists live

The domestic and overseas GeoSite resources in Git describe which sites are
eligible for a route. They are public policy data. The private Alpha's VLESS
list contains credentials that authorize traffic on the operator's relay.
The upstream signing environment owns that list. A GeoSite policy refresh
can change site matching. Rotating relay credentials requires a new internal
Alpha build.

The private signing job materializes the validated list and subscription in
the signed app. Anyone holding that IPA can extract its resources. Limit the
build to internal testers and use a revocable test account with a bounded
allowance. The app stores the selected ordinal and catalogue fingerprint in
preferences. A catalogue change resets selection to its first entry, so keep
the order stable when refreshing an existing list.

When rotating the test account, prepare the list, anchor and quota descriptor
together. Confirm the live subscription advertises every intended route and
has remaining traffic. Set the three environment secrets between delivery
runs and validate the signed package before distribution. To revoke a
distributed credential, disable it at the subscription service and relay.
Changing an Actions secret affects subsequent builds.

The authenticated subscription response must advertise every intended route
with matching parsed node parameters. Serve the list
as plain text or base64 from the same HTTPS origin and path as the signed
quota descriptor, with the `format=info` query removed. A matching UUID alone
is insufficient. The app checks the subscription on refresh. Verifying real
traffic counts per route requires a device test.

The signing job verifies the exported IPA has one main-app copy of each of
`AegisAlphaTestNodes.json`, `AegisPrivateTestNode.vless` and
`AegisPrivateTestSubscription.json`, byte for byte, and has the internal-only
TestFlight marker. The handoff binds the repository, original run and attempt, runner, source,
and manifest digest. Private Alpha stays on the dedicated runner and retains
the original IPA, dSYM, manifest and verification inputs. The Store job repeats
the package checks and live quota validation before getting ASC credentials.
Private Alpha publishes zero Actions artifacts.

Do not rerun a private Alpha upload. If upload started but did not return a
confirmed result, reconcile the exact version/build in App Store Connect
before attempting another delivery. An accepted upload does not confirm Apple
processing or device acceptance; use the existing Status or Wait route for
processing.

首次交付请在上游 `main` 使用 **Simple / Package and upload / Alpha / manual /
private_alpha: yes**，并在 `aegis-ios-signing` 受保护环境配置三项密钥。
四个节点须与锚定节点使用同一客户端 UUID。订阅响应须从已签名额度描述中的相同
HTTPS 源和路径提供明文或 Base64 的四个节点，移除 `format=info` 查询参数。
应用刷新时校验四个节点解析后的参数，单独匹配 UUID 不足。四个节点的实际流量
计数仍须真机验证。

签名作业在同一受信任 runner 上保留仅当前用户可访问的交接目录。
`private-alpha-store` 通过 `aegis-ios-store` 审批，重新核对原生产作业、
IPA 和实时额度后加载 ASC 凭据，直传内部 TestFlight。失败或中断后先核对同一版本
和构建号的 Apple 状态，不要直接重跑。

### Install-ready private Alpha / 内测 Alpha 即用节点

Choose **Simple / Package and upload / Alpha / manual / private_alpha: presets**.
Install-ready Alpha and external Beta use the same signing Mac selected by
`AEGIS_IOS_RUNNER_LABEL` for packaging and upload. The dedicated private Alpha
group and label apply to the subscription mode (`private_alpha: yes`).
This Alpha route uses the shared test catalogue described below. Approve it
independently for Alpha by setting `AEGIS_IOS_ALPHA_PRESET_CATALOGUE_SHA256`
to the approved digest. Signing and upload both check this approval, the
internal-only audience and the resource in the signed main app. The preset build
uses the dedicated test parameters without a subscription lookup. The existing
`private_alpha: yes` route still checks subscription publication and live quota.

### Private TestFlight Beta / 私有测试包

Private Beta uses manual signing and the protected TestFlight handoff.
The signing Mac receives the sealed catalogue over SSH in the signing user's
`~/.config/aegis-browser/private-access/`. External Beta uses the shared
`test-presets.sealed` file, owned by that user with mode 0600. Legacy internal
Beta inputs are kept for historical verification. The operator keeps the
encryption keys in the Keychain of a separate trusted Mac. Actions receipts
contain build identity and upload state.

On the operator Mac, build `catalogue-delivery` from
`scripts/release/ios-beta-catalogue-vault.swift` and
`apps/ios/AegisApp/AccessExternalBetaEnvelope.swift` together with `xcrun swiftc`.
Install it in `~/Library/Application Support/Aegis/PrivateAccess/bin/`. Read
connection data through private pipes.

#### Shared install-ready catalogue / 共用即用节点清单

Use one sealed file for internal Alpha and external Beta. The validator checks
the seven approved `test.webbash.eu.org` routes in order, with TCP REALITY first.
Use credentials dedicated to these endpoints. Anyone with a signed test IPA can
extract its connection parameters.

To rotate the catalogue, create the sealed file once on the operator Mac.

```sh
set -o pipefail
umask 077
python3 -B scripts/release/private-beta-inputs.py prepare-internal-ready < approved-test-routes.json |
  "$HOME/Library/Application Support/Aegis/PrivateAccess/bin/catalogue-delivery" package-internal-ready > test-presets.sealed
```

Authenticate and validate the sealed file with
`python3 -B scripts/release/private-beta-inputs.py approve-external < test-presets.sealed`.
Record the emitted SHA-256 in `scripts/release/ios-test-presets.sha256` through
source review. Copy the same sealed bytes to `test-presets.sealed` in the
owner-only private-access directory on each applicable signing runner. An
independent reseal changes the digest and is rejected.

The release operator approves that digest separately for Alpha
(`AEGIS_IOS_ALPHA_PRESET_CATALOGUE_SHA256`) and external Beta (the `external_presets`
key in `AEGIS_IOS_BETA_APPROVED_CATALOGUES`). The separate key lets the new
approval be staged while older workflows still use `external`.
Choose `private_alpha: presets` or
`private_beta: external` for the corresponding audience. Both the signing and
upload jobs require a match to the reviewed digest and the audience's approval.
The approved input file and its connection parameters stay outside the repository.

With the install-ready catalogue loaded on Alpha or Beta, **Settings → Network
acceleration → Test nodes** opens the catalogue from an ordinary window. Testers
can import supported nodes, delete any node and restore built-in nodes. The
device-only Keychain retains imports, selection and deletions across upgrades.
Previously distributed grant-based apps still accept grants for their signed
catalogue.

For the per-device grant catalogues, each installation generates a P-256 private key in its device-only iOS Keychain. In the ordinary profile, open Settings → Usage, then share the device authorization request privately. Verify the intended tester and run the following command on the operator Mac for that exact signed catalogue. Return the encrypted response separately to the same tester. They paste it into the authorization field and restart Aegis. A managed deployment can also supply that response under `AegisBetaDeviceGrant` in the Apple managed app configuration.

```sh
"$HOME/Library/Application Support/Aegis/PrivateAccess/bin/catalogue-delivery" grant device-request.txt < external-beta.sealed > device-grant.txt
```

The response is bound to one installation and the signed resource digest. The device opens it with HPKE, authenticates the catalogue with AES-GCM and saves the validated key using `WhenUnlockedThisDeviceOnly`. Grants for a different device or catalogue fail authentication. Reissuing a catalogue creates a new delivery key.

即用内测 Alpha 和外测 Beta 使用同一份密封清单，安装后可直接使用测试节点。使用历史逐设备授权构建时，测试者在普通窗口的“设置 → 流量管理”分享本机授权请求，输入单独下发的授权码后启用配置。已发布构建保留该构建原有的目录和授权方式。

#### Recover delivery / 恢复交付

Start **Package and upload** with manual signing on upstream `main`. **Alpha**,
**Beta**, and **Release** share **恢复交付** under **iOS Delivery · Simple**.
Enter Version, Build, and the original GitHub run ID. The allocation determines
the product, signing Mac and protected input type. Subscription private Alpha
stays on its dedicated runner; preset Alpha uses the shared signing Mac.

Before enabling manual **Package and upload**, set the repository variables
`AEGIS_IOS_MANUAL_SIGNING_RUNNER_NAME` for the shared signing Mac and
`AEGIS_IOS_PRIVATE_ALPHA_RUNNER_NAME` for the dedicated private Alpha Mac.
On each named runner, keep its existing labels and add the following label
exactly once across the pool. Use the runner name as displayed in GitHub.

```bash
printf 'aegis-ios-delivery-%s\n' "$(printf '%s' "$runner_name" | shasum -a 256 | cut -c1-32)"
```

Keep the runner name, label and local storage available for outstanding
allocations when changing either repository variable. Recovery uses the
runner recorded by the original attempt.

- A terminated archive with a complete job inventory, no export and no upload can
  compete for one same-build rebuild. The source SHA/tree and inputs must match.
  The original GeoSite policy settings and the selected Firebase configuration
  are bound to the allocation.
  Fastlane stages exports inside the attempt directory so recovery can detect a
  signed or partial IPA left behind by an interrupted move.
  An unassigned Store job cancelled before any steps can qualify. GeoSite
  freshness is checked before compiling a rebuild.
  If the Store readback expires while awaiting signing approval, start recovery
  again to get a fresh Apple observation.
- A signed package can resume from its exact original IPA, dSYM and manifest.
  The Store verifies the original bytes, signature, audience and applicable
  inputs, then records the sole upload intent after the Apple availability check.
  The archive allocation binds the protected team, certificate and profile names
  before compilation, including when a later run repairs a missing seal.
  A standard delivery also requires the successful original seal and its live,
  immutable `ios-package` artifact. If that evidence is unavailable, the
  original IPA remains on the signing Mac and the upload is blocked.
- Once the intent exists, the recovery run reads Apple only. A temporarily absent
  Apple upload gets a bounded wait with the last observation in the Summary.
  A missing Apple IPA SHA-256 leaves package provenance unverified.

只供内测的构建统一使用 **Alpha**。选择 Alpha、Beta 或 Release 后，从 **Package and
upload / manual** 开始。恢复只需填写版本、build 和首次占号的 run ID。当前源码必须与
原交付完全一致才允许归档或上传。已开始上传的旧源码交付仍可只读对账。

Sealed packages are retained under
`~/.local/share/aegis-ios-manual-delivery/VERSION/BUILD/UTC-runID-ATTEMPT/package/`
on the original signing Mac. The local operator may remove private files after
verified delivery and retrieval under the host retention policy. Ordinary packages
retain the existing Actions artifact; downstream publication still requires the
original sealed artifact and successful independent Apple status evidence.

See the [delivery recovery SDD](../plans/ios-delivery-recovery-sdd/SDD.zh-CN.md).

## Full / 分阶段交付

**Full** provides the standard delivery operations and the following stages. Recovery is available in Simple. **Auto** uses **Alpha** for new packages and the receipt's profile for existing packages.

**Full** 提供日常交付和下列阶段。恢复入口在 Simple 中。**Auto** 为新包选择 **Alpha**，为已有包沿用凭据记录的包型。

| Operation | English | 中文 |
| --- | --- | --- |
| **Draft** | Use **Version**, **Build** and **Product** that match an existing `candidate/ios/<version>-<profile>.<build>` tag on current `main`. Pushing the tag also triggers packaging and private Draft creation. | 填写与当前 `main` 上已有 `candidate/ios/<version>-<profile>.<build>` 标签匹配的 **Version**、**Build** 和 **Product**。推送该标签也会触发打包并创建私有草稿。 |
| **Upload** | Upload an existing signed package using its **Delivery receipt**. | 用 **Delivery receipt** 上传旧流程或单独 Package 生成的签名包。已占号的手动 Package and upload 中断时使用 **恢复交付**。 |
| **Wait** with a receipt | Track processing using the package's pinned **Delivery receipt**. | 用 **Delivery receipt** 跟踪已有包的处理状态。 |
| **Metadata** or **Compliance** | Supply the **Delivery receipt** and the reviewed **Stage JSON**. | 填写 **Delivery receipt** 和已审核的 **Stage JSON**。 |
| **Distribute internal** or **Distribute external** | Supply the **Delivery receipt** and existing **Existing TestFlight groups**. External distribution requests Beta App Review and requires separate authorization. | 填写 **Delivery receipt** 和已有的 **Existing TestFlight groups**。外测分发会发起 Beta App Review，须另行授权。 |

For a new sealed package, successful **ios-package** and **seal-package** jobs establish the original package receipt even if a later job fails. Existing upload intents still require reconciliation. Legacy unsealed packages and later state receipts require their whole source run to succeed. Copy the complete **Delivery receipt**, leave **Product** on **Auto**, and leave **Version** and **Build** blank.

新封存包的 **ios-package** 和 **seal-package** 均成功后，可保留原包 **Delivery receipt**，后续作业失败时仍可核验原件。已有上传意图须先对账。旧未封存包和后续状态回执仍要求来源运行整体成功。复制完整回执，将 **Product** 保持为 **Auto**，留空 **Version** 和 **Build**。

For protected environment setup, stage JSON examples and recovery steps, see the [iOS release operations reference](ios-release.md).

受保护环境配置、阶段 JSON 示例及故障恢复步骤见 [iOS 发布操作参考](ios-release.zh-CN.md)。

## Product-owned archive, receipts and Downloads

Cloud packages use a Development-only archive job and a separate protected export job.
The settings job passes only validated team and Firebase variables from the existing
signing Environment. It checks out no product code. The archive job receives no ASC
secret and uses the existing Development identity and profiles.

Automatic archive signing uses Xcode-managed Development profiles. On a host with
dedicated manually created Development profiles, explicitly configure the owner-only
`~/.config/gcsa-aegis-signing/development-archive.json` (directory `0700`, file `0600`,
both owned by the runner account with no extended ACLs):

```json
{
  "schema": "aegis-development-signing-v1",
  "team": "YOURTEAMID",
  "certificateSha1": "UPPERCASE_SHA1_OF_DEVELOPMENT_CERTIFICATE",
  "profiles": {
    "com.gcsa.aegis": "APP_PROFILE_UUID",
    "com.gcsa.aegis.safari": "SAFARI_PROFILE_UUID",
    "com.gcsa.aegis.share": "SHARE_PROFILE_UUID"
  }
}
```

This file contains public identifiers only. The archive verifies Apple CMS trust,
Development entitlements, team, exact bundle IDs, certificate membership and expiry;
it then pins each target's profile and the Development identity. The archive transfer
records this selection and checks actual embedded profiles and signer fingerprints.
An invalid configured selection fails without falling back. With no configuration,
the existing automatic Development selection remains in use; existing path components
must be physical directories, including when a linked destination is missing. Lookup
compares full profile filenames without case assumptions, allows at most eight matching
copies across the approved directories, and rejects the first content conflict. The dedicated keychain
must be available to headless `codesign`. An optional owned `0600`
`development-keychain.password` companion in the same private configuration
directory enables activation in the actual runner session. The archive worker
finds the unique owned non-login keychain containing the pinned certificate,
rejects Distribution identities, and passes the password directly to
Security.framework. It never passes that password to a command or build phase.
Without the companion file, the existing pre-unlocked-keychain contract applies.
The dedicated Development keychain file must remain in the runner account's
`security list-keychains -d user` search list (alongside login). If only
`login.keychain-db` is listed, archive activation fails with
`Unique owned dedicated Development keychain required` even when the dedicated
database still exists under `~/Library/Keychains/`.

Before building the app, the isolated worker compiles a fixed trivial probe,
signs it with the configured Development identity and verifies the signature.
The probe's environment contains only public toolchain/home/temp settings.
Activation and probe diagnostics are retained separately from the archive;
`find-identity` success alone is not evidence that the private signing operation
works in a background runner. Direct inline Development archives use the same
preparation before isolation and the same probe inside it.

Private configuration ancestors must be owned by the runner account or root and
exclude directory mutation by other accounts, including extended ACL grants.
Writable ancestor ACL entries are accepted only when native membership lookup
identifies their principal as the runner account or root; groups and unknown principals fail closed.
Root/account-owned sticky temporary ancestors are allowed; the private signing
directory and configuration file still require their exact private modes and no ACLs.
Direct Fastlane/PoC inline Development archives apply the same explicit selection
and signed archive verification. The production transfer workflow provides the
separate archive/export jobs.

This selection changes only Development archive signing. Xcode 27.2's installed
`xcodebuild -help` explicitly supports a manually signed archive followed by automatic
distribution, including managed cloud signing certificates. Cloud export remains
`signingStyle=automatic` and imports no Distribution P12. Archive transfer v2 requires
the matching producer source and includes the Development signing evidence. The
producer job publishes the whole manifest SHA-256 separately as a job output; export
requires that pin and verifies the ZIP digest before permanently allocating the
export coordinate. The producer serializes the manifest once and binds its output
digest to those exact written bytes; import repeats the integrity checks. Relative
transfer paths are resolved once from the request repository root, and the verified
arguments pass to export without a second Ruby ZIP read.
Older source-bound transfers remain with their original implementation.

成功的打包任务独立封存。交付程序用只创建一次的轻量标签
`refs/tags/ios-delivery-records/<kind>/<allocation>` 保存 Apple 分配、原始打包任务、
产物 ID 和摘要，以及上传意图和结果。历史分支 `refs/heads/ios-delivery/` 仍参与读取。
迁移时两个引用须指向同一原始提交，有冲突即停止交付。删除旧分支前，先保护收据标签免于改写和删除，
并限制旧命名空间创建分支，让旧版写入者在导出或上传前停止。 A successful
package and seal can therefore supply the original receipt after a later job
fails. Downloaded original bytes and the exact producer are verified again.
Binary artifacts retain their 30-day limit. Missing originals or ambiguous records
require read-only reconciliation. Repository administrators retain their ability
to change Git refs. Local artifact-only manual packaging keeps its read-only
GitHub admission. New Apple uploads require Contents write for their permanent
intent, including uploads made by the local CLI.

Status and receipt-free Wait use independent read-only concurrency groups.
Signing, uploading, Draft creation and distribution share the existing mutation
queue.

Verified deliverables are also copied to
`~/Downloads/artifacts/aegis/VERSION/alpha`, `Beta`, `Release` or `Draft`.
Each filename includes its build number and content digest. Existing bytes are
checked before reuse, and different builds cannot overwrite one another.
`GCSA_DELIVERY_ROOT` overrides the catalogue root. A failed catalogue copy leaves
the verified source package available. Retry only the copy with:

```sh
python3 scripts/release/ios-publish.py --directory .artifacts/release/ios/RUN_ID --manifest-sha256 MANIFEST_SHA256
```

Use `--draft` for the Draft folder. The catalogue contains IPA, dSYM and delivery
evidence. On a self-hosted runner the default root belongs to that runner's user.
Use the same copy command on downloaded, verified original files for a local
catalogue.

## Routine execution without AI / 无 AI 日常执行

### Dedicated delivery App / 专用交付 Bot

The **iOS Delivery · Bot** controller reuses the existing Simple/Full engine. An
Admin starts it on current `main`, selecting the exact version/build, product and
operation. **Package and upload** monitors its exact producer run and then starts
read-only **Wait** for that same coordinate. **Draft** uses the existing Full route
and requires an administrator-created, source-matching candidate tag. The Bot
cannot create candidate tags, distribute to external testers, submit App Review
or publish a public GitHub Release.

Register a dedicated GitHub App with only repository **Actions: write**,
**Contents: read** and implicit **Metadata: read**. Install it on an explicitly
approved `gcsagroup` repository inventory after verifying the maintainer's actual
Admin or Owner grant for each repository. Personal account installations are
excluded. This iOS controller always limits each token to
`gcsagroup/aegis-browser`, regardless of the App's broader installation inventory.
Configure the repository variable
`AEGIS_IOS_DELIVERY_BOT` as
`{"appId":123,"slug":"your-delivery-app","actorId":456}` using the actual App ID
and numeric ID of its `your-delivery-app[bot]` user. The workflow independently
resolves those identities from GitHub; a matching display name is insufficient.
Set `AEGIS_IOS_BOT_INSTALLATION_ID` to that App's installation ID.

Create the protected `aegis-ios-bot` Environment with deployment restricted to
`main`; retain applicable approval requirements. Store the App's PEM private key
only as its Environment secret `AEGIS_IOS_BOT_PRIVATE_KEY`. Do not put Apple
credentials in that Environment. The controller requests a short-lived token
limited to the canonical repository and required permissions; the key is never
passed to delivery jobs. Signing and store jobs continue using their existing
environments and credentials.

The Bot's five permitted operations are **Package**, **Package and upload**,
**Draft**, **Status**, and **Wait**. External App clients must supply
`approved_source_sha` with the exact current main SHA to Simple/Full. Every
protected delivery job checks the Bot identity and that source again. Human
operators retain their existing Admin requirement. Coverage, validation, cleanup,
local CLI and candidate-tag pushes do not acquire Bot authorization.

The controller is never rerun to repeat mutations. Each successful dispatch is
immediately recorded in the log and Summary with its run ID, expected attempt,
approved SHA and URL; completed producer records survive later failures.
A newly dispatched run may initially return HTTP 404: the controller waits for
that exact ID with at most four delayed read retries within its existing polling
budget. Once visible, a missing run or any other read error stops monitoring.
Dispatch and upload mutations are never retried by this visibility handling.
For **Package and upload**, an overall green workflow is insufficient: the
controller verifies successful package, seal and upload jobs at the exact run,
attempt and source before recording completion or starting Wait. A skipped,
missing or unbound upload stops the controller for reconciliation. The upload
job explicitly tolerates skipped optional archive ancestors while requiring all
three direct prerequisites to succeed and refusing cancellation.
The shell adapter streams those records only to an existing, owned, non-symlink
`step_summary_*` command file beneath the runner's canonical temporary directory.
Preserve those child run URLs and the package receipt. A failed, timed-out or ambiguous dispatch/upload
requires read-only **Status**/**Wait** reconciliation with the same coordinate;
the controller does not retry writes or select a new build automatically. If main
moves, the pinned request fails closed. Installation, credentials, required
approvals and an actual App-triggered delivery are live acceptance gates; checked-in
source alone does not establish that the Bot is enabled.

专用 Bot 只负责受限触发和状态跟踪，继续使用既有签名、上传、验包与防重复机制。
管理员从当前 main 发起；打包上传成功后，自动等待同一版本/build 的 Apple 处理。
失败或结果不明时保留原始运行和回执，先查询对账。公开 Release、外测分发与正式送审
保持管理员显式操作，不能由 Bot 自动推进。

The checked-in Actions, release scripts and Fastlane lanes execute independently
of an AI assistant. Once the exact current main has passed admission and signing
materials are configured, an Admin selects **Simple → Package and upload**, fills
in **Version**, **Build** and **Product**, and keeps **cloud** as the signing mode.
The read-only precheck queries whether Apple already has that version/build.
After the Development archive and its handoff pass verification, the package job
records permanent `export-start`. Cloud export then checks capacity and exports;
a failure at that point leaves the coordinate occupied. Package verification,
sealing and upload of the original follow. If a protected Environment has approval
rules, its jobs wait for that approval.

日常发包无需 AI 参与。已通过准入的当前 main 和签名材料就绪后，管理员选择
**Simple → Package and upload**，填写版本、build 和包型，沿用 **cloud**。
只读预检查询 Apple 是否已有该版本/build。Development 归档和交接文件验证通过后，
打包作业写入永久 `export-start`，随后云导出检查容量并导出；此时失败仍保留占号。
后续验包、封存并上传原件。如受保护环境配置了审批，相关作业会等待批准。

Use **Status** or **Wait** for the same version/build to read Apple's processing
result. A timeout or uncertain transport result requires query and reconciliation;
it does not authorize another upload. Certificate renewal, permission changes and
source review are separate maintenance work. The package job currently runs on
self-hosted macOS and attempts to copy verified deliverables to that account's
Downloads catalogue, or the configured `GCSA_DELIVERY_ROOT`. Check the target for
the required files first. If the copy is missing, download and verify the retained
original artifact, then run the copy command above with its independently retained
manifest digest on the machine that needs the catalogue.

上传后用相同版本/build 的 **Status** 或 **Wait** 回读 Apple 处理结果；超时或运输结果
不明时先查询对账。证书续期、权限变更和源码审查另行处理。当前打包使用 self-hosted
macOS，自动尝试复制到该运行账号的 Downloads 或配置的 `GCSA_DELIVERY_ROOT`。
先核对目标所需文件；缺少副本时，再下载并验证原始 artifact，使用独立保留的 manifest
摘要，在需要归档的机器上运行上述复制命令。

### Manual signing keychain / 手动签名钥匙串

The temporary signing keychain is added alongside the runner user's existing
search entries, preserving installed Apple intermediate certificates. Setup
verifies the configured signer with the local code-signing trust policy before
packaging. Cleanup deletes the task keychain and retains existing or concurrently
added entries; it does not restore an old global search-list snapshot.

临时签名钥匙串保留原有搜索项；证书链验证失败会在打包和永久占号之前停止。
清理仅删除本任务的钥匙串，不覆盖其他作业更新后的搜索列表。
