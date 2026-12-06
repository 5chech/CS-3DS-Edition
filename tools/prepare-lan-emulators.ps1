param([Parameter(Mandatory)][string]$Executable)
$ErrorActionPreference='Stop'
$project=(Get-Location).Path
$origin=(Resolve-Path 'build/map-validation-2127.1/azahar-windows-msvc-2127.1').Path
$root=Join-Path $project 'build/lan-validation'
New-Item -ItemType Directory -Force -Path $root | Out-Null
foreach($role in @('host','join')) {
 $dir=Join-Path $root $role
 New-Item -ItemType Directory -Force -Path $dir | Out-Null
 foreach($item in Get-ChildItem -LiteralPath $origin -Force | Where-Object Name -NotIn @('user','baseline.3dsx','help.txt','help-err.txt')) {
  $to=Join-Path $dir $item.Name
  if(!(Test-Path -LiteralPath $to)) {
   if($item.PSIsContainer) { New-Item -ItemType Junction -Path $to -Target $item.FullName | Out-Null }
   else { New-Item -ItemType HardLink -Path $to -Target $item.FullName | Out-Null }
  }
 }
 $user=Join-Path $dir 'user';New-Item -ItemType Directory -Force -Path "$user/config" | Out-Null
 Copy-Item "$origin/user/config/qt-config.ini" "$user/config/qt-config.ini" -Force
 & (Join-Path $PSScriptRoot 'set-emulator-realtime.ps1') -EmulatorDirectory $dir
 $runtime=Join-Path $dir 'user/sdmc/3ds/cz3ds/runtime'
 foreach($game in @('cstrike','valve')) {
  $source=Join-Path $origin "user/sdmc/3ds/cz3ds/runtime/$game"
  $dest=Join-Path $runtime $game
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  foreach($asset in Get-ChildItem -LiteralPath $source -File) {
   $to=Join-Path $dest $asset.Name
   if($asset.Extension -eq '.cfg') { if(!(Test-Path $to)) { Copy-Item -LiteralPath $asset.FullName -Destination $to } }
   elseif(!(Test-Path $to)) { New-Item -ItemType HardLink -Path $to -Target $asset.FullName | Out-Null }
  }
 }
 New-Item -ItemType Directory -Force -Path "$runtime/cstrike/userconfig.d" | Out-Null
 [IO.File]::WriteAllText("$runtime/cstrike/cz-mapcheck-mixer.flag",'')
}
Write-Output $root
