# slack-webhook: overview

The module `slack-webhook` sends a short Slack message when a person must act. After this page you know what the module does, which port and modes it supports and what you need before you use it.

## What it does

The module `slack-webhook` is a notifier that posts one short message to a Slack incoming webhook each time `railhand` needs a person, for example for a spec review or a `BLOCKED` story. You can use one Slack channel for all projects or a different webhook for each project key. The config holds only the name of an environment variable, because a webhook URL is a secret. The message has no mention, no recipient and no report, so it never notifies a person by name.

## Ports and modes

The module has one config block, `slackWebhook`. It makes one adapter for the `Notifier` port.

| Item | Value |
|---|---|
| Package | `@railhand/slack-webhook` |
| Module ID | `slack-webhook` |
| Port | `Notifier` |
| Adapter ID | `slack-webhook` |
| Config key | `slackWebhook` |
| Core API | 1 |

| Run mode | Works | Note |
|---|---|---|
| `local` | yes | Set the webhook variable in the terminal where you run `railhand`. |
| `github-actions` | yes | Pass a repository secret to the step that runs `railhand`. |
| `service` | yes | Pass the variable to the process or the container. |

The module is off until you name it in `modules.notifiers`. The `console` notifier of the engine is always on, so this module only adds Slack. With no entry in `slackWebhook.webhooks`, the module sends nothing and `railhand doctor` passes with a warning.

The engine gives the notifier a `Notification` of one of nine kinds: `questions`, `spec-review`, `blocked`, `pr-ready`, `story-ready`, `best-practices-missing`, `reminder`, `breaker` and `process-crash`. The module sends every kind in the same format.

## Where it fits

The engine calls a dispatcher after it hides secrets in the text of a notification. The dispatcher calls `console` first and then each notifier of `modules.notifiers`, one after the other. The module picks the webhook of the project, reads its URL from the environment and sends the text. A failed post gives only a warning in the log. The engine never repeats it and the story goes on.

Figure: the module `slack-webhook` between the engine, the environment and Slack.

```mermaid
flowchart LR
  ENG[core-engine dispatcher]:::core -->|Notification, secrets masked| MOD[slack-webhook]:::module
  ENG --> CON[console notifier]:::core
  CFG[config block slackWebhook]:::data -->|project key to variable name| MOD
  ENV[environment variable]:::data -->|webhook URL via ctx.secrets| MOD
  MOD -->|one POST, JSON text| SLACK[Slack incoming webhook]:::external
  SLACK --> CH[Slack channel]:::external
  PERSON[team member]:::person -->|reads the message| CH
  MOD -.->|failure| WARN[warning in the log]:::blocked
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: blue is the engine, green is the module, yellow is a config or a variable and gray is Slack. Purple is a person and red is a failure.

## What you need

Before you start, you need these things:

- A Slack incoming webhook. A Slack admin creates it in a Slack app for the channel that you want. This step is outside this repository.
- The webhook URL in an environment variable, for example `SLACK_WEBHOOK_URL`. The URL must start with `https://`. The config names the variable and never holds the URL.
- Network access from the machine that runs `railhand` to the webhook host.
- Node.js 24.12 or newer for the `railhand` command.
- No other tool and no other module.

Warning: the URL of a webhook lets anyone post to your channel. Treat it like a password. Never put it in the config file, in a log or in a pull request.

Run `railhand doctor` to check the setup. It sends no message. The page [Troubleshooting](troubleshooting.md) shows what the check prints.

## Next steps

- [Replace modules](../../../core-engine/docs/guide/replace-modules.md#notifiers)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
- [Configuration of the module](configuration.md)
