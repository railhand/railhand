---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# Agent modules: Specification

| Field | Value |
|---|---|
| Packages | `@railhand/claude-code` (M1, task T-14, local models M7, task T-56), `@railhand/cursor-cli` and `@railhand/copilot-cli` (M4, tasks T-29, T-30), `@railhand/pi` (M7, task T-57) |
| Port | `AgentRunner` |
| Index | [README](../README.md) |

## 1. Purpose

Each module starts one coding agent CLI as a subprocess (no SDK), follows the run contract and the sandbox of [agent-runs](../packages/core-engine/agent-runs.md), and reports its capabilities. The engine reads `result.json`, the module only runs the process and reads the stream.

| Module | Capabilities | Modes | Auth |
|---|---|---|---|
| `claude-code` | `webSearch`, `model`, `effortLevels` (`low`, `medium`, `high`, `xhigh`, `max`), `skills: { dir: ".claude/skills" }`, `costReport`, `localModelApis: [anthropic-messages]` | local, github-actions, service | The CLI's own login, or the variable named in `claudeCode.authEnv` (`ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN`), or `localModel` (FR-1309) |
| `cursor-cli` | `model` | local | The developer's own Cursor login, or an API key in the variable named in `cursorCli.authEnv` (AC-1303.23) |
| `copilot-cli` | `model`, `effortLevels` (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`), `skills: { dir: "skills" }`, `costReport` | local | The developer's own Copilot license |
| `pi` (M7) | `model`, `effortLevels` (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`), `skills: { dir: "skills" }`, `costReport`, `localModelApis: [openai-completions]` | local, github-actions, service | The user's own pi login (local mode), or the variable named in `pi.authEnv`, or `localModel` |

## 2. Requirements

#### FR-1301 `claude-code` call
- AC-1301.1 THE module SHALL call `claude -p --output-format stream-json --verbose --setting-sources project --strict-mcp-config --max-turns <n> --max-budget-usd <usd> --permission-mode dontAsk --allowedTools <list> --add-dir <runDir> --settings <runDir>/claude-settings.json`, where `claude-settings.json` is `{"disableAllHooks": true}` (D-29), with `--model <m>` when set, and `--effort <level>` when the input has an effort, and SHALL pass the prompt as the content of `prompt.md` on stdin. It SHALL NOT pass `--bare` (D-11). WHEN `AgentRunInput.untrustedCheckout` is true THE module SHALL set the process cwd to `<runDir>` and SHALL NOT pass the checkout in any argument, so no skill, agent, command, `.claude/settings.json` or `CLAUDE.md` of the checkout is loaded. The read tools reach the checkout with absolute paths (D-56, AC-603.4). AC-1301.23 changes two of these flags.
- AC-1301.2 THE allowed tools SHALL be: `read-only` gives `Read`, `Grep`, `Glob` and a path rule that allows Write of `<runDir>/result.json` only. `edit-build` gives `Read`, `Grep`, `Glob`, `Edit`, `Write`, `Bash`. `web-research` gives `Read`, `WebSearch`, `WebFetch` and the same result path rule. The path rule SHALL be `Edit(//<absolute path>)` (Claude Code gates the Write tool with Edit path rules, not `Write(path)`), checked by the unit tests. A Windows path `C:\a\b` becomes `//c/a/b`.
- AC-1301.3 THE module SHALL read stdout line by line through the `onLine` callback of `ctx.exec`, pass each line to `onOutput`, take `session_id` from the `system` `init` event, and take `total_cost_usd`, `num_turns` and `is_error` from the last `result` event.
- AC-1301.4 WHEN the `init` event does not list every skill name of the run THE outcome SHALL be `failed` with the message "skills not loaded: <names>".
- AC-1301.5 WHEN the stream shows a permission request or a question to the user THE outcome SHALL be `waiting-for-input`.
- AC-1301.6 AFTER the rules of AC-1301.4 and AC-1301.5, THE module SHALL map a stall to `stalled`, a time limit to `timeout` and a stop by the engine to `failed`. A `result` event without `is_error` and exit code 0 gives `completed`, and its message names the denied tools. An error `result` with status 429 or 5xx, a network problem (AC-1301.8) or a `transientPatterns` text gives an `OrchError` of kind `transient`. One with status 401 or 403, a built-in login text or an `authPatterns` text gives kind `permanent`. Any other error `result` gives `crashed` WHEN the exit code is not 0, else `failed`. A non-zero exit without an error `result` gives the same errors WHEN its last 3 stderr lines have such a network or login text, else `crashed`. Exit code 0 without a `result` event gives `failed`. A thrown error SHALL have `details.costUsd` and `details.turns` WHEN the stream has them.
- AC-1301.7 AN error `result` event of the CLI 2.1.331 has no `result` text. THE module SHALL read the text from its `errors` list and the HTTP status from the number `api_error_status`, so the message of a failed run says why it failed (for example "Reached maximum number of turns (1)"). Recorded with the real CLI on 2026-12-12: the turn limit (`error_max_turns`) and the budget limit (`error_max_budget_usd`) end with exit code 1 and give `crashed`, a wrong API key gives an error `result` with the subtype `success`, `is_error` true, the text "Invalid API key" and `api_error_status` 401, and exit code 1, which gives a `permanent` error (TC-1305). The three runs were recorded again with the CLI 2.1.358 on 2026-12-31 and gave the same results.
- AC-1301.8 WHEN the text of an error names a network problem, also WHEN the error has an HTTP status, THE module SHALL give an `OrchError` of kind `transient`, the same as for a status 429 or 5xx. The built-in texts are the error codes `ECONNREFUSED`, `ECONNRESET`, `ECONNABORTED`, `ENOTFOUND`, `EAI_AGAIN`, `ETIMEDOUT`, `EHOSTUNREACH`, `ENETUNREACH`, `EPIPE`, `UND_ERR_SOCKET`, `UND_ERR_CONNECT_TIMEOUT`, `UND_ERR_HEADERS_TIMEOUT`, `UND_ERR_BODY_TIMEOUT` and `UND_ERR_CLOSED`, and the phrases "connection refused", "unable to connect", "can't reach the api", "fetch failed", "socket hang up", "other side closed" and "request timed out", matched without regard to case. One rule serves a local run and a cloud run. For a local model a stopped, restarting or too slow server is a short problem like a 503, so the Team Lead waits and retries and no fix round is spent (AC-702.1, AC-702.4), and the cost rule of AC-1309.3 stays. Recorded with the real CLI 2.1.346 on 2026-12-15 against a closed port and against throwaway servers on `127.0.0.1`: the CLI retries 10 times with growing waits (about 3 minutes, one `api_retry` event each), then ends with exit code 1 and an error `result` with `is_error` true and `api_error_status` null. The texts are "API Error: Connection refused (ECONNREFUSED)" for a stopped server, "API Error: Connection dropped (ECONNRESET)" and "API Error: Connection to the API was lost (ECONNRESET)" for a closed socket, "API Error: Can't reach the API server (ENOTFOUND)" for an unknown host and "Request timed out." for a silent server. A server that answers 503, 504, 529 or 429 gives `api_error_status` with that number and the text "API Error: 503 ...", so AC-1301.6 already covers it.
- AC-1301.9 THE parser SHALL take the tokens from `usage` of the last `result` event: `inputTokens` from `input_tokens`, `outputTokens` from `output_tokens`, `cacheReadTokens` from `cache_read_input_tokens` and `cacheWriteTokens` from `cache_creation_input_tokens`. `usage` of the `result` event is the total of all turns (checked with the recorded run `edit-run.jsonl` of the CLI 2.1.322, where its input and cache numbers equal the sums of the assistant messages and its output number is the final one, while the output numbers of the streamed messages are partial). THE outcome SHALL have `usage` WHEN `input_tokens` and `output_tokens` are whole numbers of 0 or more. A cache number that is not such a number is left out. A `result` event without usable numbers gives no `usage` and not 0. A local run (AC-1309.3) has the tokens too. A thrown error (AC-1301.6) does not carry them.
- AC-1301.10 (AC-606.5, D-136) No run SHALL give the Bash tool an exported variable of a startup file of the user's shell, or a `git` or `gh` function or alias that replaces the wrapper of AC-606.3. THE module SHALL set `ZDOTDIR=/dev/null`, `SHLVL=1` and `CLAUDE_ENV_FILE=<package folder>/shell-setup.sh` in the environment of each run, cloud and local. These values replace the values of `AgentRunInput.env`, and `extraEnv` of the runner wins (FR-1306). The CLI puts the text of the file before each command of the Bash tool. THE file SHALL remove all aliases and the functions `git` and `gh`. Checked with the CLI 2.1.358 on 2026-12-31 with a temporary `HOME` and a local fake model server: without `SHELL` the CLI takes `zsh`, `zsh` reads `.zshenv` for each command, `bash` reads `~/.bashrc` for each command because stdin is a socket and `SHLVL` is not set, and the CLI itself reads `~/.zshrc` or `~/.bashrc` and copies their functions and aliases into the shell of the tool. The CLI still runs that file once, and its other functions stay. It sets `PATH` to its own value, so the wrapper folder stays first.
- AC-1301.23 (AC-606.15, D-143) WHEN the input has `loadUserSettings: true`, THE module SHALL pass `--setting-sources user,project` and SHALL NOT pass `--strict-mcp-config`, so the CLI loads the settings, plugins, skills, memory file and MCP servers of the user. The MCP servers of the checkout then follow the rules of the CLI and the settings of the user. The hooks stay off (`--settings`, D-29), and every other flag and variable stays.

#### FR-1302 `claude-code` modes and credentials
- AC-1302.1 WHILE the mode is `github-actions` or `service` THE module SHALL require `claudeCode.authEnv`, and `check()` SHALL fail WHEN the variable is empty.
- AC-1302.2 `check()` SHALL run `claude --version` and report the version. It SHALL NOT warn about a version and has no list of supported versions, because Claude Code updates often and a changed behavior is fixed in the code (owner decision of 2026-11-22). `check()` SHALL warn, with the result still `ok`, WHEN `authEnv` names a variable other than `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_AUTH_TOKEN`, except WHEN `ctx.localModel` is set without `roles`.

#### FR-1303 `cursor-cli` call (M4)
- AC-1303.1 THE module SHALL call `agent -p --output-format stream-json --force` (falling back to `cursor-agent` when `agent` is not found) with `--model` when set, in `cwd`, with the prompt on stdin. Before the first run THE module SHALL call `<command> --version`. WHEN the command is `agent` (the default) and it cannot start, THE module SHALL use `cursor-agent`. Another command has no fallback. A `--version` call with no answer in 20 seconds SHALL give kind `transient`, and a non-zero exit kind `permanent`.
- AC-1303.2 THE module SHALL report no cost (`costReport` false) and SHALL use the skill list of `prompt.md` (D-13). Read-only runs rely on the read-only guard (AC-606.6, D-31), because `--force` allows all tools.
- AC-1303.3 THE module SHALL keep the last three lines of stderr, without color codes, as the text of a failed run. The text "The provided API key is invalid" (recorded with the CLI 2026.12.10, exit code 1, nothing on stdout) SHALL give an `OrchError` of kind `permanent`, and so SHALL the text "Cannot use this model: <name>" of an unknown model.
- AC-1303.4 WHEN `AgentRunInput.untrustedCheckout` is true and the checkout has hooks, THE module SHALL throw an `OrchError` of kind `permanent` with `details.file`, and SHALL start no process, also no `--version` call (D-56). The checkout has hooks WHEN something is at `.cursor/hooks.json` (also a link, or a path that cannot be checked), or WHEN `.claude/settings.json` or `.claude/settings.local.json` has the key `hooks`, is not a regular file, or cannot be read or parsed. A checkout without hooks is reviewed. THE module does not check its rules, MCP servers or plugin settings (residual risk).
- AC-1303.5 THE module SHALL decide the outcome in this order, and the first rule that matches wins. A stall gives `stalled`, a time limit `timeout`, and a stop by the engine `failed`. A `result` event without `is_error` and exit code 0 gives `completed`. The text of an error `result`, or for a non-zero exit without an error `result` the stderr lines of AC-1303.3, is checked next. The text "Cannot use this model" gives kind `permanent`. Then a status 401 or 403, a login text or an `authPatterns` text gives kind `permanent`. Then a status 429 or 5xx, a rate limit text (`rate limit`, `too many requests`, `overloaded`, `temporarily unavailable`, `timed out`), a network text of AC-1301.8 or a `transientPatterns` text gives kind `transient`. A number is a status only WHEN the text names it as a status, for example `HTTP 503`. Any other error `result` gives `failed`, any other non-zero exit `crashed`, and exit code 0 without a `result` event `failed`. The module never reports `waiting-for-input`.
- AC-1303.6 (AC-606.5, D-136) THE module SHALL set `ZDOTDIR=/dev/null` and `CURSOR_LOGIN_SHELL=0` in the environment of each run. These values replace the values of `AgentRunInput.env`, and `extraEnv` of the runner wins. Read in the code of the CLI 2026.12.14 on 2026-12-31 (the CLI was not run): before the first command it starts the shell of the user once, as an interactive login shell, and gives its exports, functions and aliases to each command. It takes `zsh` when `SHELL` is not set and `zsh` is on `PATH`. With `CURSOR_LOGIN_SHELL=0` it leaves out `-l`, because a login shell of macOS or Debian changes `PATH` and the real `git` then comes before the wrapper. With `ZDOTDIR=/dev/null` `zsh` reads no startup file of the user. `bash`, which the CLI takes only without `zsh`, still reads `~/.bashrc`. A run with a private home (AC-1303.23, D-143) sets `ZDOTDIR` to that folder instead, which has no startup file of the user, and `bash` reads the `.bashrc` of that folder.
- AC-1303.23 (AC-606.5, AC-606.15, D-143) THE block `cursorCli` SHALL have the optional key `authEnv`, the name of an environment variable with a Cursor API key. The Cursor CLI has no flag that turns the settings of the user off and finds them below the home folder. The login of a person is also part of that folder, and on macOS of the keychain. THE module SHALL NOT link, copy or read the keychain, its folder or a login file of the user, and SHALL NOT call `security`. So how far a run without `loadUserSettings: true` is isolated depends on `authEnv`. A folder of the run is below `ctx.dataDir`, named from the run folder, and THE module SHALL remove it before and after the run.
  - WITH `authEnv`, the run has a private home folder: `HOME` (on Windows also `USERPROFILE`) and `ZDOTDIR` are this folder, and `CURSOR_CONFIG_DIR` and `CURSOR_DATA_DIR` are its folder `.cursor`. The path `.cursor/plugins` is an empty file, so the CLI cannot store the marketplace plugins of the account. THE module SHALL pass the value as `CURSOR_API_KEY` and SHALL set `AGENT_CLI_CREDENTIAL_STORE=file`, so the CLI keeps the login of the run in the private home. The files `.zshenv` and `.bashrc` of the private home export `HOME` of the input environment (on Windows also `USERPROFILE`), so a command of the agent finds the settings of build tools of the user. WHEN the variable is empty or not set, THE module SHALL throw an `OrchError` of kind `permanent` that names it, and `check()` SHALL fail.
  - WITHOUT `authEnv`, the run uses the stored login. The home folder stays, and only `CURSOR_CONFIG_DIR` and `CURSOR_DATA_DIR` are new empty folders of the run, so the settings, permission rules and MCP approvals of the user do not apply and no MCP server of the checkout has an approval. The rules, skills, hooks, plugins and MCP servers of the user still load, and `check()` SHALL warn about this with the result still `ok`.

  WHEN the input has `loadUserSettings: true`, THE module SHALL set none of these folders, and only the variables of AC-1303.6 and, WITH `authEnv`, `CURSOR_API_KEY`.

  Facts of the CLI 2026.12.29, seen on 2027-01-02 on macOS with runs of a small model and marker settings in a test home: a run with the stored login and new `CURSOR_CONFIG_DIR` and `CURSOR_DATA_DIR` loads the skills, plugins, user hooks and user MCP servers of the home folder, and starts these MCP servers without a question. With another home folder none of them loads, a shell command gets the home of the user from `.zshenv`, and an MCP server of the checkout does not start. The run with an API key, `AGENT_CLI_CREDENTIAL_STORE=file` and the private home was not run with the real CLI. Residual risk in both cases: the CLI reads the rule files (`.cursor/rules`, `AGENTS.md`, `CLAUDE.md`) of every folder above the working folder, so with a checkout below the home folder also `~/.cursor/rules` and the rule files of the home folder. Rules and hooks that the account or the team has on the server still apply.

#### FR-1304 `copilot-cli` call (M4)
- AC-1304.1 THE module SHALL call `copilot -p "Read <runDir>/prompt.md and follow the instructions in it." --add-dir <runDir> --output-format json --no-ask-user --max-ai-credits <n> --usage-output-file <runDir>/copilot-usage.json --disable-builtin-mcps --excluded-tools=lsp,task,run_dynamic_workflow,dynamic_workflows_manage,lexical_code_search,semantic_code_search,session_store_sql --sync-session=off` (AC-1304.6, AC-1304.7, AC-1304.8, a short prompt, because the Windows command line has a length limit), with `--no-custom-instructions` WHEN `untrustedCheckout` is true (AC-1304.10), and with `--deny-tool shell --allow-tool write` for `read-only` runs and `--deny-tool shell --allow-tool write --allow-tool url` for `web-research` runs (the CLI refuses a denied shell tool and the read-only guard AC-606.6 checks file writes. The rules `shell`, `write` and `url` are the permission kinds of `copilot help permissions`) and `--allow-all-tools` for `edit-build` runs, `--model` when set, `--reasoning-effort <level>` when the input has an effort, and the environment variable `COPILOT_SKILLS_DIRS=<runDir>/skills` (the capability of the module is `skills: { dir: "skills" }`, the module sets the variable itself).
- AC-1304.2 THE module SHALL read the JSON lines output.
- AC-1304.3 WHEN the CLI exits with code 1 after a `result` event and its stderr says that the model returned an empty response, THE module SHALL report `completed`, because the work is done and the engine checks `result.json` itself (found with the real CLI 1.0.115, TC-2214).
- AC-1304.4 A tool that a rule of the CLI denied in a run without questions has no permission event. THE module SHALL read it from the event `tool.execution_complete` with `success` false and the text "denied due to the following rules: `<rule>`" (recorded with the CLI 1.0.122) and SHALL name the rule in the message of a `completed` outcome.
- AC-1304.5 A text of the CLI that says that the model is not available, is not found, does not exist or is unknown ("is not available" was recorded with the CLI 1.0.122, event `session.error`, exit code 1) SHALL give an `OrchError` of kind `permanent`, because only a change of the config helps.
- AC-1304.6 THE module SHALL report the cost of a run in USD (`costReport` true, D-12). It SHALL read `totalNanoAiu` of the file `<runDir>/copilot-usage.json` (the CLI writes it at the end of a run, also when the run ends with an error, checked with the CLI 1.0.125) and SHALL compute `costUsd` as `totalNanoAiu / 1e9 * 0.01`, because 1 AI credit is 0.01 USD (the billing documentation of GitHub). The cost SHALL be on the outcome, and in `details.costUsd` of a thrown error, as for `claude-code`. WHEN the file is missing, cannot be read, has no number, or has an `aiCreditsStatus` other than `complete`, THE module SHALL write one warning line to `agent.log`. It SHALL still report the number when there is one, because a lower sum is better than none. A file with no `aiCreditsStatus` and `totalNanoAiu` 0 (a run without a model call) is a cost of 0 and gives no warning. THE module SHALL remove `<runDir>/copilot-usage.json` before the start and after each run, also after an error. So an old cost is not counted again, and the read-only guard (AC-606.6) passes. It SHALL read the file only WHEN it is a regular file. A file that is not regular, or a negative number, counts as no number.
- AC-1304.7 THE module SHALL pass `--max-ai-credits <n>` with `n = max(30, ceil(maxCostUsd * 100))`, because 30 is the smallest value that the CLI 1.0.125 accepts (a smaller value gives "Use at least 30 AI credits"). AC-1304.11 says what happens at the limit. AC-1304.13 gives the order of the outcome rules.
- AC-1304.8 (D-127) No run SHALL get a tool or a setting that can start a program of the checkout or of the user that the tool profile does not allow. THE excluded tools of AC-1304.1 are fixed, and `copilotCli.toolFlags` does not replace them: `lsp` starts the command of `.github/lsp.json` of the checkout, `task` and the two workflow tools start custom agents whose file can name `mcp-servers`, the two code search tools search GitHub with the sign-in of the user, and `session_store_sql` reads the past sessions of the user in the cloud, of every repository, with the same sign-in and without a permission, so injected text could copy them into a review comment (checked with the CLI 1.0.129 against a fake GitHub on 2026-12-31). The flag `--sync-session=off` of AC-1304.1 stops the CLI from copying the session history, with the code and the story, to the GitHub account, which it does by default. THE module SHALL set `COPILOT_ALLOW_ALL=false`, `COPILOT_DISABLE_LOGIN_SHELL_ENV=1` and `GITHUB_COPILOT_PROMPT_MODE_EXTENSIONS=false` over the values of the input environment, and SHALL never pass `--trust-folder`. The value `true` of the first one trusts the folder. Without the second one the CLI reads the login shell of the user for its shell tool, which brings back variables of the profile and puts the real `git` before the wrapper of AC-606.3. All of this was checked with the CLI 1.0.129.
- AC-1304.9 (AC-606.5, D-127) FOR each run THE module SHALL start the CLI with `COPILOT_HOME` set to a new folder below `ctx.dataDir`, named from the run folder. THE user folder is `COPILOT_HOME` of the input environment when it is set and not empty, else `~/.copilot`. THE module SHALL copy only the keys `loggedInUsers`, `lastLoggedInUser`, `authTokens` and `copilotTokens` of its `config.json` (the sign-in. `authTokens`, or `copilotTokens` of an older sign-in, holds a token only without a system keychain, and the CLI 1.0.129 reads both) and the keys `proxyUrl`, `proxyKerberosServicePrincipal`, `deniedUrls` and `autoUpdate` of its `settings.json` (they connect, restrict or keep the program and add no tool and no text for the agent). THE module SHALL add `connectors: false` to the `settings.json` of the run, also when the user has no file, because connectors are services of the account of the user that the CLI reaches with the sign-in. THE module SHALL write the files with mode 0600 in a folder with mode 0700, SHALL never change the user folder, and SHALL remove its folder after the run and before a new run of the same unit. A missing file is skipped, and a file that is not a JSON object (comment lines are allowed) is a warning. So the CLI loads no MCP servers, hooks, skills, agents, instructions, plugins, trusted folders, saved permissions, past sessions or connectors of the user.
- AC-1304.10 (D-56, D-127) WHEN `untrustedCheckout` is true or the run has no checkout (`cwd` equals `runDir`), THE module SHALL start the CLI in a new empty git repository below `ctx.dataDir`, because the CLI loads skills and agents of the working folder and, outside of a git repository, of each folder above it (for example `~/.agents/skills`). No argument SHALL name the checkout. FOR a run with a checkout THE module SHALL write `permissions-config.json` into the config folder, with `allowed_directories` holding the real path of the checkout for the location of the work folder, so the file tools can read it and nothing of it is loaded (the flag `--add-dir` would load its skills and agents). WHEN `git init` fails THE module SHALL throw an `OrchError` of kind `permanent` and start no process of the CLI. Every other run keeps the checkout as the working folder, and the CLI loads the instructions and skills of the checkout. The folder is not trusted, so the CLI runs no hooks, MCP servers or plugins of the checkout. AC-1304.23 changes this rule for a run with `loadUserSettings`.
- AC-1304.11 (D-128) WHEN the run reaches `--max-ai-credits`, the CLI 1.0.129 turns its tools off near the limit, sends the event `session.warning` with `warningType` `session_limits` and ends with exit code 0 (recorded on 2026-12-31). THE module SHALL read that event. IF `<runDir>/result.json` is a regular file (a link does not count, because the agent can write the run folder) THEN the outcome SHALL be `completed` with a message that names the limit, ELSE THE module SHALL throw an `OrchError` of kind `permanent` that names the limit, the text of the CLI and `agent.maxCostUsd`, with `details.costUsd`.
- AC-1304.23 (AC-606.15, D-143) WHEN the input has `loadUserSettings: true`, THE module SHALL NOT set `COPILOT_HOME` and SHALL make no folder of AC-1304.9 and AC-1304.10: the CLI uses the config folder of the user and the working folder of the input. The arguments and the other variables of AC-1304.8 stay. So the CLI also finds the trusted folders and saved permissions of the user.
- AC-1304.12 WHEN a run does not complete and a line of stderr, or the last `session.error`, says "Access denied by policy settings" or "access denied by Copilot policy", THE module SHALL throw an `OrchError` of kind `permanent` with that line, so the Team Lead blocks the story and does not try again. The CLI refuses an account like this without a Copilot license, by a rule of the organization, or behind a proxy that answers in place of GitHub. It explains the refusal in more lines than the module keeps, so THE module SHALL look at each line of stderr.
- AC-1304.13 THE module SHALL decide the outcome in this order, and the first rule that matches wins:
  1. A question to the user (`user_input.requested`) gives `waiting-for-input`, and the process is stopped.
  2. A stall gives `stalled`, but `waiting-for-input` WHEN a permission request has no answer (an exception to AC-1307.4).
  3. A time limit gives `timeout`, and a stop by the engine `failed`.
  4. The credit limit gives the result of AC-1304.11.
  5. Exit code 0 with a `result` event whose `exitCode` is 0 gives `completed` (AC-1304.4).
  6. The refusal of AC-1304.12.
  7. A permission request without an answer and without a `session.error` gives `waiting-for-input`.
  8. The last `session.error` gives kind `transient` (status 429 or 5xx, a rate limit, overload or network text, or a `transientPatterns` text), kind `permanent` (status 401 or 403, a login text, an `authPatterns` text or a model text of AC-1304.5), else `failed`.
  9. Without a `session.error`, the last three stderr lines are checked with the same text rules.
  10. AC-1304.3.
  11. A non-zero exit gives `crashed`, else `failed`.

#### FR-1305 Verify CLIs before M4
- AC-1305.1 BEFORE the code of `cursor-cli` and `copilot-cli`, task T-29 SHALL record the output of the installed CLI versions for one read-only and one edit run into `test/fixtures/<version>/`, and IF the flags or the output differ from this spec THEN the implementing agent SHALL stop and ask, and update this note.

#### FR-1306 Public runner
- AC-1306.1 `claude-code` SHALL export `createClaudeCodeRunner(options: { ctx: RunnerContext; command?: string; extraEnv?: Record<string, string>; extraArgs?: string[]; allowedTools?: Partial<Record<ToolProfile, string[]>>; authPatterns?: RegExp[]; transientPatterns?: RegExp[] }): AgentRunner` (`ctx` gives `exec`, `error`, `logger`, and optionally `mask` and `localModel`), so another module can wrap it. The open source module SHALL have no code for any company gateway.

#### FR-1307 Common
- AC-1307.1 EACH module SHALL spawn only with the `env` given in `AgentRunInput` and the `exec` helper rules (FR-805), and SHALL NOT read `process.env` itself.
- AC-1307.2 EACH module SHALL have contract tests with recorded output of each recorded CLI version, run through a fake binary (a Node.js script on `PATH` that prints the recorded lines and writes `result.json`). The folder of each version SHALL hold a success run, so the scripted run of the contract ends as `completed` (AC-901.6).
- AC-1307.3 Recorded fixtures SHALL be made under the human gate of T-14, T-29 or T-57 (two runs for T-14 and T-29, three runs for T-57, at most 1 USD of cloud cost, D-26), and `scripts/scrub-fixture.ts` SHALL replace tokens, email addresses and home folder paths with placeholders before the commit. Until then, hand-written fixtures from the public docs are used. The implementing agent writes the code and the hand-written fixtures, never runs a real agent, and lists the recording as a skipped step for Kiryl. FOR `pi` 1.10.0 the folder `packages/modules/pi/test/fixtures/1.10.0/` SHALL hold recordings scrubbed with `npm run scrub-fixture -- <file>`: `success-local.jsonl`, `success-cloud.jsonl`, `error-local.jsonl`, three `error-connection-*.jsonl` and `error-503-local.jsonl`.
- AC-1307.4 EACH module SHALL find a stall with the option `stallMs` of `ctx.exec` (AC-805.5, the value of `AgentRunInput.stallMs`) and SHALL report the outcome `stalled` WHEN `result.stalled` is true. It SHALL need no timer of its own. A module that sees the start and the end of each tool call in the output SHALL report it with `onToolState` of `AgentRunInput` and `stallPaused` of `ctx.exec` (AC-602.1). `pi` SHALL count a tool as running from `tool_execution_start` to `tool_execution_end` of the same `toolCallId`.
- AC-1307.5 EACH module SHALL create `agent.log` empty at the start of the run and append each output line at once, so a person can read the log while the process runs and after it was stopped. A write error of the log SHALL be logged as a warning and SHALL NOT stop the run. THE module SHALL mask each line with `ctx.mask` before it writes it (AC-804.3), because a stopped orchestrator never masks the file later. For `pi` see AC-1310.6.
- AC-1307.6 `check()` of EACH module SHALL ask the installed CLI about each flag that `buildArgs` can write (also the flags of `extraArgs`) and SHALL put the flags that the CLI does not know into `warnings`, with the result still `ok`. The question SHALL start no model run and SHALL need no login: `claude -p <flag>` with an empty input gives "unknown option" for an unknown flag, `copilot <flag> --help` gives "unexpected argument", and for `agent` the module reads the list of flags in `agent --help`, because `agent --resume` opens a full-screen session. It SHALL NOT use the version number (AC-1302.2). A question that cannot run SHALL give no warning. Recorded with the CLIs of 2026-12-13: `claude` 2.1.x, `agent` 2026.12.10 and `copilot` 1.0.x. For `pi` (M7) the module reads the list of flags in `pi --help`, as for `agent` (checked with `pi` 1.10.0).
- AC-1307.7 `scripts/record-agent-fixtures.ts` SHALL record one call of an agent CLI: it runs the CLI in a new scratch folder and writes its stdout and `version.txt` into the fixture folder. It SHALL scrub the output as AC-1307.3 says, replace the path of the scratch folder with `/work/checkout` and the random IDs with fixed fake ones, and cut the hook events and the MCP, plugin, memory and socket entries of the `init` event. It SHALL NOT start the run for a folder that holds another CLI version. A call of a real CLI stays under the human gate of AC-1307.3, and no test makes one.

#### FR-1308 Settings that follow changes of the CLI
The agent CLIs change often. These config keys let a user follow a change without a new version of the module (D-86). Each key is optional and has no value until the config sets it.
- AC-1308.1 EACH block SHALL have `extraArgs` (a list of text, added at the end of every call). `claudeCode.allowedTools` and `copilotCli.toolFlags` SHALL be objects with the keys `read-only`, `edit-build` and `web-research`, each a list that replaces the built-in tools or flags of that profile. A replaced tool list of a profile other than `edit-build` SHALL still get the path rule for `result.json`, so a run can always write its result. `cursor-cli` has no tool lists, because `--force` allows all tools.
- AC-1308.2 EACH block SHALL have `authPatterns` and `transientPatterns`, lists of regular expressions as text (each at most 200 characters and checked at the start of the program, matched without regard to case). A text of an error that matches `authPatterns` gives an `OrchError` of kind `permanent`, and one that matches `transientPatterns` gives kind `transient`. The patterns are added to the built-in rules and never remove one. The built-in rules stay in the code.
- AC-1308.3 `claudeCode.extraArgs` SHALL NOT hold `--bare` (D-11). The start stops with a config error.

#### FR-1309 `claude-code` with a local model (M7, task T-56)
- AC-1309.1 WHEN `input.localModel` is set, THE module SHALL start `claude` with the environment of the input, without `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN` (also WHEN they are listed in `agent.buildCredentials`. The names are matched without regard to case on every system, which is stricter than AC-608.2), and with these variables:
  - `ANTHROPIC_BASE_URL=<baseUrl>`
  - `ANTHROPIC_AUTH_TOKEN`: the value of `input.env[apiKeyEnv]` WHEN it is set and not empty, else `local`
  - `ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_OPUS_MODEL`, `ANTHROPIC_DEFAULT_SONNET_MODEL`, `ANTHROPIC_DEFAULT_HAIKU_MODEL` and `ANTHROPIC_SMALL_FAST_MODEL`: each set to `input.model`
  - `CLAUDE_CODE_MAX_CONTEXT_TOKENS` and `CLAUDE_CODE_AUTO_COMPACT_WINDOW`: each set to `String(contextWindow)`
  - `CLAUDE_CODE_USE_BEDROCK=0`, `CLAUDE_CODE_USE_VERTEX=0`, `CLAUDE_CODE_USE_FOUNDRY=0` and `CLAUDE_CODE_AUTO_MODE_SERVER=0`
- AC-1309.2 THE arguments SHALL be the arguments of AC-1301.1 with these changes:
  - no `--max-budget-usd <usd>`
  - `--disallowedTools WebSearch` directly after `--allowedTools <list>`
  - no `WebSearch` in the allowed tools of any profile, also in a list from `claudeCode.allowedTools`
  - `--model <input.model>`

  `--permission-mode dontAsk` SHALL stay.
- AC-1309.3 THE outcome SHALL have `costUsd: 0`, and a thrown error SHALL have `details.costUsd: 0`, also when the stream reports `total_cost_usd` over 0.
- AC-1309.4 WHEN `ctx.localModel` is set without `roles` and the input has no `localModel` or no `model`, or WHEN `input.localModel` is set and the input has no `model`, THE module SHALL throw an `OrchError` of kind `permanent` with "claude-code has a local model in its context, but the run has no local model target. The run is not started", and SHALL start no process. In mixed mode (D-101) a run without `input.localModel` is a cloud run.
- AC-1309.5 WHILE `ctx.localModel` is set without `roles`, `create` and `check()` SHALL NOT require `claudeCode.authEnv` in mode `service` (this replaces AC-1302.1 for this case). In mixed mode AC-1302.1 applies.
- AC-1309.6 THE module SHALL NOT start the program `splash`.

#### FR-1310 `pi` call (M7, task T-57)
- AC-1310.1 THE module SHALL call these arguments in this order:
  1. `pi --mode json -p --no-session --no-extensions --no-mcp --no-skills --no-prompt-templates --no-themes --no-context-files --no-approve --tools <list>`
  2. `--skill <runDir>/skills` WHEN the folder has at least one skill
  3. The part of AC-1311.2
  4. `--model <m>` WHEN the input has a model
  5. `--thinking <level>` WHEN the input has an effort
  6. `pi.extraArgs`

  AC-1311.23 leaves out four of the flags of item 1.

  The prompt SHALL be the content of `prompt.md` on stdin. The cwd SHALL be `input.cwd`, also for `untrustedCheckout`, because `--no-context-files` and `--no-approve` load nothing from the checkout.
- AC-1310.2 THE tools SHALL be:
  - `read-only`: `read,grep,find,ls,write`
  - `edit-build`: `read,grep,find,ls,edit,write,bash`, and `read,grep,find,ls,edit,write,bash,powershell` on `win32`
  - `web-research`: THE module SHALL throw an `OrchError` of kind `permanent` with "pi has no web search tool" and start no process
- AC-1310.3 `pi.extraArgs` SHALL NOT hold a flag that changes the isolation, the tools, the provider, the mode or the session of a run. The refused flags are `--approve`, `-a`, `--no-approve`, `-na`, `--extension`, `-e`, `--no-extensions`, `-ne`, `--no-mcp`, `--agent-dir`, `--api-key`, `--provider`, `--mode`, `--print`, `-p`, `--tools`, `-t`, `--exclude-tools`, `-xt`, `--no-tools`, `-nt`, `--no-builtin-tools`, `-nbt`, `--skill`, `--no-skills`, `-ns`, `--no-context-files`, `-nc`, `--continue`, `-c`, `--resume`, `-r`, `--session`, `--session-id`, `--session-dir`, `--no-session`, `--fork` and `--offline`. An entry SHALL be refused in each of these forms:
  - the flag itself, for example `--provider`
  - a long flag followed by `=` and a value, for example `--provider=openai`
  - one of the short flags `-a`, `-e`, `-t`, `-p`, `-c` or `-r` followed by more characters, for example `-efoo`

  The start SHALL stop with a config error that names the flag.
- AC-1310.4 THE module SHALL read stdout only through `onLine` of `ctx.exec`, which splits at `\n` only, and SHALL NOT use `readline`, because a JSON text can hold U+2028 or U+2029. A line that is not JSON SHALL go to `agent.log` and SHALL be ignored.
- AC-1310.5 THE module SHALL NOT read or write `~/.pi/agent/models.json`, SHALL NOT write a file outside `<runDir>`, and SHALL NOT start `splash`.
- AC-1310.6 THE module SHALL NOT write a stdout line of the type `message_update` or `tool_execution_update` to `agent.log`, because a later `message_end` or `tool_execution_end` line holds the full text. It SHALL still give each line to `onOutput` and to the stream parser (D-112).

#### FR-1311 `pi` modes, credentials and agent folder (M7, task T-57)
- AC-1311.1 WHEN `pi.authEnv` is set, `create` SHALL refuse a block without `pi.provider` in every mode, also in `local`, with a text that names `pi.provider`. WHILE the mode is `github-actions` or `service`, and `ctx.localModel` is not set or has `roles`, `create` SHALL refuse a block without `pi.authEnv` or without `pi.provider`, with a text that names the key. `check()` SHALL fail WHEN the variable of `authEnv` is empty.
- AC-1311.2 THE agent folder part of the arguments SHALL be:
  - with a local model: `--agent-dir <runDir>/pi-agent --offline --provider railhand-local`
  - with `authEnv` and no local model: `--agent-dir <runDir>/pi-agent --provider <pi.provider>`
  - with neither (local mode only): no `--agent-dir`, and `--provider <pi.provider>` WHEN it is set

  WHEN the call has `--agent-dir`, THE module SHALL remove `<runDir>/pi-agent` (a link itself, never its target) and create it new and empty with mode `0o700` before the process starts, and on POSIX it SHALL then call `chmod(0o700)`. An agent of an earlier try can write this path, so no link and no old file is used. On `win32` the mode is ignored.
- AC-1311.3 WHEN `authEnv` is set, there is no local model and `input.model` is empty, THE module SHALL throw an `OrchError` of kind `permanent` with "pi needs a model when pi.authEnv is set. Set agent.model or the model of the role", and start no process.
- AC-1311.4 `check()` SHALL run `pi --version` and report the version without a version warning (as AC-1302.2). It SHALL check the flags with the list of `pi --help` (AC-1307.6).
- AC-1311.23 (AC-606.15, D-143) WHEN the input has `loadUserSettings: true`, THE module SHALL NOT pass `--no-extensions`, `--no-mcp`, `--no-skills` and `--no-prompt-templates`. The other flags of AC-1310.1 stay, so no context file and no project resource of the checkout is loaded (D-91). The agent folder follows AC-1311.2: with `authEnv` or a local model the run uses its own folder, so nothing of `~/.pi/agent` is loaded.

#### FR-1312 `pi` with a local model (M7, task T-57)
- AC-1312.1 WHEN `input.localModel` is set, THE module SHALL write `<runDir>/pi-agent/models.json` with `ctx.fs.writeFileAtomic` before the process starts, with the content of the `models.json` example in the section "Design of `pi`" below. The file has mode `0o600`.
- AC-1312.2 `apiKey` SHALL be `$<apiKeyEnv>` WHEN `apiKeyEnv` is set, else `local`. THE file SHALL NOT hold a key value, and SHALL NOT hold an `apiKey` that starts with `!`.
- AC-1312.3 `input` SHALL be `["text", "image"]` WHEN `inputModalities` has `image`, else `["text"]`. `compat` SHALL be present only WHEN `laterSystem` is true. `id` SHALL be `input.model`, `contextWindow` SHALL be `contextWindow`, `maxTokens` SHALL be `maxOutputTokens`, and `baseUrl` SHALL be `<localModel.baseUrl>/v1`.
- AC-1312.4 THE module SHALL fail closed by the rules of AC-1309.4, with the module name `pi`.
- AC-1312.5 THE outcome of a local run SHALL have `costUsd: 0`, and a thrown error of a local run SHALL have `details.costUsd: 0`.

#### FR-1313 `pi` stream and outcome (M7, task T-57)
- AC-1313.1 THE parser SHALL take:
  - `sessionId` from `session.id`
  - `turns`: the number of `turn_end` events
  - `costUsd`: the sum of the numbers `message.usage.cost.total` of `message_end` events with `message.role` `assistant`
  - the last `stopReason` and `errorMessage` of such a message
  - `finalError` of an `auto_retry_end` event with `success: false`
  - whether `agent_end` arrived
  - `agent_settled.aborted`
- AC-1313.2 THE module SHALL map in this order, and the first rule that matches SHALL win:
  1. `timedOut` gives `timeout`.
  2. `stalled` gives `stalled` (AC-1307.4).
  3. An abort by the turn limit (AC-1314.1) gives `crashed` with the text of AC-1314.1.
  4. An abort by the cloud cost limit (AC-1314.2) gives `crashed` with the text of AC-1314.2.
  5. An abort from outside (the `signal` of `run`), or `agent_settled.aborted` with the value `true`, gives `crashed`.
  6. Exit code 0 with `agent_end` and at least one assistant `message_end`, where the last `stopReason` is neither `error` nor `aborted`, gives `completed`.
  7. Otherwise THE module takes the error text: `errorMessage`, else `finalError`, else the last 3 stderr lines.
     - A text that matches `\b(429|5\d\d)\b` or `pi.transientPatterns` gives an `OrchError` of kind `transient`. WHEN such a text starts with `429` or has `HTTP 429`, the error SHALL have `details.status: 429`, so all units of `pi` wait (AC-702.7).
     - A text that matches `\b(401|403)\b` or `pi.authPatterns` gives kind `permanent`.
     - Any other text gives `failed` when `agent_end` arrived, else `crashed`.

  THE module SHALL never report `waiting-for-input`.
- AC-1313.3 THE outcome SHALL have `sessionId`, `turns` and `costUsd`, and a thrown error SHALL have `details.costUsd`, as for `claude-code`.
- AC-1313.4 THE error text of the rule 7 of AC-1313.2 SHALL also give kind `transient` WHEN it names a network problem, with the same built-in texts as AC-1301.8, for a local run and for a cloud run. `pi` ends with exit code 0 and `agent_end` after its own 3 retries, so only the text decides. Recorded with `pi` 1.10.0 on 2026-12-15 against a closed port and against throwaway servers on `127.0.0.1`: "Connection error.: connect ECONNREFUSED 127.0.0.1:<port>" for a stopped server, "Connection error.: other side closed (UND_ERR_SOCKET)" and "terminated: other side closed (UND_ERR_SOCKET)" for a closed socket, "Connection error.: getaddrinfo ENOTFOUND <host>" for an unknown host, and "503: {...}" for a status 503 (already `transient` by the status rule). A wrong model name gives "404: ..." and stays `failed`.
- AC-1313.5 THE parser SHALL sum `input`, `output`, `cacheRead` and `cacheWrite` of `message.usage` of the `message_end` events with `message.role` `assistant`, as the cost of AC-1313.1. Each assistant message is one request to the model, so the numbers are not a running total (checked with the recorded run `success-cloud.jsonl` of `pi` 1.10.0: input 4, 2 and 2, output 95, 76 and 34), and the usage of `message_update` and `turn_end` events is NOT added. THE outcome SHALL have `usage` with `inputTokens`, `outputTokens`, `cacheReadTokens` and `cacheWriteTokens` WHEN at least one such message has whole numbers of 0 or more for `input` and `output`. A message without them is skipped, a cache number that is not such a number is left out, and a stream without any gives no `usage`. A local run (AC-1312.5) has the tokens and the cost 0. A thrown error does not carry them.

#### FR-1314 `pi` limits (M7, task T-57)
- AC-1314.1 WHEN a `turn_start` event arrives after `maxTurns` `turn_end` events, THE module SHALL abort the process tree and report `crashed` with "Reached maximum number of turns (<maxTurns>)". A run whose `agent_end` arrives after exactly `maxTurns` turns SHALL be `completed`.
- AC-1314.2 WHEN there is no local model and the cost sum is over `maxCostUsd`, THE module SHALL abort the process tree and report `crashed` with "Reached the cost limit of <maxCostUsd> USD". A local run SHALL have no cost limit.

#### FR-1315 `pi` config block (M7, task T-57)
- AC-1315.1 THE block `pi` SHALL have these keys:
  - `command` (default `pi`)
  - `provider` and `authEnv` (optional, but `provider` is required WHEN `authEnv` is set, AC-1311.1)
  - `extraArgs` (a list)
  - `tools` (optional): an object with the optional keys `read-only` and `edit-build`, each a list that replaces the built-in list of that profile. A missing key keeps the built-in list. A replaced `read-only` list without `write` gets `write`. The key `web-research` is refused.
  - `authPatterns` and `transientPatterns`, with the rules of AC-1308.2

## 3. Design

Config blocks: `claudeCode` (`command` default `claude`, `authEnv`, `extraArgs`, `allowedTools`, `authPatterns`, `transientPatterns`), `cursorCli` (`command` default `agent`, `authEnv`, `extraArgs`, `authPatterns`, `transientPatterns`), `copilotCli` (`command` default `copilot`, `extraArgs`, `toolFlags`, `authPatterns`, `transientPatterns`), `pi` (FR-1315, M7).

Files of each module: `src/index.ts`, `src/config.ts`, `src/runner.ts`, `src/args.ts` (pure argument builder), `src/stream.ts` (pure line parser), `src/outcome.ts` (pure outcome rules), `src/check.ts` and `src/flags.ts`. Also `src/local-model.ts` and `src/skills.ts` (claude-code), `src/command.ts` and `src/untrusted.ts` (cursor-cli), `src/isolation.ts` and `src/usage.ts` (copilot-cli), and `src/models-json.ts` (pi). Recorded fixtures are in `test/fixtures/<cli version>/`.

Test seams: `buildArgs(input: AgentRunInput, cfg): string[]`, `parseStream(lines: string[]): StreamSummary`, and the runner with a fake binary. For `claude-code` with a local model (M7) also `localModelEnv(input: AgentRunInput): Record<string, string>`. For `pi` (M7): `buildArgs(input: AgentRunInput, cfg: PiArgsConfig, platform: NodeJS.Platform): string[]`, `piModelsJson(target: LocalModelTarget, model: string): PiModelsFile`, `parseStream(lines: string[]): PiStreamSummary`, `decideOutcome(facts, rules)` and `createPiRunner(options: { ctx: RunnerContext; command?: string; ... }): AgentRunner`, with a fake `pi` (a Node.js script on `PATH`, `.cmd` on Windows).

### `claude-code` with a local model (M7, task T-56)

| File | Content |
|---|---|
| `src/local-model.ts` | `localModelEnv(input)` builds the environment of AC-1309.1 |
| `src/args.ts` | `buildArgs` follows AC-1309.2 WHEN `input.localModel` is set |
| `src/runner.ts` | the cost 0 of AC-1309.3 and the check of AC-1309.4 |
| `src/index.ts` | `localModelApis` and the `authEnv` rule of AC-1309.5 |
| `src/check.ts` | no `authEnv` warning WHILE `ctx.localModel` is set without `roles` |

### Design of `pi` (M7, task T-57)

The package is `packages/modules/pi/`. Manifest:

```json
"railhand": { "kind": "module", "id": "pi", "coreApi": 1, "modes": ["local", "github-actions", "service"],
  "configKeys": ["pi"], "provides": { "adapters": [{ "port": "AgentRunner", "id": "pi" }] } }
```

Content of `<runDir>/pi-agent/models.json` for a `splash` target with `apiKeyEnv: SPLASH_API_KEY`, `image` input and `laterSystem` true (AC-1312.1 to AC-1312.3):

```json
{ "providers": { "railhand-local": {
  "baseUrl": "http://127.0.0.1:8000/v1", "api": "openai-completions", "apiKey": "$SPLASH_API_KEY",
  "models": [ { "id": "local-model-1", "reasoning": true, "thinkingLevelMap": { "off": "none" },
    "input": ["text", "image"], "contextWindow": 40960, "maxTokens": 32768,
    "compat": { "supportsMidConvoSystemMessages": true } } ] } } }
```

Example call (read-only, local model):

```bash
pi --mode json -p --no-session --no-extensions --no-mcp --no-skills --no-prompt-templates --no-themes \
  --no-context-files --no-approve --tools read,grep,find,ls,write --skill /r/skills \
  --agent-dir /r/pi-agent --offline --provider railhand-local --model local-model-1 --thinking medium
```

Example config:

```yaml
pi:
  command: pi
  provider: anthropic           # cloud only
  authEnv: ANTHROPIC_API_KEY    # cloud only, required in github-actions and service without localModel
  extraArgs: []
  tools: { read-only: [read, grep, find, ls, write] }
  authPatterns: []
  transientPatterns: []
```

| File | Content |
|---|---|
| `src/index.ts` | the module provider |
| `src/config.ts` | the block of FR-1315 |
| `src/args.ts` | pure argument builder, FR-1310, AC-1311.2 |
| `src/models-json.ts` | pure, FR-1312 |
| `src/stream.ts` | pure line parser, AC-1313.1 |
| `src/outcome.ts` | pure, AC-1313.2, FR-1314 |
| `src/runner.ts` | the run |
| `src/check.ts` | AC-1311.1, AC-1311.4 |
| `src/flags.ts` | the flag check with `pi --help` (AC-1307.6) |
| `test/helpers/fake-cli.mjs`, `test/helpers/fake-pi.ts` | the fake `pi` |
| `test/fixtures/1.10.0/*.jsonl` | the scrubbed recordings of AC-1307.3 |
| `docs/` | the four pages of [documentation](documentation.md) section 3.4 |
| `README.md`, `AGENTS.md`, `LICENSE`, `package.json`, `tsconfig.json`, `tsconfig.build.json` | as in every package |

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-1301 | AC-1301.1, AC-1301.2 | `read-only` input with model `m` | `buildArgs` | exact list of AC-1301.1 with the `Edit(//…/result.json)` rule for the Write tool, no `--bare` |
| TC-1302 | AC-1301.3 | the fixture `success.jsonl` (hand-written first with session ID `s-1`, cost 0.42 USD, 12 turns, later replaced by the recorded run with its own values in `expected.json`) | `parseStream` | the values of the fixture |
| TC-1303 | AC-1301.4 | init event without the skill `code-smells` | run with fake binary | `failed`, message names `code-smells` |
| TC-1304 | AC-1301.5 | recorded stream with a permission request | run | `waiting-for-input` |
| TC-1305 | AC-1301.6, AC-1301.7, AC-1303.3, AC-1304.3, AC-1304.4, AC-1304.5 | fake binary exits with an API 529 error line, one exits 1 without a result, and the recorded runs of the real CLIs (turn limit, budget limit, wrong key, wrong model, denied shell tool) | run | `transient` error, then `crashed`, and for each recorded run the outcome or error of its acceptance criterion |
| TC-1306 | AC-1302.1, AC-1302.2 | mode `service`, `authEnv` variable empty, a new CLI version, and an `authEnv` name that `claude` does not read | `check()` | fails for the variable, no warning for the version, and a warning for the name |
| TC-1307 | AC-1303.1, AC-1303.2, AC-1303.5 | no `agent` on `PATH`, `cursor-agent` present. Also error results, stderr texts and exit codes | run | `cursor-agent` used, no cost, skills listed in `prompt.md`, and for each case the outcome or error of AC-1303.5 |
| TC-1308 | AC-1304.1, AC-1304.2, AC-1304.13 | `edit-build` input. Also questions, permission requests, errors, stalls and exit codes | run with fake `copilot` | `COPILOT_SKILLS_DIRS` set, `--no-ask-user` present, JSON lines parsed, and for each case the outcome or error of AC-1304.13 |
| TC-1309 | AC-1306.1 | wrapper adds `extraEnv: {X: "1"}` | run | fake binary sees `X=1` |
| TC-1310 | AC-1307.1, AC-606.5, AC-1301.1, D-56 | `process.env` has `SECRET_X`, input env has not | run | fake binary does not see `SECRET_X`, args have `--setting-sources project --strict-mcp-config`. With `untrustedCheckout` true, cwd is `runDir`, the only `--add-dir` is `<runDir>` and no argument names the checkout |
| TC-1311 | AC-1307.2, AC-1305.1 | each module | `describeAgentRunnerContract` with recorded fixtures | pass, and the scripted run of each version ends as `completed` |
| TC-1312 | AC-1307.3 | a fixture with a token, an email and `/Users/jdoe` | `scrub-fixture` | all three replaced by placeholders |
| TC-1313 | AC-1301.1, AC-604.5 | an input with model `sonnet[1m]` and effort `high`, one with an effort and no model, and one without effort | `buildArgs` | `--model sonnet[1m] --effort high` in this order, `--effort` without a model, and no `--effort` when the input has none. The capabilities list `low`, `medium`, `high`, `xhigh` and `max` |
| TC-1314 | AC-1304.1, AC-604.5 | an input with model `gpt-5` and effort `xhigh`, and one without effort | `buildArgs` | `--model gpt-5 --reasoning-effort xhigh`, and no `--reasoning-effort` without an effort. The capabilities list the seven levels of the CLI. `cursor-cli` has no `effortLevels` |
| TC-1315 | AC-1308.1 to AC-1308.3 | a config with `extraArgs`, `allowedTools` or `toolFlags`, `authPatterns` and `transientPatterns`, one with `--bare` in `claudeCode.extraArgs`, and one with a pattern that is no regular expression | config parse, `buildArgs`, run with fake binary | the keys reach the call and the outcome rules. `--bare` and a bad pattern stop the start |
| TC-1316 | AC-1307.6 | a fake CLI that does not know `--max-turns`, and one that knows all flags | `check()` | one warning that names `--max-turns` and `ok` true, and no warning for the second. The fake sees the calls `-p <flag>` (for `copilot` `<flag> --help`) and no call with a prompt |
| TC-1317 | AC-1304.7 | inputs with `maxCostUsd` 10, 1, 0.2 and 0.304 | `buildArgs` | `--max-ai-credits` 1000, 100, 30 and 31, and `--usage-output-file <runDir>/copilot-usage.json` |
| TC-1318 | AC-1304.6 | usage files: the recorded complete one (103068000 nano), the recorded error run (0 nano, no status), a `partial` one, a file with no number, no file, a link, a file of an earlier try and a run that ends in an error | run with fake `copilot` | `costUsd` 0.00103068 and no warning, `costUsd` 0 and no warning, the sum and one warning, no `costUsd` and one warning, no `costUsd` and one warning. A thrown error has `details.costUsd`. `costReport` is true. A file of an earlier try is not counted, and no usage file stays in the run folder |
| TC-1319 | AC-1309.1 | a `splash` target with `contextWindow` 40960, `model: local-model-1`, and an input env with `PATH`, `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN`. Then the same with `apiKeyEnv: SPLASH_API_KEY` and `SPLASH_API_KEY=k-123`. Then the names `anthropic_api_key` and `Claude_Code_OAuth_Token` | `localModelEnv` | the exact variables of AC-1309.1 with `ANTHROPIC_AUTH_TOKEN=local`, `PATH` kept, and no `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN`. Then `ANTHROPIC_AUTH_TOKEN=k-123`. The names in other case are dropped on every system |
| TC-1320 | AC-1309.2, AC-1309.6 | local inputs with `read-only` and `web-research`, and `claudeCode.allowedTools.web-research: [Read, WebSearch]` | `buildArgs`, and a run with fake `claude` | no `--max-budget-usd`, `--disallowedTools WebSearch` directly after `--allowedTools <list>`, no `WebSearch` in any list, and `--permission-mode dontAsk` and `--model local-model-1` present. The fake sees the command `claude` and no `splash` |
| TC-1321 | AC-1309.3 | fake `claude` reports `total_cost_usd` 0.42 in a local run, and a local run that throws | run | `costUsd` 0 on the outcome and `details.costUsd` 0 on the error. The capabilities have `localModelApis: [anthropic-messages]` |
| TC-1322 | AC-1309.4, AC-1309.5 | `ctx.localModel` set without `roles` and an input without a target. Mode `service` without `claudeCode.authEnv` and with `ctx.localModel` without `roles` | run, `create`, `check()` | a `permanent` error with the text of AC-1309.4, and the fake is not started. `create` passes, and `check()` reports no `authEnv` problem |
| TC-1323 | AC-1310.1, AC-1310.2, AC-1311.2 | a `read-only` input with `runDir` `/r`, no model, no effort, no skills, local mode and no auth. Then the same with a skills folder with one skill | `buildArgs` | the exact list of AC-1310.1 part 1 with `--tools read,grep,find,ls,write`, and nothing else. Then `--skill /r/skills` directly after it |
| TC-1324 | AC-1310.2, AC-1315.1 | `edit-build` on `linux` and on `win32`, `pi.tools.read-only: [read, ls]`, a `web-research` input, `pi.tools.web-research` in the config, and then a block without `tools` and a block with `tools: { read-only: [read] }` for an `edit-build` input | `buildArgs`, run, config parse | `read,grep,find,ls,edit,write,bash`, then the same with `,powershell`, then `read,ls,write`, then a `permanent` error with "pi has no web search tool" and no process, then a config error. Both last blocks pass the parse and give the built-in `edit-build` list |
| TC-1325 | AC-1310.3, AC-1315.1 | `pi.extraArgs` with each refused flag of AC-1310.3, with `--provider=openai`, `--session-dir=/tmp/x`, `-efoo`, `-tread` and `-pX`, then `pi.extraArgs: [--verbose]`, and `pi.authPatterns` with the pattern `(` | config parse | an error that names the flag for each refused entry, then no error, then an error for the pattern |
| TC-1326 | AC-1310.5, AC-1312.1 to AC-1312.3 | a `splash` target with `image`, `laterSystem` true and `apiKeyEnv: SPLASH_API_KEY`. Then an `openai-compatible` target with `[text]`, no key and `laterSystem` false. `HOME` is a temp folder | run with fake `pi` | `<runDir>/pi-agent/models.json` equals the example of the section "Design of `pi`". Then `apiKey` `local`, `input` `["text"]` and no `compat`. On POSIX `models.json` has mode 600. Nothing exists below `<HOME>/.pi`. No `apiKey` starts with `!` |
| TC-1327 | AC-1311.2, AC-1311.3 | a local target. `pi.authEnv` with `pi.provider: anthropic` and model `m`. No auth. `pi.authEnv` and an empty model. Then, on POSIX, a `<runDir>/pi-agent/` that exists already with mode 755, is a file, or is a link | `buildArgs`, run | `--agent-dir /r/pi-agent --offline --provider railhand-local`. Then `--agent-dir /r/pi-agent --provider anthropic`, the folder exists and is empty, and there is no `--offline`. Then no `--agent-dir`. Then a `permanent` error with the text of AC-1311.3 and no process. Then the folder is new and empty with mode 700 before the fake starts, and the target of the link does not change |
| TC-1328 | AC-1311.1, AC-1311.4 | mode `service` without `pi.authEnv`, mode `service` with `ctx.localModel` without `roles`, mode `local` with `pi.authEnv` and without `pi.provider`, an empty `authEnv` variable, and a new `pi` version | `create`, `check()` | refused with a text that names `pi.authEnv`, then passes, then refused with a text that names `pi.provider`, then `check()` fails, then no version warning |
| TC-1329 | AC-1313.1, AC-1310.4 | the recorded fixture `success-cloud.jsonl` (3 `turn_end` events, 3 assistant messages), one line whose JSON text holds U+2028, and one line `not json` | `parseStream`, run with fake `pi` | the session ID of the fixture, 3 turns and `costUsd` 0.0063922. The U+2028 line is one event. The bad line is in `agent.log` and is ignored |
| TC-1330 | AC-1307.4, AC-1313.2, AC-1313.3 | `errorMessage` "HTTP 429 rate limit", "401 Unauthorized", "tool failed" with `agent_end`, exit code 1 without `agent_end`, a stall, a timeout, a stall with `agent_settled.aborted: true`, exit code 0 with `agent_end` and `agent_settled.aborted: true`, an abort of the `signal` of `run`, and exit code 0 with `agent_end` but no assistant `message_end`. Also a tool that starts and stays silent, and a tool that ended before the silence | run with fake `pi` | `transient`, `permanent`, `failed`, `crashed`, `stalled`, `timeout`, `stalled`, `crashed`, `crashed` and `failed`. Each thrown error has `details.costUsd`. `timeout` while the tool runs, `stalled` after it ended |
| TC-1331 | AC-1314.1 | `maxTurns: 2` and a fake that sends a third `turn_start`. A fake with 2 turns and `agent_end` | run | the process tree is stopped at the third `turn_start`, and the outcome is `crashed` with "Reached maximum number of turns (2)". Then `completed` with 2 turns |
| TC-1332 | AC-1314.2, AC-1312.5, AC-1313.2 | cloud costs 0.03 and 0.03 with `maxCostUsd: 0.05`. The same events with a local target. A local run whose `errorMessage` is "HTTP 429 rate limit" after a cost of 0.02 | run | `crashed` with "Reached the cost limit of 0.05 USD" and `costUsd` 0.06. Then `completed` with `costUsd` 0. Then a `transient` error with `details.costUsd` 0 |
| TC-1333 | AC-1312.4 | `ctx.localModel` set without `roles` and an input without a target | run | a `permanent` error with the text of AC-1309.4 for the module name `pi`, and the fake is not started |
| TC-1334 | AC-1307.2, AC-1307.3, AC-1311.4 | the recorded `pi` 1.10.0 fixtures of AC-1307.3 (the contract runs both `success-*` files), and a fake `pi --help` without `--offline` | `describeAgentRunnerContract`, `check()` | pass. One warning that names `--offline`, and `ok` true |
| TC-1335 | AC-1301.9 | the recorded results of the CLI 2.1.331 (success and turn limit) and 2.1.322 (a run with two turns), the hand-written result with input and output only, results with `usage` missing, empty or with bad numbers, two result events, a local run, and a stream without usage | `parseStream` and a run with fake `claude` | `usage` has the four numbers of the result (the total of all turns), only two for the hand-written one, none for a result without usable numbers (the key is missing, not 0), the last result event wins, and the local run has the tokens |
| TC-1336 | AC-1313.5 | the three `pi` 1.10.0 fixtures, events with usage in `message_update`, `turn_end`, a user message and a tool result, messages with missing or bad numbers, a cloud run, a local run, a run that the module stops at the turn limit, and a run without usage numbers | `parseStream` and a run with fake `pi` | the sums `8`, `205`, `6637`, `1465` for the cloud fixture, `1560` and `14` for the local one, only the `message_end` events of an assistant counted, a bad message skipped, no `usage` key when no message has numbers, and the local run has the tokens and the cost 0 |
| TC-1341 | AC-1301.6, AC-1301.8, AC-1309.3 | the recorded error runs of the CLI 2.1.346 (closed port, closed socket, socket lost, unknown host, silent server, status 503), other network texts, and a plain error text, a status 429 and 504 and a wrong key | `parseStream`, `decideOutcome`, run with fake `claude` for a cloud and a local input | the network runs and the 503 are `transient` (local ones with `details.costUsd` 0), the plain text is `crashed`, 429 and 504 stay `transient`, the wrong key stays `permanent` |
| TC-1342 | AC-1313.2, AC-1313.4, AC-1312.5 | the recorded error runs of `pi` 1.10.0 (closed port, closed socket, socket lost, status 503), other network texts as `errorMessage`, `finalError` and last stderr line, the recorded wrong model run, a tool error and a 401 text | `decideOutcome`, run with fake `pi` for a cloud and a local input | the network runs and the 503 are `transient` (local ones with `details.costUsd` 0), the wrong model and the tool error are `failed`, the 401 is `permanent` |
| TC-1343 | AC-1309.4, AC-1309.5, AC-1311.1, AC-1312.4 | `claude-code` and `pi` with mixed-mode `ctx.localModel` (`roles: [developer]`), in `service` mode without `authEnv`, a cloud run without `input.localModel`, and a local run without `model` | `create`, `check()`, `run` | `service` mode still requires `authEnv` (`create` and `check()`), cloud run succeeds with real `costUsd`, local run without `model` still fails closed with `permanent` |
| TC-1344 | AC-1310.6 | a fake `pi` that prints update lines and end lines | run | `agent.log` has no update line, `onOutput` gets all lines, and the outcome is the same as for a run without update lines |
| TC-1345 | AC-1304.1, AC-1304.8, AC-606.5 | each tool profile with its built-in and with replaced flags, and an input env with `COPILOT_ALLOW_ALL=true`, `COPILOT_DISABLE_LOGIN_SHELL_ENV=0` and `GITHUB_COPILOT_PROMPT_MODE_EXTENSIONS=true` | `buildArgs`, run with fake `copilot` | every call has `--disable-builtin-mcps`, the excluded tools (also `session_store_sql`) and `--sync-session=off`, and no `--trust-folder`. The process sees `false`, `1` and `false` and a `COPILOT_HOME` below the data folder of the module, outside of the run folder and the checkout. The folder is gone after a good and a failed run, and a file that a killed run left is not seen by the next run |
| TC-1346 | AC-1304.9, AC-606.5 | a user folder with `config.json` (comment lines, the sign-in keys, `trustedFolders`, `installedPlugins`), `settings.json` with a proxy, denied URLs, `autoUpdate`, a model, hooks, allowed URLs and a sandbox setting, an MCP config, instructions and a skill. Then `COPILOT_HOME` in the input env, then an empty one. Then no files, and broken files | run with fake `copilot` | the config folder has only `config.json` with the sign-in keys and `settings.json` with the four keys of AC-1304.9 and `connectors: false`, also when the user file sets it to `true` (modes 0600 in 0700), and the user files do not change. The set `COPILOT_HOME` is the source, the empty one is not. No files give a folder with only `settings.json` and `connectors: false`, and each broken file gives one warning. A `config.json` with `copilotTokens` keeps it |
| TC-1347 | AC-1304.10, D-56 | a review request, a run without a checkout, a trusted checkout, and a `git` that fails | run with fake `copilot` | the first two start in a new empty git repository outside of the checkout and the run folder. The review request has `--no-custom-instructions`, no argument names the checkout, and `permissions-config.json` allows the real checkout path for the work folder. The trusted run has the checkout as working folder and no such file or flag. The broken `git` gives a `permanent` error and no `copilot` process |
| TC-1348 | AC-1304.11 | the recorded run of the CLI 1.0.129 that reached 30 AI credits, without and with `result.json`, with a link at `result.json` to a file (not on Windows), and a warning of another type | run with fake `copilot`, `parseStream` | a `permanent` error with "AI credit limit", "33.21/30 AI credits used" and `agent.maxCostUsd`, and `details.costUsd` 0.33211724. With the file the outcome is `completed` and names the limit, with the link it is the same error as without a file. Another warning is not the limit |
| TC-1349 | AC-1307.7 | a fake agent CLI that prints a hook event, an `init` event with MCP, plugin and memory entries, random IDs, a token and an email, then a fixture folder of another version, then a run with no stdout, and wrong arguments | `record-agent-fixtures` | the scrubbed file with fixed IDs and `/work/checkout`, `version.txt`, then no run and no file, then no file and the scrubbed stderr, then the usage text |
| TC-1350 | AC-1304.12 | the refusal of the CLI 1.0.129 on stderr with its explanation lines and exit code 1, the refusal as `session.error`, and the same stderr text in a run that completes | run with fake `copilot` | a `permanent` error with the text of the refusal for the first two, and `completed` for the third |
| TC-1351 | AC-1303.4 | review requests of checkouts with `.cursor/hooks.json`, a `hooks` key in a Claude settings file, a settings file that cannot be read or is a link, and settings without `hooks`. A run that is not a review, and a name in another letter case | run with fake `agent` | a `permanent` error with `details.file` and no process for hooks, else the run goes on |
| TC-1352 | AC-1307.5 | each module, a run that hangs, and a run where `agent.log` cannot be written | run | the lines are in `agent.log` while the process runs. A warning, and the run goes on |
| TC-1353 | AC-1301.10, AC-606.5, D-136 | an input env with other values of `ZDOTDIR`, `SHLVL` and `CLAUDE_ENV_FILE`, for a cloud run and a local run. A temporary `HOME` whose startup files export a variable, `git` and `gh` wrappers on `PATH`, and functions and an alias as the CLI copies them | run with fake `claude`, then real `bash` and `zsh` with the environment of the run (not on Windows, `zsh` only when installed) | the run has `/dev/null`, `1` and the file of the package. No shell reads the exported variable. After the text of the file, `git` and `gh` are the wrappers and no alias is left |
| TC-1354 | AC-1303.6, AC-606.5, D-136 | an input env with `ZDOTDIR` and `CURSOR_LOGIN_SHELL=1`. A temporary `HOME` whose `zsh` startup files export a variable and define `git` | run with fake `agent`, then real `zsh -ic` with the environment of the run (not on Windows, only when installed) | the run has `/dev/null` and `0`. The shell has no variable of the files, and `git` is the wrapper |
| TC-1360 | AC-1303.23, AC-606.5, D-143 | `cursorCli.authEnv` with a key, a temp home folder, an input env that names its `.cursor` as `CURSOR_CONFIG_DIR`, a leftover of a killed run, and a run that fails | run with fake `agent` | the home and the config folder are new folders of the module with no link, `.cursor/plugins` is a file, `CURSOR_API_KEY` and `AGENT_CLI_CREDENTIAL_STORE=file`, no leftover, the folder is removed and the home of the user is not written |
| TC-1361 | AC-1303.23, D-143 | no `authEnv` and a temp home folder | run with fake `agent` | `HOME` stays, `CURSOR_CONFIG_DIR` and `CURSOR_DATA_DIR` are a new empty folder that is removed after the run, `ZDOTDIR=/dev/null`, no API key and no file store |
| TC-1362 | AC-1303.23, D-143 | a private home for a user folder whose path has a quote, for `linux` and `win32`, and `zsh` and `bash` when installed (not on Windows) | the startup files are written, the shell starts as interactive | the files export `HOME` (on `win32` also `USERPROFILE`), and the shell has the home of the user |
| TC-1363 | AC-1303.23, AC-606.15 | `authEnv` with a key and an input with `loadUserSettings: true` | run with fake `agent` | `HOME` of the input, no `CURSOR_CONFIG_DIR` and `CURSOR_DATA_DIR`, `ZDOTDIR=/dev/null`, `CURSOR_API_KEY` |
| TC-1364 | AC-1301.23 | a `claude-code` input with `loadUserSettings: true` | `buildArgs` | `--setting-sources user,project`, no `--strict-mcp-config`, and `--settings` stays |
| TC-1365 | AC-1304.23 | a `copilot-cli` input with `loadUserSettings: true`, with a checkout and without one | run with fake `copilot` | no `COPILOT_HOME`, the working folder of the input, the tool rules of AC-1304.8 stay |
| TC-1366 | AC-1311.23 | a `pi` input with `loadUserSettings: true` | `buildArgs` | no `--no-extensions`, `--no-mcp`, `--no-skills` and `--no-prompt-templates`, the other flags stay |
| TC-1738 | AC-1303.23 | `cursorCli.authEnv` names an empty variable | run and `check()` | kind `permanent` that names the variable, no start of the CLI, and `check()` fails |
| TC-1739 | AC-1303.23, AC-606.5 | no `authEnv`, then `authEnv` with a key, then a value that is no variable name | `check()`, the schema | `ok` with one warning that names what still loads and `authEnv`, then `ok` with no warning, then a config error |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-1301 | TC-1301 to TC-1305, TC-1313 (T-14), TC-1335 (T-63), TC-1341 (T-64), TC-1353 (T-14), TC-1364 | T-14, T-63, T-64 |
| FR-1302 | TC-1306 | T-14 |
| FR-1303 | TC-1305, TC-1307, TC-1351, TC-1354, TC-1360 to TC-1363, TC-1738, TC-1739 | T-30 |
| FR-1304 | TC-1305, TC-1308, TC-1314, TC-1317, TC-1318, TC-1345 to TC-1348, TC-1350, TC-1365 | T-30 |
| FR-1305 | TC-1311 | T-29 |
| FR-1306 | TC-1309 | T-14 |
| FR-1307 | TC-1310, TC-1311 (T-14, T-30), TC-1316 (T-14, T-30), TC-1312 (T-00, `scripts/scrub-fixture.ts`, which module tasks run with `npm run scrub-fixture -- <file>`), TC-1349 (T-14, `scripts/record-agent-fixtures.ts`), TC-1352 (T-14, T-30, T-57) | T-00, T-14, T-29, T-30, T-57 |
| FR-1308 | TC-1315 | T-14, T-30 |
| FR-1309 | TC-1319 to TC-1322 (T-56), TC-1341 (T-64), TC-2221 (T-58), TC-1343 (T-74) | T-56, T-64, T-74 |
| FR-1310 | TC-1323 to TC-1326, TC-1329 (T-57), TC-1344 (T-85) | T-57, T-85 |
| FR-1311 | TC-1323, TC-1327, TC-1328, TC-1334 (T-57), TC-1343 (T-74), TC-1366 | T-57, T-74 |
| FR-1312 | TC-1326, TC-1332, TC-1333 (T-57), TC-2221 (T-58), TC-1343 (T-74) | T-57, T-74 |
| FR-1313 | TC-1329, TC-1330 (T-57), TC-1336 (T-63), TC-1342 (T-64) | T-57, T-63, T-64 |
| FR-1314 | TC-1331, TC-1332 | T-57 |
| FR-1315 | TC-1324, TC-1325 | T-57 |
