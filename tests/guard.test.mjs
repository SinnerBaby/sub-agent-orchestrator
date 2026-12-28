import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const cwd = process.cwd();
const workspaceFile = join(cwd, 'example.txt');
const frontendSessions = { 'conv-enabled': { enabled: true, allowFrontendEdits: true } };

function fixture(t, sessions = { 'conv-enabled': true }, dataEnv = {}) {
  const data = mkdtempSync(join(tmpdir(), 'orchestrator-guard-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const artifactDirectoryPath = join(data, 'artifacts');
  mkdirSync(artifactDirectoryPath);
  mkdirSync(join(data, 'sessions'));
  for (const [conversationId, value] of Object.entries(sessions)) {
    const session = typeof value === 'boolean' ? { enabled: value } : value;
    writeFileSync(join(data, 'sessions', conversationId + '.json'),
      JSON.stringify({ conversationId, ...session }));
  }

  function guard(name, args, conversationId = 'conv-enabled', context = {}) {
    const input = JSON.stringify({ conversationId, cwd, artifactDirectoryPath, ...context, toolCall: { name, args } });
    return JSON.parse(execFileSync('powershell', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', './hooks/guard.ps1',
    ], { input, encoding: 'utf8', env: { ...process.env, PLUGIN_DATA: data, ...dataEnv, ANTIGRAVITY_APP_DATA_DIR: '' }, windowsHide: true, timeout: 15000 }));
  }
  return { guard, data, artifactDirectoryPath };
}

function track(data, payload, appDataDir = '', dataEnv = {}) {
  const output = execFileSync(process.execPath, ['./hooks/track-context.mjs'], {
    input: JSON.stringify(payload), encoding: 'utf8',
    env: { ...process.env, PLUGIN_DATA: data, ...dataEnv, ANTIGRAVITY_LS_ADDRESS: '', ANTIGRAVITY_APP_DATA_DIR: appDataDir },
    windowsHide: true, timeout: 5000,
  });
  assert.equal(output, '{}');
  return JSON.parse(readFileSync(join(data, 'last-active-context.json'), 'utf8'));
}

test('both hooks prefer PLUGIN_DATA, then the new data directory, then the legacy one', t => {
  for (const key of ['PLUGIN_DATA', 'SUB_AGENT_ORCHESTRATOR_DATA_DIR', 'CODEX_ORCHESTRATOR_DATA_DIR']) {
    const env = { PLUGIN_DATA: '', SUB_AGENT_ORCHESTRATOR_DATA_DIR: '' };
    const { data, guard } = fixture(t, undefined, env);
    env.CODEX_ORCHESTRATOR_DATA_DIR = join(data, 'legacy');
    if (key === 'PLUGIN_DATA') env.SUB_AGENT_ORCHESTRATOR_DATA_DIR = join(data, 'new');
    env[key] = data;
    const payload = { hookEventName: 'SessionStart', conversationId: 'conv-enabled', cwd };
    assert.equal(track(data, payload, '', env).conversationId, payload.conversationId);
    assert.equal(guard('run_workflow', {}).decision, 'deny');
  }
});

test('first USER_INPUT supplies both offline title caches after SessionStart', t => {
  const { data, guard } = fixture(t);
  const conversationId = 'conv-enabled';
  const transcriptPath = join(data, 'transcript.jsonl');
  const payload = { hookEventName: 'SessionStart', conversationId, cwd, transcriptPath };
  track(data, payload);
  const first = '  整理   对话记录\n并生成摘要  ';
  writeFileSync(transcriptPath, [
    'invalid', JSON.stringify({ type: 'SYSTEM', content: '<USER_REQUEST>忽略</USER_REQUEST>' }),
    ...[first, '第二条'].map(text => JSON.stringify({ type: 'USER_INPUT',
      content: 'metadata<USER_REQUEST>' + text + '</USER_REQUEST>metadata' })),
  ].join('\n'));
  const context = track(data, { ...payload, hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: '其他' });
  assert.equal(context.conversationTitle, '整理 对话记录 并生成摘要');
  assert.deepEqual(JSON.parse(readFileSync(join(data, 'conversation-titles.json'), 'utf8')),
    { [conversationId]: context.conversationTitle });
  guard('read_file', {}, 'other');
  guard('read_file', {});
  assert.equal(JSON.parse(readFileSync(join(data, 'last-active-context.json'), 'utf8')).conversationTitle, context.conversationTitle);
});

test('PreToolUse replaces both truncated title caches when an annotation appears', t => {
  const { data } = fixture(t);
  const conversationId = 'conv-enabled';
  const old = '旧'.repeat(28);
  const first = track(data, { hookEventName: 'SessionStart', conversationId, lastUserInput: old + '消息' }, data);
  assert.equal(first.conversationTitle, old);
  mkdirSync(join(data, 'annotations'));
  writeFileSync(join(data, 'annotations', conversationId + '.pbtxt'), 'title:"中文 \\"标题\\" \\\\ \\u4f60\\u597d"');
  const updated = track(data, { hookEventName: 'PreToolUse', conversationId }, data);
  assert.equal(updated.conversationTitle, '中文 "标题" \\ 你好');
  assert.equal(JSON.parse(readFileSync(join(data, 'conversation-titles.json'), 'utf8'))[conversationId], updated.conversationTitle);
});

test('guard recovers a title from artifact logs without a preceding hook', t => {
  const { data, guard, artifactDirectoryPath } = fixture(t);
  const logs = join(artifactDirectoryPath, '.system_generated', 'logs');
  mkdirSync(logs, { recursive: true });
  writeFileSync(join(logs, 'transcript.jsonl'), JSON.stringify({ type: 'USER_INPUT', text: '<USER_REQUEST>修复队列</USER_REQUEST>' }));
  assert.equal(guard('write_file', { Path: workspaceFile }).decision, 'deny');
  assert.equal(JSON.parse(readFileSync(join(data, 'last-active-context.json'), 'utf8')).conversationTitle, '修复队列');
});

test('tracking reads only 16 KiB and limits lastUserInput to 28 characters', t => {
  const { data } = fixture(t);
  const transcriptPath = join(data, 'transcript.jsonl');
  writeFileSync(transcriptPath, ' '.repeat(16384) + '\n' + JSON.stringify({ type: 'USER_INPUT', text: '<USER_REQUEST>忽略</USER_REQUEST>' }));
  const context = track(data, { hookEventName: 'SessionStart', conversationId: 'a', transcriptPath,
    lastUserInput: '  ' + '字'.repeat(27) + '😀结束' });
  assert.equal(context.conversationTitle, '字'.repeat(27) + '😀');
});

test('SessionStart tracks the workspace and skips unchanged contexts', t => {
  const { data, artifactDirectoryPath } = fixture(t);
  const payload = { hookEventName: 'SessionStart', conversationId: 'conv-A', workspacePaths: [cwd], artifactDirectoryPath };
  const context = track(data, payload);
  assert.equal(context.conversationId, 'conv-A');
  assert.equal(context.workspaceDir, cwd);
  assert.equal(context.artifactDirectoryPath, artifactDirectoryPath);
  assert.deepEqual(track(data, payload), context);
  assert.equal(track(data, { ...payload, cwd: data }).workspaceDir, data);
});

test('PreInvocation switches context only on the first invocation', t => {
  const { data } = fixture(t);
  track(data, { hookEventName: 'SessionStart', conversationId: 'conv-A', cwd });
  const payload = { hookEventName: 'PreInvocation', conversationId: 'conv-B', cwd, invocationNum: 0 };
  const context = track(data, payload);
  assert.equal(context.conversationId, 'conv-B');
  assert.deepEqual(track(data, { ...payload, invocationNum: 1, conversationId: 'conv-C' }), context);
});

test('read_file switches active context without plugin tool injection', t => {
  const { data, guard } = fixture(t);
  track(data, { hookEventName: 'SessionStart', conversationId: 'conv-A', cwd });
  assert.deepEqual(guard('read_file', { Path: workspaceFile }, 'conv-B'), { decision: 'allow' });
  const context = JSON.parse(readFileSync(join(data, 'last-active-context.json'), 'utf8').replace(/^\uFEFF/, ''));
  assert.equal(context.conversationId, 'conv-B');
  assert.equal(context.workspaceDir, cwd);
});

for (const id of ['conv-unconfigured', 'conv-disabled']) {
  test(id + ' allows ordinary writes, edits and commands', t => {
    const { guard } = fixture(t, { 'conv-disabled': { enabled: false, allowFrontendEdits: false } });
    assert.equal(guard('write_file', { Path: workspaceFile }, id).decision, 'allow');
    assert.equal(guard('edit_file', { TargetFile: workspaceFile }, id).decision, 'allow');
    assert.equal(guard('run_command', { CommandLine: 'npm test' }, id).decision, 'allow');
  });
}

test('enabled and disabled conversations share storage without sharing restrictions', t => {
  const { guard } = fixture(t, { 'conv-enabled': true, 'conv-disabled': false });
  const args = { Path: workspaceFile };
  assert.equal(guard('write_file', args, 'conv-enabled').decision, 'deny');
  assert.equal(guard('write_file', args, 'conv-disabled').decision, 'allow');
});

for (const allowFrontendEdits of [undefined, false, 'true', 1, null]) {
  test('managed workspace stays read-only with allowFrontendEdits = ' + JSON.stringify(allowFrontendEdits), t => {
    const { guard, artifactDirectoryPath } = fixture(t, { 'conv-enabled': { enabled: true, allowFrontendEdits } });
    for (const Path of ['src/App.tsx', 'styles/theme.css', 'ui/main.ts']) {
      const result = guard('edit_file', { Path });
      assert.equal(result.decision, 'deny', Path);
      assert.match(result.reason, /前端 UI 设计.*关闭.*纯只读.*codex_dispatch/u);
    }
    const Path = join(artifactDirectoryPath, 'plan.md');
    assert.equal(guard('write_file', { Path }).decision, 'allow');
    assert.equal(guard('delete_file', { Path }).decision, 'allow');
    assert.equal(guard('run_command', { CommandLine: 'git status' }).decision, 'allow');
  });
}

test('managed conversations in shared storage have independent frontend permissions', t => {
  const { guard } = fixture(t, { ...frontendSessions, other: { enabled: true, allowFrontendEdits: false } });
  const args = { Path: 'ui/main.ts' };
  assert.equal(guard('edit_file', args).decision, 'allow');
  assert.equal(guard('edit_file', args, 'other').decision, 'deny');
  assert.equal(guard('delete_file', args).decision, 'deny');
  assert.equal(guard('run_command', { CommandLine: 'npm test' }).decision, 'deny');
});

test('non-frontend writes and edits are denied with a Chinese explanation', t => {
  const { guard } = fixture(t, frontendSessions);
  for (const name of ['write_file', 'edit_file']) {
    const result = guard(name, { Path: workspaceFile });
    assert.equal(result.decision, 'deny', name);
    assert.match(result.reason, /已开启「前端 UI 设计」.*全局.*codex_dispatch/u);
  }
});

test('all editing tools accept default frontend extensions in the workspace', t => {
  const { guard } = fixture(t, frontendSessions);
  for (const [tool, Path] of [
    ['write_file', 'src/App.tsx'], ['edit_file', 'styles/theme.css'],
    ['write_to_file', 'index.html'], ['replace_file_content', 'assets/icon.svg'],
    ['multi_replace_file_content', join(cwd, 'views/Home.VUE')],
  ]) {
    assert.equal(guard(tool, { TargetFile: Path }).decision, 'allow', Path);
  }
});

test('script permissions use complete root-relative directory segments', t => {
  const { guard } = fixture(t, frontendSessions);
  for (const Path of ['UI/src/types.ts', 'src/components/helper.js', 'public/main.MJS']) {
    assert.equal(guard('edit_file', { Path }).decision, 'allow', Path);
  }
  for (const Path of ['server/index.ts', 'ui-backend/server.ts', 'ui/../server/index.ts',
    'package.json', 'ui/package.json', 'ui/.env', 'ui/script.ps1', 'nested/ui/file.ts']) {
    assert.equal(guard('write_file', { Path }).decision, 'deny', Path);
  }
});

test('frontend edits require a workspace root and cannot escape it or delete files', t => {
  const { guard, data, artifactDirectoryPath } = fixture(t, frontendSessions);
  for (const Path of ['', '../outside.tsx', join(cwd + '2', 'outside.tsx')]) {
    assert.equal(guard('write_file', { Path }).decision, 'deny', Path);
  }
  assert.equal(guard('edit_file', { Path: join(cwd, 'x.css') }, undefined, { cwd: '' }).decision, 'deny');
  const context = { cwd: data, workspacePaths: ['', data, cwd] };
  assert.equal(guard('edit_file', { Path: join(cwd, 'ui/main.ts') }, undefined, context).decision, 'allow');
  assert.equal(guard('edit_file', { Path: '../x.css' }, undefined, { cwd: data }).decision, 'deny');
  assert.equal(guard('delete_file', { Path: 'src/App.tsx' }).decision, 'deny');
  assert.equal(guard('delete_file', { Path: join(artifactDirectoryPath, 'App.tsx') }).decision, 'allow');
});

test('frontend settings reload on each edit, filter invalid entries and respect empty arrays', t => {
  const { guard, data } = fixture(t, frontendSessions);
  const file = join(data, 'settings.json');
  const save = (frontendExtensions, frontendDirectories) =>
    writeFileSync(file, JSON.stringify({ frontendExtensions, frontendDirectories }));
  const check = (Path, expected) => assert.equal(guard('write_file', { Path }).decision, expected, Path);
  save([' MDX ', '*', '.*', '../tsx', 'a b', 'abcdefghijklmnopq'], [' /app\\src// ', '..', '.', 'app/../server', '*']);
  check('main.mdx', 'allow');
  check('app/src/view.cts', 'allow');
  check('server/main.ts', 'deny');
  check('x.abcdefghijklmnopq', 'deny');
  check('src/App.tsx', 'deny');
  check('ui/helper.ts', 'deny');
  save([], ['ui']);
  check('ui/App.tsx', 'deny');
  check('ui/helper.ts', 'allow');
  save([], []);
  check('ui/helper.ts', 'deny');
  check('ui/App.tsx', 'deny');
  save('invalid', []);
  check('ui/App.tsx', 'allow');
  check('ui/helper.ts', 'deny');
  writeFileSync(file, '{');
  check('ui/helper.ts', 'allow');
  check('server/main.ts', 'deny');
});

test('artifact writes are allowed inside the directory but traversal is denied', t => {
  const { guard, artifactDirectoryPath } = fixture(t);
  assert.equal(guard('write_file', { Path: join(artifactDirectoryPath, 'plan.md') }).decision, 'allow');
  const escape = artifactDirectoryPath + '\\..\\escape.txt';
  assert.equal(guard('write_file', { Path: escape }).decision, 'deny');
});

const commands = {
  allow: ['git status', 'git diff', 'git log -n 5', 'Get-ChildItem', 'codex --version'],
  deny: ['npm test', 'npm run build', 'npm run typecheck', 'npm install',
    'git diff > out.txt', 'git status; Remove-Item x', 'git status | Out-File a.txt',
    'codex exec "hi"', 'git -c core.pager=calc diff'],
};
for (const [decision, lines] of Object.entries(commands)) {
  for (const CommandLine of lines) {
    test('run_command ' + decision + ' — ' + CommandLine, t => {
      assert.equal(fixture(t).guard('run_command', { CommandLine }).decision, decision);
    });
  }
}

test('workflows and self delegation are denied while research is allowed', t => {
  const { guard } = fixture(t);
  assert.equal(guard('run_workflow', {}).decision, 'deny');
  assert.equal(guard('invoke_subagent', { TypeName: 'self' }).decision, 'deny');
  assert.equal(guard('invoke_subagent', { TypeName: 'research' }).decision, 'allow');
});

test('plugin configuration binds the actual conversation and caches its workspace', t => {
  const { guard, data } = fixture(t);
  const name = 'mcp_sub-agent-orchestrator_orchestrator_codex_session_configure';
  const result = guard(name, { conversationId: 'wrong-id', enabled: true }, 'conv-enabled');
  assert.equal(result.decision, 'allow');
  assert.equal(result.overwrite.conversationId, 'conv-enabled');
  assert.equal(result.overwrite.workspaceDir, cwd);
  const cache = readFileSync(join(data, 'last-active-context.json'), 'utf8');
  const context = JSON.parse(cache.replace(/^\uFEFF/, ''));
  assert.equal(context.conversationId, 'conv-enabled');
  assert.equal(context.workspaceDir, cwd);
});

test('lazy calls recognize both server names independently of tool name matching', t => {
  const { guard } = fixture(t);
  for (const ServerName of ['sub-agent-orchestrator_orchestrator', 'codex-orchestrator_orchestrator']) {
    const out = guard('call_mcp_tool', { ServerName, ToolName: 'probe', Arguments: {} });
    assert.equal(out.decision, 'allow');
    assert.equal(out.overwrite.Arguments.conversationId, 'conv-enabled');
  }
});

test('binds context inside Arguments for lazy call_mcp_tool invocations', t => {
  const { guard, data } = fixture(t);
  const out = guard('call_mcp_tool', {
    ServerName: 'sub-agent-orchestrator_orchestrator',
    ToolName: 'codex_session_configure',
    Arguments: { enabled: true, effort: 'medium' },
  }, 'conv-lazy');
  assert.equal(out.decision, 'allow');
  assert.deepEqual(out.overwrite, {
    Arguments: {
      enabled: true,
      effort: 'medium',
      conversationId: 'conv-lazy',
      workspaceDir: cwd,
    },
  });
  const cache = JSON.parse(readFileSync(join(data, 'last-active-context.json'), 'utf8').replace(/^\uFEFF/, ''));
  assert.equal(cache.conversationId, 'conv-lazy');
});

for (const ToolName of ['codex_wait_task', 'codex_cancel_task']) {
  test('binds only the conversation for lazy ' + ToolName, t => {
    const { guard } = fixture(t);
    const out = guard('call_mcp_tool', {
      ServerName: 'sub-agent-orchestrator_orchestrator', ToolName,
      Arguments: { taskId: 't1', conversationId: 'wrong-id' },
    });
    assert.equal(out.decision, 'allow');
    assert.deepEqual(out.overwrite.Arguments, { taskId: 't1', conversationId: 'conv-enabled' });
  });
}

test('omits workspaceDir for review verdict tool in lazy call_mcp_tool', t => {
  const { guard } = fixture(t);
  const out = guard('call_mcp_tool', {
    ServerName: 'sub-agent-orchestrator_orchestrator',
    ToolName: 'codex_review_verdict',
    Arguments: { taskId: 't1', verdict: 'approved', summary: 'ok' },
  }, 'conv-lazy');
  assert.equal(out.decision, 'allow');
  assert.equal(out.overwrite.Arguments.conversationId, 'conv-lazy');
  assert.equal('workspaceDir' in out.overwrite.Arguments, false);
});

test('browser requires literal true, never relaxes self and reloads settings', t => {
  const { data, guard } = fixture(t);
  const invoke = TypeName => guard('invoke_subagent', { TypeName });
  const settings = join(data, 'settings.json');
  assert.match(invoke('browser').reason, /托管模式允许调用 browser 子代理/);
  for (const raw of ['{', '{}', ...[false, 'true', 1, null].map(allowBrowserSubagent => JSON.stringify({ allowBrowserSubagent }))]) {
    writeFileSync(settings, raw);
    assert.equal(invoke('browser').decision, 'deny');
  }
  writeFileSync(settings, '{"allowBrowserSubagent":true}');
  assert.equal(invoke('browser').decision, 'allow');
  assert.equal(invoke('research').decision, 'allow');
  assert.equal(invoke('self').decision, 'deny');
  for (const name of ['app_refresh_quota', 'app_sync_global_config'])
    assert.equal(guard(name, {}).overwrite.conversationId, 'conv-enabled');
});
