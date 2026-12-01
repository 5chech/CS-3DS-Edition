param(
    [Parameter(Mandatory=$true)][string]$BuildDirectory
)
$ErrorActionPreference = 'Stop'
$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$buildPath = (Resolve-Path -LiteralPath $BuildDirectory).Path
$expectedParent = [System.IO.Path]::GetFullPath((Join-Path $projectRoot 'dist')) + [System.IO.Path]::DirectorySeparatorChar
if (-not $buildPath.StartsWith($expectedParent, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'Only a successful build under this project dist directory can be packaged.'
}
$manifestPath = Join-Path $buildPath 'manifest.json'
$binaryPath = Join-Path $buildPath 'cz3ds-probe.3dsx'
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$binaryHash = (Get-FileHash -LiteralPath $binaryPath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($binaryHash -ne $manifest.outputSha256) { throw 'Binary does not match its successful build manifest.' }
$stream = [System.IO.File]::OpenRead($binaryPath)
try {
    $magic = New-Object byte[] 4
    if ($stream.Read($magic,0,4) -ne 4 -or [System.Text.Encoding]::ASCII.GetString($magic) -ne '3DSX') {
        throw 'Output is not a 3DSX executable.'
    }
} finally { $stream.Dispose() }
$staging = Join-Path $buildPath 'sd-card'
$archive = Join-Path $buildPath 'cz3ds-probe-0001.zip'
if (Test-Path -LiteralPath $archive) { throw 'Package already exists; preserve it and use a fresh build.' }
if (Test-Path -LiteralPath $staging) {
    $deployed = Join-Path $staging '3ds\cz3ds\cz3ds.3dsx'
    if (-not (Test-Path -LiteralPath $deployed) -or (Get-FileHash -LiteralPath $deployed -Algorithm SHA256).Hash.ToLowerInvariant() -ne $binaryHash) {
        throw 'Existing deployment staging does not match this build.'
    }
}
$appDirectory = Join-Path $staging '3ds\cz3ds'
New-Item -ItemType Directory -Path $appDirectory -Force | Out-Null
Copy-Item -LiteralPath $binaryPath -Destination (Join-Path $appDirectory 'cz3ds.3dsx')
Copy-Item -LiteralPath $manifestPath -Destination (Join-Path $staging 'BUILD.json')
Copy-Item -LiteralPath (Join-Path $projectRoot 'docs\HARDWARE_TEST.md') -Destination (Join-Path $staging 'TESTING.md')
Copy-Item -LiteralPath (Join-Path $projectRoot 'docs\PROBE_NOTICES.txt') -Destination (Join-Path $staging 'NOTICES.txt')
Compress-Archive -LiteralPath (Join-Path $staging '3ds'),(Join-Path $staging 'BUILD.json'),(Join-Path $staging 'TESTING.md'),(Join-Path $staging 'NOTICES.txt') -DestinationPath $archive -CompressionLevel Optimal
$archiveHash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
[System.IO.File]::WriteAllText(($archive+'.sha256'), ($archiveHash+'  '+[System.IO.Path]::GetFileName($archive)+"`n"))
Write-Output ('Build ID: '+$manifest.buildId)
Write-Output ('Package: '+$archive)
Write-Output ('SHA256: '+$archiveHash)
