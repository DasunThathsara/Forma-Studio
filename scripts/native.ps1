param([ValidateSet('dev','check','test','release-test','compile-release','build','bundle','verify-update')][string]$Action = 'dev', [string]$Installer = '')
$ErrorActionPreference = 'Stop'
$workspacePath = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $workspacePath
if (Test-Path -LiteralPath (Join-Path $workspacePath '.tools/cargo/bin/cargo.exe')) {
    $env:RUSTUP_HOME = Join-Path $workspacePath '.tools/rustup'
    $env:CARGO_HOME = Join-Path $workspacePath '.tools/cargo'
    $env:PATH = (Join-Path $workspacePath '.tools/cargo/bin') + ';' + $env:PATH
    if (Test-Path -LiteralPath (Join-Path $workspacePath '.tools/cargo-clean')) { $env:CARGO_HOME = Join-Path $workspacePath '.tools/cargo-clean' }
    $env:CARGO_TARGET_DIR = Join-Path $workspacePath '.tools/native-target'
}
$portableRoot = Join-Path $workspacePath '.tools/msvc'
if (Test-Path -LiteralPath $portableRoot) {
    $compilerRoot = Get-ChildItem -LiteralPath (Join-Path $portableRoot 'VC/Tools/MSVC') -Directory | Sort-Object Name -Descending | Select-Object -First 1
    $sdkRoots = @((Join-Path $workspacePath '.tools/sdk-clean'), (Join-Path $portableRoot 'unpack/Windows Kits/10'), (Join-Path $portableRoot 'unpack-libs/Windows Kits/10'), (Join-Path $portableRoot 'Windows Kits/10'))
    $sdkVersion = $sdkRoots | ForEach-Object { if (Test-Path -LiteralPath (Join-Path $_ 'Include')) { Get-ChildItem -LiteralPath (Join-Path $_ 'Include') -Directory } } | Sort-Object Name -Descending | Select-Object -First 1
    if ($compilerRoot -and $sdkVersion) {
        $sdkBinaryPaths = $sdkRoots | ForEach-Object { Join-Path $_ ('bin/' + $sdkVersion.Name + '/x64') }
        $sdkIncludePaths = $sdkRoots | ForEach-Object { $sdkRoot = $_; @('ucrt','shared','um','winrt') | ForEach-Object { Join-Path $sdkRoot ('Include/' + $sdkVersion.Name + '/' + $_) } }
        $sdkLibraryPaths = $sdkRoots | ForEach-Object { $sdkRoot = $_; @('ucrt','um') | ForEach-Object { Join-Path $sdkRoot ('Lib/' + $sdkVersion.Name + '/' + $_ + '/x64') } }
        $env:PATH = (Join-Path $compilerRoot.FullName 'bin/Hostx64/x64') + ';' + ($sdkBinaryPaths -join ';') + ';' + $env:PATH
        $env:INCLUDE = (Join-Path $compilerRoot.FullName 'include') + ';' + ($sdkIncludePaths -join ';')
        $env:LIB = (Join-Path $compilerRoot.FullName 'lib/x64') + ';' + (Join-Path $workspacePath '.tools/sdk-extra-libs') + ';' + ($sdkLibraryPaths -join ';')
    }
}
# Windows PowerShell can turn redirected native stderr (including Cargo/Tauri
# informational messages) into terminating errors. Native exit codes below
# remain authoritative; allow both streams to be captured by callers.
$ErrorActionPreference = 'Continue'
switch ($Action) {
    'dev' { & npm.cmd run desktop }
    'check' { & cargo.exe check --manifest-path src-tauri/Cargo.toml }
    'test' { & cargo.exe test --manifest-path src-tauri/Cargo.toml -- --include-ignored }
    'release-test' { & cargo.exe test --release --lib --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml -- --include-ignored }
    'compile-release' { & cargo.exe build --release --bins --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml }
    'build' { & npm.cmd run desktop:build -- --bundles nsis }
    'bundle' { & npm.cmd run desktop:bundle }
    'verify-update' { & cargo.exe run --release --manifest-path scripts/verify-update/Cargo.toml -- $Installer }
}
exit $LASTEXITCODE
