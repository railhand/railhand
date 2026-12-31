# slack-webhook: troubleshooting

Use this page to check that the module `slack-webhook` has a valid webhook variable and to find the cause of a common problem. For problems of the whole system, see the [troubleshooting page of the guide](../../../core-engine/docs/guide/troubleshooting.md).

## Check the module

The module runs its check when you run `railhand doctor` and when `railhand serve` starts. The command `run-once` does not run it. The check reads each variable that `slackWebhook.webhooks` names. It sends no message and makes no network call, so it costs nothing and never posts to your channel.

1. Set the webhook variables in your terminal. See [Configuration](configuration.md#environment-variables-and-secrets).
2. Run the check:

   ```bash
   railhand doctor
   ```

3. Find the line that starts with `slack-webhook:` under `Module checks`.

These are the results. The lines come from a test run with a temporary home folder, dummy URLs and no network call.

| Line | Meaning |
|---|---|
| `slack-webhook: ok (slack-webhook: 2 webhook variable(s) are set)` | Every named variable has an `https` URL. The number is the count of different variables. |
| `slack-webhook: ok (slack-webhook: no webhook is configured)` and the next line `warning: slackWebhook.webhooks is empty, so no Slack message is sent.` | The block has no entry. The check passes, but the module sends nothing. |
| `slack-webhook: ok (slack-webhook: 1 webhook variable(s) are set)` and the next line `warning: slackWebhook.webhooks has no default entry, so notifications without a project, such as breaker and process-crash, are not sent to Slack.` | All entries are for projects. Add `default` to get the messages about the whole process. |
| `slack-webhook: FAILED (slack-webhook: empty or not set: SLACK_WEBHOOK_URL, SLACK_WEBHOOK_PROJ)` | These variables are not set in this terminal, or they are empty. |
| `slack-webhook: FAILED (slack-webhook: not an https URL (http only for a loopback host): SLACK_WEBHOOK_URL)` | The value is not an `https` URL. The check never prints the value. |

When both problems exist, the module joins the two parts with a dot, for example `slack-webhook: empty or not set: SLACK_WEBHOOK_PROJ. not an https URL (http only for a loopback host): SLACK_WEBHOOK_URL`.

When a check fails, `railhand doctor` ends with exit code 1. `railhand serve` does not start. It prints `Start problem: Module slack-webhook: slack-webhook: empty or not set: SLACK_WEBHOOK_URL` and ends with exit code 2.

The check does not test the URL itself. A variable with a revoked or wrong `https` URL passes the check. The problem shows up only when the first notification fails. See the warning in the next section.

Only a module that is in `modules.notifiers` has a line. When the line is missing, see the row "No `slack-webhook` line" below.

## Common problems

A failed post is not an error for the story. The engine writes one warning to the log file `<workDir>/logs/railhand.log`. The default work folder is `~/.railhand/work`. Each line is JSON. This line comes from a fake server on `127.0.0.1` that answered 404:

```json
{"time":"2026-10-28T10:00:00.000Z","level":"warn","msg":"Notifier failed","notifier":"slack-webhook","kind":"blocked","error":"Slack webhook: Slack answered HTTP 404"}
```

The field `kind` is the kind of the notification, not the kind of the error. Search for the warning:

macOS:

```bash
grep 'Notifier failed' ~/.railhand/work/logs/railhand.log
```

Linux:

```bash
grep 'Notifier failed' ~/.railhand/work/logs/railhand.log
```

Windows (PowerShell):

```powershell
Select-String 'Notifier failed' $env:USERPROFILE\.railhand\work\logs\railhand.log
```

For a skipped notification the module writes an `info` line `No webhook is named for this notification, so it is not sent to Slack` with the project. It is not an error. Search for it in the same log file.

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| Variable empty | `empty or not set: NAME` in `doctor`, or `The environment variable NAME for the Slack webhook is empty or not set` in the log | The terminal or process that runs `railhand` has no value for the variable. | Export the variable in the same terminal, in the service or in the container. In GitHub Actions, add it to the `env` of the step that runs `railhand`. |
| Not an https URL | `not an https URL (http only for a loopback host): NAME`, or `The value of NAME is not an https URL (http is allowed only for a loopback host)` in the log | The value is a typed `http://` URL, another scheme or not a URL. | Use the `https://` URL of the webhook. |
| URL in the config | `slackWebhook.webhooks.default: Must be an environment variable name such as SLACK_WEBHOOK_URL, not the URL itself` | The config holds the URL and not the name of a variable. | Write the variable name. Delete the webhook in Slack and make a new one, because the URL was in a file. |
| Name has small letters | The same message as the row above | The name must start with a capital letter and use only capital letters, digits and `_`. | Use a name such as `SLACK_WEBHOOK_PROJ`. |
| Value is not text | `Invalid input: expected string, received number` | An entry of the map holds a number or another type. | Write a variable name as text. |
| Unknown key | `slackWebhook.foo: unknown key slackWebhook.foo` | The block is strict and has only `webhooks`. | Remove the key or fix the spelling. |
| Variable of a map entry | `No config key matches this variable (none)` for `RAILHAND__SLACK_WEBHOOK__WEBHOOKS__DEFAULT` | The names of a map are not known when the variables are read. | Use `RAILHAND__SLACK_WEBHOOK__WEBHOOKS` with a YAML map. See [Configuration](configuration.md#environment-variables-and-secrets). |
| No `slack-webhook` line | `railhand doctor` has no check line and the line `Notifiers:` has no `slack-webhook` | The module is not in `modules.notifiers`. The block alone does not turn it on. | Add `modules: { notifiers: [slack-webhook] }`. |
| Nothing arrives, no warning | `doctor` is ok, but Slack stays empty | No entry fits the project and there is no `default`, so the module skips the notification. The log has the `info` line `No webhook is named for this notification` with the project. | Add `default`. Run `railhand config show` and look at `slackWebhook.webhooks`. |
| Message goes to another channel | The default channel gets the message of a project | The key of the entry does not match the project key. The match is case sensitive and exact. | Write the key as the story key before the last dash. The story `PROJ-12` needs the key `PROJ`. |
| Webhook revoked | `Slack webhook: Slack answered HTTP 404`, error kind `permanent` | The webhook was deleted, or the URL is wrong. | Make a new webhook in Slack and set the variable again. |
| Slack refuses the post | `Slack answered HTTP 400`, `401`, `403` or `422`, error kind `permanent` | Slack did not accept the request or the webhook. The module keeps the status only and not the text of Slack. | Make a new webhook and set the variable again. |
| Redirect | `Slack answered HTTP 301`, `302`, `303`, `307` or `308`, error kind `unknown` | The URL is not the address of a webhook, or a proxy of your network redirects the call. The module does not follow a redirect, so the message is never sent to another address. | Set the variable to the webhook URL that Slack shows. Check the proxy. |
| Archived channel | `Slack answered HTTP 410`, error kind `unknown` | The README says that this status means an archived channel. This repository does not verify it. | Make a webhook for another channel. |
| Rate limit | `Slack answered HTTP 429`, error kind `transient` | You send faster than Slack accepts. | The module retries once after the `Retry-After` time. A wait of more than 60 seconds is not served, so the message is lost. Send fewer notifications. |
| Slack is down | `Slack answered HTTP 500` or `Slack webhook: the call failed`, error kind `transient` | An error of Slack, a network problem or a timeout of 10 seconds. | The module retries once. The notification is lost when the retry fails. Check the network. |
| The message shows twice | Two equal messages in the channel | The first answer was lost and the module sent a retry. Slack cannot be asked if a post arrived. | None. The spec accepts a duplicate message, because a lost message is worse. |
| `&lt;` in the posted text | The request body has `&lt;` where the title has `<` | The module escapes `&`, `<` and `>`, so a title can never mention a person or a channel. | None. This is on purpose. How Slack draws the escaped text is not checked here. |
| Text ends with `...` | A long part is cut | Key, title, action and place have limits of 100, 600, 1000 and 1000 characters. | None. The place line always stays. See [How it works](how-it-works.md#the-message). |
| `***` in the message | A part of the text is hidden | The engine hides secrets and e-mail addresses in a notification before the module sees it. | None. This is the masking of the engine. |

Some facts are not checked in this repository. No test calls a real Slack, so the real text of a Slack error answer and the real rate limit of a webhook are not verified here. The tests use a fake server on `127.0.0.1`.

## Next steps

- [Configuration](configuration.md)
- [How it works](how-it-works.md)
- [Troubleshooting of the whole system](../../../core-engine/docs/guide/troubleshooting.md)
