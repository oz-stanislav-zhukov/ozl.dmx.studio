param(
    [string]$Base = "$PSScriptRoot\build\ArtistSong.original.qml",
    [string]$Output = "$PSScriptRoot\dist\deck-media-0.2.2.tar.gz",
    [string]$Zip = "$PSScriptRoot\dist\deck-media-0.2.2-NH10-candidate.zip"
)
$ErrorActionPreference = 'Stop'
$envFields = @('GOOS', 'GOARCH', 'GOARM', 'CGO_ENABLED')
$prev = @{}
foreach($k in $envFields){ $prev[$k] = [Environment]::GetEnvironmentVariable($k, 'Process') }
Push-Location -LiteralPath $PSScriptRoot
try {
    if (!(Test-Path -LiteralPath $Base -PathType Leaf)) { throw 'The pinned owner-supplied ArtistSong.qml is required' }
    if ((Test-Path -LiteralPath $Output) -or (Test-Path -LiteralPath $Zip)) { throw 'Refusing to overwrite a candidate archive; use new names' }
    go test ./... -count=1
    if($LASTEXITCODE -ne 0){ throw 'Deck Media offline tests failed' }
    node qml_cover.test.mjs
    if($LASTEXITCODE -ne 0){ throw 'Deck Media passive QML fixture failed' }
    [void][IO.Directory]::CreateDirectory((Join-Path $PSScriptRoot 'build'))
    [void][IO.Directory]::CreateDirectory(([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($Output))))
    $bin = Join-Path $PSScriptRoot 'build\deck-media-0.2.2-armv7'
    $env:GOOS='linux'; $env:GOARCH='arm'; $env:GOARM='7'; $env:CGO_ENABLED='0'
    go build -trimpath -ldflags='-s -w' -o $bin .
    if($LASTEXITCODE -ne 0){ throw 'Linux ARMv7 build failed' }
    foreach($k in $envFields){ [Environment]::SetEnvironmentVariable($k,$prev[$k],'Process') }
    go run ./cmd/pack -base $Base -binary $bin -output $Output -zip $Zip
    if($LASTEXITCODE -ne 0){ throw 'Deck Media packaging failed' }
} finally {
    foreach($k in $envFields){ [Environment]::SetEnvironmentVariable($k,$prev[$k],'Process') }
    Pop-Location
}
