# Windows 预览入口。默认从工作区增量编译；显式指定程序时直接运行现成预览包。
[CmdletBinding(DefaultParameterSetName = 'Source')]
param(
    [Parameter(ParameterSetName = 'Binary', Mandatory, Position = 0)]
    [ValidateNotNullOrEmpty()][string]$BrowserExecutable,
    [Parameter(ParameterSetName = 'Source')][string]$ChromiumRoot = $env:CHROMIUM_ROOT,
    [Parameter(ParameterSetName = 'Source')][ValidateRange(1, 256)][int]$Jobs = 4,
    [Parameter(ParameterSetName = 'Source')][switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    throw '此预览脚本适用于 Windows。'
}

if ($PSCmdlet.ParameterSetName -eq 'Source') {
    # 共用开发构建的源码锁、补丁同步和失败处理，只有成功的构建才能打开预览。
    & (Join-Path $PSScriptRoot 'Start-Aegis.ps1') -ChromiumRoot $ChromiumRoot -Jobs $Jobs -CheckOnly:$CheckOnly -Preview
    exit $LASTEXITCODE
}

if (-not (Test-Path -LiteralPath $BrowserExecutable -PathType Leaf)) {
    throw "找不到预览程序：$BrowserExecutable"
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
