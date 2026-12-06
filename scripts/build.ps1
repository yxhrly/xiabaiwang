# 编译 Java 服务端（无需 Maven，直接用 javac）
# 用法：powershell -ExecutionPolicy Bypass -File scripts/build.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Find-Jdk {
    if ($env:JAVA_HOME -and (Test-Path "$env:JAVA_HOME\bin\javac.exe")) { return "$env:JAVA_HOME" }
    $candidates = @(
        "E:\办公\AI产物\ACgame\AssettoJava\jdk-21.0.2+13",
        "C:\Program Files\Java\jdk-21",
        "C:\Program Files\Java\jdk-17",
        "C:\Program Files\Eclipse Adoptium\jdk-21"
    )
    foreach ($c in $candidates) { if (Test-Path "$c\bin\javac.exe") { return $c } }
    $cmd = Get-Command javac -ErrorAction SilentlyContinue
    if ($cmd) { return (Split-Path -Parent (Split-Path -Parent $cmd.Source)) }
    return $null
}

$jdk = Find-Jdk
if (-not $jdk) {
    Write-Host "[build] 找不到 JDK 21+。请安装 JDK 并设置 JAVA_HOME。" -ForegroundColor Red
    exit 1
}

$out = Join-Path $root "server\out"
New-Item -ItemType Directory -Force -Path $out | Out-Null
$sources = Get-ChildItem (Join-Path $root "server\src") -Recurse -Filter *.java | ForEach-Object FullName
Write-Host "[build] javac from $jdk" -ForegroundColor Cyan
& "$jdk\bin\javac.exe" -encoding UTF-8 -d $out $sources
if ($LASTEXITCODE -ne 0) {
    Write-Host "[build] 编译失败" -ForegroundColor Red
    exit $LASTEXITCODE
}
Write-Host "[build] OK -> $out" -ForegroundColor Green
