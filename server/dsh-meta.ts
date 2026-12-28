import { execFile, execFileSync } from 'node:child_process';
import { accessSync, constants, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { dshOfficialEfforts, dshOfficialProviders, dshReasoningEfforts,
  type DeepSeekPricingTier, type DshCatalog, type DshEnvironmentInfo, type DshModelEntry,
  type DshProviderCatalog, type DshReasoningEffort, type DshUsage } from './types.js';

const windows = process.platform === 'win32';
const missing = '未在 PATH 或常用目录检测到 dsh CLI，可在全局设置指定路径或设置 DSH_BIN';

export function resolveDshHome(explicitHome?: string) {
  return explicitHome || process.env.DSH_HOME || join(homedir(), '.dsh');
}

function file(path: string) {
  return statSync(path, { throwIfNoEntry: false })?.isFile();
}

function registryPaths(): string[] {
  const script = [
    '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)',
    '$keys=@("HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",',
    '"HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",',
    '"HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*")',
    'Get-ItemProperty -Path $keys -ErrorAction SilentlyContinue |',
    'Where-Object { $_.DisplayName -like "*DeepSeek*" } | ForEach-Object {',
    'foreach($p in @($_.InstallLocation,$_.DisplayIcon)){ if($p){[Environment]::ExpandEnvironmentVariables($p)} } }',
    'exit 0',
  ].join('\n');
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore','pipe','ignore'] })
      .split(/\r?\n/).filter(Boolean).map(line => {
        const path = line.trim().replace(/,\s*-?\d+$/, '').replace(/^"|"$/g, '');
        return /\.(exe|ico|dll)$/i.test(path) ? dirname(path) : path;
      });
  } catch { return []; }
}

type ProbeOptions = { force?: boolean; registryProbe?: () => string[] };
let registryCache: { probe: () => string[]; at: number; paths: string[] } | undefined;
let previousPath: string | undefined;

function locate(executable: string, source: DshEnvironmentInfo['source']) {
  if (/["\r\n\0]/.test(executable)) throw new Error('DSH 路径含非法字符');
  if (/\.[cm]?js$/i.test(executable))
    return { executable, source, command: process.execPath, prefixArgs: [resolve(executable)] };
  if (windows && /\.(cmd|bat)$/i.test(executable))
    return { executable, source, command: 'cmd.exe', prefixArgs: ['/d', '/v:off', '/s', '/c'] };
  return { executable, source, command: /[\\/]/.test(executable) ? resolve(executable) : executable, prefixArgs: [] };
}

export function resolveDshSpawn(configuredPath?: string, options: ProbeOptions = {}) {
  if (options.force || previousPath !== configuredPath) registryCache = undefined;
  previousPath = configuredPath;
  const explicit = configuredPath?.trim() ? configuredPath :
    process.env.DSH_CLI_PATH?.trim() ? process.env.DSH_CLI_PATH : process.env.DSH_BIN;
  if (explicit?.trim()) {
    if (/[\r\n\0]/.test(explicit)) throw new Error('DSH 路径含非法字符');
    return locate(explicit.trim(), configuredPath?.trim() ? 'configured' : 'env');
  }
  if (windows) {
    for (const name of ['dsh.cmd', 'dsh.exe', 'dsh']) {
      try {
        const paths = execFileSync('where.exe', ['$PATH:' + name], {
          encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 1500,
        });
        const path = paths.split(/\r?\n/).find(p => p && file(p));
        if (path) return locate(path, 'path');
      } catch { /* Try the next executable name. */ }
    }
    const probe = options.registryProbe ?? registryPaths;
    if (!registryCache || registryCache.probe !== probe || Date.now() - registryCache.at >= 30000)
      registryCache = { probe, at: Date.now(), paths: probe() };
    const local = process.env.LOCALAPPDATA;
    const roots = [...registryCache.paths, ...[local && join(local, 'Programs'), process.env.ProgramFiles,
      process.env.ProgramW6432].flatMap(dir => dir ? [join(dir, 'DeepSeek Harness')] : [])];
    const user = process.env.USERPROFILE || homedir();
    for (const path of [
      ...roots.map(dir => join(dir, 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd')),
      process.env.APPDATA && join(process.env.APPDATA, 'npm', 'dsh.cmd'),
      process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'pnpm', 'dsh.cmd'),
      join(user, '.dsh', 'bin', 'dsh.exe'), join(user, '.dsh', 'bin', 'dsh.cmd'),
    ]) if (path && file(path)) return locate(path, 'desktop');
  } else {
    for (const dir of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
      const path = join(dir, 'dsh');
      try {
        accessSync(path, constants.X_OK);
        if (file(path)) return locate(path, 'path');
      } catch { /* Not executable. */ }
    }
  }
}

type SpawnSpec = NonNullable<ReturnType<typeof resolveDshSpawn>>;

export function dshInvocation(spec: SpawnSpec | undefined, args: string[]) {
  if (!spec) throw new Error(missing);
  const { command, prefixArgs } = spec;
  const env: NodeJS.ProcessEnv = {};
  if (command !== 'cmd.exe')
    return { command, args: [...prefixArgs, ...args], windowsVerbatimArguments: false, env };
  const variable = (name: string, value: string) => {
    if (/["\r\n\0]/.test(value)) throw new Error('DSH 参数含非法字符');
    env['CODEX_ORCH_DSH_' + name] = value;
    return '"%CODEX_ORCH_DSH_' + name + '%"';
  };
  const words = [variable('CMD', resolve(spec.executable)), ...args.map((arg, i) => {
    if (args[i-1] === '--patch') return variable('PATCH', arg);
    if (args[i-1] === '--session-id') return variable('SESSION', arg);
    if (!/^[a-z-]+$/.test(arg)) throw new Error('DSH 参数含非法字符');
    return arg;
  })];
  return { command, args: [...prefixArgs, '"' + words.join(' ') + '"'], windowsVerbatimArguments: true, env };
}

export async function checkDshEnvironment(configuredPath?: string, dshHome = resolveDshHome(), options: ProbeOptions = {}): Promise<DshEnvironmentInfo> {
  const info: DshEnvironmentInfo = { available: false, source: 'none', dshHome, hasHomeDir: false, profiles: [] };
  try {
    info.hasHomeDir = !!statSync(dshHome, { throwIfNoEntry: false })?.isDirectory();
    info.profiles = readdirSync(join(dshHome, 'profiles'), { withFileTypes: true })
      .filter(item => item.isDirectory()).map(item => item.name).sort();
  } catch { /* Optional local profiles may be absent or inaccessible. */ }
  try {
    const spec = resolveDshSpawn(configuredPath, options);
    if (!spec) return { ...info, error: missing };
    info.source = spec.source;
    info.executable = spec.executable;
    const { command, args, windowsVerbatimArguments, env } = dshInvocation(spec, ['--version']);
    const { stdout, stderr } = await promisify(execFile)(command, args, { env: { ...process.env, DSH_HOME: dshHome, ...env }, timeout: 5000, windowsHide: true, windowsVerbatimArguments });
    return { ...info, available: true, version: stdout.trim() || stderr.trim() };
  } catch {
    return { ...info, error: 'DSH 版本探测失败，请检查 CLI 路径' };
  }
}

function readText(path: string) {
  try { return readFileSync(path, 'utf8').replace(/^\uFEFF/, ''); } catch { return ''; }
}

function patchItem(home: string, id: string) {
  const yaml = readText(join(home, 'profiles', 'desktop', 'cordis.patch.yml'));
  const start = yaml.search(new RegExp('^-\\s+id:\\s*["\\x27]?' + id + '["\\x27]?[ \\t]*(?:#.*)?\\r?$', 'm'));
  if (start < 0) return '';
  const tail = yaml.slice(start);
  const end = tail.search(/\n(?:-\s|(?:---|\.\.\.)(?:\s|$))/);
  return end < 0 ? tail : tail.slice(0, end + 1);
}

export function readDshProviderBlock(dshHome = resolveDshHome()) {
  return patchItem(dshHome, 'llm-pi-ai');
}

// Index only indentation, mapping keys and scalar values. Never evaluate YAML tags.
interface Field {
  key: string; value: string; indent: number; line: number; list: boolean; children: Field[];
}

function scalar(raw: string): string {
  const value = raw.trim().replace(/^("(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^"'].*?)\s+#.*$/, '$1');
  if (value.startsWith('"')) {
    try { return JSON.parse(value); } catch { return ''; }
  }
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1,-1).replace(/''/g, "'");
  return value;
}

function fields(yaml: string) {
  const root: Field = { key: '', value: '', indent: -1, line: -1, list: false, children: [] };
  const stack = [root];
  for (const [line, text] of yaml.split(/\r?\n/).entries()) {
    if (/^(?:---|\.\.\.)(?:\s|$)/.test(text) && root.children.length) break;
    const match = /^( *)(- +)?("[^"]+"|'[^']+'|[^:#\s][^:#]*?):(?:\s+(.*))?$/.exec(text);
    if (!match) continue;
    const [, space, dash, key, value] = match;
    const indent = space.length;
    while (stack.at(-1)!.indent >= indent) stack.pop();
    const item: Field = { key: scalar(key), value: scalar(value ?? ''), indent, line, list: !!dash, children: [] };
    stack.at(-1)!.children.push(item);
    stack.push(item);
    if (/^\{.*\}$/.test(item.value)) {
      for (const pair of item.value.slice(1,-1).split(',')) {
        const i = pair.indexOf(':');
        if (i > 0) item.children.push({ ...item, children: [], key: scalar(pair.slice(0,i)), value: scalar(pair.slice(i+1)) });
      }
    }
  }
  return root;
}

function child(parent: Field | undefined, ...keys: string[]) {
  for (const key of keys) parent = parent?.children.find(field => field.key === key);
  return parent;
}

function providers(yaml: string) {
  const root = fields(yaml);
  return child(root.children[0], 'config', 'providers')?.children ?? [];
}

function models(provider: Field | undefined) {
  return (child(provider, 'models')?.children ?? []).map(field => ({
    field, id: field.list ? (field.key === 'id' ? field.value : child(field, 'id')?.value) : field.key,
  }));
}

function credentials(home: string) {
  return fields(readText(join(home, '.credentials.yaml')));
}

export function dshTaskKeyEnv(dshHome: string, provider: string, llmYaml: string): NodeJS.ProcessEnv {
  if (provider === 'deepseek-account') return {};
  const entry = providers(llmYaml).find(p => p.key === provider);
  const ref = child(entry, 'apiKeyEnv')?.value || child(entry, 'apiKey')?.value || '';
  const reference = ref.replace(/^!!js\s+/, '').replace(/^\$\{([^}]+)\}$/, '$1');
  const key = provider === 'deepseek-official' ? 'DEEPSEEK_API_KEY' :
    reference.replace(/^(?:process\.)?env\./, '');
  if (!/^(?:[A-Z][A-Z0-9_]*_)?(?:API_KEY|ACCESS_TOKEN)$/.test(key) || process.env[key]?.trim()) return {};
  const value = child(credentials(dshHome), 'refs', key)?.value;
  return value ? { [key]: value } : {};
}

function ledger(home: string) {
  try { return JSON.parse(readText(join(home, '.dshw-usage.json'))) ?? {}; } catch { return {}; }
}

function recentModels(events: unknown) {
  const ids = new Set<string>();
  if (Array.isArray(events)) for (const event of events.slice().reverse()) {
    if (typeof event?.model === 'string' && event.model.trim()) ids.add(event.model.trim());
    if (ids.size >= 20) break;
  }
  return [...ids];
}

function official(id: string) {
  return dshOfficialProviders.some(provider => provider === id);
}

function modelEntry(id: string, provider: string, field?: Field): DshModelEntry {
  const mapping = child(field, 'reasoningEfforts');
  const declared = dshReasoningEfforts.filter(e => child(mapping, e));
  let efforts: DshReasoningEffort[] = [...dshOfficialEfforts];
  if (mapping?.value === 'false') efforts = [];
  else if (!official(provider) && declared.length)
    efforts = declared.includes('off') ? declared : ['off', ...declared];
  const preferred = child(field, 'defaultReasoningEffort')?.value ?? child(field, 'defaultEffort')?.value;
  return { id, name: child(field, 'name')?.value || id, efforts, reasoningSupported: efforts.length > 0,
    defaultEffort: efforts.find(e => e === preferred) ?? efforts[0] ?? null };
}

export function readDshCatalog(dshHome = resolveDshHome()): DshCatalog {
  const builtin = 'deepseek-official';
  const list: DshProviderCatalog[] = [{ id: builtin, displayName: 'DeepSeek 官方',
    models: ['deepseek-flash', 'deepseek-chat', 'deepseek-reasoner'].map(id => modelEntry(id, builtin)) }];
  for (const entry of providers(readDshProviderBlock(dshHome))) {
    const existing = list.find(p => p.id === entry.key);
    const group: DshProviderCatalog = existing ?? { id: entry.key, displayName:
      child(entry, 'displayName')?.value || child(entry, 'name')?.value || entry.key, models: [] };
    if (!existing) list.push(group);
    for (const { id, field } of models(entry)) {
      if (id && !group.models.some(m => m.id === id)) group.models.push(modelEntry(id, entry.key, field));
    }
  }
  const config = child(fields(patchItem(dshHome, 'agent-default-model')).children[0], 'config');
  const provider = child(config, 'provider')?.value;
  const model = child(config, 'model')?.value;
  const reasoningEffort = child(config, 'reasoningEffort')?.value;
  for (const id of recentModels(ledger(dshHome).events)) {
    if (list.some(p => p.models.some(m => m.id === id))) continue;
    const group = list.find(p => id.startsWith(p.id + '/')) ?? list[0];
    const slug = id.replace(group.id + '/', '');
    if (slug && !group.models.some(m => m.id === slug)) group.models.push(modelEntry(slug, group.id));
  }
  return { dshHome, installed: !!statSync(dshHome, { throwIfNoEntry: false })?.isDirectory(),
    desktopDefault: provider && model ? { provider, model, ...(reasoningEffort && { reasoningEffort }) } : null, providers: list };
}

function completeModel(yaml: string, field: Field, format: string, effort: DshReasoningEffort) {
  const newline = yaml.includes('\r\n') ? '\r\n' : '\n';
  const lines = yaml.split(newline);
  const indent = ' '.repeat(field.children[0]?.indent ?? field.indent + 2);
  const insert: string[] = [];
  function fill(key: string, entries: Record<string, string>) {
    const current = child(field, key);
    const missing = Object.entries(entries).filter(([k]) => !child(current, k)).map(([k,v]) => k + ': ' + v);
    if (!missing.length) return;
    if (current?.value.startsWith('{')) {
      lines[current.line] = lines[current.line].replace(/\s*}/, (current.children.length ? ', ' : '') + missing.join(', ') + '}');
    } else if (current && !current.value) {
      const pad = ' '.repeat(current.children[0]?.indent ?? current.indent + 2);
      lines[current.line] += newline + missing.map(line => pad + line).join(newline);
    } else if (!current) {
      insert.push(indent + key + ':', ...missing.map(line => indent + '  ' + line));
    }
  }
  const levels: Record<string,string> = { off: 'null' };
  if (!child(field, 'reasoningEfforts')) Object.assign(levels, { low: 'low', high: 'high', max: 'max' });
  if (effort !== 'off') levels[effort] = effort;
  fill('reasoningEfforts', levels);
  fill('compat', { supportsDeveloperRole: 'false', thinkingFormat: format });
  lines.splice(field.line + 1, 0, ...insert);
  return lines.join(newline);
}

export function buildDshOverlayYaml({ llmYaml, provider, model, reasoningEffort }: {
  llmYaml: string; provider: string; model: string; reasoningEffort: DshReasoningEffort;
}) {
  if (/[\r\n\0]/.test(provider + model) || !dshReasoningEfforts.includes(reasoningEffort))
    throw new Error('DSH 渠道、模型或推理档位无效');
  const patches: string[] = [];
  let effort: DshReasoningEffort | undefined = reasoningEffort;
  if (official(provider)) {
    if (!dshOfficialEfforts.some(e => e === effort)) throw new Error('DeepSeek 官方仅支持 off、low、high、max');
    for (const suffix of ['api-key', 'account']) {
      patches.push('- id: llm-deepseek' + (suffix === 'account' ? '-account' : ''),
        '  name: "@deepseek-ai/dsh-llm-deepseek-' + suffix + '"', '  config:',
        '    thinking: ' + (effort === 'off' ? 'disabled' : 'enabled'), '    reasoningEffort: ' + effort);
    }
  } else {
    const entry = providers(llmYaml).find(p => p.key === provider);
    const target = models(entry).find(m => m.id === model)?.field;
    if (child(target, 'reasoningEfforts')?.value === 'false') effort = undefined;
    else if (target) {
      const baseUrl = child(entry, 'baseURL')?.value ?? child(entry, 'baseUrl')?.value;
      const hint = [provider, model, baseUrl].join(' ');
      const format = /glm|zhipu|z\.ai/i.test(hint) ? 'zai' : /deepseek/i.test(hint) ? 'deepseek' :
        /dashscope|bailian|aliyun|qwen/i.test(hint) ? 'qwen' : 'qwen-chat-template';
      llmYaml = completeModel(llmYaml, target, format, effort);
    }
  }
  patches.push('- id: agent-default-model', '  name: "@deepseek-ai/dsh-agent-default-model"', '  config:',
    '    provider: ' + JSON.stringify(provider), '    model: ' + JSON.stringify(model));
  if (effort) patches.push('    reasoningEffort: ' + effort);
  return llmYaml + (llmYaml && !llmYaml.endsWith('\n') ? '\n' : '') + patches.join('\n') + '\n';
}

const dayMs = 86400000;
const offset = 8 * 3600000;
const dateId = (ms: number) => new Date(ms).toISOString().slice(0,10);
type Holidays = Record<string, unknown>;
const fixed: Record<number, string[]> = {
  2026: ['01-01:01-03','02-15:02-23','04-04:04-06','05-01:05-05','06-19:06-21','09-25:09-27','10-01:10-07'],
  2027: ['01-01:01-03','02-05:02-13','04-03:04-05','05-01:05-05','06-09','09-15','10-01:10-07'],
};
const inferred = new Map<number, Set<string>>();

function estimateHolidays(year: number) {
  const dates = new Set<string>();
  const add = (start: number, count: number) => {
    for (let i = 0; i < count; i++) dates.add(dateId(start + i * dayMs));
  };
  add(Date.UTC(year,0,1), 1);
  add(Date.UTC(year,4,1), 5);
  add(Date.UTC(year,9,1), 7);
  const y = year % 100;
  add(Date.UTC(year,3, Math.floor(y * 0.2422 + 4.81) - Math.floor(y / 4)), 1);
  const lunar = new Intl.DateTimeFormat('en-u-ca-chinese', { timeZone: 'UTC', month: 'numeric', day: 'numeric' });
  for (let ms = Date.UTC(year,0,20); ms < Date.UTC(year,9,10); ms += dayMs) {
    const parts = lunar.formatToParts(ms);
    const md = ['month','day'].map(type => parts.find(p => p.type === type)?.value).join('/');
    if (md === '1/1') add(ms - dayMs, 8);
    if (md === '5/5' || md === '8/15') add(ms, 1);
  }
  return dates;
}

export function getChineseHolidaySchedule(year: number, customHolidays: Holidays = {}) {
  const dates = new Set<string>();
  function valid(s: unknown): s is string {
    return typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && s.startsWith(year + '-') &&
      Number.isFinite(Date.parse(s)) && dateId(Date.parse(s)) === s;
  }
  function include(entry: unknown) {
    const [from,to] = Array.isArray(entry) && entry.length === 2 ? entry : [entry,entry];
    if (!valid(from) || !valid(to)) return;
    for (let ms = Date.parse(from); ms <= Date.parse(to); ms += dayMs) dates.add(dateId(ms));
  }
  const custom = customHolidays?.[year];
  if (Array.isArray(custom)) custom.forEach(include);
  if (dates.size) return dates;
  if (fixed[year]) {
    for (const range of fixed[year]) {
      const [a,b = a] = range.split(':');
      include([year + '-' + a, year + '-' + b]);
    }
    return dates;
  }
  if (!inferred.has(year)) inferred.set(year, estimateHolidays(year));
  return new Set(inferred.get(year));
}

export function getDeepSeekPricingTier(nowMs = Date.now(), { customHolidays = {} }: { customHolidays?: Holidays } = {}): DeepSeekPricingTier {
  const now = nowMs + offset;
  const today = Math.floor(now / dayMs) * dayMs;
  const schedules = new Map<number, Set<string>>();
  function rest(ms: number) {
    const date = new Date(ms);
    const year = date.getUTCFullYear();
    if (!schedules.has(year)) schedules.set(year, getChineseHolidaySchedule(year, customHolidays));
    if (schedules.get(year)!.has(dateId(ms))) return '法定节假日全天谷价';
    return [0,6].includes(date.getUTCDay()) ? '周末全天谷价' : '';
  }
  const holiday = rest(today);
  const hour = new Date(now).getUTCHours();
  const isPeak = !holiday && ((hour >= 9 && hour < 12) || (hour >= 14 && hour < 18));
  let nextChangeAt: string | null = null;
  for (let day = today; day <= today + 3660 * dayMs; day += dayMs) {
    if (rest(day)) continue;
    const next = [9,12,14,18].map(h => day + h * 3600000).find(ms => ms > now);
    if (next) { nextChangeAt = new Date(next - offset).toISOString(); break; }
  }
  return { tier: isPeak ? 'peak' : 'valley', isPeak, label: isPeak ? '峰价' : '谷价', multiplier: isPeak ? 2 : 1,
    reason: holiday || (isPeak ? '工作日高峰 (09:00-12:00 / 14:00-18:00)' : '工作日非高峰'),
    nextChangeAt, nextTier: isPeak ? 'valley' : 'peak', nextLabel: isPeak ? '谷价' : '峰价' };
}

function amount(value: unknown) {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

type Balance = Pick<DshUsage, 'currency' | 'balance' | 'rechargeBalance' | 'bonusBalance' | 'source' | 'updatedAt'>;
interface UsageOptions { dataDir?: string; fetchImpl?: typeof fetch }
interface Cache { live?: Balance; until: number; warning?: string; pending?: Promise<DshUsage> }
const cache = new Map<string, Cache>();

export function resetDshUsageCooldownForTests() { cache.clear(); }

export function readDshUsage(dshHome = resolveDshHome(), { dataDir }: UsageOptions = {}): DshUsage {
  const data = ledger(dshHome);
  const book = data.accounting?.books?.[data.accounting?.active];
  const balance = amount(data.lastBalance);
  const todayUsage = amount(data.todayUsage);
  let customHolidays;
  try { if (dataDir) customHolidays = JSON.parse(readText(join(dataDir, 'holidays.json'))); } catch { /* use built-ins */ }
  const live = cache.get(dshHome)?.live;
  const available = !!live || balance !== null || todayUsage !== null;
  return { available, source: 'local-ledger', currency: typeof book?.currency === 'string' ? book.currency : 'CNY',
    balance, todayUsage, date: typeof data.date === 'string' ? data.date : null, recentModels: recentModels(data.events),
    pricingTier: getDeepSeekPricingTier(Date.now(), { customHolidays }), warning: available ? null : '暂无 DSH 本地账本',
    ...live };
}

async function fetchBalance(home: string, request: typeof fetch): Promise<Balance | undefined> {
  const root = credentials(home);
  const record = child(root, 'records', 'deepseek-account-platform/default');
  const payload = child(record, 'payload');
  const token = child(payload, 'token')?.value;
  const issuer = child(payload, 'issuer')?.value || child(record, 'issuer')?.value || 'https://platform.deepseek.com';
  async function get(url: string, headers: Record<string,string>) {
    const response = await request(url, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('余额请求失败');
    return response.json();
  }
  if (issuer && token) try {
    const url = new URL(issuer);
    if (/^https:\/\/[^/@?#]+(?:\/|$)/i.test(issuer) && url.protocol === 'https:' && !url.username && !url.password && !/[?#\\\r\n]/.test(issuer)) {
      const json = await get(url.href.replace(/\/+$/, '') + '/api/v0/users/get_user_summary', { 'x-dsh-auth-token': token });
      const data = json?.data?.biz_data ?? json?.data ?? json;
      const wallets = (value: unknown) => Array.isArray(value) ? value : [];
      const normal = wallets(data?.normal_wallets);
      const bonus = wallets(data?.bonus_wallets);
      const all = [...normal, ...bonus];
      const currency = all.find(w => w?.currency)?.currency || 'CNY';
      const values = (items: typeof all) => items.filter(w => !w?.currency || w.currency === currency)
        .map(w => amount(w?.balance ?? w?.bonus_amount ?? w?.amount ?? w));
      const paid = values(normal), gift = values(bonus);
      if (all.length && ![...paid, ...gift].includes(null)) {
        const sum = (items: (number | null)[]) => items.reduce<number>((n,x) => n + (x ?? 0), 0);
        return { source: 'live-account', currency, rechargeBalance: sum(paid), bonusBalance: sum(gift), balance: sum([...paid,...gift]) };
      }
    }
  } catch { /* Try the API key without exposing the server response. */ }
  const key = child(root, 'refs', 'DEEPSEEK_API_KEY')?.value || process.env.DEEPSEEK_API_KEY?.trim();
  if (!key) return;
  const json = await get('https://api.deepseek.com/user/balance', { Authorization: 'Bearer ' + key });
  const info = json?.balance_infos?.[0];
  const balance = amount(info?.total_balance);
  if (balance !== null) return { source: 'live-api', currency: info.currency || 'CNY', balance,
    rechargeBalance: amount(info.topped_up_balance), bonusBalance: amount(info.granted_balance) };
}

export function refreshDshUsage(dshHome = resolveDshHome(), options: UsageOptions = {}): Promise<DshUsage> {
  const state: Cache = cache.get(dshHome) ?? { until: 0 };
  cache.set(dshHome, state);
  if (state.pending) return state.pending;
  if (Date.now() < state.until) return Promise.resolve({ ...readDshUsage(dshHome, options),
    warning: state.warning ?? 'DeepSeek 余额刷新冷却中' });
  state.pending = fetchBalance(dshHome, options.fetchImpl ?? fetch).catch(() => undefined).then(live => {
    state.live = live && { ...live, updatedAt: new Date().toISOString() };
    state.until = Date.now() + (live ? 15000 : 3000);
    state.warning = live ? undefined : 'DeepSeek 实时余额刷新失败，已回退本地账本，请检查登录、密钥或网络。';
    return { ...readDshUsage(dshHome, options), warning: state.warning ?? null };
  }).finally(() => { state.pending = undefined; });
  return state.pending;
}
