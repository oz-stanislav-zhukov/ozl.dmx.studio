param([Parameter(Mandatory)][string]$RunDirectory)
$ErrorActionPreference='Stop'
$c=Get-Content (Join-Path $PSScriptRoot 'config.json') -Raw -Encoding utf8|ConvertFrom-Json
$p=Get-Content (Join-Path $RunDirectory 'request.json') -Raw -Encoding utf8|ConvertFrom-Json -AsHashtable
$p.model=$c.model;$p.reasoning_effort='high';$p.max_tokens=32768;$p.stream=$false
$token=ConvertTo-SecureString ([IO.File]::ReadAllText($c.token_file).Trim())
$r=Invoke-WebRequest ($c.base_url+'/chat/completions') -Method Post -Authentication Bearer -Token $token -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes(($p|ConvertTo-Json -Depth 40 -Compress))) -TimeoutSec 600 -MaximumRedirection 0 -SkipHttpErrorCheck
$token=$null
if($r.StatusCode -ne 200){throw ('HTTP '+$r.StatusCode)}
$j=$r.Content|ConvertFrom-Json
$o=@{model=$j.model;usage=$j.usage;finish_reason=$j.choices[0].finish_reason;message=@{role='assistant';content=$j.choices[0].message.content;tool_calls=$j.choices[0].message.tool_calls}}
$text=$o|ConvertTo-Json -Depth 40 -Compress
[IO.File]::WriteAllText((Join-Path $RunDirectory 'response.json'),$text,[Text.UTF8Encoding]::new($false))
$text
