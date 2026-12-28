#requires -Version 7.2
# Copy only the licensed, unmodified x64 redistributables required by the pinned
# llama.cpp package. No system installation, elevation, or model download.
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string]$Destination,
    [string]$RedistDirectory = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Redist\MSVC\14.44.35112\x64\Microsoft.VC143.CRT'
)
$ErrorActionPreference = 'Stop'
$files = [ordered]@{
    'msvcp140.dll' = '0f885b509a685d2bbfa652fed26b5fb31d88fbdab0a978c641d1c7b8aa460aa9'
    'vcruntime140.dll' = 'd5e4d9a3e835fa679450145d6a7d94e36573a509317111904d9b3712c30d9066'
    'vcruntime140_1.dll' = '1f2d41c4aa5db0bc33ebf7b66d72943a817d7ce6cbe880502a9403823633093f'
}
$source = (Resolve-Path -LiteralPath $RedistDirectory).Path
$provider = $null
$drive = $null
$target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath(
    $Destination, [ref]$provider, [ref]$drive)
if ($provider.Name -ne 'FileSystem') { throw 'The CRT destination must be a filesystem path.' }
if ($source -notmatch '\\VC\\Redist\\MSVC\\[^\\]+\\x64\\Microsoft\.VC143\.CRT$') { throw 'Use the licensed Visual Studio x64 Redist directory, not System32 or a tool binary directory.' }
foreach ($entry in $files.GetEnumerator()) {
    $path = Join-Path $source $entry.Key
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $entry.Value) { throw "Unexpected pinned VC runtime: $($entry.Key)" }
    $signature = Get-AuthenticodeSignature -LiteralPath $path
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation,') { throw "Invalid Microsoft signature: $($entry.Key)" }
}
[IO.Directory]::CreateDirectory($target) | Out-Null
foreach ($entry in $files.GetEnumerator()) {
    Copy-Item -LiteralPath (Join-Path $source $entry.Key) -Destination (Join-Path $target $entry.Key) -Force
    if ((Get-FileHash -LiteralPath (Join-Path $target $entry.Key) -Algorithm SHA256).Hash -ne $entry.Value) { throw 'VC runtime copy verification failed.' }
}
@'
Microsoft Visual C++ Runtime 14.44.35211.0 (x64), unmodified.
Copyright (c) Microsoft Corporation. All rights reserved.
Distributed with Aegis under the licensed Visual Studio 2022 Distributable Code terms.
Source: Visual Studio VC/Redist/MSVC/14.44.35112/x64/Microsoft.VC143.CRT
Distributable list: https://learn.microsoft.com/en-us/visualstudio/releases/2022/redistribution
Deployment: https://learn.microsoft.com/en-us/cpp/windows/choosing-a-deployment-method
App-private dependencies only; no machine-wide runtime installation or registry changes.
These pinned dependencies must be reviewed and updated with subsequent releases.
'@ | Set-Content -LiteralPath (Join-Path $target 'NOTICE-vision-vc-runtime.txt') -Encoding utf8
[pscustomobject]@{ version='14.44.35211.0'; directory=$target; sha256=$files } | ConvertTo-Json -Depth 3
