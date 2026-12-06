param(
    [Parameter(Mandatory)][string]$EmulatorDirectory,
    [Parameter(Mandatory)][string]$Executable,
    [Parameter(Mandatory)][string[]]$Maps,
    [Parameter(Mandatory)][string]$Report,
    [switch]$ExerciseMatch,
    [switch]$TraceSpawns,
    [switch]$ExerciseBot,
    [ValidateSet(1,3,5)][int]$BotCount = 1,
    [ValidateRange(0,3)][int]$BotDifficulty = 0,
    [string]$ThenMap,
    [switch]$RecreateServer,
    [int]$TimeoutSeconds = 900
)
$ErrorActionPreference = 'Stop'
if ($ThenMap -and (!$ExerciseMatch -or $Maps.Count -ne 1 -or $ThenMap -notmatch '^[a-z0-9_]+$')) {
    throw 'A two-map session needs one starting map, -ExerciseMatch, and a valid second map.'
}
if ($ExerciseBot -and (!$ExerciseMatch -or $ThenMap -or $Maps.Count -lt 1)) { throw 'Bot checks require match mode without a map transition.' }
if ($RecreateServer -and !$ThenMap) { throw "RecreateServer requires ThenMap." }
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$buildRoot = (Resolve-Path (Join-Path $project 'build')).Path + '\'
$emu = (Resolve-Path -LiteralPath $EmulatorDirectory).Path
if (!$emu.StartsWith($buildRoot,[StringComparison]::OrdinalIgnoreCase)) { throw 'Use a disposable portable emulator inside build.' }
& (Join-Path $PSScriptRoot 'set-emulator-realtime.ps1') -EmulatorDirectory $emu
$sd = Join-Path $emu 'user/sdmc/3ds/cz3ds'
$cfgDir = Join-Path $sd 'runtime/cstrike/userconfig.d'
if (!(Test-Path -LiteralPath (Join-Path $sd 'runtime/cstrike/pak0.pak'))) { throw 'Private emulator game data missing.' }
New-Item -ItemType Directory -Force -Path $cfgDir | Out-Null
$cfg = Join-Path $cfgDir 'mapcheck.cfg'
$prior = if (Test-Path -LiteralPath $cfg) { [IO.File]::ReadAllBytes($cfg) }
$binary = (Resolve-Path -LiteralPath $Executable).Path
$reportPath = [IO.Path]::GetFullPath($Report)
if ((Test-Path -LiteralPath $reportPath) -or !$reportPath.StartsWith($buildRoot,[StringComparison]::OrdinalIgnoreCase)) { throw 'Choose a fresh report inside build.' }
$testFlag=Join-Path $sd 'runtime/cstrike/cz-test-mode.flag'
$createdTestFlag=!(Test-Path $testFlag)
if($createdTestFlag){[IO.File]::WriteAllText($testFlag,'')}
$mixerFlag = Join-Path $sd 'runtime/cstrike/cz-mapcheck-mixer.flag'
$createdFlag = $ExerciseMatch -and !(Test-Path -LiteralPath $mixerFlag)
$hash = (Get-FileHash -LiteralPath $binary).Hash.ToLowerInvariant()
$failedMaps = @()
try {
    if ($createdFlag) { [IO.File]::WriteAllText($mixerFlag,'') }
    foreach ($map in $Maps) {
        if ($map -notmatch '^[a-z0-9_]+$') { throw 'Invalid map name.' }
        $scriptLines = @('wait','wait')
        if ($TraceSpawns) { $scriptLines += 'set cz_trace_spawns 1' }
        if ($ExerciseMatch) {
            $scriptLines += 'set cz_test_match 1'
            $scriptLines += 'alias cz_pause "wait;wait;wait;wait;wait"'
            $scriptLines += 'alias cz_settle "cz_pause;cz_pause;cz_pause;cz_pause"'
            $scriptLines += 'alias cz_finish "echo CZMAP_MATCH_END;quit"'
            if ($ThenMap) {
                $scriptLines += 'alias cz_last "echo CZMAP_MATCH_END;quit"'
                $change = if ($RecreateServer) { 'endgame;menu_connectionprogress localserver;wait;wait;wait;maxplayers 2;latch;map ' } else { 'map ' }
                $scriptLines += ('alias cz_finish "echo CZMAP_STAGE1;alias cz_finish cz_last;set cz_test_match 1;' + $change + $ThenMap + '"')
            }
            $scriptLines += 'alias cz_mapcheck_play "cz_settle;jointeam 2;cz_settle;joinclass 1;cz_settle;cz_settle;cz_settle;cz_settle;+attack;cz_pause;-attack;cz_settle;cz_finish"'
        }
        if ($ExerciseBot) {
            $scriptLines += 'set cz_bot_match 1'
            $scriptLines += "maxplayers $($BotCount+1);latch;set cz_bot_count $BotCount;set cz_bot_level $BotDifficulty"
            $scriptLines += 'alias cz_patrol "cz_settle;cz_settle;cz_settle;cz_settle;cz_settle;cz_settle;cz_settle;cz_settle"'
            $botMatch = 'alias cz_mapcheck_play "cz_settle;jointeam 2;cz_settle;joinclass 1;cz_settle;+attack;cz_pause;-attack;+forward;cz_patrol;-forward;cz_patrol;cz_patrol;cz_patrol;cz_patrol;cz_patrol;cz_finish"'
            $scriptLines += $botMatch
        }
        $scriptLines += "map $map"
        [IO.File]::WriteAllLines($cfg,$scriptLines)
        $priorLogs = @(Get-ChildItem -LiteralPath $sd -Filter 'engine-*-console.log' | ForEach-Object Name)
        $q = Start-Process -FilePath (Join-Path $emu 'azahar.exe') -WorkingDirectory $emu -ArgumentList ('"'+$binary+'"') -WindowStyle Hidden -PassThru
        $timer = [Diagnostics.Stopwatch]::StartNew()
        $status = 'timeout'
        $log = $null
        $why = ''
        $audio = $false
        $fired = $false
        $botFired = $false
        try {
            $targetMap = if ($ThenMap) { $ThenMap } else { $map }
            while ($timer.Elapsed.TotalSeconds -lt $TimeoutSeconds) {
                Start-Sleep -Milliseconds 500
                if (!$log) { $log = Get-ChildItem -LiteralPath $sd -Filter 'engine-*-console.log' | Where-Object { $_.Name -notin $priorLogs } | Select-Object -First 1 }
                if ($log) {
                    $phasePath = $log.FullName.Replace('-console.log','.log')
                    $tail = (Get-Content -LiteralPath $phasePath -Tail 12) -join [Environment]::NewLine
                    $console = (Get-Content -LiteralPath $log.FullName -Tail 35) -join [Environment]::NewLine
                    if ($tail -match 'phase=(fatal_error|allocation_failed|gpu_allocation_failed|preflight_failed)' -or $console -match '(?im)^.*(Host_Error:|Xash Error:|out of memory|AllocBlock: full).*$') {
                        $status='error'; $why = ($console -split '\r?\n' | Select-Object -Last 4) -join ' '; break
                    }
                    if ($ExerciseMatch -and $tail -match 'phase=process_exit failed=0' -and
                        (Select-String -LiteralPath $log.FullName -SimpleMatch 'CZMAP_MATCH_END' -Quiet) -and
                        (Select-String -LiteralPath $phasePath -SimpleMatch "phase=map_begin map=$targetMap" -Quiet) -and
                        (Select-String -LiteralPath $phasePath -SimpleMatch 'phase=class_begin slot=1 team=2' -Quiet) -and
                        (Select-String -LiteralPath $phasePath -SimpleMatch 'phase=heartbeat' -Quiet) -and
                        (Select-String -LiteralPath $log.FullName -SimpleMatch 'Signon network traffic:' -Quiet)) {
                        $status = 'class_selected'
                        $phases = Get-Content -LiteralPath $phasePath -Raw
                        $sessions = @($phases -split 'phase=map_begin map=' | Select-Object -Skip 1)
                        $botFired = $phases -match 'phase=bot_attack'
                        $audio = $phases -match 'phase=audio_(test_mixer|init result=0x00000000)'
                        $fired = $sessions.Count -gt 0 -and @($sessions | Where-Object { $_ -notmatch 'phase=weapon_timing event=events/[^ ]+' }).Count -eq 0
                        if ($audio -and $sessions.Count -eq $(if ($ThenMap) { 2 } else { 1 }) -and
                            @($sessions | Where-Object { $_ -notmatch 'phase=active_weapon .*clip=[1-9]' -or $_ -notmatch 'phase=class_begin slot=1 team=2' }).Count -eq 0) {
                            $status = 'armed'
                            if ($ExerciseBot) {
                                $status = 'bot_incomplete'
                                if ($phases -match 'phase=bot_navigation areas=[1-9]' -and
                                    $phases -match 'phase=bot_joined team=1' -and
                                    $phases -match 'phase=bot_move') { $status = 'bot_moving' }
                            }
                        }
                        break
                    }
                    if (!$ExerciseMatch -and $console -match 'Signon network traffic:' -and $tail -match 'phase=heartbeat' -and
                        (Select-String -LiteralPath $phasePath -SimpleMatch "phase=map_begin map=$map" -Quiet)) { $status='signon'; break }
                }
                if ($q.HasExited) { $status='exited'; break }
            }
        } finally {
            if (!$q.HasExited) { $q.Kill(); $q.WaitForExit() }
            $q.Dispose()
        }
        if ($status -in @('error','exited','timeout')) {
            $emuLog = Join-Path $emu 'user/log/azahar_log.txt'
            if (Test-Path -LiteralPath $emuLog) {
                Copy-Item -LiteralPath $emuLog -Destination ($reportPath + '.' + $map + '.emulator.log')
            }
        }
        $entry = [ordered]@{map=$map;then=$ThenMap;recreate=[bool]$RecreateServer;status=$status;detail=$why;audioMixer=$audio;shotEvent=$fired;botAttack=$botFired;console=$log.Name;sha256=$hash;seconds=[math]::Round($timer.Elapsed.TotalSeconds,1)}
        $entry | ConvertTo-Json -Compress | Add-Content -LiteralPath $reportPath
        $expected = if ($ExerciseBot) { 'bot_moving' } elseif ($ExerciseMatch) { 'armed' } else { 'signon' }
        if ($status -ne $expected) { $failedMaps += "$map ($status)" }
        Write-Output "$map $status ($($entry.seconds)s)"
    }
} finally {
    if($createdTestFlag){Remove-Item -LiteralPath $testFlag -ErrorAction SilentlyContinue}
    if ($createdFlag -and (Test-Path -LiteralPath $mixerFlag)) { Remove-Item -LiteralPath $mixerFlag }
    if ($null -ne $prior) { [IO.File]::WriteAllBytes($cfg,[byte[]]$prior) }
    elseif (Test-Path -LiteralPath $cfg) { Remove-Item -LiteralPath $cfg }
}
if ($failedMaps.Count) { throw ("Map check failed for " + ($failedMaps -join ", ")) }
