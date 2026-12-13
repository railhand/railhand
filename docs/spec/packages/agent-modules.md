---
type: spec
status: Approved
updated: 2026-11-28
approved: 2026-10-25
tags: [railhand, spec, package]
---
# Agent modules: Specification

| Field | Value |
|---|---|
| Packages | `@railhand/claude-code` (M1, task T-14), `@railhand/cursor-cli` and `@railhand/copilot-cli` (M4, tasks T-29, T-30) |
| Port | `AgentRunner` |
| Index | [README](../README.md) |

## 1. Purpose

Each module starts one coding agent CLI as a subprocess (no SDK), follows the run contract and the sandbox of [agent-runs](../packages/core-engine/agent-runs.md), and reports its capabilities. The engine reads `result.json`, the module only runs the process and reads the stream.

| Module | Capabilities | Modes | Auth |
|---|---|---|---|
| `claude-code` | `webSearch`, `sessionResume`, `model`, `effortLevels` (`low`, `medium`, `high`, `xhigh`, `max`), `skills: { dir: ".claude/skills" }`, `costReport` | local, github-actions, service | The CLI's own login, or the variable named in `claudeCode.authEnv` (`ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN`) |
| `cursor-cli` | `sessionResume`, `model` | local | The developer's own Cursor login |
| `copilot-cli` | `model`, `effortLevels` (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`), `skills: { dir: "skills", env: "COPILOT_SKILLS_DIRS" }` | local | The developer's own Copilot license |

## 2. Requirements

#### FR-1301 `claude-code` call
- AC-1301.1 THE module SHALL call `claude -p --output-format stream-json --verbose --setting-sources project --strict-mcp-config --max-turns <n> --max-budget-usd <usd> --permission-mode dontAsk --allowedTools <list> --add-dir <runDir> --settings <runDir>/claude-settings.json`, where `claude-settings.json` is `{"disableAllHooks": true}` (D-29), with `--model <m>` when set, `--effort <level>` when the input has an effort and `--resume <session>` when given, and SHALL pass the prompt as the content of `prompt.md` on stdin. It SHALL NOT pass `--bare` (D-11). WHEN `AgentRunInput.untrustedCheckout` is true THE module SHALL also pass `--add-dir <checkout>` and SHALL set the process cwd to `<runDir>` so skills from `--add-dir` still load under `project` sources while a `.claude/settings.json` or `CLAUDE.md` of the checkout is not loaded (D-56).
- AC-1301.2 THE allowed tools SHALL be: `read-only` gives `Read`, `Grep`, `Glob` and a path rule that allows Write of `<runDir>/result.json` only. `edit-build` gives `Read`, `Grep`, `Glob`, `Edit`, `Write`, `Bash`. `web-research` gives `Read`, `WebSearch`, `WebFetch` and the same result path rule. The path rule SHALL be `Edit(//<absolute path>)` (Claude Code gates the Write tool with Edit path rules, not `Write(path)`), checked by the unit tests.
- AC-1301.3 THE module SHALL read stdout line by line through the `onLine` callback of `ctx.exec`, pass each line to `onOutput`, take `session_id` from the `system` `init` event, and take `total_cost_usd`, `num_turns` and `is_error` from the last `result` event.
- AC-1301.4 WHEN the `init` event does not list every skill name of the run THE outcome SHALL be `failed` with the message "skills not loaded: <names>".
- AC-1301.5 WHEN the stream shows a permission request or a question to the user THE outcome SHALL be `waiting-for-input`.
- AC-1301.6 THE module SHALL map: exit code 0 with a `result` event to `completed`, an API error with status 429 or 5xx to an `OrchError` of kind `transient`, an auth error to kind `permanent`, any other non-zero exit to `crashed`.
- AC-1301.7 AN error `result` event of the CLI 2.1.331 has no `result` text. THE module SHALL read the text from its `errors` list and the HTTP status from the number `api_error_status`, so the message of a failed run says why it failed (for example "Reached maximum number of turns (1)"). Recorded with the real CLI on 2026-12-12: the turn limit (`error_max_turns`) and the budget limit (`error_max_budget_usd`) end with exit code 1 and give `crashed`, a wrong API key gives an error `result` with the subtype `success`, `is_error` true, the text "Invalid API key" and `api_error_status` 401, and exit code 1, which gives a `permanent` error (TC-1305).

#### FR-1302 `claude-code` modes and credentials
- AC-1302.1 WHILE the mode is `github-actions` or `service` THE module SHALL require `claudeCode.authEnv`, and `check()` SHALL fail WHEN the variable is empty.
- AC-1302.2 `check()` SHALL run `claude --version` and report the version. It SHALL NOT warn about a version and has no list of supported versions, because Claude Code updates often and a changed behavior is fixed in the code (owner decision of 2026-11-22).

#### FR-1303 `cursor-cli` call (M4)
- AC-1303.1 THE module SHALL call `agent -p --output-format stream-json --force` (falling back to `cursor-agent` when `agent` is not found) with `--model` when set and the resume flag when given, in `cwd`, with the prompt on stdin.
- AC-1303.3 THE module SHALL keep the last three lines of stderr, without color codes, as the text of a failed run. The text "The provided API key is invalid" (recorded with the CLI 2026.12.10, exit code 1, nothing on stdout) SHALL give an `OrchError` of kind `permanent`, and so SHALL the text "Cannot use this model: <name>" of an unknown model.
- AC-1303.2 THE module SHALL report no cost (`costReport` false) and SHALL use the skill list of `prompt.md` (D-13). Read-only runs rely on the read-only guard (AC-606.6, D-31), because `--force` allows all tools.

#### FR-1304 `copilot-cli` call (M4)
- AC-1304.1 THE module SHALL call `copilot -p "Read <runDir>/prompt.md and follow the instructions in it." --add-dir <runDir> --output-format json --no-ask-user --max-ai-credits <n> --usage-output-file <runDir>/copilot-usage.json` (AC-1304.6, AC-1304.7, a short prompt, because the Windows command line has a length limit) with `--deny-tool shell --allow-tool write` for `read-only` runs and `--deny-tool shell --allow-tool write --allow-tool url` for `web-research` runs (the CLI refuses a denied shell tool and the read-only guard AC-606.6 checks file writes. The rules `shell`, `write` and `url` are the permission kinds of `copilot help permissions`) and `--allow-all-tools` for `edit-build` runs, `--model` when set, `--reasoning-effort <level>` when the input has an effort, and the environment variable `COPILOT_SKILLS_DIRS=<runDir>/skills` (the capability of the module is `skills: { dir: "skills" }`, the module sets the variable itself).
- AC-1304.2 THE module SHALL read the JSON lines output.
- AC-1304.3 WHEN the CLI exits with code 1 after a `result` event and its stderr says that the model returned an empty response, THE module SHALL report `completed`, because the work is done and the engine checks `result.json` itself (found with the real CLI 1.0.115, TC-2214).
- AC-1304.4 A tool that a rule of the CLI denied in a run without questions has no permission event. THE module SHALL read it from the event `tool.execution_complete` with `success` false and the text "denied due to the following rules: `<rule>`" (recorded with the CLI 1.0.122) and SHALL name the rule in the message of a `completed` outcome.
- AC-1304.5 A text of the CLI that says that the model "is not available" (recorded with the CLI 1.0.122, event `session.error`, exit code 1) SHALL give an `OrchError` of kind `permanent`, because only a change of the config helps.
- AC-1304.6 THE module SHALL report the cost of a run in USD (`costReport` true, D-12). It SHALL read `totalNanoAiu` of the file `<runDir>/copilot-usage.json` (the CLI writes it at the end of a run, also when the run ends with an error, checked with the CLI 1.0.125) and SHALL compute `costUsd` as `totalNanoAiu / 1e9 * 0.01`, because 1 AI credit is 0.01 USD (the billing documentation of GitHub). The cost SHALL be on the outcome, and in `details.costUsd` of a thrown error, as for `claude-code`. WHEN the file is missing, cannot be read, has no number, or has an `aiCreditsStatus` other than `complete`, THE module SHALL write one warning line to `agent.log`. It SHALL still report the number when there is one, because a lower sum is better than none. A file with no `aiCreditsStatus` and `totalNanoAiu` 0 (a run without a model call) is a cost of 0 and gives no warning.
- AC-1304.7 THE module SHALL pass `--max-ai-credits <n>` with `n = max(30, ceil(maxCostUsd * 100))`, because 30 is the smallest value that the CLI 1.0.125 accepts (a smaller value gives "Use at least 30 AI credits"). The behavior of the CLI when a run reaches the limit is not checked. Any non-zero exit code gives `crashed` or an error by the rules above.

#### FR-1305 Verify CLIs before M4
- AC-1305.1 BEFORE the code of `cursor-cli` and `copilot-cli`, task T-29 SHALL record the output of the installed CLI versions for one read-only and one edit run into `test/fixtures/<version>/`, and IF the flags or the output differ from this spec THEN the implementing agent SHALL stop and ask, and update this note.

#### FR-1306 Public runner
- AC-1306.1 `claude-code` SHALL export `createClaudeCodeRunner(options: { ctx: RunnerContext; command?: string; extraEnv?: Record<string, string>; extraArgs?: string[]; allowedTools?: Partial<Record<ToolProfile, string[]>>; authPatterns?: RegExp[]; transientPatterns?: RegExp[] }): AgentRunner` (`ctx` gives `exec`, `error` and `logger`), so another module can wrap it. The open source module SHALL have no code for any company gateway.

#### FR-1307 Common
- AC-1307.1 EACH module SHALL spawn only with the `env` given in `AgentRunInput` and the `exec` helper rules (FR-805), and SHALL NOT read `process.env` itself.
- AC-1307.3 Recorded fixtures SHALL be made under the human gate of T-14 or T-29 (two runs, at most 1 USD, D-26), and `scripts/scrub-fixture.ts` SHALL replace tokens, email addresses and home folder paths with placeholders before the commit. Until then, hand-written fixtures from the public docs are used.
- AC-1307.2 EACH module SHALL have contract tests with recorded output of each recorded CLI version, run through a fake binary (a Node.js script on `PATH` that prints the recorded lines and writes `result.json`).
- AC-1307.4 EACH module SHALL find a stall with the option `stallMs` of `ctx.exec` (AC-805.5, the value of `AgentRunInput.stallMs`) and SHALL report the outcome `stalled` WHEN `result.stalled` is true. It SHALL need no timer of its own.
- AC-1307.5 EACH module SHALL create `agent.log` empty at the start of the run and append each output line at once, so a person can read the log while the process runs and after it was stopped. A write error of the log SHALL be logged as a warning and SHALL NOT stop the run.
- AC-1307.6 `check()` of EACH module SHALL ask the installed CLI about each flag that `buildArgs` can write (also the flags of `extraArgs`) and SHALL put the flags that the CLI does not know into `warnings`, with the result still `ok`. The question SHALL start no model run and SHALL need no login: `claude -p <flag>` with an empty input gives "unknown option" for an unknown flag, `copilot <flag> --help` gives "unexpected argument", and for `agent` the module reads the list of flags in `agent --help`, because `agent --resume` opens a full-screen session. It SHALL NOT use the version number (AC-1302.2). A question that cannot run SHALL give no warning. Recorded with the CLIs of 2026-12-13: `claude` 2.1.x, `agent` 2026.12.10 and `copilot` 1.0.x.

#### FR-1308 Settings that follow changes of the CLI
The agent CLIs change often. These config keys let a user follow a change without a new version of the module (D-86). Each key is optional and has no value until the config sets it.
- AC-1308.1 EACH block SHALL have `extraArgs` (a list of text, added at the end of every call). `claudeCode.allowedTools` and `copilotCli.toolFlags` SHALL be objects with the keys `read-only`, `edit-build` and `web-research`, each a list that replaces the built-in tools or flags of that profile. A replaced tool list of a profile other than `edit-build` SHALL still get the path rule for `result.json`, so a run can always write its result. The key `cursorCli.extraArgs` is new. `cursor-cli` has no tool lists, because `--force` allows all tools.
- AC-1308.2 EACH block SHALL have `authPatterns` and `transientPatterns`, lists of regular expressions as text (each at most 200 characters and checked at the start of the program, matched without regard to case). A text of an error that matches `authPatterns` gives an `OrchError` of kind `permanent`, and one that matches `transientPatterns` gives kind `transient`. The patterns are added to the built-in rules and never remove one. The built-in rules stay in the code.
- AC-1308.3 `claudeCode.extraArgs` SHALL NOT hold `--bare` (D-11). The start stops with a config error.

Config blocks: `claudeCode` (`command` default `claude`, `authEnv` optional, `extraArgs[]`), `cursorCli` (`command` default `agent`), `copilotCli` (`command` default `copilot`). Files per module: `src/index.ts`, `src/runner.ts`, `src/args.ts` (pure argument builder), `src/stream.ts` (pure line parser), `test/fixtures/<cli version>/*.jsonl`.

Test seams: `buildArgs(input: AgentRunInput, cfg): string[]`, `parseStream(lines: string[]): StreamSummary`, and the runner with a fake binary.

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-1301 | AC-1301.1, AC-1301.2 | `read-only` input with model `m` and a resume ID | `buildArgs` | exact list of AC-1301.1 with the `Edit(//…/result.json)` rule for the Write tool, no `--bare` |
| TC-1302 | AC-1301.3 | the fixture `success.jsonl` (hand-written first with session ID `s-1`, cost 0.42 USD, 12 turns, later replaced by the recorded run with its own values in `expected.json`) | `parseStream` | the values of the fixture |
| TC-1303 | AC-1301.4 | init event without the skill `code-smells` | run with fake binary | `failed`, message names `code-smells` |
| TC-1304 | AC-1301.5 | recorded stream with a permission request | run | `waiting-for-input` |
| TC-1305 | AC-1301.6, AC-1301.7, AC-1303.3, AC-1304.4, AC-1304.5 | fake binary exits with an API 529 error line, one exits 1 without a result, and the recorded runs of the real CLIs (turn limit, budget limit, wrong key, wrong model, denied shell tool) | run | `transient` error, then `crashed`, and for each recorded run the outcome or error of its acceptance criterion |
| TC-1306 | AC-1302.1, AC-1302.2 | mode `service`, `authEnv` variable empty, and a new CLI version | `check()` | fails for the variable, and no warning for the version |
| TC-1307 | AC-1303.1, AC-1303.2 | no `agent` on `PATH`, `cursor-agent` present | run | `cursor-agent` used, no cost, skills listed in `prompt.md` |
| TC-1308 | AC-1304.1, AC-1304.2 | `edit-build` input | run with fake `copilot` | `COPILOT_SKILLS_DIRS` set, `--no-ask-user` present, JSON lines parsed |
| TC-1309 | AC-1306.1 | wrapper adds `extraEnv: {X: "1"}` | run | fake binary sees `X=1` |
| TC-1310 | AC-1307.1, AC-606.5, AC-1301.1, D-56 | `process.env` has `SECRET_X`, input env has not | run | fake binary does not see `SECRET_X`, args have `--setting-sources project --strict-mcp-config`. With `untrustedCheckout` true, cwd is `runDir` and args have `--add-dir <runDir> --add-dir <checkout>` |
| TC-1312 | AC-1307.3 | a fixture with a token, an email and `/Users/jdoe` | `scrub-fixture` | all three replaced by placeholders |
| TC-1313 | AC-1301.1, AC-604.5 | an input with model `sonnet[1m]` and effort `high`, one with an effort and no model, and one without effort | `buildArgs` | `--model sonnet[1m] --effort high` in this order, `--effort` without a model, and no `--effort` when the input has none. The capabilities list `low`, `medium`, `high`, `xhigh` and `max` |
| TC-1314 | AC-1304.1, AC-604.5 | an input with model `gpt-5` and effort `xhigh`, and one without effort | `buildArgs` | `--model gpt-5 --reasoning-effort xhigh`, and no `--reasoning-effort` without an effort. The capabilities list the seven levels of the CLI. `cursor-cli` has no `effortLevels` |
| TC-1315 | AC-1308.1 to AC-1308.3 | a config with `extraArgs`, `allowedTools` or `toolFlags`, `authPatterns` and `transientPatterns`, one with `--bare` in `claudeCode.extraArgs`, and one with a pattern that is no regular expression | config parse, `buildArgs`, run with fake binary | the keys reach the call and the outcome rules. `--bare` and a bad pattern stop the start |
| TC-1316 | AC-1307.6 | a fake CLI that does not know `--max-turns`, and one that knows all flags | `check()` | one warning that names `--max-turns` and `ok` true, and no warning for the second. The fake sees the calls `-p <flag>` (for `copilot` `<flag> --help`) and no call with a prompt |
| TC-1317 | AC-1304.7 | inputs with `maxCostUsd` 10, 1, 0.2 and 0.304 | `buildArgs` | `--max-ai-credits` 1000, 100, 30 and 31, and `--usage-output-file <runDir>/copilot-usage.json` |
| TC-1318 | AC-1304.6 | usage files: the recorded complete one (103068000 nano), the recorded error run (0 nano, no status), a `partial` one, a file with no number and no file | run with fake `copilot` | `costUsd` 0.00103068 and no warning, `costUsd` 0 and no warning, the sum and one warning, no `costUsd` and one warning, no `costUsd` and one warning. A thrown error has `details.costUsd`. `costReport` is true |
| TC-1311 | AC-1307.2, AC-1305.1 | each module | `describeAgentRunnerContract` with recorded fixtures | pass |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-1301 | TC-1301 to TC-1305, TC-1313 | T-14 |
| FR-1302 | TC-1306 | T-14 |
| FR-1303 | TC-1307 | T-30 |
| FR-1304 | TC-1308, TC-1314, TC-1317, TC-1318 | T-30 |
| FR-1305 | TC-1311 | T-29 |
| FR-1306 | TC-1309 | T-14 |
| FR-1308 | TC-1315 | T-14, T-30 |
| FR-1307 | TC-1310, TC-1311 (T-14, T-30), TC-1316 (T-14, T-30), TC-1312 (T-00, `scripts/scrub-fixture.ts`, which module tasks run with `npm run scrub-fixture -- <file>`) | T-00, T-14, T-29, T-30 |
