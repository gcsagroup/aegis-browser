# Aegis Android GitHub 公开发布

这套流程从已经上传过的 Android Release 包发布 GitHub tag 与 Release，不会重新打 App Bundle。入口是带管理员门禁的 `Android Delivery · Bot` 控制器。

## 上游晋升后，再在上游实测

Android 交付与公开发布实现经 fork 分支 PR 进入 `gcsagroup/aegis-browser` 的 `main`。PR 上保持无凭据合同与 Android 矩阵绿：`scripts/release/test_android*.py`、`scripts/ci/tests/android-*.test.mjs`。Play 上传、candidate Draft、公开 GitHub Release 仍只允许上游 `gcsagroup/aegis-browser` / `1348409663` 的当前 `main`。合并并配齐下方门禁之前，不要打开 `AEGIS_ANDROID_RELEASE_ENABLED` 或 `AEGIS_ANDROID_GITHUB_RELEASE_ENABLED`；真实打包、签名与分渠道上传在合并后的上游上执行。

## 固定仅打包候选

管理员在上游 **Android Delivery · Simple → Package** 填写 **Expected source SHA**，使用受保护 `main` 当前提交的完整 SHA。派发源码、准入时的分支 tip 和提交内的 versionName、versionCode 都须匹配。准入记录绑定首次运行、源码树和对应的质量及密钥扫描运行。

准入后，签名及登记可随 `main` 正常快进继续。每次都核对候选仍是受保护 `main` 的祖先、原检查仍通过、原操作者仍为管理员，且准入未超过 96 小时。若候选需撤销，将完整源码 SHA 录入当前 `main` 的 [撤销清单](../../scripts/ci/android-package-revocations.json)。新包的 versionCode 须大于已登记的包，准备上传时仍要核对 Play 侧占用。

## 操作

在 **Actions → Android Delivery · Bot** 中选择：

- 产品选 **Release**，操作 **Preview GitHub release**：只读预览即将发布的 prerelease。
- 产品选 **Release**，操作 **Publish prerelease**：创建公开 tag 与 GitHub prerelease。不会成为 Latest，也不进入 production Environment。
- 产品选 **Release**，操作 **Promote to stable**：审核后把同一条 Release 标为正式版。发起控制器的 Admin 可以批准这份精确的晋升计划。Alpha / Beta 包不会公开发布。

每次操作都会先跑 **Release Wait**（只读查询 Play `generatedApks`）。只有近期 `VALID`、且密封的 Release 包、Play draft 记录与状态证据都对齐当前 `main` 的 versionCode 才能发布。没有「仅预览」坐标。生产者必须是当前 `main`。

新公开 tag 使用 `android/vA.B.C.N-release`，例如 `android/v12.0.0.453-release`。历史发行仍用原标签，例如 `android/7.2.0.339-release.2007000339`。首次发布设 `prerelease=true`、`make_latest=false`。提升 stable 保留同一 tag，将同一条 GitHub Release 改为 `prerelease=false`，保持 `make_latest=false`。stable 预览显示精确的 GitHub Release ID，并将其绑定到审批用的 plan digest。发布器重算计划时重新查找公开 Release，更新前按审批的 ID 回读，核验公开 prerelease、tag 和资产清单。即使 tag 和所有资产一致，替换 Release 也需要重新预览和审批。仓库的 Latest 入口供桌面端更新使用。审批用的 plan digest 绑定源码 commit/tree、打包、上传和状态检查运行、两份 Actions artifact ID 与 ZIP 的 SHA-256、Play 构建身份，以及公开资产哈希。即便公开内容相同，替换过的 artifact 也要重新预览并重新审批。release identity digest 绑定不可变的包、上传运行、源码与公开资产哈希，在晋升前后保持一致。GitHub Release ID 只纳入 stable 审批计划。

公开文件只有已签名的 AAB、原生符号 zip、白名单内的公开 `android-manifest.json` 及其 SHA-256。上传证书和签名文件保存在密封包。编译作业核验 Chromium 和 V8 源码树，在本次运行的全新目录构建 `chrome_public_bundle`。Release 构建从同一目录的 `lib.unstripped` 收集原生符号。签名作业核对 base 清单、使用固定的上传证书签名并上传封存制品。

`delivery / record` 从首次尝试且成功的签包作业下载精确制品，复查 ZIP 和 AAB 摘要、原源码和作业、签名后的 base 清单以及上传证书。不可变回执写入并读回后，才尝试清理本次编译输出。登记或归属校验失败会保留输出。清理失败只发出警告。

仅打包运行已经签名并上传制品，但 `delivery / record` 失败时，用 **Re-run failed jobs** 恢复登记。登记会下载原 attempt 的制品并重新验证。如果回执已写入，登记会读回并校验既有记录后重发回执。原操作者和重试者仍需通过管理员校验，固定候选仍需具备有效准入。制品过期或记录冲突时进入对账。

完整模式根据记录中的运行、作业、制品摘要和源码树核对此次获准的 main 提交，在接触 Play 前导入并保留原始压缩包。单独运行 Upload 时，复制成功 `delivery / record` 作业中的回执。运行 **distribute** 或 **submit** 时，复制成功上传的回执，流程会核验 Play draft 的不可变结果和该次运行中成功的 store 作业。写入 Play edit 前复核当前 main。公开 Release 核验支持分次执行打包与上传。候选 Draft 每次写入资产前复核 tag 和草稿状态，最后下载并计算全部资产的摘要。

每次新打包都要求应用的 versionCode 尚未被占用。按 versionCode 建立的收据写入 `refs/tags/android-delivery-records/`。历史 `refs/heads/android-delivery-v2/` 收据仍计入版本递增与重复上传检查；原 `android-delivery/` 命名空间必须为空。如果已有旧记录，先核对这些版本号的保留状态。

简单模式对 Release 的 **打包并上传** 只把 AAB 传到 Play `internal` 轨道，状态为 `draft`，不会 rollout production。Alpha 只走 `internal`。Beta 可用 `internal` 或 `beta`。production 的 `completed` 只允许完整模式里显式的 **submit**，且必须在 Play 已报告 `VALID` 之后。

## 仓库配置要求

除非 `AEGIS_ANDROID_RELEASE_ENABLED`，以及公开发布所需的 `AEGIS_ANDROID_GITHUB_RELEASE_ENABLED`，取值恰好为 `true`，否则工作流保持关闭。在 `gcsagroup/aegis-browser` 配好下列门禁之前不要打开。这次源码改动本身不创建 ruleset、Environment、变量、tag 或 Release，也不发布任何包。

1. 按 [`.github/android-public-release-tag-ruleset.json`](../../.github/android-public-release-tag-ruleset.json) 创建生效中的 tag ruleset。旁路只保留 Admin。保护 tag 的 update 与 deletion。创建创建保持开放，以便 job 作用域的 Actions token 能新建 tag。include 为 `refs/tags/android/*`，不覆盖 `candidate/android/*`。
2. 创建 Environment `aegis-android-github-production`。要求一名或多名命名的 User 审核人；关闭 **Prevent self-review**，以便发起的 Admin 可以批准；关闭 **Allow administrators to bypass configured protection rules**；部署限制在受保护分支。prerelease 发布不进入该 Environment。
3. 将 `AEGIS_ANDROID_GITHUB_RELEASE_ADMIN_IDS` 设为晋升审核人的逗号分隔数字 ID。当前 Environment 审核人与批准人都必须仍是仓库 Admin，且在该列表中。发起的 Admin 可以是批准人。
4. 设置 `AEGIS_ANDROID_DELIVERY_BOT` 为固定 App `{actorId, appId, slug}`，以及 `AEGIS_ANDROID_BOT_INSTALLATION_ID` 和密钥 `AEGIS_ANDROID_BOT_PRIVATE_KEY`。安装令牌仅限 Actions write 与 contents read。为控制器创建 Environment `aegis-android-bot`。不要把 GitHub App 权限扩到 dispatch 以外。
5. 保留既有 Play 相关 Environment：打包用 `aegis-release-android`，draft 上传与状态用 `aegis-play`，以及 `aegis-android-distribute`、`aegis-android-submit`，candidate-tag draft 用 `aegis-android-draft`。在 `AEGIS_ANDROID_RELEASE_RUNNERS_READY` 恰好为 `true` 之前，runner 保持关闭。
6. 将 `AEGIS_ANDROID_RELEASE_RUNNER_NAME` 设为专用构建 runner 的注册名，并为它添加 `aegis-android-host-<runner-name>` 标签。名称由小写字母、数字和连字符组成，以字母或数字开头。

只有生成新包的 `package`、`package-upload` 和 `draft` 使用专用构建机。未启用 `AEGIS_ANDROID_RELEASE_RUNNERS_READY`、未配置构建机名或 `AEGIS_ANDROID_RUNNER_ARCH`，或选择 ARM64 但未显式允许 `AEGIS_ANDROID_EXPERIMENTAL_ARM64=true` 时，托管准入步骤会说明跳过原因，后续编译、签名、制品记录和关联上传均不执行。配置错误及签名隔离校验失败仍阻断交付。状态查询和处理已有凭据无需编译机。必须以实际交付任务和制品凭据判定打包结果，Bot 仍核对必需任务。

### Alpha 仅打包，由运维在 VM 内签名

1. 用宿主现有的 `quinn` 管理独立 Linux ARM64 VM。宿主侧保护 VM 磁盘与启动配置，普通 CI 进程和编译 VM 均无权修改。签名 VM 仅挂载下文第 2 步的只读 virtiofs 交接目录。VM 内使用无管理权限的 `quinn`、私有工具和上传密钥，先完成临时密钥小包演练，再移除编译机对真实密钥的访问。此模式无需把签名 VM 注册到 GitHub。
2. 在仓库配置已有的编译 runner 参数及 `AEGIS_ANDROID_HANDOFF_ROOT`。选择 **Android Delivery · Simple → 仅打包 / Package → Alpha**，填写版本、build、完整 **Expected source SHA**，选择 **Signing route → operator-vm**。Actions 将未签名 AAB 保存在编译侧交接目录；成功的 `delivery / vm-handoff` 为该 versionCode 创建一次性占用记录，并将其摘要保存在该 run 的 Actions 制品中。直到 VM 封存完成，状态均为待签名。
3. 在 VM 的私有干净 checkout 中检出操作员核准的同一 SHA。配置 `AEGIS_ANDROID_HANDOFF_ROOT`、`AEGIS_ANDROID_RELEASE_RUNNER_NAME`、`AEGIS_ANDROID_SIGNER_BUNDLETOOL_SHA256`、`AEGIS_ANDROID_KEYSTORE`、`AEGIS_ANDROID_KEY_ALIAS`、`AEGIS_ANDROID_CERT_SHA256`，以及仅对本仓库有 Actions、Contents、Variables 和成员准入查询读取能力的 `GH_TOKEN`。按下节在 VM 本机安装工具。在 VM 终端执行 `python3 scripts/release/android-vm-package.py seal --run-id RUN_ID`，交互输入密钥口令。VM 将 GitHub 首次运行、编译 runner、交接回执和私有副本的 SHA-256 逐一匹配，签名前和封存前复核原管理员、源码树、质量门禁、撤销及 96 小时时限。
4. 验收 `/home/quinn/sealed-alpha/<versionCode>/package.zip` 和 `receipt.json`。原子发布前会重新打开 ZIP、验证其中 AAB 的全部载荷签名、证书指纹、包名、版本及 debuggable 标志。备份这两个文件到受控存储并核对回执中的包摘要，再清理该 run 的编译和交接目录。保护此唯一签名 VM 的持久磁盘。并发调用串行化，同一次 run 重试会复核已封存字节。输入损坏或签名中断时保留原交接；已占用的 build 不得跨 run 复用。准入过期、来源撤销、运行重跑或交接证据不完整时，核对记录，使用新 build 重新准入。此回执仅用于本地 Alpha 包，Play 和 Tag Release 单独办理。

### 独立 CI 签名 VM

选择 **Signing route → actions** 并显式填写 **Expected source SHA** 时需要独立的 ARM64 Linux 签名 VM。Mac mini 由现有的 `quinn` 登录管理。VM 的启动程序、配置、磁盘和管理凭据由宿主管理员保护，放在普通 CI 进程和编译 VM 无权访问的宿主路径下。VM 内的 runner 使用无管理权限的 `quinn`，私有工作区和工具缓存位于模式为 0700 的 `/home/quinn`，使用 VM 本机根文件系统。

1. 由组织管理员创建专用 runner group，只允许 `gcsagroup/aegis-browser` 和 `gcsagroup/aegis-browser/.github/workflows/android-delivery-backend.yml@refs/heads/main`。为该公开仓库启用 group 的访问权限，核对工作流限制已经生效后再注册 VM runner。添加 `aegis-android-signer` 和 `aegis-android-signer-host-<runner-name>`，设置 `AEGIS_ANDROID_SIGNER_RUNNER_NAME` 和 `AEGIS_ANDROID_SIGNER_RUNNER_GROUP`。组名使用小写字母、数字或连字符。编译与签名的 runner ID 必须不同。
2. 在宿主使用管理员持有的物理路径作为专用交接目录，通过目录组权限让编译 runner 写入。父路径应由管理员控制，避免被其它宿主 CI 进程替换。把该目录作为编译 VM 的可写 virtiofs 挂载，以及签名 VM 唯一的宿主共享，由虚拟机的宿主配置将后者限制为只读。两个 VM 都以 `AEGIS_ANDROID_HANDOFF_ROOT` 指定的 `/Volumes/CI/<目录名>` 为挂载点。签名 VM 的该挂载带 `ro,nodev,nosuid,noexec`。验收时用真实编译 runner 写入 0640 文件，从签名 VM 读取并复算 SHA-256，验证写回会失败，再核对宿主普通 CI 和编译 VM 都无法访问签名 VM 的私有状态。交接只包含未签名 AAB 和适用的符号。
3. 在签名 VM 准备 Python、Node、Java、jarsigner、GitHub CLI 和 util-linux。将可信 bundletool 安装到 `/home/quinn/tools/bundletool.jar`，把已核验的 SHA-256 设为 `AEGIS_ANDROID_SIGNER_BUNDLETOOL_SHA256`。签名和登记作业使用该私有副本。先用测试密钥走一遍签名、验签和只读交接，再准备真实上传密钥。
4. 将上传 keystore 放在签名 VM 内的私有目录，权限为 0600。将 `AEGIS_ANDROID_KEYSTORE` 指向该文件，沿用 `aegis-release-android` 中的密码和已批准的证书指纹。核验迁移后的证书，并撤出编译账号可读取的旧 keystore，再开放真实签包。

签名作业将交接文件复制到私有工作区并复算摘要，再调用上传密钥。封存清单保存两个 runner ID、Chromium/V8 树和未签名输入的摘要。回执登记成功后由编译 runner 回收构建和交接目录。

晋升审批作业使用受保护 Environment，且没有仓库写 token。只有该作业成功后，发布者才进入队列 `android-public-release-<repository>`。prerelease 发布跳过审批作业，直接进入同一队列。Environment 审批评论必须恰好是晋升预览摘要里的 `publish <plan SHA-256>`。批准后会重算 plan，摘要必须一致。

## 安全与恢复

发布工作流只接受规范 `main` 上、attempt 为 1 的 App 派发。预览不进发布队列。控制器把子 run ID 与精确输入记入 `android-github-release-dispatch-<run>-1`，子流程先核对这份回执再继续。prerelease 作业在创建带注解的 tag 与公开 prerelease 之前，会核验 package artifact、manifest、Play draft 的 intent/result、新鲜的 Release Wait，以及 tag ruleset。晋升核验同样字节与部署批准，然后清除 prerelease 标志，继续保留桌面端的 Latest 入口。不会创建第二个 tag。

资产先上传到 draft。发布者在公开 Release 前会重新读取每一份资产摘要。仅当注解、identity digest、元数据与 SHA-256 都匹配时，才复用已有 tag 或 Release。若 GitHub 或 Play 的变更响应含糊，保留 run URL，先通过读回对账，再发起下一次变更。

Android 从 `apps/browser/args/android-delivery-version.json` 读取四段产品版本 `A.B.C.N`，包内 `versionName` 保留四段，兼容已安装的更新器。`versionCode` 为 `2008000000 + (A−12)×1000000 + B×100000 + C×10000 + N`。A 取 12 至 99，B 和 C 各取 0 至 9，构建号 N 取 1 至 9999。首个版本 `12.0.0.453` 对应 `2008000453`，界面显示 `Ver 12.0 (453)`。同一版本递增构建号，前面三段升版后从 1 开始。发版前须核验 Play 已用安装码。新标签采用 `android/vA.B.C.N-<channel>`，候选标签加 `candidate/`。旧标签及回执沿用历史格式。

英文说明见 [android-github-public-releases.md](android-github-public-releases.md)。

Full 模式下，`distribute` 会在写入前读取测试轨道。传入合法的 `userFraction` 时，会保留现有已完成的发布，仅对本次上传的版本按比例分发。省略 `userFraction` 时，会完成分发，并在已完成的发布中保留现有 versionCode。若有其他版本的草稿或进行中的分发，需要先核对处理。
