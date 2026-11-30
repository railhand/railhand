# @railhand/web-ui

Gives the `railhand` orchestrator an optional local web page to see stories, add issues, use the kill switch and read the list of failures.

## Why this package exists

The command line is enough for one story, but a team that runs many stories needs one place to see their state and to stop all work fast. This module is that page. It is a separate module because it opens a network port and handles logins, so it must start only when you ask for it with a `web` block in the config.

## What it does

- Shows the stories, their parts, who must act now and links to specs and pull requests.
- Lets you add an issue, check, cancel or resume a story, and turn the kill switch on and off.
- Shows a list of failures with the masked log excerpt, and the state of the process.
- Shows browser notifications when something needs your attention.
- Uses a plain HTML page on `node:http` with no extra library. It talks to the core only through the control API.
- Local mode needs no login and listens on `127.0.0.1` only. Service mode needs a login plugin, an `https` address and a session secret.

## Install

The module is bundled in the `railhand` distribution. You install nothing extra for local mode:

```bash
npm install --global @railhand/cli
railhand doctor
```

Service mode needs a login plugin, which is not bundled. Install one with `railhand plugin add`:

```bash
railhand plugin add @railhand/auth-oidc@0.1.0   # or @railhand/auth-ldap@0.1.0
```

See the README of [auth-oidc](../auth-oidc/README.md) and [auth-ldap](../auth-ldap/README.md).

To work on the code of this repository, install the workspace from the repository root:

```bash
npm ci --ignore-scripts
```

## Configure

> **Security.** The page can start actions and turn the kill switch on and off, so treat it as an admin tool.
> - Local mode with `auth: none` gives a session to any program on the same computer that can reach the port. Use it for one trusted user only.
> - Service mode needs a login plugin, an `https` `publicUrl` behind a TLS proxy and a session secret of at least 32 random characters.
> - Keep the session secret in an environment variable, never in the config file or in a log.
> - Do not expose the page to a network without a login plugin.

Without a `web` block no web server starts. To turn the page on, add a `web` block to your config file (by default `~/.railhand/config.yaml`).

Local mode, no login:

```yaml
mode: local

user:
  name: jdoe

web: {}
```

Service mode behind a TLS proxy, with a login plugin and the session secret in an environment variable:

```yaml
mode: service

web:
  host: 0.0.0.0
  auth: ldap                              # or oidc, the plugin needs its own block
  sessionSecretEnv: RAILHAND_WEB_SECRET    # the NAME of the variable
  publicUrl: https://orch.yourcompany.example
```

```bash
export RAILHAND_WEB_SECRET="$(openssl rand -base64 48)"
```

Start `railhand serve` and open the address that the process prints, for example `http://127.0.0.1:8787`. All keys, defaults and rules are in [Configuration reference](#configuration-reference).

## Make changes

Code is in `src/` and `static/`:

- `src/index.ts` (module provider), `src/web-ui.ts` (the `WebUi`), `src/server.ts` (request flow), `src/routes.ts` (API route table), `src/api.ts` (API handlers).
- `src/login.ts` and `src/login-page.ts` (login routes), `src/session.ts` (signed cookies and CSRF token), `src/csrf.ts` (Host and Origin checks).
- `src/headers.ts`, `src/body.ts`, `src/static.ts` (the fixed list of page files), `src/config.ts`, `src/auth-none.ts`, `src/notifier.ts`.
- `static/`: plain HTML, CSS, JavaScript and SVG with no library and no build step.
- `test/`: real `node:http` tests on random ports with a fake control API. `test/demo.ts` is for `npm run demo`.

Write the test first, then the code. The full rules are in [AGENTS.md](AGENTS.md). A person must review every change of `csrf.ts`, `session.ts`, `server.ts`, `login.ts` and `api.ts`.

The most typical change is a new API route:

1. Write a failing test in `test/routes.test.ts`. A `POST` route also needs a test for the `Origin` check and the CSRF token.
2. Add the handler in `src/api.ts` and one line in `API_ROUTES` in `src/routes.ts`.
3. If the page needs the route, change the files in `static/js/`. Use `textContent` and DOM methods, never `innerHTML`.
4. Run the commands in the next section. To see the page with sample data, run `npm run demo -w @railhand/web-ui` and open `http://127.0.0.1:8787`.

## Check and build

Run these from the repository root:

```bash
npm run typecheck -w @railhand/web-ui
npx eslint packages/modules/web-ui
npm test -w @railhand/web-ui
npm run build -w @railhand/web-ui
```

Run one test file:

```bash
node --test --conditions=source packages/modules/web-ui/test/routes.test.ts
```

On a Mac whose default Node.js is older than 24.12, run `export PATH=/opt/homebrew/bin:$PATH` first.

## Package facts

| Field | Value |
|---|---|
| Kind | Module (plugin). |
| Module id | `web-ui` |
| Milestone | M2 |
| License | Apache 2.0 |
| Spec | [web-ui.md](../../../docs/spec/packages/web-ui.md) |
| Ports | `WebUi` (`web-ui`), `Notifier` (`web-ui`), `AuthProvider` (`none`) |
| Modes | `local`, `service` (service only with a login plugin) |

The module is an internal web server on `node:http` with one plain HTML page. It talks to the core only through the `ControlApi` of `core-api`. It never reads state, files or the config of other modules. Without the module, or without the `web` block, no web server starts.

**Security review.** This package is web server code. It can start actions and the kill switch. A person must review `src/csrf.ts`, `src/session.ts`, `src/server.ts`, `src/login.ts` and `src/api.ts` before a merge (plan section 7).

## Configuration reference

```yaml
web:
  host: 127.0.0.1            # local mode allows only 127.0.0.1
  port: 8787                 # 0 to 65535
  auth: none                 # none | oidc | ldap
  sessionSecretEnv: RAILHAND_WEB_SECRET   # name of an environment variable, at least 32 characters
  sessionHours: 12           # how long a login stays valid, up to 720
  publicUrl: https://orch.yourcompany.example   # service mode only
  roles:                     # optional, see the table
    admin: [orch-admins]
    operator: [orch-ops]
  trustedProxies: [10.0.0.1]   # optional, IP addresses of your reverse proxies
```

| Key | Default | Meaning |
|---|---|---|
| `host` | `127.0.0.1` | The address to listen on. In local mode any other value stops the start. In service mode any address is allowed, for example `0.0.0.0`. |
| `port` | `8787` | The port. |
| `auth` | `none` | The login method. `none` is allowed only in local mode. `oidc` and `ldap` need their plugin packages. |
| `sessionSecretEnv` | not set | The environment variable that holds the key for the session cookie (HMAC SHA-256). Required in service mode. In local mode a random key is made for each process, so a restart ends all sessions. |
| `sessionHours` | `12` | Lifetime of a session. |
| `roles` | not set | Group names of the login method for the roles `admin` and `operator`. A user in no listed group is a `viewer`, who can only read. An `operator` can add, check, cancel and resume stories. An `admin` can also use the kill switch. Without `roles` each logged-in user is an `admin`. The refusal is a 403 and an audit line. `GET /api/status` has the `role`. The page does not use it yet. |
| `trustedProxies` | not set | IP addresses (no names, no ranges) of reverse proxies in front of the server. A request from one of them may give the client address in `X-Forwarded-For`. The server reads the header from the right and takes the first address that is not a listed proxy. Without this key the header is ignored, so the login limits and the audit log see the address of the proxy. The proxy must set or append the header and must not pass a header from the client unchanged. |
| `publicUrl` | not set | The address that users type, with `https://`. Required in service mode. It sets the accepted `Host` header, the accepted `Origin` and the address for login redirects. |

The config key list of the module is `web`. A config without the `web` block makes no adapter.

## Credentials

- The session secret: an environment variable named by `web.sessionSecretEnv`. Use a random text of at least 32 characters, for example `openssl rand -base64 48`. It is never written to a page, a log or a cookie.
- The login plugins (`auth-oidc`, `auth-ldap`) hold their own secrets.
- The page never shows a token or a secret. The CSRF token is made from the session and has no other use.

## `doctor`

`railhand doctor` runs `check`. It reads the files of `static/` (a missing file is a failure) and says on which address the page will listen. It starts no server and writes nothing. With `web.auth` other than `none` it adds a warning that the login plugin package is needed. Config errors (wrong host in local mode, `auth: none` in service mode, missing `publicUrl` or secret in service mode) stop the start with a message that lists all problems.

## Limits per system

- A JSON body can have at most 64 KB (413 above). A request has 30 seconds to end (503 after that).
- At most 200 failure records are sent.
- The page keeps the last 100 notifications in memory. They are lost at a restart.
- A session cookie holds the user (ID, name and email cut to 200 characters, at most 20 groups). The groups are dropped when the user data is over 2800 bytes, so the cookie stays under 4096 bytes.
- The login of a session is not shared between processes. Use one process or the same `sessionSecretEnv` everywhere. A logout is remembered in memory only, so after a restart a copy of an old cookie works again until it expires.

## Troubleshooting

| Message or symptom | Cause and fix |
|---|---|
| `web.host must be 127.0.0.1 in local mode` | Local mode allows only `127.0.0.1`. Use service mode with a login plugin to listen on another address. |
| `web.auth "none" is allowed only in local mode` | Set `web.auth` to `oidc` or `ldap` and install the plugin. |
| `web.publicUrl must start with https://` | Put the page behind a reverse proxy with TLS. |
| `403 forbidden` on every request | The `Host` header is not accepted. Use `http://127.0.0.1:<port>` or `http://localhost:<port>` in local mode. In service mode the proxy must pass the `Host` header of `publicUrl`. |
| A button gives 403 | The `Origin` or the CSRF token is wrong. Reload the page. A proxy that changes the `Origin` header breaks this. |
| `EADDRINUSE` | Another program uses the port. Change `web.port`. |
| The page says "The orchestrator does not answer" | A call to the core failed. The last data stays visible and is marked as old. |
| After a restart the page asks for a login | In local mode the key is random for each process. Set `sessionSecretEnv` to keep sessions. |

## Examples

To try the page with sample data and without the engine, run `npm run demo -w @railhand/web-ui` and open `http://127.0.0.1:8787`.

The local and service examples are in [Configure](#configure).

## Routes

`GET /`, `GET /static/*` (fixed list), `GET /health`, `GET /api/status`, `GET|POST /api/issues`, `POST /api/issues/{key}/{check|cancel|resume}`, `POST /api/kill-switch`, `GET /api/failures?open=&story=&since=` (`since` is a number of hours), `GET /api/failures/{id}`, `POST /logout`, and the login routes `GET /login`, `POST /login`, `GET /login/callback`.

Rules: every `POST` needs the `Origin` of the server and the header `X-CSRF-Token` (from `/api/status`). Every response has `Content-Security-Policy`, `X-Content-Type-Options`, `Referrer-Policy` and `X-Frame-Options`. `/health` and static files need no login but still need an accepted `Host` header.

## Manual check list (TC-1709)

Run `npm run demo -w @railhand/web-ui`, open `http://127.0.0.1:8787` in a browser and check each item. A person marks the list in the manual smoke test (`e2e/SMOKE.md`).

AC-1703.4, views and refresh:
- [ ] `#stories` shows the table of stories and `#problems` shows the failure list. The browser back button switches the view.
- [ ] The data refreshes every 30 seconds (change the data of the demo and wait).

AC-1703.5, Stories view:
- [ ] The table shows key (a link when the story has a URL), summary, owner, state chip, who acts now, last update, spec and PR links, queue position and reason, block reason, a badge with the open failures.
- [ ] The button "Details" of a row opens the parts of the story and the Team Lead report of a blocked story.
- [ ] "My issues" and "Needs my attention" change the list.
- [ ] "Add issue" shows the answer in plain words. The input `PROJ-1234` shows "No permission to edit PROJ-1234".
- [ ] "Check now", "Cancel" and "Resume" work for a row. The kill switch button asks first and then turns the switch on and off, and a red banner shows while it is on.

AC-1703.6, Problems view:
- [ ] Failure records are sorted newest first. "Open only" is on by default. The filters story, what happened and time (24 hours, 7 days) work.
- [ ] A row opens to show the full message, the masked log excerpt, the decision, the report and the history. In local mode it shows the log path and "Copy path" copies it.
- [ ] The process card shows start, uptime, last crash, kill switch, breakers, module checks and last polls.

AC-1703.7, top bar and crash banner:
- [ ] The top bar shows "OK" in green, or "N problems" in red when there are open failures, open breakers, a failed module check or a crash in the last 24 hours.
- [ ] After a crash a banner shows. "Dismiss" hides it in this browser only (open the page in a private window to see it again).

AC-1703.8, no answer:
- [ ] Stop the demo process. Within 30 seconds the page shows "The orchestrator does not answer since <time>" and keeps the old data, marked as old.

AC-1703.9, notifications:
- [x] "Allow notifications" asks the browser. After that a new item of "Needs my attention" gives a browser notification, and the count is in the page title.

AC-1704, design:
- [ ] Dark teal top bar (`#173b3b`) with logo, product name and user. Warm light background in the light theme and a dark teal background in the dark theme (system setting). White cards with a thin border. A sticky table header. One teal primary color. State chips have color and text.
- [ ] Everything works with the keyboard only (Tab, Enter, Space) and the focus is always visible.
- [x] The icons follow AC-1704.4 and show one robot, from the drawing `assets/robot-source.svg`. All icons show the whole robot with its screen. `img/icon.svg` is the detailed drawing. `favicon.ico` (16, 32 and 48 px) uses the three small pictures `assets/icon-16.png`, `icon-32.png` and `icon-48.png`, drawn for those sizes. `apple-touch-icon.png` (180 px, no transparency), `icon-192.png` and `icon-512.png` show the detailed drawing on a light background. `manifest.webmanifest` lists the two large PNG files.

## Chosen details

The spec leaves these details open. Each one is the simplest solution that changes no contract, test or gate.

- **Config and adapters.** The config key is `web`. The `web` block is optional. Without it `create` makes no adapter. With it, `create` makes the `WebUi`, the `Notifier` `web-ui` and the `AuthProvider` `none`. `create` and `start` check the same rules.
- **Extra service rules.** In service mode `publicUrl` must be `https`, `sessionSecretEnv` must name a variable with at least 32 characters, and the login method must be the one that `web.auth` names. The accepted `Host` header is the host of `publicUrl`. The module does not trust `X-Forwarded-*` headers.
- **Session.** The cookie is `<base64url JSON>.<HMAC SHA-256>` with the user, a random session ID and the expiry. The cookie name is `aio_session`. In service mode it is `__Host-aio_session` and `Secure`. The CSRF token is the HMAC of the session ID, so no server state is needed. A logout puts the session ID in a memory list until the expiry.
- **Login state cookie.** A login in progress keeps its `saved` data in a second signed cookie (`aio_login`, 10 minutes). It is `SameSite=Lax` because the identity provider sends the browser back from another site. After a redirect login the server answers with a page with a meta refresh to `/`, because a `Strict` cookie is not sent when another site starts a redirect chain.
- **Session for `none`.** `GET /` makes a session when the cookie is missing, wrong or expired. API calls without a valid session get 401. In local mode with `none`, any program on the same computer that can reach the port gets a session, so local mode is for one trusted user.
- **CSP.** The header starts with `default-src 'self'` and adds `base-uri 'none'`, `form-action 'self'` and `frame-ancestors 'none'`. Other headers added: `Cross-Origin-Resource-Policy`, `Cross-Origin-Opener-Policy`, `Permissions-Policy`, `Cache-Control: no-store`, and `Strict-Transport-Security` in service mode.
- **Page files.** The page has four script files that share one object `window.AO` (`js/dom.js`, `js/stories.js`, `js/problems.js`, `js/app.js`), because the lint rule allows 400 lines per file. The icon files are `img/icon.svg` (the logo uses the same file), `img/favicon.ico` with the sizes 16, 32 and 48 px, `img/apple-touch-icon.png`, `img/icon-192.png`, `img/icon-512.png` and `manifest.webmanifest`. The sources are in `assets/` (`robot-source.svg` and the three small PNG files) and the page does not serve them. The fixed file list is in `src/static.ts`.
- **Answers.** `GET /api/issues` answers `{ "issues": [...] }` and fills `queue` from `ControlApi.queue()` when a story has none. `GET /api/failures` answers `{ "failures": [...] }`. `/api/status` answers the `ProcessStatus` plus `csrfToken`, `user`, `mode`, `local`, `authKind` and `notifications`.
- **"My issues".** The query `mine=1` becomes `owner = currentTrackerUser(user).id`. The control API treats the `owner` filter of `listStories` as a tracker user ID. When no tracker user is found the list is empty.
- **Errors.** Errors of `addIssue`, `act` and `setKillSwitch` are sent as 400 with the message of the error (control characters removed, at most 300 characters) only when the error is an `OrchError`, because the control API promises masked text for it. Any other error gives the fixed text "The action failed" and its detail goes to the `audit` log line. The login page works the same way: the text of a login plugin error is shown only for an `OrchError`, otherwise the page says "The login failed" and the real text goes to the log. Errors of read calls give 502 "The orchestrator does not answer" without details.
- **Story file path.** In service mode `addIssue` refuses an input that looks like a file path (starts with `/`, `~`, `.`, `file:` or a drive letter, or has a backslash), so a remote user cannot point the server to its own files.
- **Audit.** Every change and every refused `POST` is logged with the module logger as `audit` with the fields `action`, `target`, `userId`, `userName`, `ok`, `detail` and `remote`. The control API writes its own audit line too (AC-813.1).
- **Notifications.** The notifier keeps the last 100 and drops the Team Lead report. The page shows a notification when it has no recipient or when a recipient matches the user by ID or e-mail address (without case), never by display name. The `where` field is sent as is in local mode and only for `http` and `https` addresses in service mode.
- **Timeout.** The server uses `requestTimeout` of 30 s and a response timeout of 30 s that answers 503. The tests use a shorter value through the option `requestTimeoutMs` of `WebUiServer`.
- **Tests were written after the code.** The first version of the code and the tests were written in one pass because of a restart of the session. All tests pass, but they were not seen failing first.
