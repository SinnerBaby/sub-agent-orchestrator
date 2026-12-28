import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, openSync, readSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readGlobalCodexConfig } from './codex-meta.js';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { accentThemes, bannerFitModes, dshReasoningEfforts, executionEngines, offPeakPresets } from './types.js';
import type { ConversationSession, GlobalSettings, HeroBannerConfig, RuntimeSettings } from './types.js';

const here = dirname(fileURLToPath(import.meta.url));
export const pluginRoot = resolve(here, here.endsWith(join('dist', 'server')) ? '../..' : '..');

export function resolveDataDir() {
  const arg = process.argv.slice(2).find(a => a.startsWith('--data-dir='));
  return resolve([arg?.slice('--data-dir='.length), process.env.PLUGIN_DATA,
    process.env.SUB_AGENT_ORCHESTRATOR_DATA_DIR, process.env.CODEX_ORCHESTRATOR_DATA_DIR].find(s => s?.trim()) || join(pluginRoot, '.local-data'));
}

export const MAX_HERO_BANNER_DATA_URL_LENGTH = 3 * 1024 * 1024;
type BannerImage = { dataUrl: string; updatedAt: string };
type SettingsPatch = Partial<Omit<GlobalSettings, 'heroBanner'>> & { heroBanner?: Partial<HeroBannerConfig> };

const defaults: GlobalSettings = {
  heroBanner: { hasImage: false, fitMode: 'cover-center', zoom: 100, positionX: 50, positionY: 50, updatedAt: null },
  fastMode: false, disableNodeRepl: false, idleTimeoutSec: 300, maxTotalTimeoutSec: 1800,
  defaultEngine: 'codex', dshBinaryPath: '', dshDefaultModel: 'deepseek-flash',
  dshDefaultProvider: 'deepseek-official', dshDefaultEffort: 'off', dshMaxThinkingSec: 60,
  dshModelPresets: ['deepseek-chat', 'deepseek-reasoner', 'qwen3-coder-plus', 'qwen-max'],
  accentTheme: 'indigo', allowBrowserSubagent: false,
  offPeak: { preset: 'deepseek-official', customStart: '22:00', customEnd: '08:00' },
  defaultModel: '', defaultEffort: 'medium', defaultSandbox: 'workspace-write',
  defaultAllowFrontendEdits: false,
  autoResume: true, skipGitRepoCheck: true, strictReadOnly: true,
  modelPresets: ['gpt-6.3-astra', 'gpt-5.4', 'gpt-5.3-codex', 'o3'],
  readOnlyAllowlist: ['git status', 'git diff', 'git log', 'git show', 'Get-ChildItem'],
  frontendExtensions: ['.tsx', '.jsx', '.vue', '.svelte', '.html', '.css', '.scss', '.sass', '.less', '.svg'],
  frontendDirectories: ['ui', 'frontend', 'client', 'web', 'src/components', 'src/pages', 'src/views', 'src/styles', 'public'],
};

function normalizeFrontendExtensions(list: unknown) {
  if (!Array.isArray(list)) return [...defaults.frontendExtensions];
  const extensions = new Set<string>();
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const value = item.trim().toLowerCase();
    const ext = value.startsWith('.') ? value : '.' + value;
    if (/^\.[a-z0-9][a-z0-9._-]{0,15}$/.test(ext)) extensions.add(ext);
  }
  return [...extensions];
}

function normalizeFrontendDirectories(list: unknown) {
  if (!Array.isArray(list)) return [...defaults.frontendDirectories];
  const directories = new Set<string>();
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const dir = item.trim().replace(/[\\/]+/g, '/').replace(/^\/|\/$/g, '');
    if (!dir || dir === '.' || dir.split('/').includes('..') || /[:*?\p{Cc}]/u.test(item)) continue;
    directories.add(dir);
  }
  return [...directories];
}

function runtimeSettings(input: Partial<RuntimeSettings>, fallback = defaults): RuntimeSettings {
  const seconds = (value: number | undefined, min: number, max: number, base: number) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.trunc(value))) : base;
  const idleTimeoutSec = seconds(input.idleTimeoutSec, 30, 1800, fallback.idleTimeoutSec);
  return {
    fastMode: typeof input.fastMode === 'boolean' ? input.fastMode : fallback.fastMode,
    disableNodeRepl: typeof input.disableNodeRepl === 'boolean' ? input.disableNodeRepl : fallback.disableNodeRepl,
    idleTimeoutSec,
    maxTotalTimeoutSec: Math.max(idleTimeoutSec, seconds(input.maxTotalTimeoutSec, 60, 7200, fallback.maxTotalTimeoutSec)),
  };
}

function cleanString(value: unknown, fallback: string) {
  return typeof value === 'string' && !/[\r\n\0]/.test(value) ? value.trim() : fallback;
}

function thinkingLimit(value: number, fallback: number) {
  return value === 0 || (Number.isInteger(value) && value >= 15 && value <= 600) ? value : fallback;
}

function normalizeSession(session: ConversationSession, settings: GlobalSettings) {
  session.allowFrontendEdits = session.allowFrontendEdits === true;
  session.engine = executionEngines.includes(session.engine) ? session.engine : settings.defaultEngine;
  session.dshModel = cleanString(session.dshModel, '') || settings.dshDefaultModel;
  session.dshProvider = cleanString(session.dshProvider, '') || settings.dshDefaultProvider;
  session.dshEffort = dshReasoningEfforts.includes(session.dshEffort) ? session.dshEffort : settings.dshDefaultEffort;
  session.dshMaxThinkingSec = thinkingLimit(session.dshMaxThinkingSec, settings.dshMaxThinkingSec);
  return Object.assign(session, runtimeSettings(session, settings));
}

function clock(value: unknown, fallback: string) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback;
}

function validateBannerImage(dataUrl: string) {
  if (typeof dataUrl !== 'string' || dataUrl.length > MAX_HERO_BANNER_DATA_URL_LENGTH) {
    throw new Error('横幅图片 data URL 必须是长度不超过 3145728 的字符串');
  }
  if (!/^data:image\/(png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) {
    throw new Error('横幅图片仅支持 PNG、JPEG、WebP、GIF 或 AVIF 的非空 Base64 data URL');
  }
  const body = dataUrl.slice(dataUrl.indexOf(',') + 1);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body) || body.length % 4 === 1 ||
      (body.endsWith('=') && body.length % 4 !== 0) || !Buffer.from(body, 'base64').length) {
    throw new Error('横幅图片 Base64 数据无效或为空');
  }
}

function normalizePosition(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(100, Math.trunc(value))) : fallback;
}

function normalizeHeroBanner(input: HeroBannerConfig, fallback: HeroBannerConfig, hasImageOnDisk: boolean): HeroBannerConfig {
  const fitMode = bannerFitModes.includes(input.fitMode) ? input.fitMode : fallback.fitMode;
  let fallbackY = fallback.positionY;
  if (input.positionY === undefined && fallback === defaults.heroBanner) {
    if (fitMode === 'cover-top') fallbackY = 0;
    if (fitMode === 'cover-bottom') fallbackY = 100;
  }
  return {
    hasImage: hasImageOnDisk,
    fitMode,
    zoom: Number.isFinite(input.zoom) ? Math.max(100, Math.min(200, Math.trunc(input.zoom))) : fallback.zoom,
    positionX: normalizePosition(input.positionX, fallback.positionX),
    positionY: normalizePosition(input.positionY, fallbackY),
    updatedAt: hasImageOnDisk ? cleanString(input.updatedAt, '') || fallback.updatedAt : null,
  };
}

function normalizeSettings(settings: GlobalSettings, image: BannerImage | null, fallback = defaults): GlobalSettings {
  return {
    ...settings, ...runtimeSettings(settings),
    heroBanner: normalizeHeroBanner({ ...settings.heroBanner, updatedAt: image?.updatedAt ?? null }, fallback.heroBanner, !!image),
    defaultEngine: executionEngines.includes(settings.defaultEngine) ? settings.defaultEngine : defaults.defaultEngine,
    accentTheme: accentThemes.includes(settings.accentTheme) ? settings.accentTheme : defaults.accentTheme,
    allowBrowserSubagent: settings.allowBrowserSubagent === true,
    defaultAllowFrontendEdits: settings.defaultAllowFrontendEdits === true,
    dshBinaryPath: cleanString(settings.dshBinaryPath, fallback.dshBinaryPath),
    dshDefaultModel: cleanString(settings.dshDefaultModel, '') || fallback.dshDefaultModel,
    dshDefaultProvider: cleanString(settings.dshDefaultProvider, '') || fallback.dshDefaultProvider,
    dshDefaultEffort: dshReasoningEfforts.includes(settings.dshDefaultEffort) ? settings.dshDefaultEffort : fallback.dshDefaultEffort,
    dshMaxThinkingSec: thinkingLimit(settings.dshMaxThinkingSec, fallback.dshMaxThinkingSec),
    dshModelPresets: Array.isArray(settings.dshModelPresets)
      ? [...new Set(settings.dshModelPresets.filter(v => typeof v === 'string' && !/\p{Cc}/u.test(v))
        .map(v => v.trim()).filter(Boolean))] : [...defaults.dshModelPresets],
    offPeak: {
      preset: offPeakPresets.includes(settings.offPeak?.preset) ? settings.offPeak.preset : defaults.offPeak.preset,
      customStart: clock(settings.offPeak?.customStart, defaults.offPeak.customStart),
      customEnd: clock(settings.offPeak?.customEnd, defaults.offPeak.customEnd),
    },
    frontendExtensions: normalizeFrontendExtensions(settings.frontendExtensions),
    frontendDirectories: normalizeFrontendDirectories(settings.frontendDirectories),
  };
}

export async function readLocalCodexDefaults(codexHome?: string) {
  const { model, reasoningEffort } = readGlobalCodexConfig(codexHome);
  return {
    ...(model && { localDefaultModel: model }),
    ...(reasoningEffort && { localDefaultEffort: reasoningEffort }),
  };
}

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw new Error('无法读取 JSON 文件 ' + file);
  }
}

function saveJson(file: string, data: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify(data), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

type Context = {
  conversationId?: string;
  workspaceDir?: string;
  conversationTitle?: string;
  artifactDirectoryPath?: string;
  transcriptPath?: string;
};

type TitlePaths = Pick<Context, 'transcriptPath' | 'artifactDirectoryPath'>;
const { annotationTitle, recentViewedConversation }: {
  annotationTitle(id: string, context: TitlePaths & { dataDir: string }): string | undefined;
  recentViewedConversation(context: TitlePaths & { dataDir: string }): {
    conversationId: string; conversationTitle?: string; viewedAtMs: number; updatedAt: string;
  } | undefined;
} = await import(pathToFileURL(join(pluginRoot, 'hooks/track-context.mjs')).href);

function transcriptTitle(path?: string) {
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

function summarize(value: unknown) {
  if (typeof value !== 'string') return;
  return Array.from(value.trim().replace(/\s+/g, ' ')).slice(0, 28).join('');
}

export class SessionStore {
  constructor(readonly dataDir = resolveDataDir()) {}

  private bannerCache?: { key: string; image: BannerImage | null };

  private readBanner(): BannerImage | null {
    const file = join(this.dataDir, 'hero-banner.json');
    if (!existsSync(file)) {
      this.bannerCache = undefined;
      return null;
    }
    try {
      const stat = statSync(file, { bigint: true });
      if (!stat.isFile()) return null;
      // Revalidate only when the file changes, including external edits and atomic replacements.
      const key = [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
      if (this.bannerCache?.key === key) return this.bannerCache.image;
      let image: BannerImage | null = null;
      try {
        const record = readJson<BannerImage>(file);
        if (record && cleanString(record.updatedAt, '')) {
          validateBannerImage(record.dataUrl);
          image = record;
        }
      } catch {
        // A broken optional image must not interrupt state polling.
      }
      this.bannerCache = { key, image };
      return image;
    } catch {
      return null;
    }
  }

  heroBannerImage(): string | null {
    return this.readBanner()?.dataUrl ?? null;
  }

  saveHeroBannerImage(dataUrl: string): { updatedAt: string } {
    validateBannerImage(dataUrl);
    const updatedAt = new Date().toISOString();
    saveJson(join(this.dataDir, 'hero-banner.json'), { dataUrl, updatedAt });
    this.bannerCache = undefined;
    return { updatedAt };
  }

  clearHeroBannerImage(): void {
    rmSync(join(this.dataDir, 'hero-banner.json'), { force: true });
    this.bannerCache = undefined;
  }

  settings(): GlobalSettings {
    const saved = readJson<GlobalSettings>(join(this.dataDir, 'settings.json'));
    return normalizeSettings({ ...structuredClone(defaults), ...saved }, this.readBanner());
  }

  updateSettings(patch: SettingsPatch) {
    const previous = this.settings();
    const heroBanner = { ...previous.heroBanner, ...patch.heroBanner };
    const settings = normalizeSettings({ ...previous, ...patch, heroBanner }, this.readBanner(), previous);
    saveJson(join(this.dataDir, 'settings.json'), settings);
    return settings;
  }

  private file(id: string) {
    return join(this.dataDir, 'sessions', id.replace(/[^a-zA-Z0-9._-]/g, '_') + '.json');
  }

  savedSession(id: string, settings = this.settings()) {
    const saved = readJson<ConversationSession>(this.file(id));
    if (saved && saved.conversationId !== id) throw new Error('会话文件名冲突');
    if (saved) normalizeSession(saved, settings);
    return saved;
  }

  conversationTitles(): Record<string, string> {
    try {
      return readJson<Record<string, string>>(join(this.dataDir, 'conversation-titles.json')) ?? {};
    } catch { return {}; }
  }

  annotationTitle(conversationId: string, context?: TitlePaths): string | undefined {
    return annotationTitle(conversationId, { ...context, dataDir: this.dataDir });
  }

  transcriptTitle({ transcriptPath, artifactDirectoryPath }: Context) {
    return transcriptTitle(transcriptPath) || (artifactDirectoryPath &&
      transcriptTitle(join(artifactDirectoryPath, '.system_generated/logs/transcript.jsonl')));
  }

  activeContext(): Context & { updatedAt?: string } {
    try {
      const context = readJson<Context & { updatedAt?: string }>(join(this.dataDir, 'last-active-context.json'));
      return context?.conversationId?.trim() ? context : {};
    } catch { return {}; }
  }

  uiActiveContext(): Context & { updatedAt?: string } {
    const hook = this.activeContext();
    const viewed = recentViewedConversation({
      dataDir: this.dataDir, artifactDirectoryPath: hook.artifactDirectoryPath, transcriptPath: hook.transcriptPath,
    });
    if (!viewed) return hook;
    const hookMs = hook.updatedAt ? Date.parse(hook.updatedAt) : NaN;
    if (!hook.conversationId || !Number.isFinite(hookMs) || viewed.viewedAtMs > hookMs) {
      if (viewed.conversationId === hook.conversationId) {
        return { ...hook, conversationTitle: viewed.conversationTitle || hook.conversationTitle, updatedAt: viewed.updatedAt };
      }
      const { conversationId, conversationTitle, updatedAt } = viewed;
      return { conversationId, conversationTitle, updatedAt };
    }
    return hook;
  }

  session(input: Context = {}, context: Context = this.activeContext()): ConversationSession {
    const id = input.conversationId || (context.conversationId?.trim() && context.conversationId) || 'default';
    const settings = this.settings();
    const saved = this.savedSession(id, settings);
    const session = saved ?? {
      ...runtimeSettings(settings), engine: settings.defaultEngine, dshModel: settings.dshDefaultModel,
      dshProvider: settings.dshDefaultProvider, dshEffort: settings.dshDefaultEffort, dshMaxThinkingSec: settings.dshMaxThinkingSec,
      conversationId: id, enabled: false, model: settings.defaultModel, effort: settings.defaultEffort,
      allowFrontendEdits: settings.defaultAllowFrontendEdits,
      sandbox: settings.defaultSandbox, autoResume: settings.autoResume,
      skipGitRepoCheck: settings.skipGitRepoCheck, updatedAt: new Date().toISOString(), tasks: [],
    };
    const workspace = input.workspaceDir || (!context.conversationId || context.conversationId === id
      ? context.workspaceDir : undefined);
    if (workspace?.trim()) {
      const path = resolve(workspace);
      if (session.workspaceDir && session.workspaceDir !== path) {
        delete session.activeThreadId;
        delete session.dshActiveSessionId;
      }
      session.workspaceDir = path;
    }
    return session;
  }

  save(session: ConversationSession) {
    if (/[\r\n\0]/.test(session.dshModel)) throw new Error('DSH 模型名含非法字符');
    normalizeSession(session, this.settings());
    session.updatedAt = new Date().toISOString();
    saveJson(this.file(session.conversationId), session);
    return session;
  }

  listSessions(): ConversationSession[] {
    const dir = join(this.dataDir, 'sessions');
    let files: string[];
    try { files = readdirSync(dir); } catch { return []; }
    const sessions: ConversationSession[] = [];
    const settings = this.settings();
    for (const name of files) {
      if (!name.endsWith('.json')) continue;
      try {
        const s = readJson<ConversationSession>(join(dir, name));
        if (s && typeof s.conversationId === 'string') sessions.push(normalizeSession(s, settings));
      } catch { /* Ignore transient or malformed session file */ }
    }
    return sessions;
  }
}
