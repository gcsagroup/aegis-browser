#Requires -Version 7.4
# Windows 实机验收包的入口。默认只检查本地环境；必须手工选择 Launch 并核对本次批次，
# 才用临时资料启动浏览器。脚本不请求口令、PIN 或恢复码，不触发锁屏或系统设置变更。
[CmdletBinding()]
param(
    [switch]$Launch,
    [ValidatePattern('^aegis-vault-lab-v2-[0-9a-f]{32}$')][string]$ExpectedRun
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) {throw '此验收包只支持 Windows'}
$payload = Join-Path $PSScriptRoot 'Chrome-bin'
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'manifest.json') -Raw | ConvertFrom-Json

# 使用独立渠道提供的 ZIP 摘要验证来源后，再在解包目录核对清单。
# 只枚举固定目录里的常规文件，不允许清单指定绝对路径、额外 DLL 或重解析点。
function Test-VaultFiles {
    $dir = Get-Item -LiteralPath $payload
    if (!$dir.PSIsContainer -or $dir.LinkType) {return $false}
    $files = @{}
    foreach ($item in Get-ChildItem -LiteralPath $dir.FullName -Recurse -Force) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {return $false}
        if ($item.PSIsContainer) {continue}
        $relative = [IO.Path]::GetRelativePath($dir.FullName,$item.FullName).Replace('\','/')
        $files[$relative] = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash
    }
    if (!$files['chrome.exe'] -or !$files["$($manifest.version)/chrome.dll"] -or
        $files.Count -ne $manifest.files.Count) {return $false}
    foreach ($entry in $manifest.files) {
        if (!$files.ContainsKey($entry.name) -or $files[$entry.name] -ne $entry.sha256) {return $false}
        $files.Remove($entry.name)
    }
    return $files.Count -eq 0
}

# 使用系统正常的证书链及主机名验证。禁用跳转和代理，避免误访其他登录入口。
function Get-VaultLab {
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect = $false
    $handler.UseProxy = $false
    $handler.UseCookies = $false
    $client = [Net.Http.HttpClient]::new($handler)
    $client.Timeout = [TimeSpan]::FromSeconds(5)
    $client.MaxResponseContentBufferSize = 8192
    try {
        $marker = '/.well-known/aegis-vault-lab'
        $primary = $client.GetStringAsync("https://localhost:15276$marker").GetAwaiter().GetResult()
        $site = $client.GetStringAsync("https://127.0.0.1:15277$marker").GetAwaiter().GetResult()
        if ($primary -cnotmatch '^aegis-vault-lab-v2-[0-9a-f]{32}$' -or $site -cne $primary) {return 'WrongRun'}
        return $primary
    } catch {return 'NotReachableOrUntrusted'} finally {$client.Dispose()}
}

# v3 对应 Link 门户分步登录，拒绝把旧验收包误报为新流程可用。
if ($manifest.format -ne 3) {throw '验收包版本不支持本次登录流程'}
if (!(Test-VaultFiles)) {throw '验收文件缺失、夹带其他文件或与摘要不符，拒绝启动'}
# 验收环境仅要求交互桌面和可信 TLS，同批次的两个独立 HTTPS 来源必须均可达。
$run = Get-VaultLab
$ready = [Environment]::UserInteractive -and $run -cmatch '^aegis-vault-lab-v2-[0-9a-f]{32}$'
[pscustomobject]@{ Version=$manifest.version; Files=$manifest.files.Count
    Interactive=[Environment]::UserInteractive; HTTPS=$run; Ready=$ready }
if (!$Launch) {return}
if (!$ready -or $run -cne $ExpectedRun) {throw '环境未就绪或批次不符，未启动浏览器'}

# 一台设备一份全新资料，登录须从浏览器的账号入口发起。仅主动选择 Launch 才显示交互窗口。
$browserProfile = [IO.Directory]::CreateTempSubdirectory('aegis-vault-device-')
$process = $null
try {
    $options = @("--user-data-dir=""$($browserProfile.FullName)""",'--no-first-run','--no-default-browser-check',
        '--disable-background-networking','--disable-sync','--lang=zh-CN','https://127.0.0.1:15277/')
    $process = Start-Process -FilePath "$payload\chrome.exe" -ArgumentList $options -PassThru
    $process.WaitForExit()
    if ($process.ExitCode) {throw '隔离浏览器异常退出'}
} finally {
    # 用户中断脚本时不关闭浏览器或删除仍在使用的资料。
    $actual = Get-Item -LiteralPath $browserProfile.FullName
    if (($process -and !$process.HasExited) -or $actual.Name -notlike 'aegis-vault-device-*' -or
        $actual.LinkType -or $actual.Parent.FullName -ne [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath())) {
        Write-Warning "未清理仍在使用或路径异常的临时资料 $($browserProfile.FullName)"
    } else {
        Remove-Item -LiteralPath $actual.FullName -Recurse -Force
    }
}
