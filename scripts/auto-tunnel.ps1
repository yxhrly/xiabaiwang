# 计划任务用：隐藏窗口启动正式域名隧道，输出写入 logs/tunnel.log（每次启动覆盖）
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$logDir = Join-Path $root "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir "tunnel.log"
"=== xiabaiwang tunnel started $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" |
    Out-File -FilePath $log -Encoding utf8

$tokenFile = "E:\办公\AI产物\.secrets\tunnel-token.txt"
if (-not (Test-Path $tokenFile)) {
    "ERROR: missing $tokenFile (run scripts/cloudflare-deploy.js first)" |
        Out-File -FilePath $log -Append -Encoding utf8
    exit 1
}
$env:TUNNEL_TOKEN = (Get-Content $tokenFile -Raw).Trim()

$exe = Join-Path $root "tools\cloudflared.exe"
& $exe tunnel run --token $env:TUNNEL_TOKEN *>> $log
"=== tunnel exited $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') code=$LASTEXITCODE ===" | Out-File -FilePath $log -Append -Encoding utf8
