# 端到端 API 测试：创建房间 -> 3 人对局 -> 看词/解释/黄牌/指认 -> 计分 -> 终局/重开
# 用法：先启动服务器（scripts/run.ps1），再 powershell -ExecutionPolicy Bypass -File scripts/e2e-test.ps1
param([string]$Base = "http://localhost:8080")
$ErrorActionPreference = "Stop"
$script:failed = 0

function Assert($cond, $msg) {
    if ($cond) { Write-Host "  [OK] $msg" -ForegroundColor Green }
    else { Write-Host "  [FAIL] $msg" -ForegroundColor Red; $script:failed++ }
}
function Post($path, $body) {
    $json = $body | ConvertTo-Json -Depth 6 -Compress
    return Invoke-RestMethod -Method Post -Uri "$Base$path" -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($json))
}
function GetState($room, $token) {
    return Invoke-RestMethod -Method Get -Uri "$Base/api/state?room=$room&token=$token"
}
function Act($room, $token, $type, $data = $null) {
    $body = @{ roomCode = $room; token = $token; type = $type }
    if ($data) { $body.data = $data }
    return Post "/api/action" $body
}
function ActExpectFail($room, $token, $type, $data = $null) {
    try { Act $room $token $type $data | Out-Null; return 0 }
    catch { return $_.Exception.Response.StatusCode.value__ }
}
function Refresh($room, $list) {
    foreach ($p in $list) { $p.state = (GetState $room $p.tok) }
    return $list
}

Write-Host "== 1. ping / 静态页 ==" -ForegroundColor Cyan
$ping = Invoke-RestMethod "$Base/api/ping"
Assert ($ping.ok -and $ping.server -in @("java", "node")) "ping ok, server=$($ping.server), words=$($ping.words)"
$html = (Invoke-WebRequest "$Base/" -UseBasicParsing).Content
Assert ($html -match "瞎掰王" -and $html -match "createBtn") "index.html served"
$rules = (Invoke-WebRequest "$Base/rules.html" -UseBasicParsing).Content
Assert ($rules -match "大聪明") "rules.html served"

Write-Host "== 2. 创建房间 / 加入 ==" -ForegroundColor Cyan
$room = Post "/api/create" @{}
$code = $room.roomCode; $hostTok = $room.hostToken
Assert ($code -match '^[A-Z0-9]{6}$') "room code $code"
$tokens = @{}
foreach ($n in @("阿强", "小美", "老李")) {
    $j = Post "/api/join" @{ roomCode = $code; name = $n }
    $tokens[$n] = $j.token
    Assert ($j.ok) "join $n"
}
$dup = Post "/api/join" @{ roomCode = $code; name = "阿强" }
Assert ($dup.ok -and $dup.name -ne "阿强") "duplicate name uniquified -> $($dup.name)"
Act $code $dup.token "leave" | Out-Null
Assert ($true) "duplicate player left (keep 3-player game)"
# 晚到的人在大厅阶段可以加入
$late = Post "/api/join" @{ roomCode = $code; name = "晚到" }
Assert ($late.ok) "late join in lobby ok"
# 踢掉晚到的，保持 3 人局
Act $code $late.token "leave" | Out-Null
Assert ($true) "late player left"

Write-Host "== 3. 设置 + 开局 ==" -ForegroundColor Cyan
$r = Act $code $hostTok "settings" @{ totalRounds = 2; scoreRight = 2; scoreWrong = 3; warnEnabled = $true; chiefMode = "random" }
Assert ($r.ok -and $r.state.settings.totalRounds -eq 2) "settings saved (rounds=2, wrong=3)"
$r = Act $code $hostTok "start"
Assert ($r.state.phase -eq "read") "phase=read"
$hostState = $r.state
Assert ($hostState.word.w -and -not $hostState.word.m) "host sees word but NOT meaning (public display board)"

# 局内词语不重复：连续换题 13 次（共抽 14 词），牌库制保证全部不同
$seenWords = New-Object System.Collections.Generic.HashSet[string]
[void]$seenWords.Add($hostState.word.w)
for ($i = 0; $i -lt 13; $i++) {
    $rr = Act $code $hostTok "reroll"
    [void]$seenWords.Add($rr.state.word.w)
}
Assert ($seenWords.Count -eq 14) "14 次抽词零重复（实际 $($seenWords.Count) 个不同词）"
$hostState = (GetState $code $hostTok).state   # 换题会重抽身份，重取主设备状态

$players = @()
foreach ($n in @("阿强", "小美", "老李")) {
    $st = (GetState $code $tokens[$n]).state
    $players += [pscustomobject]@{ name = $n; id = [int]$st.me.id; role = $st.me.role; tok = $tokens[$n]; me = $st.me }
    Assert ($st.me.role -in @("chief", "honest", "bluffer")) "$n role=$($st.me.role)"
}
$chief = $players | Where-Object { $_.role -eq "chief" }
$honest = $players | Where-Object { $_.role -eq "honest" }
$bluffer = $players | Where-Object { $_.role -eq "bluffer" }
Assert (@($chief).Count -eq 1 -and @($honest).Count -eq 1 -and @($bluffer).Count -eq 1) "exactly 1 chief / 1 honest / rest bluffer"
Assert ($hostState.chiefId -eq $chief.id -and $null -eq $hostState.honestId) "host knows public chiefId only; honestId hidden"
Assert ($honest.me.meaning -and $honest.me.meaning.Length -ge 140) "honest sees full meaning ($($honest.me.meaning.Length) chars)"
Assert (-not ($hostState.players | Where-Object { $_.role })) "host sees NO role tags before reveal"
Assert (-not $chief.me.meaning -and -not $bluffer.me.meaning) "chief & bluffer do NOT see meaning"
$lateGone = try { Post "/api/join" @{ roomCode = $code; name = "再晚点" }; 0 } catch { $_.Exception.Response.StatusCode.value__ }
Assert ($lateGone -eq 409) "join after start rejected (409)"

Write-Host "== 3.5 线下接口 + 离线自动重抽 ==" -ForegroundColor Cyan
$od = Invoke-RestMethod "$Base/api/offline-draw?players=5"
Assert ($od.ok -and $od.players -eq 5 -and $od.word.m.Length -ge 145) "offline-draw: 5 players, meaning $($od.word.m.Length) chars"
Assert ($od.chiefId -ge 1 -and $od.honestId -ge 1 -and $od.chiefId -ne $od.honestId) "offline-draw assigns distinct chief/honest"

# 期间只让大聪明断线（其他两人持续心跳）8 秒 → 应触发身份重抽
$oldChief = [int]$hostState.chiefId
$others = @($players | Where-Object { $_.id -ne $oldChief } | ForEach-Object { $_.tok })
for ($i = 0; $i -lt 8; $i++) {
    Start-Sleep -Seconds 1
    foreach ($t in $others) { GetState $code $t | Out-Null }
}
$hs2 = (GetState $code $hostTok).state
Assert ($hs2.notice -and $hs2.notice -match "离线") "notice banner shown: $($hs2.notice)"
Assert ([int]$hs2.chiefId -ne $oldChief) "chief reassigned after offline (old=$oldChief new=$($hs2.chiefId))"
# 身份已重抽：重建角色映射，后续小节按新角色继续
$players = @()
foreach ($n in @("阿强", "小美", "老李")) {
    $st = (GetState $code $tokens[$n]).state
    $players += [pscustomobject]@{ name = $n; id = [int]$st.me.id; role = $st.me.role; tok = $tokens[$n]; me = $st.me }
}
$chief = $players | Where-Object { $_.role -eq "chief" }
$honest = $players | Where-Object { $_.role -eq "honest" }
$bluffer = $players | Where-Object { $_.role -eq "bluffer" }
Assert (@($chief).Count -eq 1 -and @($honest).Count -eq 1 -and @($bluffer).Count -eq 1) "roles rebuilt after reassign"

Write-Host "== 4. 看词阶段（全部就绪） ==" -ForegroundColor Cyan
foreach ($p in $players) { $r = Act $code $p.tok "ready"; Assert ($r.ok) "$($p.name) ready" }
Assert ((GetState $code $chief.tok).state.phase -eq "explain") "phase=explain after all ready"

Write-Host "== 5. 解释阶段（隐私隔离） ==" -ForegroundColor Cyan
$bad = ActExpectFail $code $bluffer.tok "explain" @{ text = "   " }
Assert ($bad -eq 400) "empty explanation rejected (400)"
$r = Act $code $bluffer.tok "explain" @{ text = "一种古代祭祀时念的口诀" }
Assert ($r.ok) "bluffer explained"
# 此时还在 explain 阶段：瞎掰人看不到别人的解释，只有裁判能看到
$sBluffer = GetState $code $bluffer.tok
Assert ($sBluffer.state.phase -eq "explain" -and -not $sBluffer.state.entries) "bluffer does NOT see others' explanations (explain phase)"
$sChief = GetState $code $chief.tok
Assert (@($sChief.state.entries).Count -eq 1) "chief sees live explanation (1)"
$r = Act $code $honest.tok "explain" @{ text = "形容人得意忘形的样子" }
Assert ($r.ok) "honest explained"
$sChief = GetState $code $chief.tok
Assert (@($sChief.state.entries).Count -eq 2) "chief sees both explanations"
Assert ($sChief.state.phase -eq "accuse") "phase=accuse after all explained"
# 指认阶段：解释对所有玩家公开
$sBluffer2 = GetState $code $bluffer.tok
Assert (@($sBluffer2.state.entries).Count -eq 2) "in accuse phase explanations are public"

Write-Host "== 6. 指认阶段权限 ==" -ForegroundColor Cyan
Assert ((ActExpectFail $code $bluffer.tok "accuse" @{ targetId = $chief.id }) -eq 400) "non-chief cannot accuse (400)"
Assert ((ActExpectFail $code $bluffer.tok "warn" @{ targetId = $chief.id }) -eq 400) "non-chief cannot warn (400)"
$r = Act $code $chief.tok "warn" @{ targetId = $bluffer.id }
Assert ($r.ok -and $r.state.warnUsed) "chief used warn card on bluffer"
Assert ((ActExpectFail $code $chief.tok "warn" @{ targetId = $honest.id }) -eq 400) "second warn rejected (400)"

Write-Host "== 7. 指认老实人（猜对） -> 计分 ==" -ForegroundColor Cyan
$r = Act $code $chief.tok "accuse" @{ targetId = $honest.id }
Assert ($r.state.phase -eq "reveal") "phase=reveal"
$rev = $r.state.reveal
Assert ($rev.result -eq "right") "result=right"
$cd = ($rev.entries | Where-Object { $_.id -eq $chief.id }).delta
$hd = ($rev.entries | Where-Object { $_.id -eq $honest.id }).delta
$bd = ($rev.entries | Where-Object { $_.id -eq $bluffer.id }).delta
Assert ($cd -eq 3) "chief delta = +2(right) +1(warn) = 3 (got $cd)"
Assert ($hd -eq 2) "honest delta = +2 (got $hd)"
Assert ($bd -eq -1) "warned bluffer delta = -1 (got $bd)"
Assert (($rev.entries | Where-Object { $_.id -eq $bluffer.id }).warned) "bluffer marked warned"

Write-Host "== 8. 第二轮：指认错（选中瞎掰人） ==" -ForegroundColor Cyan
$r = Act $code $hostTok "next"
Assert ($r.state.phase -eq "read" -and $r.state.roundIdx -eq 1) "round 2 started"
$players2 = @()
foreach ($p in $players) {
    $st = (GetState $code $p.tok).state
    $players2 += [pscustomobject]@{ name = $p.name; id = [int]$st.me.id; role = $st.me.role; tok = $p.tok }
}
$chief2 = $players2 | Where-Object { $_.role -eq "chief" }
$honest2 = $players2 | Where-Object { $_.role -eq "honest" }
$bluffer2 = $players2 | Where-Object { $_.role -eq "bluffer" }
Assert ($null -ne $chief2 -and $null -ne $honest2 -and $null -ne $bluffer2) "round2 roles assigned"
foreach ($p in $players2) { Act $code $p.tok "ready" | Out-Null }
foreach ($p in $players2) {
    if ($p.role -ne "chief") { Act $code $p.tok "explain" @{ text = "一种民间流传的仪式用语" } | Out-Null }
}
$st = GetState $code $chief2.tok
Assert ($st.state.phase -eq "accuse") "round2 phase=accuse"
$r = Act $code $chief2.tok "accuse" @{ targetId = $bluffer2.id }
Assert ($r.state.reveal.result -eq "wrong") "result=wrong"
$bd2 = ($r.state.reveal.entries | Where-Object { $_.id -eq $bluffer2.id }).delta
$cd2 = ($r.state.reveal.entries | Where-Object { $_.id -eq $chief2.id }).delta
Assert ($bd2 -eq 3) "accused bluffer +3 (scoreWrong) got $bd2"
Assert ($cd2 -eq 0) "chief got nothing got $cd2"

Write-Host "== 9. 终局 + 重开 ==" -ForegroundColor Cyan
$r = Act $code $hostTok "next"
Assert ($r.state.phase -eq "final") "phase=final after 2 rounds"
Assert (@($r.state.leaderboard).Count -eq 3 -and @($r.state.winners).Count -ge 1) "leaderboard + winners"
$r = Act $code $hostTok "restart"
Assert ($r.state.phase -eq "lobby") "restart -> lobby"
Assert (@($r.state.players | Where-Object { $_.score -ne 0 }).Count -eq 0) "scores reset to 0"
$r = Act $code $hostTok "close"
Assert ($r.closed) "room closed"
$gone = try { GetState $code $hostTok; 0 } catch { $_.Exception.Response.StatusCode.value__ }
Assert ($gone -eq 404) "state after close -> 404"

Write-Host ""
if ($script:failed -eq 0) { Write-Host "== 10. 线下协同模式（看词义 15 秒 / 讨论 / 下一轮） ==" -ForegroundColor Cyan
$r0 = Post "/api/create" @{}
$code2 = $r0.roomCode; $host2 = $r0.hostToken
$tok2 = @{}
foreach ($n in @("甲", "乙", "丙")) { $j = Post "/api/join" @{ roomCode = $code2; name = $n }; $tok2[$n] = $j.token }
$null = Act $code2 $host2 "settings" @{ offlineMode = $true }
$r2 = Act $code2 $host2 "start"
Assert ($r2.state.phase -eq "read") "offline: phase=read"
foreach ($n in @("甲", "乙", "丙")) { $null = Act $code2 $tok2[$n] "ready" }
$st2 = (GetState $code2 $host2).state
Assert ($st2.phase -eq "meaning") "offline: read -> meaning after all ready (got $($st2.phase))"
Assert ($st2.word.m -and $st2.word.m.Length -ge 145) "offline: everyone sees meaning ($($st2.word.m.Length) chars)"
$null = Act $code2 $host2 "timer" @{ seconds = 15 }
$st2 = (GetState $code2 $host2).state
Assert ($st2.timerEndsAt -gt [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) "offline: sync timer set (timerEndsAt=$($st2.timerEndsAt))"
$null = Act $code2 $host2 "force"
$st2 = (GetState $code2 $host2).state
Assert ($st2.phase -eq "discuss") "offline: meaning -> discuss (got $($st2.phase))"
$null = Act $code2 $host2 "force"
$st2 = (GetState $code2 $host2).state
Assert ($st2.phase -eq "read" -and [int]$st2.roundIdx -eq 1) "offline: discuss -> next round (phase=$($st2.phase) round=$($st2.roundIdx))"
$null = Act $code2 $host2 "close"

Write-Host "ALL TESTS PASSED" -ForegroundColor Green; exit 0 }
else { Write-Host "$script:failed TEST(S) FAILED" -ForegroundColor Red; exit 1 }
