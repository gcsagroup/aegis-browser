#Requires -Version 7.4
# 为本机 Windows 和 Android 开发包生成单一局域网 IP 的短期站点证书。
# 仅导出公开 DER 给编译器。密钥只留在当前用户的受限目录，不安装系统信任或覆盖已有文件。
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Address)
$ErrorActionPreference = 'Stop'
$ip = [ipaddress]::Parse($Address)
if ($ip.ToString() -cne $Address -or $Address -notmatch '^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)' -or
    !(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $Address -ErrorAction SilentlyContinue)) {
    throw '请使用本机网卡的规范私有 IPv4 地址'
}
$parent = Join-Path $env:LOCALAPPDATA 'AegisLinkDevelopment'
$dir = Join-Path $parent $Address
if (Test-Path -LiteralPath $dir) { throw '证书目录已存在，拒绝替换正在使用的密钥' }
$acl = [Security.AccessControl.DirectorySecurity]::new()
$acl.SetAccessRuleProtection($true, $false)
$owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl.SetOwner($owner)
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
    $owner, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
[IO.Directory]::CreateDirectory($parent) | Out-Null
if ((Get-Item -LiteralPath $parent).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw '证书目录不能为链接'
}
[IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($dir), $acl)
$key = [Security.Cryptography.ECDsa]::Create([Security.Cryptography.ECCurve+NamedCurves]::nistP256)
try {
    $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new(
        "CN=$Address", $key, [Security.Cryptography.HashAlgorithmName]::SHA256)
    $san = [Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
    $san.AddIpAddress($ip)
    $request.CertificateExtensions.Add($san.Build())
    $request.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false,$false,0,$true))
    $uses = [Security.Cryptography.OidCollection]::new()
    $null = $uses.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1'))
    $request.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($uses,$true))
    $now = [DateTimeOffset]::UtcNow
    $cert = $request.CreateSelfSigned($now.AddMinutes(-5), $now.AddDays(30))
    [IO.File]::WriteAllText((Join-Path $dir 'site.key'), $key.ExportPkcs8PrivateKeyPem())
    [IO.File]::WriteAllBytes((Join-Path $dir 'site.der'), $cert.RawData)
    Write-Output (Join-Path $dir 'site.der')
} finally {
    if ($cert) { $cert.Dispose() }
    $key.Dispose()
}
