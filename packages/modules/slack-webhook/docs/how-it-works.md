# slack-webhook: how it works

Use this page to learn how the module `slack-webhook` picks a webhook, builds the message, handles errors and keeps your URL secret.

## Main flow

The engine owns the notification. The module only answers one call, `notify`, on the `Notifier` port. This is the path of one notification.

Figure: the steps of one call of `notify`, from the notification to Slack or to a warning.

```mermaid
flowchart TB
  subgraph S1["1. Select Webhook and Validate URL"]
    direction LR
    KEY["Extract project key<br/>from masked Notification"]:::core --> SEL{"Webhook in<br/>slackWebhook?"}:::module
    SEL -->|none| SKIP(["Info log only<br/>nothing sent"]):::done
    SEL -->|project or default| SEC["Read URL via ctx.secrets<br/>require https://"]:::module
    SEC -->|missing or plain http| BAD["Permanent error<br/>URL never logged"]:::blocked
  end

  subgraph S2["2. Escape, POST to Slack and Retry Once"]
    direction LR
    POST["Escape &, <, ><br/>POST JSON (10 s timeout)"]:::module --> SLACK["Slack incoming<br/>webhook"]:::external
    SLACK -->|HTTP 200| OK(["Message posted<br/>in channel"]):::done
    SLACK -->|transient, try 1| POST
    SLACK -->|permanent or retry failed| FAIL["Dispatcher logs warning<br/>story step continues"]:::blocked
  end

  S1 -->|valid https URL| S2

  style S1 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S2 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: blue is the engine, green is the module, gray is Slack, teal is a good end and red is an error.

The module never decides what happens after a failure. The dispatcher of the engine only writes a warning. It never repeats the notification.

## Functions

The module implements the `Notifier` port. It also has a start function and a check.

### Start

The provider reads the block `slackWebhook` and makes one notifier with the map of webhooks. It reads no variable and calls no network at this time. The notifier has the ID `slack-webhook`.

### Notify

`notify` runs these steps:

1. Find the project key. It is `projectKey` of the notification, else the part of the story key before the last dash.
2. Find the variable name in `slackWebhook.webhooks`. An entry of the project wins over `default`. If there is none, write the `info` line `No webhook is named for this notification, so it is not sent to Slack` with the project, and end without an error.
3. Read the value of the variable. If it is empty or not set, throw a `permanent` error that names the variable.
4. Check the value. It must be an `https` URL. An `http` URL is allowed only for the hosts `127.0.0.1`, `localhost` and `[::1]`. Otherwise throw a `permanent` error that names the variable and never shows the value.
5. Send one `POST` with the header `content-type: application/json` and the body `{"text": "<message>"}`.

### The message

The text has three lines. The first has the key, a colon and the title. The second has the action and the third has the place. The key is the story key, else the project key, else the kind of the notification. The place is a page or issue URL, or a local path when the story has no URL. The module writes the home folder of the computer as `~`, for example `~/railhand/stories/TASK-0001/story.md`, so the account name does not reach Slack. This real output comes from a fake server on `127.0.0.1`, with the story key `PROJ-12` and a title that holds markup:

```json
{"text":"PROJ-12: Spec &lt;!channel&gt; &amp; &lt;@U123&gt; ready\nAnswer the questions\nhttps://github.yourcompany.example/yourcompany/repo/pull/7"}
```

The module prepares each part in the same way:

- A line break or another control character becomes a space, so each part stays on one line.
- The characters `&`, `<` and `>` become `&amp;`, `&lt;` and `&gt;`. So `<!channel>`, `<@U123>` and a link in a title never notify anyone.
- A part that is too long is cut and ends with `...`. The cut never stays inside an entity such as `&amp;`.

| Part | Most characters, after the escaping |
|---|---|
| Key | 100 |
| Title | 600 |
| Action | 1000 |
| Place | 1000 |

The whole text never has more than 3000 characters. The line of the place always stays, also when the title is long. The recipients and the Team Lead report of a notification are never sent.

### Errors

When the call fails, the module throws an error with a short new message. The message is `Slack webhook: Slack answered HTTP <status>` or `Slack webhook: the call failed` when there is no status. It never has the URL. The kind, the status and the `Retry-After` time of the original error stay.

| Answer | Kind |
|---|---|
| 400, 401, 403, 404, 422 | `permanent` |
| 3xx, a redirect. The module does not follow it. | `unknown` |
| 408, 429 and 5xx | `transient` |
| 403 with `Retry-After` or a rate limit header | `transient` |
| Another status, for example 410 for an archived channel | `unknown` |
| No answer (network error or timeout) | `transient` |

The status is in the field `httpStatus` of the error and in `details.httpStatus`. The wait time of a `Retry-After` header is in `retryAfterMs`. The dispatcher writes only the message of the error to the log. See [Troubleshooting](troubleshooting.md#common-problems).

### Retries

The module asks the engine for one retry. Only a `transient` error is retried. The wait before the retry is the `Retry-After` time, or 1 second when there is none. A `Retry-After` time of more than 60 seconds is not waited for. Then the error is thrown at once and there is no retry. A fake server on `127.0.0.1` and the real HTTP helper of the engine show these cases. A 429 with `Retry-After: 7` waits 7 seconds and sends two requests. A 500 and then a 200 sends two requests and ends well. A 429 with `Retry-After: 120` sends one request.

A Slack post cannot be looked up. So a retry after a lost answer can show the same message twice. The spec accepts this, because a repeat is better than a lost message.

### Check

`check()` is the function behind `railhand doctor`. It reads every variable that `slackWebhook.webhooks` names, each name once. It fails when a variable is empty or not set, or when its value is not an `https` URL. It sends no message and makes no network call. With no webhook in the config, it passes with a warning. With entries but no `default`, it passes with a warning too, because `breaker` and `process-crash` have no project. See [Troubleshooting](troubleshooting.md#check-the-module).

## Files and data

The module writes no file and reads no file. It keeps no state between two calls. It does not use its `dataDir`, which the engine makes at `<workDir>/modules/slack-webhook/`.

| Item | Direction | Meaning |
|---|---|---|
| Environment variable | read | The webhook URL, by the name from the config. |
| Webhook URL | write | One `POST` for each notification, and one more after a `transient` error. |
| Log | write | The `info` line for a skipped notification. The dispatcher writes the warning for a failure. |

The log file is `<workDir>/logs/railhand.log`. The `info` line of a skipped notification is written there. See [Troubleshooting](troubleshooting.md#common-problems).

## Limits and safety

### Limits

- One `POST` has a timeout of 10 seconds. With one retry and a pause of 1 second, a failed send takes about 21 seconds at most. With a `Retry-After` of 60 seconds it takes about 80 seconds.
- The dispatcher calls the notifiers one after the other, so a slow Slack delays the notifiers after it by this time.
- The text has at most 3000 characters.
- Slack limits how fast one webhook accepts messages and answers 429 when you send faster. A message that gets a 429 twice is lost.
- A failed notification is lost. The dispatcher never repeats it.

### Safety rules

- The URL is read only with `ctx.secrets.get` by variable name. The engine then hides the value in every log line and every notification.
- The config schema rejects a value that is not a variable name, so a pasted URL stops the start.
- The error messages of the module never have the URL, also when the network fails.
- The message has no mention, no recipient and no report. The characters `&`, `<` and `>` are escaped.
- A plain `http` URL is refused except for a loopback host, because it would send the secret path in clear text.
- A project key such as `constructor` never reads a property of an object. It falls back to `default`.
- The module starts no process and uses no shell. All HTTP goes through `ctx.http`.
- No test of the module calls Slack. The tests use a fake HTTP server on `127.0.0.1`.

## Next steps

- [Troubleshooting](troubleshooting.md)
- [Configuration](configuration.md)
- [The notifiers of the engine](../../../core-engine/docs/internals/platform.md#the-console-notifier)
