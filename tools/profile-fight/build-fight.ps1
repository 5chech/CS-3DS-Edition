# Builds a throwaway tree in which nine bots fight without pause in front of a fixed camera.
# Never package or install it. Prints the folder of the prepared tree.
Set-Location (Resolve-Path "$PSScriptRoot\..\..")
$p = node tools/prepare-cstrike.mjs | Select-Object -Last 1
if ($LASTEXITCODE -ne 0 -or -not $p) { throw 'Preparation failed.' }
$f="$p\regamelite\dlls\multiplay_gamerules.cpp"; $enc=[Text.Encoding]::GetEncoding(28591)
$s=[IO.File]::ReadAllText($f,$enc); $a='void CHalfLifeMultiplay::Think()'
$s=$s.Insert($s.IndexOf($a),[IO.File]::ReadAllText("$PSScriptRoot\fight-hook.cpp"))
$s=$s.Insert($s.IndexOf("`tMonitorTutorStatus();",$s.IndexOf($a)),"`tCZBench();`n"); [IO.File]::WriteAllText($f,$s,$enc)
python "$PSScriptRoot\picture-hook.py" $p | Out-Null
.\tools\build-cstrike.ps1 -PreparedDirectory $p *> build\fight-build.log
if ($LASTEXITCODE -ne 0) { throw 'Build failed; see build\fight-build.log.' }
$p
