# Validation report: slice 04-local-modules

Scope: `markdown` (FR-1101 to FR-1110), `github` (FR-1201 to FR-1209, D-16, D-24), `best-practices-library` (FR-1401, FR-1402), `coverage-jacoco` (FR-1501), notifiers `console` / `desktop` / `slack-webhook` (FR-1601 to FR-1603).

## Summary verdict

**PASS WITH DEFECTS.** The modules are well built and well tested. Every AC has code, and every TC of the slice has a test that would fail if the behavior broke. The GitHub adapter is solid on token safety: same-origin paging guard, no token in URLs, D-24 env, cross-origin redirect drops `Authorization` (checked with Node 26 fetch). D-16 read-back and GraphQL fallback are correct. JaCoCo parsing is safe against XXE.

Main problems:
- **HIGH:** an AI-controlled spec `slug` is not checked, so the markdown `publishSpec` can write `.md` files outside the story folder.
- **HIGH (integration):** the engine never calls `IssueTracker.listChanged`. So the markdown poll is unreachable in the product: no archive (AC-1109.1), no change detection (AC-1107.2), and no recovery of an accepted story without `state.json`.
- **MEDIUM:** `markdown-attention` is not switched on automatically (AC-1108.2).
- **MEDIUM:** the default owner is the OS user, not `user.name` (AC-1110.1).
- **MEDIUM:** the module atomic writes have no Windows rename retry and no fsync, unlike core `atomicWrite` (AC-806.1).
- **MEDIUM (not verified):** the Windows toast uses an AUMID that is not registered.

AC verdict counts (67 ACs): **OK 61, PARTIAL 6, MISSING 0, WRONG 0**. All 46 TC IDs (TC-1101 to TC-1115, TC-1201 to TC-1213, TC-1401 to TC-1405, TC-1501 to TC-1505, TC-1601 to TC-1608) have tests.

## Checks run

| Check | Result |
|---|---|
| typecheck of the 6 module packages | pass |
| `npx eslint` on the 6 modules, `core-engine/src/notify` and `core-engine/test/notify` | pass, no findings |
| `npm test -w` markdown 64, github 75, best-practices-library 27, coverage-jacoco 22, desktop 31, slack-webhook 33 | all pass, 0 skipped, 0 todo |
| `core-engine/test/notify/*.test.ts` | 21 + 8 pass |
| coverage (NFR-14) lines / branches | markdown 97.65/87.58, github 99.35/87.17, bp-library 99.63/94.17, jacoco 99.73/87.21, desktop 100/96, slack 100/97.44 |
| `npm run check:repo` | pass (blocked-words skipped, `BLOCKED_WORDS` not set) |
| `Date.now()`, `child_process`, shell, `any`, skipped tests in slice src | none (only a test helper uses `Date.now()`) |
| Node 26 fetch on a cross-origin 302 | the `Authorization` header is dropped (my own script), so the job log download in `readCheckLog` is safe |

## Traceability table

### markdown

| AC | Code | Test | Verdict |
|---|---|---|---|
| AC-1101.1 | `markdown/src/first-start.ts:18` | `first-start.test.ts` TC-1101 (3 tests) | OK |
| AC-1102.1 | `tracker-starts.ts:33`, `:74`, `layout.ts:74` | `starts.test.ts` TC-1102 | OK |
| AC-1102.2 | `tracker-starts.ts:19` | `starts.test.ts` TC-1103 | OK |
| AC-1102.3 | `tracker-starts.ts:43-46`, `overview-render.ts:62` | `starts.test.ts` TC-1103 (2 tests) | OK |
| AC-1102.4 | `tracker-starts.ts:102`, `:121`, routed by `core-engine/src/engine/requests.ts:58-72` | `starts.test.ts` TC-1104, `contract.test.ts` TC-1115 commands | OK |
| AC-1103.1 | `questions.ts:12`, `tracker-write.ts:34` | `questions.test.ts` TC-1105 | OK |
| AC-1103.2 | `tracker-read.ts:123`, `questions.ts:46` | `questions.test.ts` TC-1105 | OK |
| AC-1104.1 | `docs-store.ts:31-48` | `docs-store.test.ts` TC-1106 | PARTIAL: `slug` is not checked, so there is a path traversal (defect H1) |
| AC-1104.2 | `spec-review.ts:28-47` | `docs-store.test.ts` TC-1106 | PARTIAL: only lines below `## Comments` are read, and `index.md: x` is not bound to a file (L1) |
| AC-1104.3 | `docs-store.ts:68-82` | `docs-store.test.ts` TC-1106 | OK |
| AC-1105.1 | `state-store.ts:35-51`, `:65-90`, `files.ts:55` | `state-store.test.ts` TC-1107, `contract.test.ts` TC-1115 | OK (Windows robustness gap in M2) |
| AC-1105.2 | `status.ts:18-69`, `state-store.ts:87` | `state-store.test.ts` TC-1107 | OK |
| AC-1106.1 | `subtasks.ts:36-54` | `subtasks.test.ts` TC-1108 | OK |
| AC-1106.2 | `tracker-write.ts:49-59` | `subtasks.test.ts` TC-1108 | OK |
| AC-1106.3 | `subtasks.ts:75-77` | `subtasks.test.ts` TC-1108 | OK |
| AC-1107.1 | `tracker-read.ts:86-111`, `tracker-write.ts:62-82`, `front-matter.ts:118` | `poll.test.ts` TC-1109 (byte-equal, CRLF kept) | OK |
| AC-1107.2 | `tracker-poll.ts:14-62`, `doc-cache.ts:32` | `poll.test.ts` TC-1110 (parser spy) | PARTIAL: correct in the module, but the engine never calls `listChanged` (H2). Same-size edit within the mtime granularity is missed (L2) |
| AC-1107.3 | `tracker-poll.ts:26-29`, `tracker-read.ts:18-29`, `docs-store.ts:56-62` | `poll.test.ts` TC-1111 (2 tests) | OK |
| AC-1108.1 | `overview.ts:119-138`, `overview-render.ts` | `poll.test.ts` TC-1112 | OK |
| AC-1108.2 | `attention.ts:5-29` | `poll.test.ts` TC-1112 (2 tests) | PARTIAL: the notifier works, but it is not "on whenever `modules.tracker` is `markdown`" (M1) |
| AC-1109.1 | `tracker-poll.ts:72-90` | `poll.test.ts` TC-1113 | PARTIAL: it runs only inside `listChanged`, which the engine never calls (H2) |
| AC-1110.1 | `story-file.ts:5`, `tracker-starts.ts:24`, `runtime.ts:37` | `starts.test.ts` TC-1114 | PARTIAL: the default owner is `userInfo().username`, not `user.name` (M3) |
| AC-1110.2 | `tracker-write.ts:16-31` | `subtasks.test.ts` TC-1108 (`setStatus` of a sub-task), `starts.test.ts` TC-1114 | OK |
| AC-1110.3 | `files.ts:68`, `front-matter.ts:21`, `overview-render.ts:45` | `starts.test.ts` TC-1114 | OK |
| TC-1115 contracts | | `contract.test.ts` (IssueTracker, StateStore, DocsStore, Notifier, ModuleProvider) | OK |

### github

| AC | Code | Test | Verdict |
|---|---|---|---|
| AC-1201.1 | `site.ts:24-43`, `index.ts:9-19` | `site.test.ts` TC-1201 | OK (test note L10) |
| AC-1201.2 | `code-host.ts:129-140` | `site.test.ts` TC-1201 | OK |
| AC-1202.1 | `client.ts:30-40`, `auth.ts:112-116` | `auth.test.ts` TC-1202 | OK |
| AC-1202.2 | `auth.ts:46-105`, `app-auth.ts` | `app-auth.test.ts` TC-1203 (13 tests, 50 and 56 minute cache, JWT verify) | OK |
| AC-1202.3 | `auth.ts:122-129` | `auth.test.ts` TC-1204 (also with real `git config --get`) | OK |
| AC-1202.4 | `client.ts:48-51`, `code-host.ts:49-52` | `auth.test.ts` TC-1202 (401, 403), `app-auth.test.ts` | OK |
| AC-1203.1 | `repo-info.ts:43-86` | `repo-info.test.ts` TC-1205 (5 tests) | OK |
| AC-1204.1 | `pulls.ts:29-34` | `pulls.test.ts` TC-1206, `contract.test.ts` TC-1213 | OK |
| AC-1204.2 | `pulls.ts:37-58` | `pulls.test.ts` TC-1206 | OK |
| AC-1204.3 | `pull-read.ts:37-54`, `client.ts:72-87` | `pulls.test.ts` TC-1206 (2 pages, dirty/behind) | OK |
| AC-1204.4 | `pulls.ts:43-64`, `reviewers.ts:22-43` | `pulls.test.ts` TC-1206 (CODEOWNERS case: no call) | OK |
| AC-1205.1 | `checks.ts:50-55` | `checks.test.ts` TC-1207 | OK |
| AC-1205.2 | `checks.ts:62-75` | `checks.test.ts` TC-1207 (500 lines to 200, other CI, 410) | OK |
| AC-1206.1 | `threads.ts:78-90` | `threads.test.ts` TC-1208 | OK |
| AC-1206.2 | `threads.ts:93-103` | `threads.test.ts` TC-1208 | OK |
| AC-1207.1 | `bot-review.ts:19-41` | `bot-review.test.ts` TC-1209 (read-back empty, read-back has bot, 422) | OK |
| AC-1207.2 | `bot-review.ts:44-70` | `bot-review.test.ts` TC-1210 | OK |
| AC-1207.3 | `code-host.ts:82-85` | `bot-review.test.ts` TC-1210 (0 requests) | OK |
| AC-1208.1 | `reviews.ts:23-30` | `reviews.test.ts` TC-1211 | OK |
| AC-1208.2 | `reviews.ts:31-40` | `reviews.test.ts` TC-1211 (comments `[]`, body has comments, warn log) | OK |
| AC-1209.1 | `search.ts:13-28` | `search.test.ts` TC-1212 | OK |
| AC-1209.2 | `client.ts:43-45` (all calls go through `ctx.http`) | `search.test.ts` TC-1212 (`retryAfterMs` 30000), `repo-info.test.ts` | OK |
| TC-1213 | | `contract.test.ts` CodeHost and ModuleProvider contracts | OK |
| Same-origin token guard | `client.ts:72-87` | `pulls.test.ts` "a link to another origin is not followed" | OK |

### best-practices-library

| AC | Code | Test | Verdict |
|---|---|---|---|
| AC-1401.1 | `provider.ts:10-12`, `:35-37`, `:83-91` | `library.test.ts` TC-1401 (also the real pack through `import.meta.resolve`) | OK |
| AC-1401.2 | `provider.ts:35-37`, `:69-73` | `library.test.ts` TC-1402 | OK |
| AC-1401.3 | `rules.ts:16-60`, `provider.ts:60-67` | `library.test.ts` TC-1403, `rules.test.ts` TC-1403 | OK |
| AC-1402.1 | `files.ts:46-57` | `library.test.ts` TC-1401 | OK |
| AC-1402.2 | `provider.ts:69-73`, `files.ts:60-70` | `library.test.ts` TC-1402 (exact message, kind `permanent`) | OK (Windows gap in M2) |
| AC-1402.3 | `provider.ts:40-49` | `library.test.ts` TC-1404 (3 tests) | OK |
| TC-1405 | | contract for both the writable and the read-only provider | OK |

### coverage-jacoco

| AC | Code | Test | Verdict |
|---|---|---|---|
| AC-1501.1 | `reader.ts:126-135`, `:151-160` | `reader.test.ts` TC-1501 (3 fixtures with expected.json, edge cases) | OK |
| AC-1501.2 | `reader.ts:36-55`, `:137-149` | `reader.test.ts` TC-1501 | OK (note L7: methods without `line` are dropped) |
| AC-1501.3 | `xml.ts:15-66` | `reader.test.ts` TC-1502 (real secret file not read, entity text kept) | OK |
| AC-1501.4 | `reader.ts:72-74`, `:183-189` | `reader.test.ts` TC-1503 (lcov and 6 broken inputs) | OK |
| AC-1501.5 | whole file, linear tokenizer | `reader.test.ts` TC-1504 (20 MB, at most 2 s) | OK |
| TC-1505 | | `describeCoverageReaderContract` | OK |

### Notifiers

| AC | Code | Test | Verdict |
|---|---|---|---|
| AC-1601.1 | `core-engine/src/notify/format.ts:25-32`, `console.ts:52-56` | `console.test.ts` TC-1601 (4 tests) | OK |
| AC-1601.2 | `format.ts:49-52`, `console.ts:57` | `console.test.ts` TC-1602 (WezTerm, iTerm, ghostty, Apple_Terminal, no TTY, flag off) | OK |
| AC-1601.3 | `format.ts:43-46`, `console.ts:53-58` | `console.test.ts` TC-1603 | OK |
| AC-1601.4 | `dispatch.ts:16-37` | `dispatch.test.ts` TC-1608 (5 tests) | OK |
| AC-1602.1 | `desktop/src/commands.ts:35-60` | `notifier.test.ts` TC-1604 (exact argument lists for 3 systems) | OK (Windows display not verified, M4) |
| AC-1602.2 | `commands.ts:20-30`, `:51-57` | `notifier.test.ts` TC-1604 (the `a"; rm -rf ~; "b` text is one argument or in the env only) | OK |
| AC-1602.3 | `desktop/src/index.ts:13-22`, `notifier.ts:71-79` | `provider.test.ts` TC-1605 (4 tests) | OK |
| AC-1603.1 | `slack-webhook/src/notifier.ts:49-59`, `message.ts:37-40` | `notifier.test.ts` TC-1606 and AC-1603.1 tests | OK |
| AC-1603.2 | `message.ts:20-26`, `:37` (escapes `<`, `>`, `&`, no recipients) | `notifier.test.ts` AC-1603.2 | OK (see ambiguity A1) |
| AC-1603.3 | `notifier.ts:62-80` | `provider.test.ts` TC-1607 (2 tests, no POST) | OK |

## Defects

### HIGH

**H1. Path traversal through the spec part slug in `MarkdownDocsStore.publishSpec`.**
- Where: `packages/modules/markdown/src/docs-store.ts:12-14` (`partFile`) and `:34-36`. The source is `packages/core-api/src/schemas/spec.ts:8` (`slug: z.string()`, no pattern). No check in core-engine was found (`grep slug core-engine/src`).
- Spec: AC-1104.1 (`spec/NN-<slug>.md`), the AGENTS.md rule that a module must not write outside its folder, and the module's own rule "a key never holds a path" (`keys.ts:5`).
- What is wrong: the slug comes from the agent output (`write-spec` / `fix-spec`). A slug like `x/../../../../../.ssh/authorized_keys` gives `join(specDir, '01-x/../../../../../.ssh/authorized_keys.md')`. I checked this resolves to `/home/u/.ssh/authorized_keys.md`. A prompt injection in a story or a repository can make the model write any `.md` file that the user can write, for example `AGENTS.md` or `CLAUDE.md` of another repository. That is a lasting prompt injection into later agent runs. `attach()` checks names (`tracker-write.ts:41`), but `publishSpec` does not.
- Fix: add `.regex(/^[a-z0-9][a-z0-9-]{0,62}$/)` to `SpecPartSchema.slug` in core-api. Also check the slug in `partFile` and refuse it with kind `permanent`. Also check that `resolve(file)` starts with `specDir + sep`. Add a test with `../` and `\` slugs.

**H2. The engine never calls `IssueTracker.listChanged`, so the markdown poll never runs in the product.**
- Where: the module side is `packages/modules/markdown/src/tracker-poll.ts:96`. The engine side has no call: `grep listChanged packages/core-engine/src` gives nothing. The tracker methods the engine calls are `findStarts`, `readIssue`, `readSignals`, `readAnswers`, `setStatus`, `findUserByEmail`, `startFromFile` and `startReview`.
- Spec: AC-1109.1, AC-1107.2, NFR-04, and `core-engine/README.md:303` ("A crash between `acceptStart` and the first save ... T-11 can find it with `listChanged`").
- What is wrong:
  - Finished stories are never moved to `archive/`.
  - The mtime and SHA-256 change detection is dead code in production.
  - A story that the tracker accepted before the first `StateStore.save` (a crash window) is never found again, which breaks NFR-04.
  - The module tests pass only because they call `listChanged` directly.
- Fix: call `tracker.listChanged(lastPoll)` in each poll tick (`serve` loop and `run-once` with poll). For a key without a record, create the record or start the story. Add an engine-level test that a `DONE` story older than `archiveAfterDays` ends in `archive/` after one `serve` tick.

### MEDIUM

**M1. `markdown-attention` is not on by default (AC-1108.2).**
- Where: `core-engine/src/engine/ports.ts:69` (`byOrder(..., modules.notifiers)` takes only named IDs) and `core-engine/src/config/core-schema.ts:76` (`notifiers` default `[]`).
- What is wrong: AC-1108.2 says the notifier "SHALL be on whenever `modules.tracker` is `markdown`". Without an explicit `modules.notifiers: [markdown-attention]`, `ATTENTION.md` shows only the items that come from the state (`overview.ts:57-72`). The kinds `best-practices-missing` and `reminder` and the Team Lead report of a `BLOCKED` notification never appear.
- Fix: in `pickAdapters`, add the `Notifier` adapters of the tracker module (or the ID `markdown-attention`) when `modules.tracker === 'markdown'`. Add a test.

**M2. Module atomic writes have no Windows retry and no fsync (NFR-03, AC-806.1 pattern).**
- Where: `markdown/src/files.ts:55-65` and `best-practices-library/src/files.ts:60-70`. Compare with `core-engine/src/platform/files.ts:41-80` (`renameWithRetry` 5 times on `EPERM`/`EBUSY`, `handle.sync()`).
- What is wrong:
  - `BOARD.md`, `ATTENTION.md` and `state.json` (the source of truth) are rewritten after every step in a folder that people keep open in editors or Obsidian, and that Windows Defender and the search indexer scan. One `EPERM` from `rename` fails the step.
  - Without fsync, a power loss can leave an empty `state.json`. `load` then throws `permanent`, so the story is stuck.
- Fix: copy the retry and fsync logic into each module (modules cannot import core-engine), or expose `atomicWrite` through `ModuleContext`. Add a test with a fake `rename` that fails twice with `EBUSY`.

**M3. The default owner is the OS user, not `user.name` (AC-1110.1).**
- Where: `markdown/src/runtime.ts:37`. `core-engine/src/plugins/start-checks.ts:89` only requires `user.name` and does not copy it. The README says this is a known gap ("The loader should copy `user.name` into `markdown.owner`").
- What is wrong: in local mode `user.name` is required, but stories and `status.md` show the OS login (for example `jdoe`). Then "who acts next" names a person who is not the configured user.
- Fix: the loader writes `user.name` into `markdown.owner` when it is not set, or `ModuleContext` gets a `user` field.

**M4. The Windows toast probably shows nothing (AC-1602.1). Not verified.**
- Where: `desktop/src/commands.ts:29` (`CreateToastNotifier("railhand")`).
- What is wrong: on current Windows 10 and 11, a toast from an AppUserModelID that is not registered (no Start menu shortcut with that AUMID) is usually dropped without an error. Then `notify` resolves, `check()` says that `powershell.exe` works, and the user gets nothing. I cannot test this on macOS, and the manual smoke steps are out of scope.
- Fix: use the registered PowerShell AUMID (`{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe`), or register an AUMID at install. Add the check to the manual Windows smoke list.

### LOW

- **L1.** `markdown/src/spec-review.ts:25` and `:31-37`. Only lines below `## Comments` count, and `FILE_COMMENT` needs `NN-` so `index.md: x` is a general comment. AC-1104.2 says any line that starts with a spec file name. Fix: bind `index.md:` too, and document the heading rule in the template (it is already in the "How to review" text).
- **L2.** `markdown/src/doc-cache.ts:39` and `tracker-poll.ts:18`. A file is skipped when mtime (and size) are equal. A same-size edit within the file system mtime granularity is not seen (for example `request: cancel` to `request: resume`, both 6 characters, on a 1 to 2 s FS such as FAT or SMB). Fix: hash when `now - mtime < 2 s`, or always hash. Person files are small.
- **L3.** `github/src/site.ts:31`. `http:` API URLs are accepted, so the bearer token can go over plain HTTP when the config is wrong. Fix: accept `http:` only for loopback hosts.
- **L4.** `github/src/auth.ts:127` writes `AUTHORIZATION: basic <b64>`. The core masker `core-engine/src/log/mask.ts:15` matches `(Bearer|Basic)` with case, and the base64 form is never registered. So the value is not masked if it ever reaches a log. Fix: use the `i` flag on `AUTH_HEADER`, and register the base64 value in `gitAuthEnv` (or in core when it gets the env).
- **L5.** `desktop/src/notifier.ts:57`. The full `process.env`, with tokens, goes to `osascript`, `notify-send` and `powershell.exe`. Fix: an allowlist (`PATH`, `DISPLAY`, `WAYLAND_DISPLAY`, `DBUS_SESSION_BUS_ADDRESS`, `XDG_RUNTIME_DIR`, `SystemRoot`, `USERPROFILE`, `TEMP`).
- **L6.** `slack-webhook/src/notifier.ts:14-21` accepts an `http:` webhook. `ctx.http` retries transient errors 3 times with waits up to 60 s each, and `dispatch.ts:33` awaits each notifier in turn. A slow or 429 Slack can block a step for minutes (NFR-05 asks for small limits). Fix: `https:` only, no retries or a short budget for notifiers.
- **L7.** `coverage-jacoco/src/reader.ts`:
  - `:123` drops a `<method>` without `line` (AC-1501.2 says one entry per method).
  - `:151-160`: the same package in two `<group>`s gives two entries with the same `path`.
  - `:153`: `filter` for each source file is O(files × classes).
  - Fix: document the drop or keep the method with `firstLine` from its first line, merge duplicate paths, and index classes by `sourcefilename`.
- **L8.** `markdown/src/tracker-starts.ts:58-87`. A crash after `mkdir` of the story folder and before `rename` leaves an empty `stories/TASK-NNNN`. The poll then reports it as changed on each run, and `readIssue` throws. Fix: rename to a temp name and then the final folder, or skip folders without `story.md`.
- **L9.** `markdown/src/tracker-write.ts:41-45`. Attachment names are not checked for Windows reserved names (`CON`, `NUL`), `:` (alternate data stream), or a trailing dot or space (NFR-03).
- **L10.** `github/test/site.test.ts:6-29`. TC-1201 says "entries for both hosts, create, parse URLs of both hosts". The test makes one entry through the provider and tests the github.com entry only through `deriveSite`. Its own github.com URL is never parsed. Fix: create two `codeHosts[]` entries through `provider.create`.
- **L11.** `github/test/site.test.ts:14`. It uses `acme` as a company name. NFR-02 and AGENTS.md ask for `yourcompany`.
- **L12.** `markdown/src/status.ts:54-56`. The `waitingFor` and `state` values of `status.md` are not YAML-escaped, so an owner with `: ` or `#` makes the front matter invalid. Fix: use `yamlScalar`.

## Spec ambiguities

- **A1.** AC-1603.2 allows "no personal data other than the story key and the title". But AC-1603.1 adds `<action>` and `<where>`. In local mode, `where` is often an absolute path such as `/Users/<login>/railhand/...`, which holds the OS login. Should `where` be cut to a relative path or a URL for Slack?
- **A2.** AC-1110.1 says the owner default is `user.name`, but a module does not see the `user` block. The spec does not say who injects it (see M3).
- **A3.** AC-1108.2 "on whenever `modules.tracker` is `markdown`" does not say whether core or the module does this (see M1).
- **A4.** AC-1102.1 "`findStarts` SHALL return a start request without a write" conflicts with AC-1102.3, which writes the reason to `ATTENTION.md` during the same scan. The implementation writes only when the problem list changes. That is reasonable.
- **A5.** AC-1501.2 does not say what to do with a `<method>` that has no `line` attribute (synthetic methods, no debug info).
- **A6.** AC-1201.1 lists only github.com and `/api/v3`. The implementation also accepts GHE.com data residency (`https://api.<name>.ghe.com`). This is an extra, not a defect, but the spec should name it.
- **A7.** AC-1402.3 in `service` mode with `dir` set: the implementation checks the pack and ignores `dir`, which matches AC-1401.1. The spec text "or `dir` does not exist" could be read as "always check `dir`".
- **A8.** The spec does not set a pattern for `SpecPart.slug` (root of H1).
