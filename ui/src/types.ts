export const EXECUTION_ENGINES = ['codex', 'dsh'] as const;
export type ExecutionEngine = (typeof EXECUTION_ENGINES)[number];

export const ACCENT_THEMES = ['indigo', 'emerald', 'amber'] as const;
export type AccentTheme = (typeof ACCENT_THEMES)[number];

export const BANNER_FIT_MODES = ['cover-center', 'cover-top', 'cover-bottom', 'contain'] as const;
export type BannerFitMode = (typeof BANNER_FIT_MODES)[number];

export interface HeroBannerConfig {
  hasImage: boolean;
  fitMode: BannerFitMode;
  zoom: number;
  positionX: number;
  positionY: number;
  updatedAt: string | null;
}

export const DSH_REASONING_EFFORTS = [
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const;
export type DshReasoningEffort = (typeof DSH_REASONING_EFFORTS)[number];

export const DSH_OFFICIAL_PROVIDERS = ['deepseek-official', 'deepseek-account'] as const;
export const DSH_OFFICIAL_EFFORTS: DshReasoningEffort[] = ['off', 'low', 'high', 'max'];

export interface DshModelEntry {
  id: string;
  name: string;
  reasoningSupported: boolean;
  efforts: DshReasoningEffort[];
  defaultEffort: DshReasoningEffort | null;
}

export interface DshProviderCatalog {
  id: string;
  displayName: string;
  models: DshModelEntry[];
}

export interface DshCatalog {
  dshHome: string;
  installed: boolean;
  desktopDefault: { provider: string; model: string; reasoningEffort?: string } | null;
  providers: DshProviderCatalog[];
}

export interface DeepSeekPricingTier {
  tier: 'peak' | 'valley';
  isPeak: boolean;
  label: string;
  multiplier: number;
  reason: string;
  nextChangeAt: string | null;
  nextTier: 'peak' | 'valley';
  nextLabel: string;
}

export interface DshUsage {
  available: boolean;
  currency: string;
  balance: number | null;
  rechargeBalance?: number | null;
  bonusBalance?: number | null;
  todayUsage: number | null;
  date: string | null;
  recentModels: string[];
  pricingTier: DeepSeekPricingTier;
  source: 'local-ledger' | 'live-account' | 'live-api';
  updatedAt?: string | null;
  warning: string | null;
}

export const OFF_PEAK_PRESETS = [
  'deepseek-official',
  'bailian',
  'deepseek',
  'custom',
  'off',
] as const;
export type OffPeakPreset = (typeof OFF_PEAK_PRESETS)[number];

export interface OffPeakConfig {
  preset: OffPeakPreset;
  customStart: string;
  customEnd: string;
}

export interface DshEnvironmentInfo {
  available: boolean;
  version?: string;
  executable?: string;
  source?: 'configured' | 'env' | 'path' | 'desktop' | 'none';
  dshHome?: string;
  hasHomeDir?: boolean;
  profiles?: string[];
  error?: string;
}

export const REASONING_EFFORTS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
] as const;

export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];
export type SandboxMode = 'workspace-write' | 'approve-for-me' | 'read-only';
export type TaskStatus = 'running' | 'completed' | 'failed';
export type ReviewVerdict = 'pending' | 'approved' | 'needs_rework';
export type ViewKey = 'setup' | 'console' | 'review' | 'global';

export interface ModelEffortOption {
  effort: ReasoningEffort;
  description: string;
}

export interface ModelCatalogEntry {
  slug: string;
  displayName: string;
  description: string;
  supportsFast: boolean;
  fastTierDescription?: string;
  defaultEffort: ReasoningEffort;
  efforts: ModelEffortOption[];
}

export interface QuotaWindow {
  usedPercent: number;
  remainingPercent: number;
  windowMinutes: number | null;
  resetsAt: number | null;
  expired: boolean;
}

export interface CodexQuota {
  available: boolean;
  source: 'local-session' | 'live-rpc';
  updatedAt: string | null;
  planType: string | null;
  fiveHour: QuotaWindow | null;
  weekly: QuotaWindow | null;
  warning: string | null;
}

export interface GlobalCodexConfig {
  path: string;
  exists: boolean;
  model: string | null;
  reasoningEffort: string | null;
  serviceTier: string | null;
  fastMode: boolean;
  inSync: boolean;
}

export interface RuntimeSettings {
  fastMode: boolean;
  disableNodeRepl: boolean;
  idleTimeoutSec: number;
  maxTotalTimeoutSec: number;
}

export interface TaskEvent {
  timestamp: string;
  kind: 'info' | 'read' | 'edit' | 'exec' | 'message' | 'error';
  summary: string;
}

export interface ReviewFinding {
  file?: string;
  line?: number;
  severity: 'low' | 'medium' | 'high';
  message: string;
  suggestion?: string;
}

export interface ReworkResolution {
  taskId: string;
  status: TaskStatus;
  verdict: ReviewVerdict;
  rounds: number;
}

export interface TaskRecord {
  engine?: ExecutionEngine;
  dshProvider?: string;
  dshEffort?: DshReasoningEffort;
  dshMaxThinkingSec?: number;
  id: string;
  title: string;
  prompt: string;
  acceptanceCriteria: string[];
  model: string;
  effort: ReasoningEffort;
  sandbox: SandboxMode;
  fastMode?: boolean;
  resume: boolean;
  threadId?: string;
  reworkOfTaskId?: string;
  supersededByTaskId?: string;
  reworkResolution?: ReworkResolution;
  status: TaskStatus;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  exitCode?: number;
  lastMessage?: string;
  stderr?: string;
  events: TaskEvent[];
  changedFiles: string[];
  diffStat?: { additions: number; deletions: number };
  diffText?: string;
  diffTruncated?: boolean;
  review: {
    verdict: ReviewVerdict;
    summary?: string;
    findings: ReviewFinding[];
    reviewedAt?: string;
  };
}

export interface ConversationSession extends RuntimeSettings {
  title?: string;
  conversationId: string;
  enabled: boolean;
  allowFrontendEdits: boolean;
  engine: ExecutionEngine;
  model: string;
  dshProvider: string;
  dshModel: string;
  dshEffort: DshReasoningEffort;
  dshMaxThinkingSec: number;
  dshActiveSessionId?: string;
  effort: ReasoningEffort;
  sandbox: SandboxMode;
  autoResume: boolean;
  skipGitRepoCheck: boolean;
  activeThreadId?: string;
  workspaceDir?: string;
  updatedAt: string;
  tasks: TaskRecord[];
}

export interface GlobalSettings extends RuntimeSettings {
  heroBanner: HeroBannerConfig;
  defaultEngine: ExecutionEngine;
  dshBinaryPath: string;
  dshDefaultProvider: string;
  dshDefaultModel: string;
  dshDefaultEffort: DshReasoningEffort;
  dshMaxThinkingSec: number;
  dshModelPresets: string[];
  accentTheme: AccentTheme;
  allowBrowserSubagent: boolean;
  defaultAllowFrontendEdits: boolean;
  offPeak: OffPeakConfig;
  defaultModel: string;
  defaultEffort: ReasoningEffort;
  defaultSandbox: SandboxMode;
  autoResume: boolean;
  skipGitRepoCheck: boolean;
  strictReadOnly: boolean;
  modelPresets: string[];
  readOnlyAllowlist: string[];
  frontendExtensions: string[];
  frontendDirectories: string[];
}

export interface EnvironmentInfo {
  available: boolean;
  version?: string;
  executable?: string;
  localDefaultModel?: string;
  localDefaultEffort?: string;
  error?: string;
  dsh?: DshEnvironmentInfo;
}

export interface RecentTaskSummary {
  conversationId: string;
  id: string;
  engine?: ExecutionEngine;
  dshProvider?: string;
  dshEffort?: DshReasoningEffort;
  title: string;
  model: string;
  effort: ReasoningEffort;
  status: TaskStatus;
  durationMs?: number;
  verdict: ReviewVerdict;
  startedAt: string;
  reworkOfTaskId?: string;
  supersededByTaskId?: string;
  reworkResolution?: ReworkResolution;
}

export interface SessionListItem {
  title?: string;
  conversationId: string;
  enabled: boolean;
  workspaceDir?: string;
  taskCount: number;
  updatedAt: string;
  isCurrentActive: boolean;
}

export interface UiSnapshot {
  activeConversationId?: string;
  availableSessions?: SessionListItem[];
  view?: ViewKey;
  conversationId?: string;
  boundConversation?: boolean;
  session: ConversationSession;
  settings: GlobalSettings;
  environment: EnvironmentInfo;
  heroBannerImage?: string | null;
  quota?: CodexQuota;
  dshCatalog?: DshCatalog;
  dshUsage?: DshUsage;
  modelsCatalog?: ModelCatalogEntry[];
  globalCodexConfig?: GlobalCodexConfig;
  synced?: boolean;
  backupPath?: string | null;
  recentTasks?: Array<TaskRecord | RecentTaskSummary>;
  task?: TaskRecord;
  selectedTaskId?: string;
  stats?: {
    totalTasks: number;
    approvedTasks: number;
    activeConversations: number;
  };
}
