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

### DeepSeek cloud example

The DeepSeek cloud path uses the built-in provider `deepseek` and a model from its catalog:

```yaml
# example-config
modules:
  agent: pi

pi:
  provider: deepseek
  authEnv: DEEPSEEK_API_KEY

agent:
  model: deepseek-flash
```

`pi.provider` is the ID of the built-in provider `deepseek` in `pi`. `pi.authEnv` names the environment variable that `railhand` may pass to `pi`. It does not contain the key. For the built-in DeepSeek provider the variable name is `DEEPSEEK_API_KEY`. `pi.provider` is required whenever `pi.authEnv` is set.

A cloud run with `pi.authEnv` needs a model. Set `agent.model` or `roles.<role>.model`. Without a model the run fails before `pi` starts with `pi needs a model when pi.authEnv is set. Set agent.model or the model of the role`.

For the tested `pi` 1.10.0 the bundled DeepSeek catalog contains the model IDs `deepseek-flash` and `deepseek-v4-pro`. The model list depends on the installed `pi` version. Verify the ID with `pi --list-models deepseek` or the model picker.

The table [Modes and the local model](#modes-and-the-local-model) shows in which modes these two keys are required.

## All keys

The block is `pi`. It is strict, so an unknown key stops the start.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `pi` | object | all defaults | The block of the module. | no |
| `pi.command` | text | `pi` | The program to start. Use a name on `PATH` or an absolute path. | no |
| `pi.provider` | text | none | The provider of a cloud run, for example `anthropic` or `deepseek`. | when `pi.authEnv` is set |
| `pi.authEnv` | variable name | none | The name of the variable that holds the key of the provider. Never write the key here. | in `github-actions`, and in `service` unless every role is local (`localModel` without `roles`) |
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

With `localModel` and no `localModel.roles`, every role uses the local model. With `localModel.roles`, only the listed roles use it and the other roles run in the cloud. This is mixed mode.

| Mode | Without `localModel` | `localModel` without `roles` | `localModel` with `roles` |
|---|---|---|---|
| `local` | `pi.authEnv` is optional. Without it `pi` uses your own login. | Every run uses the local server. | The listed roles use the local server. For the cloud roles `pi.authEnv` is optional. |
| `service` | `pi.authEnv` and `pi.provider` are required. | Every run uses the local server. No key is needed. | `pi.authEnv` and `pi.provider` are required, for the cloud roles. |
| `github-actions` | `pi.authEnv` and `pi.provider` are required. | Not allowed. The start stops. | Not allowed. The start stops. |

The keys of `localModel` are in the [configuration page of the guide](../../../core-engine/docs/guide/configuration.md). The core also reads these keys:

| Key | What the module does with it |
|---|---|
| `agent.model` | The default model. A cloud run with `pi.authEnv` needs a model. |
| `roles.<id>.model` | The model of one role. |
| `agent.effort` and `roles.<id>.effort` | One of `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`. The module passes it as `--thinking`. |
| `agent.maxTurns` | The run stops when a turn would start after this many turns. |
| `agent.maxCostUsd` | A cloud run stops when its cost is over this value. A local run has no cost limit. |
| `agent.timeoutMinutes` and `agent.stallMinutes` | The time limit and the stall limit of one run. |
| `agent.loadUserSettings` | Loads your extensions, MCP servers, skills and prompt templates in a run, see [`agent.loadUserSettings`](../../../core-engine/docs/guide/agent-settings.md). |

### localModel is not the DeepSeek cloud path

`localModel` is for a model server that you run and that uses an OpenAI-compatible or Anthropic-compatible API. `railhand` probes it and gives the run a local target. A `localModel` run reports cost 0 and has no cost limit. `localModel` is refused in `github-actions` mode. Do not use `localModel` for `https://api.deepseek.com`.

For the DeepSeek API use the cloud path through `pi.provider`, `pi.authEnv` and `agent.model`. The cloud run uses `agent.maxCostUsd` and `limits.maxStoryCostUsd`. See [Run railhand with a local model](../../../core-engine/docs/guide/local-model.md).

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
export DEEPSEEK_API_KEY="<key>"   # your key
```

Windows (PowerShell):

```powershell
$env:DEEPSEEK_API_KEY = "<key>"   # your key
```

The engine gives `pi` only a short list of variables and the one that `pi.authEnv` names. For a local server with a key, name the variable in `localModel.apiKeyEnv`. The file `models.json` then holds `$<name>` and never the value.

### Where the API key comes from

On macOS and Linux, and in Git Bash, set the variable with `export DEEPSEEK_API_KEY="<key>"`. You can also load a file that contains `export` lines with `source <file>` or `. <file>`. In PowerShell, set it with `$env:DEEPSEEK_API_KEY = "<key>"`.

The variable must be present in the terminal or service that starts `railhand`. A new terminal, scheduled task or service needs its own copy of the environment. `railhand` does not read a `.env` file automatically. A file with `export` lines is a shell script. It works only after the shell loads it. In PowerShell use `$env:` syntax or a PowerShell loader.

Do not put the key in the YAML file. Do not commit it. A `.env` file inside a repository checkout can be read by the agent with its file tools. Keep the key file outside checkouts or use an external secret store.

For GitHub Actions, the workflow maps a secret in `env:`. See [DeepSeek key in GitHub Actions](../../../cli/docs/github-actions.md#deepseek-key-in-github-actions).

### What pi reads with pi.authEnv

A key saved only with `/login` in `pi`, or only in the global `~/.pi/agent/models.json`, is not used by a run with `pi.authEnv`.

Without `pi.authEnv` in `local` mode, `pi` uses the user's own agent folder. In that case the railhand sandbox does not pass a shell `DEEPSEEK_API_KEY` unless `agent.buildCredentials` names it. For a reproducible API-key setup, set `pi.authEnv`.

Your agent folder also holds `settings.json`, and `pi` reads it in such a run, with `agent.loadUserSettings` and without it. Its keys `shellPath` and `shellCommandPrefix` change the shell of the run. Your shell setup can then reach the run, and your own `git` can come before the `git` wrapper of `railhand`. `railhand doctor` warns about these two keys. Remove them there, or set `pi.authEnv` and `pi.provider`.

For the private agent folder, extensions and custom providers, see [How it works](how-it-works.md#limits-and-safety). For common problems and their fixes, see [Troubleshooting](troubleshooting.md#common-problems).

## Full example

This config runs a cloud provider in `service` mode, with a model for one role and shorter time limits than the defaults. The model names are examples. Use names that your provider accepts.

The tracker is `atlassian`, because the tracker `markdown` works in `local` mode only. The blocks `atlassian`, `jira` and `confluence` are explained in the [configuration page of atlassian](../../atlassian/docs/configuration.md). To open pull requests, also add a `codeHosts` block, as in [service.yaml](../../../cli/examples/config/service.yaml).

```yaml
# example-config
mode: service
user: { name: railhand-bot, email: railhand-bot@yourcompany.example }
modules: { tracker: atlassian, agent: pi }
repositories: { roots: [~/projects] }
atlassian:
  siteUrl: https://yourcompany.atlassian.net
  auth:
    method: api-token
    emailEnv: RAILHAND_ATLASSIAN_EMAIL
    tokenEnv: RAILHAND_ATLASSIAN_TOKEN
jira:
  projects:
    PAY: {}
confluence:
  basePageId: "123456789"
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
