---
type: spec
status: Approved
updated: 2026-11-22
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
- AC-1201.1 THE module SHALL create one `CodeHost` per `codeHosts[]` entry of type `github`, with REST base `apiUrl` and GraphQL URL `https://api.github.com/graphql` for github.com, else `<apiUrl without /api/v3>/api/graphql`.
- AC-1201.2 `parsePullRequestUrl` SHALL accept `https://<web host>/<owner>/<name>/pull/<n>` only for the web host of this entry, and return `undefined` for other hosts.
- AC-1201.3 `parseRepositoryUrl` SHALL accept `https://<web host>/<owner>/<name>` (also `http`) with an optional `.git` and an optional last `/`, only for the web host of this entry. It SHALL return `undefined` for other hosts, for a path with more or fewer parts, and for text that is not a URL.
- Note. The schema of a `codeHosts[]` entry (`CodeHostEntrySchema`) applies the GitHub rules to every entry of the list, whatever its `type`: `apiUrl` must be a GitHub API URL and `auth` must be a token or an App. The module makes an adapter only for `type: github`, but the schema check runs for all entries, so an entry of another host type that does not pass these rules stops the start. A future code host module with other keys needs a change of this schema. The check message is `codeHosts.<n>.apiUrl: Use https://api.github.com or https://<host>/api/v3`. It names two forms, and the form `https://api.<name>.ghe.com` is accepted too.
- Note. A variable `RAILHAND__CODE_HOSTS` holds the whole list as YAML text. A key inside an entry has no variable (`RAILHAND__CODE_HOSTS__0__API_URL` gives "No config key matches this variable").

#### FR-1202 Authentication
- AC-1202.1 WITH `auth.tokenEnv` THE module SHALL send `Authorization: Bearer <token>`.
- AC-1202.2 WITH `auth.appIdEnv` and `auth.privateKeyEnv` (M5) THE module SHALL create an RS256 JWT with `node:crypto` (`iat` now minus 60 s, `exp` now plus 9 minutes), find the installation of the repository owner (or use `installationId`), and cache the installation token until 5 minutes before its `expires_at`. WHEN the answer of the installation lookup has no positive whole number `id`, THE module SHALL fail with a `permanent` error and SHALL send no token request (D-53).
- AC-1202.3 `gitAuthEnv` SHALL return `GIT_CONFIG_COUNT=1`, `GIT_CONFIG_KEY_0=http.<web origin>/.extraheader` and `GIT_CONFIG_VALUE_0=AUTHORIZATION: basic <base64 of x-access-token:token>`, so the token never appears in a URL or a command argument (D-24).
- AC-1202.4 `check()` SHALL call `GET /user` (token) or `GET /app` (App) and fail with kind `permanent` on 401 or 403.

#### FR-1203 Repository info
- AC-1203.1 `repoInfo` SHALL return the default branch, the clone URL without credentials, the required status checks from branch protection and from rules (`GET /repos/{o}/{r}/rules/branches/{branch}`), and whether the branch must be up to date before merge.
- AC-1203.2 `repoInfo` SHALL keep its answer for 5 minutes for each repository, so the three reads (repository, protection and rules) run once in that time and not in each tick.

#### FR-1204 Pull requests
- AC-1204.1 `findPullRequest` SHALL return the open PR whose head is `<owner>:<branch>`.
- AC-1204.2 `openDraftPullRequest` SHALL create the PR with `draft: true`. `markReady` SHALL use the GraphQL mutation `markPullRequestReadyForReview`. The workflow keeps every part PR as a draft until a person marks it ready (AC-314.1). The engine does not call `markReady`. The engine has a handler for the action `mark-ready`, but no code of the workflow creates this action.
- AC-1204.4 `updatePullRequest`, `requestReviewers` (users and teams from `codeHosts[].reviewers` and `reviewerTeams`, no call when both are empty, so GitHub uses CODEOWNERS) and `addLabels` SHALL call the matching REST endpoints.
- AC-1204.3 `readPullRequest` SHALL return state, merged flag, head SHA, the repository of the head branch (`headRepo`, an empty text when it is gone), `mergeable_state` (`dirty` means conflict, `behind` means behind), body, commits and all files with `patch` (all pages).

#### FR-1205 Checks
- AC-1205.1 `listChecks` SHALL merge check runs and commit statuses of the SHA into one list with name, status, conclusion and URL. The commit statuses need the permission Commit statuses (read) of a fine-grained token or a GitHub App.
- AC-1205.2 `readCheckLog` SHALL download the log of the GitHub Actions job of a check run and return at most `maxLines` lines, and return an empty text for checks of other CI systems.

#### FR-1206 Review threads
- AC-1206.1 `listReviewThreads` SHALL read `reviewThreads` with GraphQL (all pages) with `id`, `isResolved`, `isOutdated`, path, line, comments and the author type (`Bot` or `User`).
- AC-1206.2 `replyToThread` SHALL reply to the first comment of the thread. `resolveThread` SHALL use `resolveReviewThread`.

#### FR-1207 Bot reviewer
- AC-1207.1 WHERE `botReviewer` is `copilot` `requestBotReview` SHALL call `POST .../pulls/{n}/requested_reviewers` with `reviewers: ["copilot-pull-request-reviewer[bot]"]`, read the requested reviewers back, and WHEN the bot is missing it SHALL call GraphQL `requestReviewsByLogin` with `botLogins` (D-16).
- AC-1207.2 `latestBotReview` SHALL use the same list as `listReviews` (AC-1208.3) and SHALL return the newest review by a login that starts with `copilot-pull-request-reviewer` and was submitted after the given time.
- AC-1207.3 WHERE `botReviewer` is `none` `requestBotReview` SHALL return `disabled` without an API call.

#### FR-1208 Review comments
- AC-1208.1 `createReview` SHALL make one `POST .../pulls/{n}/reviews` with `event: COMMENT`, `commit_id` of the head, `body`, and `comments[]` with `path`, `line` and `side: RIGHT`.
- AC-1208.2 IF the call returns 422 THEN THE module SHALL retry once with all inline comments moved into the body, and log the reason.
- AC-1208.3 `listReviews` SHALL read `GET .../pulls/{n}/reviews` (all pages) and return each submitted review with `id`, `author` (`ghost` for a deleted user), `submittedAt`, `state`, `body` and `url`. A review without `submitted_at` (pending) SHALL NOT be listed.
- AC-1208.4 THE module SHALL send a write that is not idempotent only once (`retries: 0` of `ctx.http`): `createReview` (also its second call of AC-1208.2), `replyToThread` and `openDraftPullRequest`. The engine repeats the whole action, and it looks for its hidden marker first (workflow section 4.2). WHEN `openDraftPullRequest` gets 422, THE module SHALL find the open PR of the branch and return it, ELSE it SHALL throw the first error.

#### FR-1209 Code search and errors
- AC-1209.1 `searchCode` SHALL call `GET /search/code` with the query limited to the configured `orgs`, and map hits to `RepoRef` and path.
- AC-1209.2 THE module SHALL use `ctx.http`, which maps HTTP errors with `errorFromHttp`, and a 403 with `x-ratelimit-remaining: 0` or a `retry-after` header SHALL be kind `transient` with the wait time.
- AC-1209.3 A GET SHALL send `If-None-Match` with the ETag of the last answer of the same URL (also each page of a list), and a 304 answer SHALL give the kept body and the kept `Link` header. GitHub does not count a 304 answer in the rate limit, so a read of an unchanged pull request costs no quota.

## 3. Design

Files: `src/index.ts` (provider), `src/client.ts` (REST and GraphQL helpers, paging), `src/auth.ts` (token, App JWT, installation tokens), `src/code-host.ts`, `src/pulls.ts`, `src/checks.ts`, `src/threads.ts`, `src/reviews.ts`, `src/search.ts`. Tests run against `startFakeHttp` with recorded JSON fixtures in `test/fixtures/` (D-18).

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-1201 | AC-1201.1 to AC-1201.3 | entries for `https://api.github.com` and `https://github.yourcompany.example/api/v3` | create, parse URLs of both hosts | GraphQL URLs `https://api.github.com/graphql` and `https://github.yourcompany.example/api/graphql`. Each parses only its own URL, also the repository URLs `https://<host>/o/r`, `https://<host>/o/r.git` and `https://<host>/o/r/` |
| TC-1202 | AC-1202.1, AC-1202.4 | fake `/user` returns 401 | `check()` | `OrchError` kind `permanent` |
| TC-1203 | AC-1202.2 | test RSA key, fake installation token that expires in 60 minutes | two calls 50 minutes apart, then one at 56 minutes | one token request for the first two, a new one at 56 minutes. JWT verifies with the public key |
| TC-1204 | AC-1202.3 | token `t` | `gitAuthEnv` | the three variables with `basic eC1hY2Nlc3MtdG9rZW46dA==` |
| TC-1205 | AC-1203.1 | protection with check `build` and a rule with check `lint`, strict | `repoInfo` | required `build`, `lint`, up to date `true` |
| TC-1206 | AC-1204.1 to AC-1204.4 | fake PR endpoints, files in 2 pages, `reviewers: [jdoe]`, no teams | find, open, update, ready, request reviewers, add labels, read | head filter `o:b`, `draft: true` sent, PATCH sent, GraphQL mutation sent, reviewers `[jdoe]` sent, labels sent, all files returned |
| TC-1207 | AC-1205.1, AC-1205.2 | one check run and one status, a 500-line job log | list, read log with 200 | 2 entries, 200 lines |
| TC-1208 | AC-1206.1, AC-1206.2 | 2 threads (bot, user) in 2 pages | list, reply, resolve | 2 threads with author types, reply and resolve requests sent |
| TC-1209 | AC-1207.1 | POST returns 201 but read-back has no bot | `requestBotReview` | GraphQL `requestReviewsByLogin` sent with `botLogins` |
| TC-1210 | AC-1207.2, AC-1207.3 | reviews before and after the push time, and `botReviewer: none` | latest, request | the review after the time. `disabled` and no request |
| TC-1211 | AC-1208.1, AC-1208.2 | first POST returns 422 | `createReview` | second POST with empty `comments` and the comments in the body |
| TC-1212 | AC-1209.1, AC-1209.2 | fixed clock, search with 403, `x-ratelimit-remaining: 0` and `x-ratelimit-reset` 30 s after the clock | `searchCode` | kind `transient`, `retryAfterMs` 30000 |
| TC-1213 | AC-1204.1, AC-1209.2 | the adapter | `describeCodeHostContract` | pass |
| TC-1214 | AC-1209.3 | a pull request with two file pages and commits, all with an ETag, read twice. A second case: the ETag changes | `readPullRequest` | the second read sends `If-None-Match` for every GET and gives the same result from 304 answers. A changed ETag gives the new body |
| TC-1215 | AC-1203.2 | `repoInfo` read twice 299 s apart, then once after 301 s (fixed clock) | `repoInfo` | the three endpoints are called once in the first 5 minutes and again after that |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-1201 | TC-1201 | T-13 |
| FR-1202 | TC-1202, TC-1204 (T-13), TC-1203 (T-32) | T-13, T-32 |
| FR-1203 | TC-1205, TC-1215 | T-13 |
| FR-1204 | TC-1206 | T-13 |
| FR-1205 | TC-1207 | T-13 |
| FR-1206 | TC-1208 | T-13 |
| FR-1207 | TC-1209, TC-1210 | T-13 |
| FR-1208 | TC-1211 | T-13 |
| FR-1209 | TC-1212 to TC-1214 | T-13 |
