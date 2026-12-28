# 适用于 Aegis Windows 便携测试包。请从可信的交付记录取得 ZIP 的 SHA-256。
# 整包校验通过后，只为本次新建的应用目录添加 Chromium 的低权限安装文件读取能力。
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Archive,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$Sha256,
    [Parameter(Mandatory)][string]$Destination
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Resolve-AegisDirectory([string]$Path) {
    if ($Path -notmatch '^[A-Za-z]:[\\/]' -or $Path.Substring(2).Contains(':')) { throw '请指定本地绝对路径。' }
    $full = [IO.Path]::GetFullPath($Path)
    $disk = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($full))
    if ($disk.DriveType -ne 'Fixed' -or $disk.DriveFormat -ne 'NTFS') { throw '目标必须在本地 NTFS 磁盘上。' }
    $item = [IO.DirectoryInfo]::new($full)
    while ($null -ne $item) {
        if (!$item.Exists -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw '上级目录必须已存在，且不允许目录链接。'
        }
        $item = $item.Parent
    }
    return $full
}

$parent = Resolve-AegisDirectory ([IO.Path]::GetDirectoryName($Destination))
$leaf = [IO.Path]::GetFileName($Destination)
if (!$leaf -or $leaf -match '[. ]$|[:*?\[\]]') { throw '请选择一个新的目录名。' }
$target = [IO.Path]::Combine($parent, $leaf)
if (Test-Path -LiteralPath $target) { throw '目标已存在。请改用新目录，以免覆盖资料。' }
$inputFile = Get-Item -LiteralPath $Archive
if ($inputFile.PSIsContainer -or ($inputFile.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw '请选择普通 ZIP 文件。'
}
$stream = [IO.File]::OpenRead($inputFile.FullName)
try {
    if ((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne $Sha256) { throw '安装包摘要不一致。' }
    $stream.Position = 0
    $zip = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Read, $true)
    try {
        $seen = @{}
        foreach ($entry in $zip.Entries) {
            $name = $entry.FullName
            if ($name -cnotmatch '^Aegis/(?:[A-Za-z0-9_+.-]+/)*[A-Za-z0-9_+.-]+$' -or
                $name -match '(^|/)(?:\.{1,2}|[^/]*\.|(?:CON|AUX|NUL|PRN|LPT[0-9]|COM[0-9])(?:\.[^/]*)?)(/|$)' -or
                $seen.ContainsKey($name)) { throw '测试包文件名无效或重复。' }
            $seen[$name] = $true
        }
        if (!$seen['Aegis/chrome.exe'] -or !($seen.Keys -match '^Aegis/\d+\.\d+\.\d+\.\d+/chrome\.dll$')) {
            throw '未找到完整的 Aegis 浏览器。'
        }

        $null = New-Item -ItemType Directory -Path $target
        $app = New-Item -ItemType Directory -Path ([IO.Path]::Combine($target, 'Aegis'))
        $null = Resolve-AegisDirectory $app.FullName
        # Chromium 的 lpacChromeInstallFiles，仅允许读和执行。保留继承规则与所有拒绝规则。
        $sid = [Security.Principal.SecurityIdentifier]::new('S-1-15-3-1024-2302894289-466761758-1166120688-1039016420-2430351297-4240214049-4028510897-3317428798')
        $acl = Get-Acl -LiteralPath $app.FullName
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
            $sid, 'ReadAndExecute', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
        Set-Acl -LiteralPath $app.FullName -AclObject $acl
        foreach ($entry in $zip.Entries) {
            $file = [IO.Path]::Combine($target, $entry.FullName)
            $dir = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
            $null = Resolve-AegisDirectory $dir.FullName
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $file, $false)
        }
        [pscustomobject]@{ Folder=$app.FullName; Files=$zip.Entries.Count; Sha256=$Sha256 }
    } finally { $zip.Dispose() }
} finally { $stream.Dispose() }
