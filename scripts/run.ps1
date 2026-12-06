# 启动瞎掰王服务器（必要时先编译）
# 用法：powershell -ExecutionPolicy Bypass -File scripts/run.ps1
# 环境变量：PORT（默认 8080）、WORDS_FILE（默认 wordpacks/words.json）
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$classFile = Join-Path $root "server\out\xiabaiwang\GameServer.class"
if (-not (Test-Path $classFile)) {
    & (Join-Path $PSScriptRoot "build.ps1")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

function Find-Jdk {
    if ($env:JAVA_HOME -and (Test-Path "$env:JAVA_HOME\bin\java.exe")) { return "$env:JAVA_HOME" }
    $candidates = @(
        "E:\办公\AI产物\ACgame\AssettoJava\jdk-21.0.2+13",
        "C:\Program Files\Java\jdk-21",
        "C:\Program Files\Java\jdk-17",
        "C:\Program Files\Eclipse Adoptium\jdk-21"
    )
    foreach ($c in $candidates) { if (Test-Path "$c\bin\java.exe") { return $c } }
    $cmd = Get-Command java -ErrorAction SilentlyContinue
    if ($cmd) { return (Split-Path -Parent (Split-Path -Parent $cmd.Source)) }
    return $null
}

$jdk = Find-Jdk
if (-not $jdk) {
    Write-Host "[run] 找不到 Java 运行时。" -ForegroundColor Red
    exit 1
}

$port = if ($env:PORT) { $env:PORT } else { "8080" }
Write-Host "[run] http://localhost:$port  （Ctrl+C 停止）" -ForegroundColor Cyan
& "$jdk\bin\java.exe" -cp "server\out" xiabaiwang.GameServer
