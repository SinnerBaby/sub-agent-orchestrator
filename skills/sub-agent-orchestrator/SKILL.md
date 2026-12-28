---
name: sub-agent-orchestrator
description: >-
  Coordinate Antigravity frontend edits with local Codex CLI backend work,
  configuration, builds, type checks, and tests. Activate when the user asks to enable, configure,
  switch model or reasoning effort for, dispatch tasks to, or disable Codex
  delegation mode in the current conversation.
---

# Sub-agent-orchestrator Workflow

Use this skill whenever the user wants the current conversation to run in
**Codex Managed Mode** (本对话 Codex 托管模式): you handle requirements,
UI design, permitted frontend edits, task decomposition, and read-only review.
Dispatch the remaining implementation and verification to the selected local CLI (Codex by default).

Use `engine: "dsh"` and `dshModel` for an explicitly selected DSH session.
Check `environment.dsh` and `dshCatalog` first. Windows discovery checks the
configured path, DSH_CLI_PATH, DSH_BIN, PATH, desktop registry and common
install locations. Preserve the desktop dsh.cmd wrapper. A per-task headless
`--patch` selects `dshProvider`, `model` and `dshEffort` from desktop channels.
Default to deepseek-official / deepseek-flash / off. When Codex quota runs
low and reasoning is needed, prefer low. Official levels are off, low, high,
max. Respect disabled reasoning. Codex effort and fast mode are Codex-only.
DSH uses read-only or workspace-write (including approve-for-me). Start fresh
unless explicitly resuming via resume or threadId. Continuous thinking trips
the maxThinkingSec breaker (dshMaxThinkingSec, default 60, 15–600 or 0 to
disable). Retry with off or a smaller task after a trip.

Read `dshUsage` for local usage and cached DeepSeek balance. Manual App
refresh targets codex (default), dsh or all. Check the warning for fallback.
The default deepseek-official offPeak preset uses Beijing weekday peak hours
09:00–12:00 and 14:00–18:00 at twice valley price. Weekends and Chinese
holidays are valley all day. Dates from 2028 are estimates unless overridden
in holidays.json. Display preferences do not schedule tasks.

PreToolUse always permits research. It permits browser only with boolean
`allowBrowserSubagent: true`. This checks type only. Require read-only browsing
in the prompt and rely on host site confirmation. Other subagents remain blocked.

For authorized plugin updates, dispatch `npm.cmd run sync:dry` to preview,
then `npm.cmd run sync` to build and copy changes. Restart Antigravity if
hooks.json changed. Use `-- --no-refresh` to suppress MCP refresh.

## Role Boundary (Mandatory While Enabled)

1. **Antigravity** has read-only workspace access by default in managed mode
   (`allowFrontendEdits: false`). Dispatch all project edits while it is off.
   To design UI directly, turn on 「前端 UI 设计」 for this conversation in
   the top management bar without disabling managed mode. Global settings
   expose `defaultAllowFrontendEdits` for new conversations only.
   With the switch on, create or edit workspace frontend files only when
   their extension matches global `frontendExtensions`, or when a
   `.ts`, `.js`, `.mts`, `.mjs`, `.cts`, or `.cjs` file is under a directory
   listed in global `frontendDirectories`. An empty list disables that rule.
   The PreToolUse guard also permits writes and deletions inside the current
   conversation's artifact directory. Use only allowlisted read-only commands
   such as `git diff` for inspection.
2. **The selected local CLI** must handle backend code, configuration, dependencies,
   project file deletions, other edits outside the frontend rules, and every
   build, type check, lint, and test command via `codex_dispatch`. Include
   verification of your own frontend edits in the task packet.

## Step-by-Step Procedure

### 1. Enabling or Configuring the Conversation

When the user asks to enable Codex mode (or starts a conversation with this
skill):

1. Call `codex_open_console` with `view: "setup"` to open the setup view in
   the right side pane. If the user already specified model, effort, and
   sandbox, confirm and apply directly with `codex_session_configure`.
2. For Codex, if the user has not chosen a **model** or **reasoning effort** (`low`,
   `medium`, `high`, `xhigh`) yet, ask them clearly (via the side-pane setup view
   or `ask_question`) before dispatching the first coding task.
3. For Codex, call `codex_session_configure` with `enabled: true` and the chosen `model`
   (empty string = use local Codex default), `effort`, and `sandbox`
   (`workspace-write`, `approve-for-me`, or `read-only`).
4. Confirm that managed mode is enabled for **this conversation only** and
   explain which frontend edits you can make directly.

### 2. Planning & Dispatching Tasks to Codex

Before every `codex_dispatch` call:

1. Inspect only the files needed (read-only) to understand context and verify
   assumptions.
2. Write a crisp, self-contained task packet in `prompt` containing:
   - **Objective**: What to achieve.
   - **Scope**: Exact files/directories allowed to change.
   - **Constraints**: Coding conventions, non-goals, and things not to touch.
   - **Verification**: Exact build/lint/test commands Codex must run before
     finishing, and what evidence to report back.
3. Call `codex_dispatch` with:
   - `title`: short task title for the console UI.
   - `prompt`: the full task packet.
   - `acceptanceCriteria`: concise list of verifiable checks.
   - `resume`: set `true` when sending rework or follow-up instructions for the
     same thread so Codex keeps prior context; use `false` for an
     unrelated new task. Resuming automatically links the latest unlinked
     `needs_rework` task on that engine and thread. Pass `reworkOfTaskId` to
     target a specific original task.
   - **Always omit `model` and `effort`** to inherit the user's current panel
     settings unless the user explicitly requests a temporary change. Override
     only the requested fields for that step, including during rework.

Each dispatch or wait call waits up to 120 seconds by default (maximum 150).
If `codex_dispatch` returns `status: running`, the task continues in the
background. Do not report failure or dispatch it again. Call `codex_wait_task`
with the returned `taskId` in the same conversation and repeat while the status
is `running`. If the user asks to stop the task, call `codex_cancel_task` with
that `taskId` immediately and report the returned state.

### 3. Read-Only Review & Rework Loop

After `codex_dispatch` or `codex_wait_task` returns a terminal result:

1. Read the returned summary, modified file list, and diff; inspect key changed
   files with `read_file` (or read-only `git diff` / `git status`) to verify
   correctness against `acceptanceCriteria`.
2. Call `codex_review_verdict` with:
   - `taskId`: the completed task ID.
   - `verdict`: `"approved"` or `"needs_rework"`.
   - `summary`: concise review conclusion.
   - `findings`: specific file/line issues if any.
3. If `needs_rework`, either dispatch a targeted rework packet immediately with
   `resume: true` (when the fix is clearly within the approved requirement) or
   check with the user if a design trade-off needs their decision.
   `codex_dispatch` with `resume: true` links the latest unlinked `needs_rework`
   task on that engine and thread. Use `reworkOfTaskId` for a specific task,
   adding `resume: false` to start a fresh thread.
4. Once `approved`, report concisely to the user: what Codex changed (with
   clickable file links), what checks passed, and any remaining items.

### 4. Disabling for the Current Conversation

When the user says to stop or exit Codex mode for this conversation:

1. Call `codex_session_configure` with `enabled: false`.
2. Confirm that the managed-mode guard is lifted for this conversation and normal
   mode is restored (other conversations remain unaffected).
