# Sub-agent-orchestrator

一款面向 Antigravity 的子代理编排插件：将后端开发、配置修改、依赖管理与全部构建/测试命令托管给本机 **Codex CLI** 或 **DSH（DeepSeek Harness）**，让 Antigravity 专注于需求梳理、前端 UI 设计与只读代码审查。

## 核心特性

- **双引擎编排**：按对话切换 `Codex CLI` 与 `DSH`，独立保留续作线程；支持模型、思考程度、沙箱模式与 DSH 单轮思考熔断配置。
- **按对话隔离的守卫边界**：通过 `PreToolUse` 钩子强制隔离读写权限，新对话默认关闭托管；托管开启后默认纯只读，可按对话独立开启「前端 UI 设计」放行前端白名单文件。
- **可视化 MCP App 控制台**：同时提供左侧全局总览页（支持自定义拖拽定位的持久化顶部横幅）与右侧对话侧边栏，支持多对话切换自动跟随与托管会话集中管理。
- **额度、余额与峰谷价监控**：面板内置 Codex 额度监控、DeepSeek 余额/本地账本，以及北京时间工作日峰谷价与法定节假日倒计时。
- **任务队列与返工闭环**：支持实时任务流、分页历史记录、逐文件 Diff 审查、审查裁决及返工单原单互跳。

## 快速安装（Windows）

> 当前原生支持 **Windows**（`PreToolUse` 守卫使用 Windows PowerShell 执行 `hooks/guard.ps1`）。

### 前置要求

- Windows 10 / 11 + Antigravity
- Node.js 22.16 及以上、npm、Windows PowerShell
- 已安装并登录 [Codex CLI](https://github.com/openai/codex)（在终端运行 `codex --version` 可正常返回），或已安装 DSH

### 安装步骤

1. 克隆仓库并安装依赖：

```powershell
git clone https://github.com/SinnerBaby/sub-agent-orchestrator.git
cd sub-agent-orchestrator
npm.cmd install
```

2. 构建并同步到 Antigravity 插件目录（默认 `%USERPROFILE%\.gemini\config\plugins\sub-agent-orchestrator`）：

```powershell
npm.cmd run sync
```

该脚本会自动完成前后端构建、复制运行文件，并在目标插件目录执行 `npm ci --omit=dev` 安装生产依赖。

3. **重启 Antigravity** 使 `hooks.json` 生效，在插件管理器中确认 `Sub-agent-orchestrator` 已启用即可开始使用。

## 托管模式与协作边界

开启托管后，Antigravity 对工作区默认纯只读（`allowFrontendEdits` 默认关闭）。需要直接设计前端 UI 时，在控制台顶部托管栏为当前对话打开「前端 UI 设计」，无需关闭托管。全局设置中的 `defaultAllowFrontendEdits` 仅决定新对话的初始值，已保存的对话保留各自设置，缺少该字段的历史对话按关闭处理。

关闭时，所有项目修改都须通过 `codex_dispatch` 交给本机 CLI（默认 Codex，可选 DSH）。开启后，后端、配置、依赖变更、项目文件删除及所有构建、类型检查和测试仍由 CLI 执行。守卫仅放行只读白名单命令，当前对话的产物目录内始终可写入和删除文件。

## 前端放行规则

开启「前端 UI 设计」后，守卫每次编辑时读取全局 `settings.json`，可通过 `app_update_settings` 更新。工作区内满足任一条件即可直接编辑。

- `frontendExtensions` 匹配文件最后一个扩展名，默认允许 `.tsx .jsx .vue .svelte .html .css .scss .sass .less .svg`，不限目录。
- `frontendDirectories` 仅放行指定目录下的 `.ts .js .mts .mjs .cts .cjs`。默认目录为 `ui`、`frontend`、`client`、`web`、`src/components`、`src/pages`、`src/views`、`src/styles` 和 `public`。从工作区根目录按完整路径段匹配，忽略大小写。

每项设为 `[]` 可单独关闭该规则。请只列入前端专用后缀和目录，例如将 `.ts` 加入后缀列表会同时放行 `server/index.ts`。

## 开启与关闭

新对话默认关闭托管。插件按对话 ID 保存开关和配置，切换一个对话不影响其他对话。

- **对话指令**　发送“开启本对话的 Codex 托管模式，先让我选择模型和思考程度”或“关闭本对话的 Codex 托管模式，恢复普通模式”。
- **侧边栏**　在「Sub-agent 控制台」核对当前对话，点击「本对话托管」切换状态。尚未绑定对话时，先在目标对话中发送开启指令。
- **全局关闭**　在 Antigravity 插件管理器的已安装列表中禁用 Sub-agent-orchestrator。禁用会影响所有对话，重新启用后请核对原有对话状态。全局前端规则对已托管对话也生效，不会改变托管开关。

## 模型与思考程度

模型留空时沿用本机 Codex CLI 默认模型，也可以选择预设或输入自定义模型名。可在「全局设置」中维护预设和新对话默认值。

思考程度从低到高为 `low`、`medium`（插件默认）、`high`、`xhigh`。简单修改可选低档，复杂排查可选高档。可用模型和档位取决于本机 CLI 与账号支持情况。

## 可选引擎与全局设置

- `heroBanner` 元数据保存在 `settings.json`，自定义横幅图片单独保存在 `${PLUGIN_DATA}/hero-banner.json`，按需拉取，不拖慢常规轮询。
- `defaultEngine` 默认 `codex`。DSH 按 `dshBinaryPath`、`DSH_CLI_PATH`、`DSH_BIN`、PATH、Windows 卸载注册表和常用安装目录定位。桌面版经原始 `dsh.cmd` 启动，保留 Electron 运行环境。可用 `DSH_HOME` 指定配置目录（默认 `~/.dsh`）。
- DSH 默认使用 `dshDefaultProvider=deepseek-official`、`dshDefaultModel=deepseek-flash`、`dshDefaultEffort=off`。Codex 缺额且任务需要推理时建议用 `low`。官方支持 off、low、high、max。第三方渠道和档位来自桌面配置 `profiles/desktop/cordis.patch.yml`，显式禁用推理的模型不传档位。会话设置用 `dshProvider`、`dshModel`、`dshEffort`，单次派单模型用 `model`。
- 每次执行使用 `--profile headless --patch <临时 overlay.yml> --json -`，提示词从 stdin 传入，结束后清理补丁。只读使用 `DSH_PERMISSION_MODE=read-only`，其余模式均为 `workspace-write`。DSH 默认新建会话，传 `resume: true` 或 `threadId` 才续作。切换工作区会清除两个引擎的 ID。
- 全局、会话和单次派单均可设 `dshMaxThinkingSec`（执行器参数 `maxThinkingSec`），默认 60，允许 15–600 秒整数或 0 关闭。单轮持续思考达到阈值会终止进程树。非思考事件或超过宽限期的静默会重置计时，静默和总时长保护仍独立生效。
- 快照的 `dshCatalog` 和 `dshUsage` 提供渠道、模型、本地账本、实时余额缓存和峰谷价。轮询不联网查余额。`app_refresh_quota` 的 `target` 可选 `codex`（默认）、`dsh` 或 `all`。手动刷新先用账号令牌，再用 API Key，失败回退本地账本。成功冷却 15 秒，失败 3 秒。
- `allowBrowserSubagent` 默认关闭。开启「托管模式允许调用 browser 子代理」后，PreToolUse 仅按类型放行，页面只读依赖提示词约束与宿主站点确认。research 始终放行，其他类型仍拦截。
- `accentTheme` 支持 indigo、emerald、amber。`offPeak` 默认 `deepseek-official`，兼容 bailian、deepseek、custom、off，仅影响显示。[DeepSeek 官方价格](https://api-docs.deepseek.com/quick_start/pricing)按北京时间工作日 09:00–12:00、14:00–18:00 计峰价（谷价的两倍），其余时间及周末、法定节假日全天为谷价。内置 2026–2027 年放假区间，2028 年起离线估算。可用数据目录的 `holidays.json` 按年覆盖，如 `{"2028":[["2028-01-01","2028-01-03"],"2028-06-09"]}`，区间含首尾。

## 本地构建与测试

在 Windows 上准备 Node.js 22.16 或更高版本、npm 和 Windows PowerShell。实际派单前，确认终端可运行 `codex --version`，并完成 Codex 登录。

在项目根目录执行以下命令。PowerShell 若阻止运行 `npm.ps1`，可将 `npm` 换成 `npm.cmd`。

```sh
npm install
npm run typecheck
npm run build
npm test
```

测试直接加载构建产物，修改服务或界面后请先重新构建。测试使用独立临时目录，启动真实 MCP 服务和 PowerShell 守卫，不派发编码任务。

## 目录结构

- `plugin.json`、`hooks.json`、`mcp_config.json` 分别声明插件、守卫和 MCP 服务入口。
- `hooks/guard.ps1` 检查工具调用并绑定对话上下文。
- `server/` 管理会话、设置、MCP 工具和两种 CLI 调用。
- `ui/` 存放控制台源码，`assets/` 存放图标，`skills/` 存放托管工作指引。
- `dist/server/` 和 `dist/ui/index.html` 是构建后的服务与单文件界面。
- `tests/` 包含守卫、服务和端到端集成测试。

## 一键同步到 Antigravity

在源码根目录运行 `npm.cmd run sync:dry` 预览现有产物差异，确认后运行 `npm.cmd run sync` 构建并增量复制。默认目标是 `%USERPROFILE%\.gemini\config\plugins\sub-agent-orchestrator`，可用 `SUB_AGENT_ORCHESTRATOR_PLUGIN_DIR`（兼容旧变量 `CODEX_ORCHESTRATOR_PLUGIN_DIR`，新变量优先） 或 `npm.cmd run sync -- --target "目录"` 指定。

只更新清单内文件，保留额外文件、`.local-data` 和 `plugin_data`。缺少 node_modules 时自动运行 `npm ci --omit=dev`，使用 `--install-deps` 强制安装会先将原目录改名保留为 `node_modules.backup-时间戳`。可用 `--no-build` 或 `--no-refresh` 跳过构建或刷新。仅在存在 `ANTIGRAVITY_LS_ADDRESS` 和 `ANTIGRAVITY_CSRF_TOKEN` 时自动刷新 MCP。hooks.json 变更后须重启 Antigravity。
