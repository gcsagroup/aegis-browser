# Windows 预览入口。默认启动仓库中的当前预览包，复用专用的预览资料目录。
[CmdletBinding()]
param(
    [string]$BrowserExecutable = (Join-Path $PSScriptRoot '.artifacts\browser-preview\chrome.exe')
)

$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    throw '此预览脚本适用于 Windows。'
}

if (-not (Test-Path -LiteralPath $BrowserExecutable -PathType Leaf)) {
    throw "找不到浏览器：$BrowserExecutable。请确认完整的预览包已解压到该程序所在的目录。"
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
