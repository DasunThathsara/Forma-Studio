param(
    [Parameter(Mandatory = $true)][string]$FFmpegDirectory,
    [Parameter(Mandatory = $true)][string]$ImageMagickDirectory,
    [string]$ExifToolDirectory
)
$ErrorActionPreference = 'Stop'
$workspacePath = Split-Path -Parent $PSScriptRoot
$destinationPath = Join-Path $workspacePath 'src-tauri/engines'
New-Item -ItemType Directory -Path $destinationPath -Force | Out-Null
$ffmpegPath = (Resolve-Path -LiteralPath $FFmpegDirectory).Path
$magickPath = (Resolve-Path -LiteralPath $ImageMagickDirectory).Path
$ffmpegBinary = Get-ChildItem -LiteralPath $ffmpegPath -Filter ffmpeg.exe -Recurse | Select-Object -First 1
$ffprobeBinary = Get-ChildItem -LiteralPath $ffmpegPath -Filter ffprobe.exe -Recurse | Select-Object -First 1
if (-not $ffmpegBinary -or -not $ffprobeBinary) { throw 'The FFmpeg archive must contain ffmpeg.exe and ffprobe.exe.' }
Copy-Item -LiteralPath $ffmpegBinary.FullName -Destination (Join-Path $destinationPath 'ffmpeg.exe')
Copy-Item -LiteralPath $ffprobeBinary.FullName -Destination (Join-Path $destinationPath 'ffprobe.exe')
if (-not (Test-Path -LiteralPath (Join-Path $magickPath 'magick.exe'))) { throw 'Point ImageMagickDirectory at the extracted portable package containing magick.exe.' }
# Include runtime DLLs, modules, and configuration files, not just magick.exe.
Get-ChildItem -LiteralPath $magickPath | Where-Object { $_.Extension -ne '.exe' -or $_.Name -eq 'magick.exe' } | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $destinationPath -Recurse -Force }
if ($ExifToolDirectory) {
    Get-ChildItem -LiteralPath (Resolve-Path -LiteralPath $ExifToolDirectory).Path | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $destinationPath -Recurse -Force }
}
$licensePath = Join-Path $destinationPath 'licenses'
New-Item -ItemType Directory -Path $licensePath -Force | Out-Null
Get-ChildItem -LiteralPath $ffmpegPath -Recurse -File | Where-Object { $_.Name -match '^(LICENSE|COPYING|README)' } | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $licensePath ('ffmpeg-' + $_.Name)) -Force }
Get-ChildItem -LiteralPath $magickPath -File | Where-Object { $_.Name -match '^(LICENSE|COPYING|NOTICE)' } | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $licensePath ('imagemagick-' + $_.Name)) -Force }
@'
Engine binaries must retain upstream notices and their corresponding source/build information.
FFmpeg: https://ffmpeg.org/legal.html ; build source: https://www.gyan.dev/ffmpeg/builds/
ImageMagick: https://imagemagick.org/script/license.php
VTracer (when bundled): https://github.com/visioncortex/vtracer
ExifTool (when bundled): https://exiftool.org/
Record exact archive URLs, versions, checksums, build configuration, and source offers for redistributed builds in SOURCES.txt before publishing.
'@ | Set-Content -LiteralPath (Join-Path $licensePath 'README.txt') -Encoding utf8
$basePath = (Resolve-Path -LiteralPath $destinationPath).Path
$files = Get-ChildItem -LiteralPath $destinationPath -File -Recurse | Where-Object { $_.Name -notin @('manifest.json','.gitkeep') } | ForEach-Object {
    @{ path = $_.FullName.Substring($basePath.Length + 1).Replace('\','/'); sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
}
@{ schemaVersion = 1; createdAt = [DateTime]::UtcNow.ToString('o'); platform = 'windows-x64'; files = @($files) } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $destinationPath 'manifest.json') -Encoding utf8
Write-Output 'Engines staged. Run npm run engines:check, then npm run desktop:build.'
