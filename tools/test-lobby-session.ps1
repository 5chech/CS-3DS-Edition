param([Parameter(Mandatory)][string]$Executable,[string]$Map='de_dust2',[ValidateRange(1,5)][int]$TeamSize=3,[ValidateSet(1,2)][int]$JoinTeam=1,[int]$Difficulty=0,[Parameter(Mandatory)][string]$Report)
$ErrorActionPreference='Stop'
$project=(Get-Location).Path
$root=(Resolve-Path build/lan-validation).Path
$binary=(Resolve-Path $Executable).Path
$reportPath=[IO.Path]::GetFullPath($Report)
if(!$reportPath.StartsWith((Join-Path $project 'build')+'\') -or (Test-Path $reportPath)){throw 'Fresh report inside build required'}
if($Map -notmatch '^[a-z0-9_]+$' -or $Difficulty -notin @(-2,0)){throw 'Invalid map/difficulty'}
$identity=(Get-Content (Join-Path (Split-Path (Split-Path $binary)) 'lan-compatibility.json') -Raw|ConvertFrom-Json).identity
$pass=[guid]::NewGuid().ToString('N')
$processes=@{};$logs=@{}
function Read-Shared([string]$path) {
 if(!(Test-Path $path)){return ''}
 $stream=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite)
 $reader=[IO.StreamReader]::new($stream)
 try{return $reader.ReadToEnd()}finally{$reader.Dispose()}
}
function Phase([string]$role){if($logs[$role]){Read-Shared $logs[$role].FullName}else{''}}
function Console([string]$role){if($logs[$role]){Read-Shared $logs[$role].FullName.Replace('-0.log','-0-console.log')}else{''}}
function Send-Packet([string]$message) {
 $udp=[Net.Sockets.UdpClient]::new();$udp.Client.ReceiveTimeout=2000
 try{
  $bytes=[byte[]](@(255,255,255,255)+[Text.Encoding]::ASCII.GetBytes($message+"`n"))
  $null=$udp.Send($bytes,$bytes.Length,'127.0.0.1',27015)
  $remote=[Net.IPEndPoint]::new([Net.IPAddress]::Any,0)
  return [Text.Encoding]::ASCII.GetString($udp.Receive([ref]$remote))
 }finally{$udp.Dispose()}
}
function Host-Command([string]$message){try{$null=Send-Packet "rcon $pass $message"}catch{}}
function Wait-For([scriptblock]$condition,[string]$description,[int]$seconds=100){
 $timer=[Diagnostics.Stopwatch]::StartNew()
 while($timer.Elapsed.TotalSeconds -lt $seconds){
  foreach($r in @('host','join')){if((Phase $r) -match 'phase=(fatal_error|allocation_failed|gpu_allocation_failed)' -or (Phase $r) -match 'message=Wi-Fi unavailable'){throw "$r runtime/network initialization failure"}}
  if(& $condition){return}
  Start-Sleep -Milliseconds 400
 }
 throw "Timeout: $description"
}
try{
 foreach($role in @('host','join')){
  $prior=Join-Path $root "$role-process.json"
  if(Test-Path $prior){$record=Get-Content $prior -Raw|ConvertFrom-Json;$p=Get-Process -Id $record.pid -ErrorAction SilentlyContinue;if($p -and $p.Path -eq "$root\$role\azahar.exe"){$p.Kill();$p.WaitForExit()}}
 }
 foreach($role in @('host','join')){
  $dir=Join-Path $root $role;$sd=Join-Path $dir 'user/sdmc/3ds/cs3ds'
  & (Join-Path $PSScriptRoot 'set-emulator-realtime.ps1') -EmulatorDirectory $dir
  $priorNames=@(Get-ChildItem $sd -Filter '*-0.log'|ForEach-Object Name)
  $lines=@('wait','wait','set cz_test_match 1','alias cz_pause "wait;wait;wait;wait;wait"','alias cz_settle "cz_pause;cz_pause;cz_pause;cz_pause"')
  if($role -eq 'host'){
   $lines+=('rcon_password '+$pass)
   $lines+='alias cz_mapcheck_play "cl_timeout 60;cz_settle;jointeam 2;cz_settle;joinclass 1;cz_settle;cmd cz_ready;cmd cz_start;echo CZ_HOST_READY"'
   $lines+="cz_lan_host $Map $TeamSize $Difficulty"
  }else{
   $lines+='cl_timeout 5'
   $lines+='alias cz_patrol "cz_settle;cz_settle;cz_settle;cz_settle;cz_settle;cz_settle;cz_settle;cz_settle"'
   $lines+=('alias cz_mapcheck_play "cz_settle;jointeam '+$JoinTeam+';cz_settle;joinclass 1;cz_settle;cmd cz_start;cmd cz_joining;cmd cz_ready;echo CZ_JOIN_READY;cz_patrol;cz_patrol;cz_patrol;cz_patrol;cz_patrol;cz_patrol;+attack;cz_settle;cz_settle;-attack;echo CZ_JOIN_PLAYED"')
   $lines+='cz_lan_join 127.0.0.1'
  }
  [IO.File]::WriteAllText((Join-Path $sd 'runtime/cstrike/cz-test-mode.flag'),'')
  [IO.File]::WriteAllLines((Join-Path $sd 'runtime/cstrike/userconfig.d/mapcheck.cfg'),$lines)
  $processes[$role]=Start-Process -FilePath "$dir/azahar.exe" -WorkingDirectory $dir -ArgumentList ('"'+$binary+'"') -WindowStyle Hidden -PassThru
  [pscustomobject]@{pid=$processes[$role].Id;executable=$binary}|ConvertTo-Json|Set-Content (Join-Path $root "$role-process.json")
  Wait-For { $logs[$role]=Get-ChildItem $sd -Filter '*-0.log'|Where-Object Name -NotIn $priorNames|Select-Object -First 1;!!$logs[$role] } "$role log"
  if($role -eq 'host'){
   Wait-For {(Console host) -match 'CZ_HOST_READY'} 'host alone ready'
   Wait-For {(Phase host) -match 'phase=lobby_ready player=1 ready=1'} 'listen host ready in slot 1' 15
   Wait-For {(Phase host) -match 'phase=stationary_sample player=1 .*sample=2'} 'frozen host sample'
   if((Phase host) -match 'phase=lobby_started'){throw 'Started with only one human'}
   Wait-For {(Phase host) -match ('phase=lan_population humans=1 bots='+($TeamSize*2-1)+' target='+($TeamSize*2-1)+' ct='+$TeamSize+' t='+$TeamSize)} 'full teams before human admission'
   $response=Send-Packet 'connect 48 27005 1 "\name\Old client" 0 "\cz\cs-0019"'
   if($response -notmatch 'Incompatible CS 3DS Edition'){throw 'Old build not rejected'}
   Host-Command 'cmd cz_joining'
   Wait-For {(Phase host) -match 'phase=lobby_joining open=0'} 'close joining'
   $response=Send-Packet ('connect 48 27005 1 "\name\Closed client" 0 "\cz\'+$identity+'"')
   if($response -notmatch 'Host has closed joining'){throw "Closed joining guard failed: $response"}
   Host-Command 'cmd cz_joining'
   Wait-For {([regex]::Matches((Phase host),'phase=lobby_joining open=1')).Count -eq 1} 'reopen joining'
  }
 }
 Wait-For {(Phase host) -match 'phase=lobby_ready player=(?:[2-9]|[12][0-9]|3[0-2]) ready=1'} 'remote ready'
 if((Phase host) -match 'phase=lobby_started' -or ([regex]::Matches((Phase host),'phase=lobby_joining open=0')).Count -ne 1){throw 'Client changed host-only state'}
 Host-Command 'cmd cz_ready';Host-Command 'cmd cz_start'
 Wait-For {(Phase host) -match 'phase=lobby_ready player=1 ready=0'} 'host unready'
 if((Phase host) -match 'phase=lobby_started'){throw 'Started with unready host'}
 Host-Command 'cmd cz_ready';Host-Command 'cmd cz_start'
 Wait-For {(Phase host) -match 'phase=lobby_started humans=2'} 'start with everyone ready'
 Wait-For {(Console join) -match 'CZ_JOIN_PLAYED' -and (Phase join) -match 'phase=weapon_timing event=events/'} 'remote shooting' 100
 Wait-For {(Phase host) -match ('phase=lan_population humans=2 bots='+($TeamSize*2-2)+' target='+($TeamSize*2-2)+' ct='+$TeamSize+' t='+$TeamSize)} 'full teams after human admission'
 if((Phase host) -notmatch 'phase=lan_bot_slot_reclaimed'){throw 'No verified bot slot reclaimed'}
 if((Console host) -match 'Unable to create bot: pfnCreateFakeClient'){throw 'Bot attempted to take pending human slot'}
 if((Phase join) -notmatch 'phase=lan_load_complete seconds=[0-9.]+ keepalives=[1-9]'){throw 'No cold-load keepalive evidence'}
 $before=Phase host
 if($before -notmatch 'phase=lan_population humans=2'){throw 'Two human population missing'}
 if($Difficulty -eq -2){
  $samples=[regex]::Matches(($before -split 'phase=lobby_started')[-1],'phase=stationary_sample player=(\d+) bot=1 sample=(\d) x=([-\d.]+) y=([-\d.]+) frozen=1 buttons=0')
  $pairs=0
  foreach($group in ($samples|Group-Object {$_.Groups[1].Value})){
   if($group.Count -ge 2){$a=$group.Group[0];$b=$group.Group[1];if($a.Groups[3].Value -ne $b.Groups[3].Value -or $a.Groups[4].Value -ne $b.Groups[4].Value){throw 'Neutral bot moved'};$pairs++}
  }
  if($pairs -lt 1 -or $before -match 'phase=bot_attack'){throw 'Neutral stationary evidence missing or attacked'}
 }
 $balanceOffset=(Phase host).Length
 Host-Command 'cmd jointeam 1';Start-Sleep -Seconds 1;Host-Command 'cmd joinclass 1'
 Start-Sleep -Seconds 1;Host-Command 'sv_restartround 1'
 Wait-For { ((Phase host).Substring($balanceOffset)) -match ('phase=lan_population humans=2 bots='+($TeamSize*2-2)+' target='+($TeamSize*2-2)+' ct='+$TeamSize+' t='+$TeamSize) } 'team-switch rebalance at next round'
 Host-Command 'quit'
 Wait-For {(Phase join) -match 'phase=lan_host_left'} 'client host-ended notice'
 Wait-For {(Phase host) -match 'phase=process_exit failed=0'} 'clean host exit'
 [ordered]@{status='lobby_match_pass';map=$Map;teamSize=$TeamSize;joinTeam=$JoinTeam;mismatchRejected=$true;difficulty=$Difficulty;sha256=(Get-FileHash $binary).Hash.ToLowerInvariant();hostLog=$logs.host.Name;joinLog=$logs.join.Name;soloStartBlocked=$true;clientHostCommandsBlocked=$true;unreadyStartBlocked=$true;closedJoinBlocked=$true;everyoneReadyStarted=$true;remoteFired=$true;loadingTimeoutTestSeconds=5;loadingKeepalives=$true;noPendingBotAttempts=$true;fullTeamsBeforeJoin=$true;botSlotReclaimed=$true;fullTeamsAfterJoin=$true;teamSwitchRebalanced=$true;hostExitNotice=$true;hostCleanExit=$true}|ConvertTo-Json|Set-Content $reportPath
 Write-Output 'PASS: real UDP ready/unready/start authority, closed joining, match combat and host-ended notice'
}finally{foreach($role in @('host','join')){Remove-Item -LiteralPath (Join-Path $root "$role/user/sdmc/3ds/cs3ds/runtime/cstrike/cz-test-mode.flag") -ErrorAction SilentlyContinue};foreach($p in $processes.Values){if(!$p.HasExited){$p.Kill();$p.WaitForExit()};$p.Dispose()}}
