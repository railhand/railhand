# slack-webhook: configuration

Use this page to turn on the module `slack-webhook`, to name the variables that hold your webhook URLs and to set the block `slackWebhook` from the environment.

## Minimal example

Add the module to the notifiers and name one variable. Put this in your config file, which is `~/.railhand/config.yaml` by default.

```yaml
# example-config
modules: { notifiers: [slack-webhook] }
slackWebhook: { webhooks: { default: SLACK_WEBHOOK_URL } }
```

Then set the variable in the terminal where you run `railhand`. The value is your webhook URL. See [Environment variables and secrets](#environment-variables-and-secrets).

The block is strict. An unknown key stops the start with a message such as `slackWebhook.foo: unknown key slackWebhook.foo`.

## All keys

The module reads the block `slackWebhook`. The schema checks each key when `railhand` starts. The table has the key, the type, the default, the meaning and if the key is required.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `slackWebhook` | object | `{ webhooks: {} }` | The block of the module. | no |
| `slackWebhook.webhooks` | map of text to text | `{}` | The key is a project key or the word `default`. The value is the name of the environment variable that holds the webhook URL. | no |
| `slackWebhook.webhooks.default` | variable name | none | The webhook for a project that has no entry of its own. | no |
| `slackWebhook.webhooks.<project key>` | variable name | none | The webhook for the stories of one project, for example `PROJ`. | no |

The module is in use only when `slack-webhook` is in `modules.notifiers`. A block without that entry changes nothing.

### `slackWebhook.webhooks`

Each value is the name of a variable. It must start with a capital letter and have only capital letters, digits and `_`. Any other value stops the start. The message does not print the value:

```text
slackWebhook.webhooks.default: Must be an environment variable name such as SLACK_WEBHOOK_URL, not the URL itself
```

A value that is not text, for example a number, stops the start with `Invalid input: expected string, received number`. A key of the map must not be empty. The module does not use a key of the system keychain, because a name such as `keychain:entry` does not fit the rule.

### How the module picks a webhook

For each notification the module takes the project key and looks for an entry with exactly that key. The match is case sensitive. If there is none, it takes `default`. If there is no `default` either, it sends nothing and writes an `info` line to the log.

The project key is the field `projectKey` of the notification. When that field is missing, the module takes the part of the story key before the last dash. The story key `PROJ-12` gives `PROJ`. A key without a dash gives no project, so only `default` can match.

The notifications `breaker` and `process-crash` are about the whole process. They have no story and no project, so only `default` gets them. These are messages for the person who runs `railhand`. With entries for projects only, they are not sent to Slack, and `railhand doctor` warns about this.

Two entries can name the same variable. The check reads each variable once.

## Environment variables and secrets

A variable `RAILHAND__<PATH>` sets a config key. Use two underscores between levels and one underscore between the words of a name. The names are compared without case. See [Environment variables](../../../core-engine/docs/guide/configuration.md#environment-variables) of the guide.

| Key | Variable | Works |
|---|---|---|
| `slackWebhook` | `RAILHAND__SLACK_WEBHOOK` holds the whole block as YAML, for example `{webhooks: {default: SLACK_WEBHOOK_URL}}` | yes |
| `slackWebhook.webhooks` | `RAILHAND__SLACK_WEBHOOK__WEBHOOKS` holds a YAML map, for example `{default: SLACK_WEBHOOK_URL, PROJ: SLACK_WEBHOOK_PROJ}` | yes |
| `slackWebhook.webhooks.default` | none | no |
| `slackWebhook.webhooks.<project key>` | none | no |

A key inside the map has no variable of its own, because the names of a map are not known when the variables are read. The variable `RAILHAND__SLACK_WEBHOOK__WEBHOOKS__DEFAULT` stops the start with `No config key matches this variable (none)`. Use the variable of the whole map.

The map from the environment is merged key by key with the file. A key from the variable wins over the same key of the file, and the other keys of the file stay. Run `railhand config show` to see each value and its source:

```text
slackWebhook.webhooks.default: SLACK_WEBHOOK_URL  # env:RAILHAND__SLACK_WEBHOOK__WEBHOOKS
slackWebhook.webhooks.PROJ: SLACK_WEBHOOK_PROJ  # file:/home/jdoe/.railhand/config.yaml
```

The output has only names of variables, so it is safe to share.

The webhook URL is a different kind of variable. The config only names it, and you choose the name. The module reads its value with `ctx.secrets.get`, so the engine hides it in every log line and every message. The module never writes the value anywhere.

| Variable | Holds |
|---|---|
| `SLACK_WEBHOOK_URL` | The `https` URL of the webhook for `default`. The name is only an example. |
| `SLACK_WEBHOOK_PROJ` | The URL of the webhook for the project `PROJ`. The name is only an example. |

Warning: a webhook URL lets anyone post to your channel. Never write it in the config file, in a command that you share or in a pull request. If you pasted it by mistake, delete the webhook in Slack and make a new one.

1. Ask a Slack admin for an incoming webhook for your channel. This step is outside this repository.
2. Name the variable in the config, as in the minimal example.
3. Set the variable in the terminal where you run `railhand`. Replace the placeholder with your URL.

   macOS (zsh):

   ```bash
   export SLACK_WEBHOOK_URL=<your Slack webhook URL>
   ```

   Linux (bash):

   ```bash
   export SLACK_WEBHOOK_URL=<your Slack webhook URL>
   ```

   Windows (PowerShell):

   ```powershell
   $env:SLACK_WEBHOOK_URL = "<your Slack webhook URL>"
   ```

4. Check the setup. The check sends no message:

   ```bash
   railhand doctor
   ```

For a long running process, put the variable where the process starts. On macOS and Linux, use the service file or the shell profile of the user that runs `railhand`. On Windows, use the environment of the task or the service.

In `github-actions` mode, save the URL as a repository secret and pass it to the step that runs `railhand`. The example workflow `packages/cli/examples/github-actions/railhand.yml` has this line as a comment. Remove the `#` in the `env` of the step "Run railhand for one story", or add the line if you wrote your own workflow:

```yaml
SLACK_WEBHOOK_URL: ${{ secrets.SLACK_WEBHOOK_URL }}
```

In a container, pass the variable by name, for example `-e SLACK_WEBHOOK_URL`. See [Docker](../../../cli/docs/docker.md).

## Full example

This config uses every key of the block. The entry `default` is for all projects without their own entry. The entries `PROJ` and `PAY` send the stories of these two projects to other channels. Replace the two project keys with your own.

```yaml
# example-config
mode: local
user: { name: jdoe }
modules: { tracker: markdown, agent: claude-code, notifiers: [slack-webhook] }
repositories: { roots: [~/projects] }
markdown: { dir: ~/railhand }
slackWebhook:
  webhooks:
    default: SLACK_WEBHOOK_URL
    PROJ: SLACK_WEBHOOK_PROJ
    PAY: SLACK_WEBHOOK_PAY
```

You can also set the map from the environment. Then the file needs no `slackWebhook` block:

```bash
export RAILHAND__SLACK_WEBHOOK__WEBHOOKS='{default: SLACK_WEBHOOK_URL, PROJ: SLACK_WEBHOOK_PROJ}'
```

On Windows (PowerShell), write `$env:RAILHAND__SLACK_WEBHOOK__WEBHOOKS = "{default: SLACK_WEBHOOK_URL, PROJ: SLACK_WEBHOOK_PROJ}"`.

The package `@railhand/cli` has full configs for the three modes. The file [service.yaml](../../../cli/examples/config/service.yaml) uses this module.

## Next steps

- [How it works](how-it-works.md)
- [Troubleshooting](troubleshooting.md)
- [Configuration of the whole system](../../../core-engine/docs/guide/configuration.md)
