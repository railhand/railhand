# copilot-cli: how it works

Use this page to learn what the module `copilot-cli` does during one agent run, which file it writes and which limits and safety rules it keeps.

## Main flow

The engine owns the story and the run folder. The module only answers one call, `run`, on the `AgentRunner` port. A real run starts the real `copilot` program, so it uses your Copilot license and may cost money.

Figure: the steps of one agent run, from the call of the engine to the outcome.

```mermaid
flowchart TB
  A[engine calls run]:::core --> B[module builds arguments and environment]:::module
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
```

The prompt is short because the command line of Windows has a length limit. The long text is in `prompt.md`. Nothing goes to the standard input. Then the module adds flags in this order.

| Part | Flags |
|---|---|
| Tool profile `read-only` | `--deny-tool shell --allow-tool write` |
| Tool profile `web-research` | `--deny-tool shell --allow-tool write --allow-tool url` |
| Tool profile `edit-build` | `--allow-all-tools` |
| `copilotCli.toolFlags` of the profile | Replaces the flags of that profile |
| A model is set | `--model <model>` |
| An effort is set | `--reasoning-effort <level>` |
| `copilotCli.extraArgs` | your arguments, at the end |

The CLI refuses an unknown option with exit code 1. The flags of all three profiles were checked against `copilot` 1.0.122, including `--allow-tool write` and `--allow-tool url`. The rule kinds of the CLI are `shell`, `write`, `read`, `url`, `memory` and the names of MCP servers. The effort levels were checked too, and the CLI refuses another value with exit code 1. The value `--model auto` lets the CLI choose a model.

The engine gives the tool profile from the prompt, never from a role file. The model and the effort come from the role or from `agent.model` and `agent.effort`. The input values `maxTurns` and the session ID are not used, because the CLI has no flag for them. The input value `maxCostUsd` becomes `--max-ai-credits`.

The environment of the process is the safe list of the engine, plus `COPILOT_SKILLS_DIRS=<runDir>/skills`. The working folder is the checkout for code work, and the run folder when the task has no checkout.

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
| `result` | Takes the session ID and the exit code. It also reads the premium requests, but the module does not report them. |

A run without questions, for example with `--deny-tool shell`, sends no permission events. The CLI refuses the tool and reports it only in `tool.execution_complete`, with the text `Permission to run this tool was denied due to the following rules: ` and the rule `shell` in backticks. The run ends with exit code 0, and the outcome is `completed` with a message that names the rule (AC-1304.4).

The last three lines on the standard error are kept for the rules below.

### The outcome

The module checks these rules in order. The first rule that fits wins.

| Situation | Outcome |
|---|---|
| The agent asked a question | `waiting-for-input` with the question as message |
| A stall, and a permission request has no answer | `waiting-for-input` with `permission request for <kind>: <text>` |
| A stall | `stalled`, `no output for too long` |
| The time limit | `timeout`, `time limit reached` |
| The engine stopped the run | `failed`, `the run was stopped` |
| A `result` event, exit code 0 and exit code 0 in the event | `completed`. The message names the denied tools, if any |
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

The module creates `agent.log` empty at the start and adds each line at once. So you can read it while the run goes on, and it stays after a stop. A write error is logged as a warning, and the run goes on. The module masks secrets in each line before it writes the line. So a killed orchestrator leaves no plain token in the file. After the run, the engine masks the whole file again, also a secret of more than one line.

The module keeps nothing in memory between runs. It reads no environment variable of its own. The only file that it reads is `copilot-usage.json`, and only when it is a regular file.

## Limits and safety

### Time, retries and cost

- `agent.timeoutMinutes` and `agent.stallMinutes` are passed to the process helper of the engine. It stops the process tree on a limit or on a stop of the engine.
- The CLI has no turn limit, so `agent.maxTurns` does nothing for this module. `agent.maxCostUsd` becomes `--max-ai-credits` (at least 30).
- The module reports the cost of a run from the usage file of the CLI, so `limits.maxStoryCostUsd` counts it. When the file is missing or partial, one warning line is in `agent.log` and the cost of that run may be too low.
- The module never retries. The Team Lead retries an error of kind `transient` after a wait, up to `teamLead.maxTransientRetries` times. It blocks the story at once for an error of kind `permanent`.
- A new run always starts a new session.

### Safety rules

- Read-only and web research runs deny the tool `shell`, but they allow the tool `write` without a path. The CLI has no reliable read-only flag. The read-only guard of the engine is the real protection. It reverts any change of the checkout and any new file in the run folder except `result.json` and logs. Then the run fails.
- An `edit-build` run allows all tools. The agent can call the real `git` by its full path. The engine puts wrappers first on `PATH`, gives no push token and pushes only by itself.
- `copilotCli.toolFlags` replaces the flags of a profile. It can make a run weaker or stronger. The read-only guard of the engine still applies.
- The flag `--no-ask-user` stops questions to a person. A permission that no flag allows is denied. A denied tool does not stop the run, and its rule goes into the message of a completed run.
- The module passes only the environment that the engine gives. It never reads `process.env`. A variable such as a secret of your shell does not reach the program.
- The module starts the program with an argument list and never with a shell.
- The sandbox of the engine hides the token variables of your shell. Only a name in `agent.buildCredentials` reaches the program. The order of the CLI is `COPILOT_GITHUB_TOKEN`, `GH_TOKEN`, then `GITHUB_TOKEN`.
- The module does not check that the skills are loaded. The output of the CLI has no list of skills.

### Review requests

A review request reads a pull request of another person. The engine marks such a run with `untrustedCheckout`. This module ignores the mark, because no option of the Copilot CLI is known that ignores the rules of a checkout. So a review run still loads rules from the checkout. This is a known residual risk. The module `claude-code` handles the mark. See the decision D-56 of the spec. No real run checked how the Copilot CLI handles such files.

## Next steps

- [Troubleshooting](troubleshooting.md)
- [Configuration](configuration.md)
- [The ports of core-api](../../../core-api/docs/ports.md)
