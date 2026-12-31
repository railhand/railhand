---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# web-ui module: Specification

| Field | Value |
|---|---|
| Package | `@railhand/web-ui`, folder `packages/modules/web-ui`, module ID `web-ui` |
| Ports | `WebUi`, `Notifier` (`web-ui`), `AuthProvider` (`none`) |
| Modes | `local`, `service` (service only with a login plugin) |
| Milestone | M2 (task T-22), settings M5.1 (task T-49) |
| Index | [README](../README.md) |

## 1. Purpose

An optional internal web server on `node:http` and one plain HTML page. The orchestrator works the same without it. Without the module or without the `web` block, no web server starts. The module talks to the core only through the `ControlApi` of `core-api`, never imports `core-engine`, and never reads state, files or config of other modules.

## 2. Requirements

#### FR-1701 Server
- AC-1701.1 THE server SHALL serve: `GET /`, `GET /static/*` (a fixed file list, no directory listing), `GET /favicon.ico`, `GET /apple-touch-icon.png`, `GET /manifest.webmanifest` (AC-1704.4), `GET /api/issues`, `POST /api/issues`, `POST /api/issues/{key}/{action}` (`check`, `cancel`, `resume`), `POST /api/kill-switch`, `GET /api/failures?open=&story=&since=` (at most 200), `GET /api/failures/{id}`, `GET /api/status`, `GET /health`, the settings routes of AC-1706.1, and the login routes of the auth provider.
- AC-1701.2 THE server SHALL answer a JSON body over 64 KB with 413, time out requests after 30 s, and answer unknown routes with 404 JSON `{ "error": "not found" }`.
- AC-1701.3 EVERY response SHALL have `Content-Security-Policy: default-src 'self'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and `X-Frame-Options: DENY`.
- AC-1701.4 THE `check()` of the module SHALL NOT warn about the login plugin of `web.auth`, because a module cannot see the other modules. A login method that is missing is reported by the start checks (AC-209.1) and by `doctor` (AC-212.3).

#### FR-1702 Sessions, CSRF and host checks
- AC-1702.1 THE session SHALL be a cookie signed with HMAC SHA-256 (key from `web.sessionSecretEnv`, or a random key per process in local mode), `HttpOnly`, `SameSite=Strict`, and `Secure` in service mode, valid for `web.sessionHours` (default 12).
- AC-1702.2 EVERY `POST` SHALL need a valid CSRF token (from `GET /api/status`) and an `Origin` header equal to the server origin, else 403.
- AC-1702.3 WHILE the mode is `local` THE server SHALL listen only on `127.0.0.1`, SHALL accept only the `Host` header `127.0.0.1:<port>` or `localhost:<port>`, and `web.auth: none` SHALL be allowed only in this mode. A `web.host` other than `127.0.0.1` in local mode SHALL stop the start.
- AC-1702.4 WHILE the mode is `service` THE start SHALL fail WHEN `web.auth` is `none`. A start that the config does not allow, and a second start, SHALL give an `OrchError` of kind `permanent`.

#### FR-1703 Page
- AC-1703.1 THE page SHALL be `static/index.html` with separate `css/app.css`, `js/app.js` and the icon files of AC-1704.4, no inline script or style, no library, no bundler, no build step.
- AC-1703.2 IF a file in `static/` has an `http://` or `https://` URL (except XML namespace URIs such as `http://www.w3.org/2000/svg`) THEN THE test `no-external-urls` SHALL fail.
- AC-1703.3 THE JavaScript SHALL put data into the page only with `textContent` and DOM methods, never with `innerHTML`.
- AC-1703.4 THE page SHALL have two views selected by the URL fragment, `#stories` and `#problems`, and SHALL refresh the data every 30 seconds.
- AC-1703.5 THE "Stories" view SHALL show a table of stories (key with link, summary, owner, state, who acts now, last update, spec and PR links, queue position and reason, block reason with the report, a badge with the count of open failures), a row that opens to show each part, the filters "My issues" and "Needs my attention", the form "Add issue" (key, URL, story file path or PR URL), the row actions `Check now`, `Cancel`, `Resume`, and one kill switch button.
- AC-1703.6 THE "Problems" view SHALL show the failure records newest first with the filters "Open only" (default), story, what happened and time (24 hours, 7 days), a row that opens to show the full message, the masked log excerpt, the decision reason, the report, the history and (local mode) the log path with a "Copy path" button, and a process card (start, uptime, last crash, kill switch, breakers, module checks, last polls).
- AC-1703.7 THE top bar SHALL show "OK" in green, or "N problems" in red. N SHALL be the number of open failures (AC-813.3) plus the number of failed module checks. An open breaker SHALL count only as its failure record, and a process crash SHALL NOT count. After a process crash a banner SHALL show for 24 hours from the time when the crash was found, with the text "The orchestrator stopped without a clean exit. Last heartbeat: <heartbeat>. Found: <time>.", and "Dismiss" SHALL hide it only in this browser (`localStorage`).
- AC-1703.8 WHEN an API call fails THE page SHALL show "The orchestrator does not answer since <time>" and keep the last data marked as old.
- AC-1703.9 WHEN the user allows it THE page SHALL show a browser notification for each new item of "Needs my attention" while the page is open, and the count SHALL be in the page title.
- AC-1703.10 THE notifier of the module SHALL show a notification to a user only WHEN one of its `recipients` has the same `id` or the same e-mail address (without case) as the user, or WHEN it has no recipient. The display name SHALL never match.

#### FR-1704 Design and resources
- AC-1704.1 THE page SHALL use a top bar with the logo, the product name, the tabs and the user, which is white with a thin bottom border (light theme) and has the color of the cards (dark theme), a soft teal background for the active tab, a warm light background with white cards with a thin border (light theme), a dark teal background with dark cards (dark theme, used when the system or the browser asks for it), a data table with a sticky header, one teal primary color, state chips with color and text, and an 8 px spacing grid.
- AC-1704.2 Text contrast SHALL meet WCAG 2.2 AA (4.5:1 for normal text), and every action SHALL work with the keyboard.
- AC-1704.3 THE page SHALL use the system font stack and no font files (D-32). Icons SHALL be SVG files drawn for the module, or files free for any use (Apache 2.0, MIT) listed in `THIRD_PARTY_LICENSES.md`. Every icon SHALL show the whole robot mascot with its screen, in all sizes (empty space around it may be cut). `img/icon.svg` is the detailed drawing with a square `viewBox`. The `.ico` file uses three small pictures drawn by hand for 16, 32 and 48 px (`assets/icon-16.png`, `icon-32.png` and `icon-48.png`), so that they are readable on a light and on a dark tab. The source files are in `assets/` (supplied by the owner), and the server does not serve them.
- AC-1704.4 THE module SHALL have these six files, made once and committed as files (D-32), and no other icon file:

  | File | Content | Served at |
  |---|---|---|
  | `img/icon.svg` | the vector drawing, the main icon of current browsers | `/static/img/icon.svg` |
  | `img/favicon.ico` | exactly three sizes, 16, 32 and 48 px, from the three small pictures of `assets/` | `/favicon.ico` (the root path is fixed, because some tools ask for it without reading the page) |
  | `img/apple-touch-icon.png` | 180 x 180 px with an opaque background (no transparency), from the whole drawing | `/apple-touch-icon.png` |
  | `img/icon-192.png` | 192 x 192 px, from the whole drawing | `/static/img/icon-192.png` |
  | `img/icon-512.png` | 512 x 512 px, from the whole drawing | `/static/img/icon-512.png` |
  | `manifest.webmanifest` | JSON with `name`, `short_name` and `icons` for `icon-192.png` and `icon-512.png` (`type: image/png`, with `sizes`) | `/manifest.webmanifest` |
- AC-1704.5 THE `<head>` of `index.html` and of the login page SHALL link the icons in this form, and no other `rel="icon"` link:

  ```html
  <link rel="icon" href="/favicon.ico" sizes="32x32">
  <link rel="icon" href="/static/img/icon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="manifest" href="/manifest.webmanifest">
  ```

  The `sizes="32x32"` on the `.ico` link stops Chrome from taking the `.ico` file instead of the SVG file. The logo in the top bar uses `icon.svg`.

#### FR-1705 Add issue and actions
- AC-1705.1 `POST /api/issues` SHALL call `ControlApi.addIssue` with the logged-in user as owner and SHALL show errors in plain words, for example "No permission to edit PROJ-1234". The owner rule and the kill switch persistence are in D-40.
- AC-1705.2 EVERY action SHALL be written to the audit log with the logged-in user.
- AC-1705.3 WHERE `web.roles` (`admin` and `operator`, each a list of group names of the login method) is set THE server SHALL give each user the role `admin`, `operator` or `viewer` from the groups, SHALL answer a change that the role does not allow with 403 and an audit line with `ok: false`, and SHALL send the role in `GET /api/status`. A `viewer` reads only, an `operator` adds, checks, cancels and resumes stories, an `admin` also uses the kill switch. WITHOUT `web.roles` each logged-in user SHALL be an `admin` (A-04, first version without roles). The method `none` gives a user no group, so with `auth: none` and `web.roles` set each user is a `viewer`. The page uses the role to show the link "Settings" only to an `admin` (AC-1706.6).
- AC-1705.4 WHERE `web.trustedProxies` (a list of IP addresses, no names and no ranges) is set THE server SHALL read the client address from `X-Forwarded-For` only for a request whose socket address is in the list, from the right, and SHALL take the first entry that is not in the list. Otherwise the server SHALL use the socket address and ignore the header. WITHOUT the key the header is always ignored. The client address is `AuthRequest.remoteAddress` and the `remote` field of the audit line.

#### FR-1706 Settings (M5.1)
The page "Settings" shows the sections that modules give through `ControlApi.settings` (core-api section 3.11). The module never imports another module and has no code for a section (D-77).
- AC-1706.1 THE server SHALL serve `GET /api/settings`, `POST /api/settings/{section}/open`, `POST /api/settings/{section}/actions/{action}`, `POST /api/settings/{section}/generate` and `POST /api/settings/{section}/save`. `{section}` SHALL match `^[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]{0,62}$` and `{action}` SHALL match `^[a-z0-9][a-z0-9-]{0,62}$`, else the answer is 404. The body of `open` is `{}`, the body of `actions` and `generate` is `{ "draft": {...} }`, and the body of `save` is `{ "draft": {...}, "fileHash": "<hex>", "confirm": true }`. The rules of FR-1701 and FR-1702 apply (64 KB, 30 s, CSRF token, `Origin`).
- AC-1706.2 EVERY settings route SHALL need the role `admin` (AC-1705.3, D-66). Another role SHALL get 403 and an audit line with `ok: false`. WITHOUT `web.roles` each logged-in user is an `admin`.
- AC-1706.3 WHEN the control API has no `settings` THE route `GET /api/settings` SHALL answer `{ "sections": [] }` and the other settings routes SHALL answer 404.
- AC-1706.4 THE server SHALL answer `unknown-section` and `unknown-action` with 404, `invalid-draft` with 400, `conflict` and `save-unavailable` with 409, and every other result with 200 and the JSON of the control API. A `save` without `"confirm": true` SHALL get 400.
- AC-1706.5 THE server SHALL write an audit line for each settings `POST` except `open` (actions `settings-action`, `settings-generate`, `settings-save`) with the user, the section, the action ID and `ok`. The line SHALL NOT hold a value of the draft.
- AC-1706.6 THE page SHALL have a third view `#settings`. Its link SHALL be in the top bar only WHEN `GET /api/status` gives `role: admin`. The view lists the sections by module and shows one section at a time. The refresh every 30 seconds (AC-1703.4) SHALL NOT change this view, so a draft is not lost.
- AC-1706.7 THE page SHALL show the ten element types of format 1 with DOM methods and `textContent` only (AC-1703.3). WHEN `format` is not 1 THE section SHALL show only the card "This section uses format <n>. This web page shows only format 1". WHEN an element type is unknown THE page SHALL show "This field type is not supported: <type>" in its place, and the buttons Generate and Save SHALL be off for the section.
- AC-1706.8 THE page SHALL keep the draft of each section in memory while the page is open. After each answer with a view THE values of the view SHALL become the draft (D-77). WHEN a field with `refresh` changes THE page SHALL run that action with the draft. WHEN an action has `discardsDraft` and the draft has changes THE page SHALL first ask "Discard your changes in this section?". The change of the field that runs the action SHALL NOT count as a change for this question. WHEN the person says no, or the action fails, THE field SHALL get its old value back. THE button of an action with the effect `reads-external`, a field whose `refresh` names such an action, and the Generate button when `changesEffect` is `reads-external` SHALL show the label of the effect, for example "Reads Jira".
- AC-1706.9 THE result of Generate SHALL show the target file (with "does not exist yet" when `exists` is false), the other files, each block with its instruction and its warnings, the YAML in a `<pre>` element with a "Copy" button (`navigator.clipboard.writeText`), and the note. A message with the level `error` SHALL be shown next to its field when it has `fieldId`, else at the top of the section. A message names a field and never a row of a mapping or a table. The contract has no row key for a message, and the code of the page has no `rowKey`.
- AC-1706.10 WHEN `target.save.available` is true THE section SHALL have a row with the button "Save", next to the buttons Generate and Open again and also without a Generate before. The button SHALL have the normal size of a button and SHALL NOT be as wide as the page. THE full path of the target file SHALL be shown to the right of the button. The page SHALL ask "Write these blocks to <file>? Comments inside a replaced block may be lost." and then call `save` with the `fileHash` of the last `open` of the section. A `conflict` SHALL show "The file changed after you opened this section. Open the section again.". A new Save SHALL first remove the note of an earlier Save, so the page never shows both. After a good Save THE page SHALL show the note and open the section again (AC-1706.14), so the next Save uses the new `fileHash`. WHEN Save is not available THE page SHALL show the reason in the same place.
- AC-1706.11 A failed call, an `ok: false` result, or an answer that is not JSON SHALL show its message in the section only. The other sections and the views `#stories` and `#problems` SHALL work.
- AC-1706.12 THE files `static/js/settings-model.js` and `static/js/settings.js` SHALL be in the fixed file list (AC-1701.1) and SHALL be loaded by `index.html`. `settings-model.js` holds the logic without the DOM: the supported types, the draft from a view, the state of the Generate and Save buttons, and the labels of the effects.
- AC-1706.13 WHEN `GET /api/status` gives `setupMode: true` (FR-815) THE top bar SHALL show "Setup mode: no story is handled", and the buttons Add issue, Check now, Cancel, Resume and the kill switch SHALL be off.
- AC-1706.14 WHEN the page opens a section again (after a good Save, and for "Open again") THE values of the fields that have `refresh` (for example the scope and the reference project) SHALL stay as the person had them, and the other values SHALL come from the file. After `open` the page SHALL set back each such value that the new view shows differently and SHALL run the `refresh` action of the first of these fields with the new draft, without the discard question and without removing the note. WHEN this action fails, THE fields SHALL show the values of the file.
- AC-1706.15 WHEN the view `#settings` has no section THE page SHALL say that sections come from selected modules, and SHALL show the config change for the Jira workflow settings: the value `atlassian` for `modules.tracker` and the block `atlassian` with `siteUrl` and `auth`. THE shown fragment SHALL pass the start checks of `railhand serve` after the person writes the address of the Jira site. THE page SHALL warn not to add a second `modules` block and that the stories then come from Jira.

## 3. Design

Config block `web`: `host` (default `127.0.0.1`), `port` (8787), `auth` (`none`, `oidc`, `ldap`), `sessionSecretEnv`, `sessionHours` (12), `publicUrl` (service mode), `roles` (optional, AC-1705.3), `trustedProxies` (optional, AC-1705.4). Files: `src/index.ts`, `src/server.ts` (route table), `src/static.ts`, `src/body.ts`, `src/session.ts`, `src/csrf.ts`, `src/headers.ts`, `src/api.ts`, `src/auth-none.ts`, `src/notifier.ts`, `static/...`. Unit tests use a fake `ControlApi` and real HTTP calls to a server on a random port. `npm run demo` starts the server on port 8787 with the fake control API of `test/demo-control.ts`. The `web-ui` notifier keeps the last 100 notifications in memory for the page.

Settings (M5.1): `src/settings-api.ts` (new) has the handlers of AC-1706.1. `src/routes.ts`, `src/permissions.ts` (a new `WebAction` `settings` that needs `admin`), `src/static.ts`, `static/index.html`, `static/js/app.js` (the link and the view) and `test/demo-control.ts` get added lines. `test/demo-control.ts` gives two sections for `npm run demo`: `example.all-types` with one element of each type, and `example.jira-like` with a mapping, a `refresh` select and an action with `reads-external`. `static/js/settings-model.js` (new) is a plain script like the other files, and it sets `window.AO.settingsModel`. Its tests run it with `node:vm` in a context with `window: {}`, so they need no browser. `static/js/settings.js` (new) draws the view with `AO.el` of `dom.js`.

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-1701 | AC-1701.1, AC-1701.2 | server with a fake control API | each route, `/static/../x`, a 65 KB body | expected JSON, 404 for the traversal, 413 for the body |
| TC-1702 | AC-1701.3 | any response | check headers | the four headers |
| TC-1703 | AC-1702.1 | a cookie with a changed byte | `GET /api/issues` | 401 |
| TC-1704 | AC-1702.2 | `POST` without CSRF token, and with a wrong `Origin` | request | 403 both |
| TC-1705 | AC-1702.3 | `Host: evil.example:8787`, and `web.host: 0.0.0.0` in local mode | request, start | 403 with no data, start fails |
| TC-1706 | AC-1702.4 | mode `service`, `auth: none` | start | start fails with a message |
| TC-1707 | AC-1703.1, AC-1703.2 | the `static/` files | `no-external-urls` and inline checks | pass, and fail on a planted `https://cdn.example` |
| TC-1708 | AC-1703.3 | `js/app.js` | a test searches for `innerHTML` | not found |
| TC-1709 | AC-1703.4 to AC-1703.9 | manual check list in the module README with a fake control API server (`npm run demo`) | a person checks | each item of AC-1703.4 to AC-1703.9 seen (manual, M2 smoke) |
| TC-1710 | AC-1704.1 to AC-1704.5 | color tokens in `app.css`, the icon files, `index.html` and the login page | a test computes contrast of text on background tokens, reads the headers of the icon files, parses `manifest.webmanifest` and `GET`s each icon route | each pair at least 4.5:1 in the light and in the dark theme. The license file lists each icon that is not drawn for the module, no font file exists. `favicon.ico` has exactly the sizes 16, 32 and 48 px, the PNG files are 180, 192 and 512 px, the 180 px file has no alpha channel, the SVG has a square `viewBox`, the manifest lists both PNG files, the four `<link>` lines are in both pages, and each icon route answers 200 with the right content type |
| TC-1711 | AC-1705.1, AC-1705.2 | add issue that the fake API rejects with "No permission to edit PROJ-1234" | `POST` | 400 with that text, audit event with the user |
| TC-1712 | AC-1705.3 | `web.roles` with the groups `orch-admins` and `orch-ops`, users with the groups `other`, `orch-ops`, `orch-admins`, and a config without roles | change calls and `GET /api/status` | viewer 403 on each change and `role: viewer`, operator 403 only on the kill switch, admin allowed, without roles all allowed with `role: admin`, each refusal audited |
| TC-1718 | AC-1705.4 | a socket address with and without a listed proxy, `X-Forwarded-For` with one entry, a chain, forged entries on the left, only proxies, a bad entry, a mapped IPv4 address | `clientAddress` | the header counts only from a listed proxy, the entry on the right that is not a proxy is the client, in all other cases the socket address |
| TC-1719 | AC-1705.4 | `web.trustedProxies` with IP addresses, a name, a range and an empty text | the `web` block schema | IP addresses pass, the others fail, no key means no proxy |
| TC-1720 | AC-1705.4 | a server with and without `web.trustedProxies` and a request with `X-Forwarded-For` | the login start and a change call | with the list the login method and the audit line get the client address, without it the socket address |
| TC-1721 | AC-1706.1, AC-1706.3, AC-1706.4 | a fake control API with `settings` that gives each result kind, and one without `settings` | each settings route, the section `Example.A`, a `save` without `confirm`, a body of 65 KB | the JSON of the control API with 200, 404 for the bad section, 404, 400, 409 and 409 for the mapped codes, 400 without `confirm`, 413 for the body. Without `settings`: `{ "sections": [] }` and 404 for the other routes |
| TC-1722 | AC-1706.2, AC-1706.5 | `web.roles` with users of the roles `viewer`, `operator` and `admin`, and a config without roles | each settings route, with a draft value `secret-value-123` | 403 and an audit line with `ok: false` for `viewer` and `operator`, answers for `admin` and without roles, audit lines `settings-action`, `settings-generate` and `settings-save`, none for `open`, and no line holds `secret-value-123` |
| TC-1723 | AC-1706.7, AC-1706.8 | `settings-model.js` in `node:vm`, a view of format 2, a view with an element `type: chart`, a view with all ten types, a section with a `reads-external` action and `discardsDraft` | the functions of the model | the format card for format 2, `chart` is listed as not supported and Generate and Save are off, the draft has one value per field of the full view, the label "Reads Jira" for the action, the field and Generate, and a question before the action only when the draft has changes |
| TC-1724 | AC-1706.12, AC-1703.2, AC-1703.3 | `static.ts`, `index.html`, `settings-model.js` and `settings.js` | read the files | both files are in `STATIC_FILES` and in `index.html`, neither has `innerHTML` or an `http://` or `https://` URL |
| TC-1725 | AC-1706.6 to AC-1706.11, AC-1706.13 | manual check list in the module README with `npm run demo`, also with a demo status that has `setupMode: true` | a person checks | each item of AC-1706.6 to AC-1706.11 and AC-1706.13 seen (manual, M5.1 smoke) |
| TC-1726 | AC-1706.14 | `settings-model.js` in `node:vm`, a view with the select `scope` (refresh `change-scope`) and the select `referenceProject` (refresh `load-from-jira`), the old draft and the new view after `open` | `restoreRefresh` | the draft with the old scope and the action `change-scope`, the draft with the old reference project and the action `load-from-jira`, and `null` when no value of a field with `refresh` differs or the old draft has none |
| TC-1727 | AC-1703.7 | `problem-count.js` in `node:vm`, 2 open records (one of them of an open breaker), an open breaker, a recent crash and module checks | `problemCount`, `crashText`, and a read of `static.ts` and `index.html` | the count is the number of records plus the failed module checks, the banner text has the heartbeat and the time when the crash was found, and the script is in the file list before `app.js` |
| TC-1728 | AC-1706.15 | the config fragment of the empty view in `settings.js` and `local-markdown.yaml` | change the example as the page says, then run the start checks (a test in the `cli` package) | no start error, and the page has both warnings |
| TC-1729 | AC-1701.4 | a `web` block with `auth: oidc` and with `auth: ldap` | `check()` | `ok` with the listen address and no warning |
| TC-1730 | AC-1706.8, AC-1706.14 | the page scripts with a fake server, a select with `refresh` whose action has `discardsDraft`, with and without another change, and an action that fails | the person picks a value, answers the question, and chooses "Open again" | no question without another change. After "Cancel" or a failed action the select and the draft have the old value, and after a failed restore the values of the file |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-1701 | TC-1701, TC-1702 | T-22 |
| FR-1701 | TC-1729 | T-34, T-35 |
| FR-1702 | TC-1703 to TC-1706 | T-22 |
| FR-1703 | TC-1707 to TC-1709 (T-22), TC-1727 (T-83) | T-22, T-83 |
| FR-1704 | TC-1709, TC-1710 | T-22 |
| FR-1705 | TC-1711, TC-1712, TC-1718 to TC-1720 | T-22 |
| FR-1706 | TC-1721 to TC-1726, TC-1728, TC-1730 | T-49 |
