# Windows 预览入口。启动已有的 Aegis Browser 开发包，复用专用的预览资料目录。
[CmdletBinding()]
param(
    [string]$BrowserExecutable = $env:AEGIS_NATIVE_BROWSER_EXECUTABLE
)

$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    throw '此预览脚本适用于 Windows。'
}

# 显式选择的开发包优先，其次使用 Chromium 开发构建或本仓库的预览包。
if (-not $BrowserExecutable) {
    $checkout = $env:CHROMIUM_ROOT
    $marker = Join-Path $PSScriptRoot 'apps/browser/.chromium-root'
    if (-not $checkout -and (Test-Path -LiteralPath $marker -PathType Leaf)) {
        $checkout = (Get-Content -LiteralPath $marker -Raw).Trim()
    }
    $BrowserExecutable = if ($checkout) {
        Join-Path $checkout 'src\out\AegisRelease\chrome.exe'
    } else {
        Join-Path $PSScriptRoot '.artifacts\browser-preview\chrome.exe'
    }
}
if (-not (Test-Path -LiteralPath $BrowserExecutable -PathType Leaf)) {
    throw "找不到浏览器：$BrowserExecutable。请先构建或解压 Aegis Browser 开发包，再用 -BrowserExecutable 指定其中的 chrome.exe。"
}

$executable = (Resolve-Path -LiteralPath $BrowserExecutable).ProviderPath
$previewProfile = Join-Path $env:LOCALAPPDATA 'AegisBrowserTest\ShieldLinksPreview'
# Start-Process 会把参数合并为命令行，显式引用资料路径以支持含空格的账户目录。
Start-Process -FilePath $executable -ArgumentList @(
    ('"--user-data-dir={0}"' -f $previewProfile)
    '--no-first-run'
    '--no-default-browser-check'
    '--lang=zh-CN'
)
