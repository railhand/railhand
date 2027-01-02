# copilot-cli: how it works

Use this page to learn what the module `copilot-cli` does during one agent run, which file it writes and which limits and safety rules it keeps.

## Main flow

The engine owns the story and the run folder. The module only answers one call, `run`, on the `AgentRunner` port. A real run starts the real `copilot` program, so it uses your Copilot license and may cost money.

Figure: the steps of one agent run, from the call of the engine to the outcome.

```mermaid
flowchart TB
  A[engine calls run]:::core --> B[module builds arguments, config folder and environment]:::module
  B --> C[module starts copilot and opens agent.log]:::module
  C --> D[copilot works and prints JSON lines]:::agent
  D --> E[module logs and reads each line]:::module
  E -->|the agent asks a question| F[module stops the process]:::blocked
  E -->|the process ends or a limit is reached| G[module decides the outcome]:::module
  F --> G
  G -->|result event and exit code 0| H[completed]:::done
  G -->|question, permission, stall, timeout or failure| I[waiting-for-input, stalled, timeout, failed or crashed]:::blocked
  G -->|API or login error| J[error of kind transient or permanent]:::blocked
  H --> K[engine reads result.json]:::core
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: blue is the engine, green is the module, pink is the agent, red is a stop or an error and teal is success.

The status `completed` does not mean that the work is good. It means that the program ended well. The engine then reads `result.json` and checks it. The engine, not the module, decides what happens after each outcome.

## Functions

The module implements the `AgentRunner` port and the `check` of a module.

### Capabilities

The port reports what the agent can do. This list is fixed.

| Capability | Value |
|---|---|
| `model` | yes |
| `effortLevels` | `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` |
| `skills` | the folder `skills` of the run folder |
| `costReport` | yes |
| `webSearch` | no |

### Arguments and environment of a run

The module calls `copilot` with an argument list and no shell. The first part is the same for every run:

```text
-p "Read <runDir>/prompt.md and follow the instructions in it." --add-dir <runDir> --output-format json --no-ask-user
--max-ai-credits <n> --usage-output-file <runDir>/copilot-usage.json --disable-builtin-mcps
--excluded-tools=lsp,task,run_dynamic_workflow,dynamic_workflows_manage,lexical_code_search,semantic_code_search,session_store_sql
--sync-session=off
```

The prompt is short because the command line of Windows has a length limit. The long text is in `prompt.md`. Nothing goes to the standard input. Then the module adds flags in this order.

| Part | Flags |
|---|---|
| A review request | `--no-custom-instructions` |
| Tool profile `read-only` | `--deny-tool shell --allow-tool write` |
| Tool profile `web-research` | `--deny-tool shell --allow-tool write --allow-tool url` |
| Tool profile `edit-build` | `--allow-all-tools` |
| `copilotCli.toolFlags` of the profile | Replaces the flags of that profile |
| A model is set | `--model <model>` |
| An effort is set | `--reasoning-effort <level>` |
| `copilotCli.extraArgs` | your arguments, at the end |

The CLI refuses an unknown option with exit code 1. The flags of all three profiles were checked against `copilot` 1.0.122, including `--allow-tool write` and `--allow-tool url`. The rule kinds of the CLI are `shell`, `write`, `read`, `url`, `memory` and the names of MCP servers. The effort levels were checked too, and the CLI refuses another value with exit code 1. The value `--model auto` lets the CLI choose a model.

The engine gives the tool profile from the prompt, never from a role file. The model and the effort come from the role or from `agent.model` and `agent.effort`. The input values `maxTurns` and the session ID are not used, because the CLI has no flag for them. The input value `maxCostUsd` becomes `--max-ai-credits`.

The environment of the process is the safe list of the engine, plus `COPILOT_SKILLS_DIRS=<runDir>/skills` and the variables of the next section. The working folder is the checkout for code work. A review request and a task without a checkout start in an empty git repository of the run.

### Isolation of a run

The CLI loads many things by itself: your settings in `~/.copilot`, the login shell of your profile, and files of the checkout. The module keeps them out of a run (AC-1304.8 to AC-1304.10, D-127). With [`agent.loadUserSettings`](../../../core-engine/docs/guide/agent-settings.md) a run that is no review request uses your own config folder and its normal working folder (AC-1304.23), so the figure below does not apply to it.

Figure: where a run gets its config folder and its working folder.

```mermaid
flowchart TB
  A[start of a run]:::module --> B[new config folder with sign-in and proxy only]:::data
  B --> C{review request or no checkout?}:::module
  C -->|no| D[work in the checkout, folder not trusted]:::module
  C -->|yes| E[work in an empty git repository]:::module
  E -->|review request| F[allow file reads of the checkout]:::data
  D --> G[start copilot]:::agent
  E --> G
  F --> G
  G --> H[remove the folders of the run]:::done
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: green is the module, yellow is a folder or a file, pink is the agent and teal is the end.

| Variable | Value | Why |
|---|---|---|
| `COPILOT_HOME` | a new folder below `<workDir>/modules/copilot-cli/runs/` | No MCP servers, hooks, skills, agents, instructions, plugins, trusted folders, sessions or connectors of the user |
| `COPILOT_ALLOW_ALL` | `false` | The value `true` trusts the folder, and then hooks, MCP servers and plugins of the checkout run |
| `COPILOT_DISABLE_LOGIN_SHELL_ENV` | `1` | The login shell brings variables of your profile to the agent and puts the real `git` first |
| `GITHUB_COPILOT_PROMPT_MODE_EXTENSIONS` | `false` | Extensions of a project are JavaScript files that the CLI runs |

The excluded tools are these:

- `lsp` starts the command of `.github/lsp.json`, also without the shell tool.
- `task` and the two workflow tools start custom agents. An agent of the checkout can name `mcp-servers`.
- The two code search tools search GitHub with your sign-in.
- `session_store_sql` reads your past sessions in the cloud, of every repository, with your sign-in and without a permission.

The built-in MCP servers are off too. The connectors of your GitHub account are also off, because the `settings.json` of the run has `connectors: false`. The CLI copies the session history to your GitHub account by default, so each run has `--sync-session=off`. A config cannot remove these flags with `copilotCli.toolFlags`.

A run in the checkout still loads the instructions and the skills of that repository, because they are files of your team. The CLI does not trust the folder, so it runs no hooks, MCP servers or plugins of it.

The module copies into the new config folder only `loggedInUsers`, `lastLoggedInUser`, `authTokens` and `copilotTokens` of your `config.json`, and `proxyUrl`, `proxyKerberosServicePrincipal`, `deniedUrls` and `autoUpdate` of your `settings.json`. It adds `connectors: false` to that file. Your own folder is `COPILOT_HOME` of the run environment, else `~/.copilot`. The module never changes it. For a review request it also writes `permissions-config.json`, which lets the file tools read the checkout and loads nothing from it.

These facts were checked with the CLI 1.0.129. Linux and Windows were not checked.

### Reading the output

The module reads the output line by line. Each line goes to `agent.log` and to the `onOutput` function of the engine. Lines from the standard output are read as JSON. A line that is not a JSON object is counted and skipped. These events matter:

| Event | What the module does |
|---|---|
| `assistant.turn_start` | Counts a turn. Without such events, it counts `assistant.message`. |
| `user_input.requested` | The agent asked a question. The module stops the process at once. |
| `permission.requested` | Remembers the request until an answer comes. |
| `permission.completed` | Closes the request. When the answer starts with `denied`, the kind of the tool goes to the list of denied tools. |
| `tool.execution_complete` | With `success: false` and the text `denied due to the following rules`, the rule in backticks goes to the list of denied tools. |
| `session.error` | Remembers the type, the message and the status of the error. |
| `session.warning` of the type `session_limits` | The run reached `--max-ai-credits`. |
| `result` | Takes the session ID and the exit code. It also reads the premium requests, but the module does not report them. |

A run without questions, for example with `--deny-tool shell`, sends no permission events. The CLI refuses the tool and reports it only in `tool.execution_complete`, with the text `Permission to run this tool was denied due to the following rules: ` and the rule `shell` in backticks. The run ends with exit code 0, and the outcome is `completed` with a message that names the rule (AC-1304.4).

The last three lines on the standard error are kept for the rules below. The module also keeps a line that says `access denied by policy`, because the CLI explains it in more lines below (AC-1304.12).

### The outcome

The module checks these rules in order. The first rule that fits wins.

| Situation | Outcome |
|---|---|
| The agent asked a question | `waiting-for-input` with the question as message |
| A stall, and a permission request has no answer | `waiting-for-input` with `permission request for <kind>: <text>` |
| A stall (no output while no tool runs) | `stalled`, `no output for too long` |
| The time limit | `timeout`, `time limit reached` |
| The engine stopped the run | `failed`, `the run was stopped` |
| The credit limit, and `result.json` is missing | an error of kind `permanent` that names the limit and `agent.maxCostUsd` |
| The credit limit, and `result.json` exists | `completed`. The message names the limit, and the engine checks the file |
| A `result` event, exit code 0 and exit code 0 in the event | `completed`. The message names the denied tools, if any |
| The run did not complete, and the standard error says `Access denied by policy settings` or `access denied by Copilot policy` | an error of kind `permanent`, message `Copilot login problem: ...` |
| The process failed, a permission request has no answer and there is no error event | `waiting-for-input` |
| `session.error` with status 429 or 5xx, a rate limit text, a network text (for example `ECONNRESET` or `fetch failed`) or a text of `copilotCli.transientPatterns` | an error of kind `transient` |
| `session.error` with status 401 or 403, a login text or a text of `copilotCli.authPatterns` | an error of kind `permanent` |
| `session.error` with a text such as `Model "<name>" is not available.` | an error of kind `permanent`, message `Copilot model problem: ...` |
| Another `session.error` | `failed` with the error text |
| A rate limit text, a network text or a text of `copilotCli.transientPatterns` on the standard error and no error event | an error of kind `transient` |
| A login text (built in or from `copilotCli.authPatterns`) on the standard error and no error event | an error of kind `permanent` |
| Exit code 1 after a `result` event, and the text `model returned an empty response` | `completed`. The engine checks `result.json` |
| Another exit code that is not 0 | `crashed` with the exit code and the last error line |
| Exit code 0 and no `result` event | `failed`, `copilot ended without a result event` |
| Exit code 0 and another exit code in the `result` event | `failed`, `copilot reported exit code <n>` |

The model rule was recorded with the CLI 1.0.122. The event `session.error` had the text `Execution failed: Model "gpt-5-mini" is not available.` and the exit code was 1. Only a change of the config helps, so the error is `permanent`. A pattern in `copilotCli.transientPatterns` that matches the same text turns it into a `transient` error, because the module checks the transient rules first.

Every outcome has the log file and, when the CLI gave them, the session ID and the number of turns. The outcome has the cost in USD when the usage file of the CLI has it. A thrown error has the cost in `details.costUsd`.

### Version and check

`version()` runs `copilot --version` and returns the number, for example `1.1.3`. It throws an error of kind `permanent` when the program fails. The `check` of the module runs the same command for `railhand doctor`. See [Troubleshooting](troubleshooting.md#check-the-module).

## Files and data

The module has no `dataDir`. In the run folder it writes `agent.log`, and it removes the usage file of the CLI.

| File | Who writes it | Where |
|---|---|---|
| `agent.log` | the module | the run folder `<story or part folder>/logs/agents/<unit id>/` |
| `prompt.md`, `context/`, `output-schema.json`, `skills/` | the engine | the same run folder |
| `result.json` | the agent | the same run folder |
| `copilot-usage.json` | the `copilot` program | the same run folder. The module reads it and removes it. |
| the config folder and the empty git repository | the module and the `copilot` program | `<workDir>/modules/copilot-cli/runs/<name>/`. The module removes them after the run. |

The module creates `agent.log` empty at the start and adds each line at once. So you can read it while the run goes on, and it stays after a stop. A write error is logged as a warning, and the run goes on. The module masks secrets in each line before it writes the line. So a killed orchestrator leaves no plain token in the file. After the run, the engine masks the whole file again, also a secret of more than one line.

The module keeps nothing in memory between runs. It reads no environment variable of its own. It reads `copilot-usage.json`, only when it is a regular file, and `config.json` and `settings.json` of your Copilot folder. When the orchestrator is killed, the folder of that run stays until the same unit runs again.

## Limits and safety

### Time, retries and cost

- `agent.timeoutMinutes` and `agent.stallMinutes` are passed to the process helper of the engine. It stops the process tree on a limit or on a stop of the engine.
- The CLI has no turn limit, so `agent.maxTurns` does nothing for this module. `agent.maxCostUsd` becomes `--max-ai-credits` (at least 30). The limit is soft: the last model call can go past it. At the limit the CLI turns its tools off and ends with exit code 0. A run without `result.json` is then an error of kind `permanent`.
- The module reports the cost of a run from the usage file of the CLI, so `limits.maxStoryCostUsd` counts it. When the file is missing or partial, one warning line is in `agent.log` and the cost of that run may be too low.
- The module never retries. The Team Lead retries an error of kind `transient` after a wait, up to `teamLead.maxTransientRetries` times. It blocks the story at once for an error of kind `permanent`.
- A new run always starts a new session.

### Safety rules

- Read-only and web research runs deny the tool `shell`, but they allow the tool `write` without a path. The CLI has no reliable read-only flag. The read-only guard of the engine is the real protection. It reverts any change of the checkout and any new file in the run folder except `result.json` and logs. Then the run fails.
- An `edit-build` run allows all tools. The agent can call the real `git` by its full path. The engine puts wrappers first on `PATH`, gives no push token and pushes only by itself.
- `copilotCli.toolFlags` replaces the flags of a profile. It can make a run weaker or stronger. The read-only guard of the engine still applies.
- Each run is isolated, see [Isolation of a run](#isolation-of-a-run). A newer CLI can add a tool or a file type that runs a program, and the module excludes only the ones that it knows.
- The flag `--no-ask-user` stops questions to a person. A permission that no flag allows is denied. A denied tool does not stop the run, and its rule goes into the message of a completed run.
- The module passes only the environment that the engine gives. It never reads `process.env`. A variable such as a secret of your shell does not reach the program.
- The module starts the program with an argument list and never with a shell.
- The sandbox of the engine hides the token variables of your shell. Only a name in `agent.buildCredentials` reaches the program. The order of the CLI is `COPILOT_GITHUB_TOKEN`, `GH_TOKEN`, then `GITHUB_TOKEN`.
- The module does not check that the skills are loaded. The output of the CLI has no list of skills.

### Review requests

A review request reads a pull request of another person. The engine marks such a run with `untrustedCheckout`. The run starts in an empty git repository, with `--no-custom-instructions`, and no argument names the checkout. So the CLI loads no instructions, skills, agents, hooks or MCP servers of it. `permissions-config.json` of the run lets the file tools read the checkout, and `prompt.md` names its path. A real run of 1.0.129 read a file of such a checkout this way. The file format is not documented. When a newer CLI changes it, the CLI refuses the reads, and `agent.log` shows "Permission denied". See the decisions D-56 and D-127 of the spec.

## Next steps

- [Troubleshooting](troubleshooting.md)
- [Configuration](configuration.md)
- [The ports of core-api](../../../core-api/docs/ports.md)
