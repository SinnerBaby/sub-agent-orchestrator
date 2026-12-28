import { execFile, spawn } from 'node:child_process';
import { invocation, killTree, resolveWindowsProxyEnv } from './codex-meta.js';
export { resolveCodexSpawn, resolveCodexAppServerSpawn } from './codex-meta.js';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { readLocalCodexDefaults } from './store.js';
import type { ReasoningEffort, SandboxMode, TaskEvent, TaskRecord } from './types.js';

const execute = promisify(execFile);

interface ExecOptions {
  workspaceDir: string;
  model?: string;
  effort: ReasoningEffort;
  sandbox: SandboxMode;
  resume?: boolean;
  threadId?: string;
  skipGitRepoCheck?: boolean;
  fastMode?: boolean;
  disableNodeRepl?: boolean;
}

export function buildCodexExecArgs(options: ExecOptions & { outputFile: string }) {
  const { sandbox, workspaceDir, effort, model, resume, threadId } = options;
  const args = ['exec'];
  // These options belong to exec, not its resume subcommand.
  if (sandbox === 'approve-for-me') args.push('--approve-for-me');
  else args.push('-s', sandbox);
  args.push('-C', workspaceDir);
  if (resume) args.push('resume');
  args.push('--json', '-o', options.outputFile, '--effort', effort);
  if (options.fastMode) args.push('-c', 'service_tier="priority"');
  if (options.disableNodeRepl) args.push('-c', 'mcp_servers.node_repl.enabled=false');
  if (model?.trim()) args.push('-m', model.trim());
  if (options.skipGitRepoCheck) args.push('--skip-git-repo-check');
  if (resume) {
    if (!threadId?.trim() || threadId.startsWith('-')) throw new Error('缺少有效的 Codex 线程 ID');
    args.push(threadId);
  }
  return [...args, '-'];
}

export async function checkCodexEnvironment() {
  const defaults = await readLocalCodexDefaults();
  let executable: string | undefined;
  try {
    const { command, args, windowsVerbatimArguments } = invocation(['--version']);
    executable = command === process.execPath ? args[0] : command;
    const { stdout } = await execute(command, args, { timeout: 5000, windowsHide: true, windowsVerbatimArguments });
    return { available: true, version: stdout.trim(), executable, ...defaults };
  } catch (error) {
    return { available: false, executable, error: String(error), ...defaults };
  }
}

export async function gitChanges(cwd: string) {
  async function git(...args: string[]) {
    try {
      return (await execute('git', args, { cwd, windowsHide: true, timeout: 10000,
        maxBuffer: 128 * 1024 * 1024 })).stdout;
    } catch { return undefined; }
  }
  const status = await git('status', '--porcelain', '-z', '-uall');
  const changedFiles: string[] = [];
  if (status === undefined) return { changedFiles };
  const entries = status.split('\0');
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry) continue;
    changedFiles.push(entry.slice(3));
    if (/[RC]/.test(entry.slice(0, 2))) i++;
  }
  const base = await git('rev-parse', '--verify', 'HEAD') ? ['HEAD'] : [];
  const diffText = await git('diff', '--no-ext-diff', '--no-textconv', ...base, '--');
  if (diffText === undefined) return { changedFiles };
  const diffStat = { additions: 0, deletions: 0 };
  let inHunk = false;
  for (const line of diffText.split('\n')) {
    if (line.startsWith('diff ')) inHunk = false;
    if (line.startsWith('@@')) inHunk = true;
    if (inHunk && line[0] === '+') diffStat.additions++;
    if (inHunk && line[0] === '-') diffStat.deletions++;
  }
  return { changedFiles, diffText, diffStat };
}

function parseLine(line: string, result: Partial<TaskRecord> & { events: TaskEvent[] }) {
  let data;
  try { data = JSON.parse(line); } catch { return; }
  if (!data || typeof data.type !== 'string') return;
  const thread = data.thread_id ?? data.threadId ?? data.thread?.id;
  if (typeof thread === 'string') result.threadId = thread;
  const item = data.item ?? data;
  let kind: TaskEvent['kind'] = 'info';
  let summary = data.type;
  if (data.type === 'error' || data.type === 'turn.failed' || item.type === 'error') {
    kind = 'error';
    summary = data.error?.message ?? item.message ?? summary;
    if (data.type === 'turn.failed') result.status = 'failed';
  } else if (item.type === 'agent_message') {
    kind = 'message';
    summary = item.text ?? summary;
    if (typeof item.text === 'string') result.lastMessage = item.text;
  } else if (item.type === 'command_execution') {
    summary = item.command ?? summary;
    kind = /\b(cat|rg|ls|Get-Content|Get-ChildItem|Select-String)\b/i.test(summary) ? 'read' : 'exec';
  } else if (item.type === 'file_change') {
    kind = 'edit';
    if (Array.isArray(item.changes)) summary = item.changes.map((c: { path: string }) => c?.path).join(', ');
  } else if (item.type === 'mcp_tool_call') {
    kind = 'exec';
    summary = item.tool ?? summary;
  }
  result.events.push({ timestamp: new Date().toISOString(), kind, summary: String(summary).slice(0, 2000) });
}

export interface TaskOptions {
  workspaceDir: string;
  prompt: string;
  timeoutSeconds?: number;
  idleTimeoutSec?: number;
  maxTotalTimeoutSec?: number;
  signal?: AbortSignal;
  onProgress?: (partial: { threadId?: string; events: TaskEvent[]; lastMessage?: string; durationMs: number }) => void;
}

export function runCodexTask(options: TaskOptions & ExecOptions) {
  return runCliTask(options, 'Codex', options.resume ? options.threadId : undefined, parseLine, async () => {
    const temp = await mkdtemp(join(tmpdir(), 'sub-agent-orchestrator-'));
    const outputFile = join(temp, 'last.txt');
    return { temp, outputFile, command: () => invocation(buildCodexExecArgs({ ...options, outputFile })) };
  });
}

export async function runCliTask(options: TaskOptions, label: string, threadId: string | undefined,
  parse: typeof parseLine, prepare: () => Promise<{
    temp?: string; outputFile?: string; command: () => ReturnType<typeof invocation> & { env?: NodeJS.ProcessEnv };
    observe?: (line: string, stop: (message: string) => void) => void;
    dispose?: () => void;
  }>) {
  const start = Date.now();
  const result: Partial<TaskRecord> & { events: TaskEvent[] } = {
    events: [], threadId,
  };
  let progressTimer: ReturnType<typeof setTimeout> | undefined;
  let lastProgressAt = 0;
  const emitProgress = () => {
    if (!options.onProgress) return;
    lastProgressAt = Date.now();
    try {
      options.onProgress({
        threadId: result.threadId,
        events: [...result.events],
        lastMessage: result.lastMessage,
        durationMs: Date.now() - start,
      });
    } catch { /* Non-fatal progress persistence error */ }
  };
  const scheduleProgress = () => {
    if (!options.onProgress) return;
    const elapsed = Date.now() - lastProgressAt;
    if (elapsed >= 500) {
      if (progressTimer) { clearTimeout(progressTimer); progressTimer = undefined; }
      emitProgress();
    } else if (!progressTimer) {
      progressTimer = setTimeout(() => {
        progressTimer = undefined;
        emitProgress();
      }, 500 - elapsed);
    }
  };
  let temp: string | undefined;
  try {
    const prepared = await prepare();
    temp = prepared.temp;
    const { outputFile } = prepared;
    const spec = prepared.command();
    options.signal?.throwIfAborted();
    const child = spawn(spec.command, spec.args, {
      env: { ...resolveWindowsProxyEnv(process.env), ...spec.env }, cwd: options.workspaceDir, shell: false, windowsHide: true,
      windowsVerbatimArguments: spec.windowsVerbatimArguments, detached: process.platform !== 'win32',
    });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', line => {
      const beforeCount = result.events.length;
      const beforeThread = result.threadId;
      prepared.observe?.(line, stopWith);
      parse(line, result);
      if (result.events.length !== beforeCount || result.threadId !== beforeThread) {
        scheduleProgress();
      }
    });
    child.stderr.setEncoding('utf8').on('data', chunk => {
      result.stderr = ((result.stderr ?? '') + chunk).slice(-64000);
    });
    let failure: Error | undefined;
    let stopping = false;
    const stopWith = (message: string) => {
      if (stopping || child.exitCode !== null) return;
      stopping = true;
      failure = new Error(message);
      killTree(child);
    };
    const stop = () => stopWith('任务已取消');
    const legacy = options.maxTotalTimeoutSec === undefined && options.timeoutSeconds !== undefined;
    const idle = options.idleTimeoutSec ?? 300;
    const totalSec = legacy ? options.timeoutSeconds! : Math.max(idle, options.maxTotalTimeoutSec ?? 1800);
    const idleSec = Math.min(idle, totalSec);
    const totalTimer = setTimeout(() => stopWith(label + ' 执行超过总时长上限（' + totalSec + 's）'), totalSec * 1000);
    const idleTimer = setTimeout(() => stopWith(label + ' 无输出静默超时（' + idleSec + 's）'), idleSec * 1000);
    const resetIdle = () => { if (!stopping) idleTimer.refresh(); };
    child.stdout.on('data', resetIdle);
    child.stderr.on('data', resetIdle);
    options.signal?.addEventListener('abort', stop, { once: true });
    try {
      const code = await new Promise<number | null>(resolve => {
        child.once('error', error => { failure ??= error; });
        child.stdin.on('error', error => { failure ??= error; });
        child.once('close', resolve);
        child.stdin.end(options.prompt, 'utf8');
      });
      result.exitCode = code ?? -1;
      if (outputFile) result.lastMessage = await readFile(outputFile, 'utf8').catch(() => result.lastMessage);
      if (failure) throw failure;
      result.status = code === 0 && result.status !== 'failed' ? 'completed' : 'failed';
    } finally {
      prepared.dispose?.();
      clearTimeout(totalTimer);
      clearTimeout(idleTimer);
      if (progressTimer) clearTimeout(progressTimer);
      options.signal?.removeEventListener('abort', stop);
    }
  } catch (error) {
    result.status = 'failed';
    result.stderr = [result.stderr, String(error)].filter(Boolean).join('\n');
    result.events.push({ timestamp: new Date().toISOString(), kind: 'error', summary: String(error) });
  } finally {
    if (temp) await rm(temp, { recursive: true, force: true, maxRetries: 2 });
  }
  return { ...result, ...await gitChanges(options.workspaceDir),
    finishedAt: new Date().toISOString(), durationMs: Date.now() - start };
}
