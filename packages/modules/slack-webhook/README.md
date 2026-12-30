# @railhand/slack-webhook

Posts a short message to a Slack channel through a Slack incoming webhook when the `railhand` orchestrator needs a person to act.

## Why this package exists

An orchestrator that works on stories for hours needs a way to reach a team. A Slack message in a shared channel is the simplest way to do that. This module sends such a message for runs on a developer computer, in GitHub Actions and in a container service. It is a separate module so that only teams that use Slack install and configure it.

## What it does

- Posts one message to a Slack webhook when a person must act: a new question round, a spec review, `BLOCKED`, a pull request that is ready for review and so on.
- Lets you use one channel for all projects, or a different webhook for each project key.
- Keeps the webhook URL secret. The config holds only the name of an environment variable.
- Never mentions a person or a channel. Special characters in a title are escaped.
- Works in all three modes: `local`, `github-actions` and `service`.

## Install

The module is bundled in the `railhand` distribution. You install nothing extra:

```bash
npm install --global @railhand/cli
railhand doctor
```

`railhand doctor` checks that each webhook variable is set and holds an `https` URL. An `http` URL is accepted only for a loopback host (`127.0.0.1`, `localhost`, `[::1]`). It sends no message.

To work on the code of this repository, install the workspace from the repository root:

```bash
npm ci --ignore-scripts
```

## Configure

> **Security.** The webhook URL is a secret. Put it only in an environment variable (or in a repository secret in GitHub Actions). Never write it in the config file. The config schema rejects a value that is not an environment variable name.

Add `slack-webhook` to the notifiers and name one environment variable for each webhook, in your config file (by default `~/.railhand/config.yaml`):

```yaml
modules:
  notifiers: [slack-webhook]

slackWebhook:
  webhooks:
    default: SLACK_WEBHOOK_URL       # used for a project without its own entry
    PROJ: SLACK_WEBHOOK_PROJ         # used for stories of the project PROJ
```

Then set the variables before you start the orchestrator:

```bash
export SLACK_WEBHOOK_URL=<your webhook URL>
export SLACK_WEBHOOK_PROJ=<webhook URL for PROJ>
```

The notifications `breaker` and `process-crash` have no project, so only `default` gets them. With no entry in `webhooks`, the module sends nothing. All keys, errors and limits are in [Configuration reference](#configuration-reference) and the sections after it.

## Make changes

Code is in `src/`:

- `src/index.ts`: the module provider (the default export) and `check()`.
- `src/config.ts`: the strict `slackWebhook` config schema.
- `src/notifier.ts`: `SlackWebhookNotifier` (project lookup, secret read, POST, `checkWebhooks()`).
- `src/message.ts`: the message text, the escaping and the project key rule.
- `test/`: tests with a fake HTTP server on `127.0.0.1` (`startFakeHttp`). No test calls Slack.

Write the test first, then the code. The full rules for coding agents and people are in [AGENTS.md](AGENTS.md).

The most typical change is a new part of the message text:

1. Write a failing test in `test/notifier.test.ts` that checks the posted text.
2. Change `slackText` in `src/message.ts`. Keep the escaping and keep the message free of recipients and reports.
3. Run the commands in the next section.

## Check and build

Run these from the repository root:

```bash
npm run typecheck -w @railhand/slack-webhook
npx eslint packages/modules/slack-webhook
npm test -w @railhand/slack-webhook
npm run build -w @railhand/slack-webhook
```

Run one test file:

```bash
node --test --conditions=source packages/modules/slack-webhook/test/notifier.test.ts
```

On a Mac whose default Node.js is older than 24.12, run `export PATH=/opt/homebrew/bin:$PATH` first.

## Documentation

The user pages of this module are in `docs/`. Read them in this order.

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the module does, its port and modes, where it fits and what you need |
| [docs/configuration.md](docs/configuration.md) | The `slackWebhook` keys, the environment form of each key, the webhook variables and examples |
| [docs/how-it-works.md](docs/how-it-works.md) | The main flow, the message, the errors and retries, the files and the limits and safety rules |
| [docs/troubleshooting.md](docs/troubleshooting.md) | What `railhand doctor` prints and the causes and fixes of common problems |

## Package facts

| Field | Value |
|---|---|
| Kind | Module (plugin). |
| Module id | `slack-webhook` |
| Modes | `local`, `github-actions`, `service` |
| Milestone | M3 |
| License | Apache 2.0 |
| Spec | [notifiers.md](../../../docs/spec/packages/notifiers.md) |

The module makes no Slack call other than one POST to the webhook URL. The `console` notifier of `core-engine` is always on, so this module only adds Slack.

## Configuration reference

| Key | Default | Meaning |
|---|---|---|
| `slackWebhook.webhooks` | `{}` | Map of project key to the name of the environment variable that holds the webhook URL. The key `default` is used for a project without an entry. A name must match `^[A-Z][A-Z0-9_]*$`. |

The block is optional. With no entry the module sends nothing. Any other key is an error (strict schema).

Environment variables: only the whole block or the whole map has a variable, and its value is YAML text. `RAILHAND__SLACK_WEBHOOK` holds the block, for example `'{webhooks: {default: SLACK_WEBHOOK_URL}}'`, and `RAILHAND__SLACK_WEBHOOK__WEBHOOKS` holds the map, for example `'{default: SLACK_WEBHOOK_URL, PROJ: SLACK_WEBHOOK_PROJ}'`. A key inside the map has no variable. `RAILHAND__SLACK_WEBHOOK__WEBHOOKS__DEFAULT` stops the start with `No config key matches this variable`.

## Credentials

The webhook URL is a secret (FR-203). The config names only the variable. The module reads the value with `ctx.secrets.get(<name>)`, never from YAML. In `github-actions` mode, set the variable from a repository secret. The URL is never written to a log or to an error message.

## `doctor`

`railhand doctor` runs `check()`. It reads every named variable and fails when one is empty or not set, or when the value is not an `https` URL (or an `http` URL of a loopback host). The message names the variable, never the value. `check()` sends no message (AC-1603.3). With no webhook in the config it passes with a warning. With entries but no `default` it also passes with a warning.

## Limits per system

| System | Limit |
|---|---|
| Slack incoming webhook | One message is `{ "text": ... }` as JSON. Slack allows about one message per second per webhook and answers HTTP 429 when you send faster. |
| This module | The text never has more than 3000 characters. Each part has its own limit, and a longer part is cut and ends with `...`. One POST has a timeout of 10 seconds and is retried once for a `transient` error (HTTP 408, 429, 5xx and network errors). The wait is about 21 seconds at most, or longer when Slack sends `Retry-After`. The core waits for a `Retry-After` of up to 60 seconds. For a longer time it does not wait: it throws the error at once and there is no retry. |

## Troubleshooting

- `doctor` says a variable is empty: export the variable in the shell, or add it as a secret of the workflow.
- A log warning `Slack webhook: Slack answered HTTP 404`: the webhook was revoked or the URL is wrong. Create a new webhook in Slack.
- Nothing arrives in Slack and no warning: no entry fits the project and there is no `default`. The module writes a debug line `No webhook is named for this notification`, but the logger of `railhand` starts at the level `info` and has no setting for the level, so you never see that line. Check the entries with `railhand config show` instead.
- `doctor` says `not an https URL`: the value must start with `https://`. Fix a typed `http://` URL.
- Titles show `&lt;` instead of `<`: this is on purpose, see "Chosen details".

## Minimal example

```ts
import slackWebhook from '@railhand/slack-webhook';

// The core does this for you. `ctx` is the ModuleContext of the module.
const config = slackWebhook.configSchema.parse({ slackWebhook: { webhooks: { default: 'SLACK_WEBHOOK_URL' } } });
const instance = await slackWebhook.create(config, ctx);
const check = await slackWebhook.check(instance); // ok is false when the variable is empty
```

## Chosen details

Details that the spec does not fix. Each entry says what was chosen and why.

- **Message text.** `<key>: <title>`, then the action, then the place, as three lines (AC-1603.1). The key is the story key, else the project key, else the kind. Control characters and line breaks inside a part become a space, so the message keeps three lines.
- **No personal data, no mention (AC-1603.2).** The message never has the recipients or the Team Lead report. `&`, `<` and `>` are escaped (`&amp;`, `&lt;`, `&gt;`), so `<!channel>`, `<@U123>` and links in a title never notify anyone.
- **Project key.** The project key is `projectKey` of the notification. When it is missing, the part of the story key before the last dash is used (`PROJ-12` gives `PROJ`). Then the `default` entry. This extends the spec because the engine may set only the story key.
- **Empty variable at send time.** `notify()` rejects with a `permanent` error that names the variable. The dispatcher logs a warning and the step goes on. This differs from "no entry", which is a silent skip with a debug line that the logger of `railhand` does not write (see Troubleshooting).
- **Errors.** The core maps the HTTP answer. 408, 429 and 5xx and a network failure give a `transient` error. 400, 401, 403, 404 and 422 give a `permanent` error. Other answers, for example 410 (an archived channel), keep the kind `unknown`. A redirect answer (3xx) is not followed and is also `unknown`, so a lost message never counts as sent and the message never goes to another address. The message has the status only. The status is in `details.httpStatus`.
- **One retry.** A Slack post cannot be looked up, so a repeat after a lost answer can give a second message. The module asks the core for one retry (`retries: 1`), not the default of three. A repeat is rare and a duplicate message is better than a lost one. If Slack is still down, the notification is lost and the dispatcher only logs a warning.
- **Message limits.** The key has at most 100 characters, the title 600, the action 1000 and the place 1000 (counted after the escaping). A cut never stays inside an entity such as `&amp;` and never splits a surrogate pair. The place line always stays.
- **Project lookup.** Only an own entry of `webhooks` is used. A key such as `constructor` does not read a property of `Object`, so it falls back to `default`.
- **URL check.** The value must parse as an `https` URL. An `http` URL is accepted only for a loopback host (`127.0.0.1`, `localhost`, `[::1]`), because the fake server of the tests uses it. Plain `http` on another host would send the secret path in clear text.
- **Tests.** All HTTP tests use `startFakeHttp`. No test calls Slack.
