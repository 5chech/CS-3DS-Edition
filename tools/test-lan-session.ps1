# Kept as a compatibility entry point; cs-0020 requires the ready lobby.
param([Parameter(Mandatory)][string]$Executable,[string]$Map='de_dust2',[int]$TeamSize=2,[ValidateSet(1,2)][int]$JoinTeam=1,[Parameter(Mandatory)][string]$Report)
& "$PSScriptRoot/test-lobby-session.ps1" -Executable $Executable -Map $Map -TeamSize $TeamSize -JoinTeam $JoinTeam -Report $Report
