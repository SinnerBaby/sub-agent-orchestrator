import { execFile, execFileSync, spawn, type ChildProcess, type ChildProcessWithoutNullStreams, type SpawnOptionsWithoutStdio } from 'node:child_process';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { reasoningEfforts, type CodexQuota, type GlobalCodexConfig, type ModelCatalogEntry, type ModelEffortOption, type QuotaWindow, type ReasoningEffort } from './types.js';

export function resolveCodexHome(explicitHome?: string) {
  return explicitHome || process.env.CODEX_HOME || join(homedir(), '.codex');
}

function validEffort(value: unknown): value is ReasoningEffort {
  return reasoningEfforts.some(level => level === value);
}

function label(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

const fallbackEfforts: ModelEffortOption[] = [
  { effort: 'low', description: '快速处理简单任务' },
  { effort: 'medium', description: '平衡速度和推理深度' },
  { effort: 'high', description: '深入分析复杂任务' },
  { effort: 'xhigh', description: '适用于高难度推理' },
];

export function readModelsCatalog(codexHome?: string): ModelCatalogEntry[] {
  const entries = new Map<string, ModelCatalogEntry>();
  try {
    const cache = JSON.parse(readFileSync(join(resolveCodexHome(codexHome), 'models_cache.json'), 'utf8').replace(/^\uFEFF/, ''));
    const models = Array.isArray(cache) ? cache : cache?.models;
    if (!Array.isArray(models)) return [];
    for (const m of models) {
      const slug = label(m?.slug);
      if (!slug || m.hidden === true || m.visibility === 'hide' || entries.has(slug)) continue;
      const efforts: ModelEffortOption[] = [];
      if (Array.isArray(m.supported_reasoning_levels)) {
        for (const level of m.supported_reasoning_levels) {
          const effort = typeof level === 'string' ? level : level?.effort;
          if (validEffort(effort) && !efforts.some(e => e.effort === effort))
            efforts.push({ effort, description: label(level?.description) || effort });
        }
      }
      if (!efforts.length) efforts.push(...structuredClone(fallbackEfforts));
      const priority = Array.isArray(m.service_tiers) && m.service_tiers.find((tier: { id?: string }) => tier?.id === 'priority');
      const fastTierDescription = label(priority?.description) || label(m.fast_tier_description);
      entries.set(slug, {
        slug, displayName: label(m.display_name) || label(m.displayName) ||
          slug.replace(/^gpt-/i, 'GPT-').replace(/-([a-z])/g, (_, c: string) => ' ' + c.toUpperCase()),
        description: label(m.description), efforts,
        defaultEffort: validEffort(m.default_reasoning_level) ? m.default_reasoning_level :
          efforts.find(e => e.effort === 'medium')?.effort ?? efforts[0].effort,
        supportsFast: Boolean(priority || (Array.isArray(m.additional_speed_tiers) && m.additional_speed_tiers.includes('fast'))),
        ...(fastTierDescription && { fastTierDescription }),
      });
    }
  } catch { return []; }
  return [...entries.values()];
}

type Fields = Record<string, unknown>;
function fields(value: unknown): Fields {
  return value && typeof value === 'object' ? value as Fields : {};
}

function numeric(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function quotaWindow(input: unknown): QuotaWindow | null {
  const w = fields(input);
  const remaining = numeric(w.remaining_percent ?? w.remainingPercent);
  const used = numeric(w.used_percent ?? w.usedPercent) ?? (remaining === null ? null : 100 - remaining);
  if (used === null) return null;
  const usedPercent = Number(Math.min(100, Math.max(0, used)).toFixed(1));
  const remainingPercent = Number((100 - usedPercent).toFixed(1));
  const seconds = numeric(w.window_seconds ?? w.limit_window_seconds ?? w.windowDurationSeconds);
  const windowMinutes = numeric(w.window_minutes ?? w.windowDurationMins ?? w.windowMinutes) ??
    (seconds === null ? null : Math.round(seconds / 60));
  const reset = numeric(w.resets_at ?? w.resetsAt);
  const resetsAt = reset && reset > 1e12 ? Math.floor(reset / 1000) : reset;
  return { usedPercent, remainingPercent, windowMinutes, resetsAt,
    expired: Boolean(resetsAt && resetsAt * 1000 <= Date.now()) };
}

function normalizeQuota(input: unknown, source: CodexQuota['source'], refNowMs: number): CodexQuota | undefined {
  const limits = fields(input);
  const a = quotaWindow(limits.primary);
  const b = quotaWindow(limits.secondary);
  if (!a && !b) return;
  const long = (w: QuotaWindow) => (w.windowMinutes ?? 0) >= 1440 || (w.resetsAt ?? 0) * 1000 - refNowMs > 21600000;
  let fiveHour = a ?? b;
  let weekly: QuotaWindow | null = null;
  if (a && b) {
    const swap = a.windowMinutes && b.windowMinutes && a.windowMinutes !== b.windowMinutes
      ? a.windowMinutes > b.windowMinutes : long(a) && !long(b);
    [fiveHour, weekly] = swap ? [b, a] : [a, b];
  } else if (fiveHour && long(fiveHour)) {
    weekly = fiveHour;
    fiveHour = null;
  }
  return { source, available: true, updatedAt: new Date(refNowMs).toISOString(),
    planType: label(limits.plan_type ?? limits.planType) || null, fiveHour, weekly, warning: null };
}

// Read from the tail so a recent snapshot does not require loading a whole transcript.
function* reverseLines(path: string) {
  const fd = openSync(path, 'r');
  try {
    let end = fstatSync(fd).size;
    const parts: Buffer[] = [];
    while (end > 0) {
      const size = Math.min(end, 65536);
      end -= size;
      const block = Buffer.allocUnsafe(size);
      let right = readSync(fd, block, 0, size, end);
      for (let i = right - 1; i >= 0; i--) {
        if (block[i] !== 10) continue;
        parts.push(block.subarray(i + 1, right));
        yield Buffer.concat(parts.reverse()).toString('utf8');
        parts.length = 0;
        right = i;
      }
      parts.push(block.subarray(0, right));
    }
    yield Buffer.concat(parts.reverse()).toString('utf8').replace(/^\uFEFF/, '');
  } finally { closeSync(fd); }
}

export function readLocalSessionQuota(codexHome?: string): CodexQuota {
  const home = resolveCodexHome(codexHome);
  const files: { path: string; time: number }[] = [];
  function collect(dir: string) {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) collect(path);
      else if (entry.isFile() && /\.jsonl$/i.test(entry.name)) {
        try { files.push({ path, time: statSync(path).mtimeMs }); } catch { /* rotated */ }
      }
    }
  }
  collect(join(home, 'sessions'));
  collect(join(home, 'archived_sessions'));
  for (const { path, time } of files.sort((a, b) => b.time - a.time).slice(0, 15)) {
    try {
      for (const line of reverseLines(path)) {
        if (!/rate_limits|rateLimits/.test(line)) continue;
        let row;
        try { row = JSON.parse(line); } catch { continue; }
        const timestamp = Date.parse(row?.timestamp);
        const queue = [row];
        for (const item of queue) {
          const quota = normalizeQuota(item?.rate_limits ?? item?.rateLimits, 'local-session',
            Number.isFinite(timestamp) ? timestamp : time);
          if (quota) return quota;
          if (item?.payload) queue.push(item.payload);
          if (item?.info) queue.push(item.info);
        }
      }
    } catch { /* Another process may move or lock a transcript. */ }
  }
  return { available: false, source: 'local-session', updatedAt: null, planType: null,
    fiveHour: null, weekly: null, warning: '最近的本地 Codex 会话中没有可用的额度记录。' };
}

function decodeString(raw: string) {
  const triple = raw.startsWith('"""') || raw.startsWith("'''");
  const n = triple ? 3 : 1;
  if (!/^['"]/.test(raw) || raw.length < n * 2 || !raw.endsWith(raw.slice(0, n))) return null;
  let body = raw.slice(n, -n);
  if (triple) body = body.replace(/^\r?\n/, '');
  if (raw[0] === "'") return body;
  return body.replace(/\\(?:U[\da-fA-F]{8}|u[\da-fA-F]{4}|x[\da-fA-F]{2}|[ \t]*\r?\n\s*|.)/g, token => {
    if (token.includes('\n')) return '';
    if (token === '\\e') return '\x1b';
    if (/^\\[Uux]/.test(token)) return String.fromCodePoint(parseInt(token.slice(2), 16));
    return JSON.parse('"' + token + '"');
  });
}

// Track logical values, including arrays and quoted '#' or '[' inside multiline text.
function configLayout(text: string) {
  const keys = new Map<string, { start: number; end: number; value: string | null }>();
  let pos = text.startsWith('\uFEFF') ? 1 : 0;
  while (pos < text.length) {
    const startLine = pos;
    while (/[ \t]/.test(text.charAt(pos))) pos++;
    if (text[pos] === '[') return { keys, insert: startLine };
    let quote = '', depth = 0, equals = -1, end = pos;
    for (; pos < text.length; pos++) {
      const c = text[pos];
      if (quote) {
        if (c === '\\' && quote[0] === '"') pos++;
        else if (text.startsWith(quote, pos)) {
          pos += quote.length - 1;
          if (quote.length === 3) while (text[pos + 1] === c) pos++;
          quote = '';
        } else if (c === '\n' && quote.length === 1) throw new Error('配置字符串未闭合');
      } else if (c === '#') {
        const newline = text.indexOf('\n', pos);
        pos = newline < 0 ? text.length : newline;
        if (!depth) break;
        continue;
      } else if (c === '\n' && !depth) break;
      else if (c === '"' || c === "'") {
        quote = text.startsWith(c.repeat(3), pos) ? c.repeat(3) : c;
        pos += quote.length - 1;
      } else if (c === '[' || c === '{') depth++;
      else if (c === ']' || c === '}') depth--;
      else if (c === '=' && equals < 0) equals = pos;
      if (!/\s/.test(c)) end = pos + 1;
    }
    if (quote || depth) throw new Error('配置文件中有未闭合的字符串或括号');
    if (equals >= 0) {
      const raw = text.slice(startLine, equals).trim();
      const key = decodeString(raw) ?? raw;
      if (['model', 'model_reasoning_effort', 'service_tier'].includes(key)) {
        const value = text.slice(equals + 1, end).trimStart();
        keys.set(key, { start: end - value.length, end, value: decodeString(value) });
      }
    }
    pos++;
  }
  return { keys, insert: text.length };
}

export function readGlobalCodexConfig(codexHome?: string): Omit<GlobalCodexConfig, 'inSync'> {
  const path = join(resolveCodexHome(codexHome), 'config.toml');
  const exists = existsSync(path);
  try {
    const { keys } = configLayout(readFileSync(path, 'utf8'));
    const serviceTier = keys.get('service_tier')?.value ?? null;
    return { path, exists, model: keys.get('model')?.value ?? null,
      reasoningEffort: keys.get('model_reasoning_effort')?.value ?? null, serviceTier,
      fastMode: serviceTier === 'priority' || serviceTier === 'fast' };
  } catch {
    return { path, exists, model: null, reasoningEffort: null, serviceTier: null, fastMode: false };
  }
}

function replaceFile(path: string, content: string) {
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, content, { mode: 0o600, flag: 'wx' });
    renameSync(temp, path);
  }
  finally { rmSync(temp, { force: true }); }
}

export function syncGlobalCodexConfig(codexHome: string | undefined,
  { model, effort, fastMode }: { model: string; effort: ReasoningEffort; fastMode?: boolean }) {
  if (typeof model !== 'string' || !model.trim() || /[\r\n\0]/.test(model)) throw new Error('请指定有效的模型名称');
  if (!validEffort(effort)) throw new Error('无效的推理强度');
  const home = resolveCodexHome(codexHome);
  const path = join(home, 'config.toml');
  const backupPath = existsSync(path) ? path + '.sub-agent-orchestrator.bak' : null;
  const text = backupPath ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path)) : '';
  const { keys, insert } = configLayout(text);
  const newline = text.match(/\r?\n/)?.[0] ?? '\n';
  const updates = { model: model.trim(), model_reasoning_effort: effort,
    ...(fastMode !== undefined && { service_tier: fastMode ? 'priority' : 'default' }) };
  const edits: { start: number; end: number; value: string }[] = [];
  const added: string[] = [];
  for (const [key, raw] of Object.entries(updates)) {
    const span = keys.get(key);
    const value = JSON.stringify(raw).replace(/\x7f/g, '\\u007f');
    if (span) edits.push({ ...span, value });
    else added.push(key + ' = ' + value);
  }
  let output = text.slice(0, insert);
  for (const { start, end, value } of edits.sort((a, b) => b.start - a.start))
    output = output.slice(0, start) + value + output.slice(end);
  if (added.length) {
    if (output && output !== '\uFEFF' && !output.endsWith('\n')) output += newline;
    output += added.join(newline) + newline;
  }
  mkdirSync(home, { recursive: true });
  if (backupPath) replaceFile(backupPath, text);
  replaceFile(path, output + text.slice(insert));
  return { path, backupPath };
}

const hidden = { encoding: 'utf8', timeout: 2000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] } as const;
function query(command: string, args: string[]) {
  return execFileSync(command, args, { ...hidden, stdio: [...hidden.stdio] });
}

export function resolveWindowsProxyEnv(baseEnv: NodeJS.ProcessEnv, platform = process.platform, run = query) {
  const env = { ...baseEnv };
  if (platform !== 'win32' || Object.keys(env).some(k => /^(http|https|all)_proxy$/i.test(k) && env[k])) return env;
  try {
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
    const read = (name: string) => run('reg.exe', ['query', key, '/v', name]);
    if (!/ProxyEnable\s+REG_DWORD\s+(?:0x0*1|1)\b/i.test(read('ProxyEnable'))) return env;
    const raw = read('ProxyServer').match(/ProxyServer\s+REG_SZ[ \t]+([^\r\n]+)/i)?.[1].trim();
    if (!raw) return env;
    const map = new Map<string, string>();
    for (const part of raw.split(';')) {
      const match = part.trim().match(/^(?:(http|https|socks)\s*=\s*)?([^\s=]+)$/i);
      if (!match) continue;
      const protocol = match[1]?.toLowerCase() ?? 'all';
      const address = match[2];
      const url = /^[a-z0-9]+:\/\//i.test(address) ? address : (protocol === 'socks' ? 'socks5://' : 'http://') + address;
      if (new URL(url).hostname) map.set(protocol, url);
    }
    const fallback = map.get('all') || map.get('http') || map.get('https') || map.get('socks');
    if (!fallback) return env;
    env.HTTP_PROXY = map.get('http') || fallback;
    env.HTTPS_PROXY = map.get('https') || fallback;
    if (!env.NO_PROXY && !env.no_proxy) env.NO_PROXY = 'localhost,127.0.0.1,::1';
  } catch { /* Registry is optional. */ }
  return env;
}

function where(name: string) {
  try { return query('where.exe', [name]).trim().split(/\r?\n/).filter(Boolean); }
  catch { return []; }
}

let storeExe: string | null | undefined;
function storeCodex() {
  if (storeExe !== undefined) return storeExe;
  storeExe = null;
  try {
    const location = query('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "(Get-AppxPackage -Name 'OpenAI.Codex' -ErrorAction SilentlyContinue | Sort-Object Version -Descending | Select-Object -First 1).InstallLocation"]).trim();
    const path = join(location, 'app', 'resources', 'codex.exe');
    if (location && existsSync(path)) storeExe = path;
  } catch { /* No Store installation. */ }
  return storeExe;
}

function wrapper(path: string, allowCmd: boolean) {
  const js = join(dirname(path), 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  if (existsSync(js)) return { command: process.execPath, prefixArgs: [js] };
  if (allowCmd) return { command: 'cmd.exe', prefixArgs: ['/d', '/v:off', '/s', '/c', path] };
}

export function resolveCodexSpawn() {
  const bin = process.env.CODEX_BIN?.trim();
  if (bin) {
    if (/\.[cm]?js$/i.test(bin)) return { command: process.execPath, prefixArgs: [bin] };
    if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin)) return wrapper(bin, true)!;
    return { command: bin, prefixArgs: [] as string[] };
  }
  if (process.platform !== 'win32') return { command: 'codex', prefixArgs: [] as string[] };
  const wrappers = where('codex.cmd');
  for (const path of wrappers) {
    const spec = wrapper(path, false);
    if (spec) return spec;
  }
  const exe = where('codex.exe')[0] || storeCodex();
  if (exe) return { command: exe, prefixArgs: [] as string[] };
  const npm = process.env.APPDATA && join(process.env.APPDATA, 'npm', 'codex.cmd');
  if (npm && existsSync(npm)) return wrapper(npm, true)!;
  if (wrappers.length) return wrapper(wrappers[0], true)!;
  return { command: 'codex.exe', prefixArgs: [] as string[] };
}

export function invocation(args: string[]) {
  const { command, prefixArgs } = resolveCodexSpawn();
  if (basename(command).toLowerCase() !== 'cmd.exe')
    return { command, args: [...prefixArgs, ...args], windowsVerbatimArguments: false };
  const words = [prefixArgs.pop()!, ...args];
  const line = words.map(word => {
    if (word === 'service_tier="priority"') return '"service_tier=\"\"priority\"\""';
    if (/["%!\r\n&|<>^]/.test(word)) throw new Error('cmd.exe 不支持此参数中的特殊字符');
    return '"' + word + '"';
  }).join(' ');
  return { command, args: [...prefixArgs, '"' + line + '"'], windowsVerbatimArguments: true };
}

export function resolveCodexAppServerSpawn() {
  return invocation(['app-server']);
}

export async function killTree(child: ChildProcess) {
  const pid = child.pid;
  if (child.exitCode != null || child.signalCode != null) return;
  if (!pid) { child.kill?.(); return; }
  if (process.platform === 'win32') {
    await new Promise<void>(resolve => {
      execFile('taskkill.exe', ['/T', '/F', '/PID', String(pid)], { windowsHide: true, timeout: 5000 },
        error => {
          if (error) child.kill();
          resolve();
        });
    });
  } else {
    try { process.kill(-pid, 'SIGKILL'); } catch { child.kill(); }
  }
}

type Start = (command: string, args: string[], options: SpawnOptionsWithoutStdio) => ChildProcessWithoutNullStreams;
function liveQuota(home: string, start: Start) {
  const spec = resolveCodexAppServerSpawn();
  const child = start(spec.command, spec.args, { windowsHide: true, detached: process.platform !== 'win32',
    windowsVerbatimArguments: spec.windowsVerbatimArguments, env: { ...resolveWindowsProxyEnv(process.env), CODEX_HOME: home } });
  return new Promise<CodexQuota>((resolve, reject) => {
    let done = false, initialized = false;
    let readId = 2;
    let retry: NodeJS.Timeout | undefined;
    const lines = createInterface({ input: child.stdout });
    const timeout = setTimeout(() => finish(new Error('额度请求超时（15s）')), 15000);
    function finish(result: Error | CodexQuota) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      clearTimeout(retry);
      lines.close();
      void killTree(child).then(() => {
        if (result instanceof Error) reject(result);
        else resolve(result);
      }, reject);
    }
    function send(method: string, id?: number, params?: object) {
      if (done) return;
      try { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); }
      catch { finish(new Error('无法写入 Codex 请求')); }
    }
    const read = () => send('account/rateLimits/read', readId, {});
    child.on('error', finish);
    child.stdin.on('error', finish);
    lines.on('error', finish);
    child.stderr.on('error', finish);
    child.stderr.resume();
    child.once('close', () => finish(new Error('Codex 服务提前退出')));
    lines.on('line', line => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (done || msg?.id !== (initialized ? readId : 1)) return;
      if (msg.error) {
        const detail = String(msg.error.message ?? msg.error);
        if (initialized && readId === 2 && /network|temporar|timeout|timed out|connect|econn|fetch|transport|sending request|dns|5\d\d|网络/i.test(detail)) {
          readId += 1;
          retry = setTimeout(read, 600);
        } else finish(new Error('Codex RPC 错误：' + detail.slice(0, 250)));
      } else if (!initialized) {
        initialized = true;
        send('notifications/initialized');
        read();
      } else {
        const raw = msg.result?.rateLimits || msg.result?.rate_limits || msg.result;
        finish(normalizeQuota(raw, 'live-rpc', Date.now()) ?? new Error('返回数据缺少有效额度窗口'));
      }
    });
    send('initialize', 1, { clientInfo: { name: 'sub-agent-orchestrator', version: '0.1.0' }, capabilities: {} });
  });
}

const cooldown = new Map<string, number>();
const pending = new Map<string, Promise<CodexQuota>>();
const liveCache = new Map<string, CodexQuota>();
export function resetQuotaCooldownForTests() {
  cooldown.clear();
  liveCache.clear();
}

function freshestQuota(home: string): CodexQuota {
  const local = readLocalSessionQuota(home);
  const live = liveCache.get(home);
  if (live?.available && (!local.available || Date.parse(live.updatedAt ?? '') >= Date.parse(local.updatedAt ?? ''))) {
    const now = Date.now();
    const refresh = (w: QuotaWindow | null) => w && {
      ...w, expired: Boolean(w.resetsAt && w.resetsAt * 1000 <= now),
    };
    return { ...live, fiveHour: refresh(live.fiveHour), weekly: refresh(live.weekly) };
  }
  return local;
}

export async function readCodexQuota(codexHome?: string, opts: { refreshLive?: boolean; spawnOverride?: Start } = {}): Promise<CodexQuota> {
  const home = resolveCodexHome(codexHome);
  if (!opts.refreshLive) return freshestQuota(home);
  const current = pending.get(home);
  if (current) return current;
  const remaining = Math.ceil(((cooldown.get(home) ?? 0) - Date.now()) / 1000);
  if (remaining > 0) return { ...freshestQuota(home), warning: '刷新冷却中，请在 ' + remaining + ' 秒后重试。' };
  const request = Promise.resolve().then(() => liveQuota(home, opts.spawnOverride ?? spawn)).then(quota => {
    cooldown.set(home, Date.now() + 20000);
    liveCache.set(home, structuredClone(quota));
    return quota;
  }).catch(error => {
    cooldown.set(home, Date.now() + 3000);
    return { ...readLocalSessionQuota(home), warning: '实时额度刷新失败，已回退到本地记录：' + String(error) };
  }).finally(() => pending.delete(home));
  pending.set(home, request);
  return request;
}
