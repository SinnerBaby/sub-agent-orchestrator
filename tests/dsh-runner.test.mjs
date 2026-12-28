import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { buildDshExecArgs, checkDshEnvironment, parseDshLine, resolveDshHome,
  resolveDshSpawn, runDshTask } from '../dist/server/dsh-runner.js';

function fixture(t) {
  const workspaceDir = mkdtempSync(join(process.cwd(), '.dsh-test-'));
  t.after(() => rmSync(workspaceDir, { recursive: true, force: true, maxRetries: 3 }));
  const dshBinaryPath = join(workspaceDir, 'mock cli.cjs');
  return { dshHome: workspaceDir, workspaceDir, dshBinaryPath, sandbox: 'read-only', prompt: 'hello & "你好"' };
}

test('headless patch, stdin and validated resume', () => {
  const patchFile = 'a & b %!.yml';
  const base = ['--profile', 'headless', '--patch', patchFile, '--json'];
  assert.deepEqual(buildDshExecArgs({ patchFile }), [...base, '-']);
  assert.deepEqual(buildDshExecArgs({ patchFile, resume: true, sessionId: ' a ' }), [...base, '--session-id', 'a', '-']);
  for (const sessionId of [undefined, ' ', ' --bad', 'x\n', '\0', '"'])
    assert.throws(() => buildDshExecArgs({ patchFile, resume: true, sessionId }), /DSH 会话 ID/);
  assert.throws(() => buildDshExecArgs({ patchFile: 'x"' }));
});

test('discovery precedence, missing CLI, JS shims, versions and profile names only', async t => {
  const { workspaceDir: home, dshBinaryPath: bin } = fixture(t);
  const saved = { ...process.env };
  t.after(() => { process.env = saved; });
  process.env = { ...saved, DSH_HOME: home, DSH_BIN: '', DSH_CLI_PATH: '', ProgramFiles: home, ProgramW6432: home, PATH: process.platform === 'win32'
    ? join(saved.SystemRoot, 'System32') : home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home };
  assert.equal(resolveDshHome(), home);
  assert.equal(resolveDshHome('override'), 'override');
  mkdirSync(join(home, 'profiles', 'alpha'), { recursive: true });
  writeFileSync(join(home, 'profiles', 'file'), 'ignore');
  let count = 0;
  const probe = { registryProbe: () => { count++; return []; } };
  const none = await checkDshEnvironment(undefined, home, probe);
  resolveDshSpawn(undefined, probe);
  if (process.platform === 'win32') {
    assert.equal(count, 1);
    resolveDshSpawn(undefined, { ...probe, force: true });
    assert.equal(count, 2);
  }
  assert.deepEqual(none.profiles, ['alpha']);
  assert.equal(none.hasHomeDir, true);
  assert.equal(none.source, 'none');
  assert.match(none.error, /DSH_BIN/);
  process.env.DSH_BIN = ' ' + bin + ' ';
  assert.equal(resolveDshSpawn().source, 'env');
  assert.equal((await checkDshEnvironment()).available, false);
  writeFileSync(bin, "console.log(process.argv[2] === '--version' ? 'v1' : 'wrong')");
  const info = await checkDshEnvironment(bin, join(home, 'missing'));
  assert.equal(info.source, 'configured');
  assert.equal(info.hasHomeDir, false);
  assert.equal(info.version, 'v1');
  assert.equal(info.available, true);
  process.env.DSH_CLI_PATH = 'other';
  assert.equal(resolveDshSpawn().executable, 'other');
  delete process.env.DSH_CLI_PATH;
  delete process.env.DSH_BIN;
  if (process.platform !== 'win32') {
    writeFileSync(join(home, 'dsh'), '', { mode: 0o755 });
    assert.equal(resolveDshSpawn().source, 'path');
    return;
  }
  const desktop = join(home, 'resources', 'runtime', 'cli', 'bin');
  mkdirSync(desktop, { recursive: true });
  writeFileSync(join(desktop,'dsh.cmd'), '@echo desktop');
  assert.equal(resolveDshSpawn(undefined, {registryProbe: () => [home]}).executable, join(desktop, 'dsh.cmd'));
  const dir = join(home, 'npm');
  mkdirSync(dir);
  const wrapper = join(dir, 'dsh.cmd');
  writeFileSync(wrapper, '@echo v2');
  assert.equal(resolveDshSpawn(undefined, probe).source, 'desktop');
  process.env.PATH = dir + ';' + process.env.PATH;
  assert.equal(resolveDshSpawn().source, 'path');
  assert.equal((await checkDshEnvironment(wrapper)).version, 'v2');
  const special = join(home, 'wrap & ! % (1).cmd');
  writeFileSync(special, '@echo off\r\n@echo "%~7"\r\n@if not exist "%~4" exit /b 2\r\n');
  const wrapped = await runDshTask({ workspaceDir: home, dshHome: home, dshBinaryPath: special,
    resume: true, sessionId: 'a & ! %TEMP%', sandbox: 'read-only', prompt: '' });
  assert.equal(wrapped.status, 'completed', wrapped.stderr);
  assert.equal(wrapped.lastMessage, '"a & ! %TEMP%"');
  const pkg = join(dir, 'node_modules', '@deepseek-ai', 'dsh');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'package.json'), '{"bin":{"dsh":"main.mjs"}}');
  writeFileSync(join(pkg, 'main.mjs'), "console.log('v3')");
  assert.equal(resolveDshSpawn(wrapper).command, "cmd.exe");
  assert.equal((await checkDshEnvironment(wrapper)).version, 'v2');
});

test('NDJSON parses IDs, tools, messages, text fallback and errors', () => {
  const result = { events: [] };
  const emit = data => parseDshLine(JSON.stringify(data), result);
  for (const [i, data] of [{ session_id: '0' }, { sessionId: '1' }, { session: { id: '2' } }].entries()) {
    emit(data);
    assert.equal(result.threadId, String(i));
  }
  for (const name of ['read_file', 'apply_patch', 'shell']) emit({ type: 'tool/call', name });
  emit({ method: 'tool/result', params: { output: 'ok' } });
  assert.deepEqual(result.events.slice(-4).map(e => e.kind), ['read', 'edit', 'exec', 'info']);
  for (const type of ['text', 'message', 'assistant', 'result', 'final']) {
    emit({ type, content: type });
    assert.equal(result.lastMessage, type);
  }
  for (const line of ['a', '', 'b']) parseDshLine(line, result);
  assert.equal(result.lastMessage, 'final\na\nb');
  emit({ type: 'error', error: { message: 'bad' } });
  assert.equal(result.status, 'failed');
  assert.equal(result.events.at(-1).summary, 'bad');
});

test('runner streams throttled progress, passes stdin only and captures failure', async t => {
  const options = fixture(t);
  writeFileSync(options.dshBinaryPath, [
    "const prompt = require('fs').readFileSync(0,'utf8');",
    "console.log(JSON.stringify({session_id:'s'}));",
    "console.log(JSON.stringify({type:'final',text:JSON.stringify([prompt,...process.argv.slice(2)])}));",
    "setTimeout(()=>{},650);",
  ].join('\n'));
  const progress = [];
  const result = await runDshTask({ ...options, onProgress: p => progress.push(p) });
  assert.equal(result.status, 'completed', result.stderr);
  const args = JSON.parse(result.lastMessage);
  const patchFile = args[4];
  assert.deepEqual(args, [options.prompt, ...buildDshExecArgs({patchFile})]);
  assert.equal(existsSync(patchFile), false);
  assert.equal(progress.length, 2);
  assert.equal(progress[0].threadId, 's');
  assert.ok(progress[1].durationMs - progress[0].durationMs >= 480);
  assert.ok(Array.isArray(result.changedFiles));
  writeFileSync(options.dshBinaryPath, "console.error('failure'); process.exitCode=2");
  const failed = await runDshTask(options);
  assert.equal(failed.status, 'failed');
  assert.match(failed.stderr, /failure/);
});

for (const [label, code, limits, pattern] of [
  ['idle', '', { idleTimeoutSec: 0.4, maxTotalTimeoutSec: 3 }, /静默超时/],
  ['total', "console.error('busy')", { idleTimeoutSec: 0.5, maxTotalTimeoutSec: 0.9 }, /总时长/],
  ['legacy', '', { timeoutSeconds: 0.3 }, /总时长/],
  ['abort', '', { timeoutSeconds: 3 }, /已取消/],
]) test('DSH stop: ' + label, async t => {
  const options = fixture(t);
  writeFileSync(options.dshBinaryPath, 'setInterval(()=>{' + code + '},40)');
  const result = await runDshTask({ ...options, ...limits, signal: label === 'abort' ? AbortSignal.timeout(250) : undefined });
  assert.equal(result.status, 'failed');
  assert.match(result.stderr, pattern);
});

test('child reads overlay and restricted permissions with isolated credentials', async t => {
  const options = fixture(t);
  writeFileSync(join(options.dshHome,'.credentials.yaml'), 'refs:\n  DEEPSEEK_API_KEY: fake\n  OTHER_API_KEY: secret');
  writeFileSync(options.dshBinaryPath, `
    const yaml = require('fs').readFileSync(process.argv[5], 'utf8');
    console.log(JSON.stringify({type:'final', text: JSON.stringify([process.env.DSH_PERMISSION_MODE,
      process.env.DEEPSEEK_API_KEY === 'fake', process.env.OTHER_API_KEY === 'secret', yaml])}));`);
  for (const sandbox of ['read-only','workspace-write','approve-for-me']) {
    const result = await runDshTask({...options, sandbox, reasoningEffort:'low'});
    const [mode, key, other, yaml] = JSON.parse(result.lastMessage);
    assert.equal(mode, sandbox === 'read-only' ? sandbox : 'workspace-write');
    assert.equal(key,true);
    assert.equal(other,false);
    assert.match(yaml,/thinking: enabled/);
    assert.match(yaml,/reasoningEffort: low/);
  }
});

for (const [name, code, limit, expected] of [
  ['continuous', 'setInterval(think,40)', 0.3, 'failed'],
  ['disabled', 'think();setTimeout(think,400)', 0, 'completed'],
  ['reset', 'think();setTimeout(()=>console.log("{}"),100);setTimeout(think,500)', 0.3, 'completed'],
  ['quiet', 'think();setTimeout(think,2100)', 1.8, 'completed'],
]) test('thinking ' + name, async t => {
  const options = fixture(t);
  writeFileSync(options.dshBinaryPath, 'function think(){console.log(JSON.stringify({type:"thinking"}))};' + code);
  const result = await runDshTask({...options, maxThinkingSec:limit, timeoutSeconds:4});
  assert.equal(result.status,expected,result.stderr);
  if (expected === 'failed') assert.match(result.stderr,/单轮思考超时熔断（阈值 0.3s）/);
});
