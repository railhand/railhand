# copilot-cli: configuration

Use this page to select the module `copilot-cli`, to set its two keys and to learn how it logs in. The module needs no secret in the config.

## Minimal example

Select the module with `modules.agent`. You can leave out the block `copilotCli`, because both of its keys have defaults. Before you use the module, run `copilot login` once in a terminal. Your config file is `~/.railhand/config.yaml` by default.

```yaml
# example-config
mode: local
user: { name: jdoe }
modules: { tracker: markdown, agent: copilot-cli }
repositories: { roots: [~/projects] }
markdown: { dir: ~/railhand }
```

The module works in `local` mode only. In another mode, the start stops with this message: `Module copilot-cli does not support the mode github-actions (it supports local)`.

## All keys

The block is `copilotCli`. All keys are optional, and no key is required. The block is strict, so an unknown key stops the start. Two examples of that message are `copilotCli.nope: unknown key copilotCli.nope` and `copilotCli.authEnv: unknown key copilotCli.authEnv`.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `copilotCli` | block | all defaults | The block of the module. You can leave it out. | no |
| `copilotCli.command` | text, at least 1 character | `copilot` | The program to start. Write a name on `PATH` or a full path. | no |
| `copilotCli.extraArgs` | list of text | `[]` | Arguments that the module adds at the end of every agent run. The version check does not use them. | no |

The module does not check `extraArgs`. A wrong flag shows only when a run fails. The arguments of the module come first, so your arguments come last. Use them for a permission rule, for example `--allow-tool` with a rule that the CLI knows.

The module also uses these keys of the core. They are not keys of the module, and the core checks them.

| Key | Used by the module | Meaning |
|---|---|---|
| `modules.agent` | yes | Write `copilot-cli` to select the module. |
| `agent.timeoutMinutes` | yes | The most minutes of one run. The default is 90. The module gives it to `ctx.exec`, which stops the process. |
| `agent.stallMinutes` | yes | The minutes without output after which a run is stopped. The default is 10. |
| `agent.model` | yes | The default model. It becomes the flag `--model`. Empty means that no flag is passed. |
| `agent.effort` | yes | The default effort. It becomes the flag `--reasoning-effort`. Empty or `default` means that no flag is passed. |
| `roles.<role id>.model` | yes | The model of one role. It wins over `agent.model`. |
| `roles.<role id>.effort` | yes | The effort of one role. It wins over `agent.effort`. |
| `agent.buildCredentials` | indirectly | Names of variables that the agent process may see. See the next section. |
| `agent.maxTurns` | no | The CLI has no turn limit, so the module cannot enforce it. |
| `agent.maxCostUsd` | no | The CLI has no cost limit, so the module cannot enforce it. |

The model name goes to the CLI as it is. The effort must be one of these levels: `none`, `minimal`, `low`, `medium`, `high`, `xhigh` and `max`. The start stops for another level with a message such as `agent.effort has the effort "x", which the agent module does not know`. A code comment says that the CLI also refuses levels that the chosen model does not accept. This page did not check it. The models that your license allows were not checked either.

## Environment variables and secrets

A variable `RAILHAND__<PATH>` sets a config key. Write the name in upper case. Use two underscores between levels and one underscore between the words of a key name. A value is read as YAML. A variable wins over the config file.

| Key | Environment variable |
|---|---|
| `copilotCli` | `RAILHAND__COPILOT_CLI` holds the whole block as YAML, for example `{command: copilot, extraArgs: []}` |
| `copilotCli.command` | `RAILHAND__COPILOT_CLI__COMMAND` |
| `copilotCli.extraArgs` | `RAILHAND__COPILOT_CLI__EXTRA_ARGS` holds a YAML list, for example `["--flag", "value"]` |
| `modules.agent` | `RAILHAND__MODULES__AGENT` |
| `agent.timeoutMinutes` | `RAILHAND__AGENT__TIMEOUT_MINUTES` |
| `agent.stallMinutes` | `RAILHAND__AGENT__STALL_MINUTES` |
| `agent.model` | `RAILHAND__AGENT__MODEL` |
| `agent.effort` | `RAILHAND__AGENT__EFFORT` |

A value for `extraArgs` that is not a list stops the start with `copilotCli.extraArgs: Invalid input: expected array, received string`. Set the variables in the terminal where you run `railhand`.

macOS:

```bash
export RAILHAND__COPILOT_CLI__COMMAND=/usr/local/bin/copilot
railhand config show
```

Linux:

```bash
export RAILHAND__COPILOT_CLI__COMMAND=/usr/local/bin/copilot
railhand config show
```

Windows (PowerShell):

```powershell
$env:RAILHAND__COPILOT_CLI__COMMAND = "C:\Tools\copilot\copilot.cmd"
railhand config show
```

The paths above are only examples. The command `railhand config show` prints each key with its source, for example `env:RAILHAND__COPILOT_CLI__COMMAND`.

### How the module logs in

The module needs no secret and has no key for a secret. It names no environment variable and reads none. The program `copilot` uses the login that you made with `copilot login`. The module does not know where the CLI keeps this login, and this page did not check it.

The engine starts the program with a short list of variables. The list has `PATH`, `HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `TEMP`, `TMP`, `SystemRoot`, `ComSpec`, `PATHEXT`, `LANG` and `TERM`. The engine adds `COPILOT_SKILLS_DIRS`. Any other variable of your shell does not reach the program. This includes a token variable.

A token variable for the CLI is possible only through the core key `agent.buildCredentials`. It takes the names of variables, never values. The README says that the CLI can read a GitHub token by itself. The repository does not name the variable, and this page did not check it. Note that a name in `agent.buildCredentials` is also visible to the commands of a repository profile.

Warning: `copilot login` and a real agent run use your Copilot license and may cost money. Do not run a story only to test the login. Use `railhand doctor` to test that the program starts. It does not test the login.

## Full example

This config sets both keys of the block and the core keys that the module uses. The model and the effort of the role `developer` are set. The other roles use the defaults of `agent`.

```yaml
# example-config
mode: local
user: { name: jdoe }
modules: { tracker: markdown, agent: copilot-cli }
repositories: { roots: [~/projects] }
agent:
  timeoutMinutes: 60
  stallMinutes: 10
  effort: medium
roles:
  developer:
    model: gpt-5
    effort: high
copilotCli:
  command: copilot
  extraArgs: []
markdown: { dir: ~/railhand }
```

The model name `gpt-5` is a placeholder from the tests of the module. Use a model that your license allows. Run `railhand config show` to check the result.

## Next steps

- [How it works](how-it-works.md)
- [Troubleshooting](troubleshooting.md)
- [Configuration of the whole system](../../../core-engine/docs/guide/configuration.md)
