# Proves, through the live API, that one athlete can't reach another's data.
# Needs two TEST athletes that have passwords and plans (see README). Never use real athletes.
# It adds one log, one own workout and one small file for each test athlete. Delete both athletes in the coach view afterwards.
#
# Run from the project folder:   powershell -ExecutionPolicy Bypass -File tests\security-test.ps1

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$config = Get-Content "$PSScriptRoot\..\config.js" -Raw
$url = [regex]::Match($config, 'supabaseUrl:\s*"([^"]+)"').Groups[1].Value
$key = [regex]::Match($config, 'supabaseKey:\s*"([^"]+)"').Groups[1].Value
if (-not $url -or -not $key) { throw 'Fill in config.js first.' }
if ($key -like 'sb_secret_*') { throw 'config.js holds the SECRET key. Remove it, and replace that key in Supabase now.' }

$script:failed = 0; $script:count = 0
function Test-That($name, $ok, $detail) {
  $script:count++
  if ($ok) { Write-Host "PASS  $name" -ForegroundColor Green }
  else { $script:failed++; Write-Host "FAIL  $name   $detail" -ForegroundColor Red }
}
# Calls the API and returns the status and body, without stopping on refusals. A failed connection does stop.
function Invoke-Api($method, $path, $token, $body, $headers = @{}, $type = 'application/json') {
  $h = @{ apikey = $key } + $headers
  if ($token) { $h.Authorization = "Bearer $token" }
  $args1 = @{ Method = $method; Uri = "$url$path"; Headers = $h; UseBasicParsing = $true; TimeoutSec = 30 }
  if ($null -ne $body) { $args1.Body = $body; $args1.ContentType = $type }
  try { $r = Invoke-WebRequest @args1; $status = [int]$r.StatusCode; $text = "$($r.Content)" }
  catch {
    if (-not $_.Exception.Response) { throw }
    $status = [int]$_.Exception.Response.StatusCode
    $text = "$($_.ErrorDetails.Message)"
  }
  [pscustomobject]@{ Status = $status; Text = $text; Ok = ($status -ge 200 -and $status -lt 300) }
}
function Get-Rows($r) { if (-not $r.Ok -or -not $r.Text) { return ,@() }; $j = $r.Text | ConvertFrom-Json; ,@($j | Where-Object { $_ }) }

function Connect-Athlete($label) {
  $email = Read-Host "$label email"
  $secret = Read-Host "$label password" -AsSecureString
  $plain = (New-Object Net.NetworkCredential('', $secret)).Password
  $r = Invoke-Api POST '/auth/v1/token?grant_type=password' $null (@{ email = $email; password = $plain } | ConvertTo-Json)
  if (-not $r.Ok) { throw "$label couldn't log in: $($r.Text)" }
  $j = $r.Text | ConvertFrom-Json
  [pscustomobject]@{ Id = $j.user.id; Token = $j.access_token; Plan = $null; File = $null }
}
$a = Connect-Athlete 'Test athlete A'
$b = Connect-Athlete 'Test athlete B'
if ($a.Id -eq $b.Id) { throw 'Use two different test athletes.' }

$sid = 'w1-wed-1'
function New-Log($athlete, $plan) { @{ athlete_id = $athlete; plan_id = $plan; sid = $sid; week = 1; title = 'Security test'; weights = @{ '0' = '1' }; niggle = 0; saved_at = (Get-Date).ToUniversalTime().ToString('o') } | ConvertTo-Json }
$merge = @{ Prefer = 'resolution=merge-duplicates,return=representation' }
$upsert = '/rest/v1/logs?on_conflict=athlete_id,plan_id,sid'

function New-Own($id, $athlete) { @{ id = $id; athlete_id = $athlete; day = '2027-01-08'; kind = 'other'; title = 'Security test'; notes = '' } | ConvertTo-Json }
$ownUpsert = '/rest/v1/own_workouts?on_conflict=id'

Write-Host "`nEach athlete can use their own data (so the empty answers further down mean something)"
foreach ($who in $a, $b) {
  $profile = Get-Rows (Invoke-Api GET "/rest/v1/profiles?id=eq.$($who.Id)" $who.Token)
  if ($profile.Count -ne 1 -or $profile[0].role -ne 'athlete' -or $profile[0].name -notlike 'Test*') { throw 'Both logins must be athletes named Test A and Test B. Stopping, so no real data is touched.' }
  $null = Invoke-Api POST '/rest/v1/rpc/give_consent' $who.Token '{}'
  $plans = Get-Rows (Invoke-Api GET '/rest/v1/plans?select=id,athlete_id' $who.Token)
  Test-That 'sees exactly their own plan' ($plans.Count -eq 1 -and $plans[0].athlete_id -eq $who.Id) "$($plans.Count) plans"
  if ($plans.Count -lt 1) { throw 'Test athletes need plans. Run 3-test-athletes.sql.' }
  $who.Plan = $plans[0].id
  $r = Invoke-Api POST $upsert $who.Token (New-Log $who.Id $who.Plan) $merge
  Test-That 'can save a log' $r.Ok "$($r.Status) $($r.Text)"
  $who | Add-Member Own ([guid]::NewGuid().ToString())
  $r = Invoke-Api POST $ownUpsert $who.Token (New-Own $who.Own $who.Id) $merge
  Test-That 'can add their own workout' $r.Ok "$($r.Status) $($r.Text)"
  $who.File = "$($who.Id)/$sid/security-test-$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()).png"
  $r = Invoke-Api POST "/storage/v1/object/form-videos/$($who.File)" $who.Token ([byte[]](137,80,78,71,13,10,26,10)) @{} 'image/png'
  Test-That 'can upload a file' $r.Ok "$($r.Status) $($r.Text)"
  $r = Invoke-Api POST "/storage/v1/object/sign/form-videos/$($who.File)" $who.Token '{"expiresIn":60}'
  Test-That 'can get a link to their own file' $r.Ok "$($r.Status) $($r.Text)"
}

Write-Host "`nAthlete A can't reach athlete B"
foreach ($t in @('profiles', 'id'), @('plans', 'athlete_id'), @('logs', 'athlete_id'), @('own_workouts', 'athlete_id')) {
  $r = Invoke-Api GET "/rest/v1/$($t[0])?$($t[1])=eq.$($b.Id)" $a.Token
  Test-That "asking for B's $($t[0]) returns nothing" ($r.Ok -and (Get-Rows $r).Count -eq 0) $r.Text
  $r = Invoke-Api GET "/rest/v1/$($t[0])?select=$($t[1])" $a.Token
  $others = @((Get-Rows $r) | Where-Object { $_.($t[1]) -ne $a.Id })
  Test-That "listing all $($t[0]) shows only A's" ($r.Ok -and (Get-Rows $r).Count -ge 1 -and $others.Count -eq 0) $r.Text
}
$r = Invoke-Api GET "/storage/v1/object/authenticated/form-videos/$($b.File)" $a.Token
Test-That "can't download B's file" (-not $r.Ok) $r.Status
$r = Invoke-Api POST "/storage/v1/object/sign/form-videos/$($b.File)" $a.Token '{"expiresIn":60}'
Test-That "can't get a link to B's file" (-not $r.Ok) $r.Status
$r = Invoke-Api POST '/storage/v1/object/list/form-videos' $a.Token (@{ prefix = "$($b.Id)/$sid"; limit = 100 } | ConvertTo-Json)
Test-That "can't list B's files" ((Get-Rows $r).Count -eq 0) $r.Text
$r = Invoke-Api POST "/storage/v1/object/form-videos/$($b.Id)/$sid/intruder.png" $a.Token ([byte[]](137,80,78,71)) @{} 'image/png'
Test-That "can't upload into B's folder" (-not $r.Ok) $r.Status

Write-Host "`nAthlete A can't change what isn't theirs"
$r = Invoke-Api POST $upsert $a.Token (New-Log $b.Id $b.Plan) $merge
Test-That "can't write a log as B" (-not $r.Ok) $r.Status
$r = Invoke-Api PATCH "/rest/v1/logs?athlete_id=eq.$($b.Id)" $a.Token '{"notes":"intruder"}' @{ Prefer = 'return=representation' }
Test-That "can't edit B's log" ((Get-Rows $r).Count -eq 0) $r.Text
$r = Invoke-Api POST $ownUpsert $a.Token (New-Own ([guid]::NewGuid().ToString()) $b.Id) $merge
Test-That "can't add a workout as B" (-not $r.Ok) $r.Status
$r = Invoke-Api POST $ownUpsert $a.Token (New-Own $b.Own $a.Id) $merge
Test-That "can't take over B's workout" (-not $r.Ok) $r.Status
$r = Invoke-Api PATCH "/rest/v1/own_workouts?id=eq.$($b.Own)" $a.Token '{"notes":"intruder"}' @{ Prefer = 'return=representation' }
Test-That "can't edit B's workout" ((Get-Rows $r).Count -eq 0) $r.Text
$r = Invoke-Api DELETE "/rest/v1/own_workouts?id=eq.$($b.Own)" $a.Token $null @{ Prefer = 'return=representation' }
Test-That "can't delete B's workout" ((Get-Rows $r).Count -eq 0) $r.Text
$r = Invoke-Api PATCH "/rest/v1/profiles?id=eq.$($a.Id)" $a.Token '{"role":"coach"}'
Test-That "can't become a coach" (-not $r.Ok) $r.Status
$r = Invoke-Api PATCH "/rest/v1/plans?id=eq.$($a.Plan)" $a.Token '{"block":"intruder"}'
Test-That "can't change a plan" (-not $r.Ok) $r.Status
$r = Invoke-Api POST '/rest/v1/rpc/delete_athlete' $a.Token (@{ target = $b.Id } | ConvertTo-Json)
Test-That "can't delete B" (-not $r.Ok) $r.Status

$r = Invoke-Api PATCH "/rest/v1/profiles?id=eq.$($b.Id)" $a.Token '{"garmin_consent_at":"2027-01-01"}'
Test-That "can't agree to Garmin sharing for B" (-not $r.Ok) $r.Status
$r = Invoke-Api PATCH "/rest/v1/profiles?id=eq.$($a.Id)" $a.Token '{"sees_readiness":true}'
Test-That "can't switch on Readiness" (-not $r.Ok) $r.Status
$r = Invoke-Api GET '/rest/v1/readiness?select=athlete_id' $a.Token
Test-That "can't see anyone's readiness numbers" ($r.Ok -and (Get-Rows $r).Count -eq 0) $r.Text
$night = @{ athlete_id = $b.Id; day = '2026-12-01'; rhr = 50 } | ConvertTo-Json
$r = Invoke-Api POST '/rest/v1/readiness?on_conflict=athlete_id,day' $a.Token $night $merge
Test-That "can't add readiness numbers for B" (-not $r.Ok) $r.Status
$r = Invoke-Api GET '/rest/v1/history?select=athlete_id' $a.Token
Test-That "can't see anyone's past training" ($r.Ok -and (Get-Rows $r).Count -eq 0) $r.Text
$old = @{ athlete_id = $b.Id; kind = 'lift'; day = '2026-12-01'; name = 'Security test'; done = '1' } | ConvertTo-Json
$r = Invoke-Api POST '/rest/v1/history?on_conflict=athlete_id,kind,day,name' $a.Token $old $merge
Test-That "can't add past training for B" (-not $r.Ok) $r.Status
$r = Invoke-Api GET "/rest/v1/agreements?select=athlete_id&athlete_id=neq.$($a.Id)" $a.Token
Test-That "can't see anyone else's agreement" ($r.Ok -and (Get-Rows $r).Count -eq 0) $r.Text
$deal = @{ target = $b.Id; new_title = 'Test'; new_body = ('x' * 60); new_pays = $false; new_starts_soon = $false } | ConvertTo-Json
$r = Invoke-Api POST '/rest/v1/rpc/send_agreement' $a.Token $deal
Test-That "can't send an agreement" (-not $r.Ok) $r.Status
$r = Invoke-Api PATCH "/rest/v1/agreements?athlete_id=eq.$($a.Id)" $a.Token '{"body":"changed"}'
Test-That "can't change an agreement" (-not $r.Ok) $r.Status
$change = @{ target_plan = $a.Plan; plan_was = @(); plan_now = @() } | ConvertTo-Json
$r = Invoke-Api POST '/rest/v1/rpc/change_plan' $a.Token $change
Test-That "can't use the coach's plan changer" ($r.Status -eq 403) $r.Status
$r = Invoke-Api GET '/rest/v1/plan_history?select=id' $a.Token
Test-That "can't see old versions of plans" ($r.Ok -and (Get-Rows $r).Count -eq 0) $r.Text
$clip = @{ target_athlete = $a.Id; target_plan = $a.Plan; target_sid = $sid; target_clip = 'x' } | ConvertTo-Json
$r = Invoke-Api POST '/rest/v1/rpc/mark_clip_removed' $a.Token $clip
Test-That "can't use the coach's video remover" ($r.Status -eq 403) $r.Status
foreach ($t in 'food_settings', 'food_entries', 'food_days', 'food_saved') {
  $r = Invoke-Api GET "/rest/v1/$($t)?select=athlete_id&athlete_id=neq.$($a.Id)" $a.Token
  Test-That "can't see anyone else's $t" ($r.Ok -and (Get-Rows $r).Count -eq 0) $r.Text
}
$food = @{ athlete_id = $b.Id; day = '2027-01-08'; name = 'Security test'; amount = 1; unit = ''; kcal = 1; protein = 0; carbs = 0; fat = 0; base = @{ amount = 1 } } | ConvertTo-Json
$r = Invoke-Api POST '/rest/v1/food_entries' $a.Token $food
Test-That "can't add food for B" (-not $r.Ok) $r.Status
$foodOn = @{ target = $a.Id; turn_on = $true; new_kcal = $null; new_protein = $null; new_carbs = $null; new_fat = $null } | ConvertTo-Json
$r = Invoke-Api POST '/rest/v1/rpc/set_food' $a.Token $foodOn
Test-That "can't switch on Food" ($r.Status -eq 403) $r.Status
$null = Invoke-Api DELETE '/storage/v1/object/form-videos' $a.Token (@{ prefixes = @($b.File, $a.File) } | ConvertTo-Json)
$r = Invoke-Api POST "/storage/v1/object/sign/form-videos/$($b.File)" $b.Token '{"expiresIn":60}'
Test-That "can't delete B's file" $r.Ok $r.Status

Write-Host "`nSomeone who isn't logged in gets nothing"
foreach ($t in 'profiles', 'plans', 'logs', 'own_workouts', 'plan_history', 'readiness', 'history', 'agreements', 'food_settings', 'food_entries', 'food_days', 'food_saved') {
  $r = Invoke-Api GET "/rest/v1/$t" $null
  Test-That "$t refused" (-not $r.Ok) "$($r.Status) $($r.Text)"
}
$r = Invoke-Api POST '/rest/v1/rpc/mark_clip_removed' $null $clip
Test-That 'video remover refused' (-not $r.Ok) $r.Status
$r = Invoke-Api POST '/rest/v1/rpc/set_garmin_consent' $null '{"agree":true}'
Test-That 'Garmin answer refused' (-not $r.Ok) $r.Status
$r = Invoke-Api POST '/rest/v1/rpc/change_plan' $null $change
Test-That 'plan changer refused' (-not $r.Ok) $r.Status
$r = Invoke-Api POST '/rest/v1/rpc/food_call' $null '{}'
Test-That 'food lookups refused' (-not $r.Ok) $r.Status
foreach ($kind in 'public', 'authenticated') {
  $r = Invoke-Api GET "/storage/v1/object/$kind/form-videos/$($b.File)" $null
  Test-That "file refused ($kind address)" (-not $r.Ok) $r.Status
}
$r = Invoke-Api POST '/auth/v1/signup' $null (@{ email = "nobody-$(Get-Random)@example.com"; password = [guid]::NewGuid().ToString() } | ConvertTo-Json)
Test-That "strangers can't sign themselves up" (-not $r.Ok) 'Turn off "Allow new users to sign up" in Supabase'

Write-Host "`nB's data is unharmed"
$rows = Get-Rows (Invoke-Api GET "/rest/v1/logs?select=notes" $b.Token)
Test-That "B's log is unchanged" ($rows.Count -ge 1 -and @($rows | Where-Object { $_.notes -eq 'intruder' }).Count -eq 0) ''

$rows = Get-Rows (Invoke-Api GET "/rest/v1/own_workouts?id=eq.$($b.Own)&select=notes" $b.Token)
Test-That "B's workout is still there, unchanged" ($rows.Count -eq 1 -and $rows[0].notes -eq '') ''

if ($script:failed) { Write-Host "`n$($script:failed) of $($script:count) FAILED. Don't put real data in until these are fixed." -ForegroundColor Red; exit 1 }
Write-Host "`nAll $($script:count) checks passed." -ForegroundColor Green
