# @railhand/pi

Agent module for `railhand` that runs tasks with the open source coding agent `pi`, with a cloud provider or with a local model.

## Why this package exists

`railhand` lets AI coding agents do small, bounded tasks, but the code of the orchestrator controls the flow. Each agent needs an adapter that starts the program, reads its output and reports the result. This module is that adapter for `pi`. It is the first agent module that can run a whole story on a local model, for example one that Splash serves on your own computer, so no code leaves the machine and a run has no cost.

## What it does

- Starts `pi --mode json -p` as a subprocess for each task. It uses no SDK.
- Isolates the run: no extensions, no MCP servers, no skills of the user, no context files of the checkout and no approval of project files.
- With the core block `localModel`, writes `<runDir>/pi-agent/models.json` and points `pi` at the local server. It never changes `~/.pi/agent/models.json`.
- Reads the JSON events and reports an outcome to the engine: completed, failed, crashed, timeout or stalled. It reads the turns, the cost and the tokens.
- Writes `agent.log` without the streamed pieces (`message_update` and `tool_execution_update`), so the log is much smaller.
- Stops the process at `agent.maxTurns`. For a cloud run it also stops at `agent.maxCostUsd`.
- Checks the setup with `railhand doctor`: it runs `pi --version` and reads `pi --help`.
- Works in the modes `local`, `github-actions` and `service`. A local model needs `local` or `service`.

## Install

This module is part of the `railhand` command. The package `@railhand/cli` lists it in its `dependencies`, so you need no extra step. To install the command, follow the [README of the cli package](../../cli/README.md).

You also need the `pi` program on your `PATH` (checked with `pi` 1.10.0). Install it as described on https://pi.dev/. For a local model you need a server that you start yourself, for example `splash serve --model <Hugging Face repo ID>`. See [Run railhand with a local model](../../core-engine/docs/guide/local-model.md). Neither program is part of this repository.

To work on the code, use Node.js 24.12 or newer and run this in the repository root:

```bash
npm ci --ignore-scripts
```

On a Mac with an older default Node.js, run `export PATH=/opt/homebrew/bin:$PATH` first.

## Configure

Select the module in your config file (`~/.railhand/config.yaml`). This example runs every role on a local Splash server. These lines are a part of a config. A `local` config also needs `user.name`.

```yaml
mode: local
modules:
  agent: pi
localModel:
  provider: splash          # baseUrl defaults to http://127.0.0.1:8000
```

For a cloud provider, name the provider and the variable that holds the key. The config holds the name only and never the key:

```yaml
modules:
  agent: pi
pi:
  provider: anthropic
  authEnv: ANTHROPIC_API_KEY
```

In `local` mode you can omit the `pi` block. Then `pi` uses your own login. In `github-actions` and `service` mode, `pi.authEnv` and `pi.provider` are required. The one exception is `service` mode where every role uses the local model (`localModel` without `roles`). For all keys, see [Configuration reference](#configuration-reference).

For the DeepSeek cloud path, see [the DeepSeek cloud example](docs/configuration.md#deepseek-cloud-example). Set `pi.provider: deepseek`, `pi.authEnv: DEEPSEEK_API_KEY` and `agent.model: deepseek-flash`. For the GitHub Actions secret mapping, see [DeepSeek key in GitHub Actions](../../cli/docs/github-actions.md#deepseek-key-in-github-actions).

## Make changes

Code is in `src/`. The main files:

- `index.ts` (provider and exports), `runner.ts` (process and outcome), `config.ts` (the block and the refused flags)
- `args.ts` (builds the argument list, pure), `models-json.ts` (the file for a local model, pure), `stream.ts` (reads the event lines, pure), `outcome.ts` (outcome rules, pure)
- `check.ts` (`doctor`), `flags.ts` (the free flag check of `doctor`)
- `test/helpers/` (a fake `pi` program), `test/fixtures/<pi version>/` (event streams)

Write the test first. Start the test name with its test case ID, see the root [AGENTS.md](../../../AGENTS.md). Tests never start the real `pi` and never call a real server. The rules for this package are in [AGENTS.md](AGENTS.md).

## Check and build

Run these from the repository root:

```bash
npm run typecheck -w @railhand/pi
npx eslint packages/modules/pi
npm test -w @railhand/pi
npm run build -w @railhand/pi
```

Run one test file:

```bash
node --test --conditions=source packages/modules/pi/test/<file>.test.ts
```

## Documentation

The user pages of this module are in `docs/`. Read them in this order.

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the module does, its port and modes, where it fits and what you need |
| [docs/configuration.md](docs/configuration.md) | The `pi` block, the core keys that the module reads, the variables and examples |
| [docs/how-it-works.md](docs/how-it-works.md) | The main flow, the call, the outcome rules, the files and the limits and safety rules |
| [docs/troubleshooting.md](docs/troubleshooting.md) | What `railhand doctor` prints and the causes and fixes of common problems |

## Package facts

| Field | Value |
|---|---|
| Kind | Module (plugin). Module ID `pi`, port `AgentRunner`. |
| Modes | `local`, `github-actions`, `service` |
| Milestone | M7 |
| License | Apache 2.0 |
| Spec | [agent-modules.md](../../../docs/spec/packages/agent-modules.md) |

Capabilities: `model`, `effortLevels` (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`), `skills` (folder `skills`), `costReport` and `localModelApis: [openai-completions]`. No `webSearch`: a run with the tool profile `web-research` is a `permanent` error.

## Configuration reference

```yaml
modules: { agent: pi }
pi:
  command: pi              # program name on PATH, or an absolute path. Default "pi"
  # The next keys have no value by default. Each one is optional.
  # provider: anthropic    # the provider of a cloud run. Required when authEnv is set
  # authEnv: ANTHROPIC_API_KEY   # the variable with the key. Required in github-actions, and in service unless every role is local
  # extraArgs: []          # added at the end of every call, flags that change the isolation are refused
  # tools:                 # replaces the tools of a profile. The key web-research is refused
  #   read-only: [read, ls]
  # authPatterns: ["please sign in"]       # error texts that give a permanent error
  # transientPatterns: ["service is busy"] # error texts that give a transient error
```

The block is strict, an unknown key stops the start. The limits of a run (`agent.maxTurns`, `agent.maxCostUsd`, `agent.timeoutMinutes`, `agent.stallMinutes`) are core keys. A local run has no cost limit.

## Credentials

- `local` without `authEnv`: the login of `pi` of the developer. Nothing is stored by this module.
- With `pi.authEnv`: the variable that the config names. The engine puts only that variable into the run environment. The folder `<runDir>/pi-agent/` is private (mode 700).
- For a run on the local model: no cloud key. The file `models.json` holds `$<apiKeyEnv>` or the word `local`, never a key value.

Without `pi.authEnv` and without a local model, the run uses your folder `~/.pi/agent`, because your login is there. Then `pi` also reads your `settings.json`, with `agent.loadUserSettings` and without it. A `shellPath` or `shellCommandPrefix` there changes the shell of a run, so `doctor` warns about these two keys (AC-1311.5).

With `pi.authEnv`, the run uses the private folder `<runDir>/pi-agent` and does not read `~/.pi/agent/auth.json` or `~/.pi/agent/models.json`. A key saved only with `/login` in `pi`, or only in the global `models.json`, is not used. Set `pi.authEnv` for a reproducible API-key setup. See [Configuration](docs/configuration.md#environment-variables-and-secrets).

With [`agent.loadUserSettings`](../../core-engine/docs/guide/agent-settings.md) the module leaves out `--no-extensions`, `--no-mcp`, `--no-skills` and `--no-prompt-templates` (AC-1311.23), so `pi` loads your extensions, MCP servers, skills and prompt templates. The context files and project files of the checkout stay off, and a review request stays isolated. With `pi.authEnv` or a local model the run keeps its own agent folder, so nothing of `~/.pi/agent` is loaded. Not checked with a real run of `pi`.

## `doctor`

`check()` runs `pi --version` and:

- fails when the program cannot start, `--version` ends with a non-zero code, or the variable of `pi.authEnv` is empty,
- reports the version and never warns about it,
- warns when a run uses your folder `~/.pi/agent` and its `settings.json` has `shellPath` or `shellCommandPrefix`, or cannot be read. It looks only for these two keys and prints no value (AC-1311.5, AC-1311.6),
- warns for each flag of `buildArgs` and `pi.extraArgs` that `pi --help` does not list (AC-1307.6). The call costs nothing. The result stays `ok`.

It does not check the login, because that needs a real model call.

`doctor` does not prove that the key, provider and model are correct, because it makes no model request. See [Troubleshooting](docs/troubleshooting.md#check-the-module) for the full check list.

## Limits per system

- The module never starts `splash`. The person starts the server.
- `pi` has no web search tool. A run with the profile `web-research` does not start.
- Review requests: `--no-context-files` and `--no-approve` load nothing from the checkout, so the module runs in the checkout for a review request too.
- Windows: the `edit-build` tools add `powershell`. This was not tested on a real Windows machine.

## What was checked

The code was checked against `pi` 1.10.0 and Splash 1.8.0 on 2026-12-13:

- A real local run of the runner with the real `pi` against Splash completed. The model wrote `result.json` with the `write` tool.
- The fixtures `success-local.jsonl` and `error-local.jsonl` are real recordings of that run and of a run with an unknown model. They were scrubbed with `npm run scrub-fixture`. The unknown model gave `stopReason: "error"` with exit code 0.
- The fixture `success-cloud.jsonl` is a scrubbed recording of one real cloud run of `pi` 1.10.0 on 2026-12-15. It used the provider `github-copilot` with the own login of `pi` (OAuth, no API key) and the model `claude-sonnet-5.5`. The run had 3 turns with the tools `read` and `write`. `pi` estimated the cost at 0.0064 USD. The login is a subscription, so this is not a bill. The rule of `authEnv` and a run with a real API key are not checked with the real program.
- Each assistant message of `success-cloud.jsonl` is one request with its own token numbers (input 4, 2 and 2, output 95, 76 and 34), so the module sums `message.usage` of the `message_end` events (D-98). The outcome has `usage` with the four sums, also for a local run (cost 0). A stream without numbers gives no `usage`.
- Runs with a stopped or a failing local server were checked on 2026-12-15 with `pi` 1.10.0. They used a closed port and throwaway servers on `127.0.0.1`, no cloud and no login. `pi` retried 3 times (after 2, 4 and 8 seconds), wrote nothing to stderr and ended with exit code 0 and `stopReason: "error"`. A stopped server gave `Connection error.: connect ECONNREFUSED 127.0.0.1:<port>`. A closed socket gave `Connection error.: other side closed (UND_ERR_SOCKET)` or `terminated: other side closed (UND_ERR_SOCKET)`. An unknown host gave `Connection error.: getaddrinfo ENOTFOUND <host>`. A status 429, 503 or 504 gave `<status>: {...}`. All of these are `transient` errors (AC-1313.4), so the Team Lead waits and retries and no fix round is spent. The fixtures `error-connection-refused.jsonl`, `error-connection-reset.jsonl`, `error-connection-lost.jsonl` and `error-503-local.jsonl` are scrubbed recordings of these runs. A real 429 or 5xx answer of a cloud provider and a server that stays silent until a time limit of `pi` were not checked.
- Windows and the `powershell` tool were not checked.
