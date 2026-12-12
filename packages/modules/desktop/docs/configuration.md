# desktop: configuration

Use this page to turn on the module `desktop` and to learn which core keys it depends on. The module has no config block and needs no secret.

## Minimal example

The module has no block of its own. You turn it on in the core block `modules`. Put the example in your config file, which is `~/.railhand/config.yaml` by default.

```yaml
# example-config
mode: local
user:
  name: jdoe
modules:
  notifiers: [desktop]
```

1. Open your config file and add `desktop` to the list `modules.notifiers`.
2. Check that `railhand` accepts the config:

   ```bash
   railhand config show
   ```

   The line `modules.notifiers: ["desktop"]` must appear.

3. Check that the program of your system works:

   ```bash
   railhand doctor
   ```

   Look for the line `desktop: ok (desktop: osascript works)`. On Linux the program is `notify-send`, and on Windows it is `powershell.exe`. The check shows no pop-up.

The module works in `local` mode only. In `github-actions` and `service` mode the start stops with `Module desktop does not support the mode github-actions (it supports local)`.

`railhand config show` does not find this problem, and it does not find a missing `user.name` either. It only merges the config and checks the keys. Only `doctor`, `serve` and `run-once` print these start problems.

## All keys

The module has no config keys. Its `configKeys` list in `package.json` is empty, and its schema is an empty strict object. A block named `desktop` is an error. It stops the start with this message:

```text
[step 9] desktop: unknown key desktop (file:/home/jdoe/.railhand/config.yaml)
```

The module depends on these core keys. The table has the key, the type, the default, the meaning and if the key is needed.

| Key | Type | Default | Meaning | Needed |
|---|---|---|---|---|
| `modules.notifiers` | list of text | `[]` | The notifiers that run after `console`. Add `desktop` to turn the module on. A list in your file replaces the list of a preset. | yes, to turn it on |
| `mode` | `local`, `github-actions` or `service` | `local` | The run mode. `desktop` works only in `local`. | must be `local` |
| `user.name` | text | none | Your name. The start stops without it in `local` mode. This is a rule of the core, not of the module. | yes in `local` |
| `modules.allowed` | list of text | not set | When you set it, it must list `desktop` and every other module that the run uses. | no |
| `notify.reminderWorkingDays` | number | `2` | Working days without an answer before a `reminder` notification. The module shows that notification too. | no |
| `notify.console.terminalSignals` | true or false | `true` | A bell in the terminal. It belongs to `console` and has no effect on `desktop`. | no |

The engine calls `console` first and then the notifiers of `modules.notifiers` in list order. It adds the notifier of your tracker last, so `markdown` gives `markdown-attention` and `atlassian` gives `jira-mention`. You do not name those two.

A name that no module has stops the start. For example `notifiers: [desktops]` gives `modules.notifiers names "desktops", but no installed module or adapter has this ID`.

## Environment variables and secrets

The module needs no secret, no token and no variable of its own. It reads no `RAILHAND_` variable. Do not put a credential in the config for this module.

You can set the core keys from the environment with `RAILHAND__<PATH>`. Use two underscores between levels and one underscore between the words of a name. The names are compared without case. An environment variable wins over the config file.

| Key | Variable |
|---|---|
| `modules.notifiers` | `RAILHAND__MODULES__NOTIFIERS` |
| `mode` | `RAILHAND__MODE` |
| `user.name` | `RAILHAND__USER__NAME` |
| `notify.reminderWorkingDays` | `RAILHAND__NOTIFY__REMINDER_WORKING_DAYS` |
| `notify.console.terminalSignals` | `RAILHAND__NOTIFY__CONSOLE__TERMINAL_SIGNALS` |

The value is read as YAML. A list needs the form `[desktop]`, with brackets. The plain text `desktop` stops the start with `modules.notifiers: Invalid input: expected array, received string`. A variable replaces the whole list of the file.

macOS and Linux:

```bash
export RAILHAND__MODULES__NOTIFIERS='[desktop]'
railhand config show
```

Windows (PowerShell):

```powershell
$env:RAILHAND__MODULES__NOTIFIERS = "[desktop]"
railhand config show
```

The line `modules.notifiers: ["desktop"]  # env:RAILHAND__MODULES__NOTIFIERS` shows that the variable works.

The module also passes a short list of variables to the program that shows the pop-up, for example `PATH` and `HOME`. You do not set them for the module. See [The environment of the program](how-it-works.md#the-environment-of-the-program). The program never gets a token.

## Full example

This config turns on `desktop` and sets the core keys that touch notifications. The values are the defaults, except `modules.notifiers`.

```yaml
# example-config
mode: local
user:
  name: jdoe
  githubLogin: jdoe
  email: 12345+jdoe@users.noreply.github.com
modules:
  tracker: markdown
  agent: claude-code
  notifiers: [desktop]
notify:
  reminderWorkingDays: 2
  console:
    terminalSignals: true
```

The package `@railhand/cli` has full configs. See [local-markdown.yaml](../../../cli/examples/config/local-markdown.yaml). It already has the line `notifiers: [desktop]`.

## Next steps

- [How it works](how-it-works.md)
- [Troubleshooting](troubleshooting.md)
- [Configuration of the whole system](../../../core-engine/docs/guide/configuration.md)
