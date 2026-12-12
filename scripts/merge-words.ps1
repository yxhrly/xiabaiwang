# 合并词库 v2：wordpacks/v2/part*.txt → 去重 → 校验 → 生成 default.txt
# 规则（第一轮 debug）：
#   - 旧词库（default.txt 原内容 / batch*.txt）已废弃，只认 v2 批次
#   - 每条释义必须 >= 140 字（配合老实人 15 秒阅读规则，目标 150 字）
#   - 总数不足 1000 直接报错退出
# 用法：powershell -ExecutionPolicy Bypass -File scripts/merge-words.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$dir = Join-Path $root "wordpacks"
$v2 = Join-Path $dir "v2"
$out = Join-Path $dir "default.txt"

$seen = @{}
$result = New-Object System.Collections.Generic.List[string]
$dupes = 0
$tooShort = 0
$bad = New-Object System.Collections.Generic.List[string]
$utf8 = New-Object System.Text.UTF8Encoding($false)

$files = Get-ChildItem $v2 -Filter "part*.txt" -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch '\.ext\.txt$' } | Sort-Object Name
if (-not $files) { Write-Host "[merge] no part files in $v2" -ForegroundColor Red; exit 1 }

# companion ext files: word|extra-text, appended to that word's meaning
$ext = @{}
Get-ChildItem $v2 -Filter "part*.ext.txt" -ErrorAction SilentlyContinue | ForEach-Object {
    foreach ($line in [System.IO.File]::ReadAllLines($_.FullName, [System.Text.UTF8Encoding]::new($false))) {
        $t = $line.Trim()
        if (-not $t -or $t.StartsWith("#")) { continue }
        $ef = $t -split '\|', 2
        if ($ef.Count -eq 2 -and $ef[0].Trim()) {
            $key = $ef[0].Trim()
            if ($ext.ContainsKey($key)) { $ext[$key] = $ext[$key] + $ef[1] } else { $ext[$key] = $ef[1] }
        }
    }
}

foreach ($file in $files) {
    foreach ($line in [System.IO.File]::ReadAllLines($file.FullName, [System.Text.UTF8Encoding]::new($false))) {
        $t = $line.Trim()
        if (-not $t -or $t.StartsWith("#")) { continue }
        $f = $t -split '\|'
        if ($f.Count -ne 3) { $bad.Add("$($file.Name): field count $($f.Count) :: $t"); continue }
        $w = $f[0].Trim(); $p = $f[1].Trim(); $m = $f[2].Trim()
        if ($ext.ContainsKey($w)) { $m = $m + $ext[$w] }
        if (-not $w -or -not $m) { $bad.Add("$($file.Name): empty field :: $t"); continue }
        if ([System.Text.Encoding]::UTF8.GetByteCount($w) -gt 24) { $bad.Add("$($file.Name): word too long :: $w"); continue }
        if ($m.Length -lt 145) { $tooShort++; $bad.Add("$($file.Name): meaning $($m.Length) chars (<145) :: $w"); continue }
        if ($seen.ContainsKey($w)) { $dupes++; continue }
        $seen[$w] = $true
        $result.Add("$w|$p|$m")
    }
}

[System.IO.File]::WriteAllLines($out, $result, $utf8)

Write-Host "[merge] files: $($files.Count)" -ForegroundColor Cyan
Write-Host "[merge] valid entries: $($result.Count)" -ForegroundColor Green
Write-Host "[merge] duplicates skipped: $dupes"
if ($bad.Count) {
    Write-Host "[merge] issues ($($bad.Count), skipped):" -ForegroundColor Yellow
    $bad | Select-Object -First 30 | ForEach-Object { Write-Host "  $_" -ForegroundColor Yellow }
}
# 第二轮：趣味歧义词先行（用户：先找100词）；后续扩容时改回目标值
$MinNeed = 100
Write-Host "[merge] DEBUG count=$($result.Count) need=$MinNeed cmp=$($result.Count -lt $MinNeed)" -ForegroundColor Magenta
if ($result.Count -lt $MinNeed) {
    Write-Host "[merge] FAIL: need >= $MinNeed entries, got $($result.Count)" -ForegroundColor Red
    exit 1
}
Write-Host "[merge] OK" -ForegroundColor Green
exit 0
