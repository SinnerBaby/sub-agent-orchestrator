import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import {
  readCodexQuota, readLocalSessionQuota, resetQuotaCooldownForTests, resolveCodexHome,
  readModelsCatalog, readGlobalCodexConfig, syncGlobalCodexConfig, resolveWindowsProxyEnv,
} from '../dist/server/codex-meta.js';
import { buildCodexExecArgs, resolveCodexSpawn, resolveCodexAppServerSpawn, runCodexTask } from '../dist/server/codex-runner.js';
import { readLocalCodexDefaults, SessionStore } from '../dist/server/store.js';

function fixture(t) {
  const dir = mkdtempSync(join(process.cwd(), '.codex-test-'));
  const saved = { CODEX_HOME: process.env.CODEX_HOME, CODEX_BIN: process.env.CODEX_BIN };
  process.env.CODEX_HOME = dir;
  process.env.CODEX_BIN = join(dir, 'mock.cjs');
  t.after(() => {
    for (const [k,v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(dir, { recursive:true, force:true, maxRetries:3 });
  });
  return dir;
}

test('legacy sessions and settings inherit defaults and enforce integer limits', t => {
  const dir = fixture(t);
  const store = new SessionStore(dir);
  writeFileSync(join(dir, 'settings.json'), '{"defaultEffort":"high"}');
  mkdirSync(join(dir, 'sessions'));
  writeFileSync(join(dir, 'sessions', 'old.json'), '{"conversationId":"old","model":"x","tasks":[]}');
  for (const value of [store.settings(), store.session({conversationId:'old'})]) {
    assert.deepEqual([value.fastMode,value.disableNodeRepl,value.idleTimeoutSec,value.maxTotalTimeoutSec],
      [false,false,300,1800]);
  }
  const settings = store.updateSettings({idleTimeoutSec:1,maxTotalTimeoutSec:9999,fastMode:true});
  assert.equal(settings.idleTimeoutSec,30);
  assert.equal(settings.maxTotalTimeoutSec,7200);
  const current = store.session({conversationId:'old'});
  assert.equal(current.fastMode,true);
  const saved = store.save({...current,idleTimeoutSec:2000,maxTotalTimeoutSec:70});
  assert.equal(saved.idleTimeoutSec,1800);
  assert.equal(saved.maxTotalTimeoutSec,1800);
  assert.equal(store.updateSettings({idleTimeoutSec:45.9,maxTotalTimeoutSec:-10}).maxTotalTimeoutSec,60);
  assert.equal(store.settings().idleTimeoutSec,45);
});

test('catalog supports both shapes and filters invalid, hidden, duplicate entries', t => {
  const home = fixture(t);
  assert.equal(resolveCodexHome(),home);
  assert.equal(resolveCodexHome('other'),'other');
  const path = join(home,'models_cache.json');
  assert.deepEqual(readModelsCatalog(),[]);
  writeFileSync(path,'bad');
  assert.deepEqual(readModelsCatalog(),[]);
  const models = [null,{}, {slug:'x', hidden:true},{slug:'y',visibility:'hide'},
    {slug:'x',display_name:'X',description:'Desc',service_tiers:[{id:'priority',description:'Speed'}],
      supported_reasoning_levels:['none','minimal','bad',{effort:'ultra',description:'Deep'},'max'],default_reasoning_level:'max'},
    {slug:'x'},{slug:'gpt-5-codex',additional_speed_tiers:['fast'],supported_reasoning_levels:[null,'invalid']},{slug:'slow'}];
  for (const cache of [models,{models}]) {
    writeFileSync(path,JSON.stringify(cache));
    const catalog = readModelsCatalog();
    assert.deepEqual(catalog.map(m=>m.slug),['x','gpt-5-codex','slow']);
    const [x,y,z] = catalog;
    assert.equal(x.displayName,'X');
    assert.equal(x.description,'Desc');
    assert.equal(x.fastTierDescription,'Speed');
    assert.equal(x.defaultEffort,'max');
    assert.deepEqual(x.efforts.map(e=>e.effort),['none','minimal','ultra','max']);
    assert.equal(x.efforts[2].description,'Deep');
    assert.equal(y.displayName,'GPT-5 Codex');
    assert.deepEqual(y.efforts.map(e=>e.effort),['low','medium','high','xhigh']);
    assert.deepEqual([x.supportsFast,y.supportsFast,z.supportsFast],[true,true,false]);
  }
});

test('quota scans newest files and lines, handles nested payloads, units and reversed windows', async t => {
  const home = fixture(t);
  const dir = join(home,'archived_sessions','2025','01');
  mkdirSync(dir,{recursive:true});
  mkdirSync(join(home,'sessions'));
  const old = join(home,'sessions','old.jsonl');
  const previous = '{"rate_limits":{"primary":{"usedPercent":99}}}';
  writeFileSync(old,previous);
  utimesSync(old,100,100);
  const timestamp = '2024-01-01T00:00:00Z';
  const record = {timestamp,payload:{info:{rateLimits:{plan_type:'plus',
    primary:{remaining_percent:40,windowDurationSeconds:604800,resets_at:1704672000000},
    secondary:{used_percent:33,limit_window_seconds:18001,resetsAt:1704085200}}}}};
  writeFileSync(join(dir,'new.jsonl'),[previous,JSON.stringify(record),'rateLimits {','中'.repeat(30000)].join('\r\n'));
  const q = await readCodexQuota(undefined,{spawnOverride:()=>assert.fail()});
  assert.equal(q.source,'local-session');
  assert.equal(q.updatedAt,'2024-01-01T00:00:00.000Z');
  assert.equal(q.planType,'plus');
  assert.deepEqual(q.fiveHour,{usedPercent:33,remainingPercent:67,windowMinutes:300,resetsAt:1704085200,expired:true});
  assert.deepEqual(q.weekly,{usedPercent:60,remainingPercent:40,windowMinutes:10080,resetsAt:1704672000,expired:true});
});

test('weekly heuristic uses the event timestamp, handles standalone secondary and missing durations', t => {
  const home = fixture(t);
  const dir = join(home,'sessions');
  mkdirSync(dir);
  for (const w of [{windowMinutes:1440},{resets_at:1704103200},{window_seconds:604800}]) {
    writeFileSync(join(dir,'x.jsonl'),JSON.stringify({timestamp:'2024-01-01T00:00:00Z',
      info:{rate_limits:{secondary:{...w,usedPercent:102}}}}));
    const q = readLocalSessionQuota();
    assert.equal(q.fiveHour,null);
    assert.equal(q.weekly.remainingPercent,0);
  }
  writeFileSync(join(dir,'x.jsonl'),'{"rateLimits":{"primary":{"window_minutes":300,"usedPercent":0}}}');
  assert.equal(readLocalSessionQuota().fiveHour.usedPercent,0);
});

test('quota skips unreadable records and stops after 15 files', t => {
  const home = fixture(t);
  const dir = join(home,'sessions');
  mkdirSync(dir);
  for(let i=0;i<=15;i++) {
    const file = join(dir,i+'.jsonl');
    writeFileSync(file,i?'{"rateLimits":{"primary":{}}}':'{"rateLimits":{"primary":{"usedPercent":1}}}');
    utimesSync(file,100+i,100+i);
  }
  assert.equal(readLocalSessionQuota().available,false);
  assert.match(readLocalSessionQuota().warning,/本地/);
});

test('TOML sync preserves BOM, comments, multiline bodies, quoted keys and table suffix', async t => {
  const home = fixture(t);
  const path = join(home,'config.toml');
  const prefix = ['\uFEFF# header','text = """','[fake]','model = "untouched"','"""',
    "literal = '''[header]\n# test'''", 'items = [', '  ["# ]", "[x]"], # ]',']'].join('\r\n')+'\r\n';
  const tables = '  [[projects]] # preserved\r\nmodel = "profile"\r\n[profile.a]\r\nservice_tier = "default"';
  const before = prefix + '"model"  = \'old#[]\'  # keep\r\nmodel_reasoning_effort = """high"""\r\n'+tables;
  writeFileSync(path,before);
  assert.equal(readGlobalCodexConfig().model,'old#[]');
  assert.deepEqual(await readLocalCodexDefaults(),{localDefaultModel:'old#[]',localDefaultEffort:'high'});
  const model = 'm"\\#[]';
  const {backupPath} = syncGlobalCodexConfig(home,{model,effort:'ultra',fastMode:true});
  assert.equal(readFileSync(backupPath,'utf8'),before);
  const after = readFileSync(path,'utf8');
  assert.equal(after,prefix+'"model"  = '+JSON.stringify(model)+'  # keep\r\nmodel_reasoning_effort = "ultra"\r\nservice_tier = "priority"\r\n'+tables);
  assert.deepEqual(readGlobalCodexConfig(),{path,exists:true,model,reasoningEffort:'ultra',serviceTier:'priority',fastMode:true});
  syncGlobalCodexConfig(home,{model:'new',effort:'low'});
  assert.equal(readFileSync(backupPath,'utf8'),after);
  assert.equal(readGlobalCodexConfig().fastMode,true);
});

test('fast service tier enables fast mode', t => {
  const home = fixture(t);
  writeFileSync(join(home,'config.toml'),'service_tier = "fast"');
  assert.equal(readGlobalCodexConfig(home).fastMode,true);
});

test('TOML sync validates before writing and refuses incomplete multiline input', t => {
  const home = fixture(t);
  const path = join(home,'config.toml');
  assert.equal(readGlobalCodexConfig().exists,false);
  for(const model of [' ','\0','a\n','\rb']) assert.throws(()=>syncGlobalCodexConfig(home,{model,effort:'low'}));
  assert.throws(()=>syncGlobalCodexConfig(home,{model:'m',effort:'invalid'}));
  assert.equal(existsSync(path),false);
  syncGlobalCodexConfig(home,{model:'m',effort:'none'});
  assert.equal(readFileSync(path,'utf8'),'model = "m"\nmodel_reasoning_effort = "none"\n');
  writeFileSync(path,'text = """\n[table]');
  assert.throws(()=>syncGlobalCodexConfig(home,{model:'x',effort:'max'}));
  assert.equal(readFileSync(path,'utf8'),'text = """\n[table]');
});

function rpc(home, responses) {
  const calls = [];
  const readIds = [];
  const spawnOverride = (command,args,options) => {
    assert.equal(command,process.execPath);
    assert.equal(args.at(-1),'app-server');
    assert.equal(options.env.CODEX_HOME,home);
    const child = Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
    child.stdin.on('data',line=>{
      const msg = JSON.parse(line);
      calls.push(msg.method);
      const reading = msg.method === 'account/rateLimits/read';
      if (reading) readIds.push(msg.id);
      const response = msg.id === 1 ? {result:{}} : reading ? responses.shift() : null;
      if(response) queueMicrotask(()=>child.stdout.write('noise\n{"id":99}\n'+JSON.stringify({id:msg.id,...response})+'\n'));
    });
    return child;
  };
  return {calls,readIds,opts:{refreshLive:true,spawnOverride}};
}

test('RPC retries once, coalesces concurrent calls, and enforces 20s cooldown', async t => {
  const home = fixture(t);
  const {calls,readIds,opts} = rpc(home,[{error:{message:'network timeout'}},
    {result:{rate_limits:{planType:'pro',primary:{usedPercent:11,windowDurationMins:300}}}}]);
  const [a,b] = await Promise.all([readCodexQuota(home,opts),readCodexQuota(home,opts)]);
  assert.deepEqual(calls,['initialize','notifications/initialized','account/rateLimits/read','account/rateLimits/read']);
  assert.deepEqual(readIds,[2,3]);
  assert.deepEqual(a,b);
  assert.equal(a.source,'live-rpc',a.warning);
  assert.equal(a.planType,'pro');
  assert.equal(a.fiveHour.windowMinutes,300);
  assert.match((await readCodexQuota(home,opts)).warning,/20 秒/);
  assert.equal(calls.length,4);
});

test('cached RPC windows expire on polling and reset clears the cache', async t => {
  const home = fixture(t);
  const now = Date.now();
  const resetsAt = Math.floor(now / 1000) + 60;
  const {opts} = rpc(home,[{result:{primary:{usedPercent:11.12,resetsAt},
    secondary:{usedPercent:20,resetsAt:resetsAt+60}}}]);
  const live = await readCodexQuota(home,opts);
  assert.equal(live.fiveHour.usedPercent,11.1);
  assert.equal((await readCodexQuota(join(home,'other'))).available,false);
  t.mock.method(Date,'now',()=>now+121000);
  const cached = await readCodexQuota();
  assert.equal(cached.fiveHour.expired,true);
  assert.equal(cached.weekly.expired,true);
  assert.equal(live.fiveHour.expired,false);
  resetQuotaCooldownForTests();
  assert.equal((await readCodexQuota(home)).available,false);
});

test('invalid RPC and spawn failures fall back to local, cooldown resets', async t => {
  const home = fixture(t);
  mkdirSync(join(home,'sessions'));
  writeFileSync(join(home,'sessions','x.jsonl'),'{"rate_limits":{"primary":{"usedPercent":9}}}');
  const {opts} = rpc(home,[{result:{}}]);
  const q = await readCodexQuota(home,opts);
  assert.match(q.warning,/缺少有效/);
  assert.equal(q.fiveHour.usedPercent,9);
  assert.match((await readCodexQuota(home,opts)).warning,/3 秒/);
  resetQuotaCooldownForTests();
  assert.match((await readCodexQuota(home,{refreshLive:true,spawnOverride(){throw Error('offline')}})).warning,/offline/);
  resetQuotaCooldownForTests();
  const denied = rpc(home,[{error:{message:'denied'}}]);
  assert.match((await readCodexQuota(home,denied.opts)).warning,/denied/);
  assert.equal(denied.calls.length,3);
});

test('RPC deadline returns a local warning without waiting in real time', async t => {
  const home = fixture(t);
  t.mock.timers.enable({apis:['setTimeout']});
  const {opts} = rpc(home,[]);
  const result = readCodexQuota(home,opts);
  await Promise.resolve();
  t.mock.timers.tick(15000);
  assert.match((await result).warning,/超时/);
});

test('Windows proxy registry supports unified, per-protocol, socks and explicit overrides', () => {
  const query = (value,enable=1) => (_,args) => args.at(-1)==='ProxyEnable'
    ? 'ProxyEnable    REG_DWORD    0x'+enable : 'ProxyServer    REG_SZ    '+value;
  assert.deepEqual(resolveWindowsProxyEnv({},'win32',query('127.0.0.1:7890')),{
    HTTP_PROXY:'http://127.0.0.1:7890',HTTPS_PROXY:'http://127.0.0.1:7890',NO_PROXY:'localhost,127.0.0.1,::1'});
  assert.deepEqual(resolveWindowsProxyEnv({NO_PROXY:'internal'},'win32',query('http=a:1;https=https://b:2;socks=c:3')),
    {HTTP_PROXY:'http://a:1',HTTPS_PROXY:'https://b:2',NO_PROXY:'internal'});
  assert.equal(resolveWindowsProxyEnv({},'win32',query('socks=c:3')).HTTP_PROXY,'socks5://c:3');
  for(const key of ['HTTP_PROXY','http_proxy','HTTPS_PROXY','https_proxy','all_proxy','ALL_PROXY']) {
    const env = {[key]:'manual'};
    assert.deepEqual(resolveWindowsProxyEnv(env,'win32',query('a:1')),env);
  }
  assert.deepEqual(resolveWindowsProxyEnv({},'linux',query('a:1')),{});
  assert.deepEqual(resolveWindowsProxyEnv({},'win32',query('a:1',0)),{});
  assert.deepEqual(resolveWindowsProxyEnv({},'win32',()=>{throw Error()}),{});
});

test('explicit CLI discovery and safe wrapper fallback', {skip:process.platform!=='win32'}, t=>{
  const home = fixture(t);
  const exe = join(home,'custom.exe');
  process.env.CODEX_BIN = exe;
  assert.deepEqual(resolveCodexSpawn(),{command:exe,prefixArgs:[]});
  process.env.CODEX_BIN = join(home,'custom.bat');
  assert.equal(resolveCodexAppServerSpawn().command,'cmd.exe');
  const bin = join(home,'node_modules','@openai','codex','bin');
  mkdirSync(bin,{recursive:true});
  const js = join(bin,'codex.js');
  writeFileSync(js,'');
  assert.deepEqual(resolveCodexSpawn(),{command:process.execPath,prefixArgs:[js]});
  assert.deepEqual(resolveCodexAppServerSpawn().args,[js,'app-server']);
});

test('optional flags are paired before either stdin or resume thread', ()=>{
  for(const resume of [false,true]){
    const args = buildCodexExecArgs({workspaceDir:'.',effort:'max',sandbox:'read-only',outputFile:'out',
      fastMode:true,disableNodeRepl:true,resume,threadId:'thread'});
    assert.deepEqual(args.slice(args.indexOf('-c')),['-c','service_tier="priority"','-c','mcp_servers.node_repl.enabled=false',
      ...(resume?['thread']:[]),'-']);
  }
});

for (const channel of ['silent','stdout','stderr']) {
  test('runner deadline with '+channel, async t=>{
    const home = fixture(t);
    const activity = channel === 'silent' ? '' : 'process.'+channel+'.write("x")';
    writeFileSync(process.env.CODEX_BIN,'setInterval(()=>{'+activity+'},50)');
    const result = await runCodexTask({workspaceDir:home,prompt:'mock',sandbox:'read-only',effort:'high',
      idleTimeoutSec:0.7,maxTotalTimeoutSec:1.3});
    assert.equal(result.status,'failed');
    assert.match(result.stderr,channel==='silent'?/无输出静默超时/:/执行超过总时长上限/);
  });
}
