[CmdletBinding()]
param([switch]$SkipInstall,[string]$OutputName='ozl.dmx.studio.exe')
$ErrorActionPreference='Stop'
$project=Split-Path $PSScriptRoot -Parent
Push-Location (Join-Path $project 'web')
try{
 if(-not $SkipInstall -and -not(Test-Path 'node_modules/.bin/vite.cmd')){npm ci;if($LASTEXITCODE -ne 0){throw 'npm ci failed'}}
 npm run build;if($LASTEXITCODE -ne 0){throw 'Frontend build failed'}
}finally{Pop-Location}
$built=Join-Path $project 'web/dist'
if(-not(Test-Path (Join-Path $built 'index.html'))){throw 'Frontend index missing'}
$target=Join-Path $project 'internal/webassets/dist'
# Generated assets only; verify scope before cleaning old hashed bundles.
$resolved=[IO.Path]::GetFullPath($target)
if(-not $resolved.StartsWith([IO.Path]::GetFullPath($project)+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase) -or ((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unexpected embed output path'}
foreach($asset in Get-ChildItem -LiteralPath $resolved -Force){$candidate=[IO.Path]::GetFullPath($asset.FullName);if(-not $candidate.StartsWith($resolved+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase) -or ($asset.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unexpected generated asset path'};Remove-Item -LiteralPath $candidate -Recurse -Force}
Copy-Item -Path (Join-Path $built '*') -Destination $resolved -Recurse
Push-Location $project
try{go build -trimpath -ldflags='-s -w' -o $OutputName ./cmd/ozl-dmx-studio;if($LASTEXITCODE -ne 0){throw 'Windows EXE build failed'}}finally{Pop-Location}
Write-Output (Join-Path $project $OutputName)
