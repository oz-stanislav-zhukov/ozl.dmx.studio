# Qwen4 UI delegate

External API helper for the primary Codex, configured at the user's request. It is not a native Codex spawn_agent model and does not replace the primary model/provider. The primary handles architecture, backend, DMX, hardware diagnostics, review, integration and final Windows builds. Qwen handles separately assigned visual tasks and returns patch proposals for review.

Configuration: `config.json`, endpoint `https://api.ritina.dev/openai/v1`, model `qwen/qwen4`, `reasoning_effort: high`, `max_tokens: 32768`. This is the maximum completion budget, not a requirement to generate 32768 tokens and not a declaration of the context-window size.

The API credential is stored separately, encrypted with Windows DPAPI for the current user, under `C:/Users/ozlig/.codex/private/dmx-qwen4/api-key.dpapi`. It is not included in project source, model context, request-body artifacts or output reports. The PowerShell runner uses the secure bearer-token parameter; it does not put the key in process arguments. Do not copy the secret into AGENTS.md, config.json or a task file.

## Call from PowerShell 7

```powershell
# Connection/setup check only, no project changes:
& 'F:/DJ Work/.agents/qwen4/Invoke-Qwen4.ps1' -Probe

# Example future task; this command is a template, not an already assigned redesign:
& 'F:/DJ Work/.agents/qwen4/Invoke-Qwen4.ps1' `
  -Task 'Предложи минимальный patch для явно указанной UI-задачи. Не меняй Go bridge и DMX.' `
  -ContextFile 'main.go' `
  -SkillFile 'ozl-ui-standard/references/effects.md','web-ui-compact/references/source/INDEX.md'
```

`-TaskFile` is an alternative to `-Task`; its path must be inside the active project. `-ContextFile` is a selected list of project files. `-SkillFile` adds only the references needed for this task, relative to the configured skills root. Both main SKILL.md files and the delegate's AGENTS.md are attached automatically. There is no filesystem/SSH tool access on the model side: ask it for `needs_context` if a required reference is absent, then supply just that file on a subsequent explicit call.

Answers and usage metadata are stored in a unique `dmx-studio-web-runtime/QA/qwen4/<UTC timestamp>/` directory. Only `answer.md` and metadata are saved; authorization headers and model reasoning fields are not recorded. The runner never applies patches or executes model output. A `finish_reason: length` response is incomplete and must not be applied as a finished patch.

Primary workflow: define a narrow UI task; attach the relevant source and exact skill references; read the answer; review the diff against live source; apply only approved changes; run the checks appropriate to those changes; build the Windows EXE if product code changed. Keep hardware work with the primary agent. Do not send unrelated project files or secrets to this endpoint.

Validated 2026-12-17: authenticated /models listed qwen/qwen4; /chat/completions accepted high and 32768 and returned the requested model with finish_reason=stop. Qwen acknowledged the UI role, project boundaries, skills, absence of hardware actions and awaiting an explicit UI task. No source/UI changes or DMX actions were performed during setup. Probe artifacts: `QA/qwen4/20261217-120236-141/` in the active project.
