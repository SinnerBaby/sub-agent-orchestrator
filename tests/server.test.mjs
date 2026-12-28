import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { buildCodexExecArgs } from '../dist/server/codex-runner.js';
import { pluginRoot, resolveDataDir, SessionStore } from '../dist/server/store.js';
import { recentViewedConversation } from '../hooks/track-context.mjs';

const options = {
  workspaceDir: process.cwd(), outputFile: 'last message.txt', model: 'gpt-6.3-astra',
  effort: 'medium', sandbox: 'workspace-write', skipGitRepoCheck: true,
};

test('new run uses the exact exec flags and reads the prompt from stdin', () => {
  assert.deepEqual(buildCodexExecArgs(options), [
    'exec', '-s', 'workspace-write', '-C', process.cwd(), '--json', '-o', 'last message.txt',
    '--effort', 'medium', '-m', 'gpt-6.3-astra', '--skip-git-repo-check', '-',
  ]);
});

test('approve-for-me replaces the sandbox flag', () => {
  const args = buildCodexExecArgs({ ...options, sandbox: 'approve-for-me' });
  assert.equal(args[1], '--approve-for-me');
  assert.ok(!args.includes('-s'));
});

test('resume keeps exec options before the subcommand and thread ID before stdin', () => {
  const args = buildCodexExecArgs({ ...options, resume: true, threadId: 'thread-1' });
  assert.deepEqual(args.slice(0, 6), ['exec', '-s', 'workspace-write', '-C', process.cwd(), 'resume']);
  assert.deepEqual(args.slice(-2), ['thread-1', '-']);
});

test('resume rejects missing, blank and option-like thread IDs', () => {
  for (const threadId of [undefined, '', '  ', '--last']) {
    assert.throws(() => buildCodexExecArgs({ ...options, resume: true, threadId }), /线程 ID/);
  }
});

function temporaryData(t) {
  const data = mkdtempSync(join(process.cwd(), '.orchestrator-server-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  return data;
}

const readJson = file => JSON.parse(readFileSync(file, 'utf8'));

test('data directory precedence includes the legacy environment variable', t => {
  const { env, argv } = process;
  t.after(() => { process.env = env; process.argv = argv; });
  process.argv = argv.slice(0, 2);
  process.env = { ...env, PLUGIN_DATA: '', SUB_AGENT_ORCHESTRATOR_DATA_DIR: '', CODEX_ORCHESTRATOR_DATA_DIR: '' };
  assert.equal(resolveDataDir(), join(pluginRoot, '.local-data'));
  for (const key of ['CODEX_ORCHESTRATOR_DATA_DIR', 'SUB_AGENT_ORCHESTRATOR_DATA_DIR', 'PLUGIN_DATA']) {
    process.env[key] = join(pluginRoot, key);
    assert.equal(resolveDataDir(), process.env[key]);
  }
  process.argv.push('--data-dir=' + pluginRoot);
  assert.equal(resolveDataDir(), pluginRoot);
});

test('SessionStore isolates sessions and replaces the sanitized file atomically', t => {
  const data = temporaryData(t);
  const store = new SessionStore(data);
  const first = store.session({ conversationId: 'conv:a/b' });
  const other = store.session({ conversationId: 'other' });
  assert.equal(first.enabled, false);
  store.save(first);
  store.save(other);
  const dir = join(data, 'sessions');
  const file = join(dir, 'conv_a_b.json');
  // A hard link would see an in-place rewrite but retains the original after replacement.
  const previous = join(data, 'previous.json');
  linkSync(file, previous);
  const updated = store.save({ ...first, enabled: true });
  assert.deepEqual(readJson(previous), first);
  assert.deepEqual(readJson(file), updated);
  assert.deepEqual(readdirSync(dir).sort(), ['conv_a_b.json', 'other.json']);
  const reopened = new SessionStore(data);
  assert.deepEqual(reopened.session({ conversationId: first.conversationId }), updated);
  assert.deepEqual(reopened.session({ conversationId: 'other' }), other);
});

test('SessionStore reloads settings from settings.json', t => {
  const data = temporaryData(t);
  const store = new SessionStore(data);
  const patch = { defaultEffort: 'high', modelPresets: ['local-model'] };
  const expected = { ...store.settings(), ...patch };
  store.updateSettings(patch);
  assert.deepEqual(readJson(join(data, 'settings.json')), expected);
  assert.deepEqual(new SessionStore(data).settings(), expected);
});

const uri = 'ui://sub-agent-orchestrator/app.html';
const mimeType = 'text/html;profile=mcp-app';

function mockCodex(data) {
  const bin = join(data, 'node_modules', '@openai', 'codex', 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(data, 'codex.cmd'), '@echo off\r\n@"' + process.execPath + '" "%~dp0node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n');
  writeFileSync(join(bin, 'codex.js'), `
    const fs = require('node:fs');
    if (process.argv.includes('--version')) {
      console.log('codex-cli mock');
    } else if (process.argv.includes('app-server')) {
      const rl = require('node:readline').createInterface({input: process.stdin});
      rl.on('line', line => {
        fs.appendFileSync('rpc.log', line + '\\n');
        const {id} = JSON.parse(line);
        if (id) console.log(JSON.stringify({id, result: id === 1 ? {} : {
          rateLimits: { primary: { usedPercent: 42, windowDurationMins: 300 } }
        }}));
      });
    } else {
      fs.writeFileSync('args.json', JSON.stringify(process.argv.slice(2)));
      const prompt = fs.readFileSync(0, 'utf8');
      fs.writeFileSync('mock.pid', String(process.pid));
      setTimeout(() => {
        const thread = prompt === 'other' ? 'other-thread' : 'mock-thread';
        console.log(JSON.stringify({ type: 'thread.started', thread_id: thread }));
        console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'mock event' } }));
        fs.writeFileSync(process.argv[process.argv.indexOf('-o') + 1], 'mock final message');
        fs.writeFileSync('mock.done', '');
      }, prompt === 'sleep' ? 30000 : 1500);
    }
  `);
  // Keep real Codex installations off the server PATH, even if resolution changes.
  return { PATH: data + ';' + join(process.env.SystemRoot, 'System32'),
    CODEX_HOME: join(data, 'home'), CODEX_BIN: join(data, 'codex.cmd'),
    TEMP: data, TMP: data, USERPROFILE: data, DSH_HOME: data, DSH_CLI_PATH: join(data, "missing.cjs"), DEEPSEEK_API_KEY: "" };
}

function liveTest(name, check, prepare) {
  test('MCP stdio — ' + name, async t => {
    const data = temporaryData(t);
    const extraEnv = await prepare?.(data, t);
    const client = new Client({ name: 'orchestrator-tests', version: '1.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath, args: [join(process.cwd(), 'dist/server/index.js'), '--data-dir=' + data],
      cwd: data, env: { ...mockCodex(data), ANTIGRAVITY_LS_ADDRESS: '', ANTIGRAVITY_APP_DATA_DIR: '', ...extraEnv },
    });
    try {
      await client.connect(transport);
      await check(client, data);
    } finally {
      await client.close();
    }
  });
}

async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, name + ' ' + result.content[0]?.text);
  return result.structuredContent;
}

const defaultBanner = { hasImage: false, fitMode: 'cover-center', zoom: 100, positionX: 50, positionY: 50, updatedAt: null };
const bannerPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const bannerWebp = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';

test('SessionStore normalizes banner settings and preserves partial updates', t => {
  const store = new SessionStore(temporaryData(t));
  assert.deepEqual(store.settings().heroBanner, defaultBanner);
  const update = heroBanner => store.updateSettings({ heroBanner }).heroBanner;
  assert.deepEqual(update({ fitMode: 'contain', zoom: 132.9, hasImage: true, updatedAt: 'stale' }),
    { ...defaultBanner, fitMode: 'contain', zoom: 132 });
  assert.equal(update({ fitMode: 'invalid', zoom: Infinity }).fitMode, 'contain');
  assert.equal(store.settings().heroBanner.zoom, 132);
  assert.equal(update({ zoom: 80 }).zoom, 100);
  assert.equal(update({ zoom: 300 }).zoom, 200);
  const bounded = { ...defaultBanner, fitMode: 'contain', zoom: 200, positionX: 0, positionY: 100 };
  assert.deepEqual(update({ positionX: -2, positionY: 110 }), bounded);
  assert.deepEqual(update({ positionX: Infinity, positionY: '20' }), bounded);
  assert.deepEqual(update({ positionX: 35.9, positionY: 65.2 }), { ...bounded, positionX: 35, positionY: 65 });
});

test('legacy banner alignment supplies missing focus coordinates', t => {
  const data = temporaryData(t);
  for (const [fitMode, positionY] of [['cover-top', 0], ['cover-bottom', 100], ['contain', 50]]) {
    writeFileSync(join(data, 'settings.json'), JSON.stringify({ heroBanner: { fitMode, zoom: 120 } }));
    const store = new SessionStore(data);
    const expected = { ...defaultBanner, fitMode, zoom: 120, positionY };
    assert.deepEqual(store.settings().heroBanner, expected);
    store.updateSettings({ heroBanner: { fitMode: 'cover-center' } });
    assert.deepEqual(new SessionStore(data).settings().heroBanner, { ...expected, fitMode: 'cover-center' });
  }
});

liveTest('banner persists independently and is fetched only on request', async (client, data) => {
  const get = (args = {}) => call(client, 'app_get_state', args);
  const update = args => call(client, 'app_update_settings', args);
  const file = join(data, 'hero-banner.json');
  const settings = join(data, 'settings.json');
  assert.deepEqual((await get()).settings.heroBanner, defaultBanner);
  for (const dataUrl of [bannerPng, bannerWebp]) {
    const saved = await update({ heroBannerImageDataUrl: dataUrl });
    const { updatedAt } = saved.settings.heroBanner;
    assert.ok(Date.parse(updatedAt));
    assert.equal(saved.heroBannerImage, dataUrl);
    assert.deepEqual(readJson(file), { dataUrl, updatedAt });
    assert.equal(readFileSync(settings, 'utf8').includes(dataUrl.split(',')[1]), false);
    const restarted = new SessionStore(data);
    assert.equal(restarted.heroBannerImage(), dataUrl);
    assert.equal(restarted.settings().heroBanner.hasImage, true);
    for (const args of [{}, { includeBannerImage: false }]) {
      const state = await get(args);
      assert.equal('heroBannerImage' in state, false);
      assert.equal(state.settings.heroBanner.hasImage, true);
    }
    assert.equal((await get({ includeBannerImage: true })).heroBannerImage, dataUrl);
  }
  const original = readJson(file);
  await update({ heroBanner: { fitMode: 'cover-top', zoom: 140 } });
  const focused = await update({ heroBanner: { positionX: 25, positionY: 75 } });
  const banner = { hasImage: true, fitMode: 'cover-top', zoom: 140, positionX: 25, positionY: 75, updatedAt: original.updatedAt };
  assert.deepEqual(focused.settings.heroBanner, banner);
  assert.deepEqual(readJson(settings).heroBanner, banner);
  assert.deepEqual(readJson(file), original);
  const expected = { ...banner, zoom: 130 };
  assert.deepEqual((await update({ heroBanner: { zoom: 130 } })).settings.heroBanner, expected);
  const ordinary = await update({ fastMode: true });
  assert.equal('heroBannerImage' in ordinary, false);
  assert.deepEqual(ordinary.settings.heroBanner, expected);
  assert.deepEqual(readJson(settings).heroBanner, expected);
  assert.deepEqual(new SessionStore(data).settings().heroBanner, expected);
  assert.deepEqual(readJson(file), original);
  await update({ heroBannerImageDataUrl: null, heroBanner: { fitMode: 'cover-center', zoom: 100, positionX: 50, positionY: 50 } });
  assert.equal(existsSync(file), false);
  const reset = await get({ includeBannerImage: true });
  assert.deepEqual(reset.settings.heroBanner, defaultBanner);
  assert.equal(reset.heroBannerImage, null);
});

liveTest('invalid banner coordinates are rejected without changing settings', async (client, data) => {
  await call(client, 'app_update_settings', { heroBanner: { positionX: 0, positionY: 100 } });
  const file = join(data, 'settings.json');
  const before = readJson(file);
  for (const heroBanner of [{ positionX: -1 }, { positionY: 101 }, { positionX: 12.5 }, { positionY: 0.5 }]) {
    const result = await client.callTool({ name: 'app_update_settings', arguments: { heroBanner } });
    assert.equal(result.isError, true);
    assert.deepEqual(readJson(file), before);
  }
});

liveTest('invalid banner uploads leave both files unchanged', async (client, data) => {
  await call(client, 'app_update_settings', { heroBannerImageDataUrl: bannerPng });
  const files = () => ['settings.json', 'hero-banner.json'].map(name => readFileSync(join(data, name), 'utf8'));
  const before = files();
  for (const heroBannerImageDataUrl of [
    'data:image/svg+xml;base64,QQ==', 'data:text/plain;base64,QQ==', 'https://example.org/image.png',
    'data:image/png;base64,', 'data:image/png;base64,====', 'data:image/png;base64,A===',
    'data:image/png;base64,' + 'A'.repeat(3 * 1024 * 1024),
  ]) {
    const result = await client.callTool({ name: 'app_update_settings', arguments: {
      heroBannerImageDataUrl, heroBanner: { zoom: 175 },
    } });
    assert.equal(result.isError, true);
    assert.deepEqual(files(), before);
  }
});

liveTest('banner cache detects corrupt, invalid and deleted files', async (client, data) => {
  const file = join(data, 'hero-banner.json');
  for (const contents of ['{', JSON.stringify({ dataUrl: 'bad', updatedAt: '2026-01-01' }), null]) {
    await call(client, 'app_update_settings', { heroBannerImageDataUrl: bannerPng });
    if (contents === null) rmSync(file);
    else writeFileSync(file, contents);
    const state = await call(client, 'app_get_state', { includeBannerImage: true });
    assert.deepEqual(state.settings.heroBanner, defaultBanner);
    assert.equal(state.heroBannerImage, null);
  }
});

liveTest('banner bytes do not count toward the history budget', async client => {
  const dataUrl = 'data:image/png;base64,' + 'A'.repeat(800000);
  await call(client, 'app_update_settings', { heroBannerImageDataUrl: dataUrl });
  const state = await call(client, 'app_get_state', { includeBannerImage: true });
  assert.ok(!state.historyTruncated);
  assert.ok(state.heroBannerImage === dataUrl);
  const poll = await call(client, 'app_get_state', {});
  assert.ok(!JSON.stringify(poll).includes(dataUrl));
});

liveTest('app_get_state resolves offline titles for active and saved sessions', async (client, data) => {
  const store = new SessionStore(data);
  const transcriptPath = join(data, 'transcript.jsonl');
  writeFileSync(transcriptPath, JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>日志 标题</USER_REQUEST>' }));
  writeFileSync(join(data, 'last-active-context.json'), JSON.stringify({ conversationId: 'active', transcriptPath }));
  writeFileSync(join(data, 'conversation-titles.json'), JSON.stringify({ saved: '缓存标题' }));
  for (const id of ['saved', 'history', 'unknown']) {
    const session = store.session({ conversationId: id });
    if (id !== 'unknown') session.title = '历史标题';
    store.save(session);
  }
  const state = await call(client, 'app_get_state', {});
  assert.equal(state.session.title, '日志 标题');
  assert.deepEqual(Object.fromEntries(state.availableSessions.map(s => [s.conversationId, s.title])),
    { active: '日志 标题', saved: '缓存标题', history: '历史标题', unknown: '未命名对话' });
  assert.equal((await call(client, 'app_get_state', { conversationId: 'saved' })).session.title, '缓存标题');
});

liveTest('app_get_state refreshes sidebar annotations ahead of both stale caches', async (client, data) => {
  const conversationId = 'conv-A';
  writeFileSync(join(data, 'last-active-context.json'), JSON.stringify({ conversationId, conversationTitle: '旧上下文' }));
  writeFileSync(join(data, 'conversation-titles.json'), JSON.stringify({ [conversationId]: '旧缓存' }));
  const file = join(data, 'annotations', conversationId + '.pbtxt');
  mkdirSync(join(data, 'annotations'));
  for (const title of ['真实侧边栏标题', '手动重命名😀']) {
    writeFileSync(file, 'title:" ' + title + ' " last_user_view_time:{seconds:1798265042}');
    const state = await call(client, 'app_get_state', {});
    assert.equal(state.session.title, title);
    assert.equal(state.availableSessions[0].title, title);
  }
}, data => ({ ANTIGRAVITY_APP_DATA_DIR: data }));

liveTest('console follows passive views, then a newer hook, without mixing sessions', async (client, data) => {
  const store = new SessionStore(data);
  const a = store.session({ conversationId: 'conv-A', workspaceDir: data });
  a.enabled = true;
  a.tasks.push({
    id: 'only-A', title: 'A', prompt: 'A', status: 'completed', startedAt: new Date().toISOString(),
    events: [], changedFiles: [], review: { verdict: 'approved', findings: [] },
  });
  store.save(a);
  const hook = join(data, 'last-active-context.json');
  writeFileSync(hook, JSON.stringify({ conversationId: 'conv-A', workspaceDir: data, updatedAt: new Date(2000).toISOString() }));
  const dir = join(data, 'annotations');
  mkdirSync(dir);
  const viewA = seconds => writeFileSync(join(dir, 'conv-A.pbtxt'), 'last_user_view_time:{seconds:' + seconds + '}');
  viewA(1);
  writeFileSync(join(dir, 'conv-B.pbtxt'), 'title:"B" last_user_view_time { seconds:3 }');
  for (const tool of ['app_get_state', 'codex_open_console']) {
    const state = await call(client, tool, {});
    assert.equal(state.activeConversationId, 'conv-B');
    assert.equal(state.session.conversationId, 'conv-B');
    assert.equal(state.session.enabled, false);
    assert.equal(state.session.workspaceDir, undefined);
    assert.deepEqual(state.session.tasks, []);
    assert.equal(state.task, undefined);
  }
  const updated = await call(client, 'app_update_session', { conversationId: 'conv-B', enabled: true });
  assert.equal(updated.activeConversationId, 'conv-B');
  assert.equal(updated.session.conversationId, 'conv-B');
  assert.equal(updated.session.enabled, true);
  assert.equal(updated.session.workspaceDir, undefined);
  const globalState = await call(client, 'app_update_settings', { defaultEffort: 'high' });
  assert.equal(globalState.activeConversationId, 'conv-B');
  assert.equal(globalState.session.conversationId, 'conv-B');
  assert.equal((await call(client, 'codex_open_console', { workspaceDir: data })).session.conversationId, 'conv-A');
  viewA(4);
  const back = await call(client, 'app_get_state', {});
  assert.equal(back.activeConversationId, 'conv-A');
  assert.equal(back.session.conversationId, 'conv-A');
  assert.equal(back.session.enabled, true);
  assert.equal(back.session.workspaceDir, data);
  assert.deepEqual(back.session.tasks.map(task => task.id), ['only-A']);
  writeFileSync(hook, JSON.stringify({ conversationId: 'conv-C', updatedAt: new Date(5000).toISOString() }));
  const next = await call(client, 'app_get_state', {});
  assert.equal(next.activeConversationId, 'conv-C');
  assert.equal(next.session.conversationId, 'conv-C');
}, data => ({ ANTIGRAVITY_APP_DATA_DIR: data }));

liveTest('configure stays bound to the hook while the console views another session', async (client, data) => {
  const store = new SessionStore(data);
  for (const conversationId of ['conv-A', 'conv-B']) {
    store.save({ ...store.session({ conversationId }), enabled: true });
  }
  writeFileSync(join(data, 'last-active-context.json'), JSON.stringify({
    conversationId: 'conv-A', updatedAt: new Date(1000).toISOString(),
  }));
  mkdirSync(join(data, 'annotations'));
  writeFileSync(join(data, 'annotations', 'conv-B.pbtxt'), 'last_user_view_time:{seconds:2}');
  assert.equal((await call(client, 'app_get_state', {})).activeConversationId, 'conv-B');
  const result = await call(client, 'codex_session_configure', { enabled: false });
  assert.equal(result.session.conversationId, 'conv-A');
  assert.equal(store.session().enabled, false);
  assert.equal(store.session({ conversationId: 'conv-B' }).enabled, true);
}, data => ({ ANTIGRAVITY_APP_DATA_DIR: data }));

test('recent views require valid top-level timestamps and never inherit unrelated paths', t => {
  const data = temporaryData(t);
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = { ...env, ANTIGRAVITY_APP_DATA_DIR: data };
  const dir = join(data, 'annotations');
  mkdirSync(dir);
  const recent = () => recentViewedConversation({ dataDir: data });
  const write = (id, content) => writeFileSync(join(dir, id + '.pbtxt'), content);
  write('noise', [
    '# last_user_view_time:{seconds:99}', 'note:"last_user_view_time {seconds:99}"',
    "text:'last_user_view_time:{seconds:99}'", 'meta:{last_user_view_time:{seconds:99}}',
    'archival_status_timestamp:{seconds:99}', 'last_user_view_time { nested:{seconds:99} }',
  ].join('\n'));
  for (const id of ['.bad', 'bad name', 'x'.repeat(129)]) write(id, 'last_user_view_time:{seconds:99}');
  write('late', ' '.repeat(8192) + 'last_user_view_time:{seconds:99}');
  for (const [i, fields] of ['seconds:0', 'seconds:-1', 'seconds:1.2', 'seconds:99 nanos:-1',
    'seconds:99 nanos:1000000000', 'seconds:99 nanos:1.5', 'nanos:9'].entries()) {
    write('invalid' + i, 'last_user_view_time:{' + fields + '}');
  }
  assert.equal(recent(), undefined);
  write('A', 'last_user_view_time {seconds:7}');
  assert.equal(recent().viewedAtMs, 7000);
  write('B', 'last_user_view_time : {\n seconds:7 # nanos:0\n nanos:123999999 nested:{seconds:99}\n} title:"New"');
  const updatedAt = new Date(7123).toISOString();
  assert.deepEqual(recent(), { conversationId: 'B', conversationTitle: 'New', viewedAtMs: 7123, updatedAt });
  const store = new SessionStore(data);
  const hook = { conversationId: 'A', workspaceDir: data, artifactDirectoryPath: data, transcriptPath: 'log' };
  writeFileSync(join(data, 'last-active-context.json'), JSON.stringify(hook));
  assert.deepEqual(store.uiActiveContext(), { conversationId: 'B', conversationTitle: 'New', updatedAt });
  rmSync(join(dir, 'B.pbtxt'));
  assert.deepEqual(store.uiActiveContext(), { ...hook, conversationTitle: undefined, updatedAt: new Date(7000).toISOString() });
  process.env.ANTIGRAVITY_APP_DATA_DIR = '';
  assert.equal(recentViewedConversation({ dataDir: join(data, 'plugin_data', 'test') }), undefined);
});

test('annotationTitle decodes top-level prototext literals and bounds file access', t => {
  const data = temporaryData(t);
  const store = new SessionStore(data);
  const previous = process.env.ANTIGRAVITY_APP_DATA_DIR;
  t.after(() => {
    if (previous === undefined) delete process.env.ANTIGRAVITY_APP_DATA_DIR;
    else process.env.ANTIGRAVITY_APP_DATA_DIR = previous;
  });
  process.env.ANTIGRAVITY_APP_DATA_DIR = data;
  mkdirSync(join(data, 'annotations'));
  const file = join(data, 'annotations', 'abc.pbtxt');
  writeFileSync(file, [
    '# title:"comment"', 'meta:{title:"ignored"} subtitle:"skip" note:"} # title:"',
    'title: " 中文😀 \\346\\265" # split byte sequence',
    "'\\213\\350\\257\\225' \" \\\"引号\\\" \\\\ \\xE4\\xBD\\xA0\\u597D\\U0001F600 \"",
  ].join('\n'));
  assert.equal(store.annotationTitle('abc'), '中文😀 测试 "引号" \\ 你好😀');
  writeFileSync(file, 'title:"A\\n\\r\\t\\a\\b\\f\\v\\?\\\'B"');
  assert.equal(store.annotationTitle('abc'), "A\n\r\t\x07\b\f\v?'B");
  writeFileSync(file, ' '.repeat(8192) + 'title:"too late"');
  assert.equal(store.annotationTitle('abc'), undefined);
  writeFileSync(join(data, 'outside.pbtxt'), 'title:"outside"');
  assert.equal(store.annotationTitle('../outside'), undefined);
  assert.equal(store.annotationTitle('..\\outside'), undefined);
});

liveTest('app_get_state prefers and reuses live titles and summaries', async (client, data) => {
  writeFileSync(join(data, 'last-active-context.json'), JSON.stringify({ conversationId: 'active', conversationTitle: '旧名称' }));
  const store = new SessionStore(data);
  store.save(store.session({ conversationId: 'saved' }));
  mkdirSync(join(data, 'annotations'));
  writeFileSync(join(data, 'annotations', 'active.pbtxt'), 'title:"本地旧名"');
  for (let i = 0; i < 2; i++) {
    const state = await call(client, 'app_get_state', {});
    assert.equal(state.session.title, '实时标题');
    assert.deepEqual(state.availableSessions.map(s => s.title), ['实时标题', '摘要']);
  }
  writeFileSync(join(data, 'annotations', 'saved.pbtxt'), 'title:"本地新名"');
  assert.equal((await call(client, 'app_get_state', { conversationId: 'saved' })).session.title, '本地新名');
}, async (data, t) => {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push([req.method, req.url, req.headers['connect-protocol-version'], req.headers['x-antigravity-csrf-token'], JSON.parse(body)]);
    res.end(JSON.stringify({ conversations: [
      { conversationId: 'active', annotations: { title: ' 实时标题 ' }, state: { summary: '次选' } },
      { id: 'saved', annotations: { title: ' ' }, state: { summary: ' 摘要 ' } },
    ] }));
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    assert.deepEqual(requests, [['POST', '/product.v1.ConversationService/ListConversations', '1', 'mock',
      { pageSize: 100, includeArchived: true }]]);
  });
  return { ANTIGRAVITY_APP_DATA_DIR: data, ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:' + server.address().port, ANTIGRAVITY_CSRF_TOKEN: 'mock' };
});

liveTest('follows new sessions without leaking tasks and preserves pinned history', async (client, data) => {
  const store = new SessionStore(data);
  const session = store.session({ conversationId: 'conv-A', workspaceDir: process.cwd() });
  session.enabled = true;
  session.tasks.push({
    id: 'task-A', title: 'Task A', prompt: 'A', acceptanceCriteria: [], model: session.model,
    effort: session.effort, sandbox: session.sandbox, resume: false, status: 'completed',
    startedAt: new Date().toISOString(), events: [], changedFiles: ['a.txt'], diffText: '+only A',
    review: { verdict: 'approved', findings: [] },
  });
  store.save(session);
  const activate = conversationId => execFileSync(process.execPath, ['hooks/track-context.mjs'], {
    input: JSON.stringify({ hookEventName: 'SessionStart', conversationId, cwd: process.cwd() }),
    env: { ...process.env, CODEX_HOME: join(data, "home"), PLUGIN_DATA: data, ANTIGRAVITY_LS_ADDRESS: '', ANTIGRAVITY_APP_DATA_DIR: '' }, windowsHide: true, timeout: 5000,
  });
  activate('conv-A');
  assert.equal((await call(client, 'app_get_state', {})).task.id, 'task-A');
  activate('conv-B');
  for (const args of [{}, { conversationId: 'default' }]) {
    const state = await call(client, 'app_get_state', args);
    assert.equal(state.activeConversationId, 'conv-B');
    assert.equal(state.session.conversationId, 'conv-B');
    assert.equal(state.session.enabled, false);
    assert.deepEqual(state.session.tasks, []);
    assert.equal(state.task, undefined);
    assert.deepEqual(state.availableSessions.map(s => [s.conversationId, s.isCurrentActive, s.taskCount, s.enabled]),
      [['conv-B', true, 0, false], ['conv-A', false, 1, true]]);
    assert.equal(state.availableSessions[0].workspaceDir, process.cwd());
    assert.equal(store.savedSession('conv-B'), undefined);
  }
  const history = await call(client, 'app_get_state', { conversationId: 'conv-A' });
  assert.equal(history.session.conversationId, 'conv-A');
  assert.equal(history.task.id, 'task-A');
  assert.equal(history.task.diffText, '+only A');
  assert.equal(history.activeConversationId, 'conv-B');
});

for (const [label, env, expected] of [
  ['legacy', { CODEX_ORCHESTRATOR_UI_HTML: '<html>old</html>' }, '<html>old</html>'],
  ['preferred', { SUB_AGENT_ORCHESTRATOR_UI_HTML: '<html>new</html>', CODEX_ORCHESTRATOR_UI_HTML: '<html>old</html>' }, '<html>new</html>'],
]) {
  liveTest(label + ' UI override', async client => {
    assert.equal((await client.readResource({ uri })).contents[0].text, expected);
  }, () => env);
}

liveTest('serves the built single-file app', async client => {
  assert.equal(client.getServerVersion().name, 'sub-agent-orchestrator');
  const { resources } = await client.listResources();
  assert.equal(resources.find(resource => resource.uri === uri)?.name, 'Sub-agent-orchestrator');
  assert.equal(resources.find(resource => resource.uri === uri)?.mimeType, mimeType);
  const { contents } = await client.readResource({ uri });
  assert.equal(contents.length, 1);
  const [app] = contents;
  assert.equal(app.uri, uri);
  assert.equal(app.mimeType, mimeType);
  assert.ok(app.text.length > 50000);
  assert.ok(app.text.includes('<div id="root">'));
  assert.ok(app.text === readFileSync('dist/ui/index.html', 'utf8'), 'UI differs from dist/ui/index.html');
});

liveTest('exposes seven model tools and eight app-only tools with console entrypoints', async client => {
  const publicTools = ['codex_open_setup', 'codex_open_console', 'codex_session_configure',
    'codex_dispatch', 'codex_wait_task', 'codex_cancel_task', 'codex_review_verdict'];
  const appTools = ['app_get_state', 'app_update_session', 'app_update_settings',
    'app_get_task_detail', 'app_check_environment', 'app_cancel_task', 'app_sync_global_config', 'app_refresh_quota'];
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(), [...publicTools, ...appTools].sort());
  const meta = name => tools.find(tool => tool.name === name)._meta;
  assert.deepEqual(meta('codex_open_console').ui, { resourceUri: uri });
  for (const name of publicTools) {
    if (name !== 'codex_open_console') assert.equal(meta(name)?.ui?.resourceUri, undefined, name);
  }
  for (const name of appTools) assert.deepEqual(meta(name).ui.visibility, ['app'], name);
  const { entrypoints } = meta('codex_open_console')['com.google.antigravity/ui'];
  assert.deepEqual(entrypoints, [
    { type: 'aux_pane', title: 'Sub-agent 控制台', tabKey: 'resourceUri' },
    { type: 'global', title: 'Sub-agent-orchestrator' },
  ]);
});

const conversationId = 'conv-background';

async function dispatch(client, workspaceDir, prompt) {
  const result = await call(client, 'codex_dispatch', {
    conversationId, workspaceDir, title: 'Mock task', prompt, waitSeconds: 0, timeoutSeconds: 15,
  });
  assert.equal(result.status, 'running');
  assert.ok(result.taskId);
  assert.equal(result.task.id, result.taskId);
  return result.taskId;
}

liveTest('resumed rework resolves each round across snapshots, details and recent tasks', async (client, data) => {
  const run = options => call(client, 'codex_dispatch', {
    conversationId, workspaceDir: data, title: 'Task', prompt: 'finish', ...options,
  });
  const review = (taskId, verdict) => call(client, 'codex_review_verdict', {
    conversationId, taskId, verdict, summary: verdict,
  });
  const check = async (state, id, next, expected) => {
    const detail = await call(client, 'app_get_task_detail', { conversationId, taskId: id });
    for (const task of [state.session.tasks.find(t => t.id === id),
      state.recentTasks.find(t => t.id === id), detail.task]) {
      assert.equal(task.supersededByTaskId, next);
      assert.deepEqual(task.reworkResolution, expected);
    }
  };
  const a = (await run({})).taskId;
  await review(a, 'needs_rework');
  const running = await run({ resume: true, waitSeconds: 0 });
  const b = running.taskId;
  assert.equal(running.task.reworkOfTaskId, a);
  assert.equal(running.recentTasks.find(t => t.id === b).reworkOfTaskId, a);
  await check(running, a, b, { taskId: b, status: 'running', verdict: 'pending', rounds: 1 });
  await call(client, 'codex_wait_task', { conversationId, taskId: b });
  await review(b, 'needs_rework');
  const c = (await run({ resume: true })).taskId;
  const approved = await review(c, 'approved');
  const latest = { taskId: c, status: 'completed', verdict: 'approved', rounds: 1 };
  await check(approved, b, c, latest);
  await check(approved, a, b, { ...latest, rounds: 2 });
  const selected = await call(client, 'codex_wait_task', { conversationId, taskId: b });
  assert.deepEqual(selected.task.reworkResolution, latest);
  assert.equal(selected.task.reworkOfTaskId, a);
  const saved = readJson(join(data, 'sessions', conversationId + '.json')).tasks;
  assert.deepEqual(saved.map(t => [t.reworkOfTaskId, t.supersededByTaskId]),
    [[b, undefined], [a, c], [undefined, b]]);
  assert.ok(saved.every(t => !('reworkResolution' in t)));
  const ordinary = await run({ resume: true });
  assert.equal(ordinary.task.reworkOfTaskId, undefined);
  assert.equal(ordinary.session.tasks[1].supersededByTaskId, undefined);
});

liveTest('explicit rework targets the original thread or starts fresh and survives concurrent saves', async (client, data) => {
  const packet = { conversationId, workspaceDir: data, title: 'Task', prompt: 'finish' };
  const run = options => call(client, 'codex_dispatch', { ...packet, ...options });
  const missing = await client.callTool({ name: 'codex_dispatch', arguments: { ...packet, reworkOfTaskId: 'missing' } });
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /当前会话中找不到该任务/);
  const original = await run({});
  await call(client, 'codex_review_verdict', { conversationId, taskId: original.taskId,
    verdict: 'needs_rework', summary: 'fix' });
  const other = await run({ prompt: 'other', resume: false });
  assert.equal(other.session.activeThreadId, 'other-thread');
  const fix = await run({ reworkOfTaskId: original.taskId });
  assert.equal(fix.task.resume, true);
  assert.equal(fix.task.reworkOfTaskId, original.taskId);
  assert.ok(readJson(join(data, 'args.json')).includes('mock-thread'));
  const fresh = await run({ reworkOfTaskId: fix.taskId, resume: false, prompt: 'sleep', waitSeconds: 0 });
  assert.equal(fresh.task.resume, false);
  assert.equal(fresh.task.threadId, undefined);
  assert.equal(fresh.task.reworkOfTaskId, fix.taskId);
  await call(client, 'codex_review_verdict', { conversationId, taskId: fresh.taskId,
    verdict: 'needs_rework', summary: 'retry' });
  const retry = await run({ reworkOfTaskId: fresh.taskId });
  assert.equal(retry.task.resume, false);
  assert.equal(retry.task.reworkOfTaskId, fresh.taskId);
  await call(client, 'app_cancel_task', { conversationId, taskId: fresh.taskId });
  const saved = new SessionStore(data).savedSession(conversationId).tasks.find(t => t.id === fresh.taskId);
  assert.equal(saved.status, 'failed');
  assert.equal(saved.review.verdict, 'needs_rework');
  assert.equal(saved.reworkOfTaskId, fix.taskId);
  assert.equal(saved.supersededByTaskId, retry.taskId);
});

liveTest('ordinary resume skips a legacy rework already approved on the same thread', async (client, data) => {
  const store = new SessionStore(data);
  const session = store.session({ conversationId, workspaceDir: data });
  session.activeThreadId = 'mock-thread';
  const base = {
    title: 'Legacy', prompt: 'finish', threadId: session.activeThreadId, status: 'completed',
    events: [], changedFiles: [], acceptanceCriteria: [], model: session.model, effort: session.effort, sandbox: session.sandbox,
  };
  session.tasks = [
    { ...base, id: 'fix', resume: true, startedAt: '2026-01-01T00:02:00Z',
      review: { verdict: 'approved', findings: [] } },
    { ...base, id: 'original', resume: false, startedAt: '2026-01-01T00:00:00Z',
      review: { verdict: 'needs_rework', findings: [], reviewedAt: '2026-01-01T00:01:00Z' } },
  ];
  store.save(session);

  const result = await call(client, 'codex_dispatch', { conversationId, title: 'Next', prompt: 'finish', resume: true });
  assert.equal(result.task.resume, true);
  assert.equal(result.task.reworkOfTaskId, undefined);
  assert.deepEqual(result.session.tasks.find(t => t.id === 'original').reworkResolution,
    { taskId: 'fix', status: 'completed', verdict: 'approved', rounds: 1 });
  const { tasks } = readJson(join(data, 'sessions', conversationId + '.json'));
  assert.equal(tasks.find(t => t.id === result.taskId).reworkOfTaskId, undefined);
  assert.equal(tasks.find(t => t.id === 'original').supersededByTaskId, undefined);
  assert.equal(tasks.find(t => t.id === 'fix').reworkOfTaskId, undefined);
});

liveTest('legacy rework uses review time and engine, stays read-only and survives compact snapshots', async (client, data) => {
  const store = new SessionStore(data);
  const session = store.session({ conversationId });
  const time = n => new Date(n * 1000).toISOString();
  const record = (id, n, extra = {}) => ({
    id, title: id, prompt: id, resume: true, threadId: 'shared', startedAt: time(n),
    status: 'completed', events: [], changedFiles: [], review: { verdict: 'approved', findings: [] }, ...extra,
  });
  const review = { verdict: 'needs_rework', findings: [], reviewedAt: time(4) };
  session.tasks = [
    record('later', 7), record('first', 6), record('dsh', 5, { engine: 'dsh' }),
    record('early', 3), record('origin', 2, { review }),
    record('late-review', 1, { review: { ...review, reviewedAt: time(8) } }),
    record('x', 0, { supersededByTaskId: 'y' }), record('y', 0, { supersededByTaskId: 'x' }),
  ];
  const file = join(data, 'sessions', conversationId + '.json');
  const expected = { taskId: 'first', status: 'completed', verdict: 'approved', rounds: 1 };
  for (const compact of [false, true]) {
    if (compact) session.tasks[0].review.summary = 'x'.repeat(770000);
    store.save(session);
    const before = readFileSync(file, 'utf8');
    const state = await call(client, 'app_get_state', { conversationId });
    assert.equal(Boolean(state.historyTruncated), compact);
    for (const list of [state.session.tasks, state.recentTasks]) {
      const byId = id => list.find(t => t.id === id);
      assert.equal(byId('first').reworkOfTaskId, 'origin');
      assert.equal(byId('origin').supersededByTaskId, 'first');
      assert.deepEqual(byId('origin').reworkResolution, expected);
      assert.equal(byId('late-review').supersededByTaskId, undefined);
      assert.equal(byId('early').reworkOfTaskId, undefined);
      assert.equal(byId('x').reworkResolution.rounds, 1);
    }
    for (const name of ['app_get_task_detail', 'codex_wait_task']) {
      const { task } = await call(client, name, { conversationId, taskId: 'origin' });
      assert.deepEqual(task.reworkResolution, expected);
      assert.equal(task.supersededByTaskId, 'first');
    }
    assert.equal(readFileSync(file, 'utf8'), before);
  }
});

liveTest('dispatch returns before Codex finishes and wait collects the full result', async (client, data) => {
  const taskId = await dispatch(client, data, 'finish');
  assert.equal(existsSync(join(data, 'mock.done')), false);
  const result = await call(client, 'codex_wait_task', { conversationId, taskId, waitSeconds: 10 });
  assert.equal(result.status, 'completed');
  assert.equal(result.task.id, taskId);
  assert.equal(result.task.exitCode, 0);
  assert.equal(result.task.threadId, 'mock-thread');
  assert.equal(result.task.events.at(-1).summary, 'mock event');
  assert.equal(result.task.lastMessage, 'mock final message');
});

liveTest('app cancellation fails the task and terminates the sleeping Codex process', async (client, data) => {
  const taskId = await dispatch(client, data, 'sleep');
  const file = join(data, 'mock.pid');
  for (let i = 0; i < 200 && !existsSync(file); i++) await delay(25);
  const pid = Number(readFileSync(file, 'utf8'));
  assert.ok(Number.isInteger(pid) && pid > 0);
  process.kill(pid, 0);
  try {
    const result = await call(client, 'app_cancel_task', { conversationId, taskId });
    assert.equal(result.status, 'failed');
    assert.equal(result.task.id, taskId);
    assert.match(result.task.stderr, /任务已取消/);
  } finally {
    let alive = true;
    try { process.kill(pid, 0); } catch (err) {
      if (err.code !== 'ESRCH') throw err;
      alive = false;
    }
    if (alive) {
      process.kill(pid);
      assert.fail('Mock Codex was still running after cancellation');
    }
  }
});

liveTest('restart repairs a stale running task in state and on disk', async (client, data) => {
  const state = await call(client, 'app_get_state', { conversationId });
  const saved = readJson(join(data, 'sessions', conversationId + '.json'));
  for (const task of [state.task, state.session.tasks[0], saved.tasks[0]]) {
    assert.equal(task.id, 'stale');
    assert.equal(task.status, 'failed');
    assert.match(task.stderr, /重启.*中断/);
  }
}, data => {
  const store = new SessionStore(data);
  const session = store.session({ conversationId, workspaceDir: data });
  session.tasks.push({
    id: 'stale', title: 'Interrupted', prompt: 'sleep', status: 'running',
    model: session.model, effort: session.effort, sandbox: session.sandbox,
    resume: false, acceptanceCriteria: [], startedAt: new Date().toISOString(),
    events: [], changedFiles: [], review: { verdict: 'pending', findings: [] },
  });
  store.save(session);
});

liveTest('session configuration immediately switches the PowerShell write guard', async (client, data) => {
  const conversationId = 'conv-live';
  const cwd = process.cwd();
  const input = JSON.stringify({ conversationId, cwd,
    toolCall: { name: 'write_file', args: { Path: join(cwd, 'example.txt') } } });
  for (const enabled of [true, false]) {
    await call(client, 'codex_session_configure', {
      conversationId, workspaceDir: cwd, enabled, model: 'gpt-6.3-astra', effort: 'medium',
    });
    const saved = readJson(join(data, 'sessions', conversationId + '.json'));
    assert.equal(saved.conversationId, conversationId);
    assert.equal(saved.enabled, enabled);
    assert.equal(saved.model, 'gpt-6.3-astra');
    assert.equal(saved.effort, 'medium');
    const output = execFileSync('powershell', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', './hooks/guard.ps1',
    ], { input, env: { ...process.env, CODEX_HOME: join(data, "home"), PLUGIN_DATA: data, ANTIGRAVITY_APP_DATA_DIR: '' }, encoding: 'utf8', windowsHide: true, timeout: 15000 });
    assert.equal(JSON.parse(output).decision, enabled ? 'deny' : 'allow');
  }
});

test('frontend permissions require boolean true and legacy sessions ignore new defaults', t => {
  const data = temporaryData(t);
  const store = new SessionStore(data);
  assert.equal(store.settings().defaultAllowFrontendEdits, false);
  const legacy = store.save(store.session({ conversationId: 'legacy' }));
  assert.equal(legacy.allowFrontendEdits, false);
  for (const value of [undefined, 'true', 1, null]) {
    writeFileSync(join(data, 'settings.json'), JSON.stringify({ defaultAllowFrontendEdits: value }));
    assert.equal(store.settings().defaultAllowFrontendEdits, false);
    store.updateSettings({ defaultAllowFrontendEdits: true });
    writeFileSync(join(data, 'sessions', 'legacy.json'), JSON.stringify({ ...legacy, allowFrontendEdits: value }));
    assert.equal(store.session({ conversationId: 'legacy' }).allowFrontendEdits, false);
  }
});

liveTest('frontend defaults apply only to new sessions and both tools preserve independent choices', async (client, data) => {
  const store = new SessionStore(data);
  const first = { conversationId: 'first', enabled: true, model: 'm', effort: 'high' };
  const second = { conversationId: 'second', enabled: true };
  const settings = await call(client, 'app_update_settings', { defaultAllowFrontendEdits: true });
  assert.equal(settings.settings.defaultAllowFrontendEdits, true);
  assert.equal((await call(client, 'codex_session_configure', first)).session.allowFrontendEdits, true);
  const update = await call(client, 'app_update_session', { conversationId: 'first', allowFrontendEdits: false });
  for (const [key, value] of Object.entries(first)) assert.equal(update.session[key], value);
  assert.equal(update.session.allowFrontendEdits, false);
  assert.equal((await call(client, 'app_update_session', second)).session.allowFrontendEdits, true);
  assert.equal(store.savedSession('first').allowFrontendEdits, false);
  await call(client, 'app_update_settings', { defaultAllowFrontendEdits: false });
  assert.equal(store.savedSession('second').allowFrontendEdits, true);
  const configured = await call(client, 'codex_session_configure', { ...second, allowFrontendEdits: false });
  assert.equal(configured.session.allowFrontendEdits, false);
  assert.equal(configured.session.enabled, true);
  await call(client, 'app_update_session', { conversationId: 'first', allowFrontendEdits: true });
  assert.equal(store.savedSession('first').allowFrontendEdits, true);
  assert.equal(store.savedSession('second').allowFrontendEdits, false);
  assert.equal(store.session({ conversationId: 'third' }).allowFrontendEdits, false);
});

liveTest('frontend settings normalize legacy, custom and empty lists on read and write', async (client, data) => {
  const file = join(data, 'settings.json');
  const get = async () => (await call(client, 'app_get_state', {})).settings;
  const check = (settings, extensions, directories) => {
    assert.deepEqual(settings.frontendExtensions, extensions);
    assert.deepEqual(settings.frontendDirectories, directories);
  };
  const extensions = ['.tsx', '.jsx', '.vue', '.svelte', '.html', '.css', '.scss', '.sass', '.less', '.svg'];
  const directories = ['ui', 'frontend', 'client', 'web', 'src/components', 'src/pages', 'src/views', 'src/styles', 'public'];
  writeFileSync(file, JSON.stringify({ frontendDirectories: 'invalid' }));
  check(await get(), extensions, directories);
  writeFileSync(file, JSON.stringify({ frontendExtensions: [null, ' MDX ', '*'], frontendDirectories: [1, 'app\\src/', '..'] }));
  check(await get(), ['.mdx'], ['app/src']);
  const update = async (patch, exts, dirs) => {
    check((await call(client, 'app_update_settings', patch)).settings, exts, dirs);
    check(readJson(file), exts, dirs);
    check(await get(), exts, dirs);
  };
  await update({
    frontendExtensions: [' Astro ', '.ASTRO', 'x_1-a.b', '', '.', '*', '.*', 'a b', 'a/b', 'a\\b', 'abcdefghijklmnopq'],
    frontendDirectories: [' /app\\src// ', 'app//src', 'views', '/', '.', '..', 'a/../b', 'C:\\x', '*', 'x?', 'x\ny'],
  }, ['.astro', '.x_1-a.b'], ['app/src', 'views']);
  await update({ frontendDirectories: [] }, ['.astro', '.x_1-a.b'], []);
  await update({ frontendExtensions: [] }, [], []);
});

liveTest('updated presets persist and appear in app_get_state', async (client, data) => {
  const modelPresets = ['custom-a', 'custom-b'];
  await call(client, 'app_update_settings', { modelPresets });
  assert.deepEqual(readJson(join(data, 'settings.json')).modelPresets, modelPresets);
  const state = await call(client, 'app_get_state', { conversationId: 'conv-presets' });
  assert.deepEqual(state.settings.modelPresets, modelPresets);
});

liveTest('local snapshots, manual RPC refresh, and config sync stay isolated', async (client, data) => {
  const home = join(data, 'home');
  mkdirSync(join(home, 'sessions'), {recursive: true});
  writeFileSync(join(home, 'models_cache.json'), '[{"slug":"m"}]');
  writeFileSync(join(home, 'sessions', 'a.jsonl'), '{"rate_limits":{"primary":{"used_percent":5}}}');
  const args = { conversationId };
  const state = await call(client, 'app_get_state', args);
  assert.equal(state.modelsCatalog[0].slug, 'm');
  assert.equal(state.quota.fiveHour.usedPercent, 5);
  assert.equal(existsSync(join(data, 'rpc.log')), false);
  assert.equal((await client.callTool({name:'app_sync_global_config', arguments:args})).isError, true);
  writeFileSync(join(data, 'last-active-context.json'), JSON.stringify(args));
  const defaultArgs = { conversationId: 'default' };
  const live = await call(client, 'app_refresh_quota', defaultArgs);
  assert.equal(live.session.conversationId, conversationId);
  assert.equal(live.quota.source, 'live-rpc', live.quota.warning);
  assert.equal(live.quota.fiveHour.usedPercent, 42);
  const cooled = await call(client, 'app_refresh_quota', args);
  assert.match(cooled.quota.warning, /冷却/);
  const polled = await call(client, 'app_get_state', defaultArgs);
  assert.equal(polled.quota.warning, null);
  for (const { quota } of [cooled, polled]) {
    assert.equal(quota.source, 'live-rpc');
    assert.equal(quota.fiveHour.usedPercent, 42);
  }
  writeFileSync(join(home, 'sessions', 'a.jsonl'), JSON.stringify({
    timestamp: new Date(Date.parse(live.quota.updatedAt) + 1).toISOString(),
    rate_limits: { primary: { used_percent: 99.7 } },
  }));
  const newer = await call(client, 'app_get_state', args);
  assert.equal(newer.quota.source, 'local-session');
  assert.equal(newer.quota.fiveHour.usedPercent, 99.7);
  assert.equal(newer.quota.fiveHour.remainingPercent, 0.3);
  assert.equal((await call(client, 'app_refresh_quota', args)).quota.source, 'local-session');
  const lines = readFileSync(join(data, 'rpc.log'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(lines.map(m => m.method), ['initialize','notifications/initialized','account/rateLimits/read']);
  assert.deepEqual(lines[0], { jsonrpc:'2.0', id:1, method:'initialize',
    params:{clientInfo:{name:'sub-agent-orchestrator',version:'0.1.0'},capabilities:{}} });
  await call(client, 'app_update_session', {...args, model:'m', effort:'ultra', fastMode:true});
  const sync = await call(client, 'app_sync_global_config', defaultArgs);
  assert.equal(sync.session.conversationId, conversationId);
  assert.equal(sync.synced, true);
  assert.equal(sync.backupPath, null);
  assert.equal(sync.environment.localDefaultModel, 'm');
  assert.equal(sync.environment.localDefaultEffort, 'ultra');
  assert.equal(sync.globalCodexConfig.inSync, true);
  const changed = await call(client, 'app_sync_global_config', {...args, model:'other', fastMode:false, effort:'none'});
  assert.equal(changed.backupPath, join(home,'config.toml.sub-agent-orchestrator.bak'));
  assert.equal(changed.globalCodexConfig.inSync, false);
  assert.equal(changed.globalCodexConfig.serviceTier, 'default');
  assert.equal(changed.session.model, 'm');
  const fallback = await call(client, 'app_update_session', {...args, model:'', effort:'none', fastMode:false});
  assert.equal(fallback.globalCodexConfig.inSync, true);
});

liveTest('settings propagate to new sessions and per-run flags do not mutate defaults', async (client, data) => {
  const defaults = { fastMode:true, disableNodeRepl:true, idleTimeoutSec:120, maxTotalTimeoutSec:90 };
  const settings = await call(client, 'app_update_settings', {...defaults, defaultEffort:'max'});
  assert.equal(settings.settings.maxTotalTimeoutSec, 120);
  const args = {conversationId, workspaceDir:data};
  const configured = await call(client, 'codex_session_configure', {...args, enabled:true, effort:'minimal', idleTimeoutSec:60});
  assert.equal(configured.session.fastMode, true);
  assert.equal(configured.session.disableNodeRepl, true);
  assert.equal(configured.session.idleTimeoutSec, 60);
  for (const patch of [{idleTimeoutSec:29},{idleTimeoutSec:1801},{maxTotalTimeoutSec:60.5},
    {maxTotalTimeoutSec:7201},{maxTotalTimeoutSec:59},{effort:'bad'}]) {
    assert.equal((await client.callTool({name:'app_update_session', arguments:{conversationId,...patch}})).isError, true);
  }
  const run = {...args, title:'test', prompt:'finish'};
  const first = await call(client, 'codex_dispatch', run);
  assert.equal(first.task.fastMode,true);
  const argv = readJson(join(data,'args.json'));
  assert.ok(argv.includes('service_tier="priority"'));
  assert.ok(argv.includes('mcp_servers.node_repl.enabled=false'));
  const second = await call(client, 'codex_dispatch', {...run, fastMode:false, disableNodeRepl:false, timeoutSeconds:1, prompt:'sleep', waitSeconds:0});
  const done = await client.callTool({name:'codex_wait_task', arguments:{conversationId,taskId:second.taskId,waitSeconds:6}});
  assert.equal(done.isError,true);
  assert.match(done.structuredContent.task.stderr,/总时长上限（1s）/);
  assert.equal(done.structuredContent.task.fastMode,false);
  assert.equal(done.structuredContent.session.fastMode,true);
  assert.ok(!readJson(join(data,'args.json')).includes('-c'));
});

test('legacy settings and sessions normalize DSH and display preferences without losing data', t => {
  const data = temporaryData(t);
  const store = new SessionStore(data);
  writeFileSync(join(data, 'settings.json'), '{"defaultModel":"original"}');
  const base = store.settings();
  assert.deepEqual(base.dshModelPresets, ['deepseek-chat', 'deepseek-reasoner', 'qwen3-coder-plus', 'qwen-max']);
  assert.deepEqual([base.defaultEngine, base.accentTheme, base.allowBrowserSubagent, base.dshBinaryPath, base.dshDefaultModel],
    ['codex', 'indigo', false, '', 'deepseek-flash']);
  assert.deepEqual([base.dshDefaultProvider, base.dshDefaultEffort, base.dshMaxThinkingSec], ['deepseek-official','off',60]);
  assert.deepEqual(base.offPeak, { preset: 'deepseek-official', customStart: '22:00', customEnd: '08:00' });
  const normalized = store.updateSettings({ defaultEngine: 'bad', dshMaxThinkingSec: 14, dshDefaultEffort: 'ultra', dshDefaultProvider: ' ', accentTheme: 'bad', allowBrowserSubagent: 'true',
    dshModelPresets: [' a ', 'a', '', 'b\n', '\tq', 'b\0', 1, 'b'], dshBinaryPath: ' path ',
    offPeak: { preset: 'bad', customStart: '24:00', customEnd: '9:60' } });
  assert.deepEqual(normalized, { ...base, dshBinaryPath: 'path', dshModelPresets: ['a', 'b'] });
  const next = store.updateSettings({ defaultEngine: 'dsh', dshDefaultModel: ' q ', dshDefaultProvider: ' gateway ', dshDefaultEffort: 'low', dshMaxThinkingSec: 0, dshBinaryPath: 'evil\r' });
  assert.equal(next.dshBinaryPath, 'path');
  mkdirSync(join(data, 'sessions'));
  const legacy = { conversationId: 'old', model: 'old', tasks: [], activeThreadId: 'thread' };
  writeFileSync(join(data, 'sessions', 'old.json'), JSON.stringify(legacy));
  for (const s of [store.savedSession('old'), store.listSessions()[0], store.session()]) {
    assert.equal(s.engine, 'dsh');
    assert.equal(s.dshModel, 'q');
    assert.deepEqual([s.dshProvider,s.dshEffort,s.dshMaxThinkingSec], ['gateway','low',0]);
  }
  const saved = store.save({ ...legacy, engine: 'bad', dshModel: ' x ' });
  assert.deepEqual([saved.activeThreadId, saved.engine, saved.dshModel], ['thread', 'dsh', 'x']);
  assert.throws(() => store.save({ ...saved, dshModel: 'x\n' }), /DSH/);
});

liveTest('DSH settings refresh, schema validation, dispatch, independent resume and workspace reset', async (client, data) => {
  const conversationId = 'dual';
  const dshBinaryPath = join(data, 'mock dsh.cjs');
  writeFileSync(dshBinaryPath, [
    "if (process.argv.includes('--version')) console.log('mock-dsh');",
    "else console.log(JSON.stringify({ type:'final', session_id:'dsh-1', text:JSON.stringify(process.argv.slice(2)) }));",
  ].join('\n'));
  const before = await call(client, 'app_check_environment', {});
  assert.equal(before.environment.dsh.available, false);
  const settings = { defaultEngine: 'dsh', dshBinaryPath, dshDefaultModel: 'd', dshDefaultProvider: 'gateway', dshDefaultEffort: 'low', dshMaxThinkingSec: 600, dshModelPresets: ['x'],
    accentTheme: 'emerald', allowBrowserSubagent: true, offPeak: { preset: 'custom', customStart: '23:59', customEnd: '00:00' } };
  const state = await call(client, 'app_update_settings', settings);
  assert.equal(state.environment.dsh.version, 'mock-dsh');
  assert.equal(state.dshCatalog.providers[0].id,'deepseek-official');
  assert.equal(state.dshUsage.source,'local-ledger');
  assert.ok(state.dshUsage.pricingTier.nextChangeAt);
  const only = await call(client,'app_refresh_quota',{target:'dsh'});
  assert.match(only.dshUsage.warning,/回退/);
  assert.equal(existsSync(join(data,'rpc.log')),false);
  const both = await call(client,'app_refresh_quota',{target:'all'});
  assert.equal(both.quota.source,'live-rpc');
  assert.match(both.dshUsage.warning,/回退/);
  for (const [key, value] of Object.entries(settings)) assert.deepEqual(state.settings[key], value);
  for (const [name, args] of [
    ['app_update_settings', { defaultEngine: 'wrong' }], ['app_update_settings', { allowBrowserSubagent: 'true' }],
    ['app_update_settings', { dshBinaryPath: 'a\r' }], ['app_update_settings', { dshDefaultModel: 'a\0' }],
    ['app_update_session', {conversationId,dshMaxThinkingSec:14}],
    ['app_update_settings', {dshMaxThinkingSec:601}], ['app_update_settings',{dshMaxThinkingSec:15.5}],
    ['app_update_settings', {dshDefaultEffort:'ultra'}], ['app_refresh_quota',{target:'other'}],
    ['app_update_session', { conversationId, dshModel: 'bad\n' }],
  ]) assert.equal((await client.callTool({ name, arguments: args })).isError, true);
  const configure = { conversationId, enabled: true, workspaceDir: data, engine: 'codex', dshModel: ' q ', dshProvider:'my', dshMaxThinkingSec:15 };
  const setup = await call(client, 'codex_session_configure', configure);
  assert.equal(setup.session.dshModel, 'q');
  const store = new SessionStore(data);
  store.save({ ...store.savedSession(conversationId), activeThreadId: 'codex-1' });
  const packet = { conversationId, title: 'DSH', prompt: 'hello' };
  const first = await call(client, 'codex_dispatch', { ...packet, engine: 'dsh', model: 'override', dshProvider:'x', dshEffort:'max', dshMaxThinkingSec:0 });
  assert.equal(first.session.engine, 'codex');
  assert.equal(first.task.resume, false);
  assert.deepEqual([first.task.dshProvider,first.task.dshEffort,first.task.dshMaxThinkingSec],['x','max',0]);
  assert.equal(first.task.model, 'override');
  assert.equal(first.session.activeThreadId, 'codex-1');
  assert.equal(first.session.dshActiveSessionId, 'dsh-1');
  const old = store.savedSession(conversationId);
  delete old.tasks[0].engine;
  store.save(old);
  await call(client, 'app_update_session', { conversationId, engine: 'dsh', dshModel: ' next ', dshEffort:'medium' });
  const second = await call(client, 'codex_dispatch', packet);
  assert.deepEqual([second.task.resume,second.task.model,second.task.dshProvider,second.task.dshEffort,second.task.dshMaxThinkingSec],
    [false,'next','my','medium',15]);
  assert.deepEqual(JSON.parse(second.task.lastMessage).slice(-2), ['--json','-']);
  for (const [args,id] of [[{resume:true},'dsh-1'],[{threadId:'explicit'},'explicit']]) {
    const resumed = await call(client,'codex_dispatch',{...packet,...args});
    assert.deepEqual(JSON.parse(resumed.task.lastMessage).slice(-3),['--session-id',id,'-']);
  }
  assert.deepEqual(second.recentTasks.map(t => t.engine), ['dsh', 'codex']);
  const moved = await call(client, 'codex_session_configure', { ...configure, workspaceDir: join(data, 'new') });
  assert.equal(moved.session.activeThreadId, undefined);
  assert.equal(moved.session.dshActiveSessionId, undefined);
});
