# claude-code: how it works

Use this page to learn how the module `claude-code` starts `claude`, how it reads the output, which files it uses and which limits and safety rules it keeps.

## Main flow

The engine owns the story and the run directory. The module only answers one call, `run`, on the `AgentRunner` port. This is the path of one run.

Figure: the steps of one run of the module, from the call of the engine to the result.

```mermaid
flowchart TB
  A[engine makes run directory with prompt.md and skills]:::core --> B[module lists skills and writes claude-settings.json]:::module
  B --> C[module builds the arguments and opens agent.log]:::module
  C --> D[claude runs, prompt on stdin]:::agent
  D --> E[module reads each output line]:::module
  E -->|skill missing, permission request or question| F[module stops the process]:::blocked
  E -->|process ends| G[module decides the outcome]:::module
  F --> G
  G -->|completed| H[engine reads result.json]:::done
  G -->|failed, crashed, timeout, stalled, waiting-for-input| I[Team Lead decides]:::blocked
  G -->|transient or permanent error| I
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: blue is the engine, green is the module, pink is the `claude` program, teal is a good result and red is a stop or a failure.

The module never decides what happens after a failure. The Team Lead of the engine does that. The module has no retry of its own.

## Functions

The module implements the `AgentRunner` port. It also has a start function and a check.

### Start and capabilities

The provider checks the mode at start. In `github-actions` and `service` mode, a missing `claudeCode.authEnv` stops the start with a permanent error. Then the module makes the runner and lists its capabilities. See [Overview](overview.md#ports-and-modes) for the table.

### Version and check

`version()` runs `claude --version` and reads the first number such as `2.1.331`. A failed call is a permanent error. `check()` is the function behind `railhand doctor`. It runs the same call and, in the server modes, it looks at the variable of `authEnv`. It has a time limit of 20 seconds, writes nothing and never warns about a version. See [Troubleshooting](troubleshooting.md#check-the-module).

### Run

`run` starts `claude` once. The prompt is the content of `prompt.md`, and it goes to stdin and not into an argument. The call looks like this:

```text
claude -p --output-format stream-json --verbose --setting-sources project --strict-mcp-config
  --max-turns <n> --max-budget-usd <usd> --permission-mode dontAsk --allowedTools <list>
  --add-dir <runDir> --settings <runDir>/claude-settings.json
  [--model <m>] [--effort <level>] [claudeCode.extraArgs]
```

| Part | Where the value comes from |
|---|---|
| `--max-turns` | `agent.maxTurns` |
| `--max-budget-usd` | `agent.maxCostUsd` |
| `--permission-mode dontAsk` | Fixed. A tool that is not allowed is denied at once. The program never waits for a person (D-11). |
| `--allowedTools` | One comma separated list. It depends on the run type, see the table below. |
| `--setting-sources project` | `user,project` with [`agent.loadUserSettings`](../../../core-engine/docs/guide/agent-settings.md) (AC-1301.23). Skills from `--add-dir` load only with the source `project` (D-56). |
| `--strict-mcp-config` | Left out only with [`agent.loadUserSettings`](../../../core-engine/docs/guide/agent-settings.md). What it does inside Claude Code is not checked here. |
| `--add-dir <runDir>` | Fixed. The run directory holds the prompt, the skills and `result.json`. |
| `--settings` | The file `claude-settings.json` of the run directory. It holds `{"disableAllHooks": true}` (D-29). |
| `--model` | The model of the role. The module leaves it out when it is empty. |
| `--effort` | The effort of the role (D-63). The module leaves it out when it is empty. |

The module never passes `--bare` (D-11). The config refuses it in `claudeCode.extraArgs`.

### The shell of the Bash tool

The run has your real `HOME`, so the shell of the Bash tool could read your shell startup files. It would then get the exported variables, also secrets, and a `git` function or alias of yours would replace the wrapper of railhand. The module sets three variables to stop this (AC-1301.10):

| Variable | Value | What it stops |
|---|---|---|
| `ZDOTDIR` | `/dev/null` | `zsh` reads no startup file of your user. Without it, `.zshenv` is read for each command. |
| `SHLVL` | `1` | `bash` does not read `~/.bashrc` for each command. Without it, `bash` does this because its standard input is a socket. |
| `CLAUDE_ENV_FILE` | `shell-setup.sh` of this package | `claude` reads `~/.zshrc` or `~/.bashrc` once and copies their functions and aliases into the shell of the tool. The text of this file runs before each command and removes all aliases and the functions `git` and `gh`. |

The module replaces a value of these variables that the repository profile or `agent.buildCredentials` gives. A wrapper module can change them with `extraEnv`. Your `~/.zshrc` or `~/.bashrc` still runs once at the start of a run, and its other functions stay in the shell of the tool. An agent with `Bash` can still read these files as files.

This was checked with `claude` 2.1.358 on macOS on 2026-12-31, with `zsh` and with `bash`, a temporary home folder and a local fake model server. Linux and Windows are not checked with the real program.

All flags of this call were checked against the installed program 2.1.331. The program accepts them. `--max-turns` works but is not in `claude --help`, so it is a hidden flag that can go away. The values of `--permission-mode` are `acceptEdits`, `auto`, `bypassPermissions`, `manual`, `dontAsk` and `plan`. The values of `--effort` are `low`, `medium`, `high`, `xhigh` and `max`. An unknown option gives exit code 1.

The tool list depends on the tool profile, which the engine takes from the prompt ID. The role file never sets it.

| Profile | Used for | Allowed tools |
|---|---|---|
| `read-only` | Most prompts, for example analysis, spec, plan and review. Also a prompt that the core does not know. | `Read`, `Grep`, `Glob` and `Edit(//<runDir>/result.json)` |
| `edit-build` | `implement-part`, `fix-gate`, `fix-findings`, `resolve-conflicts` and `handle-pr-comment` | `Read`, `Grep`, `Glob`, `Edit`, `Write` and `Bash` |
| `web-research` | `update-best-practices` | `Read`, `WebSearch`, `WebFetch` and `Edit(//<runDir>/result.json)` |

The rule `Edit(//<path>)` lets the agent write one file. Claude Code gates the Write tool with `Edit` path rules. On Windows, the path `C:\a\b` becomes `Edit(//c/a/b)`. The profile `edit-build` has `Bash` without a pattern, so the agent can run any shell command in the sandbox. A wrapper module can replace the lists with code. The config can do it too with `claudeCode.allowedTools`, which replaces the list of one profile. A replaced list of `read-only` or `web-research` still gets the rule for `result.json`. The read-only guard of the engine still applies.

A review request is special. The checkout holds the pull request of another person, so the engine sets `untrustedCheckout` (D-56). The module then runs `claude` with its working folder set to the run directory. It passes only `--add-dir <runDir>`. The CLI loads the skills, agents and commands of every added folder, so the checkout is never one. The settings and `CLAUDE.md` of the checkout are not loaded either. The agent can still read the files of the checkout with absolute paths, and `prompt.md` names the checkout. Other runs use the checkout as the working folder.

### Skills check

The engine puts each skill of a run in `<runDir>/.claude/skills/<name>/`. The module lists these folder names before it starts. The `system/init` event of the program lists the loaded skills. When one name is missing, the module stops the process at once. The outcome is `failed` with the message `skills not loaded: <names>`.

### Reading the stream

The module reads each stdout line as one JSON event. A line that is not JSON is counted and skipped. It uses these events:

| Event | What the module takes |
|---|---|
| `system` with `init` | The session ID and the list of skills. |
| `assistant` with the tool `AskUserQuestion` | The agent asks the user a question. |
| `control_request` with `can_use_tool` | The agent asks for permission to use a tool. |
| `result` | `is_error`, `subtype`, the text, `total_cost_usd`, `num_turns`, the session ID, the denied tools and `api_error_status`. The last `result` wins. |

An error `result` of the program 2.1.331 has no `result` text. The module then reads the text from the list `errors`. It also reads the HTTP status from the number `api_error_status`.

Each line also goes to `agent.log` and to the engine, so the engine sees that the run is alive. A permission request or a question stops the process at once, because nobody can answer it.

### Outcome

The module checks these rules in order. The first rule that fits decides.

| Case | Outcome | Message |
|---|---|---|
| A skill of the run is missing | `failed` | `skills not loaded: <names>` |
| A permission request or a question | `waiting-for-input` | `permission request for <tool>` or `the agent asked the user a question` |
| No output for `stallMs` while no tool runs | `stalled` | `no output for too long` |
| The time limit is over | `timeout` | `time limit reached` |
| The engine aborted the run | `failed` | `the run was stopped` |
| An error result, API status 429 or 5xx, a network text (for example `ECONNREFUSED`, `ECONNRESET`, `ENOTFOUND`, `fetch failed`, `request timed out`), or a text of `claudeCode.transientPatterns` | thrown error `transient` | `Claude Code API error <status>: <text>` |
| An error result with a login text, status 401 or 403, or a text of `claudeCode.authPatterns` | thrown error `permanent` | `Claude Code login or API key problem: <text>` |
| Any other error result, exit code not 0 | `crashed` | `claude exited with exit code <n>, <subtype>: <text>` |
| Any other error result, exit code 0 | `failed` | `<subtype>: <text>` |
| A result, exit code 0 | `completed` | Empty, or `tools denied by dontAsk: <tools>` |
| No error result and exit code not 0 | `crashed` | `claude exited with exit code <n>: <last stderr lines>` |
| Exit code 0 and no result | `failed` | `claude ended without a result event` |

The two limits end with exit code 1 and an error result, so both are `crashed`. This was recorded with the real program 2.1.331.

| Limit | Result subtype | `terminal_reason` | Text in `errors` |
|---|---|---|---|
| `agent.maxTurns` | `error_max_turns` | `max_turns` | `Reached maximum number of turns (1)` |
| `agent.maxCostUsd` | `error_max_budget_usd` | `budget_exhausted` | `Reached maximum budget ($0.0001)` |

The number in the text is the limit of that run. The result keeps the cost and the turns, so the outcome has them. A wrong API key in `ANTHROPIC_API_KEY` ends with exit code 1. The result has the subtype `success` but `is_error` is true. The text is `Invalid API key · Fix external API key`, `api_error_status` is 401 and the cost is 0. This is a `permanent` error. The built-in rules check the transient case first and the login case second. A login text is one of `invalid api key`, `please run /login`, `authentication_error`, `oauth token has expired`, `not logged in`, `API Error: 401` and `API Error: 403`. The text `403` alone is not a login problem.

An outcome has the session ID, the cost in USD and the number of turns when the stream has them. It also has the tokens (`usage` of the last `result` event, the total of all turns) when the stream has them. A thrown error cannot carry an outcome. So the module puts `costUsd` and `turns` in `error.details`, and the engine copies them (D-12).

## Files and data

The module writes two files in the run directory. It reads two things there. It does not use its `dataDir`, and it keeps no state between two runs.

| Item | Written by | Meaning |
|---|---|---|
| `prompt.md` | engine | The module reads it and sends it on stdin. |
| `.claude/skills/<name>/` | engine | The module only lists the folder names. |
| `claude-settings.json` | module | `{"disableAllHooks": true}`. The module writes it at the start of each run. |
| `agent.log` | module | Created empty at the start. The module appends each stdout and stderr line at once. |
| `result.json` | the agent | The module never reads it. The engine reads it and checks it. |

A write error of `agent.log` is a warning and does not stop the run. A run that is killed keeps the lines that were written. The module hides secrets in each line before it writes the line. So a killed orchestrator leaves no plain token in the file. After the run, the engine hides secrets in the whole file again, also a secret of more than one line. The path of the file is in `outcome.logFile`.

The run directory is `<workDir>/stories/<KEY>/logs/agents/<unit id>/`. The checkout is outside it. An `edit-build` run changes files in the checkout. The engine commits and pushes them, not the module.

The module gets its environment from the engine and reads no other variable. The engine builds the environment from a short list. The module adds only the variables of [The shell of the Bash tool](#the-shell-of-the-bash-tool), the variables of a local model and the variables of a wrapper module in code.

## Limits and safety

### Limits and cost

- A run has four limits: `agent.maxTurns`, `agent.maxCostUsd`, `agent.timeoutMinutes` and `agent.stallMinutes`. Their defaults are 80, 10, 90 and 10.
- The module has the capability `costReport`, so `limits.maxStoryCostUsd` counts the cost of each run. This also holds for a run that ends in an error.
- The budget limit was recorded with the real program. A run with `--max-budget-usd 0.0001` ended with exit code 1 and the text `Reached maximum budget ($0.0001)`. The cost of the run was 0.0018 USD, which is above the limit, so the stop is not exact. The cost of a story is still checked by `limits.maxStoryCostUsd`.
- The module has no retry. A `transient` error makes the Team Lead wait and retry, up to `teamLead.maxTransientRetries` times, which is 10 by default. A `permanent` error blocks the story. The outcome `waiting-for-input` also blocks it.

### Safety rules

- The module never passes `--bare`. It always passes `--permission-mode dontAsk` and an explicit `--allowedTools` list.
- Claude Code hooks are off, because `claude-settings.json` has `disableAllHooks`.
- The module never answers a question or a permission request. It stops the process.
- The module spawns `claude` only through the `exec` helper with an argument list. It uses no shell and no `process.env`.
- The agent never sees your whole environment. The engine gives it a short list, and a name that starts with `RAILHAND_` never reaches it.
- The shell of the Bash tool gets no variable of your shell startup files, and their `git` and `gh` functions and aliases are removed. See [The shell of the Bash tool](#the-shell-of-the-bash-tool).
- A review request does not load settings or rules of the checkout.
- The engine puts wrappers for `git` and `gh` first on the `PATH`. An agent with `Bash` can still call the real `git` by its absolute path. This is a known risk that the spec accepts (D-29). The agent has no push credentials.
- `claudeCode.extraArgs` is added without a check, except that `--bare` stops the start. A wrong argument can weaken these rules.
- A config that replaces a tool list with `claudeCode.allowedTools` can make a run weaker or stronger. The engine read-only guard still applies.
- The error texts that you add with `claudeCode.authPatterns` and `claudeCode.transientPatterns` never remove a built-in rule.

### What was checked

The recorded files come from Claude Code 2.1.322 and from 2.1.331. The newest ones were recorded on 2026-12-12 in small runs with the cheapest model. The `init` and hook events were cut and the paths were scrubbed. They hold a good run, the turn limit, the budget limit and a wrong API key. The folder 2.1.346 holds error runs of 2026-12-15 against a stopped or failing local server on `127.0.0.1`. Older files for other error cases are written by hand. These facts are not checked: a real 429 or 5xx answer of the cloud API, and an edit run with real tools in 2.1.331. The program updates itself often, so the versions change.

## Next steps

- [Troubleshooting](troubleshooting.md)
- [Configuration](configuration.md)
- [Agent runs in the engine](../../../core-engine/docs/internals/agent-runs.md)
