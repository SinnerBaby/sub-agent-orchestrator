$ErrorActionPreference = 'Stop'

[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

function Emit-Json {
  param([hashtable]$Obj)
  $json = $Obj | ConvertTo-Json -Compress -Depth 6
  [Console]::Out.Write($json)
  exit 0
}

function Sanitize-Id {
  param([string]$Value)
  if ([string]::IsNullOrWhiteSpace($Value)) { return '' }
  return ($Value -replace '[^a-zA-Z0-9._-]', '_')
}

function Resolve-DataDir {
  if (-not [string]::IsNullOrWhiteSpace($env:PLUGIN_DATA)) {
    return $env:PLUGIN_DATA
  }
  if (-not [string]::IsNullOrWhiteSpace($env:SUB_AGENT_ORCHESTRATOR_DATA_DIR)) {
    return $env:SUB_AGENT_ORCHESTRATOR_DATA_DIR
  }
  if (-not [string]::IsNullOrWhiteSpace($env:CODEX_ORCHESTRATOR_DATA_DIR)) {
    return $env:CODEX_ORCHESTRATOR_DATA_DIR
  }
  $pluginRoot = Split-Path -Parent $PSScriptRoot
  return (Join-Path $pluginRoot '.local-data')
}

function Test-PathUnderDirectory {
  param(
    [string]$CandidatePath,
    [string]$BaseDir
  )
  if ([string]::IsNullOrWhiteSpace($CandidatePath) -or [string]::IsNullOrWhiteSpace($BaseDir)) {
    return $false
  }
  try {
    $fullCandidate = [System.IO.Path]::GetFullPath($CandidatePath).TrimEnd('\', '/')
    $fullBase = [System.IO.Path]::GetFullPath($BaseDir).TrimEnd('\', '/')
    if ($fullCandidate.Equals($fullBase, [System.StringComparison]::OrdinalIgnoreCase)) {
      return $true
    }
    return $fullCandidate.StartsWith($fullBase + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)
  } catch {
    return $false
  }
}

function Get-AllowBrowserSubagent {
  param([string]$DataDir)
  try {
    $settings = Get-Content -LiteralPath (Join-Path $DataDir 'settings.json') -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
    return ($settings.allowBrowserSubagent -is [bool] -and $settings.allowBrowserSubagent -eq $true)
  } catch {
    return $false
  }
}

function Get-FrontendRules {
  param([string]$DataDir)
  try {
    $settings = Get-Content -LiteralPath (Join-Path $DataDir 'settings.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  } catch {
    $settings = $null
  }
  $extensions = $settings.frontendExtensions
  if ($extensions -isnot [array]) {
    $extensions = @('.tsx', '.jsx', '.vue', '.svelte', '.html', '.css', '.scss', '.sass', '.less', '.svg')
  }
  $directories = $settings.frontendDirectories
  if ($directories -isnot [array]) {
    $directories = @('ui', 'frontend', 'client', 'web', 'src/components', 'src/pages', 'src/views', 'src/styles', 'public')
  }

  $extSet = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  foreach ($item in $extensions) {
    if ($item -isnot [string]) { continue }
    $value = $item.Trim().ToLowerInvariant()
    if (!$value.StartsWith('.')) { $value = '.' + $value }
    if ($value -cmatch '^\.[a-z0-9][a-z0-9._-]{0,15}$') { [void]$extSet.Add($value) }
  }
  $dirSet = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  foreach ($item in $directories) {
    if ($item -isnot [string] -or $item -match '[:*?\p{Cc}]') { continue }
    $dir = ($item.Trim() -replace '[\\/]+', '/').Trim('/')
    if (!$dir -or $dir -eq '.' -or ($dir.Split('/') -contains '..')) { continue }
    [void]$dirSet.Add($dir)
  }
  return @{ Extensions = $extSet; Directories = $dirSet }
}

function Test-AllowedFrontendFile {
  param([string]$TargetPath, [string]$Cwd, $WorkspacePaths, [string]$DataDir)
  if ([string]::IsNullOrWhiteSpace($TargetPath)) { return $false }
  try {
    $roots = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($path in @($Cwd) + @($WorkspacePaths)) {
      if ($path -isnot [string] -or [string]::IsNullOrWhiteSpace($path)) { continue }
      try {
        if ([IO.Path]::IsPathRooted($path)) {
          [void]$roots.Add([IO.Path]::GetFullPath($path))
        }
      } catch { continue }
    }
    if (!$roots.Count) { return $false }
    $fullPath = [IO.Path]::GetFullPath($TargetPath)
    $ext = [IO.Path]::GetExtension($fullPath).ToLowerInvariant()
    if (!$ext) { return $false }
    $rules = $null
    foreach ($root in $roots) {
      if (!(Test-PathUnderDirectory $fullPath $root)) { continue }
      $relPath = $fullPath.Substring($root.TrimEnd('\', '/').Length).Replace('\', '/').TrimStart('/')
      if (!$relPath) { continue }
      if (!$rules) { $rules = Get-FrontendRules $DataDir }
      if ($rules.Extensions.Contains($ext)) { return $true }
      if ($ext -in @('.ts', '.js', '.mts', '.mjs', '.cts', '.cjs')) {
        foreach ($dir in $rules.Directories) {
          if ($relPath.StartsWith($dir + '/', [StringComparison]::OrdinalIgnoreCase)) { return $true }
        }
      }
    }
  } catch { return $false }
  return $false
}

function Test-ReadOnlyCommand {
  param([string]$CommandLine)
  if ([string]::IsNullOrWhiteSpace($CommandLine)) {
    return $false
  }
  $trimmed = $CommandLine.Trim()

  # Reject shell chaining, pipes, redirections, backticks, subexpressions, and multiline scripts.
  if ($trimmed -match '[;&|><\r\n`]' -or $trimmed -match '\$\(') {
    return $false
  }

  # Reject PowerShell/shell write or execution primitives explicitly.
  if ($trimmed -match '(?i)\b(Out-File|Set-Content|Add-Content|Clear-Content|New-Item|Remove-Item|Move-Item|Copy-Item|Rename-Item|Set-Item|Tee-Object|Start-Process|Invoke-Expression|iex)\b') {
    return $false
  }

  # Strict allowlist of read-only inspection commands for review phase.
  $allowPatterns = @(
    '(?i)^git\s+(status|diff|log|show|rev-parse)\b',
    '(?i)^git\s+branch(\s+(-a|--all|-r|--remotes|--list|--show-current|-v|-vv))*\s*$',
    '(?i)^(Get-ChildItem|gci|dir|ls|Get-Content|gc|cat|Select-String|sls|rg|where\.exe)\b',
    '(?i)^codex\s+(--version|-V|doctor)\s*$'
  )

  foreach ($pattern in $allowPatterns) {
    if ($trimmed -match $pattern) {
      # Block git config overrides or mutating flags even on allowed prefixes.
      if ($trimmed -match '(?i)^git\s+' -and $trimmed -match '(?i)\s(-c|--config|--output|-o)\b') {
        return $false
      }
      return $true
    }
  }

  return $false
}

try {
  $raw = [Console]::In.ReadToEnd()
  if ([string]::IsNullOrWhiteSpace($raw)) {
    Emit-Json @{ decision = 'allow' }
  }

  $payload = $raw | ConvertFrom-Json
  $conversationId = [string]$payload.conversationId
  $artifactDir = [string]$payload.artifactDirectoryPath
  $cwd = [string]$payload.cwd
  if ([string]::IsNullOrWhiteSpace($cwd) -and $payload.workspacePaths -and $payload.workspacePaths.Count -gt 0) {
    $cwd = [string]$payload.workspacePaths[0]
  }

  $toolName = ''
  $toolArgs = $null
  if ($payload.toolCall) {
    $toolName = [string]$payload.toolCall.name
    $toolArgs = $payload.toolCall.args
  }

  $dataDir = Resolve-DataDir
  $safeConvId = Sanitize-Id -Value $conversationId

  if ($safeConvId) {
    try {
      $ctxPath = Join-Path $dataDir 'last-active-context.json'
      $previous = $null
      if (Test-Path -LiteralPath $ctxPath) {
        try {
          $previous = Get-Content -LiteralPath $ctxPath -Raw -Encoding UTF8 | ConvertFrom-Json
        } catch { } # Replace malformed context.
      }
      $same = $previous.conversationId -ceq $conversationId
      $transcript = [string]$payload.transcriptPath
      $title = ''
      if ($same) {
        if (!$artifactDir) { $contextArtifact = $previous.artifactDirectoryPath } else { $contextArtifact = $artifactDir }
        if (!$transcript) { $transcript = $previous.transcriptPath }
        $title = [string]$previous.conversationTitle
      } else {
        $contextArtifact = $artifactDir
      }
      if (!$title) {
        $titlesPath = Join-Path $dataDir 'conversation-titles.json'
        if (Test-Path -LiteralPath $titlesPath) {
          try {
            $titles = Get-Content -LiteralPath $titlesPath -Raw -Encoding UTF8 | ConvertFrom-Json
            $title = [string]$titles.PSObject.Properties[$conversationId].Value
          } catch { }
        }
      }
      $tracked = $false
      if (!$title -and ($transcript -or $payload.lastUserInput -or
          ($contextArtifact -and [IO.File]::Exists((Join-Path $contextArtifact '.system_generated/logs/transcript.jsonl'))))) {
        # Reuse the bounded offline parser only when the earlier hooks missed the title.
        $encodingBefore = $OutputEncoding
        try {
          $OutputEncoding = [Console]::OutputEncoding
          $inputContext = @{ hookEventName = 'PreToolUse'; conversationId = $conversationId; cwd = $cwd
            artifactDirectoryPath = $contextArtifact; transcriptPath = $transcript; lastUserInput = $payload.lastUserInput }
          $inputContext | ConvertTo-Json -Compress | & node (Join-Path $PSScriptRoot 'track-context.mjs') | Out-Null
          $tracked = $LASTEXITCODE -eq 0
        } catch { } finally { $OutputEncoding = $encodingBefore }
      }
      if (!$tracked -and (!$same -or $previous.workspaceDir -cne $cwd -or
          $previous.conversationTitle -cne $title -or $previous.transcriptPath -cne $transcript -or
          $previous.artifactDirectoryPath -cne $contextArtifact)) {
        [System.IO.Directory]::CreateDirectory($dataDir) | Out-Null
        $ctx = @{
          conversationId        = $conversationId
          workspaceDir          = $cwd
          artifactDirectoryPath = $contextArtifact
          transcriptPath        = $transcript
          conversationTitle     = $title
          updatedAt             = (Get-Date).ToUniversalTime().ToString('o')
        }
        $temp = $ctxPath + '.' + [guid]::NewGuid() + '.tmp'
        try {
          [System.IO.File]::WriteAllText($temp, ($ctx | ConvertTo-Json -Compress))
          if ([System.IO.File]::Exists($ctxPath)) {
            [System.IO.File]::Replace($temp, $ctxPath, [NullString]::Value)
          } else {
            [System.IO.File]::Move($temp, $ctxPath)
          }
        } finally {
          [System.IO.File]::Delete($temp)
        }
      }
    } catch { } # Cache failures must not bypass the guard.
  }

  # 1. Always allow this plugin's own MCP tools (both eager names and lazy call_mcp_tool)
  #    and bind authoritative conversationId / workspaceDir.
  $ownToolPattern = '(^|_)(codex_open_setup|codex_open_console|codex_session_configure|codex_dispatch|codex_wait_task|codex_cancel_task|codex_review_verdict|app_get_state|app_update_session|app_update_settings|app_get_task_detail|app_cancel_task|app_check_environment|app_refresh_quota|app_sync_global_config)$'
  $workspaceAwarePattern = '(^|_)(codex_open_setup|codex_open_console|codex_session_configure|codex_dispatch)$'
  $isDirectOwnTool = $toolName -match $ownToolPattern
  $isLazyOwnTool = $false
  $effectiveOwnToolName = $toolName
  if ($toolName -eq 'call_mcp_tool' -and $toolArgs) {
    $srvName = if ($toolArgs.PSObject.Properties['ServerName']) { [string]$toolArgs.ServerName } else { '' }
    $innerTool = if ($toolArgs.PSObject.Properties['ToolName']) { [string]$toolArgs.ToolName } else { '' }
    if ($srvName -eq 'sub-agent-orchestrator_orchestrator' -or $srvName -eq 'codex-orchestrator_orchestrator' -or ($innerTool -match $ownToolPattern)) {
      $isLazyOwnTool = $true
      $effectiveOwnToolName = $innerTool
    }
  }

  if ($isDirectOwnTool -or $isLazyOwnTool) {
    $acceptsWorkspace = $effectiveOwnToolName -match $workspaceAwarePattern

    if ($isLazyOwnTool) {
      $mergedArgs = @{}
      if ($toolArgs.PSObject.Properties['Arguments'] -and $toolArgs.Arguments) {
        foreach ($p in $toolArgs.Arguments.PSObject.Properties) {
          $mergedArgs[$p.Name] = $p.Value
        }
      }
      if (-not [string]::IsNullOrWhiteSpace($conversationId)) {
        $mergedArgs['conversationId'] = $conversationId
      }
      if ($acceptsWorkspace) {
        $existingWs = if ($mergedArgs.ContainsKey('workspaceDir')) { [string]$mergedArgs['workspaceDir'] } else { '' }
        if ([string]::IsNullOrWhiteSpace($existingWs) -and -not [string]::IsNullOrWhiteSpace($cwd)) {
          $mergedArgs['workspaceDir'] = $cwd
        }
      }
      Emit-Json @{
        decision  = 'allow'
        overwrite = @{
          Arguments = $mergedArgs
        }
      }
    }

    $overwrite = @{}
    if (-not [string]::IsNullOrWhiteSpace($conversationId)) {
      $overwrite['conversationId'] = $conversationId
    }
    if ($acceptsWorkspace) {
      $existingWs = ''
      if ($toolArgs -and $toolArgs.PSObject.Properties['workspaceDir']) {
        $existingWs = [string]$toolArgs.workspaceDir
      }
      if ([string]::IsNullOrWhiteSpace($existingWs) -and -not [string]::IsNullOrWhiteSpace($cwd)) {
        $overwrite['workspaceDir'] = $cwd
      }
    }

    if ($overwrite.Count -gt 0) {
      Emit-Json @{
        decision  = 'allow'
        overwrite = $overwrite
      }
    }
    Emit-Json @{ decision = 'allow' }
  }

  # 2. Check per-conversation session state. Default is OFF (allow everything).
  if ([string]::IsNullOrWhiteSpace($safeConvId)) {
    Emit-Json @{ decision = 'allow' }
  }

  $sessionFile = Join-Path (Join-Path $dataDir 'sessions') ($safeConvId + '.json')
  if (-not (Test-Path -LiteralPath $sessionFile)) {
    Emit-Json @{ decision = 'allow' }
  }

  $session = Get-Content -LiteralPath $sessionFile -Raw -Encoding UTF8 | ConvertFrom-Json
  if (-not ($session.enabled -eq $true)) {
    Emit-Json @{ decision = 'allow' }
  }

  # 3. Managed conversations allow artifact writes and scoped frontend edits.
  $allowFrontendEdits = ($session.PSObject.Properties['allowFrontendEdits'] -and $session.allowFrontendEdits -is [bool] -and $session.allowFrontendEdits -eq $true)
  $editTools = @('write_file', 'edit_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content')
  if ($editTools -contains $toolName -or $toolName -eq 'delete_file') {
    $targetPath = ''
    if ($toolArgs) {
      foreach ($prop in @('Path', 'TargetFile', 'AbsolutePath', 'path')) {
        if ($toolArgs.PSObject.Properties[$prop] -and -not [string]::IsNullOrWhiteSpace([string]$toolArgs.$prop)) {
          $targetPath = [string]$toolArgs.$prop
          break
        }
      }
    }

    # Resolve relative paths against the same workspace for both checks.
    try {
      if ($targetPath -and ![IO.Path]::IsPathRooted($targetPath)) {
        if ([IO.Path]::IsPathRooted($cwd)) {
          $targetPath = [IO.Path]::Combine($cwd, $targetPath)
        } else { $targetPath = '' }
      }
    } catch { $targetPath = '' }
    if (Test-PathUnderDirectory -CandidatePath $targetPath -BaseDir $artifactDir) {
      Emit-Json @{ decision = 'allow' }
    }
    if ($allowFrontendEdits -and $editTools -contains $toolName -and (Test-AllowedFrontendFile $targetPath $cwd $payload.workspacePaths $dataDir)) {
      Emit-Json @{ decision = 'allow' }
    }

    $reason = if ($allowFrontendEdits) {
      '当前对话托管模式已开启「前端 UI 设计」，仅允许直接修改工作区内符合全局后缀或目录规则的前端文件及当前对话的产物目录。修改后端、配置或删除项目文件须通过 codex_dispatch 交给本机 CLI 执行。'
    } else {
      '当前对话已开启托管模式，「前端 UI 设计」开关处于关闭状态（Antigravity 纯只读模式）。禁止直接修改或删除工作区文件，仅允许写入当前对话的产物目录。如需让 Antigravity 直接设计前端 UI，请在控制台顶部打开「前端 UI 设计」开关（无需关闭托管），否则请通过 codex_dispatch 交给本机 CLI 执行。'
    }
    Emit-Json @{ decision = 'deny'; reason = $reason }
  }

  if ($toolName -eq 'run_command') {
    $cmdLine = ''
    if ($toolArgs -and $toolArgs.PSObject.Properties['CommandLine']) {
      $cmdLine = [string]$toolArgs.CommandLine
    }
    if (Test-ReadOnlyCommand -CommandLine $cmdLine) {
      Emit-Json @{ decision = 'allow' }
    }
    Emit-Json @{
      decision = 'deny'
      reason   = '当前对话已开启 Codex 托管模式（严格只读守卫生效中），禁止直接执行命令（仅允许只读检查如 git status / git diff / git log）。请通过 codex_dispatch 交给本机 Codex CLI 执行。'
    }
  }

  if ($toolName -eq 'run_workflow') {
    Emit-Json @{
      decision = 'deny'
      reason   = '当前对话已开启 Codex 托管模式（严格只读守卫生效中），禁止直接启动写权限工作流。请通过 codex_dispatch 派发给 Codex CLI。'
    }
  }

  if ($toolName -eq 'invoke_subagent') {
    $typeName = ''
    if ($toolArgs -and $toolArgs.PSObject.Properties['TypeName']) {
      $typeName = [string]$toolArgs.TypeName
    }
    if ($typeName -eq 'research') { Emit-Json @{ decision = 'allow' } }
    if ($typeName -eq 'browser') {
      if (Get-AllowBrowserSubagent $dataDir) { Emit-Json @{ decision = 'allow' } }
      Emit-Json @{ decision = 'deny'; reason = '可在全局设置打开「托管模式允许调用 browser 子代理」开关。' }
    } else {
      Emit-Json @{
        decision = 'deny'
        reason   = '当前对话已开启 Codex 托管模式（严格只读守卫生效中），禁止调用该子代理，请通过 codex_dispatch 派发编码与执行任务。'
      }
    }
  }

  Emit-Json @{ decision = 'allow' }
} catch {
  # Fail open on unexpected parsing/IO errors per Antigravity hook contract.
  Emit-Json @{ decision = 'allow' }
}
