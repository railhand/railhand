# Validation report: slice 05 (agent modules, atlassian, web-ui, auth plugins)

Scope: `packages/modules/{claude-code,cursor-cli,copilot-cli,atlassian,web-ui,auth-oidc,auth-ldap}`, `packages/core-engine/src/engine/control*.ts`, `packages/core-engine/src/serve/web.ts`.
Spec: `agent-modules.md` (FR-1301 to FR-1307), `atlassian.md` (FR-1801 to FR-1810), `web-ui.md` (FR-1701 to FR-1705), `auth-plugins.md` (FR-1901, FR-1902), `cli-and-platform.md` FR-813, decisions D-11 to D-13, D-20 to D-23, D-26, D-29, D-31, D-32.

## Summary verdict

**PASS with one HIGH defect.** The slice is in good shape. All gates pass. The security code (OIDC, LDAP, web server) is careful and well tested, and I found no CRITICAL problem. One functional spec violation is HIGH: a story added from the web page gets the issue reporter as owner, not the logged-in user (AC-1705.1). Because of this, in local mode the Jira poll can drop the story without any message. Some MEDIUM items are about the control API path (AC-813.1) and a Jira link direction that no test can check.

| Verdict | Count |
|---|---|
| OK | 60 |
| PARTIAL | 7 |
| MISSING | 0 |
| WRONG | 1 |
| N/A (manual or accepted scope) | 9 |

## Checks run

| Check | Result |
|---|---|
| `npm run typecheck -w` for all 7 packages | exit 0 |
| `npx eslint` on the 7 packages, `control*.ts`, `serve/web.ts` | exit 0 |
| `npm test -w` claude-code / cursor-cli / copilot-cli / atlassian / web-ui / auth-oidc / auth-ldap | 64 / 42 / 78 / 132 / 44 / 40 / 44 tests, all pass, 0 skipped, 0 todo. Line coverage 99 to 100 %, branch coverage 88.6 to 95.9 % |
| `node --test` core-engine `control-act`, `control-read`, `serve/web` | 12 / 7 / 5 pass (TC-834 included) |
| `npm run check:repo` | passed (`blocked-words` skipped, BLOCKED_WORDS not set) |
| grep `process.env`, `Date.now`, `child_process`, `innerHTML`, `any` in the slice `src` | none in TS logic. `Date.now()` only in browser code `static/js/app.js:46` (allowed, D-21 is about TS logic) |

## Traceability

### Agent modules (FR-1301 to FR-1307)

| AC / TC | Code | Test | Verdict | Note |
|---|---|---|---|---|
| AC-1301.1 / TC-1301 | `claude-code/src/args.ts:48-66`, `runner.ts:76-77` (settings file, prompt on stdin) | `test/args.test.ts` "TC-1301 read-only call has the exact flags..." (exact `deepEqual` list), `runner.test.ts` "TC-1302 the prompt file goes to stdin" | OK | No `--bare`, `dontAsk`, `--max-budget-usd`, `--settings <runDir>/claude-settings.json` with `{"disableAllHooks": true}` |
| AC-1301.2 / TC-1301 | `args.ts:20-42` | `args.test.ts` profiles and path rule tests | OK | `Edit(//abs/path)` (gates Write), Windows path to `//c/...` |
| AC-1301.3 / TC-1302 | `stream.ts:42-142`, `runner.ts:91-103` | `stream.test.ts` TC-1302, `runner.test.ts` TC-1302 | OK | `exec` helper delivers lines (readline lives in the core helper) |
| AC-1301.4 / TC-1303 | `skills.ts:8-21`, `outcome.ts:52-57`, `runner.ts:102` | `runner.test.ts` TC-1303 | OK | Message "skills not loaded: code-smells" |
| AC-1301.5 / TC-1304 | `stream.ts:90-106`, `outcome.ts:58-60` | `stream.test.ts`, `runner.test.ts` TC-1304 | OK | |
| AC-1301.6 / TC-1305 | `outcome.ts:29-82` | `runner.test.ts` TC-1305 (529 transient, exit 1 crashed, auth permanent) | PARTIAL | `is_error` result with a non-zero exit and no API status gives `failed`, not `crashed`. The auth regex is too broad. The cost of an errored run is dropped. See L-01, L-02 |
| AC-1302.1 / TC-1306 | `check.ts:7-18`, `index.ts:19-21` | `check.test.ts` TC-1306 | OK | Also stops `create` when `authEnv` is not set |
| AC-1302.2 / TC-1306 | `check.ts` | `check.test.ts` (no warning for any version, 2026-11-22) | OK | |
| AC-1303.1 / TC-1307 | `cursor-cli/src/args.ts:17-26`, `command.ts:26-34`, `runner.ts:67-105` | `cursor-cli/test/runner.test.ts` TC-1307 (fallback, exact args, stdin, cwd) | OK | |
| AC-1303.2 / TC-1307 | `cursor-cli/src/runner.ts:25-31` (`costReport: false`, `skills: false`) | `runner.test.ts` TC-1307 capabilities, skill list in prompt | OK | |
| AC-1304.1 / TC-1308 | `copilot-cli/src/args.ts:19-53`, `runner.ts:100` | `copilot-cli/test/args.test.ts`, `runner.test.ts` TC-1308 | PARTIAL | Adds `--allow-tool write` (and `url`) for read-only and web-research. The spec lists only `--deny-tool shell`. See L-03 |
| AC-1304.2 / TC-1308 | `copilot-cli/src/stream.ts`, `outcome.ts` | `stream.test.ts`, `runner.test.ts` TC-1308 | OK | No cost |
| AC-1305.1 / TC-1311 | fixtures are hand-written | contract tests | N/A | T-29 not done (accepted scope) |
| AC-1306.1 / TC-1309 | `claude-code/src/runner.ts:13-23,58` | `runner.test.ts` TC-1309 | PARTIAL | The signature needs an extra required `ctx`. This is documented in the code and needed for `exec`, but it differs from the spec text. See L-12 |
| AC-1307.1 / TC-1310 | all three `runner.ts` (`env: { ...input.env, ...extraEnv }`) | TC-1310 in each module | OK | No `process.env` read in any module `src` |
| AC-1307.2 / TC-1311 | `test/contract.test.ts` + fake binaries in each module | TC-1311 | OK | Hand-written fixtures (D-26) |
| AC-1307.3 / TC-1312 | `scripts/scrub-fixture.ts` | not in this slice | N/A | Human gate |

### atlassian (FR-1801 to FR-1810)

| AC / TC | Code | Test | Verdict | Note |
|---|---|---|---|---|
| AC-1801.1 / TC-1801 | `jira/polling.ts:24-60` | `polling.test.ts` TC-1801 (4 tests) | OK | Owner from the change log, falls back to the reporter |
| AC-1801.2 / TC-1802 | `jira/search.ts:14-53`, `polling.ts:72-74` | TC-1802 (Berlin `10:55`, two pages, first poll without a filter) | OK | |
| AC-1801.3 / TC-1803 | `polling.ts:75-84` | TC-1803 | OK | |
| AC-1802.1 / TC-1804 | `jira/state-store.ts:53-76` | TC-1804 (20 in property, 50 in attachment) | OK | The attachment is written before the property |
| AC-1802.2 / TC-1804 | `state-store.ts:63-66`, `properties.ts:50-56` | TC-1804 over 32768 | OK | |
| AC-1802.3 / TC-1805 | `jira/subtasks.ts:16-55` | TC-1805 (3 tests), TC-1816 contract | OK | Property is set in the create call, so a retry makes no second sub-task |
| AC-1803.1 / TC-1806 | `jira/workflow.ts:9-82` | TC-1806 (4 tests) | OK | |
| AC-1803.2 / TC-1807 | `jira/status.ts:27-42` | TC-1807 | OK | Permanent error with "BLOCKED" and both names. The engine turns it into BLOCKED |
| AC-1803.3 / TC-1808 | `jira/workflow-check.ts`, `check.ts:23-29`, `commands/check-workflow.ts` | TC-1808 (6 tests) | PARTIAL | The start check runs only for projects listed in `jira.projects`. Other projects give only a warning. See L-05 |
| AC-1804.1 / TC-1809 | `status.ts:69-88` | TC-1809 | OK | |
| AC-1804.2 / TC-1809 | `status.ts:56-60,84-86` | TC-1809 labels test | OK | Never sets `Refined` |
| AC-1805.1 / TC-1810 | `jira/messages.ts:23-29`, `comment-doc.ts:33-43` | TC-1810 (marker found, mention nodes, marker last, no prefix match) | OK | The marker is grey text, because ADF has no hidden node |
| AC-1805.2 / TC-1817 | `mention.ts:18-36` | TC-1817 | OK | The marker has a timestamp, so a retry posts again (L-06) |
| AC-1806.1 / TC-1811 | `jira/adf.ts`, `confluence/storage.ts` | `adf.test.ts`, `storage.test.ts` against `convert.adf.json`, `convert.storage.xml` | OK | Raw HTML is escaped. CDATA end is split. Code marks keep only link marks (valid ADF) |
| AC-1806.2 / TC-1811 | `adf.ts:99-105`, `storage.ts:111-117` | TC-1811 mermaid tests | OK | |
| AC-1807.1 / TC-1812 | `jira/attachments.ts:24-43` | TC-1812 | OK | The size check runs before any delete |
| AC-1807.2 / TC-1812 | `jira/links.ts:21-46` | TC-1812 (human link stays) | OK | The link direction of the POST body cannot be checked with the fake (M-02) |
| AC-1808.1 / TC-1813, TC-1818 | `confluence/docs-store.ts:48-83`, `pages.ts` | TC-1813, contract TC-1818 | OK | Content hash, so no new version without a change |
| AC-1808.2 | `confluence/states.ts:36-40` | TC-1813 | OK | |
| AC-1808.3 | `docs-store.ts:85-95`, `comments.ts` | TC-1813 readReview | OK | |
| AC-1808.4 | `states.ts:28-33`, `check.ts:16-21`, `check-workflow.ts:24` | TC-1813 start check | OK | |
| AC-1809.1 / TC-1814 | `auth/api-token.ts` | `auth.test.ts` TC-1814 | OK | Secrets are read at each call, never logged |
| AC-1809.2 / TC-1814 | `auth/oauth2-3lo.ts`, `commands/login.ts` | `oauth.test.ts`, `login.test.ts` TC-1814 (mode 600, state check, 127.0.0.1) | OK | Atomic write with mode 0o600. `state` is checked. A single refresh runs at a time |
| AC-1809.3 / TC-1814 | `auth/client-credentials.ts` | `client-credentials.test.ts` | OK | 5 minute margin, nothing on disk |
| AC-1809.4 / TC-1814 | `check.ts:12-32` | TC-1814 check | OK | |
| AC-1810.1 / TC-1815 | `jira/session.ts:72-78` | `users.test.ts` TC-1815 | OK | Fallback to one user without a visible email (L-10) |
| AC-1810.2 / TC-1815 | `jira/priority.ts` | TC-1815 | OK | |

### web-ui (FR-1701 to FR-1705) and control API (FR-813)

| AC / TC | Code | Test | Verdict | Note |
|---|---|---|---|---|
| AC-1701.1 / TC-1701 | `server.ts:78-156`, `routes.ts:19-28`, `static.ts:17-25` | `routes.test.ts` TC-1701 (traversal `../`, `%2e%2e`, unknown file to 404) | OK | Fixed file map, no file system path from the URL |
| AC-1701.2 / TC-1701 | `body.ts:18-30`, `server.ts:59-61,170-180` | TC-1701 (65 KB to 413, hanging API to 503) | OK | |
| AC-1701.3 / TC-1702 | `headers.ts:4-18` | TC-1702 | OK | Extra headers: `frame-ancestors`, COOP, CORP, HSTS in service mode |
| AC-1702.1 / TC-1703 | `session.ts` | `security.test.ts` TC-1703 (changed byte, other secret, expired, attributes) | OK | `__Host-` prefix and `Secure` in service mode, timing-safe compare |
| AC-1702.2 / TC-1704 | `server.ts:145,159-166`, `csrf.ts:37-42` | TC-1704 | PARTIAL | `POST /login` has an Origin check and needs the signed `Lax` login cookie, but has no CSRF token. This is reasonable, but it differs from "EVERY POST". See ambiguity A-02 |
| AC-1702.3 / TC-1705 | `config.ts:32-37`, `csrf.ts:12-26`, `web-ui.ts:56-60` | TC-1705 (foreign Host to 403 `{error:"forbidden"}` and no control call, `0.0.0.0` stops the start) | OK | |
| AC-1702.4 / TC-1706 | `config.ts:38`, `web-ui.ts:52`, `index.ts:20-21` | TC-1706 | OK | Checked at `create` and at `start` |
| AC-1703.1 / TC-1707 | `static/` | `static.test.ts` TC-1707 | OK | |
| AC-1703.2 / TC-1707 | | TC-1707 planted URL | OK | |
| AC-1703.3 / TC-1708 | `static/js/*.js` | TC-1708 | OK | `dom.js:32` allows only `http(s)` links, so no `javascript:` URL |
| AC-1703.4 to AC-1703.9 / TC-1709 | `static/js/app.js` (30 s refresh, `localStorage`, `Notification`, offline banner, title count) | manual | N/A (6 ACs) | Manual smoke (accepted). Spot check by grep found each feature |
| AC-1704.1 | `static/css/app.css` | manual | N/A | |
| AC-1704.2 / TC-1710 | `app.css` tokens | TC-1710 contrast test | PARTIAL | The contrast part is tested. Keyboard use is manual only |
| AC-1704.3 / TC-1710 | `static/img/icon.svg` | TC-1710 (no font file, license list) | OK | |
| AC-1705.1 / TC-1711 | `web-ui/src/api.ts:152-157`, `core-engine/src/engine/control.ts:109-117`, `engine/requests.ts:63` | `routes.test.ts` TC-1711 (fake control only) | **WRONG** | The page passes the user, but the engine ignores it. The owner becomes `issue.reporter`. See H-01 |
| AC-1705.2 / TC-1711 | `api.ts:137-149`, `server.ts:30-33`, `control.ts:202-206` | TC-1711, TC-834 | OK | |
| AC-813.1 / TC-834 | `control.ts:109-136` | `control-act.test.ts`, `serve/web.test.ts` TC-834 | PARTIAL | `act` writes a request file. `addIssue` calls `orch.start` and `setKillSwitch` changes memory directly. They do not use the request file path (M-01) |
| AC-813.2 / TC-834 | `serve/web.ts:26-75` | TC-834 | OK | |

### Login plugins (FR-1901, FR-1902)

| AC / TC | Code | Test | Verdict | Note |
|---|---|---|---|---|
| AC-1901.1 / TC-1901 | `auth-oidc/src/provider.ts:43-57`, `discovery.ts`, `pkce.ts`, `token.ts` | `flow.test.ts` TC-1901 | OK | 32 random bytes for state, nonce and verifier. The discovery issuer must be equal. Endpoints must be https. `redirect: 'error'` |
| AC-1901.2 / TC-1902 | `jwt.ts`, `id-token.ts`, `claims.ts` | `token.test.ts` TC-1902 (aud, exp, nonce, signature, good one, plus `none`, HS256 confusion, kty/alg match) | OK | It also allows ES256, which is more than the spec (A-03). Header alg must match the key type. `crit` is refused. RSA keys must have 2048 bits or more |
| AC-1901.3 / TC-1903 | `jwks.ts:65-125` | `jwks.test.ts` TC-1903 | OK | Reload gap of 30 s stops a request storm |
| AC-1901.4 / TC-1904 | `provider.ts:76-81` | `user.test.ts` TC-1904 | OK | |
| AC-1901.5 / TC-1909 | `package.json` (no dependencies) | `provider.test.ts` (no JWT library), contracts | OK | |
| AC-1902.1 / TC-1905, TC-1909 | `auth-ldap/src/provider.ts:120-166`, `escape.ts` | `escape.test.ts`, `provider.test.ts` | OK | Service bind, search, user bind on its own connection, empty password refused (no anonymous bind), not-unique filter refused |
| AC-1902.2 / TC-1906 | `config.ts:4-13`, `index.ts:32`, `ldapts-client.ts:61-67` | TC-1906 (3 places) | OK | `rejectUnauthorized: true`, TLS 1.2 or newer, no option to turn it off |
| AC-1902.3 / TC-1907 | `provider.ts` (user name logged as HMAC code only) | TC-1907 | OK | |
| AC-1902.4 / TC-1908 | `login-limiter.ts` | TC-1908 (8 tests incl. parallel tries) | OK | |
| AC-1902.5 | `package.json` `ldapts` 9.2.0 only | `check:repo` allowed-deps | OK | |

## Defects

### HIGH

**H-01. A story added on the web page does not get the logged-in user as owner (AC-1705.1).**
- Where: `packages/core-engine/src/engine/control.ts:113` calls `this.#orch.start(key)` without the user. `packages/core-engine/src/engine/requests.ts:63` sets `owner: issue.reporter?.id ?? 'unknown'`.
- Spec: AC-1705.1 "SHALL call `ControlApi.addIssue` with the logged-in user as owner". AC-1801.3 (local mode keeps only issues of the configured user).
- What is wrong: `addIssue(input, user)` uses `user` only for the audit line. The owner is the reporter of the issue. With the Jira tracker in local mode, `JiraTracker.acceptStart` writes this owner into the issue property. `listChanged` (`atlassian/src/jira/polling.ts:81`) then drops every story whose owner is not the configured user. So a story that the local user adds for an issue that a colleague reported is accepted, but it is never polled again, and no message says so. "My issues" and notifications also go to the wrong person. The web-ui test (TC-1711) uses a fake control API, and `control-act.test.ts` does not check the owner, so no test finds this.
- Fix: give `startCommand` an optional owner. In `addIssue`, resolve `currentTrackerUser(user)` and pass its ID as the owner (keep the reporter only for the CLI path without a user). Add a test in `control-act.test.ts`: `addIssue('PROJ-1', user)` gives a start request with `owner` equal to the tracker user of `user`.

### MEDIUM

**M-01. `addIssue` and `setKillSwitch` do not go through the request file path, and the kill switch is lost at a restart (AC-813.1).**
- Where: `core-engine/src/engine/control.ts:109-117` and `131-136`, `engine/orchestrator.ts:94-98`.
- Spec: AC-813.1 "Its actions (`act`, `setKillSwitch`, `addIssue`) SHALL go through the same path as request files".
- What is wrong: only `act` writes a request. `setKillSwitch` changes `leadCfg.killSwitch` in memory. After a crash or a service restart, the kill switch is off again and the agents start again. That is risky, because people use the kill switch to stop a runaway agent. `addIssue` runs `start` directly in the web request.
- Fix: write a `kill-switch` and a `start` request (or keep the kill switch in `<workDir>` with `atomicWrite`) and read it at start. At least persist the kill switch state.

**M-02. The direction of the Jira "Blocks" link that `setBlockedBy` creates is not checked against the real API.**
- Where: `atlassian/src/jira/links.ts:32` sends `inwardIssue: { key }` (the blocked issue) and `outwardIssue: { key: blocker }`. `test/fake-jira-issues.ts:142` encodes the same assumption, so the test cannot fail if the assumption is wrong.
- Spec: AC-1807.2.
- What is wrong: public sources do not agree on which side of the POST body gets the outward text ("blocks"). Some clients (for example the jira-python `create_issue_link(type, inward, outward)`) produce "inward blocks outward". If the real API works that way, the code makes `key blocks blocker`. Then the read side (`issuelinks[].inwardIssue`) never finds the link, and each tick creates a new duplicate link with the wrong direction.
- Fix: check it in the M3 smoke (TC-2213) against a real site, and record a real `issuelinks` answer as a fixture. Add a short comment with the source of the rule.

### LOW

- **L-01** `claude-code/src/outcome.ts:72,40-41`: a `result` with `is_error: true` and a non-zero exit (for example `error_max_turns`, `error_during_execution`) gives `failed`, not `crashed`. AC-1301.6 says "any other non-zero exit to `crashed`". This may be the better choice, but it differs from the spec text (A-01). Fix: follow the spec, or change the spec.
- **L-02** `claude-code/src/outcome.ts:29,35-38`: `AUTH_PATTERN` matches a bare `401` or `403` anywhere in the result text, so an error text such as "expected HTTP 403 in test" is reported as a login problem (`permanent`). Also, a thrown `transient` or `permanent` error drops `total_cost_usd`, so the story budget of D-12 (`limits.maxStoryCostUsd`) misses the cost of failed runs. Fix: match `401` or `403` only next to `API Error`, and put `costUsd` and `turns` into `details`.
- **L-03** `copilot-cli/src/args.ts:33-35`: read-only and web-research add `--allow-tool write` (and `url`). AC-1304.1 lists only `--deny-tool shell`. Write access to the whole checkout depends on the D-31 guard. This is probably needed so the agent can write `result.json`, but it is a deviation that must be confirmed in T-29. Fix: confirm with the recorded CLI, then update the spec note (FR-1305 asks for this).
- **L-04** `atlassian/src/config.ts:51`: `siteUrl: z.url()` accepts `http://`, so Basic auth (`api-token`) can go over plain HTTP. Fix: require `https:`.
- **L-05** `atlassian/src/check.ts:23-29`: AC-1803.3 says that the start stops when a mapped status is missing. Projects that are not in `jira.projects` are not checked, and the code only gives a warning. Fix: also check the projects of the active stories (or of `findStarts`) at the first poll, or say in the spec that `jira.projects` must list every project.
- **L-06** `atlassian/src/mention.ts:32`: the marker of a `jira-mention` comment has a millisecond timestamp. When the dispatcher retries after a timeout, it posts a second comment. Fix: build the marker from the notification (kind, story, a hash of the title), or accept and document this.
- **L-07** `web-ui/src/session.ts:91,129`: logout keeps the revoked session IDs in memory only. With a fixed `sessionSecretEnv` in service mode, a cookie that was logged out works again after a restart until it expires (12 h by default). Fix: document it, or store revoked IDs in the module `dataDir`.
- **L-08** `web-ui/src/notifier.ts:28`: `isFor` also matches by display name, so a user with the same display name as a recipient sees that recipient's notifications. Fix: match only by email or by ID.
- **L-09** `auth-oidc/src/claims.ts:64`: a missing `email_verified` counts as verified. Some providers leave the claim out. The tracker maps the email to a person (`currentTrackerUser`). Risk is low because the provider is trusted. Fix: make it a config switch, or document it.
- **L-10** `atlassian/src/jira/session.ts:75`: `findUser` accepts one search result without a visible email as a match. Jira's user search also matches by name prefix, so the result can be the wrong person. Fix: accept it only when the query matched exactly, or log a warning.
- **L-11** `cursor-cli/src/command.ts:28-32`: the fallback to `cursor-agent` runs only when `agent` cannot start. If another program called `agent` is on `PATH` and exits with a non-zero code for `--version`, the run fails as `permanent` and there is no fallback. Fix: also try the fallback when the default `agent --version` fails or prints no version.
- **L-12** `claude-code/src/runner.ts:13-23`: `createClaudeCodeRunner` requires `ctx`, so it differs from the AC-1306.1 signature. This is documented and reasonable. Fix: update the spec signature.
- **L-13** `auth-ldap/src/login-limiter.ts`: the lockout counts per user name only (as the spec says), so anyone can lock out any known user for 15 minutes. There is also no limit per source address. Fix: add a per-address limit as well (needs a spec change).

## Security review notes (no defect found)

- OIDC: the PKCE verifier and challenge are correct (RFC 7636). `state` and `nonce` are compared in constant time. Saved login data is valid for at most 10 minutes. The header is read before the payload, and `alg: none`, `HS*` and `crit` are refused. The key type must match `alg` (no algorithm confusion). The JWKS `use`, `alg` and `key_ops` are respected. `exp`, `nbf` and `iat` have 60 s skew. `aud` and `azp` are checked. Error texts never contain token or answer text. Redirects are not followed. Service mode forces https.
- LDAP: filter escaping follows RFC 4515 (`*()\` and NUL), and placeholders are filled in one pass. An empty password and control characters are refused before any bind. The user bind uses its own connection. Wrong user and wrong password give the same message. User names in logs are HMAC codes. The password never reaches a log or an error.
- Web server: the Host allowlist is checked before anything else (also for `/health` and static files). POST needs the Origin and an HMAC CSRF token bound to the session. Cookies are `HttpOnly` and `SameSite=Strict`, with `__Host-` and `Secure` in service mode. The CSP has `frame-ancestors 'none'`. The static files are a fixed map, so path traversal cannot reach the disk. The body limit is checked before and while reading. Absolute-form request URLs are refused. 500 and 502 answers are generic, and control errors are masked by the engine. A failure's `logPath` is sent in local mode only. A story file path is refused in service mode. The login form escapes all text. Links in the page allow only `http(s)`.
- Atlassian: the token file is written atomically with mode 0o600. The OAuth callback server listens on 127.0.0.1 only and checks `state`. The browser opens without a shell. No secret is logged, and client secret errors name only the variable.
- Agent CLIs: all three use `spawn` with an argument list through `ctx.exec`, take an explicit `env`, and do not read `process.env`. claude-code passes `--setting-sources project --strict-mcp-config --settings claude-settings.json` (hooks off). The read-only guard allows `claude-settings.json` (`core-engine/src/runs/guard.ts:7`).

## Spec ambiguities

- **A-01** AC-1301.6 does not say what happens to a `result` event with `is_error: true` and a non-zero exit that is not an API error. The code says `failed`, while the text suggests `crashed`.
- **A-02** AC-1702.2 says "EVERY POST" needs the CSRF token from `GET /api/status`, but the login form POST has no session yet. The code uses the Origin check together with the signed `Lax` login cookie. The spec should name this exception.
- **A-03** AC-1901.2 names RS256 only. The code also accepts ES256 with P-256 keys. It is safe, but the spec should allow it or the code should drop it.
- **A-04** Authorization: the spec has no roles. Any logged-in user (in an allowed OIDC or LDAP group) can turn the kill switch on or off, cancel or resume any story, and add issues. Plan section 7 names this risk ("a login bug can expose the control actions and the kill switch"). Consider an `admins` group for the kill switch and for `cancel` on stories of other owners.
- **A-05** AC-1805.1 asks for a "hidden marker", but ADF has no hidden node. The code uses a grey paragraph that people can see. The spec should say what is acceptable.
- **A-06** AC-1304.1 does not say how a read-only Copilot run may write `result.json` (see L-03).
- **A-07** AC-1803.3 does not say which projects the start check covers when `jira.projects` is empty (see L-05).
- **A-08** Kill switch persistence is not specified (AC-703.7, FR-813). See M-01.
