import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostCapabilities,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  CornerDownRight,
  Cpu,
  ExternalLink,
  FileCode2,
  GitCompare,
  Globe,
  Layers,
  LayoutDashboard,
  MessageSquare,
  Palette,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Upload,
  Zap,
} from 'lucide-react';
import {
  ACCENT_THEMES,
  DSH_OFFICIAL_EFFORTS,
  DSH_OFFICIAL_PROVIDERS,
  DSH_REASONING_EFFORTS,
  OFF_PEAK_PRESETS,
  REASONING_EFFORTS,
  type AccentTheme,
  type BannerFitMode,
  type ConversationSession,
  type DshProviderCatalog,
  type DshReasoningEffort,
  type ExecutionEngine,
  type GlobalSettings,
  type HeroBannerConfig,
  type ModelCatalogEntry,
  type ModelEffortOption,
  type OffPeakConfig,
  type OffPeakPreset,
  type ReasoningEffort,
  type ReworkResolution,
  type SandboxMode,
  type SessionListItem,
  type TaskRecord,
  type UiSnapshot,
  type ViewKey,
} from './types';
import {
  ACCENT_THEME_META,
  AccentSwatchPicker,
  Badge,
  CustomSelect,
  DSH_EFFORT_META,
  DshBalanceCard,
  DshEffortBadge,
  EFFORT_META,
  EffortBadge,
  EngineBadge,
  ManagedSessionsPopover,
  OFF_PEAK_PRESET_META,
  OffPeakCard,
  PaginationBar,
  QuotaPanel,
  ReworkLinkPill,
  ReworkOriginTag,
  StatusBadge,
  Switch,
  TagInput,
  UnifiedDiffViewer,
  VerdictBadge,
  describeReworkResolution,
  formatDuration,
  formatTime,
  toFileUri,
  type SelectOption,
} from './components/ui';
import { GlobalHeroBanner } from './components/GlobalHeroBanner';

const DEFAULT_SNAPSHOT: UiSnapshot = {
  view: 'setup',
  boundConversation: false,
  session: {
    conversationId: '',
    enabled: false,
    allowFrontendEdits: false,
    engine: 'codex',
    model: '',
    dshProvider: 'deepseek-official',
    dshModel: 'deepseek-flash',
    dshEffort: 'off',
    dshMaxThinkingSec: 60,
    effort: 'medium',
    sandbox: 'workspace-write',
    fastMode: false,
    disableNodeRepl: false,
    idleTimeoutSec: 300,
    maxTotalTimeoutSec: 1800,
    autoResume: true,
    skipGitRepoCheck: true,
    updatedAt: new Date().toISOString(),
    tasks: [],
  },
  settings: {
    heroBanner: {
      hasImage: false,
      fitMode: 'cover-center',
      zoom: 100,
      positionX: 50,
      positionY: 50,
      updatedAt: null,
    },
    defaultEngine: 'codex',
    dshBinaryPath: '',
    dshDefaultProvider: 'deepseek-official',
    dshDefaultModel: 'deepseek-flash',
    dshDefaultEffort: 'off',
    dshMaxThinkingSec: 60,
    dshModelPresets: ['deepseek-chat', 'deepseek-reasoner', 'qwen3-coder-plus', 'qwen-max'],
    accentTheme: 'indigo',
    allowBrowserSubagent: false,
    defaultAllowFrontendEdits: false,
    offPeak: { preset: 'deepseek-official', customStart: '22:00', customEnd: '08:00' },
    defaultModel: '',
    defaultEffort: 'medium',
    defaultSandbox: 'workspace-write',
    fastMode: false,
    disableNodeRepl: false,
    idleTimeoutSec: 300,
    maxTotalTimeoutSec: 1800,
    autoResume: true,
    skipGitRepoCheck: true,
    strictReadOnly: true,
    modelPresets: ['gpt-6.3-astra', 'gpt-5.4', 'gpt-5.3-codex', 'o3'],
    readOnlyAllowlist: ['git status', 'git diff', 'git log', 'git show', 'Get-ChildItem'],
    frontendExtensions: ['.tsx', '.jsx', '.vue', '.svelte', '.html', '.css', '.scss', '.sass', '.less', '.svg'],
    frontendDirectories: ['ui', 'frontend', 'client', 'web', 'src/components', 'src/pages', 'src/views', 'src/styles', 'public'],
  },
  environment: {
    available: true,
    version: 'detecting...',
  },
  modelsCatalog: [],
  recentTasks: [],
};

const ENGINE_OPTIONS: SelectOption[] = [
  { value: 'codex', label: 'Codex CLI', badge: '默认', hint: 'OpenAI Codex CLI（支持思考程度与极速档）' },
  { value: 'dsh', label: 'DeepSeek Harness (DSH)', hint: '分流轻量或高性价比任务给 DeepSeek / Qwen' },
];

const OFF_PEAK_OPTIONS: SelectOption[] = OFF_PEAK_PRESETS.map((preset) => ({
  value: preset,
  label: OFF_PEAK_PRESET_META[preset].label,
  badge: preset === 'deepseek-official' ? '默认' : undefined,
  hint: OFF_PEAK_PRESET_META[preset].hint,
}));

const DSH_MAX_THINKING_OPTIONS: SelectOption[] = [
  { value: '0', label: '关闭熔断', hint: '不限制单轮思考时长' },
  { value: '30', label: '30 秒', hint: '轻量任务快速止损' },
  { value: '60', label: '60 秒', badge: '推荐', hint: '防深度思考卡死默认阈值' },
  { value: '90', label: '90 秒' },
  { value: '120', label: '120 秒', hint: '中等复杂推理' },
  { value: '180', label: '180 秒' },
  { value: '300', label: '300 秒', hint: '长耗时思考任务' },
];

const FALLBACK_DSH_PROVIDERS: DshProviderCatalog[] = [
  {
    id: 'deepseek-official',
    displayName: 'DeepSeek 官方',
    models: ['deepseek-flash', 'deepseek-chat', 'deepseek-reasoner'].map((id) => ({
      id,
      name: id,
      reasoningSupported: true,
      efforts: [...DSH_OFFICIAL_EFFORTS],
      defaultEffort: 'off',
    })),
  },
];

function isOfficialDshProviderId(providerId: string): boolean {
  return DSH_OFFICIAL_PROVIDERS.some((p) => p === providerId);
}

function ensureThinkingOption(options: SelectOption[], value: number): SelectOption[] {
  const str = String(value);
  if (options.some((o) => o.value === str)) return options;
  return [
    ...options,
    { value: str, label: value === 0 ? '关闭熔断' : `${value} 秒`, badge: '自定义' },
  ].sort((a, b) => Number(a.value) - Number(b.value));
}

const TASK_PAGE_SIZE = 5;

const FALLBACK_EFFORT_ORDER: ReasoningEffort[] = ['low', 'medium', 'high', 'xhigh'];

const SANDBOX_OPTIONS: SelectOption[] = [
  { value: 'workspace-write', label: 'workspace-write', badge: '推荐', hint: '允许 Codex 修改工作区文件' },
  { value: 'approve-for-me', label: 'approve-for-me', hint: '自动审批并允许工作区可写' },
  { value: 'read-only', label: 'read-only', hint: '仅分析，不修改工作区文件' },
];

const IDLE_TIMEOUT_OPTIONS: SelectOption[] = [
  { value: '60', label: '60 秒', hint: '快速失败检测' },
  { value: '120', label: '120 秒', hint: '轻量任务' },
  { value: '180', label: '180 秒', hint: '常规任务' },
  { value: '240', label: '240 秒' },
  { value: '300', label: '300 秒', badge: '推荐', hint: '有输出自动重置计时' },
  { value: '600', label: '600 秒', hint: '长耗时思考/构建' },
  { value: '900', label: '900 秒' },
];

const TOTAL_TIMEOUT_OPTIONS: SelectOption[] = [
  { value: '300', label: '300 秒 (5分)' },
  { value: '600', label: '600 秒 (10分)' },
  { value: '900', label: '900 秒 (15分)' },
  { value: '1200', label: '1200 秒 (20分)' },
  { value: '1800', label: '1800 秒 (30分)', badge: '推荐', hint: '防止无限循环输出' },
  { value: '3600', label: '3600 秒 (60分)', hint: '超大型重构任务' },
];

function extractSnapshot(result: unknown): Partial<UiSnapshot> | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as {
    structuredContent?: unknown;
    content?: Array<{ type?: string; text?: string }>;
  };
  if (r.structuredContent && typeof r.structuredContent === 'object') {
    return r.structuredContent as Partial<UiSnapshot>;
  }
  const firstText = r.content?.find((c) => c.type === 'text' && typeof c.text === 'string')?.text;
  if (firstText) {
    try {
      const parsed = JSON.parse(firstText);
      if (parsed && typeof parsed === 'object') return parsed as Partial<UiSnapshot>;
    } catch {
      // Plain text content; ignore
    }
  }
  return null;
}

function workspaceName(path?: string) {
  return path?.split(/[\\/]/).filter(Boolean).pop() || path || '未绑定工作区';
}

function shortSessionName(title?: string, id?: string) {
  const clean = title?.trim();
  if (clean) return clean.length > 22 ? `${clean.slice(0, 22)}…` : clean;
  return id ? `#${id.slice(0, 8)}` : '当前对话';
}

function ensureTimeoutOption(options: SelectOption[], value: number): SelectOption[] {
  const str = String(value);
  if (options.some((o) => o.value === str)) return options;
  return [...options, { value: str, label: `${value} 秒`, badge: '自定义' }].sort(
    (a, b) => Number(a.value) - Number(b.value)
  );
}

function resolveTaskReworkInfo(task: TaskRecord, taskById: Map<string, TaskRecord>) {
  const originTask = task.reworkOfTaskId ? taskById.get(task.reworkOfTaskId) : undefined;
  const chain: TaskRecord[] = [];
  const seen = new Set<string>([task.id]);
  let cursor = task.supersededByTaskId;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const next = taskById.get(cursor);
    if (!next) break;
    chain.push(next);
    cursor = next.supersededByTaskId;
  }
  const latestInSession = chain[chain.length - 1];
  const resolution: ReworkResolution | undefined =
    task.reworkResolution ??
    (latestInSession
      ? {
          taskId: latestInSession.id,
          status: latestInSession.status,
          verdict: latestInSession.review.verdict,
          rounds: chain.length,
        }
      : undefined);
  const targetTaskId = resolution?.taskId || task.supersededByTaskId;
  return { originTask, chain, resolution, targetTaskId };
}

function mergeSnapshot(prev: UiSnapshot, incoming: Partial<UiSnapshot>): UiSnapshot {
  const nextSession = incoming.session
    ? { ...prev.session, ...incoming.session }
    : prev.session;
  const tasks = nextSession.tasks ?? [];
  const detail = incoming.task ?? (incoming.session ? undefined : prev.task);
  const task = detail && tasks.some((t) => t.id === detail.id) ? detail : undefined;
  const selection = incoming.session ? incoming.selectedTaskId : prev.selectedTaskId;
  return {
    ...prev,
    ...incoming,
    task,
    selectedTaskId: tasks.some((t) => t.id === selection) ? selection : undefined,
    session: {
      ...nextSession,
      tasks: task ? tasks.map((t) => (t.id === task.id ? { ...t, ...task } : t)) : tasks,
    },
    settings: incoming.settings ? { ...prev.settings, ...incoming.settings } : prev.settings,
    environment: incoming.environment
      ? { ...prev.environment, ...incoming.environment }
      : prev.environment,
    quota: incoming.quota !== undefined ? incoming.quota : prev.quota,
    dshCatalog: incoming.dshCatalog !== undefined ? incoming.dshCatalog : prev.dshCatalog,
    dshUsage: incoming.dshUsage !== undefined ? incoming.dshUsage : prev.dshUsage,
    modelsCatalog:
      incoming.modelsCatalog !== undefined ? incoming.modelsCatalog : prev.modelsCatalog,
    globalCodexConfig:
      incoming.globalCodexConfig !== undefined
        ? incoming.globalCodexConfig
        : prev.globalCodexConfig,
    recentTasks: incoming.recentTasks ?? prev.recentTasks,
    stats: incoming.stats ?? prev.stats,
  };
}

export function App() {
  const appRef = useRef<McpApp | null>(null);
  const [connected, setConnected] = useState(false);
  const [capabilities, setCapabilities] = useState<McpUiHostCapabilities | null>(null);
  const [snapshot, setSnapshot] = useState<UiSnapshot>(DEFAULT_SNAPSHOT);
  const [pinnedConversationId, setPinnedConversationId] = useState('');
  const pinRef = useRef('');
  const requestRef = useRef(0);
  const [activeView, setActiveView] = useState<ViewKey>('setup');
  const [globalTab, setGlobalTab] = useState<'overview' | 'settings' | 'session'>('overview');
  const [queuePage, setQueuePage] = useState(1);
  const [recentTasksPage, setRecentTasksPage] = useState(1);
  const [showEventLog, setShowEventLog] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshingQuota, setRefreshingQuota] = useState(false);
  const [refreshingDshBalance, setRefreshingDshBalance] = useState(false);
  const [syncingGlobalConfig, setSyncingGlobalConfig] = useState(false);
  const [cancellingTaskId, setCancellingTaskId] = useState<string | null>(null);
  const [disablingSessionId, setDisablingSessionId] = useState<string | null>(null);
  const [heroBannerImage, setHeroBannerImage] = useState<string | null>(null);
  const [savingBanner, setSavingBanner] = useState(false);
  const [loadingBannerImage, setLoadingBannerImage] = useState(false);
  const loadedBannerVersionRef = useRef<string | null>(null);
  const bannerFetchVersionRef = useRef<string | null>(null);
  const pendingBannerZoomRef = useRef<number | null>(null);
  const bannerZoomTimerRef = useRef<number | null>(null);
  const pendingBannerPositionRef = useRef<{ x: number; y: number } | null>(null);
  const bannerPositionTimerRef = useRef<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [toast, setToast] = useState<{
    tone: 'success' | 'warning' | 'danger' | 'info';
    text: string;
  } | null>(null);

  // Local form state for Setup & Global Settings
  const [customModelMode, setCustomModelMode] = useState(false);
  const [customModelInput, setCustomModelInput] = useState('');
  const [dshCustomModelMode, setDshCustomModelMode] = useState(false);
  const [dshCustomModelInput, setDshCustomModelInput] = useState('');
  const [globalDshCustomModelMode, setGlobalDshCustomModelMode] = useState(false);
  const [reworkEffort, setReworkEffort] = useState<ReasoningEffort>('medium');
  const [reworkDshEffort, setReworkDshEffort] = useState<DshReasoningEffort>('off');
  const [reworkModel, setReworkModel] = useState<string>('');
  const [presetsDraft, setPresetsDraft] = useState<string[]>(DEFAULT_SNAPSHOT.settings.modelPresets);
  const [dshPresetsDraft, setDshPresetsDraft] = useState<string[]>(DEFAULT_SNAPSHOT.settings.dshModelPresets);
  const [dshBinaryDraft, setDshBinaryDraft] = useState<string>('');
  const [dshDefaultProviderDraft, setDshDefaultProviderDraft] = useState<string>(
    DEFAULT_SNAPSHOT.settings.dshDefaultProvider
  );
  const [dshDefaultModelDraft, setDshDefaultModelDraft] = useState<string>(
    DEFAULT_SNAPSHOT.settings.dshDefaultModel
  );
  const [offPeakDraft, setOffPeakDraft] = useState<OffPeakConfig>(DEFAULT_SNAPSHOT.settings.offPeak);
  const [allowlistDraft, setAllowlistDraft] = useState<string[]>(DEFAULT_SNAPSHOT.settings.readOnlyAllowlist);
  const [frontendExtDraft, setFrontendExtDraft] = useState<string[]>(DEFAULT_SNAPSHOT.settings.frontendExtensions);
  const [frontendDirDraft, setFrontendDirDraft] = useState<string[]>(DEFAULT_SNAPSHOT.settings.frontendDirectories);
  const dirtyRef = useRef({
    globalSettings: false,
    presets: false,
    dshPresets: false,
    dshBinary: false,
    dshDefaultProvider: false,
    dshDefaultModel: false,
    offPeak: false,
    allowlist: false,
    frontendExt: false,
    frontendDir: false,
    customModel: false,
    dshCustomModel: false,
  });
  const pollInFlightRef = useRef(false);
  const activeConversationRef = useRef<string>('');
  const pendingTaskJumpRef = useRef<{
    conversationId: string;
    taskId: string;
    view?: ViewKey;
  } | null>(null);

  const showToast = useCallback(
    (tone: 'success' | 'warning' | 'danger' | 'info', text: string) => {
      setToast({ tone, text });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(id);
  }, [toast]);

  const applyContext = useCallback((ctx?: McpUiHostContext | null) => {
    if (!ctx) return;
    if (ctx.theme) {
      applyDocumentTheme(ctx.theme);
      document.documentElement.dataset.theme = ctx.theme;
      document.documentElement.classList.toggle('dark', ctx.theme === 'dark');
    }
    if (ctx.styles?.variables) {
      applyHostStyleVariables(ctx.styles.variables);
    }
  }, []);

  const syncDraftsFromSnapshot = useCallback(
    (next: UiSnapshot, isBackgroundPoll = false, preserveSelection = false) => {
    const switchedConversation = activeConversationRef.current !== next.session.conversationId;
    activeConversationRef.current = next.session.conversationId;
    const resetSelection = switchedConversation || next.session.tasks.length === 0;
    if (switchedConversation) {
      dirtyRef.current.customModel = false;
      dirtyRef.current.dshCustomModel = false;
      setCustomModelInput('');
      setDshCustomModelInput('');
      setToast(null);
    }
    if (!isBackgroundPoll || !dirtyRef.current.presets) {
      setPresetsDraft(next.settings.modelPresets || []);
    }
    if (!isBackgroundPoll || !dirtyRef.current.dshPresets) {
      setDshPresetsDraft(next.settings.dshModelPresets || []);
    }
    if (!isBackgroundPoll || !dirtyRef.current.dshBinary) {
      setDshBinaryDraft(next.settings.dshBinaryPath || '');
    }
    if (!isBackgroundPoll || !dirtyRef.current.dshDefaultProvider) {
      setDshDefaultProviderDraft(next.settings.dshDefaultProvider || 'deepseek-official');
    }
    if (!isBackgroundPoll || !dirtyRef.current.dshDefaultModel) {
      setDshDefaultModelDraft(next.settings.dshDefaultModel || 'deepseek-flash');
    }
    if (!isBackgroundPoll || !dirtyRef.current.offPeak) {
      setOffPeakDraft(
        next.settings.offPeak ?? { preset: 'deepseek-official', customStart: '22:00', customEnd: '08:00' }
      );
    }
    if (!isBackgroundPoll || !dirtyRef.current.allowlist) {
      setAllowlistDraft(next.settings.readOnlyAllowlist || []);
    }
    if (!isBackgroundPoll || !dirtyRef.current.frontendExt) {
      setFrontendExtDraft(next.settings.frontendExtensions || []);
    }
    if (!isBackgroundPoll || !dirtyRef.current.frontendDir) {
      setFrontendDirDraft(next.settings.frontendDirectories || []);
    }
    if (resetSelection || !isBackgroundPoll) {
      setReworkEffort(next.session.effort || 'medium');
      setReworkDshEffort(next.session.dshEffort || 'off');
      setReworkModel(next.session.model || '');
    }

    const knownModels = new Set<string>([
      ...(next.settings.modelPresets || []),
      ...(next.modelsCatalog || []).map((m) => m.slug),
    ]);
    if (next.environment.localDefaultModel) {
      knownModels.add(next.environment.localDefaultModel);
    }
    const currentModel = next.session.model || '';
    if (!isBackgroundPoll || !dirtyRef.current.customModel) {
      if (currentModel && !knownModels.has(currentModel)) {
        setCustomModelMode(true);
        setCustomModelInput(currentModel);
      } else {
        setCustomModelMode(false);
      }
    }

    const knownDshModels = new Set<string>(next.settings.dshModelPresets || []);
    if (next.settings.dshDefaultModel) {
      knownDshModels.add(next.settings.dshDefaultModel);
    }
    for (const prov of next.dshCatalog?.providers || []) {
      for (const m of prov.models || []) {
        if (m.id) knownDshModels.add(m.id);
      }
    }
    for (const raw of next.dshUsage?.recentModels || []) {
      if (raw) {
        knownDshModels.add(raw);
        const slash = raw.indexOf('/');
        if (slash > 0) knownDshModels.add(raw.slice(slash + 1));
      }
    }
    const currentDshModel = next.session.dshModel || '';
    if (!isBackgroundPoll || !dirtyRef.current.dshCustomModel) {
      if (currentDshModel && !knownDshModels.has(currentDshModel)) {
        setDshCustomModelMode(true);
        setDshCustomModelInput(currentDshModel);
      } else {
        setDshCustomModelMode(false);
      }
    }

    const defaultDshModel = next.settings.dshDefaultModel || 'deepseek-flash';
    if (!isBackgroundPoll || !dirtyRef.current.dshDefaultModel) {
      setGlobalDshCustomModelMode(Boolean(defaultDshModel && !knownDshModels.has(defaultDshModel)));
    }

    const pendingJump = pendingTaskJumpRef.current;
    const defaultTaskId =
      next.session.tasks.find((t) => t.status === 'running')?.id ??
      next.session.tasks[0]?.id ??
      null;
    if (pendingJump && pendingJump.conversationId === next.session.conversationId) {
      pendingTaskJumpRef.current = null;
      const jumpIdx = next.session.tasks.findIndex((t) => t.id === pendingJump.taskId);
      if (jumpIdx >= 0) {
        setSelectedTaskId(pendingJump.taskId);
        setQueuePage(Math.floor(jumpIdx / TASK_PAGE_SIZE) + 1);
      } else {
        setSelectedTaskId(defaultTaskId);
      }
      if (pendingJump.view) {
        setActiveView(pendingJump.view);
      }
    } else if (resetSelection) {
      setSelectedTaskId(defaultTaskId);
    } else if (!isBackgroundPoll && !preserveSelection && next.task?.id) {
      setSelectedTaskId(next.task.id);
    } else if (!isBackgroundPoll && !preserveSelection && next.selectedTaskId) {
      setSelectedTaskId(next.selectedTaskId);
    } else if (next.session.tasks?.length) {
      setSelectedTaskId((prev) => {
        if (prev && next.session.tasks.some((t) => t.id === prev)) {
          return prev;
        }
        return defaultTaskId;
      });
    }
  }, []);

  const applySnapshot = useCallback(
    (incoming: Partial<UiSnapshot>, background = false, preserveSelection = false) => {
      if (incoming.session && incoming.settings && incoming.environment) {
        const next = mergeSnapshot(DEFAULT_SNAPSHOT, incoming);
        syncDraftsFromSnapshot(next, background, preserveSelection);
        setSnapshot((prev) => {
          const baseBanner = next.settings.heroBanner ?? DEFAULT_SNAPSHOT.settings.heroBanner;
          const nextHeroBanner = {
            ...baseBanner,
            ...(pendingBannerZoomRef.current !== null ? { zoom: pendingBannerZoomRef.current } : {}),
            ...(pendingBannerPositionRef.current !== null
              ? {
                  positionX: pendingBannerPositionRef.current.x,
                  positionY: pendingBannerPositionRef.current.y,
                }
              : {}),
          };
          return background && dirtyRef.current.globalSettings
            ? {
                ...next,
                settings: {
                  ...prev.settings,
                  accentTheme: next.settings.accentTheme,
                  allowBrowserSubagent: next.settings.allowBrowserSubagent,
                  defaultAllowFrontendEdits: next.settings.defaultAllowFrontendEdits,
                  heroBanner: nextHeroBanner,
                },
              }
            : {
                ...next,
                settings: {
                  ...next.settings,
                  heroBanner: nextHeroBanner,
                },
              };
        });
      } else {
        setSnapshot((prev) => mergeSnapshot(prev, incoming));
      }
      setLastSyncedAt(new Date().toTimeString().slice(0, 8));
    },
    [syncDraftsFromSnapshot]
  );

  const refreshState = useCallback(
    async (opts: { background?: boolean; preserveView?: boolean } = {}) => {
      const app = appRef.current;
      if (!app || !connected || (opts.background && pollInFlightRef.current)) return null;
      const request = ++requestRef.current;
      const conversationId = pinRef.current;
      pollInFlightRef.current = true;
      if (!opts.background) setSyncing(true);
      try {
        const res = await app.callServerTool({
          name: 'app_get_state',
          arguments: conversationId ? { conversationId } : {},
        });
        const parsed = extractSnapshot(res);
        if (request !== requestRef.current || !parsed?.session) return null;
        if (conversationId && parsed.session.conversationId !== conversationId) return null;
        applySnapshot(parsed, opts.background, true);
        return parsed;
      } catch {
        return null;
      } finally {
        if (request === requestRef.current) {
          pollInFlightRef.current = false;
          setSyncing(false);
        }
      }
    },
    [connected, applySnapshot]
  );

  const switchConversation = useCallback(
    (id: string) => {
      pinRef.current = id;
      setPinnedConversationId(id);
      if (id && id !== snapshot.activeConversationId) {
        const matched = snapshot.availableSessions?.find((s) => s.conversationId === id);
        showToast(
          'info',
          `已锁定查看「${shortSessionName(matched?.title, id)}」，下方开关仅作用于该对话`
        );
      } else if (!id) {
        showToast('info', '已恢复自动跟随最新活跃会话');
      }
      void refreshState();
    },
    [refreshState, showToast, snapshot.activeConversationId, snapshot.availableSessions]
  );

  const callServer = useCallback(
    async (
      name: string,
      args: Record<string, unknown> = {},
      opts: { preserveDrafts?: boolean } = {}
    ) => {
      const app = appRef.current;
      if (!app || !connected) return null;
      ++requestRef.current;
      const res = await app.callServerTool({ name, arguments: args });
      if (res.isError) {
        throw new Error(res.content.find((item) => item.type === 'text')?.text || '工具调用失败');
      }
      const parsed = extractSnapshot(res);
      if (parsed?.session && parsed.session.conversationId !== activeConversationRef.current) {
        if (name === 'app_update_settings') {
          applySnapshot(
            {
              settings: parsed.settings,
              environment: parsed.environment,
              ...(parsed.dshCatalog ? { dshCatalog: parsed.dshCatalog } : {}),
              ...(parsed.dshUsage ? { dshUsage: parsed.dshUsage } : {}),
            },
            Boolean(opts.preserveDrafts)
          );
        } else if (name === 'app_refresh_quota') {
          applySnapshot(
            {
              ...(parsed.quota ? { quota: parsed.quota } : {}),
              ...(parsed.dshUsage ? { dshUsage: parsed.dshUsage } : {}),
            },
            true
          );
        } else if (name === 'app_sync_global_config') {
          applySnapshot(
            {
              globalCodexConfig: parsed.globalCodexConfig,
              environment: parsed.environment,
            },
            true
          );
        }
      } else if (parsed) {
        applySnapshot(parsed, Boolean(opts.preserveDrafts));
      }
      return parsed;
    },
    [connected, applySnapshot]
  );

  useEffect(() => {
    const app = new McpApp({ name: 'Sub-agent-orchestrator', version: '0.1.0' }, {});
    appRef.current = app;

    app.ontoolinput = () => {
      setBusy(true);
    };

    app.ontoolresult = (result) => {
      setBusy(false);
      const incoming = extractSnapshot(result);
      if (!incoming || app !== appRef.current) return;
      const target = pinRef.current || incoming.activeConversationId;
      if (target && incoming.session?.conversationId !== target) return;
      ++requestRef.current;
      pollInFlightRef.current = false;
      setSyncing(false);
      applySnapshot(incoming);
      if (incoming.view) {
        setActiveView(incoming.view);
      }
    };

    app.ontoolcancelled = () => {
      setBusy(false);
    };

    app.onhostcontextchanged = (ctx) => {
      applyContext(ctx);
    };

    let cancelled = false;
    (async () => {
      try {
        await app.connect();
        if (cancelled) return;
        setConnected(true);
        const caps = app.getHostCapabilities() ?? null;
        setCapabilities(caps);
        applyContext(app.getHostContext());

        if (!caps?.message) {
          setActiveView('global');
        }

        if (caps?.serverTools) {
          const request = ++requestRef.current;
          const initialArgs = !caps?.message ? { includeBannerImage: true } : {};
          const res = await app.callServerTool({
            name: 'app_get_state',
            arguments: initialArgs,
          });
          const incoming = extractSnapshot(res);
          if (incoming && !cancelled && request === requestRef.current) {
            if (!caps?.message && 'heroBannerImage' in incoming) {
              setHeroBannerImage(incoming.heroBannerImage ?? null);
              loadedBannerVersionRef.current =
                incoming.settings?.heroBanner?.updatedAt ||
                (incoming.heroBannerImage ? '__present__' : null);
            }
            applySnapshot(incoming);
            if (!caps?.message) {
              setActiveView('global');
            } else if (incoming.view) {
              setActiveView(incoming.view);
            }
          }
        }
      } catch {
        setConnected(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [applyContext, applySnapshot]);

  const canMessage = Boolean(capabilities?.message);
  const canCallTools = Boolean(capabilities?.serverTools && connected);
  const isGlobalSurface = Boolean(connected && capabilities && !capabilities.message);
  const session = snapshot.session;
  const sessionTitle = session.title?.trim() || '未命名对话';
  const settings = snapshot.settings;
  const env = snapshot.environment;
  const dshEnv = env.dsh;
  const currentEngine: ExecutionEngine = session.engine === 'dsh' ? 'dsh' : 'codex';
  const currentAccent: AccentTheme = settings.accentTheme || 'indigo';
  const modelsCatalog = snapshot.modelsCatalog ?? [];
  const globalCodexConfig = snapshot.globalCodexConfig;
  const hasRunningTask = Boolean(session.tasks?.some((t) => t.status === 'running'));
  const hasBoundConversation = Boolean(
    session.conversationId && session.conversationId !== 'default'
  );

  useEffect(() => {
    document.documentElement.dataset.accent = currentAccent;
  }, [currentAccent]);

  const patchGlobalSettingsDraft = useCallback((patch: Partial<GlobalSettings>) => {
    dirtyRef.current.globalSettings = true;
    setSnapshot((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  }, []);

  const handleAccentChange = useCallback(
    async (nextAccent: AccentTheme) => {
      setSnapshot((prev) => ({
        ...prev,
        settings: { ...prev.settings, accentTheme: nextAccent },
      }));
      if (!canCallTools) return;
      try {
        await callServer('app_update_settings', { accentTheme: nextAccent }, { preserveDrafts: true });
      } catch (err) {
        showToast('danger', `主题保存失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [callServer, canCallTools, showToast]
  );

  const handleToggleBrowserSubagent = useCallback(
    async (nextAllowed: boolean) => {
      setSnapshot((prev) => ({
        ...prev,
        settings: { ...prev.settings, allowBrowserSubagent: nextAllowed },
      }));
      if (!canCallTools) return;
      try {
        await callServer(
          'app_update_settings',
          { allowBrowserSubagent: nextAllowed },
          { preserveDrafts: true }
        );
        showToast(
          nextAllowed ? 'success' : 'info',
          nextAllowed
            ? '已开启：托管模式允许调用 browser 子代理（立即生效）'
            : '已关闭：托管模式拦截 browser 子代理（立即生效）'
        );
      } catch (err) {
        showToast('danger', `保存失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [callServer, canCallTools, showToast]
  );

  const handleToggleDefaultFrontendEdits = useCallback(
    async (nextAllowed: boolean) => {
      const previous = Boolean(settings.defaultAllowFrontendEdits);
      setSnapshot((prev) => ({
        ...prev,
        settings: { ...prev.settings, defaultAllowFrontendEdits: nextAllowed },
      }));
      if (!canCallTools) return;
      try {
        await callServer(
          'app_update_settings',
          { defaultAllowFrontendEdits: nextAllowed },
          { preserveDrafts: true }
        );
        showToast(
          nextAllowed ? 'success' : 'info',
          nextAllowed
            ? '已开启：新对话默认开启 Antigravity 前端 UI 设计（已有对话保持原设置）'
            : '已关闭：新对话默认纯只读，需要时在顶部单独开启前端 UI 设计'
        );
      } catch (err) {
        setSnapshot((prev) => ({
          ...prev,
          settings: { ...prev.settings, defaultAllowFrontendEdits: previous },
        }));
        showToast('danger', `保存失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [callServer, canCallTools, settings.defaultAllowFrontendEdits, showToast]
  );

  const heroBannerConfig: HeroBannerConfig = settings.heroBanner ?? DEFAULT_SNAPSHOT.settings.heroBanner;

  useEffect(() => {
    return () => {
      if (bannerZoomTimerRef.current !== null) {
        window.clearTimeout(bannerZoomTimerRef.current);
      }
      if (bannerPositionTimerRef.current !== null) {
        window.clearTimeout(bannerPositionTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isGlobalSurface) return;
    if (!heroBannerConfig.hasImage) {
      loadedBannerVersionRef.current = null;
      bannerFetchVersionRef.current = null;
      setHeroBannerImage(null);
      setLoadingBannerImage(false);
      return;
    }
    const version = heroBannerConfig.updatedAt || '__present__';
    if (
      !canCallTools ||
      loadedBannerVersionRef.current === version ||
      bannerFetchVersionRef.current === version
    ) {
      return;
    }
    const app = appRef.current;
    if (!app) return;

    let cancelled = false;
    bannerFetchVersionRef.current = version;
    setLoadingBannerImage(true);
    void (async () => {
      try {
        const res = await app.callServerTool({
          name: 'app_get_state',
          arguments: { includeBannerImage: true },
        });
        if (cancelled) return;
        const parsed = extractSnapshot(res);
        if (parsed && 'heroBannerImage' in parsed) {
          setHeroBannerImage(parsed.heroBannerImage ?? null);
          loadedBannerVersionRef.current = parsed.settings?.heroBanner?.updatedAt || version;
        }
      } catch {
        // Keep built-in artwork gracefully on transient read failure.
      } finally {
        if (!cancelled) {
          if (bannerFetchVersionRef.current === version) {
            bannerFetchVersionRef.current = null;
          }
          setLoadingBannerImage(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [canCallTools, heroBannerConfig.hasImage, heroBannerConfig.updatedAt, isGlobalSurface]);

  const handleUploadBannerImage = useCallback(
    async (dataUrl: string) => {
      const prevImage = heroBannerImage;
      const prevConfig = heroBannerConfig;
      if (bannerZoomTimerRef.current !== null) {
        window.clearTimeout(bannerZoomTimerRef.current);
        bannerZoomTimerRef.current = null;
      }
      if (bannerPositionTimerRef.current !== null) {
        window.clearTimeout(bannerPositionTimerRef.current);
        bannerPositionTimerRef.current = null;
      }
      pendingBannerZoomRef.current = null;
      pendingBannerPositionRef.current = null;
      setHeroBannerImage(dataUrl);
      setSnapshot((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          heroBanner: {
            ...prev.settings.heroBanner,
            hasImage: true,
            fitMode: 'cover-center',
            zoom: 100,
            positionX: 50,
            positionY: 50,
          },
        },
      }));
      if (!canCallTools) {
        showToast('success', '已预览新横幅，可直接拖动调整选取位置');
        return;
      }
      setSavingBanner(true);
      try {
        const res = await callServer(
          'app_update_settings',
          {
            heroBannerImageDataUrl: dataUrl,
            heroBanner: { fitMode: 'cover-center', zoom: 100, positionX: 50, positionY: 50 },
          },
          { preserveDrafts: true }
        );
        const savedVersion = res?.settings?.heroBanner?.updatedAt || '__present__';
        loadedBannerVersionRef.current = savedVersion;
        bannerFetchVersionRef.current = null;
        if (res && 'heroBannerImage' in res) {
          setHeroBannerImage(res.heroBannerImage ?? dataUrl);
        }
        showToast('success', '新横幅已保存，可直接拖动画面或滚轮调整截取位置');
      } catch (err) {
        setHeroBannerImage(prevImage);
        setSnapshot((prev) => ({
          ...prev,
          settings: { ...prev.settings, heroBanner: prevConfig },
        }));
        showToast('danger', `保存横幅失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setSavingBanner(false);
      }
    },
    [callServer, canCallTools, heroBannerConfig, heroBannerImage, showToast]
  );

  const handleChangeBannerFitMode = useCallback(
    async (nextFitMode: BannerFitMode) => {
      const prevConfig = heroBannerConfig;
      const presetY =
        nextFitMode === 'cover-top' ? 0 : nextFitMode === 'cover-bottom' ? 100 : 50;
      const presetX = 50;
      if (bannerPositionTimerRef.current !== null) {
        window.clearTimeout(bannerPositionTimerRef.current);
        bannerPositionTimerRef.current = null;
      }
      pendingBannerPositionRef.current = null;
      setSnapshot((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          heroBanner: {
            ...prev.settings.heroBanner,
            fitMode: nextFitMode,
            positionX: presetX,
            positionY: presetY,
          },
        },
      }));
      if (!canCallTools) return;
      try {
        await callServer(
          'app_update_settings',
          { heroBanner: { fitMode: nextFitMode, positionX: presetX, positionY: presetY } },
          { preserveDrafts: true }
        );
      } catch (err) {
        setSnapshot((prev) => ({
          ...prev,
          settings: { ...prev.settings, heroBanner: prevConfig },
        }));
        showToast('danger', `保存适配模式失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [callServer, canCallTools, heroBannerConfig, showToast]
  );

  const handleChangeBannerPosition = useCallback(
    (nextX: number, nextY: number) => {
      const clampedX = Math.max(0, Math.min(100, Math.round(nextX)));
      const clampedY = Math.max(0, Math.min(100, Math.round(nextY)));
      pendingBannerPositionRef.current = { x: clampedX, y: clampedY };
      setSnapshot((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          heroBanner: {
            ...prev.settings.heroBanner,
            positionX: clampedX,
            positionY: clampedY,
          },
        },
      }));
      if (!canCallTools) return;
      if (bannerPositionTimerRef.current !== null) {
        window.clearTimeout(bannerPositionTimerRef.current);
      }
      bannerPositionTimerRef.current = window.setTimeout(() => {
        bannerPositionTimerRef.current = null;
        const target = pendingBannerPositionRef.current;
        if (!target) return;
        void (async () => {
          try {
            await callServer(
              'app_update_settings',
              { heroBanner: { positionX: target.x, positionY: target.y } },
              { preserveDrafts: true }
            );
          } catch (err) {
            showToast('danger', `保存横幅位置失败：${err instanceof Error ? err.message : String(err)}`);
          } finally {
            if (
              pendingBannerPositionRef.current?.x === target.x &&
              pendingBannerPositionRef.current?.y === target.y
            ) {
              pendingBannerPositionRef.current = null;
            }
          }
        })();
      }, 180);
    },
    [callServer, canCallTools, showToast]
  );

  const handleChangeBannerZoom = useCallback(
    (nextZoom: number) => {
      const clamped = Math.max(100, Math.min(200, Math.trunc(nextZoom)));
      pendingBannerZoomRef.current = clamped;
      setSnapshot((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          heroBanner: { ...prev.settings.heroBanner, zoom: clamped },
        },
      }));
      if (!canCallTools) return;
      if (bannerZoomTimerRef.current !== null) {
        window.clearTimeout(bannerZoomTimerRef.current);
      }
      bannerZoomTimerRef.current = window.setTimeout(() => {
        bannerZoomTimerRef.current = null;
        const targetZoom = pendingBannerZoomRef.current;
        if (targetZoom === null) return;
        void (async () => {
          try {
            await callServer(
              'app_update_settings',
              { heroBanner: { zoom: targetZoom } },
              { preserveDrafts: true }
            );
          } catch (err) {
            showToast('danger', `保存缩放失败：${err instanceof Error ? err.message : String(err)}`);
          } finally {
            if (pendingBannerZoomRef.current === targetZoom) {
              pendingBannerZoomRef.current = null;
            }
          }
        })();
      }, 240);
    },
    [callServer, canCallTools, showToast]
  );

  const handleResetBanner = useCallback(async () => {
    const prevImage = heroBannerImage;
    const prevConfig = heroBannerConfig;
    if (bannerZoomTimerRef.current !== null) {
      window.clearTimeout(bannerZoomTimerRef.current);
      bannerZoomTimerRef.current = null;
    }
    if (bannerPositionTimerRef.current !== null) {
      window.clearTimeout(bannerPositionTimerRef.current);
      bannerPositionTimerRef.current = null;
    }
    pendingBannerZoomRef.current = null;
    pendingBannerPositionRef.current = null;
    loadedBannerVersionRef.current = null;
    bannerFetchVersionRef.current = null;
    setHeroBannerImage(null);
    setSnapshot((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        heroBanner: {
          hasImage: false,
          fitMode: 'cover-center',
          zoom: 100,
          positionX: 50,
          positionY: 50,
          updatedAt: null,
        },
      },
    }));
    if (!canCallTools) {
      showToast('info', '已恢复默认横幅样式');
      return;
    }
    setSavingBanner(true);
    try {
      await callServer(
        'app_update_settings',
        {
          heroBannerImageDataUrl: null,
          heroBanner: { fitMode: 'cover-center', zoom: 100, positionX: 50, positionY: 50 },
        },
        { preserveDrafts: true }
      );
      showToast('info', '已恢复默认横幅并清理本地图片');
    } catch (err) {
      setHeroBannerImage(prevImage);
      loadedBannerVersionRef.current = prevConfig.updatedAt;
      setSnapshot((prev) => ({
        ...prev,
        settings: { ...prev.settings, heroBanner: prevConfig },
      }));
      showToast('danger', `恢复默认横幅失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSavingBanner(false);
    }
  }, [callServer, canCallTools, heroBannerConfig, heroBannerImage, showToast]);

  useEffect(() => {
    if (!canCallTools) return;
    const intervalMs = hasRunningTask ? 1500 : session.enabled ? 2500 : 3500;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshState({ background: true, preserveView: true });
      }
    }, intervalMs);

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshState({ background: true, preserveView: true });
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [canCallTools, hasRunningTask, refreshState, session.enabled]);

  const taskById = useMemo(
    () => new Map((session.tasks ?? []).map((t) => [t.id, t])),
    [session.tasks]
  );

  const runningTask: TaskRecord | undefined = useMemo(
    () => session.tasks?.find((t) => t.status === 'running'),
    [session.tasks]
  );

  const allTasks = session.tasks ?? [];
  const queueTotalPages = Math.max(1, Math.ceil(allTasks.length / TASK_PAGE_SIZE));
  const safeQueuePage = Math.min(Math.max(1, queuePage), queueTotalPages);
  const paginatedTasks = useMemo(() => {
    const start = (safeQueuePage - 1) * TASK_PAGE_SIZE;
    return allTasks.slice(start, start + TASK_PAGE_SIZE);
  }, [allTasks, safeQueuePage]);

  const allRecentTasks = snapshot.recentTasks ?? [];
  const recentTotalPages = Math.max(1, Math.ceil(allRecentTasks.length / TASK_PAGE_SIZE));
  const safeRecentTasksPage = Math.min(Math.max(1, recentTasksPage), recentTotalPages);
  const paginatedRecentTasks = useMemo(() => {
    const start = (safeRecentTasksPage - 1) * TASK_PAGE_SIZE;
    return allRecentTasks.slice(start, start + TASK_PAGE_SIZE);
  }, [allRecentTasks, safeRecentTasksPage]);

  useEffect(() => {
    setQueuePage(1);
  }, [session.conversationId]);

  const revealTaskInQueue = useCallback(
    (taskId: string) => {
      const idx = allTasks.findIndex((t) => t.id === taskId);
      if (idx >= 0) {
        setQueuePage(Math.floor(idx / TASK_PAGE_SIZE) + 1);
      }
    },
    [allTasks]
  );

  const selectedTask: TaskRecord | undefined = useMemo(() => {
    if (!session.tasks?.length) return undefined;
    if (selectedTaskId) {
      const found = session.tasks.find((t) => t.id === selectedTaskId);
      if (found) return found;
    }
    return session.tasks[0];
  }, [session.tasks, selectedTaskId]);

  const selectedRework = useMemo(
    () => (selectedTask ? resolveTaskReworkInfo(selectedTask, taskById) : null),
    [selectedTask, taskById]
  );

  useEffect(() => setShowEventLog(false), [session.conversationId, selectedTask?.id]);

  useEffect(() => {
    setReworkModel('');
    if (selectedTask?.engine === 'dsh') {
      setReworkDshEffort(selectedTask.dshEffort || session.dshEffort || 'off');
    }
  }, [selectedTask?.id, selectedTask?.engine, selectedTask?.dshEffort, session.dshEffort]);

  // Dynamic model catalog + presets merge
  const catalogBySlug = useMemo(() => {
    const map = new Map<string, ModelCatalogEntry>();
    for (const item of modelsCatalog) {
      map.set(item.slug, item);
    }
    return map;
  }, [modelsCatalog]);

  const effectiveModelSlug = useMemo(() => {
    const explicit = customModelMode ? customModelInput.trim() : session.model.trim();
    return explicit || env.localDefaultModel || globalCodexConfig?.model || '';
  }, [
    customModelInput,
    customModelMode,
    env.localDefaultModel,
    globalCodexConfig?.model,
    session.model,
  ]);

  const activeCatalogModel = useMemo(
    () => (effectiveModelSlug ? catalogBySlug.get(effectiveModelSlug) : undefined),
    [catalogBySlug, effectiveModelSlug]
  );

  const availableEfforts: ModelEffortOption[] = useMemo(() => {
    const base: ModelEffortOption[] = activeCatalogModel?.efforts?.length
      ? activeCatalogModel.efforts
      : FALLBACK_EFFORT_ORDER.map((lvl) => ({
          effort: lvl,
          description: EFFORT_META[lvl].desc,
        }));
    if (base.some((item) => item.effort === session.effort)) return base;
    return [
      ...base,
      {
        effort: session.effort,
        description: EFFORT_META[session.effort]?.desc || session.effort,
      },
    ];
  }, [activeCatalogModel, session.effort]);

  const activeEffortDescription = useMemo(() => {
    const fromCatalog = availableEfforts.find((item) => item.effort === session.effort)?.description;
    if (fromCatalog && fromCatalog !== session.effort) return fromCatalog;
    return EFFORT_META[session.effort]?.desc || session.effort;
  }, [availableEfforts, session.effort]);

  const mergedModelChoices = useMemo<SelectOption[]>(() => {
    const out: SelectOption[] = [];
    const seen = new Set<string>();

    for (const m of modelsCatalog) {
      if (seen.has(m.slug)) continue;
      seen.add(m.slug);
      const badges = [
        m.slug === env.localDefaultModel ? '本机默认' : '',
        m.supportsFast ? '⚡极速' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      out.push({
        value: m.slug,
        label: m.slug,
        badge: badges || undefined,
        hint: m.description || (m.displayName !== m.slug ? m.displayName : undefined),
        title: `${m.displayName} (${m.slug})`,
      });
    }

    for (const preset of settings.modelPresets || []) {
      const slug = preset.trim();
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      out.push({
        value: slug,
        label: slug,
        badge: slug === env.localDefaultModel ? '本机默认' : '预设',
      });
    }

    if (env.localDefaultModel && !seen.has(env.localDefaultModel)) {
      seen.add(env.localDefaultModel);
      out.push({
        value: env.localDefaultModel,
        label: env.localDefaultModel,
        badge: '本机默认',
      });
    }

    if (session.model && !seen.has(session.model)) {
      seen.add(session.model);
      out.push({
        value: session.model,
        label: session.model,
        badge: '当前',
      });
    }

    return out;
  }, [env.localDefaultModel, modelsCatalog, session.model, settings.modelPresets]);

  const effectiveModelLabel = session.model
    ? session.model
    : env.localDefaultModel
      ? `默认 (${env.localDefaultModel})`
      : '本机默认';

  const dshProviders = useMemo<DshProviderCatalog[]>(() => {
    const list = snapshot.dshCatalog?.providers;
    return list && list.length > 0 ? list : FALLBACK_DSH_PROVIDERS;
  }, [snapshot.dshCatalog?.providers]);

  const currentDshProviderId =
    session.dshProvider || settings.dshDefaultProvider || 'deepseek-official';

  const activeDshProvider = useMemo(
    () => dshProviders.find((p) => p.id === currentDshProviderId),
    [currentDshProviderId, dshProviders]
  );

  const dshProviderSelectOptions = useMemo<SelectOption[]>(() => {
    const out: SelectOption[] = [];
    const seen = new Set<string>();
    const desktopProv = snapshot.dshCatalog?.desktopDefault?.provider;
    for (const p of dshProviders) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      const badges = [
        p.id === 'deepseek-official' ? '官方' : '',
        p.id === desktopProv ? '桌面默认' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      out.push({
        value: p.id,
        label: p.displayName && p.displayName !== p.id ? `${p.displayName} (${p.id})` : p.id,
        badge: badges || undefined,
        hint: p.models.length > 0 ? `${p.models.length} 个可用模型` : '支持自定义模型',
        title: p.id,
      });
    }
    if (currentDshProviderId && !seen.has(currentDshProviderId)) {
      seen.add(currentDshProviderId);
      out.push({ value: currentDshProviderId, label: currentDshProviderId, badge: '当前' });
    }
    if (dshDefaultProviderDraft && !seen.has(dshDefaultProviderDraft)) {
      seen.add(dshDefaultProviderDraft);
      out.push({ value: dshDefaultProviderDraft, label: dshDefaultProviderDraft, badge: '默认' });
    }
    return out;
  }, [
    currentDshProviderId,
    dshDefaultProviderDraft,
    dshProviders,
    snapshot.dshCatalog?.desktopDefault?.provider,
  ]);

  const effectiveDshModelLabel = session.dshModel
    ? session.dshModel
    : settings.dshDefaultModel || 'deepseek-flash';

  const activeDshModelSlug = useMemo(() => {
    const explicit = dshCustomModelMode ? dshCustomModelInput.trim() : session.dshModel.trim();
    return explicit || settings.dshDefaultModel || 'deepseek-flash';
  }, [dshCustomModelInput, dshCustomModelMode, session.dshModel, settings.dshDefaultModel]);

  const activeDshModelEntry = useMemo(
    () => activeDshProvider?.models.find((m) => m.id === activeDshModelSlug),
    [activeDshModelSlug, activeDshProvider]
  );

  const dshReasoningDisabled = Boolean(
    activeDshModelEntry &&
      activeDshModelEntry.efforts.length === 0 &&
      !activeDshModelEntry.reasoningSupported
  );

  const dshAvailableEfforts = useMemo<DshReasoningEffort[]>(() => {
    if (dshReasoningDisabled) return [];
    const official = isOfficialDshProviderId(currentDshProviderId);
    const base: DshReasoningEffort[] = activeDshModelEntry?.efforts?.length
      ? activeDshModelEntry.efforts
      : official
        ? [...DSH_OFFICIAL_EFFORTS]
        : [...DSH_REASONING_EFFORTS];
    if (!official && session.dshEffort && !base.includes(session.dshEffort)) {
      return [...base, session.dshEffort];
    }
    return base;
  }, [activeDshModelEntry, currentDshProviderId, dshReasoningDisabled, session.dshEffort]);

  const dshEffortSelectOptions = useMemo<SelectOption[]>(
    () =>
      dshAvailableEfforts.map((lvl) => ({
        value: lvl,
        label: `dsh: ${lvl}`,
        badge: lvl === 'off' ? '推荐' : lvl === 'low' ? '替补' : undefined,
        hint: DSH_EFFORT_META[lvl].desc,
      })),
    [dshAvailableEfforts]
  );

  const allDshEffortOptions = useMemo<SelectOption[]>(
    () =>
      DSH_REASONING_EFFORTS.map((lvl) => ({
        value: lvl,
        label: lvl,
        badge: lvl === 'off' ? '默认' : lvl === 'low' ? '替补' : undefined,
        hint: DSH_EFFORT_META[lvl].desc,
      })),
    []
  );

  const mergedDshChoices = useMemo<SelectOption[]>(() => {
    const out: SelectOption[] = [];
    const seen = new Set<string>();
    const desktopModel =
      snapshot.dshCatalog?.desktopDefault?.provider === currentDshProviderId
        ? snapshot.dshCatalog?.desktopDefault?.model
        : undefined;

    for (const m of activeDshProvider?.models || []) {
      const slug = m.id.trim();
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      const badges = [
        slug === desktopModel ? '桌面默认' : slug === settings.dshDefaultModel ? '默认' : '',
        !m.reasoningSupported && m.efforts.length === 0 ? '无思考' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      out.push({
        value: slug,
        label: slug,
        badge: badges || undefined,
        hint: m.name && m.name !== slug ? m.name : undefined,
        title: m.name || slug,
      });
    }

    for (const raw of snapshot.dshUsage?.recentModels || []) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const slash = trimmed.indexOf('/');
      if (slash > 0) {
        if (trimmed.slice(0, slash) !== currentDshProviderId) continue;
      }
      const slug = slash > 0 ? trimmed.slice(slash + 1) : trimmed;
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      out.push({ value: slug, label: slug, badge: '最近' });
    }

    for (const preset of settings.dshModelPresets || []) {
      const slug = preset.trim();
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      out.push({
        value: slug,
        label: slug,
        badge: slug === settings.dshDefaultModel ? '默认' : '预设',
      });
    }

    if (settings.dshDefaultModel && !seen.has(settings.dshDefaultModel)) {
      seen.add(settings.dshDefaultModel);
      out.push({ value: settings.dshDefaultModel, label: settings.dshDefaultModel, badge: '默认' });
    }
    if (session.dshModel && !seen.has(session.dshModel)) {
      seen.add(session.dshModel);
      out.push({ value: session.dshModel, label: session.dshModel, badge: '当前' });
    }
    return out;
  }, [
    activeDshProvider?.models,
    currentDshProviderId,
    session.dshModel,
    settings.dshDefaultModel,
    settings.dshModelPresets,
    snapshot.dshCatalog?.desktopDefault?.model,
    snapshot.dshCatalog?.desktopDefault?.provider,
    snapshot.dshUsage?.recentModels,
  ]);

  const setupDshModelSelectOptions = useMemo<SelectOption[]>(
    () => [
      ...mergedDshChoices,
      { value: '__custom__', label: '自定义模型 ID...', hint: '手动输入当前渠道的模型名' },
    ],
    [mergedDshChoices]
  );

  const compactDshModelSelectOptions = useMemo<SelectOption[]>(
    () =>
      mergedDshChoices.length > 0
        ? mergedDshChoices
        : [{ value: 'deepseek-flash', label: 'deepseek-flash', badge: '默认' }],
    [mergedDshChoices]
  );

  const globalDshProviderCatalog = useMemo(
    () => dshProviders.find((p) => p.id === (dshDefaultProviderDraft || 'deepseek-official')),
    [dshDefaultProviderDraft, dshProviders]
  );

  const globalDshModelSelectOptions = useMemo<SelectOption[]>(() => {
    const out: SelectOption[] = [];
    const seen = new Set<string>();
    const provId = dshDefaultProviderDraft || 'deepseek-official';
    const desktopModel =
      snapshot.dshCatalog?.desktopDefault?.provider === provId
        ? snapshot.dshCatalog?.desktopDefault?.model
        : undefined;

    for (const m of globalDshProviderCatalog?.models || []) {
      const slug = m.id.trim();
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      const badges = [
        slug === desktopModel ? '桌面默认' : slug === 'deepseek-flash' ? '推荐' : '',
        !m.reasoningSupported && m.efforts.length === 0 ? '无思考' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      out.push({
        value: slug,
        label: slug,
        badge: badges || undefined,
        hint: m.name && m.name !== slug ? m.name : undefined,
        title: m.name || slug,
      });
    }

    for (const raw of snapshot.dshUsage?.recentModels || []) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const slash = trimmed.indexOf('/');
      if (slash > 0 && trimmed.slice(0, slash) !== provId) continue;
      const slug = slash > 0 ? trimmed.slice(slash + 1) : trimmed;
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      out.push({ value: slug, label: slug, badge: '最近' });
    }

    for (const preset of dshPresetsDraft || []) {
      const slug = preset.trim();
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      out.push({ value: slug, label: slug, badge: '预设' });
    }

    const currentDraft = dshDefaultModelDraft.trim();
    if (!globalDshCustomModelMode && currentDraft && !seen.has(currentDraft)) {
      seen.add(currentDraft);
      out.push({ value: currentDraft, label: currentDraft, badge: '当前' });
    }

    out.push({
      value: '__custom__',
      label: '自定义模型 ID...',
      hint: '手动输入任意 DSH / Qwen 模型名',
    });
    return out;
  }, [
    dshDefaultModelDraft,
    dshDefaultProviderDraft,
    dshPresetsDraft,
    globalDshCustomModelMode,
    globalDshProviderCatalog?.models,
    snapshot.dshCatalog?.desktopDefault?.model,
    snapshot.dshCatalog?.desktopDefault?.provider,
    snapshot.dshUsage?.recentModels,
  ]);

  const reworkDshEffortOptions = useMemo<SelectOption[]>(() => {
    const provId = selectedTask?.dshProvider || currentDshProviderId;
    const prov = dshProviders.find((p) => p.id === provId);
    const modelSlug = reworkModel.trim() || selectedTask?.model || activeDshModelSlug;
    const entry = prov?.models.find((m) => m.id === modelSlug);
    const official = isOfficialDshProviderId(provId);
    const list: DshReasoningEffort[] = entry?.efforts?.length
      ? entry.efforts
      : official
        ? [...DSH_OFFICIAL_EFFORTS]
        : [...DSH_REASONING_EFFORTS];
    const merged =
      !official && reworkDshEffort && !list.includes(reworkDshEffort)
        ? [...list, reworkDshEffort]
        : list;
    return merged.map((lvl) => ({
      value: lvl,
      label: lvl,
      badge: lvl === 'off' ? '推荐' : undefined,
      hint: DSH_EFFORT_META[lvl].desc,
    }));
  }, [
    activeDshModelSlug,
    currentDshProviderId,
    dshProviders,
    reworkDshEffort,
    reworkModel,
    selectedTask?.dshProvider,
    selectedTask?.model,
  ]);

  const sessionDshThinkingOptions = useMemo(
    () => ensureThinkingOption(DSH_MAX_THINKING_OPTIONS, session.dshMaxThinkingSec ?? 60),
    [session.dshMaxThinkingSec]
  );
  const globalDshThinkingOptions = useMemo(
    () => ensureThinkingOption(DSH_MAX_THINKING_OPTIONS, settings.dshMaxThinkingSec ?? 60),
    [settings.dshMaxThinkingSec]
  );

  const managedSessions = useMemo<SessionListItem[]>(() => {
    const list = (snapshot.availableSessions ?? []).filter((s) => s.enabled);
    if (list.length > 0) {
      return [...list].sort(
        (a, b) =>
          Number(b.isCurrentActive) - Number(a.isCurrentActive) ||
          Date.parse(b.updatedAt || '0') - Date.parse(a.updatedAt || '0')
      );
    }
    if (session.enabled && hasBoundConversation) {
      return [
        {
          conversationId: session.conversationId,
          title: sessionTitle,
          enabled: true,
          workspaceDir: session.workspaceDir,
          taskCount: session.tasks?.length ?? 0,
          updatedAt: session.updatedAt,
          isCurrentActive: session.conversationId === snapshot.activeConversationId,
        },
      ];
    }
    return [];
  }, [
    hasBoundConversation,
    session.conversationId,
    session.enabled,
    session.tasks?.length,
    session.updatedAt,
    session.workspaceDir,
    sessionTitle,
    snapshot.activeConversationId,
    snapshot.availableSessions,
  ]);

  const isPinnedOtherConversation = Boolean(
    pinnedConversationId &&
      snapshot.activeConversationId &&
      pinnedConversationId !== snapshot.activeConversationId
  );

  const sessionSelectOptions = useMemo<SelectOption[]>(() => {
    const available = snapshot.availableSessions ?? [];
    const activeMeta =
      available.find((s) => s.isCurrentActive) ||
      (snapshot.activeConversationId
        ? available.find((s) => s.conversationId === snapshot.activeConversationId)
        : undefined);
    const activeLabel =
      activeMeta?.title?.trim() || (!pinnedConversationId && hasBoundConversation ? sessionTitle : '');
    const activeManaged = activeMeta?.enabled ?? (!pinnedConversationId && session.enabled);
    const base: SelectOption[] = [
      {
        value: '',
        label: activeLabel ? `自动跟随 · ${activeLabel}` : '自动跟随当前活跃会话',
        badge: ['跟随', activeManaged ? '托管中' : ''].filter(Boolean).join(' · '),
        hint: '切换查看对话或发消息时自动同步到当前对话',
        title: activeLabel ? `自动跟随当前活跃会话：${activeLabel}` : '自动跟随当前活跃会话',
      },
    ];
    const sorted = [...available].sort((a, b) => {
      const score = (item: SessionListItem) =>
        (item.enabled ? 2 : 0) + (item.isCurrentActive ? 1 : 0);
      return (
        score(b) - score(a) ||
        Date.parse(b.updatedAt || '0') - Date.parse(a.updatedAt || '0')
      );
    });
    for (const s of sorted) {
      const badges = [s.enabled ? '托管中' : '', s.isCurrentActive ? '活跃' : '']
        .filter(Boolean)
        .join(' · ');
      base.push({
        value: s.conversationId,
        label: s.title?.trim() || '未命名对话',
        badge: badges || undefined,
        hint: `${workspaceName(s.workspaceDir)} · ${s.taskCount} 个任务`,
        title: `${s.title?.trim() || '未命名对话'} (${s.conversationId})`,
      });
    }
    return base;
  }, [
    hasBoundConversation,
    pinnedConversationId,
    session.enabled,
    sessionTitle,
    snapshot.activeConversationId,
    snapshot.availableSessions,
  ]);

  const setupModelSelectOptions = useMemo<SelectOption[]>(
    () => [
      {
        value: '',
        label: env.localDefaultModel
          ? `跟随本机默认 (${env.localDefaultModel})`
          : '跟随本机 Codex 默认配置',
        badge: '默认',
      },
      ...mergedModelChoices,
      { value: '__custom__', label: '自定义模型 ID...', hint: '手动输入任意模型名称' },
    ],
    [env.localDefaultModel, mergedModelChoices]
  );

  const compactModelSelectOptions = useMemo<SelectOption[]>(
    () => [
      {
        value: '',
        label: env.localDefaultModel ? `默认 (${env.localDefaultModel})` : '本机默认',
      },
      ...mergedModelChoices,
    ],
    [env.localDefaultModel, mergedModelChoices]
  );

  const reworkModelSelectOptions = useMemo<SelectOption[]>(
    () => [{ value: '', label: '跟随当前模型' }, ...mergedModelChoices],
    [mergedModelChoices]
  );

  const effortSelectOptions = useMemo<SelectOption[]>(
    () =>
      availableEfforts.map((item) => ({
        value: item.effort,
        label: `effort: ${item.effort}`,
        badge: activeCatalogModel?.defaultEffort === item.effort ? '推荐' : undefined,
        hint:
          item.description && item.description !== item.effort
            ? item.description
            : EFFORT_META[item.effort]?.desc,
      })),
    [activeCatalogModel?.defaultEffort, availableEfforts]
  );

  const allEffortOptions = useMemo<SelectOption[]>(
    () =>
      REASONING_EFFORTS.map((lvl) => ({
        value: lvl,
        label: lvl,
        hint: EFFORT_META[lvl].desc,
      })),
    []
  );

  const reworkEffortOptions = useMemo<SelectOption[]>(() => {
    const targetSlug = reworkModel.trim() || effectiveModelSlug;
    const targetEntry = targetSlug ? catalogBySlug.get(targetSlug) : undefined;
    const list: ModelEffortOption[] = targetEntry?.efforts?.length
      ? targetEntry.efforts
      : FALLBACK_EFFORT_ORDER.map((lvl) => ({ effort: lvl, description: EFFORT_META[lvl].desc }));
    const merged = list.some((i) => i.effort === reworkEffort)
      ? list
      : [...list, { effort: reworkEffort, description: EFFORT_META[reworkEffort]?.desc || reworkEffort }];
    return merged.map((item) => ({
      value: item.effort,
      label: item.effort,
      hint:
        item.description && item.description !== item.effort
          ? item.description
          : EFFORT_META[item.effort]?.desc,
    }));
  }, [catalogBySlug, effectiveModelSlug, reworkEffort, reworkModel]);

  const sessionIdleTimeoutOptions = useMemo(
    () => ensureTimeoutOption(IDLE_TIMEOUT_OPTIONS, session.idleTimeoutSec ?? 300),
    [session.idleTimeoutSec]
  );
  const sessionTotalTimeoutOptions = useMemo(
    () => ensureTimeoutOption(TOTAL_TIMEOUT_OPTIONS, session.maxTotalTimeoutSec ?? 1800),
    [session.maxTotalTimeoutSec]
  );
  const globalIdleTimeoutOptions = useMemo(
    () => ensureTimeoutOption(IDLE_TIMEOUT_OPTIONS, settings.idleTimeoutSec ?? 300),
    [settings.idleTimeoutSec]
  );
  const globalTotalTimeoutOptions = useMemo(
    () => ensureTimeoutOption(TOTAL_TIMEOUT_OPTIONS, settings.maxTotalTimeoutSec ?? 1800),
    [settings.maxTotalTimeoutSec]
  );

  const handleRefreshQuota = useCallback(async () => {
    if (!canCallTools || refreshingQuota) return;
    setRefreshingQuota(true);
    try {
      const convId = pinRef.current || (hasBoundConversation ? session.conversationId : '');
      const result = await callServer(
        'app_refresh_quota',
        convId ? { conversationId: convId } : {}
      );
      if (result?.quota?.warning) {
        showToast('warning', result.quota.warning);
      } else if (result?.quota?.source === 'live-rpc') {
        showToast('success', '已通过 codex app-server 刷新实时额度');
      } else {
        showToast('info', '已重新读取本地额度快照');
      }
    } catch (err) {
      showToast('danger', `刷新额度失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRefreshingQuota(false);
    }
  }, [callServer, canCallTools, hasBoundConversation, refreshingQuota, session.conversationId, showToast]);

  const handleRefreshDshBalance = useCallback(async () => {
    if (!canCallTools || refreshingDshBalance) return;
    setRefreshingDshBalance(true);
    try {
      const convId = pinRef.current || (hasBoundConversation ? session.conversationId : '');
      const result = await callServer('app_refresh_quota', {
        ...(convId ? { conversationId: convId } : {}),
        target: 'dsh',
      });
      if (result?.dshUsage?.warning) {
        showToast('warning', result.dshUsage.warning);
      } else if (result?.dshUsage?.source === 'live-account') {
        showToast('success', '已通过 ~/.dsh 登录态刷新 DeepSeek 实时余额');
      } else if (result?.dshUsage?.source === 'live-api') {
        showToast('success', '已通过 DeepSeek API Key 刷新实时余额');
      } else {
        showToast('info', '已重新读取 ~/.dsh 本地余额账本');
      }
    } catch (err) {
      showToast('danger', `刷新 DeepSeek 余额失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRefreshingDshBalance(false);
    }
  }, [
    callServer,
    canCallTools,
    hasBoundConversation,
    refreshingDshBalance,
    session.conversationId,
    showToast,
  ]);

  const handleSyncGlobalConfig = useCallback(async () => {
    if (!canCallTools || syncingGlobalConfig) return;
    if (!effectiveModelSlug) {
      showToast('warning', '请先选择具体模型，再同步到本机 ~/.codex/config.toml');
      return;
    }
    setSyncingGlobalConfig(true);
    try {
      const convId = pinRef.current || (hasBoundConversation ? session.conversationId : '');
      const res = await callServer('app_sync_global_config', {
        ...(convId ? { conversationId: convId } : {}),
        model: effectiveModelSlug,
        effort: session.effort,
        fastMode: session.fastMode,
      });
      const bakHint = res?.backupPath ? '（原配置已自动备份为 .bak）' : '';
      showToast(
        'success',
        `已同步 ${effectiveModelSlug} · ${session.effort}${session.fastMode ? ' · 极速' : ''} 到全局 config.toml${bakHint}`
      );
    } catch (err) {
      showToast('danger', `同步全局配置失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSyncingGlobalConfig(false);
    }
  }, [
    callServer,
    canCallTools,
    effectiveModelSlug,
    hasBoundConversation,
    session.conversationId,
    session.effort,
    session.fastMode,
    showToast,
    syncingGlobalConfig,
  ]);

  async function handleCancelTask(taskId: string) {
    if (!canCallTools || !hasBoundConversation || cancellingTaskId) return;
    setCancellingTaskId(taskId);
    try {
      const result = await callServer('app_cancel_task', {
        conversationId: session.conversationId,
        taskId,
      });
      if (result?.task?.id !== taskId) throw new Error('未收到任务状态，请刷新后重试');
      if (result.task.status === 'completed') showToast('info', '任务已完成');
      else if (result.task.status === 'running') showToast('info', '已请求中止任务，正在等待退出');
      else showToast('success', '任务已停止');
    } catch (err) {
      showToast('danger', `中止失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setCancellingTaskId(null);
    }
  }

  const updateSessionField = useCallback(
    async (patch: Partial<ConversationSession>) => {
      const normalizedPatch = { ...patch };
      if (
        normalizedPatch.idleTimeoutSec !== undefined &&
        normalizedPatch.maxTotalTimeoutSec === undefined &&
        normalizedPatch.idleTimeoutSec > (session.maxTotalTimeoutSec ?? 1800)
      ) {
        normalizedPatch.maxTotalTimeoutSec = normalizedPatch.idleTimeoutSec;
      }

      setSnapshot((prev) => ({
        ...prev,
        session: { ...prev.session, ...normalizedPatch },
      }));

      if (!canCallTools || !hasBoundConversation) {
        return;
      }

      setBusy(true);
      try {
        await callServer('app_update_session', {
          conversationId: session.conversationId,
          ...normalizedPatch,
        });
        showToast('success', '当前对话配置已保存');
      } catch (err) {
        showToast('danger', `保存失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setBusy(false);
      }
    },
    [
      canCallTools,
      callServer,
      hasBoundConversation,
      session.conversationId,
      session.maxTotalTimeoutSec,
      showToast,
    ]
  );

  const handleSwitchDshProvider = useCallback(
    async (nextProvider: string) => {
      const prov = dshProviders.find((p) => p.id === nextProvider);
      const currentModel = dshCustomModelMode ? dshCustomModelInput.trim() : session.dshModel;
      const hasCurrent = prov?.models.some((m) => m.id === currentModel);
      const nextModel = hasCurrent
        ? currentModel
        : prov?.models[0]?.id || currentModel || settings.dshDefaultModel || 'deepseek-flash';
      const targetEntry = prov?.models.find((m) => m.id === nextModel);
      const allowedEfforts: DshReasoningEffort[] = targetEntry?.efforts?.length
        ? targetEntry.efforts
        : isOfficialDshProviderId(nextProvider)
          ? DSH_OFFICIAL_EFFORTS
          : [...DSH_REASONING_EFFORTS];
      const nextEffort: DshReasoningEffort = allowedEfforts.includes(session.dshEffort)
        ? session.dshEffort
        : 'off';
      setDshCustomModelMode(false);
      await updateSessionField({
        dshProvider: nextProvider,
        dshModel: nextModel,
        dshEffort: nextEffort,
      });
    },
    [
      dshCustomModelInput,
      dshCustomModelMode,
      dshProviders,
      session.dshEffort,
      session.dshModel,
      settings.dshDefaultModel,
      updateSessionField,
    ]
  );

  const handleDisableManagedSession = useCallback(
    async (target: SessionListItem) => {
      const app = appRef.current;
      if (!app || !canCallTools || disablingSessionId) return;
      const label = shortSessionName(target.title, target.conversationId);
      setDisablingSessionId(target.conversationId);
      try {
        const res = await app.callServerTool({
          name: 'app_update_session',
          arguments: { conversationId: target.conversationId, enabled: false },
        });
        if (res.isError) {
          throw new Error(res.content.find((item) => item.type === 'text')?.text || '关闭失败');
        }
        setSnapshot((prev) => ({
          ...prev,
          session:
            prev.session.conversationId === target.conversationId
              ? { ...prev.session, enabled: false }
              : prev.session,
          availableSessions: prev.availableSessions?.map((s) =>
            s.conversationId === target.conversationId ? { ...s, enabled: false } : s
          ),
          stats: prev.stats
            ? {
                ...prev.stats,
                activeConversations: Math.max(0, prev.stats.activeConversations - 1),
              }
            : prev.stats,
        }));
        showToast('info', `已关闭「${label}」的托管模式`);
        void refreshState({ background: true, preserveView: true });
      } catch (err) {
        showToast('danger', `关闭「${label}」托管失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setDisablingSessionId(null);
      }
    },
    [canCallTools, disablingSessionId, refreshState, showToast]
  );

  const handleDisableAllManagedSessions = useCallback(async () => {
    const app = appRef.current;
    if (!app || !canCallTools || disablingSessionId || managedSessions.length === 0) return;
    setDisablingSessionId('__all__');
    const targets = [...managedSessions];
    let closed = 0;
    try {
      for (const item of targets) {
        const res = await app.callServerTool({
          name: 'app_update_session',
          arguments: { conversationId: item.conversationId, enabled: false },
        });
        if (!res.isError) closed++;
      }
      setSnapshot((prev) => ({
        ...prev,
        session: targets.some((t) => t.conversationId === prev.session.conversationId)
          ? { ...prev.session, enabled: false }
          : prev.session,
        availableSessions: prev.availableSessions?.map((s) => ({ ...s, enabled: false })),
        stats: prev.stats ? { ...prev.stats, activeConversations: 0 } : prev.stats,
      }));
      showToast('info', `已关闭全部 ${closed} 个对话的托管模式`);
      void refreshState({ background: true, preserveView: true });
    } catch (err) {
      showToast('danger', `批量关闭托管失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setDisablingSessionId(null);
    }
  }, [canCallTools, disablingSessionId, managedSessions, refreshState, showToast]);

  const handleToggleFrontendEdits = useCallback(
    async (nextAllowed: boolean) => {
      const previous = Boolean(session.allowFrontendEdits);
      const label = shortSessionName(sessionTitle, session.conversationId);
      setSnapshot((prev) => ({
        ...prev,
        session: { ...prev.session, allowFrontendEdits: nextAllowed },
      }));

      if (!canCallTools || !hasBoundConversation) {
        showToast(
          'info',
          nextAllowed
            ? `已预设「${label}」开启前端 UI 设计（绑定会话或开启托管后生效）`
            : `已预设「${label}」关闭前端 UI 设计（开启托管后将为纯只读模式）`
        );
        return;
      }

      setBusy(true);
      try {
        await callServer(
          'app_update_session',
          {
            conversationId: session.conversationId,
            allowFrontendEdits: nextAllowed,
          },
          { preserveDrafts: true }
        );
        showToast(
          nextAllowed ? 'success' : 'info',
          session.enabled
            ? nextAllowed
              ? `已开启「${label}」前端 UI 设计：可直接编辑前端白名单文件`
              : `已关闭「${label}」前端 UI 设计：已切换为托管纯只读模式`
            : nextAllowed
              ? `已预设「${label}」前端 UI 设计开启（开启托管后生效）`
              : `已预设「${label}」前端 UI 设计关闭（开启托管后将为纯只读模式）`
        );
      } catch (err) {
        setSnapshot((prev) => ({
          ...prev,
          session: { ...prev.session, allowFrontendEdits: previous },
        }));
        showToast('danger', `保存失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setBusy(false);
      }
    },
    [
      callServer,
      canCallTools,
      hasBoundConversation,
      session.allowFrontendEdits,
      session.conversationId,
      session.enabled,
      sessionTitle,
      showToast,
    ]
  );

  const handleToggleConversation = useCallback(
    async (nextEnabled: boolean) => {
      const targetModel = customModelMode ? customModelInput.trim() : session.model;
      const targetDshModel =
        (dshCustomModelMode ? dshCustomModelInput.trim() : session.dshModel) ||
        settings.dshDefaultModel ||
        'deepseek-flash';
      const allowFrontend = Boolean(session.allowFrontendEdits);
      const label = shortSessionName(sessionTitle, session.conversationId);

      if (canCallTools && hasBoundConversation) {
        await updateSessionField({
          enabled: nextEnabled,
          allowFrontendEdits: allowFrontend,
          engine: currentEngine,
          model: targetModel,
          dshProvider: currentDshProviderId,
          dshModel: targetDshModel,
          dshEffort: session.dshEffort,
          dshMaxThinkingSec: session.dshMaxThinkingSec,
          effort: session.effort,
          sandbox: session.sandbox,
          fastMode: session.fastMode,
          disableNodeRepl: session.disableNodeRepl,
          idleTimeoutSec: session.idleTimeoutSec,
          maxTotalTimeoutSec: session.maxTotalTimeoutSec,
        });
        showToast(
          nextEnabled ? 'success' : 'info',
          nextEnabled
            ? allowFrontend
              ? `已开启「${label}」托管（${currentEngine === 'dsh' ? 'DSH' : 'Codex'}，前端可写）`
              : `已开启「${label}」托管（${currentEngine === 'dsh' ? 'DSH' : 'Codex'}，纯只读模式）`
            : `已关闭「${label}」托管（已恢复普通模式）`
        );
        if (nextEnabled) setActiveView('console');
        return;
      }

      if (canMessage && appRef.current) {
        const modelText =
          currentEngine === 'dsh'
            ? `DSH 引擎，渠道 ${currentDshProviderId}，模型 ${targetDshModel}，推理档位 ${session.dshEffort}`
            : targetModel
              ? `模型 ${targetModel}，思考程度 ${session.effort}`
              : `本机默认模型，思考程度 ${session.effort}`;
        const frontendText = allowFrontend ? '，并开启前端 UI 设计权限（allowFrontendEdits: true）' : '';
        const msg = nextEnabled
          ? `请在本对话开启托管模式（${modelText}，沙箱 ${session.sandbox}${frontendText}），调用 codex_session_configure 锁定当前会话。`
          : '请关闭本对话的 Codex 托管模式，恢复普通模式。';
        setBusy(true);
        try {
          await appRef.current.sendMessage({
            role: 'user',
            content: [{ type: 'text', text: msg }],
          });
          showToast('info', '已发送启停指令到当前对话，正在绑定会话...');
        } catch (err) {
          showToast('danger', `发送失败：${err instanceof Error ? err.message : String(err)}`);
        } finally {
          setBusy(false);
        }
        return;
      }

      setSnapshot((prev) => ({
        ...prev,
        session: {
          ...prev.session,
          enabled: nextEnabled,
          allowFrontendEdits: allowFrontend,
          engine: currentEngine,
          model: targetModel,
          dshProvider: currentDshProviderId,
          dshModel: targetDshModel,
          dshEffort: session.dshEffort,
          dshMaxThinkingSec: session.dshMaxThinkingSec,
        },
      }));
      if (nextEnabled) setActiveView('console');
    },
    [
      canCallTools,
      canMessage,
      currentDshProviderId,
      currentEngine,
      customModelInput,
      customModelMode,
      dshCustomModelInput,
      dshCustomModelMode,
      hasBoundConversation,
      session.allowFrontendEdits,
      session.conversationId,
      session.disableNodeRepl,
      session.dshEffort,
      session.dshMaxThinkingSec,
      session.dshModel,
      session.effort,
      session.fastMode,
      session.idleTimeoutSec,
      session.maxTotalTimeoutSec,
      session.model,
      session.sandbox,
      sessionTitle,
      settings.dshDefaultModel,
      showToast,
      updateSessionField,
    ]
  );

  const handleOpenFileInPane = useCallback(
    async (filePath: string) => {
      const app = appRef.current;
      if (!app || !connected) return;
      const uri = toFileUri(session.workspaceDir, filePath);
      try {
        await app.request(
          {
            method: 'com.google.antigravity/toggle-aux-pane',
            params: { tabType: 'fileView', uri },
          } as unknown as Parameters<McpApp['request']>[0],
          z
            .object({ isError: z.boolean().optional() })
            .passthrough() as unknown as Parameters<McpApp['request']>[1]
        );
      } catch {
        showToast('warning', `无法在侧边栏直接打开 ${filePath}`);
      }
    },
    [connected, session.workspaceDir, showToast]
  );

  const handleLoadFullTaskDetail = useCallback(
    async (taskId: string, conversationIdOverride?: string) => {
      const targetConvId = conversationIdOverride || session.conversationId;
      setSelectedTaskId(taskId);
      if (!canCallTools || !targetConvId) return;
      setBusy(true);
      try {
        const res = await appRef.current?.callServerTool({
          name: 'app_get_task_detail',
          arguments: { conversationId: targetConvId, taskId },
        });
        const detail = extractSnapshot(res) as { task?: TaskRecord } | null;
        if (detail?.task?.id === taskId && activeConversationRef.current === targetConvId) {
          setSnapshot((prev) => ({
            ...prev,
            session: {
              ...prev.session,
              tasks: prev.session.tasks.map((t) => (t.id === taskId ? detail.task! : t)),
            },
          }));
        }
      } finally {
        setBusy(false);
      }
    },
    [canCallTools, session.conversationId]
  );

  const handleJumpToTask = useCallback(
    async (taskId: string, opts: { conversationId?: string; view?: ViewKey } = {}) => {
      const targetConvId = opts.conversationId?.trim();
      const targetView = opts.view;
      if (isGlobalSurface) {
        setGlobalTab('session');
      }
      if (!targetConvId || targetConvId === session.conversationId) {
        if (targetView) setActiveView(targetView);
        revealTaskInQueue(taskId);
        await handleLoadFullTaskDetail(taskId);
        return;
      }
      pendingTaskJumpRef.current = {
        conversationId: targetConvId,
        taskId,
        view: targetView ?? 'console',
      };
      pinRef.current = targetConvId;
      setPinnedConversationId(targetConvId);
      if (targetView) setActiveView(targetView);
      const refreshed = await refreshState();
      if (refreshed?.session?.conversationId === targetConvId) {
        await handleLoadFullTaskDetail(taskId, targetConvId);
      } else {
        pendingTaskJumpRef.current = null;
      }
    },
    [handleLoadFullTaskDetail, isGlobalSurface, refreshState, revealTaskInQueue, session.conversationId]
  );

  const handleSendRework = useCallback(async () => {
    if (!selectedTask) return;
    if (!canMessage || !appRef.current) {
      showToast('info', '请在对话中发送返工要求');
      return;
    }
    const isDshTask = selectedTask.engine === 'dsh';
    const modelPart = reworkModel ? `，模型 ${reworkModel}` : '';
    const dshProviderPart = selectedTask.dshProvider
      ? `, dshProvider: "${selectedTask.dshProvider}"`
      : '';
    const text = isDshTask
      ? `请按审查意见对 DSH 任务 ${selectedTask.id}（${selectedTask.title}）派发返工单（engine: "dsh", resume: true, reworkOfTaskId: "${selectedTask.id}"${dshProviderPart}, dshEffort: "${reworkDshEffort}"${modelPart}）。`
      : `请按审查意见对任务 ${selectedTask.id}（${selectedTask.title}）派发 Codex 返工单（resume: true, reworkOfTaskId: "${selectedTask.id}"，思考程度 ${reworkEffort}${modelPart}）。`;
    await appRef.current.sendMessage({
      role: 'user',
      content: [{ type: 'text', text }],
    });
    showToast('info', `已向对话发送 ${selectedTask.id.slice(0, 8)} 返工指令`);
  }, [canMessage, reworkDshEffort, reworkEffort, reworkModel, selectedTask, showToast]);

  const handleApproveTask = useCallback(async () => {
    if (!selectedTask) return;
    if (!canMessage || !appRef.current) {
      showToast('success', `已标记 ${selectedTask.id.slice(0, 8)} 审查通过`);
      return;
    }
    await appRef.current.sendMessage({
      role: 'user',
      content: [
        {
          type: 'text',
          text: `任务 ${selectedTask.id}（${selectedTask.title}）我已确认验收通过，请调用 codex_review_verdict 标记为 approved 并继续下一步。`,
        },
      ],
    });
    showToast('success', `已向对话发送 ${selectedTask.id.slice(0, 8)} 验收确认`);
  }, [canMessage, selectedTask, showToast]);

  const handleSaveGlobalSettings = useCallback(async () => {
    const idle = settings.idleTimeoutSec ?? 300;
    const total = Math.max(idle, settings.maxTotalTimeoutSec ?? 1800);
    const payload: Partial<GlobalSettings> = {
      defaultEngine: settings.defaultEngine ?? 'codex',
      dshBinaryPath: dshBinaryDraft.trim(),
      dshDefaultProvider: dshDefaultProviderDraft.trim() || 'deepseek-official',
      dshDefaultModel: dshDefaultModelDraft.trim() || 'deepseek-flash',
      dshDefaultEffort: settings.dshDefaultEffort ?? 'off',
      dshMaxThinkingSec: settings.dshMaxThinkingSec ?? 60,
      dshModelPresets: dshPresetsDraft,
      accentTheme: settings.accentTheme ?? 'indigo',
      allowBrowserSubagent: Boolean(settings.allowBrowserSubagent),
      defaultAllowFrontendEdits: Boolean(settings.defaultAllowFrontendEdits),
      offPeak: offPeakDraft,
      defaultModel: settings.defaultModel,
      defaultEffort: settings.defaultEffort,
      defaultSandbox: settings.defaultSandbox,
      fastMode: settings.fastMode,
      disableNodeRepl: settings.disableNodeRepl,
      idleTimeoutSec: idle,
      maxTotalTimeoutSec: total,
      autoResume: settings.autoResume,
      skipGitRepoCheck: settings.skipGitRepoCheck,
      strictReadOnly: settings.strictReadOnly,
      modelPresets: presetsDraft,
      readOnlyAllowlist: allowlistDraft,
      frontendExtensions: frontendExtDraft,
      frontendDirectories: frontendDirDraft,
    };

    if (canCallTools) {
      setBusy(true);
      try {
        const saved = await callServer('app_update_settings', payload);
        dirtyRef.current.globalSettings = false;
        dirtyRef.current.presets = false;
        dirtyRef.current.dshPresets = false;
        dirtyRef.current.dshBinary = false;
        dirtyRef.current.dshDefaultProvider = false;
        dirtyRef.current.dshDefaultModel = false;
        dirtyRef.current.offPeak = false;
        dirtyRef.current.allowlist = false;
        dirtyRef.current.frontendExt = false;
        dirtyRef.current.frontendDir = false;
        if (saved?.settings) {
          setPresetsDraft(saved.settings.modelPresets || []);
          setDshPresetsDraft(saved.settings.dshModelPresets || []);
          setDshBinaryDraft(saved.settings.dshBinaryPath || '');
          setDshDefaultProviderDraft(saved.settings.dshDefaultProvider || 'deepseek-official');
          setDshDefaultModelDraft(saved.settings.dshDefaultModel || 'deepseek-flash');
          setOffPeakDraft(saved.settings.offPeak);
          setAllowlistDraft(saved.settings.readOnlyAllowlist || []);
          setFrontendExtDraft(saved.settings.frontendExtensions || []);
          setFrontendDirDraft(saved.settings.frontendDirectories || []);
        }
        showToast('success', '全局默认策略已保存');
      } catch (err) {
        showToast('danger', `保存失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setBusy(false);
      }
    } else {
      setSnapshot((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...payload },
      }));
      showToast('success', '全局默认策略已更新（预览）');
    }
  }, [
    allowlistDraft,
    callServer,
    canCallTools,
    dshBinaryDraft,
    dshDefaultModelDraft,
    dshDefaultProviderDraft,
    dshPresetsDraft,
    frontendDirDraft,
    frontendExtDraft,
    offPeakDraft,
    presetsDraft,
    settings,
    showToast,
  ]);

  const handleRecheckEnv = useCallback(async () => {
    if (!canCallTools) return;
    setBusy(true);
    try {
      await callServer('app_check_environment', {});
      showToast('info', '已重新检测本机 Codex 与 DSH CLI 环境');
    } finally {
      setBusy(false);
    }
  }, [callServer, canCallTools, showToast]);

  const previewCommand = useMemo(() => {
    if (currentEngine === 'dsh') {
      const perm = session.sandbox === 'read-only' ? 'read-only' : 'workspace-write';
      const effortText = dshReasoningDisabled ? 'disabled' : session.dshEffort || 'off';
      const thinkSec = session.dshMaxThinkingSec ?? 60;
      const thinkPart = thinkSec > 0 ? ` · 熔断=${thinkSec}s` : '';
      return `DSH_PERMISSION_MODE=${perm} dsh --profile headless --patch <overlay.yml> --json -  # ${currentDshProviderId}/${activeDshModelSlug} · effort=${effortText}${thinkPart}`;
    }
    const m = customModelMode ? customModelInput.trim() : session.model;
    const parts = ['codex exec'];
    if (m) parts.push(`-m ${m}`);
    parts.push(`--effort ${session.effort}`);
    if (session.fastMode) parts.push('-c service_tier="priority"');
    if (session.disableNodeRepl) parts.push('-c mcp_servers.node_repl.enabled=false');
    if (session.sandbox === 'approve-for-me') {
      parts.push('--approve-for-me');
    } else {
      parts.push(`-s ${session.sandbox}`);
    }
    if (session.skipGitRepoCheck) parts.push('--skip-git-repo-check');
    return parts.join(' ');
  }, [
    activeDshModelSlug,
    currentDshProviderId,
    currentEngine,
    customModelInput,
    customModelMode,
    dshReasoningDisabled,
    session.disableNodeRepl,
    session.dshEffort,
    session.dshMaxThinkingSec,
    session.effort,
    session.fastMode,
    session.model,
    session.sandbox,
    session.skipGitRepoCheck,
  ]);

  const handleCopyCommand = useCallback(async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(previewCommand);
      } else {
        const ta = document.createElement('textarea');
        ta.value = previewCommand;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      showToast('warning', '当前环境不支持剪贴板复制');
    }
  }, [previewCommand, showToast]);

  const totalTasksCount = snapshot.stats?.totalTasks ?? snapshot.recentTasks?.length ?? 0;
  const approvedTasksCount = snapshot.stats?.approvedTasks ?? 0;
  const approvalPercent =
    totalTasksCount > 0 ? Math.round((approvedTasksCount / totalTasksCount) * 100) : 0;

  const globalConfigSummaryText = globalCodexConfig?.exists
    ? `${globalCodexConfig.model || '未设模型'} · ${globalCodexConfig.reasoningEffort || '默认思考'} · ${
        globalCodexConfig.fastMode ? '极速 priority' : '标准速度'
      }`
    : '本机尚无 ~/.codex/config.toml，点击后自动创建';

  const effortGridCols =
    availableEfforts.length <= 2
      ? 'grid-cols-2'
      : availableEfforts.length === 3
        ? 'grid-cols-3'
        : availableEfforts.length <= 4
          ? 'grid-cols-2 sm:grid-cols-4'
          : 'grid-cols-2 sm:grid-cols-3';

  const showGlobalOverview = !isGlobalSurface || globalTab === 'overview';
  const showGlobalSettings = !isGlobalSurface || globalTab === 'settings';

  const switchRightView = useCallback((next: ViewKey) => {
    setActiveView((prev) => {
      if (prev === next) return prev;
      if (window.scrollY > 0) {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
      return next;
    });
  }, []);

  const switchGlobalTab = useCallback(
    (next: 'overview' | 'settings' | 'session') => {
      if (globalTab === next) return;
      if (window.scrollY > 0) {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
      setGlobalTab(next);
      if (next === 'overview' || next === 'settings') {
        setActiveView('global');
      } else if (activeView === 'global') {
        setActiveView('console');
      }
    },
    [activeView, globalTab]
  );

  return (
    <div className="app-canvas min-h-screen min-w-0 w-full pb-8">
      {isGlobalSurface ? (
        <>
          {/* Left-Sidebar Global Page Hero Banner */}
          <GlobalHeroBanner
            config={heroBannerConfig}
            imageSrc={heroBannerImage}
            saving={savingBanner}
            loadingImage={loadingBannerImage}
            onUploadImage={handleUploadBannerImage}
            onChangeFitMode={handleChangeBannerFitMode}
            onChangeZoom={handleChangeBannerZoom}
            onChangePosition={handleChangeBannerPosition}
            onReset={handleResetBanner}
            onNotify={showToast}
          />

          {/* Centered Floating Navigation Bar (Same Width as Banner & Cards, No Full-Bleed Cut) */}
          <div className="app-shell sticky top-2.5 z-30 pt-1">
            <div className="global-nav-bar rounded-2xl px-2.5 py-2 flex flex-wrap items-center justify-between gap-2.5">
              <nav
                className="inline-flex items-center gap-1 p-0.5 rounded-xl bg-[color-mix(in_srgb,var(--bg-secondary)_75%,transparent)]"
                role="tablist"
                aria-label="全局页面视图"
              >
                {(
                  [
                    { id: 'overview', label: '总览面板', icon: LayoutDashboard },
                    { id: 'settings', label: '全局设置', icon: Settings2 },
                    { id: 'session', label: '会话查看', icon: Activity },
                  ] as const
                ).map(({ id, label, icon: Icon }) => {
                  const active = globalTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => switchGlobalTab(id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                        active ? 'tab-active' : 'tab-idle'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </nav>

              <div className="flex items-center gap-1.5 shrink-0">
                <AccentSwatchPicker
                  value={currentAccent}
                  disabled={busy}
                  onChange={(next) => void handleAccentChange(next)}
                />
                {canCallTools && (
                  <button
                    type="button"
                    onClick={() => void refreshState({ background: false, preserveView: true })}
                    title={
                      lastSyncedAt ? `上次同步 ${lastSyncedAt}，点击立即刷新` : '立即同步最新状态'
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium btn-outline cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${syncing || hasRunningTask ? 'animate-spin text-[var(--accent-fg)]' : ''}`}
                    />
                    <span className="hidden sm:inline font-mono tabular-nums">
                      {hasRunningTask ? '同步中' : lastSyncedAt ? lastSyncedAt.slice(0, 5) : '刷新'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      ) : (
        /* Right Side Pane Header (Preserved Unchanged) */
        <header className="glass-header sticky top-0 z-30 w-full">
          <div className="app-shell pt-3 pb-2.5 space-y-2.5">
            {/* Brand Title Frame: Always Prioritize Full Plugin Name */}
            <div className="rounded-2xl brand-header-card px-3 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl accent-icon flex items-center justify-center shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="text-sm font-bold tracking-tight truncate"
                        title="Sub-agent-orchestrator"
                      >
                        Sub-agent-orchestrator
                      </span>
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          session.enabled ? 'bg-[var(--tone-success)]' : 'bg-[var(--fg-tertiary)]/50'
                        }`}
                        title={session.enabled ? '本对话托管中' : '本对话未开启'}
                      />
                      {currentEngine === 'dsh' && <EngineBadge engine="dsh" />}
                      {session.fastMode && currentEngine === 'codex' && (
                        <span
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full border text-[10px] font-medium badge-warning shrink-0"
                          title="已开启极速推理（service_tier=priority）"
                        >
                          <Zap className="w-2.5 h-2.5" />
                          极速
                        </span>
                      )}
                    </div>
                    <div
                      className="text-[11px] text-[var(--fg-secondary)] truncate"
                      title={session.workspaceDir || undefined}
                    >
                      {currentEngine === 'dsh'
                        ? dshEnv?.available
                          ? `DSH · ${currentDshProviderId}/${effectiveDshModelLabel} · ${dshReasoningDisabled ? '无思考' : session.dshEffort || 'off'} · ${workspaceName(session.workspaceDir)}`
                          : `DSH CLI 未就绪 · ${workspaceName(session.workspaceDir)}`
                        : env.available
                          ? `${effectiveModelLabel} · effort ${session.effort} · ${workspaceName(session.workspaceDir)}`
                          : `Codex CLI 未就绪：${env.error || '未检测到 codex'}`}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <AccentSwatchPicker
                    value={currentAccent}
                    disabled={busy}
                    onChange={(next) => void handleAccentChange(next)}
                  />
                  {canCallTools && (
                    <button
                      type="button"
                      onClick={() => void refreshState({ background: false, preserveView: true })}
                      title={lastSyncedAt ? `上次同步 ${lastSyncedAt}，点击立即刷新` : '立即同步最新状态'}
                      className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-xl text-xs font-medium btn-outline cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${syncing || hasRunningTask ? 'animate-spin text-[var(--accent-fg)]' : ''}`}
                      />
                      <span className="hidden sm:inline font-mono tabular-nums">
                        {hasRunningTask ? '同步中' : lastSyncedAt ? lastSyncedAt.slice(0, 5) : '刷新'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Target Conversation Selector + Quick Managed Sessions Manager (Directly Above Toggles) */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs">
                <MessageSquare
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isPinnedOtherConversation
                      ? 'text-[var(--tone-warning)]'
                      : 'text-[var(--fg-tertiary)]'
                  }`}
                />
                <CustomSelect
                  value={pinnedConversationId}
                  options={sessionSelectOptions}
                  disabled={!canCallTools}
                  ariaLabel="选择当前操控的目标对话"
                  compact
                  onChange={(val) => switchConversation(val)}
                  className="flex-1 min-w-0"
                />
                {pinnedConversationId && (
                  <button
                    type="button"
                    onClick={() => switchConversation('')}
                    title="解除锁定，恢复自动跟随最新活跃对话"
                    className="btn-outline rounded-xl px-2 py-1.5 text-[11px] font-medium shrink-0 cursor-pointer whitespace-nowrap"
                  >
                    回跟随
                  </button>
                )}
                <ManagedSessionsPopover
                  sessions={managedSessions}
                  activeConversationId={snapshot.activeConversationId}
                  selectedConversationId={session.conversationId}
                  busyId={disablingSessionId}
                  disabled={!canCallTools}
                  onSelectSession={(convId) => {
                    switchConversation(convId);
                    if (activeView === 'global') setActiveView('console');
                  }}
                  onDisableSession={handleDisableManagedSession}
                  onDisableAll={handleDisableAllManagedSessions}
                />
              </div>

              {isPinnedOtherConversation && (
                <div className="px-2.5 py-1 rounded-xl border text-[11px] badge-warning flex items-center justify-between gap-2">
                  <span className="truncate">
                    已锁定查看「{sessionTitle}」，下方开关仅作用于该对话
                  </span>
                  <button
                    type="button"
                    onClick={() => switchConversation('')}
                    className="font-medium underline shrink-0 cursor-pointer"
                  >
                    切回活跃
                  </button>
                </div>
              )}
            </div>

            {/* Symmetrical 2-Column Quick Toggle Grid (Above 4 Nav Buttons) */}
            <div className="grid grid-cols-2 gap-2">
              <div
                className={`toggle-tile rounded-xl px-3 py-2 flex items-center justify-between gap-2 min-w-0 transition-colors ${
                  session.enabled ? 'toggle-tile-active' : 'toggle-tile-idle'
                }`}
                title={
                  session.enabled
                    ? settings.allowBrowserSubagent
                      ? 'PreToolUse 守卫已锁定（含 browser 放行），后端与构建测试交由本地 CLI'
                      : 'PreToolUse 守卫已锁定，后端与构建测试交由本地 CLI'
                    : 'PreToolUse 守卫处于旁路放行状态（开启后仅锁定当前对话）'
                }
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--fg-primary)] truncate leading-tight">
                    本对话托管
                  </div>
                  <div className="flex items-center gap-1 mt-0.5 text-[11px] leading-tight min-w-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        session.enabled
                          ? currentEngine === 'dsh'
                            ? 'bg-[#0ea5e9]'
                            : 'bg-[var(--tone-success)]'
                          : 'bg-[var(--fg-tertiary)]/50'
                      }`}
                    />
                    <span
                      className={`truncate ${
                        session.enabled
                          ? currentEngine === 'dsh'
                            ? 'text-[#0284c7] dark:text-[#38bdf8] font-medium'
                            : 'text-[var(--tone-success)] font-medium'
                          : 'text-[var(--fg-tertiary)]'
                      }`}
                    >
                      {session.enabled
                        ? `${currentEngine === 'dsh' ? 'DSH' : 'Codex'} · 托管中`
                        : '未开启'}
                    </span>
                  </div>
                </div>
                <Switch
                  checked={session.enabled}
                  disabled={busy}
                  ariaLabel={session.enabled ? '关闭本对话托管' : '开启本对话托管'}
                  onChange={(next) => void handleToggleConversation(next)}
                />
              </div>

              <div
                className={`toggle-tile rounded-xl px-3 py-2 flex items-center justify-between gap-2 min-w-0 transition-colors ${
                  session.allowFrontendEdits ? 'toggle-tile-active' : 'toggle-tile-idle'
                }`}
                title={
                  session.enabled
                    ? session.allowFrontendEdits
                      ? '前端 UI 设计已开启：可直接编辑前端白名单文件（无需关闭托管）'
                      : '前端 UI 设计已关闭：Antigravity 受托管守卫约束为纯只读模式'
                    : '开启托管后按此开关决定前端编辑权限；未开启托管时不受限制'
                }
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--fg-primary)] truncate leading-tight">
                    前端 UI 设计
                  </div>
                  <div className="flex items-center gap-1 mt-0.5 text-[11px] leading-tight min-w-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        session.allowFrontendEdits
                          ? 'bg-[var(--tone-success)]'
                          : 'bg-[var(--fg-tertiary)]/50'
                      }`}
                    />
                    <span
                      className={`truncate ${
                        session.allowFrontendEdits
                          ? 'text-[var(--tone-success)] font-medium'
                          : 'text-[var(--fg-tertiary)]'
                      }`}
                    >
                      {session.allowFrontendEdits
                        ? '前端可写'
                        : session.enabled
                          ? '纯只读'
                          : '默认关闭'}
                    </span>
                  </div>
                </div>
                <Switch
                  checked={Boolean(session.allowFrontendEdits)}
                  disabled={busy}
                  ariaLabel={
                    session.allowFrontendEdits
                      ? '关闭本对话 Antigravity 前端 UI 设计'
                      : '开启本对话 Antigravity 前端 UI 设计'
                  }
                  onChange={(next) => void handleToggleFrontendEdits(next)}
                />
              </div>
            </div>

            {!hasBoundConversation && (
              <div className="px-2.5 py-1.5 rounded-xl border text-[11px] badge-info leading-snug">
                尚未绑定会话 ID，拨动上方「本对话托管」开关即可自动绑定。
              </div>
            )}

            {/* Navigation Pills */}
            <nav className="grid grid-cols-4 gap-1.5" role="tablist">
              {(
                [
                  { id: 'setup', label: '启动配置', short: '配置', icon: SlidersHorizontal },
                  { id: 'console', label: '控制台', short: '控制台', icon: Activity },
                  { id: 'review', label: '审查 Diff', short: 'Diff', icon: GitCompare },
                  { id: 'global', label: '全局设置', short: '全局', icon: Settings2 },
                ] as const
              ).map(({ id, label, short, icon: Icon }) => {
                const active = activeView === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => switchRightView(id)}
                    className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                      active ? 'tab-active' : 'tab-idle'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline truncate">{label}</span>
                    <span className="sm:hidden truncate">{short}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        </header>
      )}

      {/* Main Content */}
      <main className="app-shell pt-3.5 sm:pt-4 space-y-3.5">
        {/* Unified Session Selector + Symmetrical Managed-Mode Card (Left Global Surface Session Tab Only) */}
        {isGlobalSurface && activeView !== 'global' && (
          <div className="rounded-2xl surface-card p-3.5 space-y-2.5">
            {/* Row 1: Target Conversation Selector + Quick Managed Popover + Sub-View Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-1.5 flex-1 min-w-[240px] text-xs">
                <MessageSquare
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isPinnedOtherConversation
                      ? 'text-[var(--tone-warning)]'
                      : 'text-[var(--fg-tertiary)]'
                  }`}
                />
                <CustomSelect
                  value={pinnedConversationId}
                  options={sessionSelectOptions}
                  disabled={!canCallTools}
                  ariaLabel="选择当前操控的目标对话"
                  compact
                  onChange={(val) => switchConversation(val)}
                  className="flex-1 min-w-0"
                />
                {pinnedConversationId && (
                  <button
                    type="button"
                    onClick={() => switchConversation('')}
                    title="解除锁定，恢复自动跟随最新活跃对话"
                    className="btn-outline rounded-xl px-2.5 py-1.5 text-[11px] font-medium shrink-0 cursor-pointer whitespace-nowrap"
                  >
                    回跟随
                  </button>
                )}
                <ManagedSessionsPopover
                  sessions={managedSessions}
                  activeConversationId={snapshot.activeConversationId}
                  selectedConversationId={session.conversationId}
                  busyId={disablingSessionId}
                  disabled={!canCallTools}
                  onSelectSession={(convId) => switchConversation(convId)}
                  onDisableSession={handleDisableManagedSession}
                  onDisableAll={handleDisableAllManagedSessions}
                />
              </div>

              {globalTab === 'session' && (
                <div
                  className="inline-flex items-center gap-1 p-0.5 rounded-xl bg-[color-mix(in_srgb,var(--bg-secondary)_75%,transparent)] shrink-0"
                  role="tablist"
                  aria-label="会话子视图"
                >
                  {(
                    [
                      { id: 'setup', label: '启动配置', icon: SlidersHorizontal },
                      { id: 'console', label: '控制台', icon: Activity },
                      { id: 'review', label: '审查 Diff', icon: GitCompare },
                    ] as const
                  ).map(({ id, label, icon: Icon }) => {
                    const active = activeView === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => switchRightView(id)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                          active ? 'tab-active' : 'tab-idle'
                        }`}
                      >
                        <Icon className="w-3 h-3 shrink-0" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {isPinnedOtherConversation && (
              <div className="px-3 py-1.5 rounded-xl border text-[11px] badge-warning flex items-center justify-between gap-2">
                <span className="truncate">
                  已锁定查看「{sessionTitle}」，下方开关仅作用于该对话
                </span>
                <button
                  type="button"
                  onClick={() => switchConversation('')}
                  className="font-medium underline shrink-0 cursor-pointer"
                >
                  切回活跃
                </button>
              </div>
            )}

            {/* Row 2: Symmetrical 2-Column Toggle Tiles (Unified With Right Side Pane) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {/* Tile 1: Conversation Managed Mode */}
              <div
                className={`toggle-tile rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 min-w-0 transition-colors ${
                  session.enabled ? 'toggle-tile-active' : 'toggle-tile-idle'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-semibold text-[var(--fg-primary)] truncate">
                      本对话托管
                    </span>
                    {currentEngine === 'dsh' ? (
                      <Badge
                        tone={dshEnv?.available ? 'dsh' : 'danger'}
                        className="text-[10px] px-1.5 py-0"
                      >
                        {dshEnv?.available
                          ? `${dshEnv.version || 'DSH 就绪'}${dshEnv.source === 'desktop' ? ' · 桌面版' : ''}`
                          : 'DSH 未就绪'}
                      </Badge>
                    ) : (
                      <Badge
                        tone={env.available ? 'success' : 'danger'}
                        className="text-[10px] px-1.5 py-0"
                      >
                        {env.available ? env.version || 'Codex 就绪' : 'Codex 未就绪'}
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 mt-1 text-[11px] leading-tight min-w-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        session.enabled
                          ? currentEngine === 'dsh'
                            ? 'bg-[#0ea5e9]'
                            : 'bg-[var(--tone-success)]'
                          : 'bg-[var(--fg-tertiary)]/50'
                      }`}
                    />
                    <span
                      className={`truncate ${
                        session.enabled
                          ? currentEngine === 'dsh'
                            ? 'text-[#0284c7] dark:text-[#38bdf8] font-medium'
                            : 'text-[var(--tone-success)] font-medium'
                          : 'text-[var(--fg-tertiary)]'
                      }`}
                    >
                      {session.enabled
                        ? `${currentEngine === 'dsh' ? 'DSH' : 'Codex'} 托管中${
                            currentEngine === 'dsh' && session.dshActiveSessionId
                              ? ` · dsh:${session.dshActiveSessionId.slice(0, 8)}`
                              : currentEngine === 'codex' && session.activeThreadId
                                ? ` · thread:${session.activeThreadId.slice(0, 8)}`
                                : ''
                          }`
                        : '未开启 · 仅锁定当前对话'}
                    </span>
                  </div>
                </div>
                <Switch
                  checked={session.enabled}
                  disabled={busy}
                  ariaLabel={session.enabled ? '关闭本对话托管' : '开启本对话托管'}
                  onChange={(next) => void handleToggleConversation(next)}
                />
              </div>

              {/* Tile 2: Antigravity Frontend UI Design */}
              <div
                className={`toggle-tile rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 min-w-0 transition-colors ${
                  session.allowFrontendEdits ? 'toggle-tile-active' : 'toggle-tile-idle'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Palette
                      className={`w-3.5 h-3.5 shrink-0 ${
                        session.allowFrontendEdits
                          ? 'text-[var(--accent-fg)]'
                          : 'text-[var(--fg-tertiary)]'
                      }`}
                    />
                    <span className="text-xs font-semibold text-[var(--fg-primary)] truncate">
                      前端 UI 设计
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 mt-1 text-[11px] leading-tight min-w-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        session.allowFrontendEdits
                          ? 'bg-[var(--tone-success)]'
                          : 'bg-[var(--fg-tertiary)]/50'
                      }`}
                    />
                    <span
                      className={`truncate ${
                        session.allowFrontendEdits
                          ? 'text-[var(--tone-success)] font-medium'
                          : 'text-[var(--fg-tertiary)]'
                      }`}
                    >
                      {session.enabled
                        ? session.allowFrontendEdits
                          ? '前端可写 · 按全局白名单放行'
                          : '纯只读 · 所有修改交由本地 CLI'
                        : session.allowFrontendEdits
                          ? '已预设开启 · 托管后放行前端'
                          : '默认关闭 · 托管后为纯只读'}
                    </span>
                  </div>
                </div>
                <Switch
                  checked={Boolean(session.allowFrontendEdits)}
                  disabled={busy}
                  ariaLabel={
                    session.allowFrontendEdits
                      ? '关闭本对话 Antigravity 前端 UI 设计'
                      : '开启本对话 Antigravity 前端 UI 设计'
                  }
                  onChange={(next) => void handleToggleFrontendEdits(next)}
                />
              </div>
            </div>

            {!hasBoundConversation && (
              <div className="px-3 py-1.5 rounded-xl border text-[11px] badge-info">
                尚未绑定会话 ID，拨动上方开关或在对话中发送“开启 Codex 托管”即可自动绑定。
              </div>
            )}

            {/* Row 3: Slim Guard & Workspace Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-primary)] text-[11px] text-[var(--fg-secondary)]">
              <div className="flex items-center gap-1.5 min-w-0">
                {session.enabled ? (
                  <ShieldCheck className="w-3.5 h-3.5 text-[var(--tone-success)] shrink-0" />
                ) : (
                  <ShieldAlert className="w-3.5 h-3.5 text-[var(--fg-tertiary)] shrink-0" />
                )}
                <span className="truncate">
                  {session.enabled
                    ? session.allowFrontendEdits
                      ? settings.allowBrowserSubagent
                        ? 'PreToolUse 守卫已锁定：放行前端编辑、只读命令与 browser 子代理'
                        : 'PreToolUse 守卫已锁定：放行前端编辑与只读命令，后端与命令交由本地 CLI'
                      : settings.allowBrowserSubagent
                        ? 'PreToolUse 守卫已锁定（纯只读）：放行只读命令与 browser 子代理'
                        : 'PreToolUse 守卫已锁定（纯只读）：所有工作区修改与命令交由本地 CLI'
                    : 'PreToolUse 守卫处于旁路放行状态（不影响普通对话）'}
                </span>
              </div>
              <span className="font-mono text-[var(--fg-tertiary)] shrink-0 tabular-nums">
                {workspaceName(session.workspaceDir)} · {session.tasks?.length ?? 0} 任务
              </span>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* VIEW 1: SETUP / INLINE LAUNCH CARD                                */}
        {/* ================================================================= */}
        {activeView === 'setup' && (
          <div key="view-setup" className="view-stage space-y-3.5">
            {currentEngine === 'dsh' ? (
              <>
                <DshBalanceCard
                  usage={snapshot.dshUsage}
                  canRefresh={canCallTools}
                  refreshing={refreshingDshBalance}
                  onRefresh={() => void handleRefreshDshBalance()}
                  onWarningClick={(msg) => showToast('warning', msg)}
                />
                <OffPeakCard
                  config={settings.offPeak}
                  pricingTier={snapshot.dshUsage?.pricingTier}
                  onConfigure={() => {
                    if (isGlobalSurface) setGlobalTab('settings');
                    setActiveView('global');
                  }}
                />
              </>
            ) : (
              <QuotaPanel
                quota={snapshot.quota}
                canRefresh={canCallTools}
                refreshing={refreshingQuota}
                onRefresh={() => void handleRefreshQuota()}
                onWarningClick={(msg) => showToast('warning', msg)}
              />
            )}

            <div className="rounded-2xl surface-card">
              <div className="px-4 py-3.5 rounded-t-2xl border-b border-[var(--border-primary)]">
                <h2 className="text-sm font-semibold tracking-tight">本对话执行引擎与托管配置</h2>
                <p className="text-xs text-[var(--fg-secondary)] mt-0.5">
                  开启后仅锁定当前对话：默认纯只读审查与派单，可在顶部单独开关「Antigravity 前端 UI 设计」放行前端文件编辑。
                </p>
              </div>

              <div className="p-4 space-y-4">
                {/* Dual-Engine Switcher (Codex / Optional DSH) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-medium inline-flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5 text-[var(--accent-fg)]" />
                      本对话执行引擎
                    </label>
                    <span className="text-[11px] text-[var(--fg-tertiary)]">
                      两个引擎独立保留续作线程
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1.5 rounded-2xl border border-[var(--border-primary)] surface-muted">
                    <button
                      type="button"
                      onClick={() => void updateSessionField({ engine: 'codex' })}
                      className={`px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        currentEngine === 'codex' ? 'effort-active' : 'effort-idle'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5 text-xs font-semibold">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={`w-2 h-2 rounded-full ${
                              env.available ? 'bg-[var(--tone-success)]' : 'bg-[var(--tone-danger)]'
                            }`}
                          />
                          Codex CLI
                        </span>
                        <Badge tone={env.available ? 'success' : 'danger'}>
                          {env.available ? '主力推荐' : '未就绪'}
                        </Badge>
                      </div>
                      <div className="text-[11px] text-[var(--fg-tertiary)] mt-0.5 truncate">
                        {env.available ? env.version || 'OpenAI Codex CLI' : '未检测到 codex 命令'}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => void updateSessionField({ engine: 'dsh' })}
                      className={`px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        currentEngine === 'dsh'
                          ? 'effort-active'
                          : dshEnv?.available
                            ? 'effort-idle'
                            : 'effort-idle opacity-65 hover:opacity-90'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5 text-xs font-semibold">
                        <span className="inline-flex items-center gap-1.5 truncate">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              dshEnv?.available
                                ? 'bg-[var(--tone-success)]'
                                : 'bg-[var(--fg-tertiary)]/50'
                            }`}
                          />
                          <span className="truncate">DSH (DeepSeek / Qwen)</span>
                        </span>
                        <Badge tone={dshEnv?.available ? 'dsh' : 'muted'}>
                          {dshEnv?.available ? '已就绪' : '未检测到 CLI'}
                        </Badge>
                      </div>
                      <div className="text-[11px] text-[var(--fg-tertiary)] mt-0.5 truncate">
                        {dshEnv?.available
                          ? `${dshEnv.version || 'dsh --profile headless'}${dshEnv.source === 'desktop' ? ' · 桌面版内置' : ''}`
                          : dshEnv?.hasHomeDir
                            ? `已检测到 ~/.dsh (${dshEnv.profiles?.join('/') || '无 profile'})，需指定 CLI 路径`
                            : '可选分流引擎，自动探测桌面版注册表 / DSH_CLI_PATH'}
                      </div>
                    </button>
                  </div>

                  {currentEngine === 'dsh' && !dshEnv?.available && (
                    <div className="px-3 py-2.5 rounded-xl border text-xs badge-warning flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-start gap-1.5 min-w-0 flex-1">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span className="leading-snug">
                          {dshEnv?.error || '未在 PATH 或常用目录检测到 dsh CLI。'}
                          {dshEnv?.hasHomeDir && dshEnv.profiles?.length
                            ? `（已检测到本地 ~/.dsh 配置：${dshEnv.profiles.join(' / ')}）`
                            : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveView('global')}
                        className="px-2.5 py-1 rounded-lg btn-outline text-[11px] font-medium cursor-pointer shrink-0"
                      >
                        去全局设置配置路径
                      </button>
                    </div>
                  )}
                </div>

                {/* Model + Sandbox */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {currentEngine === 'dsh' ? (
                    <div className="p-3 rounded-xl border border-[var(--border-primary)] surface-muted space-y-2.5">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-xs font-medium text-[var(--fg-secondary)]">
                            DSH 渠道（Provider）
                          </label>
                          <span className="text-[11px] text-[var(--fg-tertiary)]">
                            {dshProviders.length} 个渠道
                          </span>
                        </div>
                        <CustomSelect
                          value={currentDshProviderId}
                          options={dshProviderSelectOptions}
                          ariaLabel="选择 DSH 渠道"
                          mono
                          onChange={(val) => void handleSwitchDshProvider(val)}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-xs font-medium text-[var(--fg-secondary)]">
                            DSH 模型（<span className="font-mono">--patch</span>）
                          </label>
                          <span className="text-[11px] text-[var(--fg-tertiary)]">
                            {activeDshProvider?.models.length
                              ? `目录 ${activeDshProvider.models.length} 个`
                              : '支持自定义'}
                          </span>
                        </div>
                        <CustomSelect
                          value={dshCustomModelMode ? '__custom__' : session.dshModel}
                          options={setupDshModelSelectOptions}
                          ariaLabel="选择 DSH 模型"
                          mono
                          onChange={(val) => {
                            if (val === '__custom__') {
                              dirtyRef.current.dshCustomModel = true;
                              setDshCustomModelInput(session.dshModel || '');
                              setDshCustomModelMode(true);
                            } else {
                              dirtyRef.current.dshCustomModel = false;
                              setDshCustomModelMode(false);
                              const entry = activeDshProvider?.models.find((m) => m.id === val);
                              const nextEffort =
                                entry && entry.efforts.length > 0 && !entry.efforts.includes(session.dshEffort)
                                  ? 'off'
                                  : session.dshEffort;
                              void updateSessionField({ dshModel: val, dshEffort: nextEffort });
                            }
                          }}
                        />
                        {dshCustomModelMode && (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={dshCustomModelInput}
                              onChange={(e) => {
                                dirtyRef.current.dshCustomModel = true;
                                setDshCustomModelInput(e.target.value);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  const nextVal =
                                    dshCustomModelInput.trim() ||
                                    settings.dshDefaultModel ||
                                    'deepseek-flash';
                                  void updateSessionField({ dshModel: nextVal }).finally(() => {
                                    dirtyRef.current.dshCustomModel = false;
                                  });
                                }
                              }}
                              onBlur={() => {
                                const nextVal =
                                  dshCustomModelInput.trim() ||
                                  settings.dshDefaultModel ||
                                  'deepseek-flash';
                                void updateSessionField({ dshModel: nextVal }).finally(() => {
                                  dirtyRef.current.dshCustomModel = false;
                                });
                              }}
                              placeholder="例如 deepseek-flash 或 qwen3-coder-plus"
                              className="flex-1 min-w-0 px-3 py-2 rounded-xl text-xs font-mono input-field"
                            />
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                const nextVal =
                                  dshCustomModelInput.trim() ||
                                  settings.dshDefaultModel ||
                                  'deepseek-flash';
                                void updateSessionField({ dshModel: nextVal }).finally(() => {
                                  dirtyRef.current.dshCustomModel = false;
                                });
                              }}
                              className="px-2.5 py-2 rounded-xl text-xs font-medium btn-outline shrink-0 cursor-pointer"
                            >
                              应用
                            </button>
                          </div>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--fg-tertiary)] leading-snug">
                        通过临时 <span className="font-mono">--patch</span> YAML 注入渠道与模型，不修改本机桌面版配置。
                      </div>
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl border border-[var(--border-primary)] surface-muted space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-medium text-[var(--fg-secondary)]">
                          Codex 模型（<span className="font-mono">-m</span>）
                        </label>
                        <span className="text-[11px] text-[var(--fg-tertiary)]">
                          {modelsCatalog.length > 0
                            ? `本机缓存 ${modelsCatalog.length} 个`
                            : '支持自定义'}
                        </span>
                      </div>
                      <CustomSelect
                        value={customModelMode ? '__custom__' : session.model}
                        options={setupModelSelectOptions}
                        ariaLabel="选择 Codex 模型"
                        mono
                        onChange={(val) => {
                          if (val === '__custom__') {
                            dirtyRef.current.customModel = true;
                            setCustomModelInput(session.model || '');
                            setCustomModelMode(true);
                          } else {
                            dirtyRef.current.customModel = false;
                            setCustomModelMode(false);
                            void updateSessionField({ model: val });
                          }
                        }}
                      />
                      {customModelMode && (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={customModelInput}
                            onChange={(e) => {
                              dirtyRef.current.customModel = true;
                              setCustomModelInput(e.target.value);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void updateSessionField({ model: customModelInput.trim() }).finally(
                                  () => {
                                    dirtyRef.current.customModel = false;
                                  }
                                );
                              }
                            }}
                            onBlur={() => {
                              void updateSessionField({ model: customModelInput.trim() }).finally(
                                () => {
                                  dirtyRef.current.customModel = false;
                                }
                              );
                            }}
                            placeholder="输入模型名，例如 gpt-6.3-astra"
                            className="flex-1 min-w-0 px-3 py-2 rounded-xl text-xs font-mono input-field"
                          />
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              void updateSessionField({ model: customModelInput.trim() }).finally(
                                () => {
                                  dirtyRef.current.customModel = false;
                                }
                              );
                            }}
                            className="px-2.5 py-2 rounded-xl text-xs font-medium btn-outline shrink-0 cursor-pointer"
                          >
                            应用
                          </button>
                        </div>
                      )}
                      {activeCatalogModel?.description && (
                        <div className="text-[11px] text-[var(--fg-tertiary)] leading-snug">
                          {activeCatalogModel.description}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="p-3 rounded-xl border border-[var(--border-primary)] surface-muted space-y-2">
                    <label className="text-xs font-medium text-[var(--fg-secondary)] block">
                      {currentEngine === 'dsh' ? (
                        <>
                          DSH 沙箱权限（<span className="font-mono">DSH_PERMISSION_MODE</span>）
                        </>
                      ) : (
                        <>
                          Codex 沙箱权限（<span className="font-mono">-s</span>）
                        </>
                      )}
                    </label>
                    <CustomSelect
                      value={session.sandbox}
                      options={SANDBOX_OPTIONS}
                      ariaLabel="选择沙箱权限"
                      mono
                      onChange={(val) => void updateSessionField({ sandbox: val as SandboxMode })}
                    />
                    {currentEngine === 'dsh' ? (
                      <div className="text-[11px] text-[var(--fg-tertiary)] leading-snug space-y-1">
                        <div>
                          {session.sandbox === 'read-only'
                            ? '当前以 read-only 只读权限运行，禁止修改工作区文件。'
                            : 'headless 模式下 approve-for-me 与 workspace-write 均按 workspace-write 安全运行，且仅透传当前渠道密钥。'}
                        </div>
                        <div className="flex items-center justify-between text-xs pt-0.5">
                          <span className="text-[var(--fg-secondary)]">Antigravity 权限</span>
                          <Badge tone="success">前端可写 · 后端只读</Badge>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between text-xs pt-0.5">
                        <span className="text-[var(--fg-secondary)]">Antigravity 权限</span>
                        <Badge tone="success">前端可写 · 后端只读</Badge>
                      </div>
                    )}
                  </div>
                </div>

                {/* DSH Reasoning Effort Selector */}
                {currentEngine === 'dsh' && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <label className="text-xs font-medium">
                        DSH 推理档位（<span className="font-mono text-[var(--accent-fg)]">reasoningEffort</span>）
                      </label>
                      <span className="text-xs text-[var(--fg-secondary)] truncate max-w-full">
                        {dshReasoningDisabled
                          ? '该模型未启用显式思考'
                          : DSH_EFFORT_META[session.dshEffort || 'off']?.desc}
                      </span>
                    </div>
                    {dshReasoningDisabled ? (
                      <div className="px-3 py-2.5 rounded-xl border border-[var(--border-primary)] surface-muted text-xs text-[var(--fg-secondary)]">
                        当前模型在桌面配置中标记为 <span className="font-mono">reasoningEfforts: false</span>，将以非思考模式直出，不注入 <span className="font-mono">reasoningEffort</span>。
                      </div>
                    ) : (
                      <div
                        className={`grid ${
                          dshAvailableEfforts.length <= 4
                            ? 'grid-cols-2 sm:grid-cols-4'
                            : 'grid-cols-2 sm:grid-cols-3'
                        } gap-2 p-1.5 rounded-2xl border border-[var(--border-primary)] surface-muted`}
                      >
                        {dshAvailableEfforts.map((level) => {
                          const active = (session.dshEffort || 'off') === level;
                          const meta = DSH_EFFORT_META[level];
                          return (
                            <button
                              key={level}
                              type="button"
                              onClick={() => void updateSessionField({ dshEffort: level })}
                              className={`px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                                active ? 'effort-active' : 'effort-idle'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1 text-xs font-semibold">
                                <span className="truncate">{meta.label}</span>
                                {active ? (
                                  <Check className="w-3.5 h-3.5 text-[var(--accent-fg)] shrink-0" />
                                ) : level === 'off' ? (
                                  <span className="px-1.5 py-0.5 rounded-full text-[10px] badge-info border shrink-0">
                                    默认
                                  </span>
                                ) : level === 'low' ? (
                                  <span className="px-1.5 py-0.5 rounded-full text-[10px] badge-dsh border shrink-0">
                                    替补
                                  </span>
                                ) : null}
                              </div>
                              <div className="text-[11px] text-[var(--fg-tertiary)] mt-0.5 line-clamp-2">
                                {meta.desc}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Dynamic Effort Selector (Codex Only) */}
                {currentEngine === 'codex' && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <label className="text-xs font-medium">
                        思考程度（<span className="font-mono text-[var(--accent-fg)]">--effort</span>）
                      </label>
                      <span className="text-xs text-[var(--fg-secondary)] truncate max-w-full">
                        {activeEffortDescription}
                      </span>
                    </div>
                    <div
                      className={`grid ${effortGridCols} gap-2 p-1.5 rounded-2xl border border-[var(--border-primary)] surface-muted`}
                    >
                      {availableEfforts.map(({ effort: level, description }) => {
                        const active = session.effort === level;
                        const isRecommended = activeCatalogModel?.defaultEffort === level;
                        const meta = EFFORT_META[level];
                        const subDesc =
                          description && description !== level ? description : meta.desc;
                        return (
                          <button
                            key={level}
                            type="button"
                            onClick={() => void updateSessionField({ effort: level })}
                            className={`px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                              active ? 'effort-active' : 'effort-idle'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1 text-xs font-semibold">
                              <span className="truncate">{meta.label}</span>
                              {active ? (
                                <Check className="w-3.5 h-3.5 text-[var(--accent-fg)] shrink-0" />
                              ) : isRecommended ? (
                                <span className="px-1.5 py-0.5 rounded-full text-[10px] badge-info border shrink-0">
                                  默认
                                </span>
                              ) : null}
                            </div>
                            <div className="text-[11px] text-[var(--fg-tertiary)] mt-0.5 line-clamp-2">
                              {subDesc}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Runtime Robustness & Speed Strip */}
                <div className="p-3.5 rounded-xl border border-[var(--border-primary)] surface-muted space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--fg-secondary)] inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-[var(--accent-fg)]" />
                      {currentEngine === 'codex' ? '运行加速与双保险超时' : '双保险超时保护'}
                    </span>
                    <span className="text-[11px] text-[var(--fg-tertiary)]">
                      自动继承 Windows 系统代理
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-[var(--fg-secondary)] block">
                        无输出静默超时
                      </label>
                      <CustomSelect
                        value={String(session.idleTimeoutSec ?? 300)}
                        options={sessionIdleTimeoutOptions}
                        ariaLabel="无输出静默超时"
                        compact
                        mono
                        onChange={(val) => void updateSessionField({ idleTimeoutSec: Number(val) })}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-[var(--fg-secondary)] block">
                        总时长兜底上限
                      </label>
                      <CustomSelect
                        value={String(session.maxTotalTimeoutSec ?? 1800)}
                        options={sessionTotalTimeoutOptions}
                        ariaLabel="总时长兜底上限"
                        compact
                        mono
                        align="right"
                        onChange={(val) =>
                          void updateSessionField({
                            maxTotalTimeoutSec: Math.max(session.idleTimeoutSec ?? 300, Number(val)),
                          })
                        }
                      />
                    </div>
                  </div>

                  {currentEngine === 'dsh' && (
                    <div className="pt-2 border-t border-[var(--border-primary)] space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="font-medium">单轮思考超时熔断（dshMaxThinkingSec）</div>
                          <div className="text-[11px] text-[var(--fg-tertiary)] mt-0.5">
                            连续输出 <span className="font-mono">thinking</span> 超过阈值自动终止进程树；默认单次无痕会话，显式 resume 才续接。
                          </div>
                        </div>
                        <CustomSelect
                          value={String(session.dshMaxThinkingSec ?? 60)}
                          options={sessionDshThinkingOptions}
                          ariaLabel="DSH 单轮思考超时熔断"
                          compact
                          mono
                          align="right"
                          className="w-32 shrink-0"
                          onChange={(val) =>
                            void updateSessionField({ dshMaxThinkingSec: Number(val) })
                          }
                        />
                      </div>
                    </div>
                  )}

                  {currentEngine === 'codex' && (
                    <div className="pt-2 border-t border-[var(--border-primary)] space-y-2.5 text-xs">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-medium">
                            <Zap className="w-3.5 h-3.5 text-[var(--tone-warning)] shrink-0" />
                            <span>极速推理模式</span>
                            <Badge tone={session.fastMode ? 'warning' : 'muted'}>
                              {session.fastMode ? 'priority' : '标准'}
                            </Badge>
                          </div>
                          <div className="text-[11px] text-[var(--fg-tertiary)] mt-0.5">
                            {activeCatalogModel?.supportsFast
                              ? activeCatalogModel.fastTierDescription ||
                                '当前模型支持 priority 极速档（附加 -c service_tier="priority"）'
                              : '附加 -c service_tier="priority"（仅支持该档位的模型生效）'}
                          </div>
                        </div>
                        <Switch
                          checked={Boolean(session.fastMode)}
                          disabled={busy}
                          ariaLabel="开启极速推理模式"
                          onChange={(next) => void updateSessionField({ fastMode: next })}
                        />
                      </div>

                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-medium">禁用重型 node_repl（防卡死提速）</div>
                          <div className="text-[11px] text-[var(--fg-tertiary)] mt-0.5">
                            附加 <span className="font-mono">-c mcp_servers.node_repl.enabled=false</span> 缩短启动耗时
                          </div>
                        </div>
                        <Switch
                          checked={Boolean(session.disableNodeRepl)}
                          disabled={busy}
                          ariaLabel="禁用重型 node_repl"
                          onChange={(next) => void updateSessionField({ disableNodeRepl: next })}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Manual Sync to ~/.codex/config.toml (Codex Only) */}
                {currentEngine === 'codex' && (
                  <div className="p-3 rounded-xl border border-[var(--border-primary)] surface-muted flex flex-wrap items-center justify-between gap-2.5 text-xs">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium">同步到全局 config.toml</span>
                        {globalCodexConfig && (
                          <Badge
                            tone={
                              globalCodexConfig.inSync
                                ? 'success'
                                : globalCodexConfig.exists
                                  ? 'warning'
                                  : 'muted'
                            }
                          >
                            {globalCodexConfig.inSync
                              ? '已同步'
                              : globalCodexConfig.exists
                                ? '与全局不同'
                                : '尚未创建'}
                          </Badge>
                        )}
                      </div>
                      <div
                        className="text-[11px] text-[var(--fg-tertiary)] truncate font-mono"
                        title={globalCodexConfig?.path}
                      >
                        {globalConfigSummaryText}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!canCallTools || syncingGlobalConfig || !effectiveModelSlug}
                      onClick={() => void handleSyncGlobalConfig()}
                      title="手动将当前模型、思考程度与速度档位写入 ~/.codex/config.toml（自动备份 .bak）"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium btn-outline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{syncingGlobalConfig ? '同步中…' : '手动同步全局'}</span>
                    </button>
                  </div>
                )}

                {/* Role Split Summary */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  <div className="px-3 py-2.5 rounded-xl border border-[var(--border-primary)] surface-muted flex items-center gap-2.5">
                    <span className="w-6 h-6 rounded-lg badge-info border flex items-center justify-center shrink-0">
                      <Layers className="w-3.5 h-3.5" />
                    </span>
                    <span>
                      <strong>Antigravity：</strong>对接需求 · 拆任务 · 前端 UI 设计
                    </span>
                  </div>
                  <div className="px-3 py-2.5 rounded-xl border border-[var(--border-primary)] surface-muted flex items-center gap-2.5">
                    <span className="w-6 h-6 rounded-lg badge-warning border flex items-center justify-center shrink-0">
                      <Terminal className="w-3.5 h-3.5" />
                    </span>
                    <span>
                      <strong>Codex / DSH CLI：</strong>编码 · 构建 · 测试
                    </span>
                  </div>
                  <div className="px-3 py-2.5 rounded-xl border border-[var(--border-primary)] surface-muted flex items-center gap-2.5">
                    <span className="w-6 h-6 rounded-lg badge-success border flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-3.5 h-3.5" />
                    </span>
                    <span>
                      <strong>Antigravity：</strong>只读审查 · 验收
                    </span>
                  </div>
                </div>
              </div>

              {/* Bottom Command Preview */}
              <div className="px-4 py-3 rounded-b-2xl border-t border-[var(--border-primary)] surface-muted">
                <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] min-w-0">
                  <code className="text-xs font-mono text-[var(--fg-secondary)] truncate flex-1">
                    {previewCommand}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyCommand()}
                    title="复制等效 Codex 命令"
                    className="inline-flex items-center gap-1 text-xs text-[var(--fg-tertiary)] hover:text-[var(--fg-primary)] cursor-pointer shrink-0"
                  >
                    {copiedCmd ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[var(--tone-success)]" />
                        <span className="text-[var(--tone-success)]">已复制</span>
                      </>
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* VIEW 2: LIVE CONSOLE (SIDE PANE)                                  */}
        {/* ================================================================= */}
        {activeView === 'console' && (
          <div key="view-console" className="view-stage space-y-3.5">
            {/* Quick Engine / Model / Effort Bar */}
            <div className="rounded-2xl surface-card p-3 flex flex-wrap items-center gap-2 text-xs">
              <div className="inline-flex items-center p-0.5 rounded-xl border border-[var(--border-primary)] surface-muted shrink-0">
                <button
                  type="button"
                  onClick={() => void updateSessionField({ engine: 'codex' })}
                  className={`px-2 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                    currentEngine === 'codex'
                      ? 'tab-active border'
                      : 'text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]'
                  }`}
                >
                  Codex
                </button>
                <button
                  type="button"
                  title={
                    dshEnv?.available
                      ? `切换到 DSH (${dshEnv.version || '就绪'})`
                      : '本机尚未检测到 dsh CLI，可在全局设置配置路径'
                  }
                  onClick={() => void updateSessionField({ engine: 'dsh' })}
                  className={`px-2 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                    currentEngine === 'dsh'
                      ? 'tab-active border'
                      : dshEnv?.available
                        ? 'text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]'
                        : 'text-[var(--fg-tertiary)] opacity-60 hover:opacity-90'
                  }`}
                >
                  DSH
                </button>
              </div>

              {currentEngine === 'dsh' ? (
                <>
                  <CustomSelect
                    value={currentDshProviderId}
                    options={dshProviderSelectOptions}
                    ariaLabel="切换 DSH 渠道"
                    compact
                    mono
                    className="flex-1 min-w-[120px] sm:flex-none sm:w-36"
                    onChange={(val) => void handleSwitchDshProvider(val)}
                  />
                  <CustomSelect
                    value={session.dshModel}
                    options={compactDshModelSelectOptions}
                    ariaLabel="切换 DSH 模型"
                    compact
                    mono
                    className="flex-1 min-w-[120px] sm:flex-none sm:w-36"
                    onChange={(val) => void updateSessionField({ dshModel: val })}
                  />
                  {!dshReasoningDisabled && dshEffortSelectOptions.length > 0 && (
                    <CustomSelect
                      value={session.dshEffort || 'off'}
                      options={dshEffortSelectOptions}
                      ariaLabel="切换 DSH 推理档位"
                      compact
                      mono
                      className="flex-1 min-w-[100px] sm:flex-none sm:w-28"
                      onChange={(val) =>
                        void updateSessionField({ dshEffort: val as DshReasoningEffort })
                      }
                    />
                  )}
                </>
              ) : (
                <>
                  <CustomSelect
                    value={session.model}
                    options={compactModelSelectOptions}
                    ariaLabel="切换模型"
                    compact
                    mono
                    className="flex-1 min-w-[128px] sm:flex-none sm:w-40"
                    onChange={(val) => void updateSessionField({ model: val })}
                  />
                  <CustomSelect
                    value={session.effort}
                    options={effortSelectOptions}
                    ariaLabel="切换思考程度"
                    compact
                    mono
                    className="flex-1 min-w-[112px] sm:flex-none sm:w-32"
                    onChange={(val) => void updateSessionField({ effort: val as ReasoningEffort })}
                  />
                </>
              )}
            </div>

            {/* Engine-scoped Quota (Codex) or Balance + Off-Peak (DSH) */}
            {currentEngine === 'dsh' ? (
              <>
                <DshBalanceCard
                  usage={snapshot.dshUsage}
                  canRefresh={canCallTools}
                  refreshing={refreshingDshBalance}
                  onRefresh={() => void handleRefreshDshBalance()}
                  onWarningClick={(msg) => showToast('warning', msg)}
                />
                <OffPeakCard
                  config={settings.offPeak}
                  pricingTier={snapshot.dshUsage?.pricingTier}
                  onConfigure={() => {
                    if (isGlobalSurface) setGlobalTab('settings');
                    setActiveView('global');
                  }}
                />
              </>
            ) : (
              <QuotaPanel
                quota={snapshot.quota}
                canRefresh={canCallTools}
                refreshing={refreshingQuota}
                onRefresh={() => void handleRefreshQuota()}
                onWarningClick={(msg) => showToast('warning', msg)}
              />
            )}

            {/* Active / Latest Task Card */}
            {selectedTask ? (
              <div
                className={`rounded-2xl surface-card p-4 space-y-3 ${
                  selectedTask.status === 'running' ? 'running-glow' : ''
                }`}
              >
                {/* Full-width Header: Badges + Title + Metrics */}
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={selectedTask.status} />
                    <EngineBadge engine={selectedTask.engine} />
                    {selectedTask.engine === 'dsh' ? (
                      <DshEffortBadge effort={selectedTask.dshEffort} />
                    ) : (
                      <EffortBadge effort={selectedTask.effort} />
                    )}
                    {selectedTask.engine !== 'dsh' && selectedTask.fastMode && (
                      <Badge tone="warning">
                        <Zap className="w-3 h-3" />
                        priority
                      </Badge>
                    )}
                    {selectedTask.status !== 'running' && (
                      <VerdictBadge
                        verdict={selectedTask.review.verdict}
                        reworkResolution={selectedRework?.resolution}
                        supersededByTaskId={selectedTask.supersededByTaskId}
                      />
                    )}
                    <ReworkOriginTag originTaskId={selectedTask.reworkOfTaskId} />
                    <span
                      className="font-mono text-xs px-2 py-0.5 rounded-full border badge-muted"
                      title={selectedTask.id}
                    >
                      #{selectedTask.id.slice(0, 8)}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold leading-snug break-words">
                    {selectedTask.title}
                  </h3>
                  <div className="text-xs text-[var(--fg-secondary)] font-mono flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    {selectedTask.engine === 'dsh' && selectedTask.dshProvider && (
                      <>
                        <span>渠道：{selectedTask.dshProvider}</span>
                        <span className="text-[var(--fg-tertiary)]">·</span>
                      </>
                    )}
                    <span>
                      模型：
                      {selectedTask.model ||
                        (selectedTask.engine === 'dsh'
                          ? settings.dshDefaultModel || 'deepseek-flash'
                          : env.localDefaultModel || 'default')}
                    </span>
                    <span className="text-[var(--fg-tertiary)]">·</span>
                    <span>
                      {selectedTask.status === 'running' ? '已运行' : '耗时'}：
                      {formatDuration(selectedTask.durationMs)}
                    </span>
                    <span className="text-[var(--fg-tertiary)]">·</span>
                    <span>
                      {selectedTask.status === 'running'
                        ? `实时事件：${selectedTask.events.length} 条`
                        : `变更文件：${selectedTask.changedFiles.length}`}
                    </span>
                  </div>
                </div>

                {/* Rework Linkage Banner (Origin <-> Follow-up Rework Closure) */}
                {(selectedTask.reworkOfTaskId || selectedRework?.targetTaskId) && (
                  <div className="rounded-xl rework-banner px-3 py-2 space-y-1.5 text-xs">
                    {selectedTask.reworkOfTaskId && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <CornerDownRight className="w-3.5 h-3.5 text-[var(--accent-fg)] shrink-0" />
                          <span className="text-[var(--fg-secondary)]">返工自原单</span>
                          <ReworkLinkPill
                            taskId={selectedTask.reworkOfTaskId}
                            prefix="原单"
                            title={
                              selectedRework?.originTask
                                ? `查看原单：${selectedRework.originTask.title}`
                                : `查看原单 #${selectedTask.reworkOfTaskId.slice(0, 8)}`
                            }
                            onClick={() => void handleJumpToTask(selectedTask.reworkOfTaskId!)}
                          />
                          {selectedRework?.originTask && (
                            <span className="text-[var(--fg-tertiary)] truncate max-w-[260px]">
                              {selectedRework.originTask.title}
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                    {selectedRework?.targetTaskId && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <RotateCcw className="w-3.5 h-3.5 text-[var(--accent-fg)] shrink-0" />
                          <span className="text-[var(--fg-secondary)]">
                            {selectedRework.resolution && selectedRework.resolution.rounds > 1
                              ? `历经 ${selectedRework.resolution.rounds} 轮返工，最新单`
                              : '已由返工单接替'}
                          </span>
                          {selectedRework.chain.length > 1 ? (
                            selectedRework.chain.map((step) => (
                              <ReworkLinkPill
                                key={step.id}
                                taskId={step.id}
                                title={`查看返工单：${step.title}`}
                                onClick={() => void handleJumpToTask(step.id)}
                              />
                            ))
                          ) : (
                            <ReworkLinkPill
                              taskId={selectedRework.targetTaskId}
                              title={`直跳返工单 #${selectedRework.targetTaskId.slice(0, 8)}`}
                              onClick={() => void handleJumpToTask(selectedRework.targetTaskId!)}
                            />
                          )}
                          {selectedRework.resolution && (
                            <Badge tone={describeReworkResolution(selectedRework.resolution).tone}>
                              {describeReworkResolution(selectedRework.resolution).shortLabel}
                            </Badge>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleJumpToTask(selectedRework.targetTaskId!)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-fg)] hover:underline cursor-pointer shrink-0"
                        >
                          <span>直跳最新返工单</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Action Bar (Full Width Row, Never Squeezes Left Info) */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {selectedTask.status === 'running' && canCallTools && hasBoundConversation && (
                    <button
                      type="button"
                      disabled={cancellingTaskId !== null}
                      onClick={() => handleCancelTask(selectedTask.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium badge-danger cursor-pointer disabled:cursor-wait disabled:opacity-60"
                    >
                      <Square className="w-3.5 h-3.5" />
                      {cancellingTaskId === selectedTask.id ? '正在中止…' : '中止任务'}
                    </button>
                  )}
                  <button
                    type="button"
                    aria-expanded={showEventLog}
                    onClick={() => setShowEventLog((open) => !open)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium btn-outline cursor-pointer"
                  >
                    <ScrollText className="w-3.5 h-3.5" />
                    <span>
                      {showEventLog ? '收起执行日志' : '查看执行日志'} ({selectedTask.events.length})
                    </span>
                    {showEventLog ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                  {selectedTask.status !== 'running' && (
                    <button
                      type="button"
                      onClick={() => {
                        handleLoadFullTaskDetail(selectedTask.id);
                        setActiveView('review');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium btn-outline cursor-pointer"
                    >
                      <GitCompare className="w-3.5 h-3.5" />
                      查看审查与 Diff
                    </button>
                  )}
                </div>

                {/* Timeline Execution Log (Collapsed by Default) */}
                {showEventLog && (
                  <div className="rounded-xl border border-[var(--border-primary)] surface-muted p-3 space-y-2 text-xs max-h-60 overflow-y-auto">
                    <div className="flex items-center justify-between text-[var(--fg-secondary)] pb-2 border-b border-[var(--border-primary)] font-mono">
                      <span>
                        {selectedTask.engine === 'dsh'
                          ? 'dsh --profile headless --patch <overlay> --json 执行时间线'
                          : 'codex exec --json 执行时间线'}
                      </span>
                      <span>{selectedTask.events.length} 条</span>
                    </div>
                    {selectedTask.events.length === 0 ? (
                      <div className="text-[var(--fg-tertiary)] py-2 text-center">
                        暂无结构化事件输出
                      </div>
                    ) : (
                      <div className="space-y-2.5 pt-0.5">
                        {selectedTask.events.slice(-25).map((ev, idx, arr) => {
                          const dotColor =
                            ev.kind === 'error'
                              ? 'bg-[var(--tone-danger)]'
                              : ev.kind === 'edit'
                                ? 'bg-[var(--accent-end)]'
                                : ev.kind === 'exec'
                                  ? 'bg-[var(--tone-warning)]'
                                  : 'bg-[var(--tone-success)]';
                          const textColor =
                            ev.kind === 'error'
                              ? 'text-[var(--tone-danger)]'
                              : ev.kind === 'edit'
                                ? 'text-[var(--accent-fg)]'
                                : ev.kind === 'exec'
                                  ? 'text-[var(--tone-warning)]'
                                  : 'text-[var(--tone-success)]';
                          const isLast = idx === arr.length - 1;
                          return (
                            <div key={idx} className="flex items-stretch gap-2.5">
                              <div className="flex flex-col items-center pt-1 shrink-0">
                                <span
                                  className={`w-2 h-2 rounded-full ${dotColor} ${
                                    isLast && selectedTask.status === 'running' ? 'animate-pulse' : ''
                                  }`}
                                />
                                {!isLast && (
                                  <span className="w-px flex-1 mt-1 bg-[var(--border-secondary)]" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1 pb-0.5 font-mono">
                                <div className="flex items-center justify-between gap-2">
                                  <span className={`uppercase text-[11px] font-semibold ${textColor}`}>
                                    {ev.kind}
                                  </span>
                                  <span className="text-[11px] text-[var(--fg-tertiary)] tabular-nums">
                                    {formatTime(ev.timestamp)}
                                  </span>
                                </div>
                                <div className="break-all text-[var(--fg-primary)] mt-0.5 leading-relaxed">
                                  {ev.summary}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {(selectedTask.lastMessage || (selectedTask.status === 'failed' && selectedTask.stderr)) && (
                  <div className="rounded-xl border border-[var(--border-primary)] surface-muted p-3.5 text-xs space-y-1.5">
                    <div className="flex items-center gap-1.5 font-medium text-[var(--fg-secondary)]">
                      {selectedTask.status === 'running' && (
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--tone-warning)] animate-pulse" />
                      )}
                      <span>
                        {selectedTask.status === 'running'
                          ? `${selectedTask.engine === 'dsh' ? 'DSH' : 'Codex'} 实时最新进展`
                          : selectedTask.status === 'failed'
                            ? `${selectedTask.engine === 'dsh' ? 'DSH' : 'Codex'} 结束汇报 / 失败信息`
                            : `${selectedTask.engine === 'dsh' ? 'DSH' : 'Codex'} 最终汇报摘要`}
                      </span>
                    </div>
                    <div className="whitespace-pre-wrap break-words text-[var(--fg-primary)] leading-relaxed max-h-44 overflow-y-auto">
                      {selectedTask.lastMessage || selectedTask.stderr}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl surface-card p-6 text-center space-y-2">
                <div className="w-9 h-9 rounded-xl accent-icon mx-auto flex items-center justify-center opacity-90">
                  <Terminal className="w-4 h-4" />
                </div>
                <div className="text-sm font-semibold">「{sessionTitle}」还没有 Codex 派单记录</div>
                <p className="text-xs text-[var(--fg-secondary)] max-w-md mx-auto">
                  开启托管后，把你的开发需求发给 Antigravity，我负责前端设计与拆单，后端与构建测试自动通过 codex_dispatch 交给本机 Codex CLI 执行。
                </p>
              </div>
            )}

            {/* Task History List (Paginated on Both Right Side Pane and Left Global Surface) */}
            {allTasks.length > 0 && (
              <div className="rounded-2xl surface-card overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[var(--border-primary)] surface-muted flex items-center justify-between gap-2 text-xs font-medium text-[var(--fg-secondary)]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span>本对话派单队列</span>
                    <span className="text-[11px] font-mono tabular-nums text-[var(--fg-tertiary)]">
                      {allTasks.length} 条
                    </span>
                  </div>
                  {runningTask && selectedTask && runningTask.id !== selectedTask.id ? (
                    <button
                      type="button"
                      onClick={() => {
                        revealTaskInQueue(runningTask.id);
                        void handleLoadFullTaskDetail(runningTask.id);
                      }}
                      title={`返回查看正在执行的任务：${runningTask.title}`}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-medium badge-warning cursor-pointer shrink-0"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse shrink-0" />
                      <span>返回执行中 #{runningTask.id.slice(0, 8)}</span>
                    </button>
                  ) : (
                    <span className="text-[var(--fg-tertiary)]">点击查看详情</span>
                  )}
                </div>
                <div className="divide-y divide-[var(--border-primary)]">
                  {paginatedTasks.map((task) => {
                    const isSel = selectedTask?.id === task.id;
                    const rework = resolveTaskReworkInfo(task, taskById);
                    const dotColor =
                      task.status === 'running'
                        ? 'bg-[var(--tone-warning)] animate-pulse'
                        : task.status === 'completed'
                          ? 'bg-[var(--tone-success)]'
                          : 'bg-[var(--tone-danger)]';
                    return (
                      <div
                        key={task.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => void handleLoadFullTaskDetail(task.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            void handleLoadFullTaskDetail(task.id);
                          }
                        }}
                        className={`w-full px-4 py-2.5 space-y-1.5 text-left text-xs transition-colors cursor-pointer ${
                          isSel ? 'queue-row-selected' : 'hover:bg-[var(--bg-secondary)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2.5">
                          <div className="flex flex-1 items-center gap-2 min-w-0">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                            <ReworkOriginTag originTaskId={task.reworkOfTaskId} />
                            <span className="font-medium truncate" title={task.title}>
                              {task.title}
                            </span>
                            <span
                              className="font-mono text-[var(--fg-tertiary)] shrink-0"
                              title={task.id}
                            >
                              #{task.id.slice(0, 8)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {task.engine === 'dsh' ? (
                              <>
                                <EngineBadge engine="dsh" />
                                <DshEffortBadge effort={task.dshEffort} />
                              </>
                            ) : (
                              <EffortBadge effort={task.effort} />
                            )}
                            {task.status === 'running' ? (
                              <StatusBadge status="running" />
                            ) : (
                              <VerdictBadge
                                verdict={task.review.verdict}
                                reworkResolution={rework.resolution}
                                supersededByTaskId={task.supersededByTaskId}
                              />
                            )}
                          </div>
                        </div>

                        {(rework.targetTaskId || task.reworkOfTaskId) && (
                          <div className="pl-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--fg-tertiary)]">
                            {rework.targetTaskId && (
                              <span className="inline-flex items-center gap-1.5">
                                <span>
                                  {rework.resolution && rework.resolution.rounds > 1
                                    ? `已返工 ${rework.resolution.rounds} 轮`
                                    : '已返工'}
                                </span>
                                <ReworkLinkPill
                                  taskId={rework.targetTaskId}
                                  title={`点击直跳最新返工单 #${rework.targetTaskId.slice(0, 8)}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleJumpToTask(rework.targetTaskId!);
                                  }}
                                />
                                {rework.resolution && (
                                  <span className="text-[var(--fg-secondary)]">
                                    ({describeReworkResolution(rework.resolution).shortLabel})
                                  </span>
                                )}
                              </span>
                            )}
                            {task.reworkOfTaskId && (
                              <span className="inline-flex items-center gap-1">
                                <span>返工自</span>
                                <ReworkLinkPill
                                  taskId={task.reworkOfTaskId}
                                  prefix="原单"
                                  title={`点击查看原单 #${task.reworkOfTaskId.slice(0, 8)}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleJumpToTask(task.reworkOfTaskId!);
                                  }}
                                />
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                <PaginationBar
                  page={safeQueuePage}
                  pageSize={TASK_PAGE_SIZE}
                  totalItems={allTasks.length}
                  onPageChange={setQueuePage}
                  compact={!isGlobalSurface}
                />
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* VIEW 3: READ-ONLY REVIEW & DIFF                                   */}
        {/* ================================================================= */}
        {activeView === 'review' && (
          <div key="view-review" className="view-stage space-y-3.5">
            {!selectedTask ? (
              <div className="rounded-2xl surface-card p-6 text-center text-xs text-[var(--fg-secondary)]">
                「{sessionTitle}」暂无待审查的 Codex 任务记录。
              </div>
            ) : (
              <div className="rounded-2xl surface-card">
                <div className="px-4 py-3 rounded-t-2xl border-b border-[var(--border-primary)] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="text-sm font-semibold">{selectedTask.title}</span>
                    <EngineBadge engine={selectedTask.engine} />
                    {selectedTask.engine === 'dsh' && (
                      <DshEffortBadge effort={selectedTask.dshEffort} />
                    )}
                    <span
                      className="font-mono text-xs px-2 py-0.5 rounded-full border badge-muted"
                      title={selectedTask.id}
                    >
                      #{selectedTask.id.slice(0, 8)}
                    </span>
                    <ReworkOriginTag originTaskId={selectedTask.reworkOfTaskId} />
                    <VerdictBadge
                      verdict={selectedTask.review.verdict}
                      reworkResolution={selectedRework?.resolution}
                      supersededByTaskId={selectedTask.supersededByTaskId}
                    />
                    {selectedTask.reworkOfTaskId && (
                      <ReworkLinkPill
                        taskId={selectedTask.reworkOfTaskId}
                        prefix="原单"
                        title={`查看原单 Diff #${selectedTask.reworkOfTaskId.slice(0, 8)}`}
                        onClick={() =>
                          void handleJumpToTask(selectedTask.reworkOfTaskId!, { view: 'review' })
                        }
                      />
                    )}
                    {selectedRework?.targetTaskId && (
                      <ReworkLinkPill
                        taskId={selectedRework.targetTaskId}
                        title={`查看最新返工单 Diff #${selectedRework.targetTaskId.slice(0, 8)}`}
                        onClick={() =>
                          void handleJumpToTask(selectedRework.targetTaskId!, { view: 'review' })
                        }
                      />
                    )}
                    {selectedTask.diffStat && (
                      <span className="text-xs font-mono">
                        <span className="text-[var(--tone-success)]">
                          +{selectedTask.diffStat.additions}
                        </span>{' '}
                        <span className="text-[var(--tone-danger)]">
                          -{selectedTask.diffStat.deletions}
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[var(--fg-secondary)] font-mono tabular-nums">
                    exit: {selectedTask.exitCode ?? '-'} · {formatDuration(selectedTask.durationMs)}
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12">
                  {/* Left: Changed Files & Findings */}
                  <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-[var(--border-primary)] p-4 space-y-4">
                    <div className="space-y-2">
                      <div className="text-xs font-medium text-[var(--fg-secondary)]">
                        变更文件 ({selectedTask.changedFiles.length})
                      </div>
                      {selectedTask.changedFiles.length === 0 ? (
                        <div className="text-xs text-[var(--fg-tertiary)]">
                          未检测到 Git 变更文件
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {selectedTask.changedFiles.map((file) => (
                            <div
                              key={file}
                              className="px-2.5 py-2 rounded-xl border border-[var(--border-primary)] surface-muted flex items-center justify-between gap-2 text-xs font-mono hover:border-[var(--border-secondary)] transition-colors"
                            >
                              <span className="flex items-center gap-1.5 min-w-0 truncate">
                                <FileCode2 className="w-3.5 h-3.5 shrink-0 text-[var(--accent-fg)]" />
                                <span className="truncate">{file}</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => handleOpenFileInPane(file)}
                                title="在侧边栏打开文件"
                                className="text-[var(--accent-fg)] hover:opacity-80 shrink-0 cursor-pointer"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Antigravity Review Notes */}
                    <div className="space-y-2">
                      <div className="text-xs font-medium text-[var(--fg-secondary)]">
                        Antigravity 只读审查意见
                      </div>
                      {selectedTask.review.summary ? (
                        <div className="p-3 rounded-xl border border-[var(--border-primary)] surface-muted text-xs space-y-2.5">
                          <p className="text-[var(--fg-primary)] leading-relaxed">
                            {selectedTask.review.summary}
                          </p>
                          {selectedTask.review.findings.map((f, idx) => (
                            <div
                              key={idx}
                              className="p-2.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] space-y-1"
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-mono text-[var(--fg-secondary)] truncate">
                                  {f.file || '通用'}
                                  {f.line ? `:${f.line}` : ''}
                                </span>
                                <Badge
                                  tone={
                                    f.severity === 'high'
                                      ? 'danger'
                                      : f.severity === 'medium'
                                        ? 'warning'
                                        : 'info'
                                  }
                                >
                                  {f.severity}
                                </Badge>
                              </div>
                              <div>{f.message}</div>
                              {f.suggestion && (
                                <div className="text-[var(--fg-secondary)]">建议：{f.suggestion}</div>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-xs text-[var(--fg-tertiary)]">
                          等待 Antigravity 写入结构化审查结论（codex_review_verdict）。
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right: GitHub-style Dual-Line-Number Diff Viewer */}
                  <div className="lg:col-span-8 p-4 space-y-3 min-w-0">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[var(--fg-secondary)]">Git Diff 视图</span>
                      {selectedTask.diffTruncated && (
                        <button
                          type="button"
                          onClick={() => handleLoadFullTaskDetail(selectedTask.id)}
                          className="text-[var(--accent-fg)] hover:underline cursor-pointer"
                        >
                          加载完整 Diff
                        </button>
                      )}
                    </div>

                    <UnifiedDiffViewer diffText={selectedTask.diffText} />

                    {selectedRework?.targetTaskId && (
                      <div className="rounded-xl rework-banner px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <RotateCcw className="w-3.5 h-3.5 text-[var(--accent-fg)] shrink-0" />
                          <span className="text-[var(--fg-secondary)]">
                            该原单已有返工单
                          </span>
                          <span className="font-mono font-medium text-[var(--fg-primary)]">
                            #{selectedRework.targetTaskId.slice(0, 8)}
                          </span>
                          {selectedRework.resolution && (
                            <Badge tone={describeReworkResolution(selectedRework.resolution).tone}>
                              {describeReworkResolution(selectedRework.resolution).shortLabel}
                            </Badge>
                          )}
                          <span className="text-[var(--fg-tertiary)]">，建议直接审查最新返工单</span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void handleJumpToTask(selectedRework.targetTaskId!, { view: 'review' })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium btn-outline cursor-pointer shrink-0"
                        >
                          <span>直跳最新返工单</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    )}

                    {/* Decision Action Bar */}
                    {canMessage &&
                      (!pinnedConversationId ||
                        pinnedConversationId === snapshot.activeConversationId) && (
                        <div className="pt-3 border-t border-[var(--border-primary)] flex flex-wrap items-center justify-between gap-2.5">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="text-[var(--fg-secondary)]">返工参数：</span>
                            <CustomSelect
                              value={reworkModel}
                              options={
                                selectedTask.engine === 'dsh'
                                  ? [{ value: '', label: '跟随当前模型' }, ...mergedDshChoices]
                                  : reworkModelSelectOptions
                              }
                              ariaLabel="选择返工模型"
                              compact
                              mono
                              direction="up"
                              className="w-40"
                              onChange={(val) => setReworkModel(val)}
                            />
                            {selectedTask.engine === 'dsh' ? (
                              <CustomSelect
                                value={reworkDshEffort}
                                options={reworkDshEffortOptions}
                                ariaLabel="选择 DSH 返工推理档位"
                                compact
                                mono
                                direction="up"
                                className="w-24"
                                onChange={(val) => setReworkDshEffort(val as DshReasoningEffort)}
                              />
                            ) : (
                              <CustomSelect
                                value={reworkEffort}
                                options={reworkEffortOptions}
                                ariaLabel="选择返工思考程度"
                                compact
                                mono
                                direction="up"
                                className="w-24"
                                onChange={(val) => setReworkEffort(val as ReasoningEffort)}
                              />
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={handleSendRework}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium btn-outline cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              {selectedTask.engine === 'dsh'
                                ? '派 DSH 返工 (Resume)'
                                : '派 Codex 返工 (Resume)'}
                            </button>
                            <button
                              type="button"
                              onClick={handleApproveTask}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium btn-primary cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              审查通过 · 验收
                            </button>
                          </div>
                        </div>
                      )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* VIEW 4: GLOBAL SETTINGS & DASHBOARD                               */}
        {/* ================================================================= */}
        {activeView === 'global' && (
          <div
            key={isGlobalSurface ? `view-global-${globalTab}` : 'view-global'}
            className="view-stage space-y-3.5"
          >
            {showGlobalOverview && (
              <>
                {/* Monitoring Cards: Side-by-Side 2-Column on Wide Left Global Surface, Stacked in Narrow Right Pane */}
                {isGlobalSurface ? (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-stretch">
                    <QuotaPanel
                      quota={snapshot.quota}
                      canRefresh={canCallTools}
                      refreshing={refreshingQuota}
                      onRefresh={() => void handleRefreshQuota()}
                      onWarningClick={(msg) => showToast('warning', msg)}
                      className="h-full"
                    />
                    <div className="flex flex-col gap-3 h-full">
                      <DshBalanceCard
                        usage={snapshot.dshUsage}
                        canRefresh={canCallTools}
                        refreshing={refreshingDshBalance}
                        onRefresh={() => void handleRefreshDshBalance()}
                        onWarningClick={(msg) => showToast('warning', msg)}
                        className="flex-1"
                      />
                      <OffPeakCard
                        config={offPeakDraft}
                        pricingTier={snapshot.dshUsage?.pricingTier}
                        onConfigure={() => setGlobalTab('settings')}
                      />
                    </div>
                  </div>
                ) : (
                  <>
                    <QuotaPanel
                      quota={snapshot.quota}
                      canRefresh={canCallTools}
                      refreshing={refreshingQuota}
                      onRefresh={() => void handleRefreshQuota()}
                      onWarningClick={(msg) => showToast('warning', msg)}
                    />
                    <DshBalanceCard
                      usage={snapshot.dshUsage}
                      canRefresh={canCallTools}
                      refreshing={refreshingDshBalance}
                      onRefresh={() => void handleRefreshDshBalance()}
                      onWarningClick={(msg) => showToast('warning', msg)}
                    />
                    <OffPeakCard
                      config={offPeakDraft}
                      pricingTier={snapshot.dshUsage?.pricingTier}
                    />
                  </>
                )}

                {/* KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-2xl surface-card p-3.5 space-y-1">
                <div className="flex items-center justify-between text-xs text-[var(--fg-secondary)]">
                  <span>本机执行 CLI</span>
                  <button
                    type="button"
                    onClick={handleRecheckEnv}
                    title="重新检测 Codex 与 DSH 环境"
                    className="hover:text-[var(--fg-primary)] cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="text-base font-semibold font-mono truncate">
                  {env.available ? env.version || 'ready' : '不可用'}
                </div>
                <div className="text-xs text-[var(--fg-tertiary)] truncate">
                  DSH：
                  {dshEnv?.available
                    ? `${dshEnv.version || '已就绪'}${dshEnv.source === 'desktop' ? ' (桌面版)' : ''}`
                    : dshEnv?.hasHomeDir
                      ? '有 ~/.dsh · 未配置 CLI'
                      : '未检测到 CLI'}
                </div>
              </div>

              <div className="rounded-2xl surface-card p-3.5 space-y-1">
                <div className="text-xs text-[var(--fg-secondary)]">本机模型目录</div>
                <div className="text-base font-semibold font-mono tabular-nums">
                  {modelsCatalog.length > 0 ? `${modelsCatalog.length} 个` : '预设回退'}
                </div>
                <div className="text-xs text-[var(--fg-tertiary)] truncate">
                  读取 ~/.codex/models_cache.json
                </div>
              </div>

              <div className="rounded-2xl surface-card p-3.5 space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs text-[var(--fg-secondary)]">
                  <span>活跃托管会话</span>
                  <ManagedSessionsPopover
                    sessions={managedSessions}
                    activeConversationId={snapshot.activeConversationId}
                    selectedConversationId={session.conversationId}
                    busyId={disablingSessionId}
                    disabled={!canCallTools}
                    triggerVariant="link"
                    onSelectSession={(convId) => {
                      if (isGlobalSurface) setGlobalTab('session');
                      switchConversation(convId);
                      setActiveView('console');
                    }}
                    onDisableSession={handleDisableManagedSession}
                    onDisableAll={handleDisableAllManagedSessions}
                  />
                </div>
                <div className="text-base font-semibold font-mono tabular-nums">
                  {managedSessions.length}
                </div>
                <div className="text-xs text-[var(--fg-tertiary)]">按 conversationId 独立隔离</div>
              </div>

              <div className="rounded-2xl surface-card p-3.5 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--fg-secondary)]">
                  <span>累计派单</span>
                  <span className="font-mono tabular-nums text-[var(--accent-fg)]">
                    {approvalPercent}%
                  </span>
                </div>
                <div className="text-base font-semibold font-mono tabular-nums">
                  {totalTasksCount}
                </div>
                <div className="h-1.5 rounded-full bg-[var(--bg-secondary)] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${approvalPercent}%`,
                      background:
                        'linear-gradient(90deg, var(--accent-start) 0%, var(--accent-end) 100%)',
                    }}
                  />
                </div>
                <div className="text-[11px] text-[var(--fg-tertiary)]">
                  已验收：{approvedTasksCount} / {totalTasksCount}
                </div>
              </div>
            </div>

            {/* Recent Cross-Session Runs (Full-Width Card, Zero Empty Space) */}
            <div className="rounded-2xl surface-card overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border-primary)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <h3 className="text-sm font-semibold">最近派单记录</h3>
                  <span className="text-xs text-[var(--fg-tertiary)]">跨工作区汇总</span>
                </div>
                <span className="text-[11px] font-mono text-[var(--fg-tertiary)] shrink-0">
                  共 {allRecentTasks.length} 条
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-primary)] surface-muted text-[var(--fg-secondary)]">
                      <th className="py-2.5 px-4 font-medium">任务</th>
                      <th className="py-2.5 px-2.5 font-medium">模型</th>
                      <th className="py-2.5 px-2.5 font-medium">思考</th>
                      <th className="py-2.5 px-2.5 font-medium">耗时</th>
                      <th className="py-2.5 px-4 font-medium text-right">审查</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-primary)]">
                    {!allRecentTasks.length ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-8 text-center text-[var(--fg-tertiary)]"
                        >
                          暂无历史派单记录
                        </td>
                      </tr>
                    ) : (
                      paginatedRecentTasks.map((t, idx) => {
                        const verdict = 'review' in t ? t.review.verdict : t.verdict;
                        const convKey =
                          'conversationId' in t ? t.conversationId : session.conversationId;
                        const targetReworkId = t.reworkResolution?.taskId || t.supersededByTaskId;
                        return (
                          <tr
                            key={`${convKey}-${t.id}-${idx}`}
                            className="hover:bg-[var(--bg-secondary)] transition-colors"
                          >
                            <td
                              className="py-2.5 px-4 font-medium max-w-[340px]"
                              title={t.title}
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                {t.engine === 'dsh' && <EngineBadge engine="dsh" />}
                                <ReworkOriginTag originTaskId={t.reworkOfTaskId} />
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleJumpToTask(t.id, {
                                      conversationId: convKey,
                                      view: 'console',
                                    })
                                  }
                                  className="truncate text-left hover:text-[var(--accent-fg)] hover:underline cursor-pointer min-w-0"
                                >
                                  {t.title}
                                </button>
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5 font-mono text-[var(--fg-secondary)] whitespace-nowrap">
                              {t.model || 'default'}
                            </td>
                            <td className="py-2.5 px-2.5 whitespace-nowrap">
                              {t.engine === 'dsh' ? (
                                <DshEffortBadge effort={t.dshEffort} />
                              ) : (
                                <EffortBadge effort={t.effort} />
                              )}
                            </td>
                            <td className="py-2.5 px-2.5 font-mono tabular-nums text-[var(--fg-secondary)] whitespace-nowrap">
                              {formatDuration(t.durationMs)}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {t.status === 'running' ? (
                                  <StatusBadge status="running" />
                                ) : (
                                  <VerdictBadge
                                    verdict={verdict}
                                    reworkResolution={t.reworkResolution}
                                    supersededByTaskId={t.supersededByTaskId}
                                  />
                                )}
                                {targetReworkId && (
                                  <ReworkLinkPill
                                    taskId={targetReworkId}
                                    title={`点击直跳返工单 #${targetReworkId.slice(0, 8)}`}
                                    onClick={() =>
                                      void handleJumpToTask(targetReworkId, {
                                        conversationId: convKey,
                                        view: 'console',
                                      })
                                    }
                                  />
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={safeRecentTasksPage}
                pageSize={TASK_PAGE_SIZE}
                totalItems={allRecentTasks.length}
                onPageChange={setRecentTasksPage}
                compact={!isGlobalSurface}
              />
            </div>
              </>
            )}

            {showGlobalSettings && (
              <>
            {/* Global Settings Header Bar */}
            <div className="rounded-2xl surface-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">全局默认策略</h3>
                <p className="text-xs text-[var(--fg-secondary)] mt-0.5">
                  新对话默认关闭托管与前端 UI 设计，可在各对话顶部单独开关；前端放行规则保存后立即生效。
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveGlobalSettings}
                className="px-4 py-2 rounded-xl text-xs font-medium btn-primary cursor-pointer disabled:opacity-50 shrink-0"
              >
                保存全局默认策略
              </button>
            </div>

            {/* Balanced Two-Column Settings Cards */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start">
              {/* Left Column: Appearance + Engine/DSH */}
              <div className="space-y-3.5">
                {/* Card A: Appearance & Off-Peak */}
                <div className="rounded-2xl surface-card p-4 space-y-3.5 text-xs">
                  <div className="flex items-center justify-between border-b border-[var(--border-primary)] pb-2.5">
                    <span className="text-sm font-semibold inline-flex items-center gap-1.5">
                      <Palette className="w-3.5 h-3.5 text-[var(--accent-fg)]" />
                      外观与峰谷价展示
                    </span>
                    <span className="text-[11px] text-[var(--fg-tertiary)]">深浅色自适应</span>
                  </div>

                  {/* Accent Theme Preset */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="font-medium text-[var(--fg-secondary)]">轻量强调色预设</label>
                      <span className="text-[11px] text-[var(--fg-tertiary)]">点击即生效</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {ACCENT_THEMES.map((theme) => {
                        const meta = ACCENT_THEME_META[theme];
                        const active = currentAccent === theme;
                        return (
                          <button
                            key={theme}
                            type="button"
                            onClick={() => void handleAccentChange(theme)}
                            className={`px-2.5 py-2 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2 ${
                              active ? 'effort-active' : 'effort-idle'
                            }`}
                          >
                            <span
                              className="w-3.5 h-3.5 rounded-full shrink-0"
                              style={{
                                background: `linear-gradient(135deg, ${meta.start} 0%, ${meta.end} 100%)`,
                              }}
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-xs truncate">{meta.label}</div>
                              <div className="text-[10px] text-[var(--fg-tertiary)] truncate">
                                {meta.desc}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Off-Peak Pricing Countdown Settings */}
                  <div className="space-y-2 pt-3 border-t border-[var(--border-primary)]">
                    <div className="flex items-center justify-between">
                      <label className="font-medium text-[var(--fg-secondary)]">
                        峰谷价错峰倒计时（北京时间）
                      </label>
                      <span className="text-[11px] text-[var(--fg-tertiary)]">仅看板提醒</span>
                    </div>
                    <CustomSelect
                      value={offPeakDraft.preset}
                      options={OFF_PEAK_OPTIONS}
                      ariaLabel="峰谷价倒计时预设"
                      compact
                      onChange={(val) => {
                        dirtyRef.current.offPeak = true;
                        setOffPeakDraft((prev) => ({ ...prev, preset: val as OffPeakPreset }));
                      }}
                    />
                    {offPeakDraft.preset === 'custom' && (
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <div className="space-y-1">
                          <label className="text-[11px] text-[var(--fg-tertiary)] block">
                            错峰开始 (HH:MM)
                          </label>
                          <input
                            type="text"
                            value={offPeakDraft.customStart}
                            onChange={(e) => {
                              dirtyRef.current.offPeak = true;
                              setOffPeakDraft((prev) => ({
                                ...prev,
                                customStart: e.target.value,
                              }));
                            }}
                            placeholder="22:00"
                            className="w-full px-2.5 py-1.5 rounded-xl text-xs font-mono input-field"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] text-[var(--fg-tertiary)] block">
                            错峰结束 (HH:MM)
                          </label>
                          <input
                            type="text"
                            value={offPeakDraft.customEnd}
                            onChange={(e) => {
                              dirtyRef.current.offPeak = true;
                              setOffPeakDraft((prev) => ({ ...prev, customEnd: e.target.value }));
                            }}
                            placeholder="08:00"
                            className="w-full px-2.5 py-1.5 rounded-xl text-xs font-mono input-field"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Card B: Default Engine + DSH CLI Config */}
                <div className="rounded-2xl surface-card p-4 space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border-primary)] pb-2.5">
                    <span className="text-sm font-semibold inline-flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5 text-[var(--accent-fg)]" />
                      默认引擎与 DSH (DeepSeek / Qwen)
                    </span>
                    <Badge tone={dshEnv?.available ? 'dsh' : 'muted'}>
                      {dshEnv?.available ? `DSH ${dshEnv.version || '就绪'}` : 'DSH 未就绪'}
                    </Badge>
                  </div>

                  <CustomSelect
                    value={settings.defaultEngine ?? 'codex'}
                    options={ENGINE_OPTIONS}
                    ariaLabel="默认执行引擎"
                    compact
                    onChange={(val) =>
                      patchGlobalSettingsDraft({ defaultEngine: val as ExecutionEngine })
                    }
                  />

                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-[var(--fg-secondary)] block">
                      DSH 可执行文件路径（可选）
                    </label>
                    <input
                      type="text"
                      value={dshBinaryDraft}
                      onChange={(e) => {
                        dirtyRef.current.dshBinary = true;
                        setDshBinaryDraft(e.target.value);
                      }}
                      placeholder="留空自动探测 DSH_CLI_PATH / DSH_BIN / PATH / 桌面版注册表"
                      className="w-full px-2.5 py-1.5 rounded-xl text-xs font-mono input-field"
                    />
                    <p className="text-[11px] text-[var(--fg-tertiary)] leading-snug break-all">
                      {dshEnv?.available
                        ? `当前命中（${dshEnv.source}）：${dshEnv.executable}`
                        : dshEnv?.hasHomeDir
                          ? `已检测到 ${dshEnv.dshHome}（profiles: ${dshEnv.profiles?.join(', ') || '无'}），请填写 dsh.cmd / dsh.exe 路径或设置 DSH_CLI_PATH。`
                          : '填写本机 dsh 路径并保存后立即重新探测。'}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-[var(--fg-secondary)] block">
                        DSH 默认渠道（Provider）
                      </label>
                      <CustomSelect
                        value={dshDefaultProviderDraft}
                        options={dshProviderSelectOptions}
                        ariaLabel="DSH 默认渠道"
                        compact
                        mono
                        onChange={(val) => {
                          dirtyRef.current.dshDefaultProvider = true;
                          dirtyRef.current.globalSettings = true;
                          setDshDefaultProviderDraft(val);
                          const prov = dshProviders.find((p) => p.id === val);
                          const hasCurrent = prov?.models.some(
                            (m) => m.id === dshDefaultModelDraft
                          );
                          if (!hasCurrent && prov?.models[0]?.id) {
                            dirtyRef.current.dshDefaultModel = true;
                            setGlobalDshCustomModelMode(false);
                            setDshDefaultModelDraft(prov.models[0].id);
                          }
                        }}
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-[var(--fg-secondary)] block">
                        DSH 默认模型
                      </label>
                      <CustomSelect
                        value={globalDshCustomModelMode ? '__custom__' : dshDefaultModelDraft}
                        options={globalDshModelSelectOptions}
                        ariaLabel="选择 DSH 默认模型"
                        compact
                        mono
                        align="right"
                        onChange={(val) => {
                          dirtyRef.current.dshDefaultModel = true;
                          dirtyRef.current.globalSettings = true;
                          if (val === '__custom__') {
                            setGlobalDshCustomModelMode(true);
                          } else {
                            setGlobalDshCustomModelMode(false);
                            setDshDefaultModelDraft(val);
                          }
                        }}
                      />
                      {globalDshCustomModelMode && (
                        <input
                          type="text"
                          value={dshDefaultModelDraft}
                          onChange={(e) => {
                            dirtyRef.current.dshDefaultModel = true;
                            dirtyRef.current.globalSettings = true;
                            setDshDefaultModelDraft(e.target.value);
                          }}
                          placeholder="例如 deepseek-flash 或 qwen3-coder-plus"
                          className="w-full px-2.5 py-1.5 rounded-xl text-xs font-mono input-field mt-1"
                        />
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-[var(--fg-secondary)] block">
                        DSH 默认推理档位
                      </label>
                      <CustomSelect
                        value={settings.dshDefaultEffort ?? 'off'}
                        options={allDshEffortOptions}
                        ariaLabel="DSH 默认推理档位"
                        compact
                        mono
                        onChange={(val) =>
                          patchGlobalSettingsDraft({
                            dshDefaultEffort: val as DshReasoningEffort,
                          })
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-[var(--fg-secondary)] block">
                        DSH 单轮思考熔断
                      </label>
                      <CustomSelect
                        value={String(settings.dshMaxThinkingSec ?? 60)}
                        options={globalDshThinkingOptions}
                        ariaLabel="DSH 单轮思考熔断"
                        compact
                        mono
                        align="right"
                        onChange={(val) =>
                          patchGlobalSettingsDraft({ dshMaxThinkingSec: Number(val) })
                        }
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-medium text-[var(--fg-secondary)]">
                        DSH 模型预设
                      </label>
                      <span className="font-mono text-[11px] text-[var(--fg-tertiary)]">
                        {dshPresetsDraft.length} 项
                      </span>
                    </div>
                    <TagInput
                      values={dshPresetsDraft}
                      placeholder="输入 DSH / Qwen 模型名后回车"
                      onChange={(next) => {
                        dirtyRef.current.dshPresets = true;
                        setDshPresetsDraft(next);
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Right Column: Codex Runtime Defaults + Guard Allowlist Rules */}
              <div className="space-y-3.5">
                {/* Card C: Codex Defaults & Runtime Switches */}
                <div className="rounded-2xl surface-card p-4 space-y-3.5 text-xs">
                  <div className="flex items-center justify-between border-b border-[var(--border-primary)] pb-2.5">
                    <span className="text-sm font-semibold inline-flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent-fg)]" />
                      Codex 默认参数与运行选项
                    </span>
                    <span className="text-[11px] text-[var(--fg-tertiary)]">新对话套用</span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1.5">
                      <label className="font-medium text-[var(--fg-secondary)] block">
                        默认思考程度
                      </label>
                      <CustomSelect
                        value={settings.defaultEffort}
                        options={allEffortOptions}
                        ariaLabel="默认思考程度"
                        compact
                        mono
                        onChange={(val) =>
                          patchGlobalSettingsDraft({ defaultEffort: val as ReasoningEffort })
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="font-medium text-[var(--fg-secondary)] block">
                        默认沙箱策略
                      </label>
                      <CustomSelect
                        value={settings.defaultSandbox}
                        options={SANDBOX_OPTIONS}
                        ariaLabel="默认沙箱策略"
                        compact
                        mono
                        align="right"
                        onChange={(val) =>
                          patchGlobalSettingsDraft({ defaultSandbox: val as SandboxMode })
                        }
                      />
                    </div>
                  </div>

                  {/* Default Dual Timeout */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1.5">
                      <label className="font-medium text-[var(--fg-secondary)] block">
                        默认静默超时
                      </label>
                      <CustomSelect
                        value={String(settings.idleTimeoutSec ?? 300)}
                        options={globalIdleTimeoutOptions}
                        ariaLabel="默认无输出静默超时"
                        compact
                        mono
                        onChange={(val) => {
                          const nextIdle = Number(val);
                          patchGlobalSettingsDraft({
                            idleTimeoutSec: nextIdle,
                            maxTotalTimeoutSec: Math.max(
                              nextIdle,
                              settings.maxTotalTimeoutSec ?? 1800
                            ),
                          });
                        }}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="font-medium text-[var(--fg-secondary)] block">
                        默认总时长兜底
                      </label>
                      <CustomSelect
                        value={String(settings.maxTotalTimeoutSec ?? 1800)}
                        options={globalTotalTimeoutOptions}
                        ariaLabel="默认总时长兜底"
                        compact
                        mono
                        align="right"
                        onChange={(val) => {
                          const nextTotal = Number(val);
                          patchGlobalSettingsDraft({
                            maxTotalTimeoutSec: Math.max(settings.idleTimeoutSec ?? 300, nextTotal),
                          });
                        }}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="font-medium text-[var(--fg-secondary)]">补充模型预设</label>
                      <span className="font-mono text-[11px] text-[var(--fg-tertiary)]">
                        {presetsDraft.length} 项
                      </span>
                    </div>
                    <TagInput
                      values={presetsDraft}
                      placeholder="输入模型 ID 后回车添加"
                      onChange={(next) => {
                        dirtyRef.current.presets = true;
                        setPresetsDraft(next);
                      }}
                    />
                  </div>

                  <div className="pt-2.5 border-t border-[var(--border-primary)] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span>默认开启极速推理（service_tier="priority"）</span>
                      <Switch
                        checked={Boolean(settings.fastMode)}
                        ariaLabel="默认开启极速推理"
                        onChange={(next) => patchGlobalSettingsDraft({ fastMode: next })}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span>默认禁用重型 node_repl（防卡死提速）</span>
                      <Switch
                        checked={Boolean(settings.disableNodeRepl)}
                        ariaLabel="默认禁用重型 node_repl"
                        onChange={(next) => patchGlobalSettingsDraft({ disableNodeRepl: next })}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span>非 Git 目录自动追加 --skip-git-repo-check</span>
                      <Switch
                        checked={settings.skipGitRepoCheck}
                        ariaLabel="非 Git 目录自动追加 --skip-git-repo-check"
                        onChange={(next) => patchGlobalSettingsDraft({ skipGitRepoCheck: next })}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span>同任务返工默认启用 codex exec resume</span>
                      <Switch
                        checked={settings.autoResume}
                        ariaLabel="同任务返工默认启用 codex exec resume"
                        onChange={(next) => patchGlobalSettingsDraft({ autoResume: next })}
                      />
                    </div>
                  </div>
                </div>

                {/* Card D: PreToolUse Guard & Frontend Allowlist Rules */}
                <div className="rounded-2xl surface-card p-4 space-y-3 text-xs">
                  <div className="flex items-center justify-between border-b border-[var(--border-primary)] pb-2.5">
                    <span className="text-sm font-semibold inline-flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent-fg)]" />
                      守卫权限与前端放行规则
                    </span>
                    <span className="text-[11px] text-[var(--fg-tertiary)]">保存即生效</span>
                  </div>

                  <div className="p-2.5 rounded-xl border border-[var(--border-primary)] surface-muted space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <Globe className="w-3.5 h-3.5 text-[var(--accent-fg)] shrink-0" />
                        托管模式允许调用 browser 子代理
                      </span>
                      <Switch
                        checked={Boolean(settings.allowBrowserSubagent)}
                        disabled={busy}
                        ariaLabel="托管模式允许调用 browser 子代理"
                        onChange={(next) => void handleToggleBrowserSubagent(next)}
                      />
                    </div>
                    <p className="text-[11px] text-[var(--fg-tertiary)] leading-snug">
                      切换后立即对 guard.ps1 生效（默认关闭）。仅按类型放行 browser，页面内只读依赖提示词约束与宿主站点确认。
                    </p>
                  </div>

                  <div className="p-2.5 rounded-xl border border-[var(--border-primary)] surface-muted space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <Palette className="w-3.5 h-3.5 text-[var(--accent-fg)] shrink-0" />
                        新对话默认开启 Antigravity 前端 UI 设计
                      </span>
                      <Switch
                        checked={Boolean(settings.defaultAllowFrontendEdits)}
                        disabled={busy}
                        ariaLabel="新对话默认开启 Antigravity 前端 UI 设计"
                        onChange={(next) => void handleToggleDefaultFrontendEdits(next)}
                      />
                    </div>
                    <p className="text-[11px] text-[var(--fg-tertiary)] leading-snug">
                      仅作为新对话初始值（默认关闭）；已有对话在顶部托管栏独立控制，互不影响。开启后按下方后缀与目录规则放行。
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="font-medium text-[var(--fg-secondary)]">前端放行后缀</label>
                      <span className="font-mono text-[11px] text-[var(--fg-tertiary)]">
                        {frontendExtDraft.length} 项
                      </span>
                    </div>
                    <TagInput
                      values={frontendExtDraft}
                      placeholder="留空可关闭后缀放行"
                      onChange={(next) => {
                        dirtyRef.current.frontendExt = true;
                        setFrontendExtDraft(next);
                      }}
                    />
                    <p className="text-[11px] text-[var(--fg-tertiary)]">
                      工作区内命中后缀可直接编辑；清空全部标签并保存可关闭该规则。
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="font-medium text-[var(--fg-secondary)]">前端放行目录</label>
                      <span className="font-mono text-[11px] text-[var(--fg-tertiary)]">
                        {frontendDirDraft.length} 项
                      </span>
                    </div>
                    <TagInput
                      values={frontendDirDraft}
                      placeholder="留空可关闭目录放行"
                      onChange={(next) => {
                        dirtyRef.current.frontendDir = true;
                        setFrontendDirDraft(next);
                      }}
                    />
                    <p className="text-[11px] text-[var(--fg-tertiary)]">
                      仅放行这些工作区相对目录下的 .ts/.js/.mts/.mjs/.cts/.cjs；清空保存可关闭。
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="font-medium text-[var(--fg-secondary)]">
                        审查阶段只读命令参考前缀
                      </label>
                      <span className="font-mono text-[11px] text-[var(--fg-tertiary)]">
                        {allowlistDraft.length} 项
                      </span>
                    </div>
                    <TagInput
                      values={allowlistDraft}
                      placeholder="例如 git diff"
                      onChange={(next) => {
                        dirtyRef.current.allowlist = true;
                        setAllowlistDraft(next);
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Save Action */}
            <div className="flex justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveGlobalSettings}
                className="w-full sm:w-auto px-6 py-2 rounded-xl text-xs font-medium btn-primary cursor-pointer disabled:opacity-50"
              >
                保存全局默认策略
              </button>
            </div>
              </>
            )}
          </div>
        )}
      </main>

      {/* Floating Toast Overlay (Top Center, Zero Layout Shift) */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-3 left-1/2 -translate-x-1/2 z-50 w-[min(460px,calc(100vw-24px))] pointer-events-none"
        >
          <div
            className={`pointer-events-auto px-3.5 py-2.5 rounded-2xl border text-xs flex items-center justify-between gap-2.5 toast-surface toast-${toast.tone}`}
          >
            <span className="leading-snug break-words min-w-0 flex-1">{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-xs opacity-75 hover:opacity-100 cursor-pointer shrink-0 font-medium"
            >
              关闭
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
