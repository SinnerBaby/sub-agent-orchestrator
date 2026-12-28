import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { readDshProviderBlock, readDshCatalog, dshTaskKeyEnv, buildDshOverlayYaml, getChineseHolidaySchedule,
  getDeepSeekPricingTier, readDshUsage, refreshDshUsage, resetDshUsageCooldownForTests } from '../dist/server/dsh-meta.js';

function fixture(t) {
  const home = mkdtempSync(join(process.cwd(), '.meta-'));
  t.after(() => { resetDshUsageCooldownForTests(); rmSync(home,{recursive:true,force:true}); });
  const dir = join(home,'profiles','desktop');
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'cordis.patch.yml'), `- id: agent-default-model
  config:
    provider: gateway
    model: qwen3
    reasoningEffort: high
- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      gateway:
        displayName: Gateway
        apiKeyEnv: MOCK_API_KEY
        custom: !!js foo # keep
        models:
          - id: qwen3
            name: Qwen
            reasoningEfforts:
              low: small
              high: large
          - id: no
            reasoningEfforts: false
      second:
        apiKey: !!js process.env.MOCK_ACCESS_TOKEN
        models:
          - id: glm
            compat: {other: true}
          - id: plain
          - id: deepseek-v4
---
- id: extra
`);
  writeFileSync(join(home,'.credentials.yaml'), `refs:
  MOCK_API_KEY: one
  MOCK_ACCESS_TOKEN: two
  DEEPSEEK_API_KEY: fake
  BAD_KEY: bad
records:
  deepseek-account-platform/default:
    payload:
      issuer: https://platform.example/
      token: private
`);
  writeFileSync(join(home,'.dshw-usage.json'),JSON.stringify({lastBalance:10,todayUsage:1.2,date:'2026-12-01',
    accounting:{active:'a',books:{a:{currency:'USD'}}},events:[{model:'qwen3'},{model:'recent'}]}));
  return home;
}

test('catalog preserves tags in patch only and scopes each key to its provider', t => {
  const home = fixture(t);
  const yaml = readDshProviderBlock(home);
  assert.match(yaml,/!!js foo # keep/);
  assert.doesNotMatch(yaml,/agent-default|extra|---/);
  const catalog = readDshCatalog(home);
  assert.deepEqual(catalog.desktopDefault,{provider:'gateway',model:'qwen3',reasoningEffort:'high'});
  assert.deepEqual(catalog.providers.map(p=>p.id),['deepseek-official','gateway','second']);
  assert.deepEqual(catalog.providers[0].models[0].efforts,['off','low','high','max']);
  assert.equal(catalog.providers[0].models.at(-1).id,'recent');
  assert.deepEqual(catalog.providers[1].models[0].efforts,['off','low','high']);
  assert.equal(catalog.providers[1].models[1].reasoningSupported,false);
  assert.doesNotMatch(JSON.stringify(catalog),/API_KEY|!!js|private/);
  assert.deepEqual(dshTaskKeyEnv(home,'gateway',yaml),{MOCK_API_KEY:'one'});
  assert.deepEqual(dshTaskKeyEnv(home,'second',yaml),{MOCK_ACCESS_TOKEN:'two'});
  assert.deepEqual(dshTaskKeyEnv(home,'gateway',yaml.replace('MOCK_API_KEY','BAD_KEY')),{});
  assert.deepEqual(dshTaskKeyEnv(home,'deepseek-account',yaml),{});
  assert.deepEqual(dshTaskKeyEnv(home,'deepseek-official',yaml),{DEEPSEEK_API_KEY:'fake'});
  t.after(()=>{delete process.env.MOCK_API_KEY});
  process.env.MOCK_API_KEY='existing';
  assert.deepEqual(dshTaskKeyEnv(home,'gateway',yaml),{});
});

test('third-party efforts default, include off once and honor explicit false', t => {
  const home = fixture(t);
  writeFileSync(join(home,'profiles','desktop','cordis.patch.yml'), `- id: llm-pi-ai
  config:
    providers:
      gateway:
        models:
          - id: omitted
          - id: unknown
            reasoningEfforts: {custom: custom}
          - id: partial
            reasoningEfforts: {high: high}
          - id: explicit
            reasoningEfforts: {high: high, off: null}
          - id: disabled
            reasoningEfforts: false
`);
  const models = readDshCatalog(home).providers.find(p => p.id === 'gateway').models;
  const defaults = ['off','low','high','max'];
  assert.deepEqual(models.map(m => [m.efforts,m.reasoningSupported,m.defaultEffort]), [
    [defaults,true,'off'], [defaults,true,'off'], [['off','high'],true,'off'],
    [['off','high'],true,'off'], [[],false,null],
  ]);
});

test('overlay infers thinking format from either spelling of the base URL', t => {
  const yaml = readDshProviderBlock(fixture(t));
  for (const [key,host,format] of [['baseURL','dashscope.aliyuncs.com','qwen'],
    ['baseURL','open.bigmodel.zhipu.cn','zai'], ['baseUrl','api.z.ai','zai']]) {
    const llmYaml = yaml.replace('second:', 'second:\n        '+key+': https://'+host);
    const overlay = buildDshOverlayYaml({llmYaml,provider:'second',model:'plain',reasoningEffort:'low'});
    assert.ok(overlay.includes('thinkingFormat: '+format+'\n'));
  }
});

test('account without issuer uses the official platform endpoint', async t => {
  const home = fixture(t);
  writeFileSync(join(home,'.credentials.yaml'), `records:
  deepseek-account-platform/default:
    payload:
      token: mock
`);
  const calls = [];
  const usage = await refreshDshUsage(home,{fetchImpl:async (url,options) => {
    calls.push([url,options.redirect,options.headers['x-dsh-auth-token'] === 'mock']);
    return Response.json({normal_wallets:[{balance:'2'}]});
  }});
  assert.deepEqual(calls,[['https://platform.deepseek.com/api/v0/users/get_user_summary','error',true]]);
  assert.equal(usage.source,'live-account');
  assert.equal(usage.balance,2);
});

test('overlay targets a single model and respects explicitly disabled reasoning', t => {
  const llmYaml = readDshProviderBlock(fixture(t));
  const build = (provider,model,reasoningEffort='low') => buildDshOverlayYaml({llmYaml,provider,model,reasoningEffort});
  for (const provider of ['deepseek-official','deepseek-account']) {
    const yaml = build(provider,'deepseek-flash','off');
    assert.ok(yaml.startsWith(llmYaml));
    assert.equal(yaml.match(/thinking: disabled/g).length,2);
    assert.match(build(provider,'deepseek-chat'),/thinking: enabled/);
  }
  const qwen = build('gateway','qwen3');
  assert.match(qwen,/off: null/);
  assert.match(qwen,/low: small/);
  assert.equal(qwen.match(/reasoningEfforts:/g).length,2);
  assert.match(qwen,/thinkingFormat: qwen\n/);
  assert.doesNotMatch(build('gateway','no'),/reasoningEffort:|thinkingFormat:/);
  for (const [model,format] of [['glm','zai'],['plain','qwen-chat-template'],['deepseek-v4','deepseek']]) {
    const yaml = build('second',model);
    assert.ok(yaml.includes('thinkingFormat: '+format));
    assert.match(yaml,/supportsDeveloperRole: false/);
    assert.match(yaml,/other: true/);
  }
  assert.throws(()=>build('x','bad\n'));
});

test('Beijing boundaries, holidays, weekends, year rollover and valid overrides', () => {
  const tier = (s,customHolidays) => getDeepSeekPricingTier(Date.parse(s+'+08:00'),{customHolidays});
  for (const [hhmm,peak,next] of [['08:59',false,'01'],['09:00',true,'04'],['12:00',false,'06'],['14:00',true,'10']]) {
    const value=tier('2026-12-28T'+hhmm);
    assert.equal(value.isPeak,peak);
    assert.equal(value.multiplier,peak?2:1);
    assert.equal(value.nextChangeAt,'2026-12-28T'+next+':00:00.000Z');
    assert.notEqual(value.nextTier,value.tier);
  }
  assert.equal(tier('2026-12-31T18:00').nextChangeAt,'2027-01-04T01:00:00.000Z');
  assert.equal(tier('2026-02-14T10:00').nextChangeAt,'2026-02-24T01:00:00.000Z');
  assert.equal(tier('2027-02-05T10:00').isPeak,false);
  assert.equal(tier('2026-12-28T10:00',{2026:[['2026-12-28','2026-12-29'],'2026-12-30']}).nextChangeAt,
    '2026-12-31T01:00:00.000Z');
  assert.ok(getChineseHolidaySchedule(2026,{2026:['2026-02-30']}).has('2026-10-01'));
  for (const day of ['2028-01-26','2028-04-04','2028-05-28','2028-10-03'])
    assert.ok(getChineseHolidaySchedule(2028).has(day),day);
});

test('ledger, account wallets, live cache and concurrent cooldown',async t=>{
  const home=fixture(t);
  const local=readDshUsage(home);
  assert.deepEqual([local.currency,local.balance,local.todayUsage,local.recentModels],['USD',10,1.2,['recent','qwen3']]);
  const calls=[];
  const fetchImpl=async (url,opts)=>{
    calls.push([url,opts.headers]);
    return Response.json({data:{biz_data:{normal_wallets:[{balance:'1.5'},{balance:2}],bonus_wallets:[{balance:'3'}]}}});
  };
  const refresh=()=>refreshDshUsage(home,{fetchImpl});
  const [a,b]=await Promise.all([refresh(),refresh()]);
  assert.deepEqual(a,b);
  assert.deepEqual([a.source,a.balance,a.rechargeBalance,a.bonusBalance],['live-account',6.5,3.5,3]);
  assert.match((await refresh()).warning,/冷却/);
  assert.deepEqual(calls,[['https://platform.example/api/v0/users/get_user_summary',{'x-dsh-auth-token':'private'}]]);
  assert.equal(readDshUsage(home).balance,6.5);
});

test('invalid issuers never receive tokens, API fallback and failure redaction',async t=>{
  const home=fixture(t);
  for(const issuer of ['http://bad','https://x:y@bad','https://bad/?q=1','https://bad/#f']){
    resetDshUsageCooldownForTests();
    writeFileSync(join(home,'.credentials.yaml'), 'refs:\n  DEEPSEEK_API_KEY: fake\nrecords:\n  deepseek-account-platform/default:\n    payload:\n      token: private\n      issuer: '+issuer);
    const calls=[];
    const api=await refreshDshUsage(home,{fetchImpl:async(url,opts)=>{
      calls.push([url,opts.headers]);
      return Response.json({balance_infos:[{currency:'CNY',total_balance:'4',topped_up_balance:'3',granted_balance:'1'}]});
    }});
    assert.deepEqual(calls,[['https://api.deepseek.com/user/balance',{Authorization:'Bearer fake'}]]);
    assert.deepEqual([api.source,api.balance,api.rechargeBalance,api.bonusBalance],['live-api',4,3,1]);
  }
  resetDshUsageCooldownForTests();
  let count=0;
  const refresh=()=>refreshDshUsage(home,{fetchImpl:async()=>{count++;throw Error('private fake')}});
  const fallback=await refresh();
  assert.equal(fallback.balance,10);
  assert.doesNotMatch(fallback.warning,/private|fake/);
  assert.match(fallback.warning,/回退/);
  await refresh();
  assert.equal(count,1);
});

test('account failure falls back to API, retries after 3s or 15s, and reads holiday overrides', async t => {
  const home = fixture(t);
  t.mock.timers.enable({apis:['Date'], now:Date.parse('2026-12-28T02:00:00Z')});
  writeFileSync(join(home,'holidays.json'),JSON.stringify({2026:['2026-12-28']}));
  const requests=[];
  const refresh=()=>refreshDshUsage(home,{dataDir:home,fetchImpl:async url=>{
    requests.push(url);
    if (requests.length <= 3) return new Response('private',{status:401});
    return Response.json({balance_infos:[{currency:'CNY',total_balance:'0'}]});
  }});
  const first=await refresh();
  assert.equal(first.source,'local-ledger');
  assert.equal(first.pricingTier.isPeak,false);
  t.mock.timers.tick(2999);
  await refresh();
  assert.equal(requests.length,2);
  t.mock.timers.tick(1);
  const api=await refresh();
  assert.equal(api.source,'live-api');
  assert.equal(api.balance,0);
  assert.equal(requests.length,4);
  t.mock.timers.tick(14999);
  await refresh();
  assert.equal(requests.length,4);
  t.mock.timers.tick(1);
  await refresh();
  assert.equal(requests.length,6);
});
