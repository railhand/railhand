# claude-code: configuration

Use this page to set the keys of the block `claudeCode`, to name the credential of the agent and to set each key from the environment. The module needs no key in `local` mode. Three optional keys let you follow a change of the `claude` program.

## Minimal example

In `local` mode the module uses your own login of Claude Code. You can leave out the whole block `claudeCode`. The example below only makes the choice of the agent visible. Put it in your config file, which is `~/.railhand/config.yaml` by default.

```yaml
# example-config
modules: { agent: claude-code }
claudeCode: { command: claude }
```

In `github-actions` and `service` mode, the block must name the variable of the credential:

```yaml
claudeCode: { authEnv: CLAUDE_CODE_OAUTH_TOKEN }
```

The block is strict. An unknown key stops the start with a message such as `claudeCode.foo: unknown key claudeCode.foo`.

## All keys

The module reads the block `claudeCode`. The schema checks each key when `railhand` starts. The table has the key, the type, the default, the meaning and if the key is required.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `claudeCode` | object | all defaults | The block of the module. Without it, the module uses `command: claude` and `extraArgs: []`. The other keys have no value. | no |
| `claudeCode.command` | text, not empty | `claude` | The program to start. Use a name on `PATH` or an absolute path. | no |
| `claudeCode.authEnv` | variable name | none | The name of the environment variable that holds the credential. Never write the credential here. | no in `local`, yes in `github-actions` and `service` |
| `claudeCode.extraArgs` | list of text | `[]` | Arguments that the module adds at the end of every `claude` call. The value `--bare` stops the start. | no |
| `claudeCode.allowedTools` | object | none | Tool lists that replace the built-in list of a profile. | no |
| `claudeCode.allowedTools.read-only` | list of text | none | Replaces the tools of the profile `read-only`. | no |
| `claudeCode.allowedTools.edit-build` | list of text | none | Replaces the tools of the profile `edit-build`. | no |
| `claudeCode.allowedTools.web-research` | list of text | none | Replaces the tools of the profile `web-research`. | no |
| `claudeCode.authPatterns` | list of text | none | Regular expressions for error texts that mean a login problem. | no |
| `claudeCode.transientPatterns` | list of text | none | Regular expressions for error texts that mean a short problem of the service. | no |

### `claudeCode.command`

The module starts this program for every run and for the check. On macOS and Linux, a name on `PATH` or a path such as `/usr/local/bin/claude` works. On Windows, a path to a `.cmd` file such as `C:\Tools\claude.cmd` also works, because the `exec` helper of the engine runs it through `cmd.exe`.

### `claudeCode.authEnv`

The value is the name of a variable, such as `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN`. The name must start with a capital letter and have only capital letters, digits and `_`. Any other value stops the start with `Must be an environment variable name such as ANTHROPIC_API_KEY`.

| Mode | Is `authEnv` needed | What happens without it |
|---|---|---|
| `local` | no | The program uses the login of the person who runs `railhand`. |
| `github-actions` | yes | The module stops at start with `claudeCode.authEnv is required in mode github-actions`. |
| `service` | yes | The module stops at start with `claudeCode.authEnv is required in mode service`. |

The key does two things. It names the variable that `railhand doctor` checks in the server modes. It also tells the sandbox of the engine which variable the agent may see. The agent gets only that variable and a short list of basic names such as `PATH` and `HOME`. A variable `ANTHROPIC_API_KEY` in your terminal does not reach the agent when `authEnv` names another variable.

Do not choose a name that starts with `RAILHAND_`. The sandbox never passes such a name to the agent, so the credential would not arrive.

When every role uses the local model (`localModel` without `localModel.roles`), `authEnv` is not needed in any mode. Such a run uses the local server and no cloud credential. With `localModel.roles` (mixed mode), `service` mode still needs `authEnv` for the cloud roles.

You can set `authEnv` in `local` mode too. Then the run uses that credential and not your login. The module does not check the variable in `local` mode.

### `claudeCode.extraArgs`

The module puts these arguments after all its own arguments. It checks only one thing. The value `--bare` stops the start with the message `claudeCode.extraArgs: The argument --bare is not allowed (D-11)`. The spec says that `--bare` drops the OAuth login of Claude Code and works with an API key only. The program refuses an unknown option with exit code 1, and the run then ends as `crashed`.

An argument can change or undo a safety flag of the module, so add only an argument that you understand. See [How it works](how-it-works.md#functions) for the fixed arguments. All fixed arguments were checked against the installed program 2.1.358. Note that `--max-turns` works but is not in `claude --help`. It is a hidden flag and it can go away.

### Settings that follow the CLI

The `claude` program changes often. The keys of this section let you follow a change without a new version of the module (D-86). They have no value until you set them. They only add rules or replace a list. They never remove a rule that is built into the module.

`claudeCode.allowedTools` is an object. Its keys are the tool profiles `read-only`, `edit-build` and `web-research`. Each value is a list of tool rules, and it replaces the built-in list of that profile. A profile that you do not name keeps its built-in list. A replaced list of `read-only` or `web-research` still gets the rule `Edit(//<runDir>/result.json)`, so a run can always write its result. The profile `edit-build` has no such rule added, because your list decides.

Example: a user allows `Bash(npm test)` and not the whole `Bash` tool in code runs.

```yaml
claudeCode:
  allowedTools:
    edit-build: [Read, Grep, Glob, Edit, Write, "Bash(npm test)"]
```

`claudeCode.authPatterns` and `claudeCode.transientPatterns` are lists of regular expressions written as text. Each one has at most 200 characters. The start checks that it is a valid expression, and a bad one stops the start with `Must be a regular expression`. A pattern is matched without regard to case. A text of an error that matches `authPatterns` gives a `permanent` error. A match with `transientPatterns` gives a `transient` error. The patterns are added to the built-in rules.

Example: a gateway in front of Claude Code prints a new login text.

```yaml
claudeCode:
  authPatterns: ["please sign in again"]
  transientPatterns: ["service is busy"]
```

Warning: a config that replaces a tool list can make a run weaker or stronger. A list with `Bash` gives the agent a shell. The read-only guard of the engine still applies to the runs that must not change the checkout.

### Core keys that change a run

The limits and the model come from the core block `agent`, not from `claudeCode`. The module passes them to `claude`.

| Key | Default | What the module does with it |
|---|---|---|
| `agent.maxTurns` | `80` | Becomes `--max-turns`. |
| `agent.maxCostUsd` | `10` | Becomes `--max-budget-usd`. |
| `agent.timeoutMinutes` | `90` | The engine stops a longer run. The outcome is `timeout`. |
| `agent.stallMinutes` | `10` | The engine stops a run with no output line for this time. The outcome is `stalled`. The time does not count while a tool of the agent runs. |
| `agent.loadUserSettings` | `false` | Loads your own settings, plugins, skills and MCP servers in a run, see [`agent.loadUserSettings`](../../../core-engine/docs/guide/agent-settings.md). |
| `agent.model` | empty | The model of every role that has none. It becomes `--model`. Empty means the default of Claude Code. |
| `agent.effort` | empty | The effort of every role that has none. It becomes `--effort`. Empty means no effort is passed. |

A role can set its own `model` and `effort`. The key `roles.<id>.model` has the same meaning as `agent.model` for one role. The engine accepts the effort values `low`, `medium`, `high`, `xhigh` and `max` for this module. It refuses any other value at the start, because the program only warns about an unknown value. The program lowers a value that is above the limit of your account, for example `max` to `xhigh`. A model text can hold the context size, for example `sonnet[1m]`.

## Environment variables and secrets

A variable `RAILHAND__<PATH>` sets a config key. Use two underscores between levels and one underscore between the words of a name. The names are compared without case. Every key of the block has a variable form.

| Key | Variable |
|---|---|
| `claudeCode` | `RAILHAND__CLAUDE_CODE` holds the whole block as YAML, for example `{command: claude}` |
| `claudeCode.command` | `RAILHAND__CLAUDE_CODE__COMMAND` |
| `claudeCode.authEnv` | `RAILHAND__CLAUDE_CODE__AUTH_ENV` |
| `claudeCode.extraArgs` | `RAILHAND__CLAUDE_CODE__EXTRA_ARGS` holds a YAML list and replaces the list of the file |
| `claudeCode.allowedTools` | `RAILHAND__CLAUDE_CODE__ALLOWED_TOOLS` holds an object as YAML, for example `{edit-build: [Read, "Bash(npm test)"]}` |
| `claudeCode.allowedTools.read-only` | `RAILHAND__CLAUDE_CODE__ALLOWED_TOOLS__READ_ONLY` holds a YAML list |
| `claudeCode.allowedTools.edit-build` | `RAILHAND__CLAUDE_CODE__ALLOWED_TOOLS__EDIT_BUILD` holds a YAML list |
| `claudeCode.allowedTools.web-research` | `RAILHAND__CLAUDE_CODE__ALLOWED_TOOLS__WEB_RESEARCH` holds a YAML list |
| `claudeCode.authPatterns` | `RAILHAND__CLAUDE_CODE__AUTH_PATTERNS` holds a YAML list of text |
| `claudeCode.transientPatterns` | `RAILHAND__CLAUDE_CODE__TRANSIENT_PATTERNS` holds a YAML list of text |

All these forms were tested with `railhand config show`. The variable of a profile uses an underscore, and it matches the key with a dash. For example `READ_ONLY` matches `read-only`. A name of a profile that does not exist stops with `No config key matches this variable`. An environment variable wins over the config file. Run `railhand config show` to see each value and its source, for example `claudeCode.command: /usr/local/bin/claude  # env:RAILHAND__CLAUDE_CODE__COMMAND`.

The credential itself is a different kind of variable. The config only names it. The module passes the variable under its own name, so use a name that `claude` reads. With another name, `railhand doctor` gives a warning, and `claude` does not see the credential unless a wrapper reads it. These are the usual names, and `claude` also reads `ANTHROPIC_AUTH_TOKEN`:

| Variable | Holds |
|---|---|
| `ANTHROPIC_API_KEY` | An API key of the Anthropic API. |
| `CLAUDE_CODE_OAUTH_TOKEN` | A long-lived OAuth token of Claude Code. The guide says that the command `claude setup-token` makes it. This is not checked here. |

The module never reads `process.env`. The engine builds the environment of the agent and gives it to the module. The module never writes a credential to a log or into a message.

Warning: an API key gives access to a paid service. Every run costs money, also in a test. Use a key with a spending limit.

1. Create the credential in your Anthropic account. This step is outside the repository.
2. Name the variable in the config, as in the second block of the minimal example.
3. Set the variable in the terminal where you run `railhand`. Replace the placeholder with your credential.

   macOS and Linux:

   ```bash
   export CLAUDE_CODE_OAUTH_TOKEN=<your Claude Code token>
   ```

   Windows (PowerShell):

   ```powershell
   $env:CLAUDE_CODE_OAUTH_TOKEN = "<your Claude Code token>"
   ```

4. Check the setup:

   ```bash
   railhand doctor
   ```

To set a key from the environment, use the same way. This example sets the program for one terminal:

```bash
export RAILHAND__CLAUDE_CODE__COMMAND=/usr/local/bin/claude
railhand config show
```

On Windows (PowerShell), write `$env:RAILHAND__CLAUDE_CODE__COMMAND = "C:\Tools\claude.cmd"`.

## Full example

This config sets every key of the block and chooses the agent. In `local` mode the key `authEnv` is optional. Here it makes the agent use a token and not your login. The list `extraArgs` is empty, which is the default. The tool list of `edit-build` allows one test command, and the two pattern lists add one text each.

```yaml
# example-config
mode: local
user: { name: jdoe }
modules: { tracker: markdown, agent: claude-code }
repositories: { roots: [~/projects] }
markdown: { dir: ~/railhand }
agent:
  maxTurns: 80
  maxCostUsd: 10
  timeoutMinutes: 90
  stallMinutes: 10
claudeCode:
  command: claude
  authEnv: CLAUDE_CODE_OAUTH_TOKEN
  extraArgs: []
  allowedTools:
    read-only: [Read, Grep, Glob]
    edit-build: [Read, Grep, Glob, Edit, Write, "Bash(npm test)"]
    web-research: [Read, WebSearch, WebFetch]
  authPatterns: ["please sign in again"]
  transientPatterns: ["service is busy"]
```

The package `@railhand/cli` has full configs for the three modes. See [local-markdown.yaml](../../../cli/examples/config/local-markdown.yaml) for `local` mode.

## Next steps

- [How it works](how-it-works.md)
- [Troubleshooting](troubleshooting.md)
- [Configuration of the whole system](../../../core-engine/docs/guide/configuration.md)
