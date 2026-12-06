# 编译本模块的后端：src/main.rs -> backend.exe
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
$ErrorActionPreference = 'Stop'
$manifest = Join-Path $PSScriptRoot 'Cargo.toml'
if (-not (Test-Path $manifest)) { throw "找不到本模块的 Cargo.toml：$manifest" }

& cargo +stable-x86_64-pc-windows-gnu build --release --manifest-path $manifest
if ($LASTEXITCODE -ne 0) { throw "编译失败（exit $LASTEXITCODE）" }

$exe = Join-Path $PSScriptRoot 'target\release\dali-module-template.exe'
if (-not (Test-Path $exe)) { throw "没找到编译产物：$exe" }
Copy-Item $exe (Join-Path $PSScriptRoot 'backend.exe') -Force
"已生成：$(Join-Path $PSScriptRoot 'backend.exe')"
