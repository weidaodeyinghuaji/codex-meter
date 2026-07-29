param(
    [string]$Configuration = "Release",
    [string]$Runtime = "win-x64"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Project = Join-Path $Root "CodexUsageWin\CodexUsageWin.csproj"
$Dist = Join-Path $Root "dist"
$Publish = Join-Path $Dist "CodexMeter-portable"
$Server = Join-Path $Publish "server"
$Node = (Get-Command node.exe -ErrorAction Stop).Source

$DistRoot = [System.IO.Path]::GetFullPath($Dist) + [System.IO.Path]::DirectorySeparatorChar
$LegacyArtifacts = @(
    (Join-Path $Dist "CodexUsage-portable"),
    (Join-Path $Dist "CodexUsage-1.1.0-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.2.0-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.3.0-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.3.1-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.4.0-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.4.1-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.4.2-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.4.3-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.4.4-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.5.0-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.5.1-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.5.2-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.5.3-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.5.4-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.6.0-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.6.1-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.7.0-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.7.1-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.8.0-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.9.0-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.10.0-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.10.1-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.10.2-win-x64-portable.zip"),
    (Join-Path $Dist "CodexMeter-1.10.3-win-x64-portable.zip")
)
foreach ($Artifact in $LegacyArtifacts) {
    $FullPath = [System.IO.Path]::GetFullPath($Artifact)
    if (-not $FullPath.StartsWith($DistRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to remove legacy artifact outside dist: $FullPath"
    }
    Remove-Item -LiteralPath $FullPath -Recurse -Force -ErrorAction SilentlyContinue
}

$command = Get-Command dotnet.exe -ErrorAction SilentlyContinue
$Candidates = @(
    $env:CODEX_METER_DOTNET,
    $env:CODEX_USAGE_DOTNET,
    $(if ($command) { $command.Source }),
    (Join-Path $env:USERPROFILE ".dotnet\dotnet.exe"),
    (Join-Path $Root ".tools\dotnet8\dotnet.exe"),
    (Join-Path (Split-Path $Root -Parent) ".tools\dotnet8\dotnet.exe"),
    (Join-Path (Split-Path $Root -Parent) ".dotnet-sdk-8\dotnet.exe")
) | Where-Object { $_ } | Select-Object -Unique
$Dotnet = $Candidates | Where-Object {
    (Test-Path -LiteralPath $_) -and [bool](& $_ --list-sdks 2>$null)
} | Select-Object -First 1
if (-not $Dotnet) {
    throw ".NET 8 SDK not found. Install it or set CODEX_METER_DOTNET to dotnet.exe."
}

Remove-Item -LiteralPath $Publish -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $Publish | Out-Null

& $Dotnet publish $Project `
    --configuration $Configuration `
    --runtime $Runtime `
    --self-contained true `
    -p:PublishSingleFile=true `
    -p:IncludeNativeLibrariesForSelfExtract=true `
    --output $Publish
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed" }

Get-ChildItem -LiteralPath $Publish -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Extension -in ".pdb", ".xml" } |
    Remove-Item -Force

New-Item -ItemType Directory -Force -Path `
    (Join-Path $Server "src\codex-usage\public"), `
    (Join-Path $Server "src\lib") | Out-Null
Copy-Item -LiteralPath $Node -Destination (Join-Path $Server "node.exe")
Copy-Item -LiteralPath (Join-Path $Root "src\codex-usage\server.js") -Destination (Join-Path $Server "src\codex-usage\server.js")
Copy-Item -LiteralPath (Join-Path $Root "src\codex-usage\workspace-usage.js") -Destination (Join-Path $Server "src\codex-usage\workspace-usage.js")
Copy-Item -LiteralPath (Join-Path $Root "src\codex-usage\codex-components.js") -Destination (Join-Path $Server "src\codex-usage\codex-components.js")
Copy-Item -LiteralPath (Join-Path $Root "src\codex-usage\codex-rate-limits.js") -Destination (Join-Path $Server "src\codex-usage\codex-rate-limits.js")
Copy-Item -LiteralPath (Join-Path $Root "src\codex-usage\codex-cost.js") -Destination (Join-Path $Server "src\codex-usage\codex-cost.js")
Copy-Item -LiteralPath (Join-Path $Root "src\codex-usage\exchange-rate.js") -Destination (Join-Path $Server "src\codex-usage\exchange-rate.js")
Copy-Item -LiteralPath (Join-Path $Root "src\codex-usage\quota-history.js") -Destination (Join-Path $Server "src\codex-usage\quota-history.js")
Copy-Item -LiteralPath (Join-Path $Root "src\codex-usage\skill-market.js") -Destination (Join-Path $Server "src\codex-usage\skill-market.js")
Copy-Item -Path (Join-Path $Root "src\codex-usage\public\*") -Destination (Join-Path $Server "src\codex-usage\public") -Recurse
Copy-Item -LiteralPath (Join-Path $Root "src\lib\codex-rollout-parser.js") -Destination (Join-Path $Server "src\lib\codex-rollout-parser.js")
Copy-Item -LiteralPath (Join-Path $Root "LICENSE") -Destination (Join-Path $Publish "LICENSE-TokenTracker.txt")
Copy-Item -LiteralPath (Join-Path $Root "THIRD-PARTY-NOTICES.md") -Destination $Publish
Copy-Item -LiteralPath (Join-Path $Root "USER-GUIDE.zh-CN.md") -Destination $Publish

$NodeLicense = Join-Path $Root "licenses\NODE-LICENSE.txt"
if (Test-Path -LiteralPath $NodeLicense) {
    Copy-Item -LiteralPath $NodeLicense -Destination (Join-Path $Publish "LICENSE-Node.txt")
}

$Zip = Join-Path $Dist "CodexMeter-1.11.0-win-x64-portable.zip"
Remove-Item -LiteralPath $Zip -Force -ErrorAction SilentlyContinue
Compress-Archive -Path (Join-Path $Publish "*") -DestinationPath $Zip -CompressionLevel Optimal

Write-Host "Build complete: $Publish"
Write-Host "Archive: $Zip"
