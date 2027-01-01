# Aegis Windows 原生更新

适用于启用了公钥的 Windows x64 安装版。浏览器、Updater、自检程序各用独立的应用 ID。浏览器产品版本来自 `aegis_github_update.h` 中的 `kProductVersion`，安装目录与 Chromium 二进制文件版本仍取内核版本。升级浏览器时必须提高产品版本。只有尚未注册原生服务的旧安装需要手动运行一次全量发布的新版安装程序。仅凭版本号 12.0.0.547 无法判断是否已注册。

## 关于页与进度

进入或刷新「设置 → 关于 Aegis」即自动检查。发现适用更新后由原生服务下载、校验和静默安装。页面不提供检查或重试按钮，检查失败后可刷新页面再次检查。关闭页面不会取消服务已接管的安装。安装成功且注册版本高于运行版本后才提供重启入口，不强制关闭当前会话。

卡片图标旁显示全称「Aegis Browser」。更新状态下方显示当前运行的四段产品版本，例如「版本 12.0.0.547」。第四段为构建号，与更新检查使用的版本一致。Chromium 内核版本和位数另列。短检查不闪现转圈，系统要求减少动态效果时图标保持静止。

下载百分比按下载字节计算。安装百分比使用独立的阶段权重，按解压读入量、已完成的文件事务及配置、收尾阶段推进，不能据此推算剩余时间。旧安装包未提供进度时只显示安装状态。下载到 100% 仍需校验和安装。

静默升级的 setup 仅向同一安装范围、32 位视图下已有的 `Software\AegisBrowser\Update\ClientState\{be9ee2aa-0aa9-45a5-b83b-258214a6f60c}\InstallerProgress` 写入递增的整数。此值只用于显示，不能证明升级成功。交互安装仍走独立进度通道。原生服务启动安装前清除上次输出，无法写入时仍按安装退出码和 `Clients` 下的产品版本核实结果。

## 服务边界

- POST https://browser.hostacc.com/update 负责 Omaha 4 检查和匿名结果回传。Chromium 使用 ML-DSA-44 CUP 校验检查响应。请求和响应都需保留原始字节。
- GET https://browser.hostacc.com/download 仅返回全量发布的 Windows x64 安装器。Updater 通过同域名的 `/download/<sha256>.crx` 下载，核对 SHA-256、CRX3 发行公钥和 Windows 可验证的 EXE 签名。服务端和客户端都限制应用 ID、文件名及安装参数。
- `aegis-link` 仓库的 `cmd/aegis-browser-update` 为独立进程。部署、密钥生成、离线封装和 Admin 登记步骤见该仓库 `docs/browser-update.md`。发布管理只在 Admin 开放。公网进程不应有修改发布策略的权限。

## 构建

在独立的 Chromium 输出目录使用仓库的 Windows x64 发行配置，先按原有流程准备 Aegis Link、SDK 和 GN 环境。在发行机上核对来自离线发行者的公开 `pins.json` 摘要。禁止把 CRX 私钥或 CUP 私钥放到源码、GN 参数、构建输出或浏览器中。

仓库 `apps/browser/args/aegis-windows.gn` 的 production 配置已固定使用补丁 0904 中的 `//components/update_client/aegis_release_pins.json`，与 Aegis Link 的 `internal/browserupdate/release-pins.json` 一致。更新响应和 CRX3 发布者分别使用两套信任材料，安装阶段还需通过 Windows 签名校验。配置更新公钥不会赋予 EXE 受信任的 Windows 签名。

以下命令从已重放 Aegis 补丁的 Chromium src 执行。将示例路径换为本机路径。未使用 production 配置的开发构建可通过 `AEGIS_UPDATER_PUBLIC_KEYS` 显式提供测试公钥，自动再生成 GN 文件时也要保留该变量。未配置公钥的开发构建沿用手动下载方式。启用原生更新后，验签失败时停止更新。

```powershell
# 使用 production 的 args.gn，检查随源码交付的公钥和实际生成文件。
$pins = 'components/update_client/aegis_release_pins.json'
$check = 'D:/github/aegis-browser/apps/browser/scripts/verify-windows-updater.py'
$out = 'out/AegisWindowsNative'
python $check --pins $pins
if ($LASTEXITCODE) { throw '公钥配置无效' }
buildtools/win/gn.exe gen $out
if ($LASTEXITCODE) { throw 'GN 生成失败' }
# GN 只生成构建规则，旧输出目录中的品牌头文件须先由 Ninja 刷新。
third_party/ninja/ninja.exe -C $out gen/chrome/updater/updater_branding.h
if ($LASTEXITCODE) { throw '生成更新器标识失败' }
python $check --pins $pins --out $out
if ($LASTEXITCODE) { throw '更新配置不一致' }
third_party/ninja/ninja.exe -C $out UpdaterSetup.exe qualification_app.exe aegis_update_contract.exe
if ($LASTEXITCODE) { throw '更新器构建失败' }
```

发行时按原有签名流程完成内层可执行文件和 UpdaterSetup.exe 的签名，再构建 mini_installer，确保版本目录中的 UpdaterSetup.exe 与本次发行产物一致。最终对 mini_installer.exe、独立更新器包和 qualification_app.exe 分别校验签名、版本及发行者。使用测试密钥生成的任何版本均不可投递到正式环境。自检用的 `aegis_update_contract.exe` 不随产品分发。

## 验收

在 `aegis-link` 仓库运行以下测试。该测试为每次调用临时生成密钥及模拟制品，使用 Chromium 实际序列化器和验证器，不需要安装或运行浏览器。

```powershell
# 指向上述编译的测试工具，不传递任何私钥。
$env:AEGIS_NATIVE_UPDATE_TEST = 'D:/chromium/src/out/AegisWindowsNative/aegis_update_contract.exe'
go test -run '^TestChromium$' ./internal/browserupdate
```

### 同内核升级

Aegis 产品版本可以递增而 Chromium 内核版本不变。打包会统一修改时间，两个版本的 `chrome.dll` 也可能等长。补丁 0905 要求安装器核对文件内容后才可复用原目录，差异文件交给原有替换与回滚事务处理。

补丁 0906 限定在用户级、相同内核且已有版本目录的更新中保留目录本身。逐项比对安装包指定的直接子项，使用同一份 Chromium 文件事务备份和移动变化项。目标中独立维护的 Installer 等文件仍由原步骤管理。子项被独占、目录无法枚举或替换失败时须回滚。系统级和跨内核更新沿用原先的整目录迁移流程。

补丁 0907 在用户级换版成功后复用 Chromium 的 `setup.exe --delete-old-versions`。清理进程持有安装互斥锁，等待 15 秒让旧进程退出。文件仍被占用时每隔 5 分钟重试一次，最多共尝试 3 次。另一项安装需要互斥锁时清理会让出，不会强制停止浏览器。

清理范围仅限安装目录旁 `Temp\<进程号>_<随机数>` 下单独存放的 `chrome.dll`、`old_chrome.exe` 和 `old_chrome_proxy.exe`。跳过重解析点、包含其他内容的目录和未知文件，只移除已清空的目录。清理无需新增任务或提升权限。持续被其他程序占用的备份可能留到后续清理。

可从 Chromium src 运行以下回归测试。

```powershell
# 上下两个版本内容不同但大小和时间相同，必须替换。内容完全相同时仍允许原样修复。
third_party/ninja/ninja.exe -C $out installer_util_unittests.exe
if ($LASTEXITCODE) { throw '安装器测试构建失败' }
# 使用隔离注册表检查静默升级进度、缺失注册项、回滚与交互窗口共用的权重。
third_party/ninja/ninja.exe -C $out setup_unittests.exe
if ($LASTEXITCODE) { throw '安装进度测试构建失败' }
& "$out/setup_unittests.exe" '--gtest_filter=AegisInstallProgressTest.*:AegisOverallProgressTest.*'
if ($LASTEXITCODE) { throw '安装进度检查失败' }
# 同时检查旧进程占用、解锁后的重试、无关文件和目录联接点。
& "$out/installer_util_unittests.exe" '--gtest_filter=DuplicateTreeDetectorTest.*:MoveTreeWorkItemTest.*:SelfCleaningTempDirTest.*'
if ($LASTEXITCODE) { throw '安装目录复用、事务回滚或备份清理检查失败' }
```

在隔离 Windows 机器分别验收用户级和系统级安装，检查 HKCU 或 HKLM 32 位视图下 `Software\AegisBrowser\Update\Clients\{be9ee2aa-0aa9-45a5-b83b-258214a6f60c}\pv` 为产品版本。确认浏览器安装后原生周期任务生效，关于页通过同作用域的 Mojo 接口发起前台更新，重启后版本与注册一致。模拟签名错误、受限网络、灰度未命中、暂停、升级期间退出、卸载和重装。升级后分别核对注册项、安装目录下的 `chrome.exe` 和内核子目录下的 `chrome.dll`。两份文件的 SHA-256 应与本轮实际封装的文件一致，重新启动后 `chrome://version` 须显示新产品版本。文件被占用时 Chromium 可能要求先关闭浏览器。安装未提交新版本时页面不能提示成功。不要仅凭包生成、编译成功或匿名回执判定升级验收通过。

### 后台与运行中验收

- 用户级原生任务要求该用户登录 Windows 桌面。核对任务身份、首次触发时间、重复间隔、实际运行时间和返回值。通过其他账户启动浏览器进程并不能证明测试用户已登录桌面。单独的定时器可以验证原生 `--wake` 的处理，但不能据此认定安装生成的触发器已运行。
- Chromium 159 的默认唤醒周期和实际检查间隔不同。启动后需核对 `RunPeriodicTasks` 和日志中的检查或跳过原因。默认检查间隔为 270 分钟，可能随机延长。首次安装回执和前台更新请求均不能替代定时检查记录。
- 保持旧版主进程运行，记录进程 ID、版本页、请求时间、验签、安装结果和注册项，确认没有强制退出。若出现 `new_chrome.exe`，需观察关闭、重启后的原生换版行为。核对版本页及文件摘要后再判定升级完成。各次失败测试应保留原始制品和独立回执，不得以相同版本替换线上发布包。
- 在旧进程退出前、换版后及原生清理结束后分别统计安装根目录 `Temp` 下的备份名称和大小。应在卸载、重启 Windows 或人工清理之前确认旧二进制消失，并记录清理进程与新版启动结果。
