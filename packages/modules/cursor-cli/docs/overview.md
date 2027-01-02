# cursor-cli: overview

The module `cursor-cli` lets `railhand` run its coding tasks with the Cursor command line program. After this page you know what the module does, which ports and modes it has and what you need before you use it.

## What it does

The module `cursor-cli` is an agent module. It starts the Cursor CLI (the program `agent`, or the older name `cursor-agent`) as a subprocess for each task and reads its output. It tells the engine if the run completed, failed, crashed, stalled or ran out of time. It works in `local` mode only and uses your own Cursor login, or an API key of `cursorCli.authEnv`. With your stored login a run still loads your own rules, skills, plugins, hooks and MCP servers, see [Isolation of a run](how-it-works.md#isolation-of-a-run). It cannot limit the tools of the agent, because it starts the CLI with `--force`, so the engine guards read-only runs. It does not start a review request whose checkout has hooks, because the CLI would run them. See [Review requests and hooks](../README.md#review-requests-and-hooks).

## Ports and modes

The module has one small config block, `cursorCli`, with five optional keys. It needs no secret by default. It gives the engine one adapter for the port `AgentRunner`.

| Item | Value |
|---|---|
| Package | `@railhand/cursor-cli` |
| Module ID | `cursor-cli` |
| Port | `AgentRunner` |
| Adapter ID | `cursor-cli` |
| Config key | `cursorCli` |
| Core API | 1 |
| Capabilities | `model` |
| Not supported | `effortLevels`, `skills`, `costReport` and `webSearch` |

The module has no effort flag, because Cursor puts the effort into the model name. It reports no cost. It has no skills folder, so the engine lists the skills in the file `prompt.md`.

| Run mode | Works | Note |
|---|---|---|
| `local` | yes | Uses the login that you made with the Cursor CLI. |
| `github-actions` | no | The start stops with a message. |
| `service` | no | The start stops with a message. |

In another mode, `railhand doctor` prints `Module cursor-cli does not support the mode service (it supports local)`. The module needs no other module. To use Claude Code instead, see the [README of claude-code](../../claude-code/README.md).

## Where it fits

The engine decides when a task runs. It writes the prompt into a run directory and calls the port `AgentRunner`. The module starts the Cursor CLI in the checkout folder and sends the prompt on standard input. The CLI edits files and calls the Cursor service. The engine reads `result.json` and runs its own checks.

Figure: the module `cursor-cli` between the engine, the Cursor CLI and the Cursor service.

```mermaid
flowchart LR
  CFG[config key cursorCli]:::data --> CC
  ENG[core-engine]:::core -->|AgentRunner call| CC[cursor-cli]:::module
  ENG -->|writes| PR[prompt.md]:::data
  CC -->|prompt on stdin| CLI[agent or cursor-agent]:::agent
  PR -.->|read by module| CC
  CLI -->|edits files| CO[checkout folder]:::data
  CLI -->|writes| RES[result.json]:::data
  CLI -->|model calls| CUR[Cursor service]:::external
  YOU[you: agent login once]:::person --> CLI
  CC -->|writes| LOG[agent.log]:::data
  CC -->|outcome| ENG
  ENG -->|reads| RES
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: blue is the engine, green is the module, pink is the Cursor CLI run, purple is you, yellow is config or files and gray is the Cursor service.

## What you need

Before you start, you need these things:

- Node.js 24.12 or newer for the `railhand` command.
- The Cursor CLI on your `PATH`, as the program `agent` or `cursor-agent`. It is not part of this repository. Install it as Cursor describes.
- A Cursor account and one login with `agent login`, or a Cursor API key in the variable of `cursorCli.authEnv`. The module stores no login.
- The mode `local`.
- A test repository for your first run.

Warning: a real run calls the Cursor service with your account. It can use your plan or cost money. The module reports no cost and passes no turn limit or budget limit to the CLI. The keys `agent.maxTurns` and `agent.maxCostUsd` have no effect, and `limits.maxStoryCostUsd` stays `NOT_VERIFIED` with this module. Only the time limits `agent.timeoutMinutes` and `agent.stallMinutes` stop a run. See [Configuration](configuration.md).

Warning: the CLI runs with `--force`, so it can run any command and change any file in the checkout without a question. Use a test repository first. Also read [Limits and safety](how-it-works.md#limits-and-safety).

## What was checked

The tests use output that was recorded with the real CLI. The newest recording was made on 2026-12-12 with `agent` 2026.12.10. It is one small run with the cheapest model. The two real error texts of that CLI are stored in the test `test/real-runs.test.ts`. The checked facts are:

| Fact | Result |
|---|---|
| The flags of the module | The CLI accepts all of them. An unknown option gives exit code 1. |
| A good run | Exit code 0 and a final `result` event with `is_error` false. |
| A wrong API key | Exit code 1, nothing on stdout, and two lines on stderr. The module gives a `permanent` error. |
| A wrong model name | Exit code 1 and the text `Cannot use this model: <name>. Available models: ...`. The module gives a `permanent` error. |
| An empty environment | The program starts, so the check of `railhand doctor` works. |

These facts are not checked. A real 429 or 5xx answer was not seen. An edit run with real tools in 2026.12.10 was not recorded. The program updates itself often, so the versions change. If a new version prints a new login text, you can add it in the config. See [Configuration](configuration.md#settings-that-follow-the-cli).

## Next steps

- [Replace modules](../../../core-engine/docs/guide/replace-modules.md)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
- [Configuration of the module](configuration.md)
