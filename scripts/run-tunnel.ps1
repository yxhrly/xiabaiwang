# 启动正式 Cloudflare Named Tunnel（读取 .secrets/tunnel-token.txt，token 不出现在命令行）
# 用法：powershell -ExecutionPolicy Bypass -File scripts/run-tunnel.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$tokenFile = "E:\办公\AI产物\.secrets\tunnel-token.txt"
if (-not (Test-Path $tokenFile)) { throw "缺少 $tokenFile（先跑 node scripts/cloudflare-deploy.js）" }
$env:TUNNEL_TOKEN = (Get-Content $tokenFile -Raw).Trim()

$exe = Join-Path $root "tools\cloudflared.exe"
Write-Host "[tunnel] Named Tunnel 启动中 -> https://xiabaiwang.dpdns.org" -ForegroundColor Cyan
& $exe tunnel run --token $env:TUNNEL_TOKEN
