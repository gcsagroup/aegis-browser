#Requires -Version 7.4
# 启动两份互相独立的 Windows 开发资料。只读取编译产物和公开叶证书，无权接触账号密钥或已保存密码。
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$BrowserDirectory,
    [Parameter(Mandatory)][string]$LinkDirectory
)
$ErrorActionPreference='Stop'
if(!$IsWindows){throw '请在 Windows 上启动开发浏览器'}
$payload=(Resolve-Path -LiteralPath $BrowserDirectory).Path
$version=(Get-Content -Raw -LiteralPath "$PSScriptRoot/../../apps/browser/CHROMIUM_VERSION").Trim()
$exe=Join-Path $payload 'chrome.exe'
$dll=Join-Path $payload 'chrome.dll'
if(!(Test-Path -LiteralPath $dll)){$dll=Join-Path $payload "$version/chrome.dll"}
if(!(Test-Path -LiteralPath $exe -PathType Leaf) -or !(Test-Path -LiteralPath $dll -PathType Leaf)){throw '找不到启用密码库的 Chromium 开发构建'}
# 检查门户编译常量，避免误开普通 HTTP 版本。来源可信性仍由开发者核验构建与发行摘要。
$js=Join-Path $PSScriptRoot 'link_vault_profiles.mjs'
$profiles=& node $js (Resolve-Path -LiteralPath $LinkDirectory).Path $dll
if($LASTEXITCODE){throw 'HTTPS 门户或浏览器预检失败，未启动'}
$devices=$profiles|ConvertFrom-Json
if ($devices.Count -ne 2 -or $devices[0] -eq $devices[1]){throw '开发资料创建失败'}
foreach($browserProfile in $devices) {
    # 使用普通窗口保留资料，不禁用 TLS、密码管理器或证书检查。自动登录必须从头像入口发起。
    # 测试表单必须与账号门户没有主域从属关系。映射只作用于这两个进程，不更改系统 DNS 或证书验证。
    $options=@("--user-data-dir=""$browserProfile""",'--no-first-run','--no-default-browser-check','--lang=zh-CN',
        '--host-resolver-rules="MAP fill.example.test 127.0.0.1"','--proxy-bypass-list=fill.example.test',
        '--disable-background-networking','--new-window','https://fill.example.test:15277/')
    $browser=Start-Process -FilePath $exe -WorkingDirectory $payload -ArgumentList $options -WindowStyle Normal -PassThru
    for($i=0;$i -lt 35;$i++){
        if($browser.WaitForExit(400)){throw '独立开发窗口提前退出'}
        $browser.Refresh()
        if($browser.MainWindowHandle -ne 0 -and $browser.MainWindowTitle -match 'Aegis Link 密码同步测试'){break}
    }
    if($browser.MainWindowTitle -notmatch 'Aegis Link 密码同步测试'){throw '新资料未到达指定 HTTPS 测试页'}
    Write-Output "开发资料 $(Split-Path -Leaf $browserProfile) 已打开，浏览器 PID $($browser.Id)"
}
