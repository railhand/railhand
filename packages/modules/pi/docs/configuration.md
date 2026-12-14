# pi: configuration

Use this page to select the module `pi`, to set the keys of its block and to run it with a cloud provider or with a local model. The module has one block of its own, `pi`. The local model has its own core block, `localModel`.

## Minimal example

The shortest setup in `local` mode runs `pi` with your own login. The default config file is `~/.railhand/config.yaml`.

```yaml
# example-config
mode: local
user: { name: jdoe }
modules: { tracker: markdown, agent: pi }
repositories: { roots: [~/projects] }
markdown: { dir: ~/railhand }
```

To use a local model, add the block `localModel`. The block needs only the provider for Splash:

```yaml
# example-config
mode: local
user: { name: jdoe }
modules: { tracker: markdown, agent: pi }
repositories: { roots: [~/projects] }
markdown: { dir: ~/railhand }
localModel: { provider: splash }
```

## All keys

The block is `pi`. It is strict, so an unknown key stops the start.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `pi` | object | all defaults | The block of the module. | no |
| `pi.command` | text | `pi` | The program to start. Use a name on `PATH` or an absolute path. | no |
| `pi.provider` | text | none | The provider of a cloud run, for example `anthropic`. | when `pi.authEnv` is set |
| `pi.authEnv` | variable name | none | The name of the variable that holds the key of the provider. Never write the key here. | in `github-actions` and `service` without a local model |
| `pi.extraArgs` | list of text | none | Arguments that the module adds at the end of every call. | no |
| `pi.tools` | object | none | A list of tools for `read-only` or `edit-build`. It replaces the built-in list of that profile. | no |
| `pi.authPatterns` | list of text | none | Regular expressions for error texts that mean a login problem. | no |
| `pi.transientPatterns` | list of text | none | Regular expressions for error texts that mean a short problem of the service. | no |

### Refused arguments

`pi.extraArgs` must not change the isolation, the tools, the provider, the mode or the session of a run. The start stops with a message that names the flag. These flags are refused, each with its short form:

```text
--approve  --no-approve  --extension  --no-extensions  --no-mcp  --agent-dir  --api-key
--provider  --mode  --print  --tools  --exclude-tools  --no-tools  --no-builtin-tools
--skill  --no-skills  --no-context-files  --continue  --resume  --session  --session-id
--session-dir  --no-session  --fork  --offline
```

An entry such as `--provider=openai` or `-efoo` is refused too.

### Tools

The built-in tools of the profile `read-only` are `read`, `grep`, `find`, `ls` and `write`. The profile `edit-build` adds `edit` and `bash`, and `powershell` on Windows. The keys `pi.tools.read-only` and `pi.tools.edit-build` replace the list of one profile. A replaced `read-only` list always keeps `write`, because every run writes `result.json`. The key `web-research` is refused, because `pi` has no web search tool.

### Modes and the local model

| Mode | Without `localModel` | With `localModel` |
|---|---|---|
| `local` | `pi.authEnv` is optional. Without it `pi` uses your own login. | The run uses the local server. |
| `service` | `pi.authEnv` and `pi.provider` are required. | The run uses the local server. No key is needed. |
| `github-actions` | `pi.authEnv` and `pi.provider` are required. | Not allowed. The start stops. |

The keys of `localModel` are in the [configuration page of the guide](../../../core-engine/docs/guide/configuration.md). The core also reads these keys:

| Key | What the module does with it |
|---|---|
| `agent.model` | The default model. A cloud run with `pi.authEnv` needs a model. |
| `roles.<id>.model` | The model of one role. |
| `agent.effort` and `roles.<id>.effort` | One of `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`. The module passes it as `--thinking`. |
| `agent.maxTurns` | The run stops when a turn would start after this many turns. |
| `agent.maxCostUsd` | A cloud run stops when its cost is over this value. A local run has no cost limit. |
| `agent.timeoutMinutes` and `agent.stallMinutes` | The time limit and the stall limit of one run. |

## Environment variables and secrets

A variable `RAILHAND__<PATH>` sets a config key. Use two underscores between levels and one underscore between words. A variable wins over the config file.

| Key | Variable |
|---|---|
| `pi.command` | `RAILHAND__PI__COMMAND` |
| `pi.provider` | `RAILHAND__PI__PROVIDER` |
| `pi.authEnv` | `RAILHAND__PI__AUTH_ENV` |
| `pi.extraArgs` | `RAILHAND__PI__EXTRA_ARGS` holds a YAML list |
| `pi.authPatterns` | `RAILHAND__PI__AUTH_PATTERNS` holds a YAML list of text |
| `pi.transientPatterns` | `RAILHAND__PI__TRANSIENT_PATTERNS` holds a YAML list of text |

The config holds the name of the variable that has the key, never the key. For a cloud run, export the key in the shell that runs `railhand`:

macOS and Linux:

```bash
export ANTHROPIC_API_KEY=...   # your key
```

Windows (PowerShell):

```powershell
$env:ANTHROPIC_API_KEY = "..."   # your key
```

The engine gives `pi` only a short list of variables and the one that `pi.authEnv` names. For a local server with a key, name the variable in `localModel.apiKeyEnv`. The file `models.json` then holds `$<name>` and never the value.

## Full example

This config runs a cloud provider in `service` mode, with a model for one role and shorter time limits than the defaults. The model names are examples. Use names that your provider accepts.

```yaml
# example-config
mode: service
user: { name: jdoe }
modules: { tracker: markdown, agent: pi }
repositories: { roots: [~/projects] }
markdown: { dir: ~/railhand }
pi:
  command: pi
  provider: anthropic
  authEnv: ANTHROPIC_API_KEY
  extraArgs: []
  tools:
    read-only: [read, grep, find, ls]
  authPatterns: ["please sign in again"]
  transientPatterns: ["service is busy"]
agent:
  model: claude-sonnet-4-5
  effort: medium
  timeoutMinutes: 45
  stallMinutes: 5
roles:
  quality-engineer:
    model: claude-opus-4-5
```

## Next steps

- [How it works](how-it-works.md)
- [Troubleshooting](troubleshooting.md)
- [Configuration of the whole system](../../../core-engine/docs/guide/configuration.md)
