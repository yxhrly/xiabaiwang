# 词库编译：优先用 C++ 工具（cmake / g++），没有 C++ 工具链时回退到 PowerShell 直接生成。
# 用法：
#   powershell -ExecutionPolicy Bypass -File scripts/wordpack.ps1                      # 编译默认词库
#   powershell -ExecutionPolicy Bypass -File scripts/wordpack.ps1 -InputFile my.txt -Out my.json
param(
    [string]$InputFile = (Join-Path (Split-Path -Parent $PSScriptRoot) "wordpacks\default.txt"),
    [string]$Out = (Join-Path (Split-Path -Parent $PSScriptRoot) "wordpacks\words.json")
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# C++ 工具用窄字符路径，中文路径下可能打不开文件；能转成相对路径就转（工程内路径都是 ASCII 相对名）
function To-RelPath([string]$p) {
    $abs = [System.IO.Path]::GetFullPath($p)
    $rootAbs = [System.IO.Path]::GetFullPath($root).TrimEnd('\') + '\'
    if ($abs.StartsWith($rootAbs, [System.StringComparison]::OrdinalIgnoreCase)) { return $abs.Substring($rootAbs.Length) }
    return $abs
}

$toolSrc = Join-Path $root "tools\wordpack"

# 1) 尝试构建并运行 C++ 工具
$tool = $null
$cmake = Get-Command cmake -ErrorAction SilentlyContinue
if ($cmake) {
    $build = Join-Path $toolSrc "build"
    & cmake -S $toolSrc -B $build | Out-Null
    if ($LASTEXITCODE -eq 0) {
        & cmake --build $build --config Release | Out-Null
        if ($LASTEXITCODE -eq 0) {
            foreach ($c in @("$build\Release\wordpack.exe", "$build\wordpack.exe", "$build\wordpack")) {
                if (Test-Path $c) { $tool = $c; break }
            }
        }
    }
}
if (-not $tool) {
    $gpp = Get-Command g++ -ErrorAction SilentlyContinue
    if ($gpp) {
        $bin = Join-Path $toolSrc "wordpack.exe"
        & g++ -std=c++17 -O2 -o $bin (Join-Path $toolSrc "main.cpp")
        if ($LASTEXITCODE -eq 0 -and (Test-Path $bin)) { $tool = $bin }
    }
}

if ($tool) {
    Write-Host "[wordpack] 使用 C++ 工具: $tool" -ForegroundColor Cyan
    & $tool (To-RelPath $InputFile) -o (To-RelPath $Out)
    exit $LASTEXITCODE
}

# 2) 回退：PowerShell 生成等价 JSON（内容与 C++ 工具一致）
Write-Host "[wordpack] 未找到 C++ 工具链，使用 PowerShell 回退生成" -ForegroundColor Yellow
$lines = Get-Content $InputFile -Encoding UTF8
$items = @()
$seen = @{}
$n = 0
foreach ($l in $lines) {
    $n++
    if (-not $l -or $l -match '^\s*#') { continue }
    $f = $l -split '\|', 3
    if ($f.Count -lt 2) { throw "line ${n}: 需要至少 词|释义 两段" }
    $w = $f[0].Trim()
    $p = if ($f.Count -ge 3) { $f[1].Trim() } else { "" }
    $m = if ($f.Count -ge 3) { $f[2].Trim() } else { $f[1].Trim() }
    if (-not $w -or -not $m) { throw "line ${n}: 词语与释义不能为空" }
    if ($seen.ContainsKey($w)) { throw "line ${n}: 重复词条 $w" }
    $seen[$w] = $true
    $esc = { param($s) $s.Replace('\', '\\').Replace('"', '\"') }
    $items += ('{"w":"' + (& $esc $w) + '","p":"' + (& $esc $p) + '","m":"' + (& $esc $m) + '"}')
}
if ($items.Count -eq 0) { throw "没有有效词条" }
$json = '[' + ($items -join ',') + ']'
[System.IO.File]::WriteAllText($Out, $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "[wordpack] compiled $($items.Count) entries -> $Out" -ForegroundColor Green
