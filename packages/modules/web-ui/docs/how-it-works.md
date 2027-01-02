# web-ui: how it works

Use this page to learn how the page checks a request, what each view does, which files the module uses and which limits and safety rules it keeps.

## Main flow

The engine owns the data. The module only turns a browser request into a call of the control API and sends the masked answer back. Every request goes through the same checks, in this order.

Figure: the path of one request through the server of the module.

```mermaid
flowchart TB
  subgraph S1["1. Host Check and Public Routes"]
    direction LR
    REQ["Browser HTTP request"]:::person --> HOST{"Allowed<br/>Host header?"}:::module
    HOST -->|no| DENY1["403 Forbidden"]:::blocked
    HOST -->|yes| PUB["Public routes:<br/>/health -> 200 ok<br/>/login -> AuthProvider<br/>static asset -> memory"]:::module
  end

  subgraph S2["2. Protected /api and /logout Pipeline"]
    direction LR
    SESS{"Valid session<br/>cookie?"}:::module -->|yes| CSRF{"GET, or POST with<br/>Origin + CSRF?"}:::module
    CSRF -->|yes| ROLE{"Role allows<br/>action?"}:::module
    ROLE -->|yes| API["Call core-engine<br/>ControlApi"]:::core
    API --> OK(["Masked JSON response"]):::done
    SESS -->|no| DENY2["401 / 403 error<br/>+ audit log on role deny"]:::blocked
    CSRF -->|no| DENY2
    ROLE -->|no| DENY2
  end

  S1 -->|/api or /logout| S2

  style S1 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S2 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: purple is the browser, green is a step of the module, blue is the engine, red is a refusal and teal is a good answer.

Page files need no session, except `/`. A path that is not a page file and not a route gives 404 with `{"error":"not found"}`. A known path with another method gives 405 and the header `Allow`.

## Functions

### Start, stop and check

The provider makes the adapters only when the config has a `web` block. It checks the block against the mode and reads the secret with `ctx.secrets.get`. A wrong setup stops with an error of kind `permanent` that lists all problems, for example `The web page cannot start: web.host must be 127.0.0.1 in local mode, not "0.0.0.0"`.

`WebUi.start` runs the same checks again and one more. The login method that `serve` gives must be the one that `web.auth` names. Then it reads the 16 page files into memory, listens and returns the address. In `local` mode the address is `http://127.0.0.1:<port>`. In `service` mode it is the origin of `web.publicUrl`. A second start and a busy port are errors of the same kind. `stop` closes the server and all connections.

`check()` reads the page files and says where the page will listen. It starts no server. See [Troubleshooting](troubleshooting.md#check-the-module).

In `railhand serve`, a page that does not start is logged as `The web page did not start`, and `serve` goes on without the page. In `railhand serve --setup` the same error ends the command with exit code 1.

### Login and sessions

The login method `none` makes the same user for everybody: ID `local`, name `Local user`, no groups. `GET /` makes the session when the cookie is missing, wrong or old. `GET /login` goes back to `/`.

With another method, `GET /` without a session sends the browser to `/login`. The method has the kind `form` or `redirect`:

- A `form` method shows a form. `POST /login` checks the `Origin` header and gives the fields to the method. A good login sets the session cookie and goes to `/`. A bad login shows the form again. The form page has `<meta name="referrer" content="same-origin">`. Without it a browser would send `Origin: null` with the form, because of the header `Referrer-Policy: no-referrer`, and the login would be refused.
- A `redirect` method sends the browser to the identity provider. The provider sends it back to `GET /login/callback`. The module answers with a page "Signed in" that moves on to `/`, because a `Strict` cookie is not sent after a redirect from another site.

The state of a login in progress is in a second signed cookie, `aio_login`, for 10 minutes. A login without it shows "Login expired". A failed login shows "Login failed". The text of an error is shown only when it is an `OrchError`. Any other error shows "The login failed" and the real text goes to the log.

`POST /logout` ends the session. The page button "Sign out" shows only when the method is not `none`.

### The pages

The page is one HTML file with eight script files that share one object. It draws data with `textContent` and DOM methods, never with `innerHTML`. It asks the API again every 30 seconds. The views are chosen by the URL fragment: `#stories`, `#problems` and `#settings`.

The top bar has the logo, the tabs, a health sign and the user name. The sign says "OK" or "N problems". The number is the open failures plus the failed module checks. The open failures are the rows of the Problems view with "Open only". An open breaker is one of these rows. A process crash does not count, because the process has already restarted. The tab "Settings" shows only for the role `admin`.

| Part | What you see and can do |
|---|---|
| Banners | A red banner when the kill switch is on. A banner for 24 hours after a crash was found, with the last heartbeat and the time when it was found. "Dismiss" hides it in this browser only. A red banner "The orchestrator does not answer since <time>" when a call fails. When the server refuses a call with a 4xx answer, for example for a bad story filter, the banner shows the message of the server. Each call is used on its own, so the data of a failed call stays and is marked, and the other data is new. |
| Stories view | Filters "My issues" and "Needs my attention", the button "Allow notifications" and the kill switch button. The form "Add issue". A table with key, summary, owner, state, who acts now, last update, links to the spec and pull requests, queue place, block reason and the count of open failures. |
| A story row | "Details" shows the parts and the Team Lead report of a blocked story. The buttons "Check now", "Cancel" and "Resume" work for the row. The keyboard focus stays on the same button or link when the table is drawn again. |
| Problems view | A card with start time, uptime, last crash, kill switch, breakers, module checks and last polls. Filters "Open only", story, what happened and time. The failure list, newest first. A row shows the full message, the decision, the masked log excerpt and the history. An open row loads them again at each refresh. In `local` mode it also shows the log path with "Copy path". |
| Recent notifications | The items of the notifier, at the end of the Problems view. In `local` mode with the login `none` you see all of them. Else you see those for your user ID or e-mail address and those for nobody in particular. |
| Sign out and user | The user name, and "Sign out" when a login method is on. |

The form "Add issue" takes an issue key, an issue URL, a pull request URL or the path of a story file. A path works only in `local` mode and must end with `.md`. The answer is a plain sentence, for example `No permission to edit PROJ-1234`. In `local` mode only the configured tracker user can add a story. With Jira a story that you add here is yours, whoever is its assignee.

The browser pop-ups are separate from the notifier. After you click "Allow notifications", the page shows `<KEY> needs your attention` for each new story in "Needs my attention", and the page title shows the count. This works only while the page is open.

### The page "Settings"

Other modules give sections through the control API. For example the module `atlassian` gives `atlassian.jira-workflow`. The module `web-ui` has no code for a section. It draws a form from data. See [the settings host](../../../core-engine/docs/internals/config-and-plugins.md#the-settings-host) for the engine side.

- The page draws format 1 with ten element types: `group`, `text`, `number`, `toggle`, `select`, `multiselect`, `mapping`, `rows`, `info` and `action`. A section with another format shows only the card "This section uses format <n>. This web page shows only format 1".
- An unknown type shows "This field type is not supported: <type>". Then Generate and Save are off for the section.
- The draft of each section stays in memory while the page is open. The refresh every 30 seconds never redraws this view.
- While a call of a section runs, the fields of the section are off. An answer of an older call of the section is ignored.
- A field with `refresh` runs its action when it changes. An action that discards the draft asks "Discard your changes in this section?" when the draft has changes. The change of the field itself does not count. When you say no, or the action fails, the field gets its old value back, so the form never mixes the values of two choices. A label such as "Reads Jira" marks an action that reads an outside system.
- A message with a `fieldId` shows next to its field, with a colored bar on the left of the field. Other messages show at the top. A message names a field and never a row of it, because the contract has no row key for messages. The code has no `rowKey`.

| Button | What it does |
|---|---|
| Generate | Shows the target file, the other files, each block of YAML with its instruction and warnings, the note and a "Copy" button. Follow the blocks in the shown order. It writes no file. |
| Open again | Reads the section again. It asks first when the draft has changes. |
| Save | Appears when the engine says Save is available. It asks `Write these blocks to <file>? Comments inside a replaced block may be lost.` and sends the hash of the file from the last open. |

Save works only in `local` mode and only when the config file exists, is not a link, can be written and has no variable that sets a changed value. Else the page shows the reason. After a good Save the page shows `Saved to <file>. Restart railhand to use it.` and opens the section again. When the file changed after you opened the section, you see "The file changed after you opened this section. Open the section again."

The routes of the page "Settings" all need the role `admin`:

| Route | Audit line | Status codes |
|---|---|---|
| `GET /api/settings` | none | 200, with `{"sections":[]}` when the engine has no settings |
| `POST /api/settings/{section}/open` | none | 200, 404 |
| `POST /api/settings/{section}/actions/{action}` | `settings-action` | 200, 400, 404 |
| `POST /api/settings/{section}/generate` | `settings-generate` | 200, 400, 404 |
| `POST /api/settings/{section}/save` | `settings-save` | 200, 400 (no `"confirm": true`), 404, 409 |

A refusal by role is audited for every route, also for the list and `open`. The audit line has the section, the action ID and the result, and never a value of the draft. A call that throws gives 502 `The settings call failed` and no detail.

### Notifier

The `Notifier` `web-ui` keeps the last 100 notifications in memory, newest first. It keeps the time, the kind, the story key, the title, the action, the place and the recipients. It cuts each text to 300 characters and drops the Team Lead report. The engine masks the text before it calls the notifier.

A user sees an item when it has no recipient. A user also sees an item when one recipient has the same ID or the same e-mail address, without case. The display name never matches. The login `none` gives the ID `local` and no e-mail, so in `local` mode the page shows only items with no recipient. The field `where` is sent as it is in `local` mode. In `service` mode only an `http` or `https` address is sent.

The notifier works only when `modules.notifiers` lists `web-ui` and the config has a `web` block.

### Setup mode

`railhand serve --setup` starts only this page. It runs the config load, the start checks, the lock and `create` and `check()` of each module. A failed `check()` is a warning, for example `warning: Module web-ui: <message>`. A bad config, a refused block and a failed `create` still stop with exit code 2.

Then it prints `Setup mode: only the web page runs. No story is handled.` and waits. It runs no tick, no poll, no request file and no agent run. The control API refuses `addIssue`, `act` and the kill switch with `The orchestrator runs in setup mode. Restart it with railhand serve to work on stories`. Reads and the page "Settings" work. The page shows "Setup mode: no story is handled" and switches those buttons off.

The command needs a `web` block and the module. Without them it prints `serve --setup needs the web page. Add a web block and the web-ui module` and ends with exit code 2. `Ctrl+C` ends it with 130 and `SIGTERM` with 0.

## Files and data

The module writes no file and has no `dataDir`. It reads only its own page files. The engine writes the data for the actions that you start in the page.

| What | Where | Who writes |
|---|---|---|
| Page files, 15 names in a fixed list | `static/` of the package: `index.html`, `css/app.css`, seven `js/*.js` files, `img/` icons and `manifest.webmanifest` | The package. The module reads them once at start. |
| Notifications, revoked session IDs and the random key of `local` mode | Memory of the process | The module. They are lost at a restart. |
| Request files of "Check now", "Cancel", "Resume" and a start | `<workDir>/requests/` | The control API. `serve` handles them at the next tick. |
| The saved kill switch | `<workDir>/kill-switch.json` | The engine. The value `killSwitch: true` in the config always wins. |
| Audit lines of the engine | `<workDir>/logs/process.jsonl` and `<workDir>/stories/<KEY>/logs/run-log.jsonl` | The control API. |
| Audit lines of the module, with `"module":"web-ui"` | `<workDir>/logs/railhand.log` | The module logger. |
| The config file | The file named by `--config` or `RAILHAND_CONFIG` | The engine, after "Save" in `local` mode only. |

The folder `assets/` holds the sources of the icons. The server never sends it.

## Limits and safety

### What the module allows

| Rule | `local` | `service` |
|---|---|---|
| Listen address | `127.0.0.1` only | `web.host`, any address |
| `web.auth` | any method, `none` by default | not `none` |
| Accepted `Host` | `127.0.0.1:<port>` and `localhost:<port>` | the host of `web.publicUrl` |
| Accepted `Origin` of a `POST` | `http://` and the same host | `https://` and the same host |
| Session secret | optional, random key for each process | required, at least 32 characters |
| Session cookie | `aio_session` | `__Host-aio_session` with `Secure` |
| Story file path in "Add issue" | allowed | refused |
| Log path of a failure, `Save` | sent and allowed | not sent, not available |
| `Strict-Transport-Security` | no | yes, `max-age=31536000` |

The module never trusts `X-Forwarded-Host` or `X-Forwarded-Proto`. It reads `X-Forwarded-For` only from the proxies of `web.trustedProxies`.

### Checks of each request

1. The `Host` header must be accepted, else 403 and no data.
2. A `POST` must have an `Origin` that equals the origin of the server. A missing `Origin` is refused.
3. A `POST` must have the header `X-CSRF-Token` with the token from `GET /api/status`. The token is an HMAC of the session ID, so the server keeps no state. A wrong `POST` gives 403 and the audit line `refused-post`.
4. A change must be allowed by the role. A refusal gives 403 and an audit line with `ok: false`.
5. The login `POST /login` checks the `Origin` but needs no token, because there is no session yet.

### Headers, cookies and answers

Every response has these headers: `Content-Security-Policy` (`default-src 'self'`, `base-uri 'none'`, `form-action 'self'` and `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Cross-Origin-Resource-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin` and a `Permissions-Policy` that turns off camera, microphone and location. Answers have `Cache-Control: no-store`.

The session cookie is `HttpOnly`, `SameSite=Strict` and `Path=/`. Its value is `<base64url JSON>.<HMAC SHA-256>`, and a changed byte gives 401. The login cookie is `SameSite=Lax`.

Every answer comes from the control API, which masks secrets before the module sees the text. The module adds no secret. A change error keeps its text only when it is an `OrchError`, cut to 300 characters. Any other error gives `The action failed` and the detail goes to the audit line. A failed read gives 502 `The orchestrator does not answer`.

### Limits

| Limit | Value |
|---|---|
| Body of a request | 64 KB, else 413 `The request is too big` |
| Time of a request | 30 seconds, else 503 `The request took too long` |
| Header size, connections | 16 KB, 200 |
| Input of "Add issue" | 2000 characters, no control character |
| Failure list | 200 records. `since` is 1 to 8760 hours |
| Notifications | the last 100, each text at most 300 characters |
| Session | `web.sessionHours`, up to 720. The ID, name and e-mail of the user have at most 200 characters. With `web.roles` the session keeps only the groups that give the role. Without it, at most 20 groups |
| Login in progress | 10 minutes |
| Call of a settings provider | 25 seconds, set by the engine |

The module has no retry. The page asks again at the next refresh. The list of logged out sessions and the random key of `local` mode live in the memory of one process. A restart ends the sessions of `local` mode. With a fixed secret, a cookie of a logged out session works again after a restart until it expires.

## Next steps

- [Troubleshooting](troubleshooting.md)
- [Configuration](configuration.md)
- [Processing workflow](../../../core-engine/docs/guide/processing-workflow.md)
