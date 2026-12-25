# pi: overview

The module `pi` lets `railhand` run its coding tasks with the open source agent [`pi`](https://github.com/earendil-works/pi). It works with a cloud provider and with a local model. After this page you know what the module does, which ports and modes it has and what you need before you use it.

## What it does

The module `pi` is an agent module. It starts the program `pi` as a subprocess for each task and reads its JSON events. It tells the engine if the run completed, failed, crashed, stalled or ran out of time. It isolates each run: `pi` loads no extension, no MCP server, no skill of your user, no file of the checkout and no project setting.

With the core block `localModel`, the module points `pi` at a local inference server, for example a Splash server on your computer. Then a run sends no code to the cloud and has no cost. See [Run railhand with a local model](../../../core-engine/docs/guide/local-model.md).

## Ports and modes

The module has one config block, `pi`, with optional keys. It gives the engine one adapter for the port `AgentRunner`.

| Item | Value |
|---|---|
| Package | `@railhand/pi` |
| Module ID | `pi` |
| Port | `AgentRunner` |
| Adapter ID | `pi` |
| Config key | `pi` |
| Core API | 1 |
| Capabilities | `model`, `effortLevels`, `skills`, `costReport`, `localModelApis` |
| Not supported | `webSearch` |

The effort levels are `off`, `minimal`, `low`, `medium`, `high`, `xhigh` and `max`. The skills folder is `<run directory>/skills`. The module reports the cost of a cloud run. A local run reports a cost of 0.

| Run mode | Works | Note |
|---|---|---|
| `local` | yes | Uses your own login of `pi`, or `pi.authEnv`, or a local model. |
| `github-actions` | yes | Needs `pi.authEnv` and `pi.provider`. The block `localModel` is not allowed in this mode. |
| `service` | yes | Needs `pi.authEnv` and `pi.provider`, or a local model. |

`localModel` is for a model server that the user runs with an OpenAI-compatible or Anthropic-compatible API. Railhand probes it. `https://api.deepseek.com` is not a `localModel` target. A `localModel` run reports cost 0, has no cost limit and is refused in `github-actions` mode. For the DeepSeek API use the cloud path through `pi.provider`, `pi.authEnv` and `agent.model`. See [Configuration](configuration.md#deepseek-cloud-example) and [Run railhand with a local model](../../../core-engine/docs/guide/local-model.md).

The module needs no other module. To use Claude Code instead, see the [README of claude-code](../../claude-code/README.md).

## Where it fits

The engine decides when a task runs. It writes the prompt into a run directory and calls the port `AgentRunner`. The module starts `pi` in the checkout folder and sends the prompt on standard input. For a local model, the module first writes `models.json` into a private folder of the run directory.

Figure: the module `pi` between the engine, the `pi` program and the model server.

```mermaid
flowchart LR
  CFG[config keys pi and localModel]:::data --> PI
  ENG[core-engine]:::core -->|AgentRunner call| PI[pi module]:::module
  ENG -->|writes| PR[prompt.md]:::data
  PI -->|prompt on stdin| CLI[pi program]:::agent
  PI -->|writes before start| MJ[pi-agent/models.json]:::data
  CLI -->|edits files| CO[checkout folder]:::data
  CLI -->|writes| RES[result.json]:::data
  CLI -->|model calls| LOC[local server, started by you]:::external
  CLI -->|model calls| CLOUD[cloud provider]:::external
  PI -->|writes| LOG[agent.log]:::data
  PI -->|outcome| ENG
  ENG -->|reads| RES
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: blue is the engine, green is the module, pink is the `pi` run, yellow is config or files and gray is a model server.

## What you need

Before you start, you need these things:

- Node.js 24.12 or newer for the `railhand` command.
- The `pi` program on your `PATH`. It is not part of this repository. Install it from the [`pi` project](https://github.com/earendil-works/pi).
- For a local model: a server that you start yourself, and the core block `localModel`. For example, start Splash with `splash serve --model <Hugging Face repo ID>`.
- For a cloud run in `github-actions` or `service` mode: a key of the provider in an environment variable, and the keys `pi.authEnv` and `pi.provider`. With `pi.authEnv`, the run uses the private folder `<runDir>/pi-agent`, and the key comes from the named environment variable. See [Configuration](configuration.md#environment-variables-and-secrets).
- A test repository for your first run.

Warning: a cloud run calls the provider with your key. It can cost money. The keys `agent.maxCostUsd` and `agent.maxTurns` stop the run when the limit is passed, but a call that is running can still cost a little more. A local run has no cost limit.

## What was checked

The code was checked with `pi` 1.10.0 and Splash 1.8.0 in full end-to-end story runs. Real runs passed with a local model, with the own `github-copilot` login of `pi`, with mixed mode (`localModel.roles`) and with `pi.authEnv` (`ANTHROPIC_OAUTH_TOKEN`) in an isolated `<runDir>/pi-agent` folder. A stopped local server and 429, 503 or 504 answers were also tested and give `transient` errors. See the [README](../README.md#what-was-checked).

## Next steps

- [Replace modules](../../../core-engine/docs/guide/replace-modules.md)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
- [Configuration of the module](configuration.md)
