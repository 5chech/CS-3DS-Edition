param([Parameter(Mandatory)][string]$Executable,[Parameter(Mandatory)][string]$Report,[string]$Map='de_train')
$ErrorActionPreference='Stop'
$project=(Get-Location).Path
$emu=(Resolve-Path build/lan-validation/host).Path
$sd=Join-Path $emu 'user/sdmc/3ds/cz3ds'
$binary=(Resolve-Path $Executable).Path
$reportPath=[IO.Path]::GetFullPath($Report)
if(!$reportPath.StartsWith((Join-Path $project 'build')+'\') -or (Test-Path $reportPath)){throw 'Fresh report inside build required'}
if($Map -notmatch '^[a-z0-9_]+$'){throw 'Invalid map'}
& "$PSScriptRoot/set-emulator-realtime.ps1" -EmulatorDirectory $emu
$cfg=Join-Path $sd 'runtime/cstrike/userconfig.d/mapcheck.cfg'
$flag=Join-Path $sd 'runtime/cstrike/cz-test-mode.flag'
$prior=if(Test-Path $cfg){[IO.File]::ReadAllBytes($cfg)}
$createdFlag=!(Test-Path $flag)
$password=[guid]::NewGuid().ToString('N')
$log=$null;$process=$null
function Read-Log([switch]$Console){
 if(!$log){return ''}
 $path=if($Console){$log.FullName.Replace('-0.log','-0-console.log')}else{$log.FullName}
 if(!(Test-Path $path)){return ''}
 $stream=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite)
 $reader=[IO.StreamReader]::new($stream)
 try{return $reader.ReadToEnd()}finally{$reader.Dispose()}
}
function Wait-For([scriptblock]$check,[string]$description,[int]$seconds=900){
 $timer=[Diagnostics.Stopwatch]::StartNew()
 while($timer.Elapsed.TotalSeconds -lt $seconds){
  if((Read-Log) -match 'phase=(fatal_error|allocation_failed|gpu_allocation_failed)' -or (Read-Log) -match 'message=Wi-Fi unavailable'){throw 'Runtime or test transport failure'}
  if(& $check){return}
  if($process.HasExited){throw 'Emulator exited unexpectedly'}
  Start-Sleep -Milliseconds 300
 }
 throw "Timeout: $description"
}
function Send-Command([string]$cmd){
 $udp=[Net.Sockets.UdpClient]::new();$udp.Client.ReceiveTimeout=1000
 try{
  $bytes=[byte[]](@(255,255,255,255)+[Text.Encoding]::ASCII.GetBytes("rcon $password $cmd`n"))
  $null=$udp.Send($bytes,$bytes.Length,'127.0.0.1',27015)
  $remote=[Net.IPEndPoint]::new([Net.IPAddress]::Any,0)
  try{$null=$udp.Receive([ref]$remote)}catch{}
 }finally{$udp.Dispose()}
}
try{
 $old=@(Get-ChildItem $sd -Filter '*-0.log'|ForEach-Object Name)
 if($createdFlag){[IO.File]::WriteAllText($flag,'')}
 # Open the loopback command transport, then recreate with the actual offline
 # policy. No long wait aliases may block the bot manager's queued kick commands.
 $lines=@('wait','wait','set cz_test_match 1',('rcon_password '+$password),
  'alias cz_offline_play "echo CZ_OFFLINE_READY"',
  ('alias cz_mapcheck_play "alias cz_mapcheck_play cz_offline_play;endgame;set cz_lan_match 0;set cz_bot_match 1;set cz_test_match 1;map '+$Map+'"'),
  ('cz_lan_host '+$Map+' 1 -2'))
 [IO.File]::WriteAllLines($cfg,$lines)
 $process=Start-Process "$emu/azahar.exe" -WorkingDirectory $emu -ArgumentList ('"'+$binary+'"') -WindowStyle Hidden -PassThru
 Wait-For {$script:log=Get-ChildItem $sd -Filter '*-0.log'|Where-Object Name -NotIn $old|Select-Object -First 1;!!$log} 'log'
 Wait-For {(Read-Log -Console) -match 'CZ_OFFLINE_READY' -and (Read-Log) -match 'phase=lobby_reset enabled=0 neutral=1'} 'offline match ready'
 $switches=@()
 foreach($team in @(2,1,2)){
  $offset=(Read-Log).Length
  Send-Command "cmd jointeam $team"
  Wait-For {((Read-Log).Substring($offset)) -match "phase=cs_join command=jointeam value=$team"} 'team command' 15
  Send-Command 'cmd joinclass 1'
  $opponent=3-$team
  Wait-For {
   $part=(Read-Log).Substring($offset)
   $part -match 'phase=empty_team_restored ct=1 t=1' -and
   $part -match "phase=bot_joined team=$opponent" -and
   $part -match 'phase=lan_population humans=1 bots=1 target=1 ct=1 t=1' -and
   $part -match 'phase=lan_round_balance bots=1'
  } 'opposing bot and automatic round restart' 30
  $switches+=@{humanTeam=$team;botTeam=$opponent;recovered=$true}
 }
 Send-Command 'quit'
 Wait-For {(Read-Log) -match 'phase=process_exit failed=0'} 'clean exit' 30
 [ordered]@{status='offline_switch_pass';map=$Map;neutral=$true;switches=$switches;sha256=(Get-FileHash $binary).Hash.ToLowerInvariant();log=$log.Name;note='Offline game policy; UDP enabled only for automated console input.'}|ConvertTo-Json -Depth 4|Set-Content $reportPath
 Write-Output 'PASS: offline neutral 1v1, CT -> T -> CT, actual opposing bot replacement and automatic restart'
}finally{
 if($process){if(!$process.HasExited){$process.Kill();$process.WaitForExit()};$process.Dispose()}
 if($null -ne $prior){[IO.File]::WriteAllBytes($cfg,[byte[]]$prior)}else{Remove-Item -LiteralPath $cfg -ErrorAction SilentlyContinue}
 if($createdFlag){Remove-Item -LiteralPath $flag -ErrorAction SilentlyContinue}
}
