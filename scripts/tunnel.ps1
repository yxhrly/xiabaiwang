# 一键开内网穿透，按可用性自动降级：
#   1) cloudflared（Cloudflare 官方隧道，无密码页，需能下载到 tools/cloudflared.exe）
#   2) localtunnel（npx 免安装；首次访问会要求输入「访客自己的公网 IP」作为密码）
# 用法：
#   powershell -ExecutionPolicy Bypass -File scripts/tunnel.ps1              # 隧道到 localhost:8080
#   powershell -ExecutionPolicy Bypass -File scripts/tunnel.ps1 -Port 9000
#   powershell -ExecutionPolicy Bypass -File scripts/tunnel.ps1 -Provider localtunnel
# 输出里的 https:// 地址发给朋友即可（Ctrl+C / 关掉窗口 = 关闭隧道，网址会作废）。
param(
    [int]$Port = 8080,
    [ValidateSet("auto", "cloudflared", "localtunnel")][string]$Provider = "auto"
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Find-Node {
    foreach ($c in @("D:\node.exe", (Get-Command node -ErrorAction SilentlyContinue).Source)) {
        if ($c -and (Test-Path $c)) { return $c }
    }
    return $null
}

function Start-Cloudflared {
    $exe = Join-Path $root "tools\cloudflared.exe"
    if (-not (Test-Path $exe)) {
        Write-Host "[tunnel] 未发现 cloudflared，开始下载（Node，含镜像轮询）..." -ForegroundColor Yellow
        $node = Find-Node
        if (-not $node) { return $false }
        & $node (Join-Path $PSScriptRoot "download-cloudflared.js")
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path $exe)) {
            Write-Host "[tunnel] cloudflared 下载失败，改用 localtunnel" -ForegroundColor Yellow
            return $false
        }
    }
    Write-Host "[tunnel] 使用 Cloudflare 隧道 -> http://localhost:$Port" -ForegroundColor Cyan
    & $exe tunnel --url "http://localhost:$Port"
    return $true
}

function Start-Localtunnel {
    $node = Find-Node
    if (-not $node) { throw "找不到 node.exe，localtunnel 需要 Node" }
    $npx = "D:\npx.cmd"
    if (-not (Test-Path $npx)) {
        $cmd = Get-Command npx -ErrorAction SilentlyContinue
        if ($cmd) { $npx = $cmd.Source } else { throw "找不到 npx" }
    }
    # 沙箱/权限原因，npm 缓存放进工程目录
    $env:npm_config_cache = Join-Path $root ".npm-cache"
    Write-Host "[tunnel] 使用 localtunnel -> http://localhost:$Port" -ForegroundColor Cyan
    Write-Host "[tunnel] 提示：若页面要求密码，输入【访问者自己的公网 IP】（百度搜「我的IP」）" -ForegroundColor Yellow
    & $npx --yes localtunnel --port $Port
}

if ($Provider -eq "cloudflared") { if (-not (Start-Cloudflared)) { throw "cloudflared 不可用" } }
elseif ($Provider -eq "localtunnel") { Start-Localtunnel }
else {
    if (-not (Start-Cloudflared)) { Start-Localtunnel }
}
