#requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string]$ModelConfig,
    [string]$BrowserDirectory = 'C:\src\aegis-win\src\out\AegisLocalDev',
    [string]$ProfileDirectory = '',
    [string]$NodePath = '',
    [switch]$ChatOnly,
    [switch]$ModelDiagnostics
)
$ErrorActionPreference = 'Stop'
$runtime = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$repo = (Resolve-Path -LiteralPath (Join-Path $runtime '..\..')).Path
$configuration = (Resolve-Path -LiteralPath $ModelConfig).Path
$browser = Join-Path (Resolve-Path -LiteralPath $BrowserDirectory).Path 'chrome.exe'
if (-not $NodePath) {
    $privateNode = Join-Path $repo '.artifacts/tools/node-v24.22.1/node.exe'
    $NodePath = if (Test-Path -LiteralPath $privateNode) { $privateNode } else { (Get-Command node -CommandType Application | Select-Object -First 1).Source }
}
$node = (Resolve-Path -LiteralPath $NodePath).Path
if (-not (Test-Path -LiteralPath $browser -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $runtime 'dist\src\server\main.js') -PathType Leaf)) {
    throw 'Build the assistant package and native preview before opening it.'
}
if (-not $ProfileDirectory) { $ProfileDirectory = Join-Path $repo '.artifacts\profiles\assistant-preview' }
$profile = [System.IO.Path]::GetFullPath($ProfileDirectory)
if ($profile.TrimEnd([char[]]@('\', '/')) -eq [System.IO.Path]::GetPathRoot($profile).TrimEnd([char[]]@('\', '/'))) {
    throw 'Use a dedicated directory for the preview Profile, not a filesystem root.'
}
$profile = $profile.TrimEnd([char[]]@('\', '/'))
[System.IO.Directory]::CreateDirectory($profile) | Out-Null
$arguments = @(
    "--user-data-dir=`"$profile`"",
    "--aegis-assistant-runtime=`"$runtime`"",
    "--aegis-assistant-node=`"$node`"",
    "--aegis-assistant-model-config=`"$configuration`"",
    '--no-first-run', '--no-default-browser-check'
)
if (-not $ChatOnly) { $arguments += '--aegis-assistant-native-channel=stdio-v2' }
# This is the interactive browser, not a background helper. Start independently
# so closing the invoking terminal does not own the browser's lifetime.
$previousDiagnostics = [Environment]::GetEnvironmentVariable('AEGIS_ASSISTANT_MODEL_DIAGNOSTICS_ROOT', 'Process')
$previousBudgetDiagnostics = [Environment]::GetEnvironmentVariable('AEGIS_ASSISTANT_BUDGET_DIAGNOSTICS_ROOT', 'Process')
try {
    if ($ModelDiagnostics) {
        $env:AEGIS_ASSISTANT_MODEL_DIAGNOSTICS_ROOT = Join-Path $profile 'Default\AegisAssistant'
        $env:AEGIS_ASSISTANT_BUDGET_DIAGNOSTICS_ROOT = $env:AEGIS_ASSISTANT_MODEL_DIAGNOSTICS_ROOT
    }
    $opened = Start-Process -FilePath $browser -ArgumentList $arguments -PassThru
} finally {
    [Environment]::SetEnvironmentVariable('AEGIS_ASSISTANT_MODEL_DIAGNOSTICS_ROOT', $previousDiagnostics, 'Process')
    [Environment]::SetEnvironmentVariable('AEGIS_ASSISTANT_BUDGET_DIAGNOSTICS_ROOT', $previousBudgetDiagnostics, 'Process')
}
[pscustomobject]@{ launchProcessId = $opened.Id; executable = $browser; profile = $profile
    diagnostics = [bool]$ModelDiagnostics
    note = 'If this Profile is already open, Chromium may reuse its existing process.' }
