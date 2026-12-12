# cursor-cli: configuration

Use this page to select the module `cursor-cli`, to set the program name and to set the core keys that change how it runs. The module has one block of its own, `cursorCli`, with one key.

## Minimal example

Select the module in `modules.agent`. You can leave out the `cursorCli` block. Then the module uses the program `agent` and falls back to `cursor-agent`. The default config file is `~/.railhand/config.yaml`.

```yaml
# example-config
mode: local
user: { name: jdoe }
modules: { tracker: markdown, agent: cursor-cli }
repositories: { roots: [~/projects] }
markdown: { dir: ~/railhand }
```

The mode must be `local`. The module needs no secret, because it uses the login that you made with `agent login`.

## All keys

The block is `cursorCli`. It is strict, so an unknown key stops the start with a message such as `[step 9] cursorCli.foo: unknown key cursorCli.foo`.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `cursorCli` | object | all defaults | The block of the module. | no |
| `cursorCli.command` | text, at least one character | `agent` | The program to start. Use a name on `PATH` or an absolute path. | no |

The default `agent` has a fallback. When `agent --version` cannot start, the module tries `cursor-agent`. A value that you set has no fallback. If your program is not found, the module does not try the other name.

The module also reads some core keys. You set them outside the block `cursorCli`.

| Key | Default | What the module does with it |
|---|---|---|
| `agent.model` | empty | The default model of every role. The engine passes it to the CLI as `--model`. Empty means the default of the CLI. |
| `roles.<id>.model` | empty | The model of one role. It wins over `agent.model`. |
| `agent.timeoutMinutes` | `90` | The time limit of one run. The run ends with the outcome `timeout`. |
| `agent.stallMinutes` | `10` | The time without any output after which the run ends as `stalled`. |
| `agent.maxTurns` | `80` | No effect. The CLI has no flag for turns. |
| `agent.maxCostUsd` | `10` | No effect. The CLI has no flag for a budget. |
| `agent.effort` | empty | No effect. The module has no effort levels, so it ignores this default. |
| `roles.<id>.effort` | empty | The engine refuses it at the start. Remove it or write the word `default`. |

Cursor puts the effort and the context size into the text of the model. The module passes the text unchanged. Write the form that your CLI accepts in `agent.model` or `roles.<id>.model`, for example `claude-opus-4-8[context=1m,effort=high]`. The example comes from the README and from decision D-63. No test passes a model name to a real CLI, so check the name with your own CLI first.

## Environment variables and secrets

A variable `RAILHAND__<PATH>` sets a config key. Use two underscores between levels and one underscore between words. The names are compared without case. A variable wins over the config file.

| Key | Variable |
|---|---|
| `cursorCli` | `RAILHAND__CURSOR_CLI` holds the whole block as YAML, for example `{command: cursor-agent}` |
| `cursorCli.command` | `RAILHAND__CURSOR_CLI__COMMAND` |
| `agent.model` | `RAILHAND__AGENT__MODEL` |
| `agent.timeoutMinutes` | `RAILHAND__AGENT__TIMEOUT_MINUTES` |
| `agent.stallMinutes` | `RAILHAND__AGENT__STALL_MINUTES` |
| `roles.<id>.model` | `RAILHAND__ROLES__<ID>__MODEL`, for example `RAILHAND__ROLES__QUALITY_ENGINEER__MODEL` |

Every key of the block can be set by a variable. Set the program for one shell and look at the result:

macOS and Linux:

```bash
export RAILHAND__CURSOR_CLI__COMMAND=cursor-agent
railhand config show
```

Windows (PowerShell):

```powershell
$env:RAILHAND__CURSOR_CLI__COMMAND = "cursor-agent"
railhand config show
```

The line `cursorCli.command` of the output ends with `env:RAILHAND__CURSOR_CLI__COMMAND`. A wrong name stops with `No config key matches this variable`.

The module needs no secret and has no key that names a secret variable. It reads no environment variable of its own. The login is the one of the Cursor CLI. Make it once:

```bash
agent login
```

The engine gives the CLI only a short list of variables. These are `PATH`, `HOME` and a few system names. The CLI finds its login through them. Variables with a name that looks like a secret, such as one with `KEY` or `TOKEN` in it, never reach the CLI. Names that start with `RAILHAND_` never reach it either. The module has no setting for an API key, and no test covers one.

## Full example

This config uses the program name and a default model. It also sets a model for one role and shorter time limits than the defaults. The model names are examples. Use names that your own CLI accepts.

```yaml
# example-config
mode: local
user: { name: jdoe, email: jdoe@yourcompany.example }
modules: { tracker: markdown, agent: cursor-cli }
repositories: { roots: [~/projects] }
markdown: { dir: ~/railhand }
cursorCli:
  command: agent
agent:
  model: "claude-opus-4-8[context=1m,effort=high]"
  timeoutMinutes: 45
  stallMinutes: 5
roles:
  quality-engineer:
    model: gpt-5
```

The keys `agent.maxTurns` and `agent.maxCostUsd` stay at their defaults, because the CLI ignores them. Do not write `effort` in a role. The module cannot pass it.

## Next steps

- [How it works](how-it-works.md)
- [Troubleshooting](troubleshooting.md)
- [Configuration of the whole system](../../../core-engine/docs/guide/configuration.md)
