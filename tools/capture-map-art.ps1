param(
    [Parameter(Mandatory)][string]$PreparedDirectory,
    [int]$TimeoutSeconds=420,
    [switch]$Software
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $PreparedDirectory).Path
$build=(Resolve-Path build).Path
if(!$root.StartsWith($build+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Use a disposable capture build'}
$maps=Get-Content -LiteralPath (Join-Path $root 'capture-maps.txt')
$exe=Join-Path $root 'Xash3DS/cz3ds.3dsx'
$emu=(Resolve-Path 'build/map-validation-2127.1/azahar-windows-msvc-2127.1').Path
if(Get-Process azahar -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq (Join-Path $emu 'azahar.exe')}){throw 'Capture emulator is already in use'}
$sd=Join-Path $emu 'user/sdmc/3ds/cz3ds'
$shots=Join-Path $sd 'shots'
$out=Join-Path $root 'captured'
$cfg=Join-Path $sd 'runtime/cstrike/userconfig.d/mapcheck.cfg'
$ini=Join-Path $emu 'user/config/qt-config.ini'
$flags=@('cz-test-mode.flag','cz-mapcheck-mixer.flag') | ForEach-Object {Join-Path $sd "runtime/cstrike/$_"}
foreach($flag in $flags){if(Test-Path $flag){throw 'Another emulator test is active'}}
$oldIni=[IO.File]::ReadAllBytes($ini)
$oldCfg=if(Test-Path $cfg){[IO.File]::ReadAllBytes($cfg)}
$oldLogs=@(Get-ChildItem -LiteralPath $sd -Filter '*-0.log' | ForEach-Object Name)
New-Item -ItemType Directory -Force -Path $shots,$out | Out-Null
if(Get-ChildItem -LiteralPath $shots -Filter '*.raw'){throw 'Archive the previous raw captures first'}
$process=$null
$phase=$null
try {
    $config=[IO.File]::ReadAllText($ini)
    $config=[regex]::Replace($config,'(?m)^frame_limit=.*$','frame_limit=0')
    if($Software){
        $config=[regex]::Replace($config,'(?m)^graphics_api=.*$','graphics_api=0')
        $config=[regex]::Replace($config,'(?m)^graphics_api\\default=.*$','graphics_api\default=false')
    }
    [IO.File]::WriteAllText($ini,$config)
    foreach($flag in $flags){[IO.File]::WriteAllText($flag,'')}
    [IO.File]::WriteAllLines($cfg,[string[]]@('wait','wait','viewsize 120','set cz_bot_match 0',("map "+$maps[0])))
    $process=Start-Process -FilePath (Join-Path $emu 'azahar.exe') -ArgumentList ('"'+$exe+'"') -WorkingDirectory $emu -PassThru -WindowStyle Hidden
    $clock=[Diagnostics.Stopwatch]::StartNew()
    while($clock.Elapsed.TotalSeconds -lt $TimeoutSeconds){
        Start-Sleep -Seconds 2
        if(!$phase){$phase=Get-ChildItem -LiteralPath $sd -Filter '*-0.log' | Where-Object Name -NotIn $oldLogs | Select-Object -First 1}
        if($phase){
            $tail=Get-Content -LiteralPath $phase.FullName -Tail 16
            if($tail -match 'phase=(fatal_error|allocation_failed)'){throw ('Capture build error: '+($tail | Select-Object -Last 1))}
            if($tail -match 'phase=process_exit failed=0'){break}
        }
        if($process.HasExited){break}
    }
}finally{
    if($process){if(!$process.HasExited){$process.Kill();$process.WaitForExit()};$process.Dispose()}
    foreach($file in (Get-ChildItem -LiteralPath $shots -Filter '*.raw')){
        if($file.Name -match '^[a-z0-9_]+-[1-6]\.raw$'){Move-Item -LiteralPath $file.FullName -Destination $out -Force}
    }
    [IO.File]::WriteAllBytes($ini,$oldIni)
    foreach($flag in $flags){if(Test-Path $flag){Remove-Item -LiteralPath $flag}}
    if($null -ne $oldCfg){[IO.File]::WriteAllBytes($cfg,[byte[]]$oldCfg)}elseif(Test-Path $cfg){Remove-Item -LiteralPath $cfg}
}
$missing=@($maps | Where-Object {-not (Test-Path (Join-Path $out "$_-1.raw"))})
Write-Output ("Captured "+@(Get-ChildItem $out -Filter '*.raw').Count+" raw shots in "+$out)
if($missing.Count){throw ('Missing maps: '+($missing -join ', '))}
