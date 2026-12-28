import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function readCache(file) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch { /* Optional cache. */ }
  return {};
}

function save(file, data) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

function transcriptTitle(path) {
  if (!path) return;
  try {
    const fd = openSync(path, 'r');
    const buffer = Buffer.alloc(16 * 1024);
    let size;
    try { size = readSync(fd, buffer, 0, buffer.length, 0); }
    finally { closeSync(fd); }
    for (const line of buffer.toString('utf8', 0, size).split('\n')) {
      let entry;
      try { entry = JSON.parse(line.trim()); } catch { continue; }
      if (entry?.type !== 'USER_INPUT' && entry?.stepType !== 'USER_INPUT') continue;
      const content = entry.content ?? entry.text ?? entry.userInput?.text ?? entry.userInput;
      if (typeof content !== 'string') return;
      return summarize(content.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/)?.[1]);
    }
  } catch { /* Transcript may not exist yet. */ }
}

function summarize(value) {
  if (typeof value !== 'string') return;
  return Array.from(value.trim().replace(/\s+/g, ' ')).slice(0, 28).join('');
}

function appDataDirs({ dataDir, artifactDirectoryPath, transcriptPath }) {
  const override = process.env.ANTIGRAVITY_APP_DATA_DIR;
  if (override !== undefined) return override ? [resolve(override)] : [];

  const dirs = new Set();
  if (artifactDirectoryPath) {
    const parent = dirname(resolve(artifactDirectoryPath));
    if (basename(parent).toLowerCase() === 'brain') dirs.add(dirname(parent));
  }
  if (transcriptPath) {
    for (let dir = dirname(resolve(transcriptPath)); dir !== dirname(dir); dir = dirname(dir)) {
      if (basename(dir).toLowerCase() === 'brain') {
        dirs.add(dirname(dir));
        break;
      }
    }
  }
  const parent = dirname(resolve(dataDir));
  if (basename(parent).toLowerCase() === 'plugin_data') dirs.add(dirname(parent));
  dirs.add(join(homedir(), '.gemini', 'antigravity'));
  return dirs;
}

const escapes = { a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v',
  '?': '?', '"': '"', "'": "'", '\\': '\\' };

function decodeTitle(parts) {
  // Byte escapes can split a UTF-8 character across adjacent literals.
  const bytes = [];
  for (const part of parts) {
    for (const [token] of part.matchAll(/[^\\]+|\\(?:x[\da-fA-F]{2}|[0-7]{1,3}|u[\da-fA-F]{4}|U[\da-fA-F]{8}|.)/gs)) {
      if (token[0] !== '\\') bytes.push(...Buffer.from(token));
      else if (token[1] === 'x') bytes.push(parseInt(token.slice(2), 16));
      else if (/[0-7]/.test(token[1])) bytes.push(parseInt(token.slice(1), 8));
      else if (token.length > 2) bytes.push(...Buffer.from(String.fromCodePoint(parseInt(token.slice(2), 16))));
      else if (Object.hasOwn(escapes, token[1])) bytes.push(escapes[token[1]].charCodeAt(0));
      else return;
    }
  }
  return Buffer.from(bytes).toString('utf8').trim() || undefined;
}

function parseAnnotation(text) {
  const tokens = text.match(/#[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[\w.]+|\S/g) ?? [];
  const fields = tokens.filter(token => !token.startsWith('#'));
  let depth = 0;
  let title, viewedAtMs, timestamp;
  for (let i = 0; i < fields.length; i++) {
    const token = fields[i];
    if (token === '{' || token === '<' || token === '[') depth++;
    else if (token === '}' || token === '>' || token === ']') {
      if (--depth === 0 && timestamp) {
        const { seconds, nanos } = timestamp;
        const ms = seconds * 1000 + Math.floor(nanos / 1e6);
        if (token === '}' && seconds > 0 && nanos >= 0 && nanos < 1e9 && ms <= 8.64e15) viewedAtMs = ms;
        timestamp = undefined;
      }
    } else if (token === '"' || token === "'") break; // Incomplete literal at the read limit.
    else if (depth === 0 && token === 'last_user_view_time') {
      const start = fields[i + 1] === ':' ? i + 2 : i + 1;
      if (fields[start] === '{') timestamp = { seconds: NaN, nanos: 0 };
    } else if (depth === 1 && timestamp && (token === 'seconds' || token === 'nanos')) {
      const value = fields[i + 2];
      timestamp[token] = fields[i + 1] === ':' && /^\d+$/.test(value) ? Number(value) : NaN;
    } else if (depth === 0 && token === 'title' && fields[i + 1] === ':' && !title) {
      const parts = [];
      for (let j = i + 2; j < fields.length && /^["']/.test(fields[j]); j++) {
        if (fields[j].length < 2) return { viewedAtMs };
        parts.push(fields[j].slice(1, -1));
      }
      try { title = decodeTitle(parts); } catch { /* Invalid Unicode escape. */ }
    }
  }
  return { title, viewedAtMs };
}

const conversationName = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const annotationCache = new Map();

function readAnnotation(file) {
  try {
    const stat = statSync(file, { bigint: true });
    if (!stat.isFile()) return;
    const key = [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
    const cached = annotationCache.get(file);
    if (cached?.key === key) return cached;
    const buffer = Buffer.alloc(8192);
    const fd = openSync(file, 'r');
    let size;
    try { size = readSync(fd, buffer, 0, buffer.length, 0); }
    finally { closeSync(fd); }
    const entry = { key, ...parseAnnotation(buffer.toString('utf8', 0, size)) };
    annotationCache.set(file, entry);
    return entry;
  } catch { annotationCache.delete(file); }
}

export function annotationTitle(conversationId, context) {
  if (typeof conversationId !== 'string' || !conversationName.test(conversationId)) return;
  for (const dir of appDataDirs(context)) {
    const title = readAnnotation(join(dir, 'annotations', conversationId + '.pbtxt'))?.title;
    if (title) return title;
  }
}

export function recentViewedConversation(context) {
  const seen = new Set();
  let latest;
  for (const dir of appDataDirs(context)) {
    const folder = join(dir, 'annotations');
    let names;
    try { names = readdirSync(folder); } catch { continue; }
    for (const name of names) {
      if (!name.endsWith('.pbtxt')) continue;
      const conversationId = name.slice(0, -6);
      if (!conversationName.test(conversationId)) continue;
      const file = join(folder, name);
      const entry = readAnnotation(file);
      if (!entry) continue;
      seen.add(file);
      if (entry.viewedAtMs > (latest?.viewedAtMs ?? 0)) {
        latest = { conversationId, conversationTitle: entry.title, viewedAtMs: entry.viewedAtMs };
      }
    }
  }
  for (const file of annotationCache.keys()) if (!seen.has(file)) annotationCache.delete(file);
  if (latest) return { ...latest, updatedAt: new Date(latest.viewedAtMs).toISOString() };
}

async function serviceTitle(conversationId) {
  const { ANTIGRAVITY_LS_ADDRESS: address, ANTIGRAVITY_CSRF_TOKEN: token } = process.env;
  if (!address) return;
  try {
    const response = await fetch('http://' + address + '/product.v1.ConversationService/GetConversation', {
      method: 'POST', signal: AbortSignal.timeout(800), redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1',
        ...(token && { 'x-antigravity-csrf-token': token }) },
      body: JSON.stringify({ conversationId }),
    });
    if (!response.ok) return;
    const data = await response.json();
    const conv = data.conversation ?? data;
    return { title: conv?.annotations?.title?.trim(), summary: conv?.state?.summary?.trim() };
  } catch { /* Continue offline. */ }
}

async function track({ hookEventName, invocationNum, conversationId, cwd, workspacePaths,
  artifactDirectoryPath, transcriptPath, lastUserInput }) {
  const guard = hookEventName === 'PreToolUse';
  if (!guard && hookEventName !== 'SessionStart' && !(hookEventName === 'PreInvocation' && invocationNum === 0)) return;
  if (typeof conversationId !== 'string' || !conversationId.trim()) return;

  const dataDir = [process.env.PLUGIN_DATA, process.env.SUB_AGENT_ORCHESTRATOR_DATA_DIR, process.env.CODEX_ORCHESTRATOR_DATA_DIR]
    .find(value => value?.trim()) || fileURLToPath(new URL('../.local-data', import.meta.url));
  const workspaceDir = cwd?.trim() ? cwd : workspacePaths?.[0] ?? '';
  const file = join(dataDir, 'last-active-context.json');
  const titlesFile = join(dataDir, 'conversation-titles.json');
  const live = guard ? undefined : await serviceTitle(conversationId);
  const previous = readCache(file);
  const same = previous.conversationId === conversationId;
  if (same) {
    artifactDirectoryPath ||= previous.artifactDirectoryPath;
    transcriptPath ||= previous.transcriptPath;
  }
  const titles = readCache(titlesFile);
  const cached = typeof titles[conversationId] === 'string' && titles[conversationId].trim();
  const conversationTitle = live?.title || annotationTitle(conversationId, { dataDir, artifactDirectoryPath, transcriptPath })
    || live?.summary || cached || (same && previous.conversationTitle)
    || transcriptTitle(transcriptPath)
    || (artifactDirectoryPath && transcriptTitle(join(artifactDirectoryPath, '.system_generated/logs/transcript.jsonl')))
    || summarize(lastUserInput) || undefined;

  mkdirSync(dataDir, { recursive: true });
  if (conversationTitle && titles[conversationId] !== conversationTitle) {
    try { save(titlesFile, { ...titles, [conversationId]: conversationTitle }); } catch { /* Still track context. */ }
  }
  const context = { conversationId, workspaceDir, artifactDirectoryPath, transcriptPath, conversationTitle };
  if (Object.entries(context).every(([key, value]) => previous[key] === value)) return;
  save(file, { ...context, updatedAt: new Date().toISOString() });
}

function entryPath(path) {
  return process.platform === 'win32' ? path.toLowerCase() : path;
}

if (process.argv[1] && entryPath(resolve(process.argv[1])) === entryPath(fileURLToPath(import.meta.url))) {
  try {
    await track(JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, '')));
  } catch { /* Context tracking must never block the host. */ }
  process.stdout.write('{}');
}
