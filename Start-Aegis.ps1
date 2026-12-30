# Windows 本地开发入口。使用已配置的 Chromium 工具链，在子进程中同步、编译并启动。
[CmdletBinding()]
param(
    [string]$ChromiumRoot = $env:CHROMIUM_ROOT,
    [switch]$CheckOnly,
    [ValidateRange(1, 256)][int]$Jobs = 4,
    [switch]$Preview,
    # 明确选择本机 HTTPS 密码库验收包。常规开发包用局域网 HTTPS，单独验收包保持回环。
    [switch]$VaultPackage,
    # 分支验收包固定连接正式 Aegis Link，仅构建，不安装、启动或复用本机测试资料。
    [switch]$ProductionVaultPackage,
    # 与现有 Link 开发库联调时，使用已编译的 HTTPS 密码库版本并打开两套全新资料。
    [switch]$LinkDevices,
    [string]$BrowserDirectory,
    [string]$LinkDirectory
)

$ErrorActionPreference = 'Stop'
if ($LinkDevices) {
    if ($Preview -or $VaultPackage -or $ProductionVaultPackage -or $CheckOnly) {throw '双资料启动不能与编译或预览参数同时使用'}
    # Windows PowerShell 5.1 在绑定默认参数时可能还没有脚本根路径，只有联调才解析相邻仓库。
    if (!$LinkDirectory) { $LinkDirectory = Join-Path (Split-Path $PSScriptRoot) 'aegis-link' }
    if (!$BrowserDirectory) {
        if (!$ChromiumRoot) { $ChromiumRoot = (Get-Content -Raw -LiteralPath "$PSScriptRoot/apps/browser/.chromium-root").Trim() }
        $BrowserDirectory = Join-Path $ChromiumRoot 'src/out/AegisRelease'
    }
    & "$PSScriptRoot/scripts/dev/start_link_devices.ps1" -BrowserDirectory $BrowserDirectory -LinkDirectory $LinkDirectory
    return
}
if ($ProductionVaultPackage -and $VaultPackage) { throw '不能同时选择本机和正式门户。' }
if ($Preview -and ($VaultPackage -or $ProductionVaultPackage)) { throw '验收包仅构建，不启动预览资料。' }
$detectedPortal = $null
if (!$VaultPackage -and !$ProductionVaultPackage -and !$env:AEGIS_LINK_DEV_PORTAL -and !$env:AEGIS_LINK_ANDROID_DEV_PORTAL) {
    # 只从本机已启动的中继确认地址，不猜测多网卡优先级。子进程结束后不改用户环境。
    $relays = @(Get-NetTCPConnection -LocalPort 5276 -State Listen -ErrorAction SilentlyContinue |
        Where-Object { $_.LocalAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' } |
        Select-Object -ExpandProperty LocalAddress -Unique)
    if ($relays.Count -ne 1) { throw '请先启动局域网开发门户，或显式设置 AEGIS_LINK_DEV_PORTAL。' }
    $detectedPortal = "https://$($relays[0]):5276"
}
if (-not $ChromiumRoot) {
    $marker = Join-Path $PSScriptRoot 'apps/browser/.chromium-root'
    if (-not (Test-Path -LiteralPath $marker -PathType Leaf)) {
        throw '请用 -ChromiumRoot 指定包含 src 的本地 Chromium 目录。'
    }
    $ChromiumRoot = (Get-Content -Raw -LiteralPath $marker).Trim()
}
$checkout = (Resolve-Path -LiteralPath $ChromiumRoot).ProviderPath
$python = Join-Path $checkout 'src/third_party/cpython3/host/bin/python.exe'
if (-not (Test-Path -LiteralPath $python -PathType Leaf)) {
    $python = (Get-Command python.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
}

# 工具链脚本会替换 PATH、TEMP 等进程变量。放在独立 PowerShell 中运行，
# 让浏览器继承构建环境，同时使调用者的终端在脚本退出后继续使用原环境。
$worker = {
    param($project, $checkout, $python, $jobs, $mode, $profileMode, $detectedPortal)
    $ErrorActionPreference = 'Stop'
    $environmentScript = Join-Path (Split-Path -Parent $checkout) 'tools/build-env.ps1'
    if (Test-Path -LiteralPath $environmentScript -PathType Leaf) { . $environmentScript }
    $env:CHROMIUM_ROOT = $checkout
    if ($detectedPortal) { $env:AEGIS_LINK_DEV_PORTAL = $detectedPortal }
    $env:DEPOT_TOOLS_WIN_TOOLCHAIN = '0'
    $env:PYTHONUTF8 = '1'
    $arguments = @('-B', (Join-Path $project 'scripts/dev/windows_browser.py'), $checkout, '--jobs', $jobs)
    if ($mode -eq 'check') { $arguments += '--check-only' }
    if ($profileMode -eq 'preview') { $arguments += '--preview' }
    if ($profileMode -in @('development','preview') -and !$env:AEGIS_LINK_DEV_CERTIFICATE) {
        $origin = if ($env:AEGIS_LINK_DEV_PORTAL) { $env:AEGIS_LINK_DEV_PORTAL } else { $env:AEGIS_LINK_ANDROID_DEV_PORTAL }
        $public = Join-Path $env:LOCALAPPDATA "AegisLinkDevelopment/$(([uri]$origin).Host)/site.der"
        if (Test-Path -LiteralPath $public -PathType Leaf) { $env:AEGIS_LINK_DEV_CERTIFICATE = $public }
    }
    if ($profileMode -in @('development','preview','vault-package', 'production-vault-package')) {
        # 构建环境会收窄 PATH，只向本次进程追加当前用户的 Rust 工具链目录。
        $cargoHome = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $env:USERPROFILE '.cargo' }
        $cargo = Join-Path $cargoHome 'bin\cargo.exe'
        if (-not (Test-Path -LiteralPath $cargo -PathType Leaf)) { throw '缺少本机 Rust 工具链' }
        $env:PATH += ';' + (Split-Path -Parent $cargo)
        if ($profileMode.EndsWith("vault-package")) { $arguments += "--$profileMode" }
    }
    & $python @arguments
    exit $LASTEXITCODE
}
$shell = if ($PSVersionTable.PSEdition -eq 'Core') {
    Join-Path $PSHOME 'pwsh.exe'
} else {
    # Windows PowerShell 5.1 会按系统代码页读取无 BOM 的本地工具链脚本，优先交给 PowerShell 7。
    $modernShell = Get-Command pwsh.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($modernShell) { $modernShell.Source } else { Join-Path $PSHOME 'powershell.exe' }
}
$mode = if ($CheckOnly) { 'check' } else { 'run' }
$profileMode = if ($ProductionVaultPackage) { 'production-vault-package' } elseif ($VaultPackage) { 'vault-package' } elseif ($Preview) { 'preview' } else { 'development' }
& $shell -NoLogo -NoProfile -NonInteractive -Command $worker -Args $PSScriptRoot,$checkout,$python,$Jobs,$mode,$profileMode,$detectedPortal
exit $LASTEXITCODE
