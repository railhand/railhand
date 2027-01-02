# cursor-cli: how it works

Read this page to learn what the module `cursor-cli` does in one run and which files it writes. After it, you know how the module maps the output of the Cursor CLI to a result, and which facts were checked.

## Main flow

The module has no loop and no timer. The engine calls it once for each agent run. The module starts the CLI, reads the output until the process ends and gives one result back.

Figure: the path of one agent run through the module `cursor-cli`.

```mermaid
flowchart TB
  A[engine calls run]:::core --> B[read prompt.md]:::module
  A -->|review request, the checkout has hooks| X
  B --> C[find the program with --version]:::module
  C -->|not found or exit code not 0| X[error of kind permanent]:::blocked
  C --> D[start agent -p in the checkout]:::agent
  D --> E[each line goes to agent.log and the parser]:::data
  E --> F[process ends, stalls, times out or is stopped]:::module
  F --> G[decideOutcome]:::module
  G -->|result event and exit code 0| H[completed with session ID]:::done
  G -->|login, rate limit or 5xx text| I[error of kind permanent or transient]:::blocked
  G -->|other cases| J[failed, crashed, stalled or timeout]:::blocked
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: blue is the engine, green is the module, pink is the Cursor CLI run, yellow is a file, red is an error or a stop and teal is success.

1. The engine gives the module the run directory, the prompt file, the checkout folder, the model, the time limits and a short environment.
2. For a review request, the module first checks the checkout for hooks. With hooks, it stops here with an error of kind `permanent`. See [Limits and safety](#limits-and-safety).
3. The module reads `prompt.md` and finds the program. See [Functions](#functions).
4. The module starts the CLI in the checkout. It sends the prompt on standard input.
5. Each line of output goes to `agent.log`, to the engine and to the parser.
6. When the process ends, the module maps the facts to a result. The engine then reads `result.json` that the agent wrote, and runs its own checks.

## Functions

The module has no commands and no notifier. It has one adapter with two methods and one check.

### Find the program

Before the first run, the module runs `<command> --version` with a time limit of 20 seconds. When the command is the default `agent` and it cannot start, the module runs `cursor-agent --version`. The name that works is kept for the next runs. A command that you set in `cursorCli.command` has no fallback. A `--version` that ends with an exit code other than 0 gives an error of kind `permanent`. A call that does not answer within 20 seconds gives an error of kind `transient`.

The method `version()` does the same and returns the version text, for example `2026.12.10-878bda3`. It takes the first group that looks like a date version or a number version. When the text has none, the whole text is the version.

### Start one run

The method `run(input, signal)` calls the program with this argument list. The prompt is not in the list.

| Argument | When |
|---|---|
| `-p` | always, for non-interactive output |
| `--output-format stream-json` | always, one JSON object for each line |
| `--force` | always, allows all tools and commands |
| `--model <model>` | when the model is not empty |
| `cursorCli.extraArgs` | at the end, when the config sets it |

The CLI accepts all these flags (checked with `agent` 2026.12.10). An unknown option gives exit code 1.
The module starts the process with the checkout as the working folder. It sends the content of `prompt.md` on standard input. It gives the process the environment that the engine built, with the variables of [Isolation of a run](#isolation-of-a-run). It passes `timeoutMs` and `stallMs` to the `exec` helper of the engine, and that helper stops the process when a limit is reached. The module has no timer of its own.

### Isolation of a run

The Cursor CLI has no flag that turns your own settings off. It finds them below your home folder. Your login is part of that folder too, and on macOS part of the keychain. The module never links, copies or reads the keychain or a login file, and it never calls `security`. So how far a run is isolated depends on the login (AC-1303.23, D-143). The folder of a run is below `<workDir>/modules/cursor-cli/runs/`, and the module removes it after the run.

| What | With `cursorCli.authEnv` (API key) | With your stored login (default) |
|---|---|---|
| Your settings and permission rules of the CLI, your approvals of MCP servers | not loaded | not loaded |
| MCP servers of the checkout | no approval, so none starts | no approval, so none starts |
| Your rules, skills, agents, hooks and MCP servers (`~/.cursor`, `~/.claude`, `~/.agents` and others) | not loaded | **loaded**. Your MCP servers start without a question |
| Your installed plugins, and a plugin that `.claude` of the checkout turns on with `enabledPlugins` | not loaded | **loaded** |
| The marketplace plugins of your Cursor account | blocked, `.cursor/plugins` of the run is an empty file | **loaded** |

With `cursorCli.authEnv` the home folder of the CLI is a new folder (on Windows also `USERPROFILE`). The module passes the key as `CURSOR_API_KEY` and sets `AGENT_CLI_CREDENTIAL_STORE=file`, so the CLI keeps the login of the run in that folder and not in the keychain. The files `.zshenv` and `.bashrc` of the folder give a command of the agent your `HOME` again, so a build finds its own settings.

With your stored login the home folder stays. The module sets `CURSOR_CONFIG_DIR` and `CURSOR_DATA_DIR` to new empty folders. `railhand doctor` warns about what still loads.

What reaches a run in both cases:

- **Rule files of folders above the checkout.** The CLI reads `.cursor/rules`, `AGENTS.md` and `CLAUDE.md` of every folder above its working folder, and no setting stops this. With a checkout below your home folder, this includes `~/.cursor/rules` and the rule files of your home folder. To avoid it, set `workDir` and `repositories.roots` to folders outside your home folder.
- **Settings on the server.** Rules and hooks that your Cursor account or your team keeps on the server still apply.

Other effects:

- Your default model of the CLI does not apply. Set `agent.model`.
- With an API key, the CLI can start a tool with `npx` (seen: a TypeScript language server). It then does not read your `~/.npmrc` and is downloaded again in each run.
- With an API key on Windows, a PowerShell command of the agent sees the private profile folder. A build that reads a file of your profile, for example `.npmrc`, then needs `agent.buildCredentials` or the `env` of the repository profile.

With [`agent.loadUserSettings`](../../../core-engine/docs/guide/agent-settings.md) the run keeps your home folder and your CLI settings, and only the variables against your shell startup files are set. A review request is always isolated as far as this table says.

### Read the stream

The module reads each line of standard output as JSON. A line that is not a JSON object is counted and skipped. The parser uses three event types and ignores all others.

| Event | What the module takes |
|---|---|
| `system` with subtype `init` | `session_id` and `model` |
| `tool_call` with subtype `started` | A count of tool calls |
| `result` | `subtype`, `is_error`, the text `result` and `session_id` |

The session ID of the `init` event wins over the one of the `result` event. A later `result` event replaces an earlier one. The module reads the model and the tool count, but it does not report them. Only the session ID goes to the engine, for the log. No run continues a session.

### Choose the outcome

The function `decideOutcome` checks the facts of the finished process in this order. The first rule that fits wins.

| Fact | Result |
|---|---|
| `exec` stopped the process because it wrote nothing for too long and no tool ran | outcome `stalled`, message `no output for too long` |
| the time limit was reached | outcome `timeout`, message `time limit reached` |
| the signal of the engine was aborted | outcome `failed`, message `the run was stopped` |
| a `result` event with `is_error` and the text `Cannot use this model` | error of kind `permanent`, message `Cursor CLI model problem: ...` |
| a `result` event with `is_error` and a login text, a text of `cursorCli.authPatterns` or status 401 or 403 | error of kind `permanent`, message `Cursor CLI login problem: ...` |
| a `result` event with `is_error` and a rate limit text, a network text (for example `ECONNREFUSED` or `fetch failed`), a text of `cursorCli.transientPatterns` or status 429 or 5xx | error of kind `transient`, message `Cursor CLI service error: ...` |
| a `result` event with `is_error` and another text | outcome `failed`, message `<subtype>: <text>` |
| a `result` event and exit code 0 | outcome `completed` |
| a non-zero exit code and one of the texts or statuses above in the last three lines of stderr | error of kind `permanent` or `transient` |
| a non-zero exit code and other stderr lines | outcome `crashed`, message `the Cursor CLI exited with exit code N: <last lines>` |
| exit code 0 and no `result` event | outcome `failed`, message `the Cursor CLI ended without a result event` |

A number counts as an HTTP status only when the text names it as one, for example `status code 429`, `HTTP 503` or `API Error: 502`. So `line 512` is not a status. The texts of the messages are cut to 300 characters. An outcome has no cost and no turn count, because the CLI reports none.

The module keeps the last three lines of stderr, without color codes, and joins them with a space. The CLI writes some messages over two lines. These two cases were recorded with the real CLI 2026.12.10. Both end with exit code 1 and write nothing to stdout.

| Case | Stderr of the CLI | Result of the module |
|---|---|---|
| A wrong `--api-key` | A yellow warning `The provided API key is invalid.` and the line `Please check you have the right key, create a new one, or authenticate without it.` | error of kind `permanent`, login problem |
| A wrong `--model` | `Cannot use this model: <name>. Available models: ...` | error of kind `permanent`, model problem |

The order of the checks is the model text, then the login text, then the transient text. The module gives the config patterns the same rank as the built-in texts of their kind.

### Check the module

The check of `railhand doctor` runs `--version` with the same rules as above. It reports the version and the program that it found. It never warns about a version and has no list of supported versions. It does not check the login, because that needs a real model call. See [Troubleshooting](troubleshooting.md#check-the-module).

## Files and data

The module writes `agent.log` and the folder of the run. It reads the prompt and, for a review request, the settings files of the checkout. It keeps no data between runs.

| Path | Written by | What it is |
|---|---|---|
| `<run directory>/prompt.md` | Engine | The prompt, with the list of skills. The module reads it and sends it unchanged. |
| `<run directory>/agent.log` | Module | Each line that the CLI wrote to standard output and standard error. |
| `<run directory>/result.json` | The agent | The answer of the agent. The engine reads and checks it. The module does not touch it. |
| `<workDir>/modules/cursor-cli/runs/<id>/` | Module | The settings and data folder, or the private home, of one run. It is removed after the run. When the orchestrator is killed, it stays until the same unit runs again. |
| `<checkout>/.claude/settings.json`, `settings.local.json` | The repository | Read only for a review request, to find hooks. |

The run directory of a story is below `<workDir>/stories/<KEY>/logs/agents/`. The default `workDir` is `~/.railhand/work`. See the [troubleshooting page of the guide](../../../core-engine/docs/guide/troubleshooting.md#where-are-the-logs).

The module creates `agent.log` empty at the start of a run. It appends each line at once, so a run that is stopped keeps its log. A write error of the log gives a warning and does not stop the run. The module hides secrets in each line before it writes the line. So a killed orchestrator leaves no plain token in the file. After the run, the engine hides secrets in the whole file again, also a secret of more than one line.

## Limits and safety

- **All tools are allowed.** `--force` lets the CLI run any command and change any file without a question. The profile of the run cannot limit the agent. Use a test repository first.
- **The engine guards read-only runs.** After a run with the profile `read-only` or `web-research`, the engine checks the checkout and the run directory. It reverts a change, deletes a new file and fails the run. Only `result.json` and files that end in `.log` or `.jsonl` may be new. A read-only run does not start when the checkout has uncommitted changes.
- **No cost, no turns.** The CLI has no flag for a budget or for turns, so `agent.maxCostUsd` and `agent.maxTurns` are not passed. `limits.maxStoryCostUsd` is `NOT_VERIFIED` with this module. The time limit and the stall limit are the only limits that work.
- **No questions.** With `--force` the CLI asks nothing in headless mode. The module never answers a question and has no outcome `waiting-for-input`. A hanging CLI ends as `stalled`.
- **No retry in the module.** An error of kind `transient` is retried by the engine and the Team Lead, by their rules. An error of kind `permanent` needs your action. See [Troubleshooting](troubleshooting.md#common-problems).
- **A config can add arguments.** `cursorCli.extraArgs` is added without a check. A wrong argument can weaken these rules. The patterns of the config only add error texts.
- **Secrets.** The module reads no `process.env` and stores no login of yours. The CLI gets only the environment of the engine, without names that look like secrets.
- **No shell startup files.** Before its first command, the CLI starts your shell once as an interactive login shell and gives its variables, functions and aliases to each command of the agent. So the module sets `ZDOTDIR=/dev/null` (with an API key the private home of the run), and `zsh` reads no startup file of your user. It also sets `CURSOR_LOGIN_SHELL=0`, because a login shell of macOS or Debian changes `PATH`, and the real `git` then comes before the wrapper of railhand (AC-1303.6). When `zsh` is not installed, the CLI uses `bash`, which reads your `~/.bashrc` (with an API key the `.bashrc` of the private home). These facts come from the code of the CLI 2026.12.14 and from runs of `zsh` and `bash`.
- **No shell.** The module starts the program with an argument list and never builds a command text.
- **Skills.** The CLI has no skills folder. The engine lists the skills in `prompt.md`.
- **Review requests.** For a review request, the engine sets `untrustedCheckout`. The CLI runs the hooks of the checkout as shell commands, so the module refuses a checkout with hooks before any process starts. The [README](../README.md#review-requests-and-hooks) has the exact rule and the way out. No option of the Cursor CLI is known that ignores the rules of the workspace, so the CLI can still load rules from the checkout of the pull request. This is a residual risk (D-56). The module `claude-code` does better here. See the [README of claude-code](../../claude-code/README.md).
- **Real `git`.** An agent can call the real `git`. The engine guards this with its own rules (D-29, D-37).

### What was checked

The Cursor CLI changes often, so this list is honest about the sources of each fact. The newest recording was made on 2026-12-12. A part of the isolation was checked on 2027-01-02.

| Source | Facts |
|---|---|
| Recorded output of the real CLI 2026.11.22-e9042b2 (one read-only run and one edit run in a scratch repository, in `test/fixtures/2026.11.22-e9042b2/`) | The call with `-p`, `--output-format stream-json` and `--force`. The events `system` `init`, `tool_call` `started` and `result` with their fields. The version text. |
| Recorded output of the real CLI 2026.12.10-878bda3 (one small run with the cheapest model, in `test/fixtures/2026.12.10-878bda3/`) | A good run with exit code 0 and a final `result` event with `is_error` false. The version text. |
| The real stderr of the same CLI (in `test/real-runs.test.ts`) | A wrong `--api-key` and a wrong `--model` give exit code 1 and the texts above. An unknown option gives exit code 1. The program starts with an empty environment. |
| Fixtures written by hand from the public docs (`test/fixtures/2025.10.02-handwritten/`) | The error texts for a status 503 and a stream without a `result` event. The CLI was never seen to print them. |
| Runs of the real CLI 2026.12.29 on macOS with a small model and marker settings in a test home (2027-01-02) | With new `CURSOR_CONFIG_DIR` and `CURSOR_DATA_DIR` only, the CLI loads skills of `~/.cursor`, `~/.claude` and `~/.agents`, a plugin of the user, a plugin that the checkout turns on, a user hook, and it starts a user MCP server without a question. With another home folder none of these load, a shell command gets the home of the user from `.zshenv`, and an MCP server of the checkout does not start. Rule files above the working folder still load. |
| Not checked with a real CLI | a rate limit text, a network error text, a real 429 or 5xx answer, an edit run with real tools in 2026.12.10, a `.cmd` file on Windows, a run with `cursorCli.authEnv` and an API key, the file store of `AGENT_CLI_CREDENTIAL_STORE`, the isolation on Linux and Windows and the loading of rules during a review request. |

A test never starts the real CLI. The tests use a fake program that prints the fixture lines.

## Next steps

- [Troubleshooting](troubleshooting.md)
- [Configuration](configuration.md)
- [The processing workflow](../../../core-engine/docs/guide/processing-workflow.md)
