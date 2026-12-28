import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  CornerDownRight,
  FileCode2,
  Gauge,
  Moon,
  Plus,
  Power,
  RefreshCw,
  ShieldCheck,
  Sun,
  Wallet,
  X,
} from 'lucide-react';
import type {
  AccentTheme,
  CodexQuota,
  DeepSeekPricingTier,
  DshReasoningEffort,
  DshUsage,
  ExecutionEngine,
  OffPeakConfig,
  OffPeakPreset,
  QuotaWindow,
  ReasoningEffort,
  ReviewVerdict,
  ReworkResolution,
  SessionListItem,
  TaskStatus,
} from '../types';

export const ACCENT_THEME_META: Record<
  AccentTheme,
  { label: string; desc: string; start: string; end: string }
> = {
  indigo: { label: '紫靛', desc: '默认柔光靛紫', start: '#6366f1', end: '#8b5cf6' },
  emerald: { label: '翠青', desc: '清透翠绿青岚', start: '#10b981', end: '#14b8a6' },
  amber: { label: '琥珀', desc: '暖调琥珀橙金', start: '#f59e0b', end: '#f97316' },
};

export const OFF_PEAK_PRESET_META: Record<
  OffPeakPreset,
  { label: string; shortLabel: string; start: string; end: string; hint: string }
> = {
  'deepseek-official': {
    label: 'DeepSeek 官方峰谷价 (工作日 09-12 / 14-18 峰价 2×)',
    shortLabel: 'DeepSeek 官方',
    start: '18:00',
    end: '09:00',
    hint: '含 2026–2027 法定节假日与周末全天谷价',
  },
  bailian: {
    label: '阿里云百炼 / Qwen 夜间错峰 (22:00–08:00)',
    shortLabel: '百炼夜间',
    start: '22:00',
    end: '08:00',
    hint: '北京时间 22:00–08:00',
  },
  deepseek: {
    label: 'DeepSeek 经典错峰 (00:30–08:30)',
    shortLabel: '经典错峰',
    start: '00:30',
    end: '08:30',
    hint: '北京时间 00:30–08:30',
  },
  custom: {
    label: '自定义错峰时段 (北京时间)',
    shortLabel: '自定义错峰',
    start: '22:00',
    end: '08:00',
    hint: '按自定义 HH:MM 起止',
  },
  off: {
    label: '关闭峰谷价倒计时卡片',
    shortLabel: '已关闭',
    start: '22:00',
    end: '08:00',
    hint: '隐藏倒计时条',
  },
};

export const EFFORT_META: Record<
  ReasoningEffort,
  { label: string; short: string; desc: string }
> = {
  none: { label: 'None · 关闭', short: 'none', desc: '关闭显式推理，极速直出' },
  minimal: { label: 'Minimal · 极轻', short: 'minimal', desc: '极少思考，适合简单问答' },
  low: { label: 'Low · 快速', short: 'low', desc: '小改动与脚本修补' },
  medium: { label: 'Medium · 均衡', short: 'medium', desc: '常规功能与单元测试' },
  high: { label: 'High · 深度', short: 'high', desc: '跨文件重构与排错' },
  xhigh: { label: 'XHigh · 极限', short: 'xhigh', desc: '复杂架构与疑难问题' },
  max: { label: 'Max · 最大', short: 'max', desc: '最高推理深度，攻坚难题' },
  ultra: { label: 'Ultra · 超强', short: 'ultra', desc: '极限深度与自动拆解协同' },
};

export const DSH_EFFORT_META: Record<
  DshReasoningEffort,
  { label: string; desc: string }
> = {
  off: { label: 'Off · 关闭', desc: '日常推荐，不思考直出防卡死' },
  minimal: { label: 'Minimal · 极轻', desc: '极简思考，快速响应' },
  low: { label: 'Low · 轻思考', desc: 'Codex 缺额替补推荐档位' },
  medium: { label: 'Medium · 均衡', desc: '中等思考深度' },
  high: { label: 'High · 深度', desc: '较深推理（注意思考熔断）' },
  xhigh: { label: 'XHigh · 极深', desc: '高强度深度思考' },
  max: { label: 'Max · 最大', desc: '最高思考深度（耗时较长）' },
};

export function Badge({
  tone = 'muted',
  className = '',
  children,
}: {
  tone?: 'muted' | 'success' | 'warning' | 'danger' | 'info' | 'dsh';
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-xs font-medium whitespace-nowrap badge-${tone} ${className}`}
    >
      {children}
    </span>
  );
}

export function EngineBadge({ engine }: { engine?: ExecutionEngine }) {
  if (engine === 'dsh') {
    return (
      <Badge tone="dsh" className="font-mono text-[11px]">
        DSH
      </Badge>
    );
  }
  return (
    <Badge tone="info" className="font-mono text-[11px]">
      Codex
    </Badge>
  );
}

export function DshEffortBadge({ effort }: { effort?: DshReasoningEffort }) {
  const level = effort ?? 'off';
  const tone =
    level === 'max' || level === 'xhigh'
      ? 'danger'
      : level === 'high'
        ? 'warning'
        : level === 'low' || level === 'medium'
          ? 'dsh'
          : 'muted';
  return (
    <Badge tone={tone} className="font-mono">
      {level}
    </Badge>
  );
}

export function AccentSwatchPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: AccentTheme;
  onChange: (next: AccentTheme) => void;
  disabled?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="界面强调色预设"
      className="inline-flex items-center gap-2 px-2.5 h-7 rounded-xl border border-[var(--border-primary)] surface-muted shrink-0"
    >
      {(['indigo', 'emerald', 'amber'] as AccentTheme[]).map((theme) => {
        const meta = ACCENT_THEME_META[theme];
        const active = value === theme;
        return (
          <button
            key={theme}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={`强调色：${meta.label}`}
            title={`强调色：${meta.label}（${meta.desc}）`}
            disabled={disabled}
            onClick={() => onChange(theme)}
            className={`w-3 h-3 rounded-full transition-transform cursor-pointer disabled:opacity-50 ${
              active ? 'accent-swatch-ring' : 'opacity-70 hover:opacity-100 hover:scale-110'
            }`}
            style={{
              background: `linear-gradient(135deg, ${meta.start} 0%, ${meta.end} 100%)`,
            }}
          />
        );
      })}
    </div>
  );
}

function parseClockMinutes(clock: string, fallback: number): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clock.trim());
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatHourMin(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const days = Math.floor(safe / 86400);
  let hours = Math.floor((safe % 86400) / 3600);
  let mins = Math.ceil((safe % 3600) / 60);
  if (mins >= 60) {
    hours += 1;
    mins = 0;
  }
  if (days > 0) return `${days}天 ${hours}小时`;
  if (hours > 0) return `${hours}小时 ${mins}分`;
  return `${Math.max(1, mins)}分钟`;
}

export function computeOffPeakStatus(config: OffPeakConfig, nowMs: number) {
  if (config.preset === 'off' || config.preset === 'deepseek-official') return null;
  const presetMeta = OFF_PEAK_PRESET_META[config.preset] ?? OFF_PEAK_PRESET_META.bailian;
  const startStr = config.preset === 'custom' ? config.customStart : presetMeta.start;
  const endStr = config.preset === 'custom' ? config.customEnd : presetMeta.end;
  const startMin = parseClockMinutes(startStr, 22 * 60);
  const endMin = parseClockMinutes(endStr, 8 * 60);
  const startLabel = `${String(Math.floor(startMin / 60)).padStart(2, '0')}:${String(startMin % 60).padStart(2, '0')}`;
  const endLabel = `${String(Math.floor(endMin / 60)).padStart(2, '0')}:${String(endMin % 60).padStart(2, '0')}`;

  const bj = new Date(nowMs + 8 * 3600_000);
  const nowSec = bj.getUTCHours() * 3600 + bj.getUTCMinutes() * 60 + bj.getUTCSeconds();
  const beijingClock = `${String(bj.getUTCHours()).padStart(2, '0')}:${String(bj.getUTCMinutes()).padStart(2, '0')}`;

  const DAY = 86400;
  const startSec = startMin * 60;
  const endSec = endMin * 60;

  let isOffPeak = false;
  let remainingSec = 0;
  let progressPercent = 0;
  let fullDay = false;

  if (startSec === endSec) {
    isOffPeak = true;
    fullDay = true;
    progressPercent = 100;
  } else if (startSec < endSec) {
    const offDuration = endSec - startSec;
    const peakDuration = DAY - offDuration;
    if (nowSec >= startSec && nowSec < endSec) {
      isOffPeak = true;
      const elapsed = nowSec - startSec;
      remainingSec = endSec - nowSec;
      progressPercent = Math.round((elapsed / offDuration) * 100);
    } else {
      isOffPeak = false;
      remainingSec = nowSec < startSec ? startSec - nowSec : DAY - nowSec + startSec;
      const elapsed = peakDuration - remainingSec;
      progressPercent = Math.round((elapsed / peakDuration) * 100);
    }
  } else {
    const offDuration = DAY - startSec + endSec;
    const peakDuration = startSec - endSec;
    if (nowSec >= startSec || nowSec < endSec) {
      isOffPeak = true;
      const elapsed = nowSec >= startSec ? nowSec - startSec : DAY - startSec + nowSec;
      remainingSec = offDuration - elapsed;
      progressPercent = Math.round((elapsed / offDuration) * 100);
    } else {
      isOffPeak = false;
      const elapsed = nowSec - endSec;
      remainingSec = startSec - nowSec;
      progressPercent = Math.round((elapsed / peakDuration) * 100);
    }
  }

  return {
    isOffPeak,
    fullDay,
    label: presetMeta.shortLabel,
    windowText: `${startLabel}–${endLabel}`,
    beijingClock,
    countdownText: fullDay
      ? '全天错峰窗口'
      : isOffPeak
        ? `距恢复忙时 ${formatHourMin(remainingSec)}`
        : `距下次错峰 ${formatHourMin(remainingSec)}`,
    progressPercent: Math.max(0, Math.min(100, progressPercent)),
  };
}

export function OffPeakCard({
  config,
  pricingTier,
  onConfigure,
}: {
  config?: OffPeakConfig;
  pricingTier?: DeepSeekPricingTier;
  onConfigure?: () => void;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const bjClock = useMemo(() => {
    const bj = new Date(nowMs + 8 * 3600_000);
    return `${String(bj.getUTCHours()).padStart(2, '0')}:${String(bj.getUTCMinutes()).padStart(2, '0')}`;
  }, [nowMs]);

  const customStatus = useMemo(
    () => (config ? computeOffPeakStatus(config, nowMs) : null),
    [config, nowMs]
  );

  if (!config || config.preset === 'off') return null;

  // Mode A: Real DeepSeek Official Peak/Valley Calendar (with holidays & weekends)
  if (config.preset === 'deepseek-official') {
    const isPeak = Boolean(pricingTier?.isPeak);
    const nextMs = pricingTier?.nextChangeAt ? Date.parse(pricingTier.nextChangeAt) : NaN;
    const remainSec = Number.isFinite(nextMs) ? Math.max(0, Math.floor((nextMs - nowMs) / 1000)) : null;
    const countdown =
      remainSec === null
        ? '时段计算中'
        : remainSec <= 0
          ? `即将切换${pricingTier?.nextLabel || ''}`
          : `距切换${pricingTier?.nextLabel || ''} ${formatHourMin(remainSec)}`;
    const reason = pricingTier?.reason || '工作日 09:00-12:00 / 14:00-18:00 峰价';

    return (
      <div
        className={`rounded-2xl px-3.5 py-2.5 space-y-1.5 ${
          !isPeak ? 'offpeak-card-active' : 'offpeak-card-peak'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            {!isPeak ? (
              <Moon className="w-3.5 h-3.5 text-[var(--tone-success)] shrink-0" />
            ) : (
              <Sun className="w-3.5 h-3.5 text-[var(--tone-warning)] shrink-0" />
            )}
            <span className="text-xs font-semibold">
              {!isPeak ? 'DeepSeek 谷价 (1×)' : 'DeepSeek 峰价 (2×)'}
            </span>
            <Badge tone={!isPeak ? 'success' : 'warning'}>{reason}</Badge>
          </div>

          <div className="flex items-center gap-2 shrink-0 text-[11px]">
            <span className="font-mono tabular-nums text-[var(--fg-secondary)]">{countdown}</span>
            <span className="font-mono tabular-nums text-[var(--fg-tertiary)] hidden sm:inline">
              京 {bjClock}
            </span>
            {onConfigure && (
              <button
                type="button"
                onClick={onConfigure}
                className="text-[var(--accent-fg)] hover:underline cursor-pointer"
              >
                调整
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Mode B: Custom / Bailian / Classic Beijing Time Window
  if (!customStatus) return null;

  return (
    <div
      className={`rounded-2xl px-3.5 py-2.5 space-y-2 ${
        customStatus.isOffPeak ? 'offpeak-card-active' : 'offpeak-card-peak'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {customStatus.isOffPeak ? (
            <Moon className="w-3.5 h-3.5 text-[var(--tone-success)] shrink-0" />
          ) : (
            <Sun className="w-3.5 h-3.5 text-[var(--tone-warning)] shrink-0" />
          )}
          <span className="text-xs font-semibold">
            {customStatus.isOffPeak ? '错峰优惠中' : '忙时标准价'}
          </span>
          <Badge tone={customStatus.isOffPeak ? 'success' : 'muted'}>
            {customStatus.label} {customStatus.windowText}
          </Badge>
        </div>

        <div className="flex items-center gap-2 shrink-0 text-[11px]">
          <span className="font-mono tabular-nums text-[var(--fg-secondary)]">
            {customStatus.countdownText}
          </span>
          <span className="font-mono tabular-nums text-[var(--fg-tertiary)] hidden sm:inline">
            京 {customStatus.beijingClock}
          </span>
          {onConfigure && (
            <button
              type="button"
              onClick={onConfigure}
              className="text-[var(--accent-fg)] hover:underline cursor-pointer"
            >
              调整
            </button>
          )}
        </div>
      </div>

      <div className="h-1 rounded-full bg-[color-mix(in_srgb,var(--fg-primary)_9%,var(--bg-secondary))] overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${
            customStatus.isOffPeak ? 'quota-fill-weekly' : 'quota-fill-warning'
          }`}
          style={{ width: `${customStatus.progressPercent}%` }}
        />
      </div>
    </div>
  );
}

function formatMoney(value: number | null | undefined, currency: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '--';
  const symbol = currency === 'CNY' ? '¥' : currency === 'USD' ? '$' : `${currency} `;
  return `${symbol}${value.toFixed(2)}`;
}

export function DshBalanceCard({
  usage,
  canRefresh,
  refreshing,
  onRefresh,
  onWarningClick,
  className = '',
}: {
  usage?: DshUsage;
  canRefresh: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onWarningClick?: (message: string) => void;
  className?: string;
}) {
  if (!usage) return null;
  const currency = usage.currency || 'CNY';
  const sourceLabel =
    usage.source === 'live-account'
      ? '实时账号'
      : usage.source === 'live-api'
        ? '实时 API'
        : '本地账本';
  const isLive = usage.source !== 'local-ledger';

  return (
    <div className={`rounded-2xl surface-card p-3.5 space-y-2.5 flex flex-col justify-between ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <Wallet className="w-3.5 h-3.5 text-[var(--accent-fg)] shrink-0" />
          <span className="text-xs font-semibold">DeepSeek 余额</span>
          <Badge tone={isLive ? 'success' : 'muted'}>{sourceLabel}</Badge>
          {usage.warning && (
            <button
              type="button"
              title={usage.warning}
              onClick={() => onWarningClick?.(usage.warning!)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium badge-warning cursor-pointer shrink-0"
            >
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>提示</span>
            </button>
          )}
          {usage.updatedAt && (
            <span className="text-[11px] font-mono tabular-nums text-[var(--fg-tertiary)] hidden sm:inline">
              {formatTime(usage.updatedAt)}
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={!canRefresh || refreshing}
          onClick={onRefresh}
          title="读取本地 ~/.dsh 登录态或 API Key 刷新 DeepSeek 实时余额（15s 冷却）"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium btn-outline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
        >
          <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin text-[var(--accent-fg)]' : ''}`} />
          <span>{refreshing ? '刷新中…' : '刷新余额'}</span>
        </button>
      </div>

      {usage.available ? (
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-xl border border-[var(--border-primary)] surface-muted p-2.5 space-y-1">
            <div className="text-[11px] text-[var(--fg-secondary)]">账户余额</div>
            <div className="text-base font-semibold font-mono tabular-nums tracking-tight">
              {formatMoney(usage.balance, currency)}
            </div>
            {(usage.rechargeBalance != null || usage.bonusBalance != null) && (
              <div className="text-[10px] font-mono text-[var(--fg-tertiary)] truncate">
                充值 {formatMoney(usage.rechargeBalance, currency)} · 赠金{' '}
                {formatMoney(usage.bonusBalance, currency)}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[var(--border-primary)] surface-muted p-2.5 space-y-1">
            <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--fg-secondary)]">
              <span>当日消耗</span>
              {usage.date && (
                <span className="font-mono text-[10px] text-[var(--fg-tertiary)]">
                  {usage.date}
                </span>
              )}
            </div>
            <div className="text-base font-semibold font-mono tabular-nums tracking-tight">
              {formatMoney(usage.todayUsage, currency)}
            </div>
            <div className="text-[10px] text-[var(--fg-tertiary)] truncate">
              读自 ~/.dsh/.dshw-usage.json
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-[var(--border-primary)] surface-muted px-3 py-2 text-xs text-[var(--fg-tertiary)]">
          本地尚无 ~/.dsh/.dshw-usage.json 账本记录，可点击右上角「刷新余额」查询。
        </div>
      )}
    </div>
  );
}

export function StatusBadge({ status }: { status: TaskStatus }) {
  if (status === 'running') {
    return (
      <Badge tone="warning">
        <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
        <span className="shimmer-text">执行中</span>
      </Badge>
    );
  }
  if (status === 'completed') {
    return (
      <Badge tone="success">
        <span className="w-1.5 h-1.5 rounded-full bg-current" />
        已完成
      </Badge>
    );
  }
  return (
    <Badge tone="danger">
      <span className="w-1.5 h-1.5 rounded-full bg-current" />
      失败
    </Badge>
  );
}

export function describeReworkResolution(resolution?: ReworkResolution): {
  label: string;
  shortLabel: string;
  tone: 'muted' | 'success' | 'warning' | 'danger' | 'info';
} {
  if (!resolution) {
    return { label: '已返工', shortLabel: '已返工', tone: 'info' };
  }
  if (resolution.status === 'running') {
    return { label: '已返工 · 执行中', shortLabel: '执行中', tone: 'warning' };
  }
  if (resolution.status === 'failed') {
    return { label: '已返工 · 失败', shortLabel: '失败', tone: 'danger' };
  }
  if (resolution.verdict === 'approved') {
    return { label: '已返工 · 已通过', shortLabel: '已通过', tone: 'success' };
  }
  if (resolution.verdict === 'needs_rework') {
    return { label: '已返工 · 仍待修', shortLabel: '仍待修', tone: 'warning' };
  }
  return { label: '已返工 · 待审查', shortLabel: '待审查', tone: 'info' };
}

export function VerdictBadge({
  verdict,
  reworkResolution,
  supersededByTaskId,
}: {
  verdict: ReviewVerdict;
  reworkResolution?: ReworkResolution;
  supersededByTaskId?: string;
}) {
  if (verdict === 'needs_rework' && (reworkResolution || supersededByTaskId)) {
    const info = describeReworkResolution(reworkResolution);
    const isRunning = reworkResolution?.status === 'running';
    return (
      <Badge tone={info.tone}>
        {isRunning && <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />}
        <span>{info.label}</span>
      </Badge>
    );
  }
  if (verdict === 'approved') {
    return <Badge tone="success">审查通过</Badge>;
  }
  if (verdict === 'needs_rework') {
    return <Badge tone="warning">建议返工</Badge>;
  }
  return <Badge tone="muted">待审查</Badge>;
}

export function ReworkOriginTag({ originTaskId }: { originTaskId?: string }) {
  if (!originTaskId) return null;
  return (
    <span
      title={`返工自 #${originTaskId.slice(0, 8)}`}
      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full border text-[10px] font-medium badge-info shrink-0"
    >
      <CornerDownRight className="w-2.5 h-2.5 shrink-0" />
      <span>返工</span>
    </span>
  );
}

export function ReworkLinkPill({
  taskId,
  prefix = '→',
  title,
  onClick,
}: {
  taskId: string;
  prefix?: string;
  title?: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      title={title || `跳转到返工单 #${taskId.slice(0, 8)}`}
      onClick={onClick}
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono rework-link-pill cursor-pointer shrink-0"
    >
      {prefix === '→' ? (
        <ArrowRight className="w-2.5 h-2.5 shrink-0" />
      ) : (
        <span>{prefix}</span>
      )}
      <span>#{taskId.slice(0, 8)}</span>
    </button>
  );
}

export function EffortBadge({ effort }: { effort: ReasoningEffort }) {
  const tone =
    effort === 'xhigh' || effort === 'max' || effort === 'ultra'
      ? 'danger'
      : effort === 'high'
        ? 'warning'
        : effort === 'medium'
          ? 'info'
          : 'muted';
  return (
    <Badge tone={tone} className="font-mono">
      {effort}
    </Badge>
  );
}

export function Switch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      data-checked={checked ? 'true' : 'false'}
      onClick={() => !disabled && onChange(!checked)}
      className="switch-track disabled:opacity-50 disabled:cursor-not-allowed"
    >
      <span className="switch-thumb" />
    </button>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  badge?: string;
  hint?: string;
  title?: string;
}

const HIDDEN_MENU_STYLE: React.CSSProperties = {
  position: 'fixed',
  top: 0,
  left: 0,
  width: 'max-content',
  visibility: 'hidden',
};

export function CustomSelect({
  value,
  options,
  onChange,
  disabled = false,
  placeholder = '请选择',
  ariaLabel,
  compact = false,
  mono = false,
  align = 'left',
  direction = 'down',
  className = '',
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  compact?: boolean;
  mono?: boolean;
  align?: 'left' | 'right';
  direction?: 'down' | 'up';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>(HIDDEN_MENU_STYLE);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();

  const selected = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value]
  );

  const updateMenuPosition = useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;

    const margin = 10;
    const gap = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = trigger.getBoundingClientRect();

    const maxW = Math.max(120, Math.min(340, vw - margin * 2));
    const minW = Math.min(rect.width, maxW);
    const naturalW = Math.min(maxW, Math.max(minW, menu.scrollWidth + 2));

    let left = align === 'right' ? rect.right - naturalW : rect.left;
    left = Math.max(margin, Math.min(left, vw - margin - naturalW));

    const spaceBelow = Math.max(0, vh - rect.bottom - margin - gap);
    const spaceAbove = Math.max(0, rect.top - margin - gap);
    const preferUp = direction === 'up' || (spaceBelow < 160 && spaceAbove > spaceBelow);
    const maxH = Math.max(96, Math.min(240, preferUp ? spaceAbove : spaceBelow));
    const actualH = Math.min(menu.scrollHeight + 2, maxH);

    const top = preferUp
      ? Math.max(margin, rect.top - gap - actualH)
      : Math.min(vh - margin - actualH, rect.bottom + gap);

    setMenuStyle({
      position: 'fixed',
      left,
      top,
      width: naturalW,
      maxWidth: maxW,
      maxHeight: maxH,
      visibility: 'visible',
    });
  }, [align, direction]);

  useLayoutEffect(() => {
    if (!open) {
      setMenuStyle(HIDDEN_MENU_STYLE);
      return;
    }
    updateMenuPosition();
  }, [open, options.length, updateMenuPosition]);

  useEffect(() => {
    if (!open) return;
    const idx = options.findIndex((opt) => opt.value === value);
    setActiveIndex(idx >= 0 ? idx : 0);

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        rootRef.current &&
        !rootRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const onViewportChange = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      updateMenuPosition();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, options, updateMenuPosition, value]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown')) {
      e.preventDefault();
      setOpen(true);
      return;
    }
    if (!open) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % Math.max(options.length, 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + options.length) % Math.max(options.length, 1));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const target = options[activeIndex];
      if (target) {
        onChange(target.value);
        setOpen(false);
      }
    }
  };

  return (
    <div ref={rootRef} className={`relative min-w-0 ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => !disabled && setOpen((v) => !v)}
        onKeyDown={handleKeyDown}
        title={selected?.title || selected?.label || placeholder}
        className={`w-full inline-flex items-center justify-between gap-2 rounded-xl input-field text-left cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs'
        } ${mono ? 'font-mono' : ''}`}
      >
        <span className="truncate min-w-0">
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-[var(--fg-tertiary)] transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={listId}
            role="listbox"
            style={menuStyle}
            className="z-50 rounded-xl surface-popover p-1 overflow-y-auto"
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isActive = idx === activeIndex;
              return (
                <button
                  key={`${opt.value}-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  title={opt.title || opt.label}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    mono ? 'font-mono' : ''
                  } ${
                    isSelected
                      ? 'bg-[color-mix(in_srgb,var(--accent-end)_15%,transparent)] text-[var(--fg-primary)] font-medium'
                      : isActive
                        ? 'bg-[var(--bg-secondary)] text-[var(--fg-primary)]'
                        : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--fg-primary)]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="truncate">{opt.label}</span>
                      {opt.badge && (
                        <span className="px-1.5 py-0.5 rounded-full text-[11px] badge-info border shrink-0">
                          {opt.badge}
                        </span>
                      )}
                    </div>
                    {opt.hint && (
                      <div className="text-[11px] text-[var(--fg-tertiary)] truncate mt-0.5">
                        {opt.hint}
                      </div>
                    )}
                  </div>
                  {isSelected && (
                    <Check className="w-3.5 h-3.5 shrink-0 text-[var(--accent-fg)]" />
                  )}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}

export function TagInput({
  values,
  onChange,
  placeholder = '输入后回车添加',
  mono = true,
  disabled = false,
}: {
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  mono?: boolean;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState('');

  const commit = (raw: string) => {
    const tokens = raw
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!tokens.length) {
      setDraft('');
      return;
    }
    const existing = new Set(values);
    const merged = [...values];
    for (const token of tokens) {
      if (!existing.has(token)) {
        existing.add(token);
        merged.push(token);
      }
    }
    onChange(merged);
    setDraft('');
  };

  const remove = (target: string) => {
    onChange(values.filter((v) => v !== target));
  };

  return (
    <div
      className={`rounded-xl input-field px-2 py-1.5 flex flex-wrap items-center gap-1.5 min-h-[38px] ${
        disabled ? 'opacity-60 pointer-events-none' : ''
      }`}
    >
      {values.map((tag) => (
        <span
          key={tag}
          className={`inline-flex items-center gap-1 pl-2.5 pr-1.5 py-0.5 rounded-full border border-[var(--border-primary)] bg-[var(--bg-secondary)] text-xs text-[var(--fg-primary)] max-w-full ${
            mono ? 'font-mono' : ''
          }`}
        >
          <span className="truncate">{tag}</span>
          <button
            type="button"
            aria-label={`移除 ${tag}`}
            onClick={() => remove(tag)}
            className="p-0.5 rounded-full text-[var(--fg-tertiary)] hover:text-[var(--fg-primary)] hover:bg-[color-mix(in_srgb,var(--fg-primary)_8%,transparent)] cursor-pointer transition-colors"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      ))}
      <div className="flex items-center gap-1 flex-1 min-w-[110px]">
        <input
          type="text"
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
              e.preventDefault();
              commit(draft);
            } else if (e.key === 'Backspace' && !draft && values.length > 0) {
              remove(values[values.length - 1]);
            }
          }}
          onBlur={() => {
            if (draft.trim()) commit(draft);
          }}
          placeholder={values.length === 0 ? placeholder : '回车添加...'}
          className={`w-full bg-transparent text-xs text-[var(--fg-primary)] placeholder:text-[var(--fg-tertiary)] outline-none py-0.5 px-1 ${
            mono ? 'font-mono' : ''
          }`}
        />
        {draft.trim() && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => commit(draft)}
            title="添加到列表"
            className="inline-flex items-center justify-center w-5 h-5 rounded-full badge-info border cursor-pointer shrink-0"
          >
            <Plus className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
  );
}

export function formatResetCountdown(resetsAt: number | null, nowMs: number): string {
  if (!resetsAt) return '重置时间未知';
  const diffSec = Math.floor((resetsAt * 1000 - nowMs) / 1000);
  if (diffSec <= 0) return '窗口已重置';
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (days > 0) return `${days}天 ${hours}小时后重置`;
  if (hours > 0) return `${hours}小时 ${mins}分后重置`;
  return `${Math.max(1, mins)}分钟后重置`;
}

export function formatResetClock(resetsAt: number | null, nowMs: number): string {
  if (!resetsAt) return '--';
  const target = new Date(resetsAt * 1000);
  if (Number.isNaN(target.getTime())) return '--';
  const now = new Date(nowMs);
  const hh = String(target.getHours()).padStart(2, '0');
  const mm = String(target.getMinutes()).padStart(2, '0');
  const sameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  if (sameDay) return `今天 ${hh}:${mm}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (
    target.getFullYear() === tomorrow.getFullYear() &&
    target.getMonth() === tomorrow.getMonth() &&
    target.getDate() === tomorrow.getDate()
  ) {
    return `明天 ${hh}:${mm}`;
  }
  return `${target.getMonth() + 1}/${target.getDate()} ${hh}:${mm}`;
}

function QuotaWindowCard({
  title,
  windowData,
  variant,
  nowMs,
}: {
  title: string;
  windowData: QuotaWindow;
  variant: 'fiveHour' | 'weekly';
  nowMs: number;
}) {
  const isExpired =
    windowData.expired || Boolean(windowData.resetsAt && windowData.resetsAt * 1000 <= nowMs);
  const remain = isExpired ? 100 : windowData.remainingPercent;
  const used = isExpired ? 0 : windowData.usedPercent;

  const health: { label: string; tone: 'success' | 'warning' | 'danger' | 'info' } = isExpired
    ? { label: '已重置', tone: 'info' }
    : remain >= 45
      ? { label: '充裕', tone: 'success' }
      : remain >= 15
        ? { label: '偏紧', tone: 'warning' }
        : { label: '告急', tone: 'danger' };

  const fillClass =
    remain < 15
      ? 'quota-fill-danger'
      : remain < 45
        ? 'quota-fill-warning'
        : variant === 'weekly'
          ? 'quota-fill-weekly'
          : 'quota-fill-primary';

  return (
    <div className="rounded-xl border border-[var(--border-primary)] surface-muted p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--fg-secondary)] truncate">{title}</span>
        <Badge tone={health.tone}>{health.label}</Badge>
      </div>

      <div className="flex items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-1">
          <span className="text-lg font-semibold font-mono tabular-nums tracking-tight">
            {remain}%
          </span>
          <span className="text-[11px] text-[var(--fg-tertiary)]">剩余</span>
        </div>
        <span className="text-[11px] font-mono tabular-nums text-[var(--fg-tertiary)]">
          已用 {used}%
        </span>
      </div>

      <div className="quota-bar-track">
        <div
          className={`h-full rounded-full transition-all duration-300 ${fillClass}`}
          style={{ width: `${Math.max(0, Math.min(100, remain))}%` }}
        />
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--fg-tertiary)]">
        <span className="inline-flex items-center gap-1 truncate">
          <Clock className="w-3 h-3 shrink-0" />
          <span className="truncate">{formatResetCountdown(windowData.resetsAt, nowMs)}</span>
        </span>
        <span className="font-mono tabular-nums shrink-0">
          {formatResetClock(windowData.resetsAt, nowMs)}
        </span>
      </div>
    </div>
  );
}

export function QuotaPanel({
  quota,
  canRefresh,
  refreshing,
  onRefresh,
  onWarningClick,
  className = '',
}: {
  quota?: CodexQuota;
  canRefresh: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onWarningClick?: (message: string) => void;
  className?: string;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const hasFiveHour = Boolean(quota?.fiveHour);
  const hasWeekly = Boolean(quota?.weekly);
  const bothWindows = hasFiveHour && hasWeekly;

  const fiveHourTitle = quota?.fiveHour?.windowMinutes
    ? quota.fiveHour.windowMinutes === 300
      ? '5 小时窗口额度'
      : `${Math.round(quota.fiveHour.windowMinutes / 60)} 小时窗口额度`
    : '5 小时窗口额度';

  const weeklyTitle = quota?.weekly?.windowMinutes
    ? quota.weekly.windowMinutes >= 10080
      ? '一周（7 天）额度'
      : `${Math.max(1, Math.round(quota.weekly.windowMinutes / 1440))} 天窗口额度`
    : '一周（7 天）额度';

  return (
    <div className={`rounded-2xl surface-card p-3.5 space-y-2.5 flex flex-col justify-between ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <Gauge className="w-3.5 h-3.5 text-[var(--accent-fg)] shrink-0" />
          <span className="text-xs font-semibold">Codex 额度</span>
          {quota?.planType && (
            <Badge tone="info" className="uppercase font-mono text-[10px]">
              {quota.planType}
            </Badge>
          )}
          <Badge tone={quota?.source === 'live-rpc' ? 'success' : 'muted'}>
            {quota?.source === 'live-rpc' ? '实时接口' : '本地快照'}
          </Badge>
          {quota?.warning && (
            <button
              type="button"
              title={quota.warning}
              onClick={() => onWarningClick?.(quota.warning!)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium badge-warning cursor-pointer shrink-0"
            >
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>提示</span>
            </button>
          )}
          {quota?.updatedAt && (
            <span className="text-[11px] font-mono tabular-nums text-[var(--fg-tertiary)] hidden sm:inline">
              {formatTime(quota.updatedAt)}
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={!canRefresh || refreshing}
          onClick={onRefresh}
          title="调用 codex app-server 查询实时 5h 与周额度（零后台轮询）"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium btn-outline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
        >
          <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin text-[var(--accent-fg)]' : ''}`} />
          <span>{refreshing ? '刷新中…' : '刷新实时额度'}</span>
        </button>
      </div>

      {quota?.available && (hasFiveHour || hasWeekly) ? (
        <div className={`grid gap-2.5 ${bothWindows ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
          {quota.fiveHour && (
            <QuotaWindowCard
              title={fiveHourTitle}
              windowData={quota.fiveHour}
              variant="fiveHour"
              nowMs={nowMs}
            />
          )}
          {quota.weekly && (
            <QuotaWindowCard
              title={weeklyTitle}
              windowData={quota.weekly}
              variant="weekly"
              nowMs={nowMs}
            />
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-[var(--border-primary)] surface-muted px-3 py-2.5 text-xs text-[var(--fg-tertiary)] flex items-center justify-between gap-2">
          <span>本地 Codex 会话尚无额度快照，可点击右上角「刷新实时额度」主动获取。</span>
        </div>
      )}
    </div>
  );
}

interface ParsedDiffRow {
  kind: 'file' | 'hunk' | 'add' | 'del' | 'ctx';
  oldNum: string;
  newNum: string;
  text: string;
}

function parseUnifiedDiff(diffText: string): ParsedDiffRow[] {
  const lines = diffText.split('\n').slice(0, 600);
  const rows: ParsedDiffRow[] = [];
  let oldLine = 0;
  let newLine = 0;

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      rows.push({ kind: 'file', oldNum: '', newNum: '', text: m ? m[2] : line });
      continue;
    }
    if (line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ ')) {
      continue;
    }
    if (line.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (m) {
        oldLine = Number(m[1]);
        newLine = Number(m[2]);
      }
      rows.push({ kind: 'hunk', oldNum: '···', newNum: '···', text: line });
      continue;
    }
    if (line.startsWith('+')) {
      rows.push({
        kind: 'add',
        oldNum: '',
        newNum: newLine ? String(newLine++) : '',
        text: line,
      });
    } else if (line.startsWith('-')) {
      rows.push({
        kind: 'del',
        oldNum: oldLine ? String(oldLine++) : '',
        newNum: '',
        text: line,
      });
    } else {
      rows.push({
        kind: 'ctx',
        oldNum: oldLine ? String(oldLine++) : '',
        newNum: newLine ? String(newLine++) : '',
        text: line || ' ',
      });
    }
  }
  return rows;
}

export function UnifiedDiffViewer({ diffText }: { diffText?: string }) {
  const rows = useMemo(() => (diffText ? parseUnifiedDiff(diffText) : []), [diffText]);

  if (!diffText || rows.length === 0) {
    return (
      <div className="rounded-xl border border-[var(--border-primary)] surface-muted p-6 text-center text-xs text-[var(--fg-tertiary)]">
        当前任务无 Git Diff（非 Git 仓库或未修改已追踪文件）。
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[var(--border-primary)] bg-[color-mix(in_srgb,var(--bg-secondary)_75%,var(--bg-primary))] overflow-x-auto max-h-[420px] overflow-y-auto font-mono text-xs leading-5">
      <div className="min-w-[460px]">
        {rows.map((row, idx) => {
          if (row.kind === 'file') {
            return (
              <div
                key={idx}
                className="diff-line-file px-3 py-1.5 border-y first:border-t-0 border-[var(--border-primary)] flex items-center gap-2 font-medium sticky top-0 z-10"
              >
                <FileCode2 className="w-3.5 h-3.5 text-[var(--accent-fg)] shrink-0" />
                <span className="truncate">{row.text}</span>
              </div>
            );
          }
          const cls =
            row.kind === 'add'
              ? 'diff-line-add'
              : row.kind === 'del'
                ? 'diff-line-del'
                : row.kind === 'hunk'
                  ? 'diff-line-hunk'
                  : 'text-[var(--fg-primary)]';
          return (
            <div key={idx} className={`flex items-stretch ${cls}`}>
              <span className="w-10 px-2 py-0.5 text-right select-none shrink-0 text-[var(--fg-tertiary)] border-r border-[color-mix(in_srgb,var(--border-primary)_70%,transparent)] tabular-nums">
                {row.oldNum}
              </span>
              <span className="w-10 px-2 py-0.5 text-right select-none shrink-0 text-[var(--fg-tertiary)] border-r border-[color-mix(in_srgb,var(--border-primary)_70%,transparent)] tabular-nums">
                {row.newNum}
              </span>
              <span className="px-3 py-0.5 whitespace-pre flex-1">{row.text}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function shortWorkspaceLabel(path?: string): string {
  return path?.split(/[\\/]/).filter(Boolean).pop() || path || '未绑定工作区';
}

export function ManagedSessionsPopover({
  sessions,
  activeConversationId,
  selectedConversationId,
  busyId,
  disabled = false,
  triggerVariant = 'pill',
  onSelectSession,
  onDisableSession,
  onDisableAll,
}: {
  sessions: SessionListItem[];
  activeConversationId?: string;
  selectedConversationId?: string;
  busyId?: string | null;
  disabled?: boolean;
  triggerVariant?: 'pill' | 'link';
  onSelectSession: (conversationId: string) => void;
  onDisableSession: (session: SessionListItem) => Promise<void> | void;
  onDisableAll: () => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>(HIDDEN_MENU_STYLE);

  const updatePanelPosition = useCallback(() => {
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;
    const margin = 10;
    const gap = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = trigger.getBoundingClientRect();
    const width = Math.max(220, Math.min(340, vw - margin * 2));
    let left = rect.right - width;
    left = Math.max(margin, Math.min(left, vw - margin - width));
    const spaceBelow = Math.max(0, vh - rect.bottom - margin - gap);
    const spaceAbove = Math.max(0, rect.top - margin - gap);
    const preferUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(320, preferUp ? spaceAbove : spaceBelow));
    const actualH = Math.min(panel.scrollHeight + 2, maxHeight);
    const top = preferUp
      ? Math.max(margin, rect.top - gap - actualH)
      : Math.min(vh - margin - actualH, rect.bottom + gap);
    setPanelStyle({
      position: 'fixed',
      left,
      top,
      width,
      maxWidth: vw - margin * 2,
      maxHeight,
      visibility: 'visible',
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setPanelStyle(HIDDEN_MENU_STYLE);
      return;
    }
    updatePanelPosition();
  }, [open, sessions.length, updatePanelPosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        (!panelRef.current || !panelRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onViewportChange = (e: Event) => {
      if (panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target)) {
        return;
      }
      updatePanelPosition();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, updatePanelPosition]);

  const count = sessions.length;
  const isBusyAll = busyId === '__all__';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        onClick={() => !disabled && setOpen((v) => !v)}
        title={
          count > 0
            ? `当前有 ${count} 个对话开启了托管，点击集中查看或逐个关闭`
            : '当前没有开启托管的对话'
        }
        className={
          triggerVariant === 'link'
            ? 'inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium btn-outline cursor-pointer disabled:opacity-50 shrink-0'
            : `inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 shrink-0 whitespace-nowrap ${
                count > 0 ? 'badge-success hover:brightness-95' : 'btn-outline text-[var(--fg-tertiary)]'
              }`
        }
      >
        {triggerVariant === 'link' ? (
          <>
            <ShieldCheck className="w-3 h-3 text-[var(--accent-fg)]" />
            <span>管理</span>
          </>
        ) : (
          <>
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                count > 0 ? 'bg-[var(--tone-success)]' : 'bg-[var(--fg-tertiary)]/50'
              }`}
            />
            <span className="font-mono tabular-nums">托管 {count}</span>
          </>
        )}
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label="已开启托管的对话列表"
            style={panelStyle}
            className="z-50 rounded-2xl surface-popover overflow-hidden flex flex-col text-xs"
          >
            <div className="px-3 py-2 border-b border-[var(--border-primary)] surface-muted flex items-center justify-between gap-2 shrink-0">
              <span className="font-semibold text-[var(--fg-primary)] inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--tone-success)] shrink-0" />
                <span>已托管对话 ({count})</span>
              </span>
              {count >= 2 && (
                <button
                  type="button"
                  disabled={Boolean(busyId)}
                  onClick={() => void onDisableAll()}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-medium badge-danger cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <Power className="w-3 h-3" />
                  <span>{isBusyAll ? '关闭中…' : '全部关闭'}</span>
                </button>
              )}
            </div>

            <div className="overflow-y-auto divide-y divide-[var(--border-primary)] flex-1">
              {count === 0 ? (
                <div className="px-3 py-5 text-center text-[var(--fg-tertiary)]">
                  当前没有任何对话开启托管模式
                </div>
              ) : (
                sessions.map((item) => {
                  const isActive = item.isCurrentActive || item.conversationId === activeConversationId;
                  const isSelected = item.conversationId === selectedConversationId;
                  const isItemBusy = isBusyAll || busyId === item.conversationId;
                  const title = item.title?.trim() || '未命名对话';
                  return (
                    <div
                      key={item.conversationId}
                      className={`px-3 py-2 flex items-center justify-between gap-2 transition-colors ${
                        isSelected ? 'queue-row-selected' : 'hover:bg-[var(--bg-secondary)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSession(item.conversationId);
                          setOpen(false);
                        }}
                        title={`点击在面板中查看「${title}」（${item.conversationId}）`}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-medium text-[var(--fg-primary)] truncate">
                            {title}
                          </span>
                          {isActive && (
                            <Badge tone="info" className="text-[10px] px-1.5 py-0">
                              活跃
                            </Badge>
                          )}
                          {isSelected && (
                            <Badge tone="muted" className="text-[10px] px-1.5 py-0">
                              当前视图
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--fg-tertiary)] truncate mt-0.5">
                          {shortWorkspaceLabel(item.workspaceDir)} · {item.taskCount} 任务
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(busyId)}
                        onClick={() => void onDisableSession(item)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium btn-outline hover:border-[var(--tone-danger)] hover:text-[var(--tone-danger)] cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        <Power className="w-3 h-3" />
                        <span>{isItemBusy ? '关闭中…' : '关闭'}</span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="px-3 py-1.5 border-t border-[var(--border-primary)] surface-muted text-[10px] text-[var(--fg-tertiary)] leading-snug shrink-0">
              点击标题仅切换插件面板视角；切换主聊天区请在左侧对话列表点击。
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

export function PaginationBar({
  page,
  pageSize,
  totalItems,
  onPageChange,
  compact = false,
}: {
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (nextPage: number) => void;
  compact?: boolean;
}) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalItems <= pageSize) return null;

  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize + 1;
  const end = Math.min(totalItems, safePage * pageSize);

  const pageTokens: Array<number | 'ellipsis'> = [];
  if (totalPages <= 5) {
    for (let p = 1; p <= totalPages; p++) pageTokens.push(p);
  } else {
    pageTokens.push(1);
    if (safePage > 3) pageTokens.push('ellipsis');
    const lo = Math.max(2, safePage - 1);
    const hi = Math.min(totalPages - 1, safePage + 1);
    for (let p = lo; p <= hi; p++) pageTokens.push(p);
    if (safePage < totalPages - 2) pageTokens.push('ellipsis');
    pageTokens.push(totalPages);
  }

  return (
    <div className="px-3.5 py-2 border-t border-[var(--border-primary)] surface-muted flex flex-wrap items-center justify-between gap-2 text-[11px]">
      <span className="font-mono tabular-nums text-[var(--fg-tertiary)]">
        {compact ? `${start}–${end} / ${totalItems} 条` : `显示第 ${start}–${end} 条，共 ${totalItems} 条`}
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          aria-label="上一页"
          title="上一页"
          className="inline-flex items-center justify-center h-6 px-1.5 rounded-lg btn-outline cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>

        {pageTokens.map((token, idx) =>
          token === 'ellipsis' ? (
            <span
              key={`e-${idx}`}
              className="px-1 text-[var(--fg-tertiary)] select-none"
            >
              …
            </span>
          ) : (
            <button
              key={token}
              type="button"
              onClick={() => onPageChange(token)}
              aria-current={token === safePage ? 'page' : undefined}
              className={`min-w-6 h-6 px-1.5 rounded-lg border font-mono tabular-nums text-[11px] font-medium transition-colors cursor-pointer ${
                token === safePage ? 'tab-active' : 'btn-outline'
              }`}
            >
              {token}
            </button>
          )
        )}

        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          aria-label="下一页"
          title="下一页"
          className="inline-flex items-center justify-center h-6 px-1.5 rounded-lg btn-outline cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

export function formatDuration(ms?: number): string {
  if (!ms || ms < 0) return '-';
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}m ${s}s`;
}

export function formatTime(iso?: string): string {
  if (!iso) return '--:--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 19) || iso;
  return d.toTimeString().slice(0, 8);
}

export function toFileUri(workspaceDir: string | undefined, filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(normalized) || normalized.startsWith('/')) {
    return normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`;
  }
  const base = (workspaceDir || '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (!base) return `file:///${normalized}`;
  const full = `${base}/${normalized.replace(/^\/+/, '')}`;
  return full.startsWith('/') ? `file://${full}` : `file:///${full}`;
}
