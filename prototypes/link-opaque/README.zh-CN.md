# Aegis Link 与浏览器 OPAQUE 登录

## Aegis Link 门户登录、同步与恢复

适用范围为启用原生密码库的 Windows x64 版本，服务端须完成至第 34 号的数据库迁移。普通门户继续提供账号密码登录。网站密码同步默认关闭，按门户、账号和本机浏览器资料分别授权。

握手参考 [RFC 9807](https://www.rfc-editor.org/rfc/rfc9807.html)。设备签名和密钥封装属于应用层协议，上线前需独立安全审查。

1. 点击浏览器头像，在 Aegis Link 门户登录卡片输入一次邮箱和密码。浏览器完成账号证明，核对 Cookie 所属用户与 CSRF，并完成独立的密码库握手。关闭时仅按本机设备和本次登录加密封装库域导出值，在 Aegis Link 暂存至会话过期，不申请读写授权或返回密码库主密钥封装。新设备可直接登录，旧设备无需在线。两台设备同时首次登录发生候选注册冲突，或预备时遇到短暂网络故障，浏览器在同一次登录中最多重新发起一次预备证明，不重放原挑战或正式建库提交。只有新注册后尚未升级的账号会经固定 HTTPS 接口完成一次原密码校验，成功升级后本机拒绝回退。
   - 首次在浏览器确认保存或更新符合条件的 HTTPS 网站密码时，可选择「仅保存在本机」或「开启同步」。取消或关闭后不再重复询问。未登录时只引导前往设置，不把本次凭据带过登录边界。
   - 在「设置 › 账号与同步 › 同步密码」也可开启。原生窗口直接确认开启，浏览器不保存 Aegis Link 账号口令，也不要求重复输入。浏览器复核当前账号和会话，设备证明及主密钥证明均通过后才开启。设置中开启只同步之后确认保存或更新的密码，不会扫描已有密码。
   - 关闭会撤销当前资料的同步和云端填充能力，不影响本机密码，已同步的密文和其他设备的开关不变。升级前已有的设备记录不能代替用户同意。
2. 开启同步后自动登记设备恢复密文，不弹出密钥。系统只在原资料保护设备种子。需要离线备份时，在 Aegis Link 用户中心的「账号安全 › 密码同步」选择「备份密钥」。专用端口限固定 HTTPS 顶层页面 `/profile/password-sync`，只有前台用户操作可请求打开原生窗口。浏览器独立核对门户会话与本机绑定，网页只收到窗口关闭或不可用状态。原生窗口生成独立随机密钥，完整回输确认后才生效，取消或输错不会替换旧备份。旧版用户请先在原资料中用新版同步一次。
3. 主密钥按用途派生独立的签名及条目密钥。口令、离线备份、设备恢复与登录会话各有独立封装，采用 HKDF-SHA256、独立盐和 AES-256-GCM。提交前本地回读封装。正常改密时，`src/native/rotate.rs` 先用旧密码解封并证明持有主密钥，再分别注册和试登录账号与密码库。仅密码库域的导出值用于新密码封装。两份记录和新封装在 Aegis Link 同一事务中切换，旧会话作废。原恢复码和网站条目不变。邮件重置撤销旧会话。原设备新登录在验证新口令、设备签名和原库主密钥后自动更换口令封装。
4. `Unlocked` 只在当前绑定的原生会话内存中保留。宿主在切号、锁定、退出或超时时必须销毁该对象。网络错误不得复用挑战。新设备按随机 ID 读取分页目录，获取单条后再校验版本与认证标签。设备撤销只阻止后续服务端访问。

Chromium 覆盖层位于 `apps/browser/overlay/chrome/browser/ui/webui/aegis`。`link_vault_account.cc` 只发送固定的登录请求。`link_vault_device.cc` 使用系统加密服务封存设备种子，按门户、Profile 和用户隔离，密文损坏时拒绝重建。设备种子无需人机验证，单独不能解密密码库。

## Windows 分支包连接正式 Aegis Link

Windows 正式包和登录验收沿用 GitHub Actions 仓库变量 `AEGIS_LINK_PRODUCTION_PORTAL`。CI 将 `${{ vars.AEGIS_LINK_PRODUCTION_PORTAL }}` 注入同名环境变量。本机可用已登录且有仓库变量读取权限的 GitHub CLI 在同一 PowerShell 会话中执行以下命令。

```powershell
# 每次构建前重新读取，避免复用上一次的门户。
$env:AEGIS_LINK_PRODUCTION_PORTAL = $null
$env:AEGIS_LINK_PRODUCTION_PORTAL = gh variable get AEGIS_LINK_PRODUCTION_PORTAL --repo gcsagroup/aegis-browser
if ($LASTEXITCODE -ne 0 -or !$env:AEGIS_LINK_PRODUCTION_PORTAL) { throw '读取正式门户失败' }
./Start-Aegis.ps1 -ProductionVaultPackage
```

只有 HTTPS 域名来源可以通过预检。GN 会在每次正式打包时重新读取该变量，生成浏览器内置的门户地址。开发包和本机密码库验收包仍使用各自的回环地址。产物位于 Chromium 源码树的 `out/AegisRelease/mini_installer.exe`。它与开发构建共用增量目录，切换模式前应另存产物并记录摘要。测试包不会自动安装、签名或合并分支。勿用开发入口的证书例外或旧资料测试正式站。

正式门户须先更新 API 和网页。可对解包后的 `chrome.exe` 运行 `bridge/tests/windows_vault_smoke.ps1 -Chrome <路径> -ProductionPortal -Only signin`，只核对仓库变量指定的来源及邮箱表单，不提交账号。该检查不证明门户已支持密码同步。服务端对未升级账号明确下发 `account_only: true` 时只核验登录会话，不准备或开启密码库。启用迁移后再次从头像正常登录才会完成升级。已升级账号不接受旧密码路径，协议错误不会触发重试。

## Windows 开发库双资料联调

本机开发门户和 HTTPS 入口共享现有的 `aegis_development` 数据库、Redis 及身份服务。保持普通门户 `http://127.0.0.1:5276` 与后台 `http://127.0.0.1:5277`。独立验收包通过 `https://localhost:15276` 使用浏览器解锁通道。Windows 和 Android 开发包则使用[同一局域网 HTTPS 入口](../../docs/acceptance/android-link-sync.zh-CN.md)。开发库里的账号和网站条目会持久保存。

1. 在 Aegis Link 默认开发目录完成数据库迁移并停止门户。只在从未开通过的空密码库上运行一次 `./scripts/enable-dev-vault.ps1`。已有 OPAQUE 配置的环境必须保留原来的密钥，不得按新库处理。开通工具只创建新文件，不修改数据库。门户首次启动时登记密钥摘要。
2. 在 Aegis Link 仓库运行 `./start-dev.ps1 -Site portal`。启动器构建独立的 HTTPS 门户并同时启动普通开发前端。更改门户资源后重启门户以更新 HTTPS 页。普通配置文件只引用独立的账号和密码库密钥路径，密钥文件及站点证书不得提交。
3. 使用 Aegis Browser 仓库的 `./Start-Aegis.ps1 -VaultPackage` 构建本机密码库版本。在 PowerShell 7.4 及以上版本、支持 `node:sqlite` 的 Node 环境中运行 `./Start-Aegis.ps1 -LinkDevices`。也可通过 `-BrowserDirectory` 指定已验证的 Windows 开发包中含 chrome.exe 的 Chrome-bin 路径，通过 `-LinkDirectory` 指定 Aegis Link 仓库。普通 HTTP 构建会被拒绝。
4. 两个窗口均使用新建的独立开发资料，不继承原浏览器的 Cookie 和本地密码。先从 A 的头像登录 Aegis Link，确认「同步密码」默认关闭。在 `https://fill.example.test:15277/` 使用虚构的网站账号，点提交后在浏览器确认保存，点击「开启同步」，确认不再弹出密钥。等同步完成后再从 B 的头像登录同一个 Aegis Link 账号，在 B 的「账号与同步」中单独开启「同步密码」。若 B 已提前开启，在可见的测试页等待一次后台刷新，正常网络下约 30 秒。
5. 在 B 打开相同的测试页。只有一个匹配账号时应直接显示两个字段的自动填充提示，多个账号使用原生选择器。无需打开密码库菜单，也无需提交。表单不收集输入，网站密码不传给 Aegis Link 门户。

测试域名只在两个开发浏览器进程内解析到本机，不修改系统 DNS。两个专用叶证书只用于新建资料，30 天有效，禁止信任到系统或已有个人资料。过期时保留账号和密码库密钥，停服后将 `browser-https/sites` 旧目录移至受限存档，再用 `go run ./cmd/aegis-dev-https <新的绝对目录>` 在原路径生成站点证书。重启后重新启动两份新资料。临时验收命令 `vault-lab.ps1` 与此入口占用相同端口，不得同时运行。生产部署不使用本机开通脚本、开发域名和证书。

## Windows x64 原生入口

点击浏览器头像登录，在原版 Aegis Link 门户分步输入邮箱和密码。页面能接触用户输入的账号密码，不能读取密码库主密钥、恢复密钥和已保存的网站密码。开启同步后，浏览器在本次会话中自动验证条目并每 30 秒刷新，不向门户暴露网站凭据或密钥。登录后进入“密码和自动填充 → Aegis Link 密码库”可以使用当前网站填充和正常改密。备份和恢复入口在 Aegis Link 用户中心的「账号安全 › 密码同步」。重启同一浏览器资料时，如同步已开启且登录仍有效，会自动验证本机密钥并同步。锁屏、睡眠、退出或切号会清除内存中的密钥。退出、撤销、改密、重置及会话失效后不能沿用旧封装。旧版登录或登录时未能完成预备证明的会话，需要先通过新版浏览器头像正常登录一次。

- 已启用同步且密码库已解锁时，对同一 HTTPS 来源和原始用户名，自动填充或手动输入的密码与已同步条目完全相同就不再提示保存，也不另存本机副本。密码不同才提示更新，新账号仍走原生保存流程。只有明确确认的当前条目可以同步。切号、锁屏、重新解锁或云端版本变化都会使旧的更新授权失效。
- 自动填充仅针对可见 HTTPS 主文档中的唯一同源登录表单。按协议、主机、端口及原始用户名合并本机与 Aegis Link 候选，区分大小写，同名沿用本机记录。原生选择器列出不同账号，云端候选只携带用户名，选中后再授权读取该条密码。仅有一个云端账号且本机无匹配时可按原生策略自动填充。不自动提交，不将云端条目导入本机密码存储。
- 已开库用户选择“修改 Aegis Link 密码”。若最后请求中断，应重新登录确认结果，禁止自动重试提交。未开库用户继续在网页改密。邮箱重置后在原设备从头像用新密码登录。原资料已开启同步且登记未撤销时，自动恢复原库。新设备可在用户中心选择「使用密钥」，用有效的离线备份恢复。两种方式都无法使用时才选择「高级选项 › 重新建立密码库」，确认后原库不再可访问，新库不导入本机密码。

**构建和验收**　先准备 Windows x64 的 Chromium 开发树、配套 Rust 与 Clang 工具链，以及 Cargo 锁文件指定的离线依赖。从仓库根目录执行以下命令。启动器按 `apps/browser/patches/series` 同步补丁，执行 GN 检查后构建 `chrome` 和 `mini_installer`，不会自动安装或打开已有资料。

```powershell
# 仅生成连接 https://localhost:15276 的隔离验收包，禁止发布。
./Start-Aegis.ps1 -VaultPackage -Jobs 8
```

验收包复用 `out/AegisRelease`。正在使用该目录的开发浏览器会占用 `chrome.dll`，请在空闲的构建目录运行。普通开发启动器下次运行时会恢复原开发参数。存在 `.artifacts/browser-preview/AegisLink` 时，复用其中的核心和许可证，沿用 `windows_link_core.sha256` 的逐文件校验。缺失、残缺或摘要异常的文件不能打包。GN 使用同一套 Chromium Rust 编译器、标准库和 Clang 内建函数库，避免在浏览器内混用 Rust 运行时。独立 Cargo 生成的静态库不能直接替换 GN 输出。

**隔离回归**　先核对安装包中的 `chrome.packed.7z` 和 `setup.ex_`，解出 `chrome.7z` 下的 `Chrome-bin`，核对浏览器和离线组件摘要。在 PowerShell 7.4 及以上的交互式 Windows 桌面运行以下命令。`$env:AEGIS_OPAQUE_CHROME` 必须指向本机验收包解出的 `chrome.exe`。脚本默认使用 `python.exe`，也可用 `-Python` 指定 Python 3 路径。

```powershell
./prototypes/link-opaque/bridge/tests/windows_vault_smoke.ps1 -Chrome $env:AEGIS_OPAQUE_CHROME
```

脚本为普通窗口、隐身窗口、账号登录和回环测试站点分别新建临时资料。账号入口核验门户邮箱页或服务不可用时的本机重试页，不提交真实账号。可使用 `-Only signin` 单独检查。普通窗口应能通过原生菜单打开未登录提示，隐身入口必须禁用。本机表单只提交空请求体，浏览器点击保存后再次访问，用户名和密码都必须进入 `:autofill` 状态。此测试不读取已保存密码，也不验证登录后的跨设备回填。

在 Chromium 源目录构建 `aegis_browser_unittests`，以 `--gtest_filter=LinkVaultTest.*:LinkVaultTransferTest.*` 运行。测试包括同源和切号检查、一次性保存确认、本地冲突与模拟锁定，不会锁定真实桌面。

实际交互需要受信任的本机 HTTPS 门户。请使用合成账号、全新资料和独立测试站点，禁止忽略证书错误。受控预发布环境的 portal 来源必须与 Aegis Link 配置相同。省略 `aegis_link_vault_root` 时不链接 Rust，保留原网页登录。

```gn
# 仅用于受控测试环境。源目录指向当前浏览器仓库内的 Rust 工作区。
aegis_link_environment = "testing"
aegis_link_portal = "https://vault.example.invalid"
aegis_link_vault_root = "D:/github/aegis-browser/prototypes/link-opaque"
```

`bridge` 是浏览器进程专用静态库。`account.rs` 处理一次账号输入，`sync.rs` 持有当前会话中的解锁能力和版本索引。将 `bridge/tests/password_signin.cc` 与同一静态库链接，以 `AEGIS_VAULT_SIGNIN_CLIENT` 指向生成文件，运行 Aegis Link 的 `TestVaultPasswordSignIn`。将 `bridge/tests/native_roundtrip.cc` 与同一库链接，用 `AEGIS_VAULT_CLIENT` 运行 `TestVaultChange`。这些测试仅走合成输入与隔离 HTTPS，不验证真实桌面点击。

```powershell
# 只构建本地原生模块和合成互通程序，不会触碰实际浏览器资料。
cargo test --locked --release --workspace --features link-vault
cargo build --locked --release --features link-vault --example vault_roundtrip
```

Aegis Link 仓库的 `docs/password-vault.md` 给出数据库与测试配置。实际双机流程见[双机验收](windows-device-acceptance.zh-CN.md)。

## 门户和浏览器专用入口

开启密码同步的版本打开 `/login/browser#aegis-sync`。`link_vault_portal.cc` 只向浏览器发起的固定 HTTPS 文档提供端口，收到前台用户提交后才启动 Rust 工作线程。`browser-sign-in.ts` 拒绝合成邀请和普通窗口消息，禁止通道失效时降级。

Aegis Link 普通登录页和 Chromium 既有的 `/login/browser#aegis-native` 登录窗口使用同一个独立 Worker。浏览器从固定门户的会话接口核验 HttpOnly Cookie。网页入口的完成片段只负责通知，不能代替认证。密码库使用独立的原生握手，不复用网页登录密钥。

从本目录运行下面的构建脚本。需要 PowerShell 7、Rust 的 `wasm32-unknown-unknown` 目标和 `wasm-bindgen-cli 0.2.130`。两个仓库在同一父目录时可用相对路径。

```powershell
# 构建独立账号协议并复制三个生成文件，供 Aegis Link 的 Vite 构建按内容指纹打包。
./build-link-account.ps1 -LinkRoot ../../../aegis-link
```

- 正式入口显式启用 `link-account`。账号服务身份为 `aegis-link/account/v1`，握手上下文为 `aegis-link/opaque-v1/p256-sha256-scrypt-15-8-1/account`。不接受下文 P0 测试身份和密钥。提供账号登录和注册试登录两种接口，WASM 不编入密码库模块。
- Aegis Link 仓库的 `internal/opaqueauth/README.md` 说明第 30 号数据库迁移、密钥文件和停迁保护。首次注册和首次升级前的兼容登录需要经 HTTPS 提交账号原密码。已迁移账号通过 OPAQUE 登录、重新验证、改密和邮件找回。用户关闭窗口或升级失败后保留有效普通会话。
- 使用本地生产构建、Chrome 独立上下文、真实 PostgreSQL 与 Redis 测试了两个入口交叉登录、迁移后原会话保留、密码变更及旧会话撤销。仍需要 Aegis Browser 安装版本的原生窗口核验、独立安全审查和上线演练。当前未开放真实账号迁移。

## 第一阶段独立互通实验

**2026-12-16，P0 的第一组实验。** [开发计划](../../docs/plans/aegis-link-opaque-password-sync.zh-CN.md)中的登录迁移与跨设备解密已在合成账号上跑通。此目录独立于 Chromium 的生产编译入口。没有改动正式登录、密码管理器、浏览器用户目录或线上数据。

### 验证了什么

| 场景 | 实际观察 | 边界 |
| --- | --- | --- |
| 旧账号在网页升级，再在原生端登录 | 原密码按原始 UTF-8 只提交一次。Aegis Link 使用现有 Argon2id 校验器，WASM 完成注册和试登录，新的原生进程用原密码登录成功 | 邮箱预查、Cookie、凭据切换由测试夹具模拟 |
| 原生端升级，再从网页登录 | 原生进程完成迁移，Chrome Worker 加载同一套 Rust 的 WASM 后用 OPAQUE 登录成功 | Chrome 运行隔离测试页，未连接已有 Vue 表单 |
| 首台设备退出，新设备解密 | 先通过账号握手，另开独立测试库。A 加密并退出，B 重新通过两次握手，在本地解开 A 的密文 | 两个独立 Windows 进程，假定设备验证已通过。没有模拟拷贝 Profile 或共享导出密钥 |
| 认证和解密拒绝路径 | 错误用途在发送库 KE3 前失败。即使 KE3 有效，服务端拒绝后也无法取得解封能力。错误密钥、跨库替换、逐字节篡改、任意截断均被拒绝 | 单条合成数据，不含同步冲突、回滚防护或真实设备撤销 |
| 无感升级故障 | 先返回原会话，后续注册、试登录失败或取消都不撤销登录。提交回执丢失会返回未知状态。已迁移、套件未知或 OPAQUE 失败均不自动发送旧密码 | 双设备竞争写入仅测试内存版本比较，未执行 PostgreSQL 事务 |

本机 Windows、Chrome 159.0.8154.107，无头浏览器新建临时上下文，资源由 Playwright 本地拦截。两次样本中，WASM 初始化 10–26 毫秒，账号登录交互 208–218 毫秒，含旧认证和后台试登录的升级交互 507–531 毫秒。Worker 结束时 WASM 线性内存为 33 MiB。交互计时包含测试管道和服务端工作，排除公网延迟。内存读数不代表浏览器进程峰值。仍需低配真机、真实页面交互和弱网测量。

### 代码与安全边界

- `src/protocol.rs` 共用 P-256、SHA-256 和 scrypt，参数 N=32768、r=8、p=1，盐为 16 字节零。参考 [RFC 9807 第 7 节](https://www.rfc-editor.org/rfc/rfc9807.html#section-7)。测试环境固定为 `link.test.invalid`。账号与库的服务身份、上下文、长期密钥和随机凭据 ID 分离。
- `src/upgrade.rs` 对一次输入产生两组独立盲化状态，常数时间比较注册与试登录导出值。`src/web.rs` 只导出账号接口。`src/vault.rs` 仅原生构建包含，使用 HKDF 分离用途、AES-256-GCM 和独立随机主密钥。P0 格式只演示一条记录和一个口令封装，不具备正式格式的完整版本绑定或恢复封装。
- Aegis Link 的 `internal/opaqueauth` 管理挑战和升级许可。`apps/portal/src/auth/opaque/login.ts` 保留旧表单一次输入，并控制后台升级。真实的旧登录仍会把原密码交给 Aegis Link 一次。后续 OPAQUE 路径只发送握手消息。JS 字符串和运行时复制无法保证彻底擦除，原型只对可控缓冲区尽力清理。
- 当前锁定 `opaque-ke 5.0.0-pre.0` 与 `crypto-bigint 0.7.12`。后者包含 [RustSec 计时问题修复](https://rustsec.org/advisories/RUSTSEC-2026-0387.html)。Rust OPAQUE 仍为预发布版本，[Go 候选库](https://github.com/bytemare/opaque)也声明尚未接受独立审计。测试通过不构成上线安全结论。

### 在 Windows 复现

需要当前两个仓库、Rust 与 `wasm32-unknown-unknown` 目标、匹配锁文件的 `wasm-bindgen-cli 0.2.130`、Aegis Link 的 Go 工具链和 Node 26。Chrome 测试还需 Aegis Link 的 `tests/browser` 依赖和本机 Chrome。只指定可信本地路径，测试会启动相应可执行文件。

```powershell
# 在本目录构建测试程序和网页模块，产物不提交、不打包进浏览器。
cargo build --locked --release --example interop
cargo build --locked --release --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir pkg target/wasm32-unknown-unknown/release/aegis_link_opaque.wasm
cargo test --locked --release

# 在同一终端切换到 Aegis Link。假定两个仓库位于同级目录。
$env:AEGIS_OPAQUE_CLIENT_DIR = (Get-Location).Path
Set-Location -LiteralPath ../../../aegis-link
node --test tests/opaque/login.test.mjs
go test -run '^TestOpaqueVectors$' github.com/bytemare/opaque/tests
go test -count=1 -v ./internal/opaqueauth

# 另用真实 Chrome Worker 验证浏览器环境，不连接线上 Aegis Link。
$env:AEGIS_OPAQUE_CHROME = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
go test -count=1 -v -run '^TestClientInterop$' ./internal/opaqueauth
```

Go 候选库自带的 6 组向量已通过，项目互通使用实际 scrypt。尚需单独对照 RFC 附录 C 完成双方全套向量复核，继续验证改密与恢复、设备二次验证、原生凭据输入和 Cookie 衔接、Profile 隔离和密钥轮换。禁止在这些工作和安全审查完成前接入真实账号或自动上传本机密码。

### Windows 和模拟器互通验收

用 Windows 和 Android 各自的 C++ 工具链将 `bridge/tests/password_signin.cc` 与该端实际构建的原生密码库链接，安卓程序在指定模拟器的 `/data/local/tmp/aegis-vault-check` 运行。用 `go build bridge/tests/cross_device.go` 生成协调程序。仅使用隔离的 PostgreSQL 测试库和 Redis，不连接已有账号或个人密码库。

将 `AEGIS_VAULT_SIGNIN_CLIENT`、`AEGIS_TEST_WINDOWS_CLIENT`、`AEGIS_TEST_ADB` 分别设为协调程序、Windows 测试程序和 adb 的绝对路径，`AEGIS_TEST_EMULATOR` 指向目标模拟器。分别以 `AEGIS_TEST_WRITER=windows` 和 `AEGIS_TEST_WRITER=android` 在 Aegis Link 仓库执行 `go test ./internal/identity -count=1 -run '^TestVaultPasswordSignIn$/^sync$' -v`，确认两轮均实际执行。服务端测试夹具使用独立回环 TLS 和 Cookie 容器，协调程序通过管道转发协议事件，测试新增、更新、旧版本拒绝、同源匹配及会话恢复。此测试不经过浏览器界面。安装包验收还要通过局域网 HTTPS 入口分别操作保存、更新及填充。
