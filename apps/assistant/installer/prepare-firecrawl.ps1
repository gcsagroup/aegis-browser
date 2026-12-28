# Run only on the staging tree, before producing the file manifest.
param([Parameter(Mandatory)][string]$PayloadDir)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $PayloadDir).Path
if (Test-Path -LiteralPath "$root\manifest.json") { throw 'Payload already frozen' }
$pkgDir = "$root\services\firecrawl\node_modules\firecrawl-mcp"
$pkg = Get-Content -LiteralPath "$pkgDir\package.json" -Encoding UTF8 -Raw | ConvertFrom-Json
if ($pkg.name -cne 'firecrawl-mcp' -or $pkg.version -cne '3.41.0' -or
    $pkg.bin.'firecrawl-mcp' -cne 'dist/index.js' -or
    !(Test-Path -LiteralPath "$pkgDir\dist\index.js" -PathType Leaf)) {
    throw 'Unexpected Firecrawl MCP package'
}
$launcher = "$root\Start-Aegis.ps1"
$text = [IO.File]::ReadAllText($launcher)
$before = 'PATH=($nodeDirectory+'';''+$systemPath)'
$after = 'PATH=((Join-Path $root ''tools\pinned'')+'';''+$nodeDirectory+'';''+$systemPath)'
if (!$text.Contains("FIRECRAWL_MCP_PACKAGE='firecrawl-mcp@3.41.0'") -or
    !$text.Contains("npm_config_offline='true'") -or
    ([regex]::Matches($text, [regex]::Escape($before))).Count -ne 1) {
    throw 'Unsupported Firecrawl launcher'
}
$target = New-Item -ItemType Directory -Path "$root\tools\pinned"
foreach ($name in 'npx.cmd','run.cjs') {
    Copy-Item -LiteralPath "$PSScriptRoot\firecrawl-pinned\$name" -Destination $target.FullName
}
[IO.File]::WriteAllText($launcher, $text.Replace($before, $after), [Text.UTF8Encoding]::new($true))
