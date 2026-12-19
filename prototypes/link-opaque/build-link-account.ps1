# 构建供门户及浏览器专用登录窗口共同使用的账号模块。仅从锁文件构建，绝不复制原型库与原生夹具。
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$LinkRoot,
    [string]$WasmBindgen = 'wasm-bindgen'
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$auth = Join-Path (Resolve-Path -LiteralPath $LinkRoot).Path 'apps/portal/src/auth/opaque'
if (!(Test-Path -LiteralPath (Join-Path $auth 'login.ts'))) { throw '未找到 Link 账号适配器' }
if ((& $WasmBindgen --version) -ne 'wasm-bindgen 0.2.130') { throw '请使用锁定的 wasm-bindgen-cli 0.2.130' }
Push-Location $PSScriptRoot
try {
    cargo build --locked --release --features link-account --target wasm32-unknown-unknown
    & $WasmBindgen --target web --out-dir account-pkg target/wasm32-unknown-unknown/release/aegis_link_opaque.wasm
    $glue = Get-Content -Raw -LiteralPath account-pkg/aegis_link_opaque.js
    if ($glue -match 'export class (AccountRegistration|Vault|Unlock)' -or
        $glue -notmatch 'export class AccountLogin' -or $glue -notmatch 'export class AccountUpgrade') {
        throw '账号接口与预期不一致'
    }
    # 生成文件随门户打包，运行时只加载同源静态资源，不访问外部包服务器。
    $target = Join-Path $auth 'generated'
    $null = New-Item -ItemType Directory -Force -Path $target
    foreach ($file in 'aegis_link_opaque.js','aegis_link_opaque.d.ts','aegis_link_opaque_bg.wasm') {
        Copy-Item -LiteralPath (Join-Path 'account-pkg' $file) -Destination (Join-Path $target $file)
    }
    Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $target 'aegis_link_opaque_bg.wasm')
} finally {
    Pop-Location
}
