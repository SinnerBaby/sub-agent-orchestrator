import { execFileSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(import.meta.url);
const root = dirname(dirname(script));
const defaultTarget = () => process.env.SUB_AGENT_ORCHESTRATOR_PLUGIN_DIR || process.env.CODEX_ORCHESTRATOR_PLUGIN_DIR ||
  join(homedir(), '.gemini', 'config', 'plugins', 'sub-agent-orchestrator');
const help = [
  '用法：npm.cmd run sync -- [选项]',
  '-n, --dry-run     预览差异，不构建、写入或刷新',
  '--no-build        跳过构建',
  '--no-refresh      跳过 MCP 刷新',
  '--install-deps    保留旧依赖并重新安装生产依赖',
  '--target <目录>   指定插件目录，也支持 --target=<目录>',
  '-h, --help        显示帮助',
].join('\n');

export function parseSyncArgs(argv) {
  const options = { dryRun: false, build: true, refresh: true, installDeps: false, target: defaultTarget(), help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run' || arg === '-n') options.dryRun = true;
    else if (arg === '--no-build') options.build = false;
    else if (arg === '--no-refresh') options.refresh = false;
    else if (arg === '--install-deps') options.installDeps = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--target' || arg.startsWith('--target=')) {
      const target = arg === '--target' ? argv[++i] : arg.slice(9);
      if (!target?.trim() || target.startsWith('-')) throw new Error('--target 需要目录');
      options.target = target;
    } else throw new Error('未知参数 ' + arg);
  }
  return options;
}

function inspect(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink() || (stat?.isFile() && stat.nlink > 1))
    throw new Error('拒绝写入链接 ' + path);
  return stat;
}

export function planSync(sourceDir = root, target = defaultTarget()) {
  const files = [];
  const stats = { added: 0, updated: 0, unchanged: 0 };
  function visit(relative, directory) {
    const source = join(sourceDir, relative);
    const dest = join(target, relative);
    const stat = lstatSync(source, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink() || directory !== stat.isDirectory()) return;
    const current = inspect(dest);
    if (directory) {
      if (current && !current.isDirectory()) throw new Error('目标目录冲突 ' + dest);
      for (const entry of readdirSync(source, { withFileTypes: true })) {
        if (!/^(node_modules|\.local-data|plugin_data)$/i.test(entry.name))
          visit(join(relative, entry.name), entry.isDirectory());
      }
    } else if (stat.isFile()) {
      if (current && !current.isFile()) throw new Error('目标文件冲突 ' + dest);
      const action = !current ? 'added' : stat.size === current.size &&
        readFileSync(source).equals(readFileSync(dest)) ? 'unchanged' : 'updated';
      stats[action]++;
      files.push({ relative, source, dest, action });
    }
  }
  inspect(target);
  for (const name of ['plugin.json', 'mcp_config.json', 'hooks.json', 'README.md', 'package.json',
    'package-lock.json']) visit(name, false);
  for (const name of ['hooks', 'skills', 'dist', 'assets']) visit(name, true);
  const hooksChanged = files.some(f => f.relative === 'hooks.json' && f.action !== 'unchanged');
  return { files, stats, hooksChanged };
}

function npm(args, cwd) {
  const options = { cwd, stdio: 'inherit', windowsHide: true };
  if (process.platform === 'win32') {
    execFileSync('cmd.exe', ['/d', '/v:off', '/c', 'npm.cmd', ...args], options);
  } else execFileSync('npm', args, options);
}

export async function syncPlugin({
  sourceDir = root, target = defaultTarget(), dryRun = false, build = true, installDeps = false,
  refresh = true, fetchImpl = globalThis.fetch, env = process.env, log = console.log, runNpm = npm,
} = {}) {
  target = resolve(target);
  if (target === resolve(sourceDir)) throw new Error('目标目录不能是源码目录');
  log((dryRun ? '[dry-run] 预览同步到 ' : '同步到 ') + target);
  if (build) {
    log('npm run build' + (dryRun ? '（仅预览，按现有产物比较）' : ''));
    if (!dryRun) runNpm(['run', 'build'], sourceDir);
  }
  const plan = planSync(sourceDir, target);
  const deps = join(target, 'node_modules');
  const existing = inspect(deps);
  if (existing && !existing.isDirectory()) throw new Error('依赖目录冲突 ' + deps);
  for (const { relative, source, dest, action } of plan.files) {
    if (action === 'unchanged') continue;
    log(action + ' ' + relative);
    if (!dryRun) {
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(source, dest);
    }
  }
  const { added, updated, unchanged } = plan.stats;
  log('added=' + added + ' updated=' + updated + ' unchanged=' + unchanged);
  if (plan.hooksChanged) log('hooks.json 有变更，同步后需重启 Antigravity 才能生效。');
  if (installDeps || !existing) {
    if (existing) {
      // npm ci clears node_modules before installing. Keep the old tree intact.
      const backup = deps + '.backup-' + Date.now();
      log('旧依赖保留在 ' + backup);
      if (!dryRun) renameSync(deps, backup);
    }
    log('npm ci --omit=dev');
    if (!dryRun) runNpm(['ci', '--omit=dev'], target);
  }
  const { ANTIGRAVITY_LS_ADDRESS: address, ANTIGRAVITY_CSRF_TOKEN: token } = env;
  if (!refresh) log('已指定 --no-refresh，跳过 MCP 刷新。');
  else if (!address || !token) log('缺少 ANTIGRAVITY_LS_ADDRESS 或 ANTIGRAVITY_CSRF_TOKEN，跳过 MCP 刷新。');
  else if (dryRun) log('计划调用 RefreshMcpServers（仅预览）');
  else {
    const response = await fetchImpl('http://' + address + '/exa.language_server_pb.LanguageServerService/RefreshMcpServers', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { 'x-codeium-csrf-token': token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ serverName: 'sub-agent-orchestrator_orchestrator' }),
    });
    if (!response.ok) throw new Error('文件已同步，刷新 MCP 失败，HTTP ' + response.status);
    log('已刷新 MCP 服务。');
  }
  return plan;
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
  try {
    const options = parseSyncArgs(process.argv.slice(2));
    if (options.help) console.log(help);
    else await syncPlugin(options);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
