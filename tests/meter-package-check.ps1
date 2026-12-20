$ErrorActionPreference='Stop'
$s=(Split-Path $PSScriptRoot -Parent)
if((Split-Path $s -Leaf) -ne 'ozl-meter-motion-7195b06a'){throw 'Unexpected scratch root'}
$out="$s\desktop\release\windows-x64"
$pkg=Join-Path $out 'ozl.dmx.studio-Windows-x64.exe'
$x=Join-Path $PSScriptRoot ('extracted-package-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $x
$zip=(Get-ChildItem -LiteralPath "$env:LOCALAPPDATA\electron-builder\Cache\7zip@1.0.0" -Recurse -Filter '7za.exe' -File|Select-Object -First 1).FullName
if(-not $zip){throw 'Offline 7z extractor missing'}
& $zip x -t7z -y "-o$x" $pkg *> "$s\extract-final.log"
if($LASTEXITCODE -gt 1 -or -not (Test-Path -LiteralPath "$x\resources\app.asar")){throw 'Exact portable extraction failed'}
$files=@('ozl.dmx.studio.exe','resources\app.asar','resources\bridge\bridge.exe','resources\bridge\profiles\bekboes-dw-8bll-18ch.json','resources\bridge\profiles\mini-spider-15ch.json','resources\bridge\profiles\mini-spider-show-15ch.json')
$hashes=[ordered]@{}
foreach($nm in $files){$a=(Get-FileHash -LiteralPath (Join-Path $x $nm)).Hash;$b=(Get-FileHash -LiteralPath (Join-Path "$out\win-unpacked" $nm)).Hash;if($a -ne $b){throw "Portable extraction mismatch: $nm"};$hashes[$nm]=$a}
[IO.File]::WriteAllText("$PSScriptRoot\meter-payload-evidence.json",($hashes|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
node "$PSScriptRoot\check-final-resources.cjs" $x;if($LASTEXITCODE){throw 'ASAR or fuses failed'}
Set-Location -LiteralPath "$s\desktop"
$env:OZL_TEST_BRIDGE="$x\resources\bridge\bridge.exe"
node --test test/*.test.cjs *> "$s\desktop-tests-final.log"
if($LASTEXITCODE){Get-Content "$s\desktop-tests-final.log" -Tail 13;throw 'Desktop regressions failed'}
$electron='F:\DJ Work\ozl.dmx.studio\desktop\node_modules\electron\dist\electron.exe'
& "$PSScriptRoot\run-history-desktop-smoke.ps1" -Resources "$x\resources" -Electron $electron
if(-not $?){throw 'Native smoke failed'}
