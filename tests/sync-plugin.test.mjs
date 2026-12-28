import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import test from 'node:test';
import { parseSyncArgs, planSync, syncPlugin } from '../scripts/sync-plugin.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(process.cwd(), '.sync-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sourceDir = join(dir, 'source'), target = join(dir, 'target');
  mkdirSync(join(sourceDir, 'dist', 'server'), { recursive: true });
  writeFileSync(join(sourceDir, 'dist', 'server', 'a'), Buffer.from([255, 0]));
  writeFileSync(join(sourceDir, 'hooks.json'), '{}');
  writeFileSync(join(sourceDir, 'private'), 'no');
  const logs = [], commands = [], requests = [];
  const options = { sourceDir, target, log: s => logs.push(s), runNpm: (...args) => commands.push(args),
    env: { ANTIGRAVITY_LS_ADDRESS: 'localhost:1', ANTIGRAVITY_CSRF_TOKEN: 'secret' },
    fetchImpl: async (...args) => { requests.push(args); return { ok: true }; } };
  return { options, logs, commands, requests, sourceDir, target };
}

test('sync target respects the new and legacy environment variables', t => {
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = { ...env, SUB_AGENT_ORCHESTRATOR_PLUGIN_DIR: '', CODEX_ORCHESTRATOR_PLUGIN_DIR: '' };
  assert.equal(parseSyncArgs([]).target, join(homedir(), '.gemini', 'config', 'plugins', 'sub-agent-orchestrator'));
  process.env.CODEX_ORCHESTRATOR_PLUGIN_DIR = 'legacy';
  assert.equal(parseSyncArgs([]).target, 'legacy');
  process.env.SUB_AGENT_ORCHESTRATOR_PLUGIN_DIR = 'new';
  assert.equal(parseSyncArgs([]).target, 'new');
  assert.equal(parseSyncArgs(['--target', 'explicit']).target, 'explicit');
});

test('CLI switches, aliases and errors', () => {
  assert.deepEqual(parseSyncArgs(['-n', '--no-build', '--no-refresh', '--target', 'a b', '--install-deps']),
    { dryRun: true, build: false, refresh: false, installDeps: true, target: 'a b', help: false });
  assert.equal(parseSyncArgs(['--target=abc']).target, 'abc');
  for (const flag of ['-h', '--help']) assert.equal(parseSyncArgs([flag]).help, true);
  for (const arg of ['--target', '--target=', '--unknown']) assert.throws(() => parseSyncArgs([arg]));
});

test('dry run is byte-aware without any side effects', async t => {
  const { options, target, logs, commands, requests } = fixture(t);
  const plan = await syncPlugin({ ...options, dryRun: true, installDeps: true });
  assert.deepEqual(plan.stats, { added: 2, updated: 0, unchanged: 0 });
  assert.equal(existsSync(target), false);
  assert.equal(commands.length + requests.length, 0);
  assert.match(logs.join('\n'), /需重启 Antigravity/);
  assert.match(logs.join('\n'), /npm ci/);
});

test('build, first install, refresh and lossless incremental sync', async t => {
  const { options, target, sourceDir, commands, requests, logs } = fixture(t);
  await syncPlugin(options);
  assert.deepEqual(commands, [[['run', 'build'], sourceDir], [['ci', '--omit=dev'], target]]);
  assert.equal(existsSync(join(target, 'private')), false);
  const [url, init] = requests[0];
  assert.equal(url, 'http://localhost:1/exa.language_server_pb.LanguageServerService/RefreshMcpServers');
  assert.equal(init.method, 'POST');
  assert.ok(init.signal instanceof AbortSignal);
  assert.deepEqual(init.headers, { 'x-codeium-csrf-token': 'secret', 'Content-Type': 'application/json' });
  assert.deepEqual(JSON.parse(init.body), { serverName: 'sub-agent-orchestrator_orchestrator' });
  const protectedDirs = ['node_modules', 'plugin_data', '.local-data', 'dist'];
  for (const name of protectedDirs) {
    mkdirSync(join(target, name), { recursive: true });
    writeFileSync(join(target, name, 'user'), 'keep');
  }
  writeFileSync(join(target, 'dist', 'server', 'a'), Buffer.from([254, 0]));
  const next = await syncPlugin({ ...options, build: false, refresh: false });
  assert.deepEqual(next.stats, { added: 0, updated: 1, unchanged: 1 });
  assert.equal(next.hooksChanged, false);
  assert.equal(planSync(sourceDir, target).stats.unchanged, 2);
  for (const name of protectedDirs) assert.equal(readFileSync(join(target, name, 'user'), 'utf8'), 'keep');
  assert.equal(requests.length, 1);
  assert.equal(commands.length, 2);
  await syncPlugin({ ...options, installDeps: true, build: false, env: {} });
  assert.equal(commands.length, 3);
  assert.equal(requests.length, 1);
  assert.match(logs.at(-1), /缺少/);
  const backup = readdirSync(target).find(name => name.startsWith('node_modules.backup-'));
  assert.equal(readFileSync(join(target, backup, 'user'), 'utf8'), 'keep');
});

test('refresh failure is visible and linked user files cannot be overwritten', async t => {
  const { options, target } = fixture(t);
  await assert.rejects(syncPlugin({ ...options, fetchImpl: async () => ({ ok: false, status: 503 }) }), /503/);
  linkSync(join(target, 'hooks.json'), join(target, 'user'));
  await assert.rejects(syncPlugin(options), /拒绝写入链接/);
});
