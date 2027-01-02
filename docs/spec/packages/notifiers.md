---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# Notifiers: Specification

| Field | Value |
|---|---|
| Packages | `console` in `core-engine` (M1, task T-16), `@railhand/desktop` (M1, task T-16), `@railhand/slack-webhook` (M3, task T-27) |
| Port | `Notifier` |
| Index | [README](../README.md) |

## 1. Purpose

A notification goes out when a person must act: a new question round, a spec review, `BLOCKED`, a PR ready for review, the story ready for review, a missing best-practices file, a reminder, a breaker change and a process crash. Each has what to do and the path or URL where to do it. A notification about a story has the story key (`breaker` and `process-crash` have none). A `BLOCKED` notification also has the Team Lead report. The core sends each notification to `console`, to every notifier of `modules.notifiers` and to the notifier of the tracker (`markdown-attention` or `jira-mention`), also when the list does not have it. A failed notifier logs a warning and never fails the step.

Other notifiers: `markdown-attention` ([markdown](../packages/markdown.md)), `jira-mention` ([atlassian](../packages/atlassian.md)), `web-ui` ([web-ui](../packages/web-ui.md)).

## 2. Requirements

#### FR-1601 `console` (core, always on)
- AC-1601.1 WHILE the mode is `local` THE notifier SHALL write one block to stdout: `[railhand] ACTION NEEDED  <key>  <title>`, then `  Open: <where>`, then `  Do:   <action>`. In every mode it SHALL also write the log line `ACTION NEEDED` with the fields of the notification. `<key>` is the story key, else the project key, else the kind. Control characters in a line become spaces.
- AC-1601.2 WHEN stdout is a TTY and `notify.console.terminalSignals` is true THE notifier SHALL write `BEL`, and WHEN `TERM_PROGRAM` is `iTerm.app`, `WezTerm` or `ghostty` it SHALL also write `ESC ] 9 ; <title> BEL` (D-15).
- AC-1601.3 WHILE the mode is `github-actions` THE notifier SHALL write `::notice title=<key>::<title> - <action>`. WHILE the mode is `service` it SHALL write one JSON log line and no terminal signals.
- AC-1601.4 WHEN a notifier throws THE dispatcher SHALL log a warning and still call the other notifiers, and the step SHALL continue. The dispatcher catches every error of a notifier, so the engine does not repeat a failed notification: the action returns normally and its idempotency key is saved. The warning `Notifier failed` is in `<workDir>/logs/railhand.log`.
- AC-1601.5 BEFORE it calls any notifier, including `console`, THE dispatcher SHALL mask `title`, `action`, `where` and `report` of the notification (AC-804.3). The `recipients` stay as they are.

#### FR-1602 `desktop` (local only)
- AC-1602.1 THE notifier SHALL call, through the `exec` helper: on macOS `osascript -e 'on run argv' -e 'display notification (item 2 of argv) with title (item 1 of argv)' -e 'end run' <title> <text>`, on Linux `notify-send <title> <text>`, on Windows `powershell.exe -NoProfile -NonInteractive -Command <fixed toast script>` with the title and the text in the environment variables `RAILHAND_NOTIFY_TITLE` and `RAILHAND_NOTIFY_TEXT`. `<title>` is `railhand <key>` and `<text>` is `<title of the notification>: <action>`, with `<key>` as in AC-1601.1. Control characters SHALL become spaces, and a text that starts with `-` SHALL get a space before it. EACH program SHALL have a time limit of 10 seconds. A failed program gives the warning of AC-1601.4.
- AC-1602.2 THE title and the text SHALL never be part of a script text, only arguments or environment values.
- AC-1602.3 `check()` SHALL warn (not fail) WHEN the tool of the system is missing, and then only `console` works. On Linux the check only starts `notify-send --version`. It needs no desktop session, so on a headless server `doctor` can pass while a real pop-up fails. The module never cuts the text.
- AC-1602.4 THE program of AC-1602.1 SHALL get only these environment variables, when they are set: `PATH`, `HOME`, `DISPLAY`, `DBUS_SESSION_BUS_ADDRESS`, `XDG_RUNTIME_DIR`, `WAYLAND_DISPLAY`, `SystemRoot`, `USERPROFILE` and `LANG`, plus the two variables of the Windows toast. It SHALL never get a token or a variable of the orchestrator.

#### FR-1603 `slack-webhook` (M3)
- AC-1603.1 THE notifier SHALL post `{ "text": "<key>: <title>\n<action>\n<where>" }` as JSON to the URL from the environment variable named in `slackWebhook.webhooks[<project key>]`, else `slackWebhook.webhooks.default`, else it SHALL skip the notification and log an `info` line with the project. The line is not `debug`, because the logger of the CLI (`cli/runtime.ts`) starts at the level `info`. `<project key>` is the project key of the notification, else the part of the story key before the last `-`. A notification without both goes only to `default`.
- AC-1603.2 THE message SHALL have no personal data other than the story key and the title, and no mention.
- AC-1603.3 `check()` SHALL fail WHEN a named variable is empty, and SHALL NOT send a message. It SHALL warn WHEN `webhooks` is empty, and WHEN it has no `default` entry, because `breaker` and `process-crash` then reach no webhook.
- AC-1603.4 WHEN the post fails THE error SHALL keep its `kind`, `httpStatus` and `retryAfterMs`, so a Slack answer 429 with `Retry-After` is `transient` with the wait time. The kind follows the HTTP status: 400, 401, 403, 404 and 422 are `permanent`, 408, 429 and 5xx are `transient` (a 403 with a wait time from the headers is a rate limit and also `transient`), and any other status is `unknown`. A failure without a status (a network error or a timeout) is `transient`. A redirect SHALL NOT be followed, so a 3xx answer is a failed notification. The message SHALL NOT have the webhook URL, because the URL is a secret.
- AC-1603.5 THE notifier SHALL send the post once with one retry (`retries: 1` of `ctx.http`) and a timeout of 10 seconds. A Slack post cannot be looked up, so a retry after a lost answer can give a second message. This is the one write of the orchestrator that cannot be looked up and still has a retry, and the repeat is accepted (D-47). The dispatcher never repeats a failed notification.
- AC-1603.6 THE URL from the environment variable SHALL be an `https` URL. An `http` URL is accepted only for a loopback host (`127.0.0.1`, `localhost` or `[::1]`), for a local fake server, because plain `http` would send the secret path in clear text. Another value is a `permanent` error at the post, and `check()` fails for it.
- AC-1603.7 THE parts of the text SHALL each be one line (control characters become a space), and the characters `&`, `<` and `>` SHALL be escaped, so `<!channel>` or `<@U123>` in a title never becomes a mention. Each part has its own length limit and a cut part ends with `...`, so the whole text is at most 3000 characters. The first part is the story key, else the project key, else the kind of the notification. The part `<where>` is what the engine sends: a page or issue URL, or a local path when there is no URL, for example the story folder or the process log. A local path below the home folder of the computer holds the account name, so the module SHALL write the home folder as `~` in the title, the action and the place, with `ctx.paths.hideHome` (D-134, AC-108.30). A URL stays as it is.

## 3. Design

Files: `core-engine/src/notify/console.ts`, `core-engine/src/notify/format.ts`, `core-engine/src/notify/dispatch.ts`, `packages/modules/desktop/src/{index,notifier}.ts`, `packages/modules/slack-webhook/src/{index,notifier}.ts`. Config blocks: `notify.console.terminalSignals` (core), `slackWebhook.webhooks` (map of project key to variable name).

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-1601 | AC-1601.1 | a `questions` notification | `console` | the three lines of AC-1601.1 and the log line `ACTION NEEDED` |
| TC-1602 | AC-1601.2 | TTY with `TERM_PROGRAM=WezTerm`, then with `TERM_PROGRAM=Apple_Terminal` | `console` | BEL and OSC 9, then only BEL |
| TC-1603 | AC-1601.3 | modes `github-actions` and `service` | `console` | `::notice` line, then one JSON line |
| TC-1604 | AC-1602.1, AC-1602.2, AC-1602.4 | notification title `a"; rm -rf ~; "b` on each platform (fake `exec`), a text with control characters or a leading dash, and an environment with a token | `desktop` | the exact argument lists of AC-1602.1, and the title text appears only as one argument (macOS, Linux) or in `RAILHAND_NOTIFY_TEXT` (Windows). Only the allowed variables reach the program, and a failed program rejects |
| TC-1605 | AC-1602.3 | no `notify-send` | `check()` | warning, check passes |
| TC-1606 | AC-1603.1, AC-1603.2 | project `PROJ` without entry, `default` set, fake HTTP server, then entries for the project key and a notification without a story | `slack-webhook` | one POST to the URL of the project, else to the default URL, with the text of AC-1603.1 |
| TC-1607 | AC-1603.3 | `default` variable empty, no webhook at all, and no `default` entry | `check()` | the first fails, the others pass with a warning, no POST |
| TC-1608 | AC-1601.4 | a notifier that throws | dispatch | warning logged, other notifiers still called |
| TC-1609 | AC-1603.1 | no entry for the project and no `default` | `slack-webhook` | no POST and one `info` line |
| TC-1610 | AC-1601.5 | a secret in the title, the action and the report | dispatch | every notifier, also `console`, gets the masked copy. The recipients are unchanged |
| TC-1611 | AC-1603.4 | Slack answers 404, 410, 429 with `Retry-After`, 500 and a redirect, and a network error and a timeout | `slack-webhook` | the kind, the status and the wait time of AC-1603.4, a redirect is not followed, and no message has the URL |
| TC-1612 | AC-1603.5 | Slack answers 503 once, then always, and a permanent status | `slack-webhook` | one retry and a timeout of 10 seconds, and no retry of a permanent answer |
| TC-1613 | AC-1603.6 | an `http` URL of a public host, an `https` URL, `http` URLs of loopback hosts and a value that is no URL | post, `check()` | only `https` and loopback `http` pass, and the value is never shown |
| TC-1614 | AC-1603.2, AC-1603.7 | a title, an action and a place with the home folder, a URL, a Windows path in another letter case, markup, long parts and line breaks | `slack-webhook` | the home folder is `~`, the URL is unchanged, markup is escaped, each part is one line and is cut to its limit |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-1601 | TC-1601 to TC-1603, TC-1608, TC-1610 | T-16 |
| FR-1602 | TC-1604, TC-1605 | T-16 |
| FR-1603 | TC-1606, TC-1607, TC-1609, TC-1611 to TC-1614 | T-27 |
