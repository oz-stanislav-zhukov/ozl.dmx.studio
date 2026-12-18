param(
  [Parameter(Mandatory=$true)][string]$PinnedRoot,
  [Parameter(Mandatory=$true)][string]$LinuxGo,
  [Parameter(Mandatory=$true)][string]$Upstream,
  [Parameter(Mandatory=$true)][string]$Candidate
)
$ErrorActionPreference = 'Stop'

function LinuxPath([string]$Local) {
  $path = [IO.Path]::GetFullPath($Local).Replace('\','/')
  if ($path -notmatch '^[A-Za-z]:/') { throw "Expected a local drive path: $path" }
  return '/mnt/' + $path.Substring(0,1).ToLowerInvariant() + $path.Substring(2)
}
function AssertBlob([string]$Relative, [string]$Expected) {
  $p = Join-Path $PinnedRoot $Relative
  $body = [IO.File]::ReadAllText($p).Replace("`r`n","`n")
  $encoding = [Text.UTF8Encoding]::new($false)
  $utf8 = $encoding.GetBytes($body)
  $header = $encoding.GetBytes('blob ' + $utf8.Length + [char]0)
  $algorithm = [Security.Cryptography.SHA1]::Create()
  try { $got = [BitConverter]::ToString($algorithm.ComputeHash($header + $utf8)).Replace('-','').ToLowerInvariant() }
  finally { $algorithm.Dispose() }
  if ($got -ne $Expected) { throw "Not the pinned r4 blob: $Relative ($got)" }
}

$PinnedRoot = (Resolve-Path -LiteralPath $PinnedRoot).Path
$LinuxGo = (Resolve-Path -LiteralPath $LinuxGo).Path
$Upstream = (Resolve-Path -LiteralPath $Upstream).Path
$Candidate = (Resolve-Path -LiteralPath $Candidate).Path
AssertBlob 'pkg/mods/mods.go' 'c0522bc23c50dc9c9f3580233542dc9b23c7ae39'
AssertBlob 'pkg/mods/compat.go' '063e4ec718538a83d58372449a7f2ce8720e3e4f'
$scratch = Join-Path $env:TEMP ('ozl-dmx-r4-offline-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path (Join-Path $scratch 'pkg'),(Join-Path $scratch 'internal/installer') | Out-Null
Copy-Item -LiteralPath (Join-Path $PinnedRoot 'go.mod'),(Join-Path $PinnedRoot 'go.sum') -Destination $scratch
Copy-Item -LiteralPath (Join-Path $PinnedRoot 'pkg/mods') -Destination (Join-Path $scratch 'pkg') -Recurse
Copy-Item -LiteralPath (Join-Path $PinnedRoot 'internal/installer/proto') -Destination (Join-Path $scratch 'internal/installer') -Recurse
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'modhub-local-test.go.txt') -Destination (Join-Path $scratch 'pkg/mods/ozl_dmx_local_test.go')

$cwd = LinuxPath $scratch
$go = LinuxPath $LinuxGo
$stock = LinuxPath $Upstream
$bundle = LinuxPath $Candidate
Write-Output "Scratch: $scratch"
& wsl.exe -d Ubuntu --cd $cwd --exec env "DMX_QA_UPSTREAM=$stock" "DMX_QA_CANDIDATE=$bundle" 'GOWORK=off' 'GOTOOLCHAIN=local' 'GOPROXY=off' 'GOSUMDB=off' $go test ./pkg/mods '-run=^TestOzlDmxNH10Archive$' '-v' '-count=1'
exit $LASTEXITCODE
