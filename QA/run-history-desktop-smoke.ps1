param([Parameter(Mandatory)][string]$Resources,[Parameter(Mandatory)][string]$Electron)
$ErrorActionPreference='Stop'
$qa=(Resolve-Path -LiteralPath $PSScriptRoot).Path
if ((Split-Path $qa -Leaf) -ne 'QA' -or (Split-Path (Split-Path $qa -Parent) -Leaf) -notmatch '^ozl-meter-motion-[0-9a-f]+$') { throw 'Invalid scratch root' }
$profile=Join-Path $qa ('history-profile-'+ [Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $profile
$list=@(); for($i=0;$i -lt 3;$i++){$t=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0);$t.Start();$list+=,$t}
try {$a,$b,$c=$list | ForEach-Object{$_.LocalEndpoint.Port}} finally {foreach($t in $list){$t.Stop()}}
$config=[ordered]@{host='127.0.0.1';user='history_only_qa';sshPort=1;webAddress=('127.0.0.1:'+$a);localPort=$b;localConsolePort=$c;consoleEnabled=$false;connectTimeoutSec=1}
[IO.File]::WriteAllText((Join-Path $profile 'connection.json'),($config | ConvertTo-Json -Compress),[Text.UTF8Encoding]::new($false))
$env:OZL_HISTORY_TEST_PROFILE=$profile
$env:OZL_HISTORY_TEST_RESOURCES=(Resolve-Path -LiteralPath $Resources).Path
foreach($phase in 'one','two','three'){
 $env:OZL_HISTORY_TEST_PHASE=$phase
 $report=Join-Path $qa ('history-smoke-'+$phase+'.json')
 $p=Start-Process -FilePath $Electron -ArgumentList @((Join-Path $qa 'history-desktop-smoke.cjs')) -WindowStyle Hidden -WorkingDirectory $qa -RedirectStandardError (Join-Path $qa ('history-'+$phase+'.stderr')) -RedirectStandardOutput (Join-Path $qa ('history-'+$phase+'.stdout')) -PassThru
 if(-not $p.WaitForExit(62000)){ Stop-Process -Id $p.Id -Force; throw 'Isolated Electron timed out' }
 if(-not (Test-Path -LiteralPath $report)){Get-Content -LiteralPath (Join-Path $qa ('history-'+$phase+'.stderr')) -Tail 8;throw 'No isolated result'}
 $r=Get-Content -Raw -Encoding utf8 -LiteralPath $report | ConvertFrom-Json
 $r | ConvertTo-Json -Depth 3
 if(-not $r.ok -or $r.run -ne (Split-Path $profile -Leaf) -or $p.ExitCode -ne 0){throw 'Isolated Electron QA failed'}
}
