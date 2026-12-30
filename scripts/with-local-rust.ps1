param([Parameter(ValueFromRemainingArguments = $true)][string[]]$CargoArguments)
$ErrorActionPreference = 'Stop'
$workspacePath = Split-Path -Parent $PSScriptRoot
$env:RUSTUP_HOME = Join-Path $workspacePath '.tools/rustup'
$env:CARGO_HOME = Join-Path $workspacePath '.tools/cargo'
$env:PATH = (Join-Path $env:CARGO_HOME 'bin') + ';' + $env:PATH
& (Join-Path $env:CARGO_HOME 'bin/cargo.exe') @CargoArguments
exit $LASTEXITCODE
