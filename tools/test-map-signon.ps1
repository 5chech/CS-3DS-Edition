param(
    [Parameter(Mandatory)][string]$EmulatorDirectory,
    [Parameter(Mandatory)][string]$Executable,
    [Parameter(Mandatory)][string[]]$Maps,
    [Parameter(Mandatory)][string]$Report,
    [switch]$ExerciseMatch,
    [switch]$TraceSpawns,
    [switch]$ExerciseBot,
    [switch]$ExerciseFactionMenu,
    [ValidateSet(1,3,5,7,9)][int]$BotCount = 1,
    [ValidateRange(0,3)][int]$BotDifficulty = 0,
    [string]$ThenMap,
    [string[]]$FollowMaps = @(),
    [switch]$RecreateServer,
    # Leave each match through the main menu, as the pause menu does, before the next map.
    [switch]$ViaMenu,
    [ValidateSet(1,3,5,7,9)][int]$FollowBotCount,
    [switch]$FastOffline,
    # Stay in the main menu first, as a player does. Needs -ExerciseBot.
    [ValidateRange(0,120)][int]$MenuSeconds = 0,
    [int]$TimeoutSeconds = 900
)
$ErrorActionPreference = 'Stop'
if ($ThenMap -and $FollowMaps.Count) { throw 'Use ThenMap or FollowMaps, not both.' }
if ($ThenMap) { $FollowMaps = @($ThenMap) }
if ($FollowMaps.Count -and (!$ExerciseMatch -or $Maps.Count -ne 1 -or @($FollowMaps | Where-Object { $_ -notmatch '^[a-z0-9_]+$' }).Count)) {
    throw 'A map sequence needs one starting map, match mode and valid map names.'
}
if ($ThenMap -and (!$ExerciseMatch -or $Maps.Count -ne 1 -or $ThenMap -notmatch '^[a-z0-9_]+$')) {
    throw 'A two-map session needs one starting map, -ExerciseMatch, and a valid second map.'
}
if ($ExerciseBot -and (!$ExerciseMatch -or $Maps.Count -lt 1)) { throw 'Bot checks require match mode.' }
if ($FollowBotCount -and (!$RecreateServer -or !$ExerciseBot)) { throw "FollowBotCount requires a recreated bot match." }
if ($ViaMenu -and !$RecreateServer) { throw 'ViaMenu requires RecreateServer.' }
if ($RecreateServer -and !$FollowMaps.Count) { throw "RecreateServer requires a map sequence." }
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$buildRoot = (Resolve-Path (Join-Path $project 'build')).Path + '\'
$emu = (Resolve-Path -LiteralPath $EmulatorDirectory).Path
if (!$emu.StartsWith($buildRoot,[StringComparison]::OrdinalIgnoreCase)) { throw 'Use a disposable portable emulator inside build.' }
& (Join-Path $PSScriptRoot 'set-emulator-realtime.ps1') -EmulatorDirectory $emu
$timingConfig=Join-Path $emu 'user/config/qt-config.ini'
$priorTiming=[IO.File]::ReadAllBytes($timingConfig)
$sd = Join-Path $emu 'user/sdmc/3ds/cs3ds'
$cfgDir = Join-Path $sd 'runtime/cstrike/userconfig.d'
$packed = Test-Path -LiteralPath (Join-Path $sd 'runtime/cstrike/pak0.pak') -PathType Leaf
$loose = (Test-Path -LiteralPath (Join-Path $sd 'runtime/cstrike/delta.lst') -PathType Leaf) -and
         (Test-Path -LiteralPath (Join-Path $sd 'runtime/cstrike/models/v_knife.mdl') -PathType Leaf)
if (!$packed -and !$loose) { throw 'Private emulator game data missing.' }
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
    # Faster allocator/lifetime coverage only. Never use this mode to measure
    # frame rate, input latency, or network compatibility. Restore 100% afterward.
    if ($FastOffline) {
        $timing=[IO.File]::ReadAllText($timingConfig)
        $timing=[regex]::Replace($timing,'(?m)^frame_limit=.*$','frame_limit=0')
        [IO.File]::WriteAllText($timingConfig,$timing)
    }
    if ($createdFlag) { [IO.File]::WriteAllText($mixerFlag,'') }
    foreach ($map in $Maps) {
        if ($map -notmatch '^[a-z0-9_]+$') { throw 'Invalid map name.' }
        $scriptLines = @('wait','wait','set cz_lan_match 0')
        if ($TraceSpawns) { $scriptLines += 'set cz_trace_spawns 1' }
        if ($ExerciseMatch) {
            $scriptLines += 'set cz_test_match 1'
            $scriptLines += 'alias cz_pause "wait;wait;wait;wait;wait"'
            $scriptLines += 'alias cz_settle "cz_pause;cz_pause;cz_pause;cz_pause"'
            $scriptLines += 'alias cz_finish "echo CZMAP_MATCH_END;quit"'
            if ($FollowMaps.Count) {
                $scriptLines += 'alias cz_last "echo CZMAP_MATCH_END;quit"'
                $players = if ($FollowBotCount) { $FollowBotCount+1 } elseif ($ExerciseBot) { $BotCount+1 } else { 2 }
                $change = if ($RecreateServer) { "endgame;menu_connectionprogress localserver;wait;wait;wait;maxplayers $players;latch;map " } else { 'map ' }
                $botSetup = if ($FollowBotCount) { "set cz_bot_count $FollowBotCount;set cz_team_target $(($FollowBotCount+1)/2);set cz_bot_match 1;" } elseif ($ExerciseBot) { 'set cz_bot_match 1;' } else { '' }
                if ($ViaMenu) { $change = 'endgame;wait;menu_main;cz_settle;cz_settle;cz_settle;memlist;wait;' + ($change -replace '^endgame;','') }
                for ($step=0; $step -lt $FollowMaps.Count; $step++) {
                    $next = if ($step+1 -eq $FollowMaps.Count) { 'cz_last' } else { "cz_stage$($step+1)" }
                    $scriptLines += ('alias cz_stage'+$step+' "echo CZMAP_STAGE'+$step+';alias cz_finish '+$next+';set cz_test_match 1;'+$botSetup+$change+$FollowMaps[$step]+'"')
                }
                $scriptLines += 'alias cz_finish cz_stage0'
            }
            $scriptLines += 'alias cz_mapcheck_play "cz_settle;jointeam 2;cz_settle;joinclass 1;cz_settle;cz_settle;cz_settle;cz_settle;+attack;cz_pause;-attack;cz_settle;cz_finish"'
        }
        if ($ExerciseBot) {
            $scriptLines += 'set cz_bot_match 1'
            $scriptLines += "maxplayers $($BotCount+1);latch;set cz_bot_count $BotCount;set cz_bot_level $BotDifficulty;set cz_fill_bots 1;set cz_team_target $(($BotCount+1)/2)"
            $scriptLines += 'alias cz_patrol "cz_settle;cz_settle;cz_settle;cz_settle;cz_settle;cz_settle;cz_settle;cz_settle"'
            $botMatch = 'alias cz_mapcheck_play "cz_settle;jointeam 2;cz_settle;joinclass 1;cz_settle;+attack;cz_pause;-attack;+forward;cz_patrol;-forward;cz_patrol;cz_patrol;cz_patrol;cz_patrol;cz_patrol;cz_finish"'
            $scriptLines += $botMatch

        }
        if ($ExerciseFactionMenu) {
            $scriptLines += 'set _vgui_menus 1'
        }
        if ($MenuSeconds) {
            $scriptLines += 'alias cz_second "cz_settle;cz_settle;cz_settle"'
            $scriptLines += 'alias cz_ten "cz_second;cz_second;cz_second;cz_second;cz_second;cz_second;cz_second;cz_second;cz_second;cz_second"'
            $scriptLines += ((@('cz_ten') * [math]::Ceiling($MenuSeconds/10)) -join ';') + ";map $map"
        }
        else { $scriptLines += "map $map" }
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
            $targetMap = if ($FollowMaps.Count) { $FollowMaps[-1] } else { $map }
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
                        if ($audio -and $sessions.Count -eq (1+$FollowMaps.Count) -and
                            @($sessions | Where-Object { $_ -notmatch 'phase=active_weapon .*clip=[1-9]' -or $_ -notmatch 'phase=class_begin slot=1 team=2' }).Count -eq 0) {
                            $status = 'armed'
                            if ($ExerciseBot) {
                                $status = 'bot_incomplete'
                                if (@($sessions | Where-Object {
                                    $_ -notmatch 'phase=bot_navigation areas=[1-9]' -or
                                    $_ -notmatch 'phase=bot_joined team=1'
                                }).Count -eq 0 -and $phases -match 'phase=bot_move') { $status = 'bot_moving' }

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
        if ($ExerciseFactionMenu -and $status -eq 'bot_moving' -and
            !(Select-String -LiteralPath $phasePath -SimpleMatch 'phase=bottom_faction_menu' -Quiet)) {
            $status = 'faction_menu_missing'
        }
        $entry = [ordered]@{map=$map;then=$FollowMaps;recreate=[bool]$RecreateServer;viaMenu=[bool]$ViaMenu;fastOffline=[bool]$FastOffline;status=$status;detail=$why;audioMixer=$audio;shotEvent=$fired;botAttack=$botFired;console=$log.Name;sha256=$hash;seconds=[math]::Round($timer.Elapsed.TotalSeconds,1)}
        $entry | ConvertTo-Json -Compress | Add-Content -LiteralPath $reportPath
        $expected = if ($ExerciseBot) { 'bot_moving' } elseif ($ExerciseMatch) { 'armed' } else { 'signon' }
        if ($status -ne $expected) { $failedMaps += "$map ($status)" }
        Write-Output "$map $status ($($entry.seconds)s)"
    }
} finally {
    if($FastOffline){[IO.File]::WriteAllBytes($timingConfig,$priorTiming)}
    if($createdTestFlag){Remove-Item -LiteralPath $testFlag -ErrorAction SilentlyContinue}
    if ($createdFlag -and (Test-Path -LiteralPath $mixerFlag)) { Remove-Item -LiteralPath $mixerFlag }
    if ($null -ne $prior) { [IO.File]::WriteAllBytes($cfg,[byte[]]$prior) }
    elseif (Test-Path -LiteralPath $cfg) { Remove-Item -LiteralPath $cfg }
}
if ($failedMaps.Count) { throw ("Map check failed for " + ($failedMaps -join ", ")) }
