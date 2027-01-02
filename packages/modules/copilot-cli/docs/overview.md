# copilot-cli: overview

The module `copilot-cli` lets `railhand` run its AI agent tasks with the GitHub Copilot command line program. After this page you know what the module does, which ports and modes it supports and what you need before you use it.

## What it does

The module `copilot-cli` is an agent module. It starts the program `copilot` once for each task and gives it a short prompt that points to `prompt.md` in the run folder. It limits the tools of the agent by the kind of task, reads the JSON lines that the program prints and tells the engine how the run ended. It works in `local` mode only. It cannot limit the turns of a run. It limits the cost with `--max-ai-credits` and reports the cost of each run in USD.

## Ports and modes

The module has the config block `copilotCli` with five optional keys. It makes one adapter for the port `AgentRunner`.

| Item | Value |
|---|---|
| Package | `@railhand/copilot-cli` |
| Module ID | `copilot-cli` |
| Port | `AgentRunner` |
| Adapter ID | `copilot-cli` |
| Config key | `copilotCli` |
| Core API | 1 |

| Run mode | Works | Note |
|---|---|---|
| `local` | yes | The program uses your own Copilot login. |
| `github-actions` | no | The start stops with a message about the mode. |
| `service` | no | The start stops with a message about the mode. |

The agent can do these things:

| Capability | Value |
|---|---|
| Model choice | yes, the flag `--model` |
| Effort levels | `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, the flag `--reasoning-effort` |
| Skills | yes, in the folder `skills` of the run folder, found through the variable `COPILOT_SKILLS_DIRS` |
| Cost report | yes, in USD from the usage file of the CLI, so `limits.maxStoryCostUsd` counts it |
| Web search | no |
| Your own settings | not loaded by default. A run has its own config folder, see [Isolation of a run](how-it-works.md#isolation-of-a-run). [`agent.loadUserSettings`](../../../core-engine/docs/guide/agent-settings.md) loads them |

Only one agent module can be active. You choose it with `modules.agent: copilot-cli`.

## Where it fits

The engine runs the agent through the port `AgentRunner` and does not know Copilot. The engine prepares the run folder, the checkout and a safe environment. The module starts `copilot` with that data. The program talks to the Copilot service by itself. The engine reads `result.json` that the agent writes.

Figure: the module `copilot-cli` between the engine, the Copilot program and the Copilot service.

```mermaid
flowchart LR
  CFG[config block copilotCli]:::data --> CP
  ENG[core-engine]:::core -->|AgentRunner run| CP[copilot-cli]:::module
  ENG -->|writes prompt.md and skills| RD[run folder]:::data
  CP -->|starts with arguments| COP[copilot program]:::agent
  COP -->|reads and edits| RD
  COP -->|edits files| CO[checkout]:::data
  COP -->|requests| SVC[GitHub Copilot service]:::external
  COP -->|JSON lines| CP
  CP -->|outcome| ENG
  ENG -->|reads result.json| RD
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
```

Legend: blue is the engine, green is the module, pink is the agent run, yellow is config or files and gray is the Copilot service.

The module `claude-code` does the same job for Claude Code. See the [overview of claude-code](../../claude-code/docs/overview.md) to compare. Both modules have the same port, so you can switch with one config value.

## What you need

Before you start, you need these things:

- A GitHub Copilot license. The repository does not say which plans work. The older recording used Copilot Free. No other plan was checked, and the model list of an account can differ.
- The `copilot` program on your `PATH`, or its full path in `copilotCli.command`. The Copilot CLI is not part of `railhand`. Install it as GitHub describes. This page does not check the install steps.
- A login that you made once with `copilot login`. The module sets no login variable. It copies the sign-in keys of your Copilot folder into the config folder of each run.
- Node.js 24.12 or newer for the `railhand` command.
- The `local` run mode. Run `railhand` on your own computer.

Warning: each real agent run uses your Copilot license and may use premium requests, which can cost money. The module cannot stop a run by turns. It passes `agent.maxCostUsd` to the CLI as `--max-ai-credits` (at least 30 credits, which is 0.30 USD), and it stops a run by the time limits `agent.timeoutMinutes` and `agent.stallMinutes`.

## What was checked

The tests use output that was recorded with the real CLI. The newest recordings were made on 2026-12-13 with `copilot` 1.0.125 and on 2026-12-12 with 1.0.122. The runs were small. The older recording is 1.0.115, and it used Copilot Free. The table shows the facts and their sources.

| Fact | Source | Checked with a real CLI |
|---|---|---|
| The events `assistant.turn_start`, `assistant.message` and `result`, and exit code 1 for an empty answer | `test/fixtures/1.0.115/` | Yes, for one read-only run, one edit run and one empty answer |
| A good run with exit code 0 and one premium request | `test/fixtures/1.0.122/success.jsonl` | Yes |
| A run with `--deny-tool shell` ends with exit code 0 and the shell tool is refused | `test/fixtures/1.0.122/permission-denied.jsonl` | Yes |
| A model that is not available gives `session.error` and exit code 1 | `test/fixtures/1.0.122/model-unavailable.jsonl` | Yes |
| All flags of the three tool profiles, including `--allow-tool write` and `--allow-tool url` | `--help` and real refusals of `copilot` 1.0.122 | Yes. An unknown option gives exit code 1 |
| The flag `--reasoning-effort` and its levels | `--help` and real refusals of 1.0.122 | Yes. The CLI refuses another value with exit code 1 |
| The events for a question, a permission request and an API error | Hand-written files in `test/fixtures/1.1.3/` from public docs | No |
| A login by a token variable alone | The README of the module | No. A wrong `COPILOT_GITHUB_TOKEN` did not fail, because the CLI kept its stored login |
| A real 429 or 5xx answer | Hand-written files | No |
| An edit run with real tools in 1.0.122 | none | No |
| What a run loads, and the isolation of a run | Real runs of 1.0.129 on 2026-12-31 | Yes, on macOS only |
| The credit limit of a run | `test/fixtures/1.0.129/credit-limit.jsonl` | Yes, on macOS only |

The program starts with an empty environment, so the check of `railhand doctor` works. The program updates itself often, so the versions change. If a new version prints a new login text, you can add it in the config. See [Configuration](configuration.md#settings-that-follow-the-cli).

## Next steps

- [Configuration of the module](configuration.md)
- [Replace modules](../../../core-engine/docs/guide/replace-modules.md)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
