param([string]$PreparedDirectory)
$ErrorActionPreference='Stop'
$projectRoot=[System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Push-Location -LiteralPath $projectRoot
try {
    if (-not $PreparedDirectory) {
        $result=& node tools/prepare-cstrike.mjs
        if($LASTEXITCODE -ne 0){throw 'Baseline source preparation failed'}
        $line=$result | Select-Object -Last 1
        if(-not $line){throw 'Prepared baseline path was not returned'}
        $PreparedDirectory=$line
    }
    $prepared=(Resolve-Path -LiteralPath $PreparedDirectory).Path
    $allowed=[System.IO.Path]::GetFullPath((Join-Path $projectRoot 'build'))+[System.IO.Path]::DirectorySeparatorChar
    if(-not $prepared.StartsWith($allowed,[System.StringComparison]::OrdinalIgnoreCase)){throw 'Prepared directory must be inside this project build folder'}
    if(-not (Test-Path -LiteralPath (Join-Path $prepared "cstrike-preparation.json"))){throw "Not a prepared Counter-Strike candidate"}
    $used=[System.Environment]::GetLogicalDrives()
    $letter=@('R','S','T','U','V','W','X','Y','Z') | Where-Object { $used -notcontains ($_+':\') -and -not (Test-Path -LiteralPath ($_+':\')) } | Select-Object -First 1
    if(-not $letter){throw 'No free temporary build-drive letter'}
    & subst.exe ($letter+':') $prepared
    if($LASTEXITCODE -ne 0){throw 'Temporary build-drive mapping failed'}
    $oldRoot=$env:CZ_BASELINE_ROOT; $oldScript=$env:CZ_BASELINE_SCRIPT
    try {
        $env:CZ_BASELINE_ROOT='/'+$letter.ToLowerInvariant()
        $env:CZ_NODE=(Get-Command node).Source
        $env:CZ_NAMESPACE=(Join-Path $projectRoot 'tools/namespace-cstrike.mjs').Replace([char]92,[char]47)
        $env:CZ_BASELINE_SCRIPT=(Join-Path $projectRoot 'native/cstrike/build.sh') -replace '\\','/'
        & 'C:\devkitPro\msys2\usr\bin\bash.exe' --login "$env:CZ_BASELINE_SCRIPT"
        if($LASTEXITCODE -ne 0){throw ('Baseline compilation failed; logs: '+(Join-Path $prepared 'logs'))}
    } finally {
        & subst.exe ($letter+':') /D
        $env:CZ_BASELINE_ROOT=$oldRoot; $env:CZ_BASELINE_SCRIPT=$oldScript
    }
    Write-Output ('Compiled CS modules: '+$prepared)
    Write-Output 'Not published: run the module/instruction audit and delivery preparation first.'
} finally { Pop-Location }

