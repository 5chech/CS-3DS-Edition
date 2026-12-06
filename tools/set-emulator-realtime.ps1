param([Parameter(Mandatory)][string]$EmulatorDirectory)
$ErrorActionPreference='Stop'
$emu=(Resolve-Path -LiteralPath $EmulatorDirectory).Path
if(Get-Process azahar -ErrorAction SilentlyContinue | Where-Object { $_.Path -and [IO.Path]::GetDirectoryName($_.Path) -eq $emu }) { throw 'Close this emulator before changing its timing settings.' }
$path=Join-Path $emu 'user/config/qt-config.ini'
$text=[IO.File]::ReadAllText($path)
if(([regex]::Matches($text,'(?m)^frame_limit=')).Count -ne 1){throw 'Expected exactly one frame_limit setting'}
$text=[regex]::Replace($text,'(?m)^frame_limit=.*$','frame_limit=100')
$text=[regex]::Replace($text,'(?m)^frame_limit\\default=.*$','frame_limit\default=false')
[IO.File]::WriteAllText($path,$text)
Write-Output 'Emulation speed set to 100% for real-time network testing.'