# Run railhand with a local model

Use this page to run `railhand` with a model on your own computer, for example one that a Splash server serves. After it, you can configure the block `localModel`, check it with `railhand doctor` and fix the common start problems.

## What it is for

A local model saves cloud tokens. The model calls of an agent run go to a server on your computer or in your network, not to a cloud provider. The tool counts the cost of such a run as 0, so a story has no bill for the model.

A local model can be weaker than a cloud model. Plan more review time and more fix rounds. See [What was checked](#what-was-checked) for the stories that were run with a real model.

## Requirements

**localModel is not the DeepSeek cloud path.** `localModel` is for a model server that the user runs and that uses an OpenAI-compatible or Anthropic-compatible API. Railhand probes it and gives the run a local target. `https://api.deepseek.com` is not a `localModel` target. A `localModel` run reports cost 0, has no cost limit and is refused in `github-actions` mode. For the DeepSeek API use the `pi` cloud path through `pi.provider`, `pi.authEnv` and `agent.model`. See [Configuration of the module pi](../../../modules/pi/docs/configuration.md#deepseek-cloud-example).

- The mode is `local`. The mode `service` is also allowed by the config rules, but no real run was checked there. The mode `github-actions` is refused, because a GitHub runner has no local model server.
- The agent module is `claude-code` or `pi`. The modules `cursor-cli` and `copilot-cli` cannot use a local model.
- The provider fits the agent module. `claude-code` works with `splash` and `anthropic-compatible`. `pi` works with `splash` and `openai-compatible`.
- The server runs before you start `railhand`. `railhand` never starts, stops or installs the server. For Splash, start it in a second terminal and wait until it is ready:

  ```bash
  splash serve --model <Hugging Face repo ID>
  ```

## How railhand talks to the server

The tool does not call `splash claude` or `splash pi`. Those wrappers print a banner, change the permission mode and change the settings of `pi` in your home folder. Instead, `railhand` reads the server directly and gives each run a target: the address, the model and the context size.

Figure: the config, the probe, the target and the two agent modules.

```mermaid
flowchart TB
  CFG["config block localModel<br/>provider, baseUrl, optional roles"]:::data --> PROBE["Start probe (GET)<br/>/health, /v1/models, /status"]:::core
  PROBE -->|checks served models| SRV["Local inference server<br/>Splash, OpenAI or Anthropic API"]:::external
  PROBE --> ROUTE{"Role in<br/>localModel.roles?"}:::core

  subgraph AGENTS["Agent execution"]
    CC["claude-code<br/>ANTHROPIC_BASE_URL + auth token"]:::module
    PI["pi<br/>private pi-agent/models.json"]:::module
  end

  CLOUD["Cloud provider<br/>mixed mode only"]:::external

  ROUTE -->|yes, or roles omitted| CC
  ROUTE -->|yes, or roles omitted| PI
  ROUTE -->|no: cloud role| CLOUD
  CC -->|Messages API| SRV
  PI -->|OpenAI API| SRV

  style AGENTS fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: blue is the core, green is an agent module, yellow is the config and gray is your server.

- `claude-code` starts `claude` with the variables `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` and the model variables. It removes `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN` from the run.
- `pi` gets a private file `<run directory>/pi-agent/models.json` and the flag `--agent-dir`. The module never changes `~/.pi/agent/models.json`.
- The key of the server, when you set one, comes from the variable of `localModel.apiKeyEnv`. Without a key the modules send the word `local`.

## Configure

The shortest config for Splash needs only the provider. The address defaults to `http://127.0.0.1:8000`.

```yaml
# example-config
mode: local
user: { name: jdoe }
modules: { tracker: markdown, agent: pi }
repositories: { roots: [~/projects] }
markdown: { dir: ~/railhand }
localModel: { provider: splash }
```

A fuller example is the file [local-model.yaml](../../../cli/examples/config/local-model.yaml) of the `cli` package. It has the same block and the GitHub setup. It reads like this:

```yaml
# example-config
mode: local
user:
  name: jdoe
  githubLogin: jdoe
  email: 12345+jdoe@users.noreply.github.com
modules:
  tracker: markdown
  agent: pi                  # or claude-code
  notifiers: [desktop]
localModel:
  provider: splash
  # model: local-model-1     # needed when a server of another provider serves more than one model
  # apiKeyEnv: SPLASH_API_KEY  # only when the server needs a key
repositories:
  roots: [~/projects]
codeHosts:
  - id: public
    type: github
    apiUrl: https://api.github.com
    orgs: [yourcompany-oss]
    botReviewer: none
    auth: { tokenEnv: RAILHAND_GITHUB_TOKEN }
markdown:
  dir: ~/railhand
  keyPrefix: TASK
  pollSeconds: 60
```

The keys of the block are in the [configuration page](configuration.md#core-keys). These rules matter most:

- Write `localModel.baseUrl` without `/v1`. `railhand` adds the paths itself.
- The key `localModel.model` sets the model of every local role that has no model of its own. Without it, `railhand` takes the first model that Splash serves.
- Without `localModel.roles`, all roles use the local model, also the Team Lead advisor and the gate reviews. Set `localModel.roles` (for example `[developer]`) to run only those roles locally and keep the other roles in the cloud. In mixed mode, `agent.model` sets the default model of the cloud roles.
- The key of the server is never written in the config. Write only the name of the variable in `localModel.apiKeyEnv`.
- In `service` mode a container often reaches the server with an `http` address such as `http://host.docker.internal:8000`. `railhand doctor` warns when the address is `http` and the host is not on your computer.

## Check the setup

Start the server, then run the doctor:

```bash
railhand doctor
```

With the block `localModel`, the doctor prints one of these lines:

```text
Local model: <provider> at <baseUrl>, model <default model>, <number> context tokens, input <modalities>
error: local model: <text of the problem>
```

The first line means that the probe passed. The second line gives exit code 1. The doctor also prints `warning: localModel.baseUrl uses http to another computer. The key and the code go over the network without TLS` when the address is `http` and the host is not `127.0.0.1`, `localhost` or `::1`. The warning does not change the exit code. Without the block, none of these lines appear.

## How the probe works

The probe is a short check of the server before any agent run. It sends only `GET` requests and never sends a model request:

1. `GET <baseUrl>/health`.
2. `GET <baseUrl>/v1/models`. The answer gives the served models and, for Splash, the context size.
3. `GET <baseUrl>/status`, for `splash` only. This request is best effort. A failure of it never stops the start.

Each request has a time limit of 5 seconds and no retry. The probe runs at most once in a process. A running `serve` does not probe again and does not watch the server.

| Command | Probe |
|---|---|
| `doctor` | Yes. It prints the result. |
| `serve` | Yes, once at the start. Not with `--setup`. |
| `run-once` | Yes. Not with `--dry-run` and not with `--list-due`. |
| `check`, `start <key>`, `resume`, `cancel` | Yes, before they act. Each of them runs a tick in its own process, and a tick can start an agent run. When another process holds the lock, the command only saves a request file and sends no request to the server. |
| `knowledge refresh` | Yes, before the first agent run. |
| `best-practices update` | Yes. Then it exits with code 2, see [Limits](#limits). |
| `config`, `plugin`, `serve --setup` | No. They start no agent run. |
| `start <file>`, `review`, `knowledge clear`, `knowledge show`, `lead status`, `best-practices status`, `health` | No. They start no agent run. `start <file>` only copies the story file to the inbox. |

To run stories with a local model, use `serve` or `run-once`. A failed probe in `serve`, `run-once`, `check`, `start <key>`, `resume`, `cancel`, `knowledge refresh` or `best-practices update` prints `Start problem: <text>` and exits with code 2. No tick runs.

## Cost and budgets

These rules apply to local runs (every run when `localModel.roles` is omitted, or runs of listed roles in mixed mode):

- The cost of each local run is 0, even when the agent CLI prints a number. The `claude` CLI prints about 0.2 in its own log, and the orchestrator still records 0.
- `agent.maxCostUsd` and `limits.maxStoryCostUsd` do not block local runs. `claude-code` does not pass `--max-budget-usd`.
- In mixed mode (`localModel.roles`), cloud roles keep their normal cost tracking and budget limits (`LEAD-BUDGET`).
- Non-cost limits stay active for every run: `agent.maxTurns`, `agent.timeoutMinutes` and `agent.stallMinutes`.

## Slow runs

A local model is often slower than a cloud model, most of all for a big prompt. A run can end as `stalled` when it writes no output for `agent.stallMinutes`. It can end as `timeout` after `agent.timeoutMinutes`. It can also stop when it needs more than `agent.maxTurns` turns. The defaults are 10 minutes, 90 minutes and 80 turns.

To raise the limits, set the keys in the config. The values below are only an example. No measured time of a local model is known:

```yaml
# example-config
mode: local
user: { name: jdoe }
modules: { tracker: markdown, agent: pi }
repositories: { roots: [~/projects] }
markdown: { dir: ~/railhand }
localModel: { provider: splash }
agent:
  stallMinutes: 20
  timeoutMinutes: 180
  maxTurns: 120
```

You can also use the variables `RAILHAND__AGENT__STALL_MINUTES`, `RAILHAND__AGENT__TIMEOUT_MINUTES` and `RAILHAND__AGENT__MAX_TURNS`. Read `agent.log` of the run before you raise a limit. A run that loops will only loop longer.

## Parallel runs

`limits.maxParallelRuns` is 1 by default, so one agent run works at a time. This is advice and not a measured result: keep the value low unless you change the server settings.

`splash serve --help` of version 1.8.0 says that the server runs 4 requests at once by default (`--max-concurrent-requests`, from 1 to 8). It admits 32 requests, running or waiting, by default (`--queue-size`). More requests get the answer 503. More concurrent requests also make each one slower and need more memory.

## Limits

- No web search on a local role. `railhand best-practices update` exits with code 2 when `architect` uses the local model.
- No `localModel` in the mode `github-actions`. The start stops with exit code 2.
- Without `localModel.roles`, all roles use the local model. With `localModel.roles`, unlisted roles run in the cloud and keep their normal cloud budget and credential rules.
- The agent modules `cursor-cli` and `copilot-cli` are not supported.
- `railhand` does not start the server and does not watch it after the start.

## What was checked

The manual test TC-2221 ran real stories with a local model on 2026-12-14. The versions were Splash 1.8.0, `claude` 2.1.346, `pi` 1.10.0 and the model `unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M`. Each agent module ran one feature story on a test repository made from the fixture `node-mini`. Both stories reached `HUMAN_REVIEW` with a draft pull request. All gates were `PASSED` or `NOT_VERIFIED`. The cost was 0 in all 22 agent runs, and no key was in the run log.

These facts were also seen:

- The model left the section `## Change log` out of `profile.md` in 2 of 8 analysis runs, and one story was blocked. `railhand` now starts one repair run with the problem as feedback. It fixed the file in 5 of 5 tries. The sample is small.
- The model wrote a phrase, not a number, as the version of a technology. `railhand` now checks this and reads the first number of a phrase.
- `config show`, `plugin list` and `serve --setup` sent no request to the server. The file `~/.pi/agent/models.json` did not change.
- Mixed mode (`localModel.roles: [developer]` on Splash with other roles in the cloud through `pi`) passed a full live story run to `HUMAN_REVIEW`.
- A stopped or failing local server (`ECONNREFUSED`, closed socket, 429, 503, 504) was recorded with real `claude` and `pi` runs and classified as `transient`.

Not checked with a real model: a bug story, the providers `openai-compatible` and `anthropic-compatible`, the mode `service`, a server on another computer, a proxy, and Windows. The details are in `e2e/SMOKE.md` of the repository.

## Troubleshooting

The doctor prints a problem of the probe as `error: local model: <text>`. The other commands print `Start problem: <text>`. These are the texts. `<baseUrl>` is your address.

| Text | Cause | Fix |
|---|---|---|
| `No local model server answers at <baseUrl>. Start it first.` For Splash it ends with `For example: splash serve --model <Hugging Face repo ID>` | The server is down, still loading, or the address or port is wrong. No answer came in 5 seconds. | Start the server and wait until it is ready. Check `localModel.baseUrl`. |
| `The local model server at <baseUrl> is not ready (HTTP 503). Wait until it has loaded the model, then start railhand again` | The server runs but is loading the model or stopping. | Wait, then start `railhand` again. |
| `The local model server at <baseUrl> refused the key (HTTP 401)` or `(HTTP 403)` | The server needs a key and the key is wrong or missing. | Check the variable of `localModel.apiKeyEnv` and the key of the server. |
| `The variable <NAME> of localModel.apiKeyEnv is empty` | `localModel.apiKeyEnv` names a variable without a value. No request was sent. | Export the variable in the terminal that starts `railhand`, or delete `apiKeyEnv`. |
| `The local model server at <baseUrl> answered HTTP <status> for GET <path>` | The address is wrong, for example a path prefix is missing. Or the server is not a Splash server and has no `/health`. | Check `localModel.baseUrl`. For another server use `openai-compatible` or `anthropic-compatible`, which accept a 404 on `/health`. |
| `... gave an answer to GET /v1/models that railhand cannot read` | The answer is not JSON or has no list `data` with a text `id` in each item. | Check that the address is the server and not a web page or a proxy. |
| `The local model server at <baseUrl> serves no model` | The server runs but has no model loaded. | Load a model in the server. |
| `The server at <baseUrl> is not a Splash server. Set localModel.provider to openai-compatible or anthropic-compatible` | The provider is `splash`, but the answer is not from Splash. | Change `localModel.provider`. |
| `Set localModel.model. The server at <baseUrl> serves <n> models: <IDs>` | A server of another provider serves more than one model. | Set `localModel.model` to one of the IDs. |
| `Set localModel.contextWindow. The server at <baseUrl> does not report the context size of <model>` | The server of another provider does not tell the context size. | Set `localModel.contextWindow`. |
| `The model <m> of <key> is not served at <baseUrl>. Served: <IDs>` | The model name of `roles.<id>.model`, a role file, `agent.model` or `localModel.model` is not on the server. | Use one of the served IDs. The list shows at most 20. |
| `The agent module <id> cannot use a local model of provider <provider>. Use claude-code (splash, anthropic-compatible) or pi (splash, openai-compatible), or remove localModel` | The agent module and the provider do not fit. | Select a fitting module or provider, see [Requirements](#requirements). |
| `localModel is not allowed in mode github-actions. A GitHub runner has no local model server. Remove the block or use mode local or service` | The mode is `github-actions`. | Remove the block or change the mode. |
| `Write localModel.baseUrl without /v1` | The address ends with `/v1`. | Remove `/v1`. |

### Server down or model not served

When the server is down at the start, you get the first text of the table. Start it and run `railhand doctor`. When the server is up but serves another model, you get the text `The model <m> of <key> is not served`. Compare the served IDs in the message with your config.

### Proxy variables and NO_PROXY

A run gets only a short list of environment variables, and proxy variables are not on it. A proxy variable reaches the run only when you name it in `agent.buildCredentials` or in the `env` of the repository profile. In that case `railhand` adds the host of the server to `NO_PROXY` and `no_proxy`, so the call to the server does not go through the proxy. For a loopback address it adds `127.0.0.1`, `localhost` and `::1`. A `*` in `NO_PROXY` stays as it is. This rule is covered by the test TC-631. It was not checked with a real proxy.

### Slow runs

See [Slow runs](#slow-runs). A run that ends as `stalled` or `timeout` is a sign that the model needs more time. Read `agent.log` first.

### The server stops during a run

`railhand` does not watch the server after the start. When the server stops or restarts during a run, both `claude-code` and `pi` classify network errors (`ECONNREFUSED`, closed sockets, unknown hosts, timeouts) as `transient`. HTTP 429 and 5xx answers are also `transient`.

The Team Lead waits and retries up to `teamLead.maxTransientRetries` times before opening a breaker or blocking the story. If the story becomes `BLOCKED`, start the server again and run `railhand resume <key>`. See [claude-code troubleshooting](../../../modules/claude-code/docs/troubleshooting.md) or [pi troubleshooting](../../../modules/pi/docs/troubleshooting.md).

## Next steps

- [Configuration](configuration.md)
- [Replace modules](replace-modules.md)
- [Troubleshooting](troubleshooting.md)
