# 合并词库：default.txt（原有词条）+ batch1..batch4.txt → 去重后的 default.txt
# 校验：每行必须是 词|拼音|释义 三段；词 ≤8 个汉字；同词只保留第一次出现。
# 用法：powershell -ExecutionPolicy Bypass -File scripts/merge-words.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$dir = Join-Path $root "wordpacks"
$out = Join-Path $dir "default.txt"

$seen = @{}
$result = New-Object System.Collections.Generic.List[string]
$dupes = 0
$bad = New-Object System.Collections.Generic.List[string]
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Add-Words([string]$path) {
    if (-not (Test-Path $path)) { return }
    foreach ($line in [System.IO.File]::ReadAllLines($path, [System.Text.UTF8Encoding]::new($false))) {
        $t = $line.Trim()
        if (-not $t -or $t.StartsWith("#")) { continue }
        $f = $t -split '\|'
        if ($f.Count -ne 3) { $script:bad.Add("$(Split-Path $path -Leaf): 段数 $($f.Count) :: $t"); continue }
        $w = $f[0].Trim(); $p = $f[1].Trim(); $m = $f[2].Trim()
        if (-not $w -or -not $m) { $script:bad.Add("$(Split-Path $path -Leaf): 空字段 :: $t"); continue }
        if ([System.Text.Encoding]::UTF8.GetByteCount($w) -gt 24) { $script:bad.Add("$(Split-Path $path -Leaf): 词超长 :: $w"); continue }
        if ($seen.ContainsKey($w)) { $script:dupes++; continue }
        $seen[$w] = $true
        $script:result.Add("$w|$p|$m")
    }
}

# 原有词条优先（保留顺序），随后是各批次
Add-Words $out
foreach ($n in @("batch1.txt", "batch2.txt", "batch3.txt", "batch4.txt")) {
    Add-Words (Join-Path $dir $n)
}

[System.IO.File]::WriteAllLines($out, $result, $utf8)

Write-Host "[merge] 有效词条: $($result.Count)" -ForegroundColor Green
Write-Host "[merge] 去掉重复: $dupes"
if ($bad.Count) {
    Write-Host "[merge] 格式问题 $($bad.Count) 行（已跳过）:" -ForegroundColor Yellow
    $bad | Select-Object -First 20 | ForEach-Object { Write-Host "  $_" -ForegroundColor Yellow }
}
if ($result.Count -lt 1000) {
    Write-Host "[merge] 不足 1000 词！" -ForegroundColor Red
    exit 1
}
exit 0
