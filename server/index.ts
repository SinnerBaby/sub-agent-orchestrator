import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { checkCodexEnvironment, runCodexTask } from './codex-runner.js';
import { MAX_HERO_BANNER_DATA_URL_LENGTH, pluginRoot, SessionStore } from './store.js';
import { readCodexQuota, readGlobalCodexConfig, readModelsCatalog, syncGlobalCodexConfig } from './codex-meta.js';
import { checkDshEnvironment, runDshTask } from './dsh-runner.js';
import { readDshCatalog, readDshUsage, refreshDshUsage } from './dsh-meta.js';
import { type DshUsage, dshReasoningEfforts, executionEngines, accentThemes, bannerFitModes, offPeakPresets, reasoningEfforts, type CodexQuota, type ConversationSession, type HeroBannerConfig, type TaskRecord } from './types.js';

const server = new McpServer({ name: 'sub-agent-orchestrator', version: '0.1.0' });
const store = new SessionStore();
const APP_URI = 'ui://sub-agent-orchestrator/app.html';
const resource = { mimeType: 'text/html;profile=mcp-app', _meta: { ui: { prefersBorder: false } } };
const ui = { ui: { resourceUri: APP_URI } };
const appOnly = { ui: { visibility: ['app'] } };

server.registerResource('Sub-agent-orchestrator', APP_URI, resource, async () => {
  const override = process.env.SUB_AGENT_ORCHESTRATOR_UI_HTML || process.env.CODEX_ORCHESTRATOR_UI_HTML;
  const text = override?.trimStart().startsWith('<') ? override :
    await readFile(override || join(pluginRoot, 'dist/ui/index.html'), 'utf8').catch(() =>
      '<!doctype html><html lang="zh"><meta charset="utf-8"><title>Sub-agent-orchestrator</title>' +
      '<body>请在插件目录运行 <code>npm run build</code> 构建界面。</body></html>');
  return { contents: [{ uri: APP_URI, ...resource, text }] };
});

const nonempty = z.string().regex(/\S/);
const waitSeconds = z.number().int().min(0).max(150).default(120);
const runningTasks = new Map<string, {
  conversationId: string;
  controller: AbortController;
  done: Promise<void>;
}>();
const context = { conversationId: nonempty.optional(), workspaceDir: nonempty.optional() };
const effort = z.enum(reasoningEfforts).optional();
const sandbox = z.enum(['workspace-write', 'approve-for-me', 'read-only']).optional();
const runtime = {
  fastMode: z.boolean().optional(), disableNodeRepl: z.boolean().optional(),
  idleTimeoutSec: z.number().int().min(30).max(1800).optional(),
  maxTotalTimeoutSec: z.number().int().min(60).max(7200).optional(),
};
const flags = { ...runtime, autoResume: z.boolean().optional(), skipGitRepoCheck: z.boolean().optional() };
const engine = z.enum(executionEngines).optional();
const dshString = z.string().regex(/^[^\r\n\0]*$/).trim().optional();
const dshMaxThinkingSec = z.union([z.literal(0), z.number().int().min(15).max(600)]).optional();
const dshEffort = z.enum(dshReasoningEfforts).optional();
const overrides = { engine, dshProvider: dshString, dshEffort, dshMaxThinkingSec, model: z.string().regex(/^(?!\s*-)[^\r\n\0]*$/).trim().optional(), effort, sandbox };
const views = z.enum(['console', 'global', 'setup', 'review']);
const finding = z.object({
  file: z.string().optional(), line: z.number().int().positive().optional(),
  severity: z.enum(['low', 'medium', 'high']), message: nonempty, suggestion: z.string().optional(),
});

function reply(text: string, structuredContent: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text }], structuredContent };
}

function findTask(session: ConversationSession, id: string) {
  const task = session.tasks.find(t => t.id === id);
  if (!task) throw new Error('当前会话中找不到该任务');
  return task;
}

function resolveSessionReworkView(tasks: TaskRecord[]) {
  const view = tasks.map(({ reworkResolution, ...task }): TaskRecord => task);
  const byId = new Map(view.map(t => [t.id, t]));
  // Honor even one-sided persisted links before matching legacy history.
  for (const task of view) {
    const origin = task.reworkOfTaskId && byId.get(task.reworkOfTaskId);
    const follow = task.supersededByTaskId && byId.get(task.supersededByTaskId);
    if (origin) origin.supersededByTaskId ??= task.id;
    if (follow) follow.reworkOfTaskId ??= task.id;
  }

  const ordered = view.map((task, index) => ({ task, index, start: Date.parse(task.startedAt) }))
    .sort((a, b) => a.start - b.start || b.index - a.index);
  for (const { task: orig, index } of ordered) {
    if (orig.supersededByTaskId || orig.review?.verdict !== 'needs_rework' || !orig.threadId) continue;
    const since = Date.parse(orig.review.reviewedAt ?? orig.finishedAt ?? orig.startedAt);
    const follow = ordered.find(({ task, start, index: i }) =>
      task !== orig && task.resume === true && !task.reworkOfTaskId &&
      (task.engine ?? 'codex') === (orig.engine ?? 'codex') && task.threadId === orig.threadId &&
      (Number.isFinite(since) && Number.isFinite(start) ? start >= since : i < index))?.task;
    if (follow) {
      orig.supersededByTaskId = follow.id;
      follow.reworkOfTaskId = orig.id;
    }
  }

  for (const task of view) {
    if (!task.supersededByTaskId) continue;
    const seen = new Set([task.id]);
    let latest = task;
    while (latest.supersededByTaskId) {
      const next = byId.get(latest.supersededByTaskId);
      if (!next || seen.has(next.id)) break;
      seen.add(next.id);
      latest = next;
    }
    if (latest !== task) task.reworkResolution = {
      taskId: latest.id, status: latest.status, verdict: latest.review?.verdict ?? 'pending', rounds: seen.size - 1,
    };
  }
  return view;
}

function reworkFields({ reworkOfTaskId, supersededByTaskId, reworkResolution }: TaskRecord) {
  return { reworkOfTaskId, supersededByTaskId, reworkResolution };
}

function preview(task: TaskRecord, limit: number) {
  const diffTruncated = (task.diffText?.length ?? 0) > limit;
  return {
    ...task, engine: task.engine ?? 'codex', diffText: limit ? task.diffText?.slice(0, limit) : undefined, diffTruncated,
    prompt: task.prompt.slice(0, 4000), stderr: task.stderr?.slice(-4000),
    lastMessage: task.lastMessage?.slice(0, 6000), events: task.events.slice(-20),
    changedFiles: task.changedFiles.slice(0, 200),
  };
}

async function probeEnvironment(force: boolean) {
  const [codex, dsh] = await Promise.all([
    checkCodexEnvironment(), checkDshEnvironment(store.settings().dshBinaryPath, undefined, { force }),
  ]);
  return { ...codex, dsh };
}

let cachedEnv: ReturnType<typeof probeEnvironment> | undefined;
let cachedEnvAt = 0;

async function getEnvironment(force = false) {
  if (!force && cachedEnv && Date.now() - cachedEnvAt < 60_000) {
    return cachedEnv;
  }
  cachedEnv = probeEnvironment(force);
  cachedEnvAt = Date.now();
  return cachedEnv;
}

function collectGlobalSummary(sessions: ConversationSession[]) {
  let totalTasks = 0;
  let approvedTasks = 0;
  let activeConversations = 0;
  const recentTasks: Array<Pick<TaskRecord, 'reworkOfTaskId' | 'supersededByTaskId' | 'reworkResolution'> & {
    conversationId: string;
    id: string;
    title: string;
    model: string;
    engine: NonNullable<TaskRecord['engine']>;
    effort: TaskRecord['effort'];
    dshEffort?: TaskRecord['dshEffort'];
    dshProvider?: string;
    status: TaskRecord['status'];
    durationMs?: number;
    verdict: TaskRecord['review']['verdict'];
    startedAt: string;
  }> = [];

  for (const s of sessions) {
    if (s.enabled) activeConversations++;
    for (const t of resolveSessionReworkView(s.tasks ?? [])) {
      totalTasks++;
      if (t.review?.verdict === 'approved') approvedTasks++;
      recentTasks.push({
        ...reworkFields(t),
        conversationId: s.conversationId,
        id: t.id,
        title: t.title.slice(0, 200),
        engine: t.engine ?? 'codex', model: t.model,
        effort: t.effort, dshEffort: t.dshEffort, dshProvider: t.dshProvider,
        status: t.status,
        durationMs: t.durationMs,
        verdict: t.review?.verdict ?? 'pending',
        startedAt: t.startedAt,
      });
    }
  }

  recentTasks.sort((a, b) => Date.parse(b.startedAt || '0') - Date.parse(a.startedAt || '0'));
  return {
    stats: { totalTasks, approvedTasks, activeConversations },
    recentTasks: recentTasks.slice(0, 15),
  };
}

function reconcileStaleRunningTasks(session: ConversationSession) {
  let changed = false;
  for (const task of session.tasks) {
    if (task.status !== 'running' || runningTasks.has(task.id)) continue;
    task.status = 'failed';
    task.stderr = 'MCP 服务重启导致后台任务中断';
    task.finishedAt ??= new Date().toISOString();
    changed = true;
  }
  if (changed) store.save(session);
}

type LiveTitles = Map<string, { title?: string; summary?: string }>;
let titleCache: { expires: number; result: Promise<LiveTitles> } | undefined;

async function listTitles(address: string) {
  const titles: LiveTitles = new Map();
  const token = process.env.ANTIGRAVITY_CSRF_TOKEN;
  try {
    const response = await fetch('http://' + address + '/product.v1.ConversationService/ListConversations', {
      method: 'POST', signal: AbortSignal.timeout(1500), redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1',
        ...(token && { 'x-antigravity-csrf-token': token }) },
      body: JSON.stringify({ pageSize: 100, includeArchived: true }),
    });
    if (response.ok) {
      const { conversations } = await response.json();
      for (const conv of conversations ?? []) {
        const id = conv?.conversationId ?? conv?.id;
        const title = conv?.annotations?.title?.trim();
        const summary = conv?.state?.summary?.trim();
        if (id && (title || summary)) titles.set(id, { title, summary });
      }
    }
  } catch { /* Local service is optional. */ }
  return titles;
}

function liveTitles(): LiveTitles | Promise<LiveTitles> {
  const address = process.env.ANTIGRAVITY_LS_ADDRESS;
  if (!address) return new Map();
  if (!titleCache || titleCache.expires <= Date.now()) {
    titleCache = { expires: Date.now() + 15000, result: listTitles(address) };
  }
  return titleCache.result;
}

async function snapshot(session: ConversationSession, view: z.infer<typeof views>,
  text: string, selected?: TaskRecord, active = store.activeContext(), liveQuota?: CodexQuota, liveDsh?: DshUsage) {
  reconcileStaleRunningTasks(session);
  const [environment, live] = await Promise.all([getEnvironment(), liveTitles()]);
  const settings = store.settings();
  const resolved = resolveSessionReworkView(session.tasks);
  const tasks = resolved.map(t => preview(t, 0));
  const activeTask = resolved.find(t => t.id === selected?.id) ?? resolved[0];
  const task = activeTask && preview(activeTask, 60000);
  const sessions = store.listSessions();
  const { stats, recentTasks } = collectGlobalSummary(sessions);
  const activeConversationId = active.conversationId;
  const cached = store.conversationTitles();
  function titleFor(item: Pick<ConversationSession, 'conversationId' | 'title' | 'artifactDirectoryPath' | 'transcriptPath'>) {
    const id = item.conversationId;
    const context = id === activeConversationId ? active : undefined;
    const paths = {
      transcriptPath: context?.transcriptPath || item.transcriptPath,
      artifactDirectoryPath: context?.artifactDirectoryPath || item.artifactDirectoryPath,
    };
    const online = live.get(id);
    const title = online?.title || store.annotationTitle(id, paths) || online?.summary
      || [cached[id], context?.conversationTitle, item.title].find(value => typeof value === 'string' && value.trim());
    return title?.trim() || store.transcriptTitle(paths) || '未命名对话';
  }
  const sessionTitle = titleFor(session);
  const availableSessions = sessions.map(s => ({
    conversationId: s.conversationId, enabled: s.enabled, workspaceDir: s.workspaceDir,
    title: s.conversationId === session.conversationId ? sessionTitle : titleFor(s),
    taskCount: s.tasks?.length ?? 0, updatedAt: s.updatedAt,
    isCurrentActive: s.conversationId === activeConversationId,
  }));
  if (activeConversationId && !availableSessions.some(s => s.isCurrentActive)) {
    availableSessions.push({
      title: activeConversationId === session.conversationId ? sessionTitle : titleFor({ conversationId: activeConversationId }),
      conversationId: activeConversationId, enabled: false, workspaceDir: active.workspaceDir,
      taskCount: 0, updatedAt: active.updatedAt ?? new Date().toISOString(), isCurrentActive: true,
    });
  }
  availableSessions.sort((a, b) => Number(b.isCurrentActive) - Number(a.isCurrentActive)
    || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const globalRaw = readGlobalCodexConfig();
  const model = session.model.trim() || globalRaw.model;
  const globalCodexConfig = { ...globalRaw, inSync: Boolean(model && model === globalRaw.model &&
    session.effort === globalRaw.reasoningEffort && session.fastMode === globalRaw.fastMode) };
  const payload = { dshCatalog: readDshCatalog(), dshUsage: liveDsh ?? readDshUsage(undefined, { dataDir: store.dataDir }),
    quota: liveQuota ?? await readCodexQuota(undefined, { refreshLive: false }), modelsCatalog: readModelsCatalog(), globalCodexConfig,
    view, activeConversationId, availableSessions, session: { ...session, title: sessionTitle, tasks }, settings, environment,
    recentTasks, stats, task, diffTruncated: task?.diffTruncated };
  // Budget the serialized result, including repeated history and UTF-8 expansion.
  if (Buffer.byteLength(JSON.stringify(payload)) > 768000) {
    const compact = tasks.slice(0, 10).map(t => ({
      ...reworkFields(t),
      id: t.id, engine: t.engine ?? 'codex', title: t.title.slice(0, 200), status: t.status, startedAt: t.startedAt,
      review: { verdict: t.review.verdict, findings: [] }, events: [], changedFiles: [],
    }));
    return reply(text, { ...payload, session: { ...payload.session, tasks: compact }, historyTruncated: true,
      task: task && { id: task.id, engine: task.engine ?? 'codex', title: task.title.slice(0, 200), status: task.status,
        ...reworkFields(task), threadId: task.threadId, lastMessage: task.lastMessage, diffStat: task.diffStat,
        diffText: task.diffText, diffTruncated: task.diffTruncated,
        changedFiles: task.changedFiles.slice(0, 50).map(path => path.slice(0, 300)),
        review: { verdict: task.review.verdict, summary: task.review.summary?.slice(0, 2000), findings: [] } },
    });
  }
  return reply(text, payload);
}

server.registerTool('codex_open_setup', {
  description: '配置当前对话的 Codex 托管模式。', inputSchema: context,
}, args => snapshot(store.session(args), 'setup', 'Codex 托管设置'));

server.registerTool('codex_open_console', {
  description: '查看托管状态、环境和历史任务。', inputSchema: { ...context, view: views.optional() },
  _meta: { ...ui, 'com.google.antigravity/ui': { entrypoints: [
    { type: 'aux_pane', title: 'Sub-agent 控制台', tabKey: 'resourceUri' }, { type: 'global', title: 'Sub-agent-orchestrator' },
  ] } },
}, args => {
  if (!args.conversationId && !args.workspaceDir) {
    const active = store.uiActiveContext();
    return snapshot(store.session({}, active), args.view ?? 'console', 'Sub-agent 控制台', undefined, active);
  }
  return snapshot(store.session(args), args.view ?? 'console', 'Sub-agent 控制台');
});

server.registerTool('codex_session_configure', {
  description: '立即开启或关闭当前对话的 Codex 托管模式并保存配置。',
  inputSchema: z.object({ ...context, enabled: z.boolean(), allowFrontendEdits: z.boolean().optional(),
    ...overrides, dshModel: dshString, ...flags }),
}, ({ conversationId, workspaceDir, ...patch }) => {
  const session = store.save({ ...store.session({ conversationId, workspaceDir }), ...patch });
  return snapshot(session, session.enabled ? 'console' : 'setup', session.enabled ? '已开启托管' : '已关闭托管');
});

async function waitForTask(done: Promise<void>, seconds: number) {
  if (!seconds) return;
  let timer: NodeJS.Timeout | undefined;
  const delay = new Promise<void>(resolve => { timer = setTimeout(resolve, seconds * 1000); });
  try {
    await Promise.race([done, delay]);
  } finally {
    clearTimeout(timer);
  }
}

async function taskResult(conversationId: string, taskId: string, cancelled = false) {
  const current = store.savedSession(conversationId);
  if (!current) throw new Error('任务执行期间会话文件已移除');
  reconcileStaleRunningTasks(current);
  const task = findTask(current, taskId);
  let text: string;
  if (cancelled) {
    text = task.status === 'running' ? `已请求中止任务 ${taskId}，正在等待退出。`
      : task.status === 'completed' ? `任务 ${taskId} 已完成` : `已中止任务 ${taskId}`;
  } else if (task.status === 'running') {
    const secs = Math.floor((Date.now() - Date.parse(task.startedAt)) / 1000);
    const latest = task.events.at(-1)?.summary || task.lastMessage;
    text = `任务 ${task.id} 正在后台执行中（已运行 ${secs}s），请调用 codex_wait_task 继续等待结果。`;
    if (latest) text += `\n最新进度：${latest.slice(0, 500)}`;
  } else {
    const detail = task.status === 'failed' ? task.stderr || task.events.at(-1)?.summary : task.lastMessage;
    text = [task.id, task.status, task.changedFiles.length + ' 个变更文件', detail?.slice(0, 500)].join(' ');
  }
  const result = await snapshot(current, 'console', text, task);
  result.structuredContent = { ...result.structuredContent, taskId, status: task.status };
  if (!cancelled && task.status === 'failed') result.isError = true;
  return result;
}

server.registerTool('codex_dispatch', {
  description: '通过本机 Codex 或 DSH CLI 执行任务。可指定线程续作，返回任务 ID 和变更预览。',
  inputSchema: {
    ...context, ...overrides, ...runtime, title: nonempty, prompt: nonempty, acceptanceCriteria: z.array(z.string()).optional(),
    resume: z.boolean().optional(), threadId: nonempty.optional(), reworkOfTaskId: nonempty.optional(), waitSeconds,
    timeoutSeconds: z.number().int().positive().max(2147483).optional(),
  },
}, async args => {
  const session = store.session(args);
  const { conversationId, workspaceDir } = session;
  if (!workspaceDir) throw new Error('请指定 workspaceDir 或先打开工作区');
  const selectedEngine = args.engine ?? session.engine ?? 'codex';
  const dsh = selectedEngine === 'dsh';
  let origin = args.reworkOfTaskId ? findTask(session, args.reworkOfTaskId) : undefined;
  const sameEngine = (origin?.engine ?? 'codex') === selectedEngine;
  const activeThread = dsh ? session.dshActiveSessionId : session.activeThreadId;
  const threadId = args.threadId ?? (origin ? (sameEngine ? origin.threadId : undefined) : activeThread);
  const resume = args.resume ?? (origin ? Boolean(sameEngine && threadId)
    : Boolean(args.threadId || (!dsh && session.autoResume && threadId)));
  if (resume && !threadId) throw new Error(dsh ? '当前对话没有可恢复的 DSH 会话 ID' : '当前对话没有可恢复的 Codex 线程');
  if (!origin && resume && threadId) {
    const resolvedById = new Map(resolveSessionReworkView(session.tasks).map(t => [t.id, t]));
    origin = session.tasks.find(t => (t.engine ?? 'codex') === selectedEngine && t.threadId === threadId &&
      t.review?.verdict === 'needs_rework' && !t.supersededByTaskId && !resolvedById.get(t.id)?.supersededByTaskId);
  }
  const task: TaskRecord = {
    id: randomUUID(), title: args.title, prompt: args.prompt, acceptanceCriteria: args.acceptanceCriteria ?? [],
    engine: selectedEngine, model: args.model ?? (dsh ? session.dshModel : session.model),
    ...(dsh && { dshProvider: args.dshProvider || session.dshProvider, dshEffort: args.dshEffort ?? session.dshEffort,
      dshMaxThinkingSec: args.dshMaxThinkingSec ?? session.dshMaxThinkingSec }),
    effort: args.effort ?? session.effort,
    fastMode: args.fastMode ?? session.fastMode,
    sandbox: args.sandbox ?? session.sandbox, resume, threadId: resume ? threadId : undefined,
    status: 'running', startedAt: new Date().toISOString(), events: [], changedFiles: [],
    review: { verdict: 'pending', findings: [] },
  };
  if (origin) {
    task.reworkOfTaskId = origin.id;
    origin.supersededByTaskId = task.id;
  }
  session.tasks.unshift(task);
  store.save(session);
  const controller = new AbortController();
  const done = executeTask(session, task, workspaceDir, {
    disableNodeRepl: args.disableNodeRepl ?? session.disableNodeRepl,
    idleTimeoutSec: args.idleTimeoutSec ?? session.idleTimeoutSec,
    maxTotalTimeoutSec: args.maxTotalTimeoutSec ?? (args.timeoutSeconds === undefined ? session.maxTotalTimeoutSec : undefined),
    timeoutSeconds: args.timeoutSeconds,
  }, controller.signal)
    .finally(() => runningTasks.delete(task.id));
  runningTasks.set(task.id, { conversationId, controller, done });
  // A detached task can fail to persist after the last waiter has returned.
  void done.catch(error => console.error('后台任务保存失败', task.id, error));
  await waitForTask(done, args.waitSeconds);
  return taskResult(conversationId, task.id);
});

async function executeTask(session: ConversationSession, task: TaskRecord, workspaceDir: string,
  runtimeOptions: Pick<Parameters<typeof runCodexTask>[0], 'disableNodeRepl' | 'idleTimeoutSec' | 'maxTotalTimeoutSec' | 'timeoutSeconds'>,
  signal: AbortSignal) {
  const { conversationId } = session;
  const progressTimer = setInterval(() => {
    try {
      const live = store.savedSession(conversationId);
      if (!live) return;
      const liveTask = findTask(live, task.id);
      liveTask.events = task.events;
      liveTask.durationMs = Date.now() - Date.parse(task.startedAt);
      liveTask.threadId = task.threadId;
      liveTask.lastMessage = task.lastMessage;
      store.save(live);
    } catch (error) {
      console.error('后台任务进度保存失败', task.id, error);
    }
  }, 500);
  try {
    const options: Parameters<typeof runCodexTask>[0] = {
      ...task, workspaceDir, signal,
      ...runtimeOptions, skipGitRepoCheck: session.skipGitRepoCheck,
      onProgress: partial => {
        task.events = partial.events;
        if (partial.threadId) task.threadId = partial.threadId;
        if (partial.lastMessage) task.lastMessage = partial.lastMessage;
      },
    };
    Object.assign(task, task.engine === 'dsh'
      ? await runDshTask({ ...options, provider: task.dshProvider, reasoningEffort: task.dshEffort,
        maxThinkingSec: task.dshMaxThinkingSec, sessionId: task.threadId, dshBinaryPath: store.settings().dshBinaryPath })
      : await runCodexTask(options));
  } catch (error) {
    task.status = 'failed';
    task.stderr = String(error);
    task.finishedAt = new Date().toISOString();
    task.durationMs = Date.now() - Date.parse(task.startedAt);
  } finally {
    clearInterval(progressTimer);
  }
  // Reload after the subprocess so concurrent reviews and settings survive.
  const current = store.savedSession(conversationId);
  if (!current) throw new Error('任务执行期间会话文件已移除');
  const saved = findTask(current, task.id);
  Object.assign(saved, task, { review: saved.review, reworkOfTaskId: saved.reworkOfTaskId,
    supersededByTaskId: saved.supersededByTaskId });
  if (task.threadId && current.workspaceDir === workspaceDir) {
    if (task.engine === 'dsh') current.dshActiveSessionId = task.threadId;
    else current.activeThreadId = task.threadId;
  }
  store.save(current);
}

const taskInput = { conversationId: context.conversationId, taskId: nonempty };

server.registerTool('codex_wait_task', {
  description: '分段等待后台任务。若仍为 running，使用同一 taskId 继续等待。',
  inputSchema: { ...taskInput, waitSeconds },
}, async args => {
  const session = store.session(args);
  reconcileStaleRunningTasks(session);
  findTask(session, args.taskId);
  const entry = runningTasks.get(args.taskId);
  if (entry?.conversationId === session.conversationId) await waitForTask(entry.done, args.waitSeconds);
  return taskResult(session.conversationId, args.taskId);
});

async function cancelTask(args: { conversationId?: string; taskId: string }) {
  const session = store.session(args);
  const task = findTask(session, args.taskId);
  const entry = runningTasks.get(task.id);
  if (entry?.conversationId !== session.conversationId) {
    return snapshot(session, 'console', '任务已不在运行', task);
  }
  entry.controller.abort();
  await waitForTask(entry.done, 3);
  return taskResult(session.conversationId, task.id, true);
}

server.registerTool('codex_cancel_task', {
  description: '中止当前会话中的后台任务。', inputSchema: taskInput,
}, cancelTask);

server.registerTool('app_cancel_task', {
  inputSchema: { conversationId: nonempty, taskId: nonempty }, _meta: appOnly,
}, cancelTask);

server.registerTool('codex_review_verdict', {
  description: '记录任务验收结论和审查意见。',
  inputSchema: { conversationId: context.conversationId, taskId: nonempty,
    verdict: z.enum(['approved', 'needs_rework']), summary: nonempty, findings: z.array(finding).optional() },
}, args => {
  const session = store.session(args);
  const task = findTask(session, args.taskId);
  task.review = { verdict: args.verdict, summary: args.summary, findings: args.findings ?? [],
    reviewedAt: new Date().toISOString() };
  return snapshot(store.save(session), 'review', '已保存审查结论', task);
});

function resolveAppSession(conversationId?: string) {
  const convId = conversationId && conversationId !== 'default' ? conversationId : undefined;
  const active = store.uiActiveContext();
  return { session: store.session({ conversationId: convId }, active), active };
}

server.registerTool('app_get_state', {
  inputSchema: { conversationId: context.conversationId, includeBannerImage: z.boolean().optional() }, _meta: appOnly,
}, async args => {
  const { session, active } = resolveAppSession(args.conversationId);
  const result = await snapshot(session, 'console', '当前状态', undefined, active);
  if (args.includeBannerImage === true) {
    result.structuredContent = { ...result.structuredContent, heroBannerImage: store.heroBannerImage() };
  }
  return result;
});

server.registerTool('app_refresh_quota', {
  inputSchema: { conversationId: context.conversationId, target: z.enum(['codex', 'dsh', 'all']).optional() }, _meta: appOnly,
}, async args => {
  const target = args.target ?? 'codex';
  const [quota, usage] = await Promise.all([
    target === 'dsh' ? undefined : readCodexQuota(undefined, { refreshLive: true }),
    target === 'codex' ? undefined : refreshDshUsage(undefined, { dataDir: store.dataDir }),
  ]);
  const { session, active } = resolveAppSession(args.conversationId);
  return snapshot(session, 'console', [quota?.warning, usage?.warning].filter(Boolean).join('，') || '已刷新额度', undefined, active, quota, usage);
});

server.registerTool('app_sync_global_config', {
  inputSchema: { conversationId: context.conversationId, model: overrides.model, effort, fastMode: runtime.fastMode },
  _meta: appOnly,
}, async args => {
  const { session, active } = resolveAppSession(args.conversationId);
  const model = args.model?.trim() || session.model.trim() || readGlobalCodexConfig().model;
  if (!model) throw new Error('未指定模型，请先选择模型再同步到 Codex 全局配置');
  const { backupPath } = syncGlobalCodexConfig(undefined, {
    model, effort: args.effort ?? session.effort, fastMode: args.fastMode ?? session.fastMode,
  });
  await getEnvironment(true);
  const result = await snapshot(session, 'console', '已同步到 Codex 全局配置', undefined, active);
  result.structuredContent = { ...result.structuredContent, synced: true, backupPath };
  return result;
});

server.registerTool('app_update_session', {
  inputSchema: z.object({ conversationId: nonempty, enabled: z.boolean().optional(),
    allowFrontendEdits: z.boolean().optional(), ...overrides, dshModel: dshString, ...flags }),
  _meta: appOnly,
}, args => {
  const active = store.uiActiveContext();
  const session = store.save({ ...store.session(args, active), ...args });
  return snapshot(session, session.enabled ? 'console' : 'setup', '已保存会话设置', undefined, active);
});

server.registerTool('app_update_settings', {
  inputSchema: { defaultModel: overrides.model, defaultEffort: effort, defaultSandbox: sandbox, ...flags,
    defaultEngine: engine, dshBinaryPath: dshString, dshDefaultModel: dshString,
    dshDefaultProvider: dshString, dshDefaultEffort: dshEffort, dshMaxThinkingSec,
    dshModelPresets: z.array(z.string()).optional(), accentTheme: z.enum(accentThemes).optional(),
    heroBanner: z.object({
      fitMode: z.enum(bannerFitModes).optional(),
      zoom: z.number().int().min(100).max(200).optional(),
      positionX: z.number().int().min(0).max(100).optional(),
      positionY: z.number().int().min(0).max(100).optional(),
    }).optional(),
    heroBannerImageDataUrl: z.string().max(MAX_HERO_BANNER_DATA_URL_LENGTH, '横幅图片 data URL 长度不能超过 3145728').nullable().optional(),
    allowBrowserSubagent: z.boolean().optional(),
    defaultAllowFrontendEdits: z.boolean().optional(),
    offPeak: z.object({ preset: z.enum(offPeakPresets), customStart: z.string(), customEnd: z.string() }).optional(),
    strictReadOnly: z.boolean().optional(), modelPresets: z.array(z.string()).optional(),
    readOnlyAllowlist: z.array(z.string()).optional(),
    frontendExtensions: z.array(z.string()).optional(),
    frontendDirectories: z.array(z.string()).optional() }, _meta: appOnly,
}, async args => {
  const { heroBannerImageDataUrl, heroBanner, ...settings } = args;
  const banner: Partial<HeroBannerConfig> = { ...heroBanner };
  if (heroBannerImageDataUrl === null) {
    store.clearHeroBannerImage();
    banner.hasImage = false;
    banner.updatedAt = null;
  } else if (heroBannerImageDataUrl !== undefined) {
    banner.updatedAt = store.saveHeroBannerImage(heroBannerImageDataUrl).updatedAt;
    banner.hasImage = true;
  }
  store.updateSettings({ ...settings, heroBanner: banner });
  if (args.dshBinaryPath !== undefined) await getEnvironment(true);
  const active = store.uiActiveContext();
  const result = await snapshot(store.session({}, active), 'global', '已保存全局设置', undefined, active);
  if (heroBannerImageDataUrl !== undefined) {
    result.structuredContent = { ...result.structuredContent, heroBannerImage: store.heroBannerImage() };
  }
  return result;
});

server.registerTool('app_get_task_detail', {
  inputSchema: { conversationId: nonempty, taskId: nonempty }, _meta: appOnly,
}, args => {
  const session = store.session(args);
  return reply('任务详情', { task: findTask({ ...session, tasks: resolveSessionReworkView(session.tasks) }, args.taskId) });
});

server.registerTool('app_check_environment', { inputSchema: {}, _meta: appOnly },
  async () => reply('Codex 环境', { environment: await getEnvironment(true) }));

await server.connect(new StdioServerTransport());
