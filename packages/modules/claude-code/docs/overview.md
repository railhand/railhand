# claude-code: overview

The module `claude-code` lets `railhand` run its coding tasks with Claude Code. After this page you know what the module does, which ports and modes it supports and what you need before you use it.

## What it does

The module `claude-code` is the default agent of `railhand`. It starts the Claude Code program `claude` as a subprocess for each unit of work and uses no SDK. It gives the agent only the tools that the task needs, with fixed permissions that never ask a person. It reads the event stream of the program and tells the engine how the run ended, what it cost and which session it used (for the log only). It never merges, never pushes and never answers a question of the agent.

With the core block `localModel` (provider `splash` or `anthropic-compatible`), the module runs `claude` against a local server that you start. It does not start the program `splash`. The module removes the cloud credentials from the run, writes no budget flag, denies `WebSearch` and reports a cost of 0. See [Run railhand with a local model](../../../core-engine/docs/guide/local-model.md).

## Ports and modes

The module has one config block, `claudeCode`. It makes one adapter for the `AgentRunner` port.

| Item | Value |
|---|---|
| Package | `@railhand/claude-code` |
| Module ID | `claude-code` |
| Port | `AgentRunner` |
| Adapter ID | `claude-code` |
| Config key | `claudeCode` |
| Core API | 1 |

| Run mode | Works | Note |
|---|---|---|
| `local` | yes | The module uses your own login of Claude Code. `claudeCode.authEnv` is optional. |
| `github-actions` | yes | `claudeCode.authEnv` is required. Its variable holds the credential. |
| `service` | yes | `claudeCode.authEnv` is required. Its variable holds the credential. |

The block `localModel` is allowed in `local` and `service` mode, and refused in `github-actions` mode. When every role uses the local model, `claudeCode.authEnv` is not needed. With `localModel.roles`, `service` mode still needs `claudeCode.authEnv` for the cloud roles.

The module reports these capabilities to the engine:

| Capability | Value | Meaning |
|---|---|---|
| `webSearch` | yes | A run with the profile `web-research` can search and fetch web pages. |
| `model` | yes | A role or the key `agent.model` can choose a model. |
| `effortLevels` | `low`, `medium`, `high`, `xhigh`, `max` | A role or the key `agent.effort` can choose one of these levels. |
| `skills` | folder `.claude/skills` | The engine puts the skills of a run into this folder of the run directory. |
| `costReport` | yes | The module reports the cost in USD of each run. |

The module needs no other module. The engine picks it with `modules.agent`, and `claude-code` is the default value of that key.

## Where it fits

The engine calls the `AgentRunner` port and does not know Claude Code. The engine makes a run directory with `prompt.md` and the skills. The module starts `claude` with the prompt on stdin. The program calls the Anthropic API, edits files and writes `result.json`. The engine reads that file itself.

Figure: the module `claude-code` between the engine, the `claude` program and the files of a run.

```mermaid
flowchart LR
  CFG[config block claudeCode]:::data --> MOD
  PACK[prompt pack]:::pack -->|prompts, roles, skills| ENG[core-engine]:::core
  ENG -->|makes| DIR[run directory]:::data
  ENG -->|AgentRunner calls| MOD[claude-code]:::module
  MOD -->|starts, prompt on stdin| CLI[claude program]:::agent
  CLI -->|API calls| API[Anthropic API]:::external
  CLI -->|edits files| CO[checkout folder]:::data
  CLI -->|writes| RES[result.json]:::data
  MOD -->|writes| LOG[agent.log]:::data
  MOD -->|outcome, cost, turns| ENG
  ENG -->|reads| RES
  DIR --- RES
  DIR --- LOG
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: blue is the engine, green is the module, orange is the prompt pack and pink is the agent program. Gray is an external system and yellow is a file or a folder.

## What you need

Before you start, you need these things:

- The Claude Code program `claude` on your `PATH`. Claude Code is not part of this repository. You can also name another path in `claudeCode.command`.
- A login for the program. In `local` mode, log in once with `claude`. In `github-actions` and `service` mode, you need a credential in an environment variable. It is `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN`. The config names the variable and never holds the value.
- Node.js 24.12 or newer for the `railhand` command.
- For a local model: a server that you start yourself, for example `splash serve --model <Hugging Face repo ID>`, and the core block `localModel`. A local run needs no cloud login and has no cost.
- No other tool. The module has no list of supported Claude Code versions, because the program changes often. The recorded test output comes from Claude Code 2.1.322, 2.1.331, 2.1.346 and 2.1.358.

Warning: a real agent run uses the Anthropic API and costs money. Each run stops at `agent.maxCostUsd`, which is 10 USD by default. A story also stops at `limits.maxStoryCostUsd`, which is 50 USD by default. Set both values for your own budget before you start a story.

Run `railhand doctor` to check the setup. The page [Troubleshooting](troubleshooting.md) shows what the check prints.

## What was checked

The tests use output that was recorded with the real program. The newest recording was made on 2026-12-31 with Claude Code 2.1.358. The runs were small and used a cheap model. The facts were first checked with 2.1.331, and the success, limit and wrong key runs again with 2.1.358. The checked facts are:

| Fact | Result |
|---|---|
| The flags of the module | The program accepts all of them. |
| `--max-turns` | It works, but it is not in `claude --help`. It is a hidden flag and it can go away. |
| A good run | Exit code 0 and a `result` event with the cost and the turns. |
| The turn limit and the budget limit | Exit code 1. The `result` event has no text. The text is in its `errors` list. The module gives `crashed`. |
| A wrong API key | Exit code 1, the text `Invalid API key` and status 401. The module gives a `permanent` error. |
| An unknown option | Exit code 1. |
| An empty environment | The program starts, so the check of `railhand doctor` works. |

A run with a local model was checked on 2026-12-14 (test TC-2221, run 1) with `claude` 2.1.346, Splash 1.8.0 and the model `unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M`. One feature story reached `HUMAN_REVIEW` with a draft pull request. The cost was 0 in all 12 agent runs. `claude` printed a cost of about 0.2 in its own log, and the engine wrote 0. A bug story and the provider `anthropic-compatible` were not checked with a real run.

A stopped local server, a closed socket, an unknown host and a local server that answered 429, 503, 504 or 529 were tried with the real CLI 2.1.346 on 2026-12-15. They give `transient` errors. These facts are not checked: a real 429 or 5xx answer from the cloud API, and an edit run with real tools in 2.1.331 or newer. The program updates itself often, so the versions change. If a new version prints a new login text, you can add it in the config. See [Configuration](configuration.md#settings-that-follow-the-cli).

## Next steps

- [Replace modules](../../../core-engine/docs/guide/replace-modules.md)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
- [Configuration of the module](configuration.md)
