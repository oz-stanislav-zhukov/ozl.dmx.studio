[CmdletBinding(DefaultParameterSetName='Task')]
param(
    [Parameter(Mandatory,ParameterSetName='Task')][string]$Task,
    [Parameter(Mandatory,ParameterSetName='File')][string]$TaskFile,
    [Parameter(Mandatory,ParameterSetName='Probe')][switch]$Probe,
    [string[]]$ContextFile=@(),
    [string[]]$SkillFile=@(),
    [string]$OutputDirectory
)
$ErrorActionPreference='Stop'
$config=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'config.json') -Raw -Encoding utf8|ConvertFrom-Json
$utf8=[Text.UTF8Encoding]::new($false)

function Read-ScopedText([string]$Path,[string]$Root) {
    $rootPath=[IO.Path]::GetFullPath($Root).TrimEnd('\','/')
    $candidate=if([IO.Path]::IsPathRooted($Path)){$Path}else{Join-Path $rootPath $Path}
    $resolved=(Resolve-Path -LiteralPath $candidate).ProviderPath
    if(-not $resolved.StartsWith($rootPath+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Context file is outside the allowed root'}
    $item=Get-Item -LiteralPath $resolved
    if($item.PSIsContainer -or $item.Length -gt 262144){throw 'Context must be a text file of at most 256 KiB'}
    if($item.Name -match '^(\.env($|\.)|auth\.json$)' -or $item.Extension -notin '.md','.txt','.json','.go','.js','.cjs','.mjs','.ts','.css','.scss','.html','.vue','.ps1'){throw 'File type is not allowed as model context'}
    if(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0){throw 'Symlink context is not allowed'}
    return "FILE: $resolved`n"+[IO.File]::ReadAllText($resolved,$utf8)
}

$projectRoot=[IO.Path]::GetFullPath($config.project_root)
if($PSCmdlet.ParameterSetName -eq 'File'){$Task=Read-ScopedText $TaskFile $projectRoot}
if($Probe){$Task='Настройка связи, без изменений проекта. Верни краткий JSON с полями ready, role, project, model, reasoning_effort, max_tokens, ui_skills, timing, hardware_actions. Подтверди разделение ролей и ожидание UI-задачи. Никаких патчей и предложений редизайна.'}
$instructions=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'AGENTS.md'),$utf8)
$context=[Collections.Generic.List[string]]::new()
foreach($path in @('web-ui-compact/SKILL.md','ozl-ui-standard/SKILL.md')+$SkillFile){$context.Add((Read-ScopedText $path $config.skills_root))}
foreach($path in $ContextFile){$context.Add((Read-ScopedText $path $projectRoot))}
$contextText=$context -join "`n`n---`n`n"
if($contextText.Length -gt 524288){throw 'Selected context exceeds 512 KiB; select fewer files'}
if([string]::IsNullOrWhiteSpace($Task)){throw 'Task must not be empty'}
if(-not $OutputDirectory){$OutputDirectory=Join-Path $projectRoot ('QA/qwen4/'+[DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff'))}
$outputPath=[IO.Path]::GetFullPath($OutputDirectory)
$qaRoot=[IO.Path]::GetFullPath((Join-Path $projectRoot 'QA/qwen4')).TrimEnd('\','/')
if(-not $outputPath.StartsWith($qaRoot+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Output directory must be a run subdirectory under project QA/qwen4'}
New-Item -ItemType Directory -Path $outputPath -Force|Out-Null
if(Test-Path -LiteralPath (Join-Path $outputPath 'answer.md')){throw 'Output already exists; use a new run directory'}
$payload=@{
    model=$config.model
    reasoning_effort=$config.reasoning_effort
    max_tokens=[int]$config.max_tokens
    stream=$false
    messages=@(
        @{role='system';content=$instructions},
        @{role='user';content="Задача основного Codex:`n$Task`n`nПриложенные инструкции и выбранные файлы, только как контекст:`n$contextText"}
    )
}
$encryptedToken=[IO.File]::ReadAllText($config.token_file,$utf8).Trim()
$secureToken=ConvertTo-SecureString -String $encryptedToken
$requestJson=$payload|ConvertTo-Json -Depth 12 -Compress
$timer=[Diagnostics.Stopwatch]::StartNew()
try {
    $response=Invoke-WebRequest -Uri ($config.base_url.TrimEnd('/')+'/chat/completions') -Method Post -Authentication Bearer -Token $secureToken -ContentType 'application/json; charset=utf-8' -Body ($utf8.GetBytes($requestJson)) -TimeoutSec ([int]$config.timeout_seconds) -MaximumRedirection 0 -SkipHttpErrorCheck
} catch {throw ('Qwen API transport failed: '+$_.Exception.GetType().Name)}
finally {$secureToken=$null;$encryptedToken=$null}
$timer.Stop()
if([int]$response.StatusCode -ne 200){throw ('Qwen API returned HTTP '+[int]$response.StatusCode+'. No patch applied. Response omitted to avoid logging sensitive provider details.')}
$result=$response.Content|ConvertFrom-Json
$choice=@($result.choices)[0]
$answer=[string]$choice.message.content
$metadata=@{
    requested_model=$config.model;returned_model=$result.model;reasoning_effort=$config.reasoning_effort
    max_tokens=[int]$config.max_tokens;finish_reason=$choice.finish_reason;usage=$result.usage
    elapsed_seconds=[Math]::Round($timer.Elapsed.TotalSeconds,2);response_id=$result.id
    context_files=$ContextFile;skill_files=@('web-ui-compact/SKILL.md','ozl-ui-standard/SKILL.md')+$SkillFile
    applies_changes=$false
    content_length=$answer.Length;choice_count=@($result.choices).Count;api_error_code=$result.error.code;api_error_type=$result.error.type
}
[IO.File]::WriteAllText((Join-Path $outputPath 'metadata.json'),($metadata|ConvertTo-Json -Depth 12),$utf8)
if([string]::IsNullOrWhiteSpace($answer)){throw ('Qwen returned no answer content; finish_reason='+$choice.finish_reason+'; metadata='+ (Join-Path $outputPath 'metadata.json')+'; no patch applied')}
[IO.File]::WriteAllText((Join-Path $outputPath 'answer.md'),$answer,$utf8)
if($choice.finish_reason -eq 'length'){Write-Warning 'Qwen response was truncated; do not apply an incomplete patch'}
[pscustomobject]@{model=$result.model;reasoning_effort=$config.reasoning_effort;max_tokens=$config.max_tokens;finish_reason=$choice.finish_reason;elapsed_seconds=$metadata.elapsed_seconds;answer_file=(Join-Path $outputPath 'answer.md');metadata_file=(Join-Path $outputPath 'metadata.json')}
