---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# github module: Specification

| Field | Value |
|---|---|
| Package | `@railhand/github`, folder `packages/modules/github`, module ID `github` |
| Ports | `CodeHost` |
| Modes | `local`, `github-actions`, `service` |
| Milestone | M1 (task T-13), GitHub App auth M5 (task T-32) |
| Index | [README](../README.md) |

## 1. Purpose

Code host adapter for any number of GitHub sites at the same time (github.com and GitHub Enterprise Server). Each `codeHosts[]` entry with `type: github` is one adapter instance. It uses only the public REST and GraphQL APIs through `ModuleContext.http`. Git commands run in core-engine with the environment from `gitAuthEnv`.

## 2. Requirements

#### FR-1201 Sites and names
- AC-1201.1 THE module SHALL create one `CodeHost` per `codeHosts[]` entry of type `github`, with REST base `apiUrl`. It SHALL accept three forms of `apiUrl`: `https://api.github.com` (web host `github.com`, GraphQL `https://api.github.com/graphql`), `https://<host>/api/v3` (web host `<host>`, GraphQL `https://<host>/api/graphql`) and `https://api.<name>.ghe.com` (web host `<name>.ghe.com`, GraphQL `https://api.<name>.ghe.com/graphql`). A URL with any other host or path form stops the start.
- AC-1201.2 `parsePullRequestUrl` SHALL accept `https://<web host>/<owner>/<name>/pull/<n>` (also `http`), with any further path, query or fragment, only for the web host of this entry, compared without regard to case, and only for an owner that the entry reads (AC-1202.6). `n` is 1 or more. It SHALL return `undefined` for any other text.
- AC-1201.3 `parseRepositoryUrl` SHALL accept `https://<web host>/<owner>/<name>` (also `http`) with an optional `.git` and an optional last `/`, only for the web host of this entry and for an owner that the entry reads (AC-1202.6). It SHALL return `undefined` for other hosts, for other owners, for a path with more or fewer parts, and for text that is not a URL.
- Note. The schema of a `codeHosts[]` entry (`CodeHostEntrySchema`) applies the GitHub rules to every entry of the list, whatever its `type`: `apiUrl` must be a GitHub API URL and `auth` must be a token or an App. The module makes an adapter only for `type: github`, but the schema check runs for all entries, so an entry of another host type that does not pass these rules stops the start. A future code host module with other keys needs a change of this schema. The check message is `codeHosts.<n>.apiUrl: Use https://api.github.com or https://<host>/api/v3. Plain http is accepted only for 127.0.0.1, localhost and [::1]`. It names two forms, and the form `https://api.<name>.ghe.com` is accepted too.
- Note. A variable `RAILHAND__CODE_HOSTS` holds the whole list as YAML text. A key inside an entry has no variable (`RAILHAND__CODE_HOSTS__0__API_URL` gives "No config key matches this variable").

#### FR-1202 Authentication
- AC-1202.1 WITH `auth.tokenEnv` THE module SHALL send `Authorization: Bearer <token>`.
- AC-1202.2 WITH `auth.appIdEnv` and `auth.privateKeyEnv` (M5) THE module SHALL create an RS256 JWT with `node:crypto` (`iat` now minus 60 s, `exp` now plus 9 minutes), find the installation of the entry (AC-1202.5), and cache the installation token until 5 minutes before its `expires_at`. WHEN the answer of the installation lookup has no positive whole number `id`, THE module SHALL fail with a `permanent` error and SHALL send no token request (D-53).
- AC-1202.3 `gitAuthEnv` SHALL return `GIT_CONFIG_COUNT=1`, `GIT_CONFIG_KEY_0=http.<web origin>/.extraheader` and `GIT_CONFIG_VALUE_0=AUTHORIZATION: basic <base64 of x-access-token:token>`, so the token never appears in a URL or a command argument (D-24).
- AC-1202.4 `check()` SHALL call `GET /user` (token) or `GET /app` (App) and fail with kind `permanent` on 401 or 403.
- AC-1202.5 WITH App auth one `codeHosts[]` entry SHALL use one installation for all its calls: that of `auth.installationId`, else that of the first name in `orgs` (an organization first, then a user account), else the only installation of the App. The other names of `orgs` choose no installation. An App that works in several organizations needs one entry for each organization (D-168).
- AC-1202.6 WHEN an entry has names in `orgs` THE module SHALL read with `parseRepositoryUrl` and `parsePullRequestUrl` only URLs whose owner is one of these names, compared without regard to case. An entry without `orgs` reads the URLs of every owner of its web host. The rule holds for token auth and for App auth. It does not limit a repository that is named as `<code host id>:<owner>/<name>` (D-168).
- AC-1202.48 WHEN several entries of type `github` have the same web host, each entry SHALL read URLs by its own `orgs` only. The first entry in list order that reads a URL is chosen (AC-814.2), so one entry for each organization works, and an entry without `orgs` takes every owner that no entry before it takes.
- AC-1202.7 THE module SHALL accept the three forms of AC-1201.1 with plain `http` only WHEN the host of `apiUrl` is `127.0.0.1`, `localhost` or `[::1]`. Every other `http` URL SHALL stop the start with a message that names this rule, so the token is never sent over plain `http` to another computer (D-147). The GraphQL URL and the web origin take the scheme of `apiUrl`.

#### FR-1203 Repository info
- AC-1203.1 `repoInfo` SHALL return the default branch, the clone URL without credentials, the required status checks from branch protection and from rules (`GET /repos/{o}/{r}/rules/branches/{branch}`), and whether the branch must be up to date before merge. A 404 answer of the protection or the rules means no required checks. A 403 that is not a rate limit does the same and logs a warning.
- AC-1203.2 `repoInfo` SHALL keep its answer for 5 minutes for each repository, so the three reads (repository, protection and rules) run once in that time and not in each tick.
- AC-1203.49 A 403 of the protection or the rules whose text says `secondary rate limit` or `abuse detection` is a rate limit, also without `Retry-After` and with requests left. `repoInfo` SHALL then throw kind `transient` with a wait of 60 s and SHALL NOT report an empty list of required checks (AC-812.49).

#### FR-1204 Pull requests
- AC-1204.1 `findPullRequest` SHALL return the open PR whose head is `<owner>:<branch>`.
- AC-1204.2 `openDraftPullRequest` SHALL create the PR with `draft: true`. `markReady` SHALL use the GraphQL mutation `markPullRequestReadyForReview`. The workflow keeps every part PR as a draft until a person marks it ready (AC-314.1). The engine never calls `markReady`, and it has no action kind for it. The method stays in the port for other tools.
- AC-1204.3 `readPullRequest` SHALL return state, merged flag, head SHA, the repository of the head branch (`headRepo`, an empty text when it is gone), `mergeable_state` (`dirty` means conflict, `behind` means behind), body, commits and all files with `patch` (all pages). It also returns the labels. A `mergeable_state` of `unknown` counts as mergeable and not behind.
- AC-1204.4 `updatePullRequest`, `requestReviewers` and `addLabels` SHALL call the matching REST endpoints. `requestReviewers` takes the users and teams of the call, or those of `codeHosts[].reviewers` and `reviewerTeams` WHEN both lists of the call are empty. It sends a team `org/slug` as `slug` and removes the author of the PR, because GitHub refuses the whole request otherwise. WHEN no reviewer is left, it makes no request, so GitHub uses CODEOWNERS.

#### FR-1205 Checks
- AC-1205.1 `listChecks` SHALL merge check runs and commit statuses of the SHA into one list with name, status, conclusion and URL. The commit statuses need the permission Commit statuses (read) of a fine-grained token or a GitHub App. A conclusion that the module does not know is `neutral`.
- AC-1205.2 `readCheckLog` SHALL download the log of the GitHub Actions job of a check run and return its last `maxLines` lines. It returns an empty text for other CI systems and for a log that is gone (404 or 410). It keeps the lines of a completed job (at most 100 logs of at most 500,000 characters), so the log is downloaded once.

#### FR-1206 Review threads
- AC-1206.1 `listReviewThreads` SHALL read `reviewThreads` with GraphQL (all pages) with `id`, `isResolved`, `isOutdated`, path, line, comments and the author type (`Bot` or `User`). Comments of a review that is not submitted (`PENDING`) SHALL NOT be listed, and a thread with only such comments is left out. At most 100 comments of a thread are read. A thread of an old line has its original line.
- AC-1206.2 `replyToThread` SHALL reply to the first comment of the thread. `resolveThread` SHALL use `resolveReviewThread`.

#### FR-1207 Bot reviewer
- AC-1207.1 WHERE `botReviewer` is `copilot` `requestBotReview` SHALL call `POST .../pulls/{n}/requested_reviewers` with `reviewers: ["copilot-pull-request-reviewer[bot]"]`, read the requested reviewers back, and WHEN the bot (a user of the type `Bot` with the login `Copilot` or `copilot-pull-request-reviewer[bot]`) is missing it SHALL call GraphQL `requestReviewsByLogin` with `botLogins` (D-16). A 422 answer of the REST call SHALL also lead to the GraphQL call.
- AC-1207.2 `latestBotReview` SHALL use the same list as `listReviews` (AC-1208.3) and SHALL return the newest review by an account of the type `Bot` with the login `copilot-pull-request-reviewer[bot]` or `Copilot` that was submitted after the given time. A login that only starts like these does not count.
- AC-1207.3 WHERE `botReviewer` is `none` `requestBotReview` SHALL return `disabled` without an API call.

#### FR-1208 Review comments
- AC-1208.1 `createReview` SHALL make one `POST .../pulls/{n}/reviews` with `event: COMMENT`, `commit_id` of `ReviewInput.commitSha`, else of the current head, `body`, and `comments[]` with `path`, `line` and `side: RIGHT`. A body over 65,000 characters SHALL be cut and get the note "(The text was cut at the GitHub limit.)". A hidden comment at the end of the body stays last.
- AC-1208.2 IF the call returns 422 and the review has inline comments THEN THE module SHALL retry once with all inline comments moved into the body, and log the reason. WHEN that body is too long, the list of comments comes first, so the cut removes the review text.
- AC-1208.3 `listReviews` SHALL read `GET .../pulls/{n}/reviews` (all pages) and return each submitted review with `id`, `author` (`ghost` for a deleted user), `submittedAt`, `state`, `body` and `url`. A review without `submitted_at` (pending) SHALL NOT be listed.
- AC-1208.4 THE module SHALL send a write that is not idempotent only once (`retries: 0` of `ctx.http`): `createReview` (also its second call of AC-1208.2), `replyToThread` and `openDraftPullRequest`. The engine repeats the whole action, and it looks for its hidden marker first (workflow section 4.2). WHEN `openDraftPullRequest` gets 422, THE module SHALL find the open PR of the branch and return it, ELSE it SHALL throw the first error.

#### FR-1209 Code search and errors
- AC-1209.1 `searchCode` SHALL call `GET /search/code` with the query limited to the configured `orgs`, and map hits to `RepoRef` and path. It makes one request per org and reads the first 100 hits of each. Without `orgs` it makes no request, logs a warning and returns no hit.
- AC-1209.2 THE module SHALL use `ctx.http`, which maps HTTP errors with `errorFromHttp`, and a 403 with `x-ratelimit-remaining: 0` or a `retry-after` header SHALL be kind `transient` with the wait time.
- AC-1209.3 A GET of JSON data (also each page of a list, but not a job log and not the call of `check()`) SHALL send `If-None-Match` with the ETag of the last answer of the same URL, and a 304 answer SHALL give the kept body and the kept `Link` header. GitHub does not count a 304 answer in the rate limit, so a read of an unchanged pull request costs no quota. THE module keeps at most 300 answers, and none over 500,000 characters.
- AC-1209.4 A GraphQL error `RATE_LIMITED` SHALL give kind `transient` with the wait time of the headers. A GraphQL error without `type` that starts with "Something went wrong", and a body that is not received completely, SHALL also give kind `transient`. Other GraphQL errors, an answer that is not JSON or not the expected list, and a page link to another origin SHALL give kind `permanent`. THE module SHALL read at most 100 pages of a list.

## 3. Design

Files: `src/index.ts` (provider), `src/client.ts` (REST and GraphQL helpers, paging), `src/auth.ts` (token and installation tokens), `src/code-host.ts`, `src/pulls.ts`, `src/checks.ts`, `src/threads.ts`, `src/reviews.ts`, `src/search.ts`, `src/app-auth.ts` (the App JWT), `src/bot-review.ts`, `src/config.ts`, `src/pull-read.ts`, `src/repo-info.ts`, `src/reviewers.ts`, `src/site.ts` (the URLs of a site) and `src/types.ts`. Tests run against `startFakeHttp` with recorded JSON fixtures in `test/fixtures/` (D-18).

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-1201 | AC-1201.1 to AC-1201.3 | entries for `https://api.github.com`, `https://github.yourcompany.example/api/v3` and `https://api.yourcompany.ghe.com` | create, parse URLs of the hosts | GraphQL URLs `https://api.github.com/graphql`, `https://github.yourcompany.example/api/graphql` and `https://api.yourcompany.ghe.com/graphql`, and the web host `yourcompany.ghe.com` for the last. Each parses only its own URL, also the repository URLs `https://<host>/o/r`, `https://<host>/o/r.git` and `https://<host>/o/r/` |
| TC-1202 | AC-1202.1, AC-1202.4 | fake `/user` returns 401 | `check()` | `OrchError` kind `permanent` |
| TC-1203 | AC-1202.2 | test RSA key, fake installation token that expires in 60 minutes | two calls 50 minutes apart, then one at 56 minutes | one token request for the first two, a new one at 56 minutes. JWT verifies with the public key |
| TC-1204 | AC-1202.3 | token `t` | `gitAuthEnv` | the three variables with `basic eC1hY2Nlc3MtdG9rZW46dA==` |
| TC-1205 | AC-1203.1 | protection with check `build` and a rule with check `lint`, strict | `repoInfo` | required `build`, `lint`, up to date `true` |
| TC-1206 | AC-1204.1 to AC-1204.4 | fake PR endpoints, files in 2 pages, `reviewers: [jdoe]`, no teams | find, open, update, ready, request reviewers, add labels, read | head filter `o:b`, `draft: true` sent, PATCH sent, GraphQL mutation sent, reviewers `[jdoe]` sent, labels sent, all files returned |
| TC-1207 | AC-1205.1, AC-1205.2 | one check run and one status, a 500-line job log | list, read log with 200 | 2 entries, 200 lines |
| TC-1208 | AC-1206.1, AC-1206.2 | 2 threads (bot, user) in 2 pages | list, reply, resolve | 2 threads with author types, reply and resolve requests sent |
| TC-1209 | AC-1207.1 | POST returns 201 but read-back has no bot | `requestBotReview` | GraphQL `requestReviewsByLogin` sent with `botLogins` |
| TC-1210 | AC-1207.2, AC-1207.3 | reviews before and after the push time, and `botReviewer: none` | latest, request | the review after the time. `disabled` and no request |
| TC-1211 | AC-1208.1, AC-1208.2 | first POST returns 422, and a body over the GitHub limit | `createReview` | second POST with empty `comments` and the comments in the body. A long body is cut with the note, and the hidden comment stays last |
| TC-1212 | AC-1209.1, AC-1209.2 | fixed clock, search with 403, `x-ratelimit-remaining: 0` and `x-ratelimit-reset` 30 s after the clock | `searchCode` | kind `transient`, `retryAfterMs` 30000 |
| TC-1213 | AC-1204.1, AC-1209.2 | the adapter | `describeCodeHostContract` | pass |
| TC-1214 | AC-1209.3 | a pull request with two file pages and commits, all with an ETag, read twice. A second case: the ETag changes | `readPullRequest` | the second read sends `If-None-Match` for every GET and gives the same result from 304 answers. A changed ETag gives the new body |
| TC-1215 | AC-1203.2 | `repoInfo` read twice 299 s apart, then once after 301 s (fixed clock) | `repoInfo` | the three endpoints are called once in the first 5 minutes and again after that |
| TC-1216 | AC-1208.3 | a submitted review, a pending one and one of a deleted user | `listReviews` | the submitted reviews, with `ghost` for the deleted user |
| TC-1217 | AC-1208.4 | 502 answers for a review, a thread reply and a new PR, and a 422 answer for a PR that exists | the writes | each POST is sent once. The open PR is returned for the 422 |
| TC-1218 | AC-1209.4 | a GraphQL rate limit with a reset time, a server timeout, a broken body, an answer that is not a list or not JSON, and a list with a next link on every page | the calls | `transient` with the wait time, `transient`, `transient`, `permanent`, and 100 requests |
| TC-1220 | AC-1202.7 | `http` URLs of the three forms for hosts that are not this computer, also a host that only starts with `127.0.0.1` or `localhost` | config check | each is refused, and the message names the three loopback hosts |
| TC-1221 | AC-1202.7 | `http://<host>:8080/api/v3` with the hosts `127.0.0.1`, `localhost` and `[::1]` | derive the site | accepted. The REST URL, the GraphQL URL and the web origin use `http` and the same host |
| TC-1222 | AC-1202.7, AC-1202.3 | the `gitAuthEnv` of an `https` site, real `git` | ask `git config --get-urlmatch` for an `https` and an `http` remote of this host | the header applies to the `https` remote only |
| TC-1223 | AC-1202.6 | an entry with two names in `orgs` | parse repository and pull request URLs of these owners, also in another case, and of other owners | the URLs of the listed owners are read, the others give `undefined` |
| TC-1224 | AC-1202.6 | an entry without `orgs` | parse URLs of several owners | all are read |
| TC-1225 | AC-1202.48 | three entries of one web host: two with one organization each and a last one without `orgs` | parse URLs of the two organizations and of another owner | each organization goes to its entry, the other owner to the last one |
| TC-1226 | AC-1202.5 | two App entries of one web host, one for each organization, and a second case with one App entry with two organizations | `gitAuthEnv` of the entry that reads the URL | each entry sends the token of the installation of its own organization. The entry with two organizations asks only for the installation of the first one |
| TC-1227 | AC-1207.1, AC-1207.2 | accounts of the types `User` and `Bot` with logins that start like the Copilot bot, also a `User` with its exact login | `requestBotReview`, `latestBotReview` | only a known login of the type `Bot` counts |
| TC-1228 | AC-1203.49 | a 403 with requests left and no `Retry-After` whose text names a secondary rate limit or abuse detection, on the protection or the rules | `repoInfo` | kind `transient` with `retryAfterMs` 60000 |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-1201 | TC-1201 | T-13 |
| FR-1202 | TC-1202, TC-1204 (T-13), TC-1203 (T-32), TC-1220 to TC-1226 | T-13, T-32 |
| FR-1203 | TC-1205, TC-1215, TC-1228 | T-13 |
| FR-1204 | TC-1206 | T-13 |
| FR-1205 | TC-1207 | T-13 |
| FR-1206 | TC-1208 | T-13 |
| FR-1207 | TC-1209, TC-1210, TC-1227 | T-13 |
| FR-1208 | TC-1211, TC-1216, TC-1217 | T-13 |
| FR-1209 | TC-1212 to TC-1214, TC-1218 | T-13 |
