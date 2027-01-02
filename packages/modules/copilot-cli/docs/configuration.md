# copilot-cli: configuration

Use this page to select the module `copilot-cli`, to set its keys and to learn how it logs in. The module needs no secret in the config.

## Minimal example

Select the module with `modules.agent`. You can leave out the block `copilotCli`, because all of its keys are optional. Before you use the module, run `copilot login` once in a terminal. Your config file is `~/.railhand/config.yaml` by default.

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
| `copilotCli.toolFlags` | object | none | Flag lists that replace the flags of a tool profile. | no |
| `copilotCli.toolFlags.read-only` | list of text | none | Replaces the flags of the profile `read-only`. | no |
| `copilotCli.toolFlags.edit-build` | list of text | none | Replaces the flags of the profile `edit-build`. | no |
| `copilotCli.toolFlags.web-research` | list of text | none | Replaces the flags of the profile `web-research`. | no |
| `copilotCli.authPatterns` | list of text | none | Regular expressions for error texts that mean a login problem. | no |
| `copilotCli.transientPatterns` | list of text | none | Regular expressions for error texts that mean a short problem of the service. | no |

The module does not check `extraArgs`. A wrong flag shows only when a run fails. The CLI refuses an unknown option with exit code 1. The arguments of the module come first, so your arguments come last. Use them for a permission rule, for example `--allow-tool` with a rule that the CLI knows. The kinds of rule are `shell`, `write`, `read`, `url`, `memory` and the names of MCP servers. You can read them with `copilot help permissions`.

The CLI has one more flag that the module does not use. It is `--log-level`. You can pass it with `extraArgs`. The flags `--max-ai-credits` and `--usage-output-file` are set by the module.

### Settings that follow the CLI

The `copilot` program changes often. The keys of this section let you follow a change without a new version of the module (D-86). They have no value until you set them. They only add rules or replace a list. They never remove a rule that is built into the module.

`copilotCli.toolFlags` is an object. Its keys are the tool profiles `read-only`, `edit-build` and `web-research`. Each value is a list of CLI flags, and it replaces the flags that the module adds for that profile. A profile that you do not name keeps its built-in flags. The built-in flags are in [How it works](how-it-works.md#arguments-and-environment-of-a-run).

Example: a user allows only `npm` commands in code runs and not all tools. Keep `--allow-tool write`, because without it the agent cannot edit files or write `result.json`.

```yaml
copilotCli:
  toolFlags:
    edit-build: [--allow-tool, "shell(npm:*)", --allow-tool, write]
```

`copilotCli.authPatterns` and `copilotCli.transientPatterns` are lists of regular expressions written as text. Each one has at most 200 characters. The start checks that it is valid, and a bad one stops the start with `Must be a regular expression`. A pattern is matched without regard to case. A text of an error that matches `authPatterns` gives a `permanent` error. A match with `transientPatterns` gives a `transient` error. The module checks the transient rules first, then the login rules and the model rule.

Example: a new CLI version prints a new login text.

```yaml
copilotCli:
  authPatterns: ["please sign in again"]
  transientPatterns: ["service is busy"]
```

Warning: a config that replaces flags can make a run weaker or stronger. An empty list for `read-only` removes the deny rule for the shell. The read-only guard of the engine still applies to the runs that must not change the checkout.

The module also uses these keys of the core. They are not keys of the module, and the core checks them.

| Key | Used by the module | Meaning |
|---|---|---|
| `modules.agent` | yes | Write `copilot-cli` to select the module. |
| `agent.timeoutMinutes` | yes | The most minutes of one run. The default is 90. The module gives it to `ctx.exec`, which stops the process. |
| `agent.stallMinutes` | yes | The minutes without output after which a run is stopped. The default is 10. The time does not count while a tool of the agent runs. |
| `agent.model` | yes | The default model. It becomes the flag `--model`. Empty means that no flag is passed. |
| `agent.effort` | yes | The default effort. It becomes the flag `--reasoning-effort`. Empty or `default` means that no flag is passed. |
| `roles.<role id>.model` | yes | The model of one role. It wins over `agent.model`. |
| `roles.<role id>.effort` | yes | The effort of one role. It wins over `agent.effort`. |
| `agent.buildCredentials` | indirectly | Names of variables that the agent process may see. See the next section. |
| `agent.maxTurns` | no | The CLI has no turn limit, so the module cannot enforce it. |
| `agent.maxCostUsd` | yes | The module passes it as `--max-ai-credits` (`max(30, ceil(USD * 100))`). The CLI accepts at least 30 credits. A run that reaches the limit without a result blocks the story. |

The model name goes to the CLI as it is. The value `auto` lets the CLI choose a model. The effort must be one of these levels: `none`, `minimal`, `low`, `medium`, `high`, `xhigh` and `max`. The start stops for another level with a message such as `agent.effort has the effort "x", which the agent module does not know`. The CLI 1.0.122 also refuses a level that is not in this list, with exit code 1. A code comment says that the CLI refuses levels that the chosen model does not accept. This page did not check it. A model that your account cannot use gives the text `Model "<name>" is not available.` and a `permanent` error.

## Environment variables and secrets

A variable `RAILHAND__<PATH>` sets a config key. Write the name in upper case. Use two underscores between levels and one underscore between the words of a key name. A value is read as YAML. A variable wins over the config file.

| Key | Environment variable |
|---|---|
| `copilotCli` | `RAILHAND__COPILOT_CLI` holds the whole block as YAML, for example `{command: copilot, extraArgs: []}` |
| `copilotCli.command` | `RAILHAND__COPILOT_CLI__COMMAND` |
| `copilotCli.extraArgs` | `RAILHAND__COPILOT_CLI__EXTRA_ARGS` holds a YAML list, for example `["--flag", "value"]` |
| `copilotCli.toolFlags` | `RAILHAND__COPILOT_CLI__TOOL_FLAGS` holds an object as YAML, for example `{edit-build: [--allow-all-tools]}` |
| `copilotCli.toolFlags.read-only` | `RAILHAND__COPILOT_CLI__TOOL_FLAGS__READ_ONLY` holds a YAML list |
| `copilotCli.toolFlags.edit-build` | `RAILHAND__COPILOT_CLI__TOOL_FLAGS__EDIT_BUILD` holds a YAML list |
| `copilotCli.toolFlags.web-research` | `RAILHAND__COPILOT_CLI__TOOL_FLAGS__WEB_RESEARCH` holds a YAML list |
| `copilotCli.authPatterns` | `RAILHAND__COPILOT_CLI__AUTH_PATTERNS` holds a YAML list of text |
| `copilotCli.transientPatterns` | `RAILHAND__COPILOT_CLI__TRANSIENT_PATTERNS` holds a YAML list of text |
| `modules.agent` | `RAILHAND__MODULES__AGENT` |
| `agent.timeoutMinutes` | `RAILHAND__AGENT__TIMEOUT_MINUTES` |
| `agent.stallMinutes` | `RAILHAND__AGENT__STALL_MINUTES` |
| `agent.model` | `RAILHAND__AGENT__MODEL` |
| `agent.effort` | `RAILHAND__AGENT__EFFORT` |

The whole block, the lists and the object forms were checked with `railhand config show`. The variable of a profile uses an underscore and matches the key with a dash. For example `READ_ONLY` matches `read-only`. A value for `extraArgs` that is not a list stops the start with `copilotCli.extraArgs: Invalid input: expected array, received string`. Set the variables in the terminal where you run `railhand`.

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

The module needs no secret and has no key for a secret. The program `copilot` uses the login that you made with `copilot login`.

By default each run has its own config folder, so your settings in `~/.copilot` do not reach the run (see [Isolation of a run](how-it-works.md#isolation-of-a-run)). To load them, set [`agent.loadUserSettings`](../../../core-engine/docs/guide/agent-settings.md). Else the module copies only these keys into it:

| File | Keys | Why |
|---|---|---|
| `config.json` | `loggedInUsers`, `lastLoggedInUser`, `authTokens`, `copilotTokens` | The sign-in. The token is in the system keychain. `authTokens`, or `copilotTokens` of an older sign-in, holds it only without a keychain. |
| `settings.json` | `proxyUrl`, `proxyKerberosServicePrincipal` | A computer behind a proxy needs them. |
| `settings.json` | `deniedUrls`, `autoUpdate` | Your blocked URLs stay blocked, and your choice about updates of the CLI stays. |

The module also writes `connectors: false` into the `settings.json` of the run, so the run cannot use the services that you connected to your GitHub account.

Your own `model`, `effortLevel`, `fusionTier`, custom model providers, sandbox and other settings do not apply. Set the model with `agent.model` or `roles.<id>.model`. When your Copilot folder is not `~/.copilot`, name `COPILOT_HOME` in `agent.buildCredentials`.

The engine starts the program with a short list of variables. The list has `PATH`, `HOME`, `USER`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `TEMP`, `TMP`, `SystemRoot`, `ComSpec`, `PATHEXT`, `LANG` and `TERM`. On Windows it also has `SystemDrive`, `windir`, `ProgramData`, `ProgramFiles`, `ProgramFiles(x86)` and `CLAUDE_CODE_GIT_BASH_PATH`. The module adds `COPILOT_SKILLS_DIRS` and the variables of the isolation. Any other variable of your shell does not reach the program. This includes a token variable. It also includes `COPILOT_SYSTEM_PROXY`, so name it in `agent.buildCredentials` when your computer needs it.

The CLI can also read a token from a variable. These are the names in the order of precedence:

| Variable | Order |
|---|---|
| `COPILOT_GITHUB_TOKEN` | first |
| `GH_TOKEN` | second |
| `GITHUB_TOKEN` | third |

The engine passes such a variable to the program only when the config lists its name in the core key `agent.buildCredentials`. It takes the names of variables, never values. Note that a name in `agent.buildCredentials` is also visible to the commands of a repository profile.

A login by a token variable alone was not tested. A test with a wrong `COPILOT_GITHUB_TOKEN` did not fail, because the CLI kept its stored login. So this page cannot say that a variable replaces the stored login.

Warning: `copilot login` and a real agent run use your Copilot license and may cost money. Do not run a story only to test the login. Use `railhand doctor` to test that the program starts. It does not test the login.

## Full example

This config sets every key of the block and the core keys that the module uses. The model and the effort of the role `developer` are set. The other roles use the defaults of `agent`.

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
  toolFlags:
    read-only: [--deny-tool, shell, --allow-tool, write]
    edit-build: [--allow-tool, "shell(npm:*)", --allow-tool, write]
    web-research: [--deny-tool, shell, --allow-tool, write, --allow-tool, url]
  authPatterns: ["please sign in again"]
  transientPatterns: ["service is busy"]
markdown: { dir: ~/railhand }
```

The model name `gpt-5` is a placeholder from the tests of the module. Use a model that your license allows. Run `railhand config show` to check the result.

## Next steps

- [How it works](how-it-works.md)
- [Troubleshooting](troubleshooting.md)
- [Configuration of the whole system](../../../core-engine/docs/guide/configuration.md)
