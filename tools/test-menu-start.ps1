param([Parameter(Mandatory)][string]$Executable,[Parameter(Mandatory)][string]$Report,[int]$TimeoutSeconds=900)
$ErrorActionPreference='Stop'
$emu=(Resolve-Path 'build/map-validation-2127.1/azahar-windows-msvc-2127.1').Path
& (Join-Path $PSScriptRoot 'set-emulator-realtime.ps1') -EmulatorDirectory $emu
$sd=Join-Path $emu 'user/sdmc/3ds/cs3ds';$binary=(Resolve-Path $Executable).Path
$cfg=Join-Path $sd 'runtime/cstrike/userconfig.d/mapcheck.cfg'
$flag=Join-Path $sd 'runtime/cstrike/cz-test-mode.flag'
if(Test-Path $flag){throw 'Another automated test is active'}
if(Test-Path $Report){throw 'Fresh report required'}
$prior=if(Test-Path $cfg){[IO.File]::ReadAllBytes($cfg)}else{$null}
$names=@(Get-ChildItem $sd -Filter '*-0.log'|ForEach-Object Name)
function Shared([string]$name){$s=[IO.File]::Open($name,'Open','Read','ReadWrite');$r=[IO.StreamReader]::new($s);try{$r.ReadToEnd()}finally{$r.Dispose()}}
try{
 [IO.File]::WriteAllText($cfg,"wait`nwait`nmap de_dust2`n")
 $p=Start-Process "$emu/azahar.exe" -WorkingDirectory $emu -ArgumentList ('"'+$binary+'"') -WindowStyle Hidden -PassThru
 $timer=[Diagnostics.Stopwatch]::StartNew();$found=$false
 while($timer.Elapsed.TotalSeconds -lt $TimeoutSeconds){
  if($p.HasExited){throw 'Emulator exited before menu validation'}
  Start-Sleep -Milliseconds 500
  $log=Get-ChildItem $sd -Filter '*-0.log'|Where-Object Name -NotIn $names|Select-Object -First 1
  if(!$log){continue}
  $phase=Shared $log.FullName
  if($phase -match 'phase=(map_begin|fatal_error|allocation_failed)'){throw 'Unexpected map launch or startup error'}
  if($phase -match 'phase=test_script_skipped' -and ([regex]::Matches($phase,'phase=heartbeat')).Count -ge 2){$found=$true;break}
 }
 if(!$found){throw 'Startup menu timeout'}
 [ordered]@{status='menu_first';leftoverTestIgnored=$true;mapStarted=$false;log=$log.Name;sha256=(Get-FileHash $binary).Hash.ToLowerInvariant()}|ConvertTo-Json|Set-Content $Report
 Write-Output 'PASS: leftover Dust test config ignored; menu kept running without a map'
}finally{
 if($p){if(!$p.HasExited){$p.Kill();$p.WaitForExit()};$p.Dispose()}
 if($null -ne $prior){[IO.File]::WriteAllBytes($cfg,$prior)}else{Remove-Item -LiteralPath $cfg -ErrorAction SilentlyContinue}
}
