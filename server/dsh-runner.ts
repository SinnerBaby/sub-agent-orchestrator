import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCliTask, type TaskOptions } from './codex-runner.js';
import { buildDshOverlayYaml, dshInvocation, dshTaskKeyEnv, readDshProviderBlock, resolveDshHome, resolveDshSpawn } from './dsh-meta.js';
export { checkDshEnvironment, resolveDshHome, resolveDshSpawn } from './dsh-meta.js';
import type { DshReasoningEffort, SandboxMode, TaskEvent, TaskRecord } from './types.js';

interface DshOptions extends TaskOptions {
  provider?: string;
  model?: string;
  reasoningEffort?: DshReasoningEffort;
  maxThinkingSec?: number;
  sandbox: SandboxMode;
  resume?: boolean;
  sessionId?: string;
  dshBinaryPath?: string;
  dshHome?: string;
}

export function buildDshExecArgs({ patchFile, resume, sessionId }: {
  patchFile: string; resume?: boolean; sessionId?: string;
}) {
  if (!patchFile?.trim() || /["\r\n\0]/.test(patchFile)) throw new Error('DSH 补丁路径无效');
  const args = ['--profile', 'headless', '--patch', patchFile, '--json'];
  if (resume) {
    const id = sessionId?.trim();
    if (!id || id.startsWith('-') || /["\r\n\0]/.test(sessionId!)) throw new Error('缺少有效的 DSH 会话 ID');
    args.push('--session-id', id);
  }
  return [...args, '-'];
}

type Parsed = Partial<TaskRecord> & { events: TaskEvent[] };

export function parseDshLine(line: string, result: Parsed) {
  if (!line.trim()) return;
  let data;
  try { data = JSON.parse(line); } catch { data = null; }
  let kind: TaskEvent['kind'] = 'info';
  let summary: string;
  if (!data || typeof data !== 'object') {
    summary = line;
    kind = 'message';
    result.lastMessage = result.lastMessage ? result.lastMessage + '\n' + line : line;
  } else {
    const payload = data.params ?? data.data ?? data;
    const id = data.session_id ?? data.sessionId ?? data.session?.id ?? payload.session_id ?? payload.sessionId ?? payload.session?.id;
    if (typeof id === 'string' && id.trim()) result.threadId = id;
    const type = String(data.type ?? data.event ?? data.method ?? '').replace(/[._]/g, '/');
    summary = type || 'DSH';
    if (type === 'error' || payload.error) {
      kind = 'error';
      summary = payload.error?.message ?? payload.message ?? payload.error ?? payload.text ?? summary;
      result.status = 'failed';
    } else if (type === 'tool/call' || type === 'tool/result') {
      const name = String(payload.tool?.name ?? payload.tool ?? payload.name ?? payload.tool_name ?? payload.toolName ?? '');
      if (type === 'tool/call') {
        kind = /write|edit|patch|replace|create|delete/i.test(name) ? 'edit'
          : /read|list|search|grep|glob|view|find/i.test(name) ? 'read' : 'exec';
        summary = name || type;
      } else {
        summary = payload.output ?? payload.result ?? payload.content ?? payload.text ?? (name || type);
        if (payload.isError || payload.is_error) kind = 'error';
      }
    } else if (['text', 'message', 'assistant', 'result', 'final'].includes(type)) {
      const value = payload.text ?? payload.message?.content ?? payload.message?.text ?? payload.content ??
        payload.result?.text ?? payload.result ?? payload.message ?? payload.delta ?? payload.final ?? payload;
      const content = Array.isArray(value) ? value.map(part => part?.text ?? part).join('') : value;
      if (typeof content === 'string') {
        kind = 'message';
        summary = content;
        result.lastMessage = type === 'text' ? (result.lastMessage ?? '') + content : content;
      }
    }
  }
  result.events.push({ timestamp: new Date().toISOString(), kind, summary: String(summary).slice(0, 2000) });
}

function thinkingMonitor(seconds: number) {
  const grace = Math.min(8, Math.max(1.5, seconds * 0.5)) * 1000;
  let timer: NodeJS.Timeout | undefined;
  let last = 0;
  let start = 0;
  function dispose() {
    clearTimeout(timer);
    timer = undefined;
  }
  function observe(line: string, stop: (message: string) => void) {
    let data;
    try { data = JSON.parse(line); } catch { return; }
    if (data?.type !== 'thinking') return dispose();
    const now = performance.now();
    const trip = () => {
      dispose();
      if (performance.now() - last <= grace)
        stop('DSH 触发单轮思考超时熔断（阈值 ' + seconds + 's），已终止进程树，建议切回 off 或拆小任务重试。');
    };
    if (!timer || now - last > grace) {
      dispose();
      start = now;
      timer = setTimeout(trip, seconds * 1000);
    }
    last = now;
    if (now - start >= seconds * 1000) trip();
  }
  return { observe, dispose };
}

export function runDshTask(options: DshOptions) {
  return runCliTask(options, 'DSH', options.resume ? options.sessionId : undefined, parseDshLine, async () => {
    const home = resolveDshHome(options.dshHome);
    const provider = options.provider || 'deepseek-official';
    const llmYaml = readDshProviderBlock(home);
    const yaml = buildDshOverlayYaml({ llmYaml, provider, model: options.model || 'deepseek-flash',
      reasoningEffort: options.reasoningEffort ?? 'off' });
    const temp = await mkdtemp(join(tmpdir(), 'dsh-orchestrator-'));
    const patchFile = join(temp, 'overlay.yml');
    try {
      await writeFile(patchFile, yaml, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      await rm(temp, { recursive: true, force: true });
      throw error;
    }
    return { temp, ...(options.maxThinkingSec !== 0 && thinkingMonitor(options.maxThinkingSec ?? 60)),
      command() {
        const spec = dshInvocation(resolveDshSpawn(options.dshBinaryPath), buildDshExecArgs({ ...options, patchFile }));
        return { ...spec, env: { ...spec.env, DSH_HOME: home,
          DSH_PERMISSION_MODE: options.sandbox === 'read-only' ? 'read-only' : 'workspace-write',
          ...dshTaskKeyEnv(home, provider, llmYaml) } };
      } };
  });
}
