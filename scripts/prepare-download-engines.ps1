param([string]$CacheDirectory = '')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$workspacePath = Split-Path -Parent $PSScriptRoot
$destinationPath = Join-Path $workspacePath 'src-tauri/engines'
if (-not $CacheDirectory) { $CacheDirectory = Join-Path ([IO.Path]::GetTempPath()) 'forma-download-engines-0.3.0' }
$cachePath = [IO.Path]::GetFullPath($CacheDirectory)
New-Item -ItemType Directory -Path $cachePath -Force | Out-Null
New-Item -ItemType Directory -Path $destinationPath -Force | Out-Null
$licensePath = Join-Path $destinationPath 'licenses'
New-Item -ItemType Directory -Path $licensePath -Force | Out-Null
$sources = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'download-engines.json') -Raw | ConvertFrom-Json
foreach ($name in @('yt-dlp', 'deno')) {
    $source = $sources.$name
    $archiveName = if ($name -eq 'yt-dlp') { 'yt-dlp.exe' } else { 'deno.zip' }
    $archivePath = Join-Path $cachePath $archiveName
    if (-not (Test-Path -LiteralPath $archivePath) -or (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash -ne $source.sha256) {
        Invoke-WebRequest -UseBasicParsing -Uri $source.url -OutFile $archivePath
    }
    if ((Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash -ne $source.sha256) { throw "$name checksum mismatch. No engine was installed." }
    if ($name -eq 'deno') {
        $expandedPath = Join-Path $cachePath 'deno-expanded'
        Expand-Archive -LiteralPath $archivePath -DestinationPath $expandedPath -Force
        $binaryPath = Join-Path $expandedPath 'deno.exe'
    } else { $binaryPath = $archivePath }
    Copy-Item -LiteralPath $binaryPath -Destination (Join-Path $destinationPath "$name.exe") -Force
    Invoke-WebRequest -UseBasicParsing -Uri $source.license -OutFile (Join-Path $licensePath "$name-LICENSE.txt")
    if ($source.notices) { Invoke-WebRequest -UseBasicParsing -Uri $source.notices -OutFile (Join-Path $licensePath "$name-THIRD-PARTY.txt") }
    Write-Output "Staged verified $name $($source.version)."
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'download-engines.json') -Destination (Join-Path $licensePath 'download-engine-sources.json') -Force
& node (Join-Path $PSScriptRoot 'write-engine-manifest.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Engine manifest generation failed.' }
