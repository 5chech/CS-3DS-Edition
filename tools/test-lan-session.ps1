param([Parameter(Mandatory)][string]$Executable,[string]$Map='de_dust2',[int]$TeamSize=2,[ValidateSet(1,2)][int]$JoinTeam=1,[Parameter(Mandatory)][string]$Report)
$ErrorActionPreference='Stop'
$project=(Get-Location).Path
$root=(Resolve-Path build/lan-validation).Path
$binary=(Resolve-Path $Executable).Path
$reportPath=[IO.Path]::GetFullPath($Report)
if(!$reportPath.StartsWith((Join-Path $project 'build')+'\') -or (Test-Path $reportPath)){throw 'Fresh report inside build required'}
if($Map -notmatch '^[a-z0-9_]+$' -or $TeamSize -lt 1 -or $TeamSize -gt 3){throw 'Invalid map/team size'}
$pass=[guid]::NewGuid().ToString('N')
function Read-Shared([string]$path) {
 $stream=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite)
 $reader=[IO.StreamReader]::new($stream)
 try { return $reader.ReadToEnd() } finally {$reader.Dispose()}
}
function Send-Packet([string]$message) {
 $udp=[Net.Sockets.UdpClient]::new();$udp.Client.ReceiveTimeout=3000
 try {
  $bytes=[byte[]](@(255,255,255,255)+[Text.Encoding]::ASCII.GetBytes($message+"`n"))
  $null=$udp.Send($bytes,$bytes.Length,'127.0.0.1',27015)
  $remote=[Net.IPEndPoint]::new([Net.IPAddress]::Any,0)
  return [Text.Encoding]::ASCII.GetString($udp.Receive([ref]$remote))
 } finally {$udp.Dispose()}
}
$processes=@{}
$logs=@{}
try {
 foreach($role in @('host','join')) {
  $prior=Join-Path $root "$role-process.json"
  if(Test-Path $prior){$record=Get-Content $prior -Raw|ConvertFrom-Json;$p=Get-Process -Id $record.pid -ErrorAction SilentlyContinue;if($p -and $p.Path -eq "$root\$role\azahar.exe"){$p.Kill();$p.WaitForExit()}}
 }
 foreach($role in @('host','join')) {
  $dir=Join-Path $root $role
  $sd=Join-Path $dir 'user/sdmc/3ds/cz3ds'
  $priorNames=@(Get-ChildItem $sd -Filter '*-0.log'|ForEach-Object Name)
  $lines=@('wait','wait','set cz_test_match 1','alias cz_pause "wait;wait;wait;wait;wait"','alias cz_settle "cz_pause;cz_pause;cz_pause;cz_pause"')
  if($role -eq 'host') {
   $lines+=('rcon_password '+$pass)
   $lines+='mp_timelimit 0';$lines+='mp_maxrounds 0';$lines+='mp_winlimit 0'
   $lines+='alias cz_mapcheck_play "cz_settle;jointeam 2;cz_settle;joinclass 1;cz_settle;+attack;cz_settle;-attack;echo CZ_HOST_READY"'
   $lines+="cz_lan_host $Map $TeamSize 0"
  } else {
   $lines+='alias cz_patrol "cz_settle;cz_settle;cz_settle;cz_settle;cz_settle;cz_settle;cz_settle;cz_settle"'
   $lines+=('alias cz_mapcheck_play "cz_settle;jointeam '+$JoinTeam+';cz_settle;joinclass 1;cz_patrol;cz_patrol;cz_patrol;cz_patrol;cz_patrol;cz_patrol;+attack;cz_settle;cz_settle;-attack;echo CZ_JOIN_PLAYED;quit"')
   $lines+='cz_lan_join 127.0.0.1'
  }
  [IO.File]::WriteAllLines((Join-Path $sd 'runtime/cstrike/userconfig.d/mapcheck.cfg'),$lines)
  $processes[$role]=Start-Process -FilePath "$dir/azahar.exe" -WorkingDirectory $dir -ArgumentList ('"'+$binary+'"') -WindowStyle Hidden -PassThru
  [pscustomobject]@{pid=$processes[$role].Id;executable=$binary}|ConvertTo-Json|Set-Content (Join-Path $root "$role-process.json")
  $timer=[Diagnostics.Stopwatch]::StartNew();$found=$false;$restarted=$false
  while($timer.Elapsed.TotalSeconds -lt 95) {
   Start-Sleep -Milliseconds 500
   if(!$logs[$role]){$logs[$role]=Get-ChildItem $sd -Filter '*-0.log'|Where-Object Name -NotIn $priorNames|Select-Object -First 1}
   if($logs[$role]) {
    $phase=Read-Shared($logs[$role].FullName)
    $consolePath=$logs[$role].FullName.Replace('-0.log','-0-console.log')
    $console=if(Test-Path $consolePath){Read-Shared($consolePath)}else{''}
    if($phase -match 'phase=(fatal_error|allocation_failed|gpu_allocation_failed)' -or $phase -match 'phase=process_exit failed=1'){throw "$role runtime failure; inspect $($logs[$role].Name)"}
    if($role -eq 'host' -and $console -match 'CZ_HOST_READY'){$found=$true;break}
    if($role -eq 'join' -and !$restarted) {
     $hostProgress=Read-Shared($logs['host'].FullName)
     if($hostProgress -match 'phase=lan_population humans=2' -and $hostProgress -match ('phase=class_begin slot=1 team='+$JoinTeam+' joining=4')) {
      try{$null=Send-Packet "rcon $pass sv_restartround 1"}catch{}
      $restarted=$true
     }
    }
    if($role -eq 'join' -and $console -match 'CZ_JOIN_PLAYED' -and $phase -match 'phase=process_exit failed=0'){$found=$true;break}
   }
  }
  if(!$found){throw "$role timeout; inspect latest session log"}
  Write-Output "$role completed $Map"
  if($role -eq 'host'){
   $response=Send-Packet 'connect 48 27005 1 "\name\Old client" 0 "\cz\cs-0018"'
   if($response -notmatch 'Incompatible CZ3DS'){throw 'Version mismatch not rejected'}
  }
 }
 $hostPhase=Read-Shared($logs['host'].FullName)
 $joinPhase=Read-Shared($logs['join'].FullName)
 if($hostPhase -notmatch 'phase=lan_admitted remote=1' -or $hostPhase -notmatch 'phase=lan_population humans=2'){throw 'Remote admission/population missing'}
 if($joinPhase -notmatch 'phase=lan_preflight_ok' -or $joinPhase -notmatch 'phase=weapon_timing event=events/'){throw 'Join combat missing'}
 try{$null=Send-Packet "rcon $pass quit"}catch{}
 Start-Sleep -Milliseconds 750
 $entry=[ordered]@{map=$Map;teamSize=$TeamSize;joinTeam=$JoinTeam;status='remote_match';mismatchRejected=$true;hostLog=$logs['host'].Name;joinLog=$logs['join'].Name;sha256=(Get-FileHash $binary).Hash.ToLowerInvariant();hostPopulation=(@($hostPhase -split "`n"|Where-Object {$_ -match 'phase=lan_population'}) -join "`n");joinCleanExit=($joinPhase -match 'phase=process_exit failed=0')}
 $entry|ConvertTo-Json -Depth 4|Set-Content $reportPath
 Write-Output "PASS: real UDP remote admission, mismatch rejection, two teams, shooting and clean client exit"
} finally {
 foreach($p in $processes.Values){if(!$p.HasExited){$p.Kill();$p.WaitForExit()};$p.Dispose()}
}
