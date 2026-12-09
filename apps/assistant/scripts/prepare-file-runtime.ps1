#requires -Version 7.2
# Prepare a private verified Node runtime; never replace system Node.
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../..')).Path
$directory = Join-Path $repo '.artifacts/tools/node-v24.22.1'
$executable = Join-Path $directory 'node.exe'
$sha256 = 'd702daa815eabbff763c7d3808e235cf031cf2ca70211b56847bc72f51e240e5'
[System.IO.Directory]::CreateDirectory($directory) | Out-Null
if (-not (Test-Path -LiteralPath $executable) -or (Get-FileHash -LiteralPath $executable -Algorithm SHA256).Hash -ne $sha256) {
    $temporary = Join-Path $directory ('node-' + [Guid]::NewGuid().ToString('N') + '.tmp')
    try {
        Invoke-WebRequest -Uri 'https://nodejs.org/dist/v24.22.1/win-x64/node.exe' -OutFile $temporary
        if ((Get-FileHash -LiteralPath $temporary -Algorithm SHA256).Hash -ne $sha256) { throw 'Private Node runtime integrity mismatch.' }
        Move-Item -LiteralPath $temporary -Destination $executable -Force
    } finally { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary } }
}
& $executable --version
Write-Output $executable
