---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# core-api: Specification

| Field | Value |
|---|---|
| Package | `@railhand/core-api`, folder `packages/core-api` |
| Milestone | M1 (task T-01), module settings M5.1 (task T-46), local models M7 (task T-53), token usage M7 (task T-63) |
| Depends on | `zod` only |
| Index | [README](../README.md) |

## 1. Purpose

The stable contract between the engine, the modules and the packs: domain types, ports, the module provider and manifest, all output schemas of prompts, persisted record schemas, error kinds, the coverage model and the control API. It has no logic except schemas, type guards and tiny pure helpers.

**Contract rule.** The signatures below are the contract. An implementing task may add an optional parameter or an optional field when a package needs it, and writes the change in the package `README.md`. Removing or renaming anything needs a spec change and a new major version. Types that the signatures name but this note does not spell out (for example `Issue`, `PullRequest`, `ReviewThread`, `CheckRun`, `FailureRecord`, `ProcessStatus`) are defined in T-01 from the fields that the notes using them name, and T-01 lists them in the package `README.md`. Output schemas are strict objects. Every listed field is required unless it has `?`, and arrays may be empty.

## 2. Requirements

#### FR-101 Domain types
- AC-101.1 THE package SHALL export `StoryState`, `PartState`, `StoryKind`, `Severity`, `GateId`, `GateStatus` and `ErrorKind` as unions of string literals, each with a `zod` schema of the same values (`z.enum` for strings, a union of literals for `GateId`).
- AC-101.2 THE package SHALL export `assertNever(x: never): never` for exhaustive `switch` checks.
- AC-101.3 THE package SHALL export `formatRepoRef(ref)`, which gives `host:owner/name`, and `parseRepoRef(text)`, which reads this form. `parseRepoRef` SHALL return `undefined` for any other text, also for an owner or a name that is `.` or `..`, because both become folder names (AC-803.5).

#### FR-102 Ports
- AC-102.1 THE package SHALL export the port interfaces of section 3.2 and no implementation of them.

#### FR-103 Module provider and manifest
- AC-103.1 THE package SHALL export `ManifestSchema`, a strict `zod` schema of the `railhand` field of `package.json` (section 3.3).
- AC-103.2 WHEN a manifest has an unknown key, an unknown `kind` or a `coreApi` that is not an integer THE `ManifestSchema` SHALL reject it with the path of the wrong key.
- AC-103.3 THE package SHALL export `ModuleProviderSchema`, which checks at runtime that a default export has `id`, `configSchema`, `create` and `check`.
- AC-103.4 THE `ManifestSchema` SHALL also reject a `coreApi` under 1, a `module` without `id` or with no entry in `modes`, and an entry of `replaces` that is not `prompt:<id>`, `role:<id>` or `skill:<name>`. A name in `provides.prompts`, `provides.roles` or `provides.skills` SHALL start with a letter or a digit and hold only letters, digits, `.`, `_` and `-`, because it becomes a file or folder name.

#### FR-104 Output schemas
- AC-104.1 THE package SHALL export one `zod` schema per output schema ID of section 3.5, and a map `outputSchemas` from ID to schema.
- AC-104.2 `npm run build` of core-api SHALL first run `node --conditions=source scripts/write-schemas.ts`, which writes `schemas/<id>.schema.json` with `z.toJSONSchema()` for each output schema.
- AC-104.3 IF a committed file in `schemas/` differs from the generated JSON Schema THEN THE test `schemas-drift` SHALL fail and name the file.
- AC-104.4 THE `findings` schema SHALL reject a finding without `ruleId` or with an empty `ruleId`.

#### FR-105 Error kinds
- AC-105.1 THE package SHALL export `OrchError` with `kind` (`transient`, `permanent`, `agent`, `unknown`), `system` and optional `retryAfterMs` and `httpStatus`.
- AC-105.2 THE helper `errorFromHttp(status, headers, now, options?)` SHALL return kind `transient` for 408, 429 and 500 to 599, kind `permanent` for 400, 401, 403, 404 and 422, and `unknown` for other codes. A 403 with a wait time (AC-105.3) is a rate limit and SHALL be `transient`. `options` MAY set `system` (default `http`), `message` (default `HTTP <status>`) and `details`.
- AC-105.3 WHEN the `Retry-After` header is a number of seconds or an HTTP date, or `x-ratelimit-remaining` is `0` with `x-ratelimit-reset` (Unix seconds), THE helper SHALL set `retryAfterMs` to the delay from `now` in milliseconds. This holds for any HTTP status with these headers, not only 429 and 403. A number of seconds MAY have decimals. An HTTP date is read only WHEN the value starts with the name of a weekday, and a date in the past gives 0. Any other `Retry-After` value SHALL be ignored, and then the rate limit headers count. A valid `Retry-After` wins over the rate limit headers.
- AC-105.4 THE package SHALL export `errorMessage(error: unknown): string` (the message of an `Error`, else `String(error)`) and `errorCode(error: unknown): string | undefined` (the `code` string of a Node.js error, `undefined` for any other value, also for `null` and strings). A plain object with a `code` field is not an error, so it gives `undefined`.
- AC-105.5 THE package SHALL export `isOrchError(value)`, which is true for an `OrchError`, also for one made by another copy of this package. `OrchError` also has the optional `details` and `cause`.

#### FR-106 Coverage model
- AC-106.1 THE package SHALL export `CoverageModelSchema` (section 3.6) and the `CoverageReader` port.

#### FR-107 Control API
- AC-107.1 THE package SHALL export the `ControlApi` interface (section 3.7). It is the only way a UI plugin talks to the core.

#### FR-108 Module context
- AC-108.1 THE package SHALL export the `ModuleContext` interface (section 3.4). Modules get logger, HTTP, secrets, clock, error creation, process helper and their own data folder only through it.
- AC-108.30 (D-150) THE package SHALL export `hideHome(text, home)` and `ModulePaths` SHALL have `hideHome(text)`, which uses the home folder of the computer. Both write the home folder in `text` as `~`, for a text that goes to another system. The letter case does not matter, `/` and `\` both count, and also repeated ones, as in the text of a JSON file. A folder that only starts with the same name (`jdoe-old`, `jdoe.bak`), a URL with the same path after its host and a home folder that is a root change nothing.

#### FR-109 Persisted records
- AC-109.1 THE package SHALL export `StoryRecordSchema`, which has `schemaVersion: 1`, and `PartRecordSchema`, the schema of one entry of `parts[]`. Every `StateStore` uses them.
- AC-109.2 THE helper `parseStoryRecord(json: unknown)` SHALL return an `OrchError` of kind `permanent` for a record whose `schemaVersion` is higher than the code knows, and for any other schema error.
- AC-109.3 THE field `counters.transientRetries` of `StoryRecordSchema` SHALL have the default `{}`, so a record that was saved before this field existed passes `parseStoryRecord` and keeps `schemaVersion: 1`.

#### FR-110 Module settings contract (M5.1)
- AC-110.1 THE package SHALL export the types of section 3.11 and the constant `SETTINGS_FORMAT = 1`. The new fields `ModuleInstance.settings`, `ControlApi.settings` and `ProcessStatus.setupMode` SHALL be optional, so code that was written for the current contract still compiles and the major version stays 1 (D-46, D-64).
- AC-110.2 THE package SHALL export `parseSettingsView(value: unknown, actionIds: readonly string[])`, which checks a view with a strict `zod` schema of format 1. It SHALL accept each of the ten element types of section 3.11, also inside a `group`. It SHALL reject: a `format` other than 1, an unknown key, an unknown element type, two elements with the same `id` in one view, a `refresh` or an `action` element that names an ID that is not in `actionIds`, a key of a `mapping` value that is not the `key` of one of its rows, and a value over a limit of section 3.11. The result is `{ ok: true, view }` or `{ ok: false, issues }` with the path of each problem. The schema has no field for HTML, a script, an expression, a style or a URL (D-77).
- AC-110.3 THE package SHALL export `SettingsDraftSchema` and `ConfigChangeSchema`. A draft value SHALL be a string, a number, a boolean, a list of strings, a map from string to string, or a list of rows (a map from a column ID to a string, a number or a boolean). A path of a `ConfigChange` SHALL have 1 to 8 segments, and each segment SHALL match `^[A-Za-z0-9_-]{1,100}$`.

#### FR-111 Local model contract (M7)
- AC-111.1 THE package SHALL export the types `LocalModelProvider`, `LocalModelApi`, `LocalModelRef` and `LocalModelTarget` of section 3.12, and the constant `LOCAL_MODEL_APIS` with `splash: ['anthropic-messages', 'openai-completions']`, `'openai-compatible': ['openai-completions']` and `'anthropic-compatible': ['anthropic-messages']` (D-89).
- AC-111.2 THE new fields `AgentCapabilities.localModelApis`, `AgentRunInput.localModel` and `ModuleContext.localModel` SHALL be optional, so code that was written for the current contract still compiles and the major version stays 1 (D-46).
- AC-111.3 A module whose capabilities have no `localModelApis`, or an empty list, SHALL count as a module that cannot use a local model (AC-219.1 of [config-and-plugins](core-engine/config-and-plugins.md)).

#### FR-112 Token usage of an agent run (M7)
- AC-112.1 THE package SHALL export the type `AgentUsage` (`inputTokens`, `outputTokens`, `cacheReadTokens?` and `cacheWriteTokens?`, all whole numbers of 0 or more) and the optional field `AgentRunOutcome.usage?: AgentUsage`, so code that was written for the current contract still compiles and the major version stays 1 (D-46, D-98).
- AC-112.2 `usage` SHALL hold the tokens of the whole run as the CLI reports them. A module SHALL NOT set it WHEN the stream has no usable numbers, so a missing `usage` means that the tokens are not known and is never the same as 0.

## 3. Design

### 3.1 Domain types

```ts
type StoryKind = 'feature' | 'bug' | 'review' | 'pr-fix';
type StoryState = 'ANALYZING' | 'NEEDS_REFINEMENT' | 'SPEC_DRAFTING' | 'SPEC_REVIEW'
  | 'PLANNING' | 'IMPLEMENTING' | 'HUMAN_REVIEW' | 'REVIEWING' | 'REVIEWED'
  | 'BLOCKED' | 'CANCELLED' | 'DONE';
type PartState = 'PLANNING' | 'PLAN_REVIEW' | 'PLANNED' | 'CODING' | 'GATES' | 'AI_REVIEW'
  | 'FIXING' | 'PR_REVIEW' | 'REBASING' | 'HUMAN_REVIEW' | 'DONE' | 'BLOCKED' | 'CANCELLED';
type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
type GateId = 0 | 1 | 2 | 3 | 4 | 5 | 6;
type GateStatus = 'PASSED' | 'FAILED' | 'NOT_VERIFIED' | 'ERROR';
type ErrorKind = 'transient' | 'permanent' | 'agent' | 'unknown';
type RunMode = 'local' | 'github-actions' | 'service';
type RepoRef = { hostId: string; owner: string; name: string };   // printed as "host:owner/name"
type TrackerUser = { id: string; name: string; email?: string };
```

### 3.2 Ports

Every method can throw `OrchError`. All times are UTC ISO strings (D-21).

```ts
interface IssueTracker {
  findStarts(): Promise<StartRequest[]>;                       // read only: inbox files, label railhand. local mode: only the stories of the person, also listChanged and listActive (AC-302.4)
  acceptStart(req: StartRequest): Promise<string>;             // the write that takes a start (markdown: move the file, give a key). Returns the key. req.explicit: a person added it by name (AC-302.7)
  listChanged(sinceIso: string | undefined): Promise<string[]>; // keys of tracked stories that changed
  readIssue(key: string): Promise<Issue>;                       // text, comments, links, attachments, type, status, priority 1..5, reporter, assignee, repository?
  readSignals(key: string, expected: ExpectedStatus): Promise<Signal[]>; // needs-refinement, answered, approved, changes-requested, resume, cancel, final, pause (AC-1804.1)
  setStatus(key: string, target: StoryState | PartState): Promise<ExpectedStatus>;
  postMessage(key: string, message: TrackerMessage): Promise<{ id: string }>; // idempotent by message.marker
  postQuestions(key: string, round: QuestionRound): Promise<void>;
  readAnswers(key: string, round: number): Promise<RoundAnswers | undefined>;
  upsertSubTask(storyKey: string, part: SubTaskInput): Promise<SubTaskRef>; // idempotent by story key, part number
  closeSubTask(key: string): Promise<void>;
  setBlockedBy(key: string, blockedBy: string[]): Promise<void>;           // never removes links it did not create
  attach(key: string, files: Attachment[]): Promise<void>;                  // same name replaces
  findUserByEmail(email: string): Promise<TrackerUser | undefined>;
  currentUser?(): Promise<TrackerUser | undefined>;                         // the tracker account of the configured person, atlassian and markdown
  clearRequest?(key: string): Promise<void>;                                // markdown only
}
interface StateStore {
  load(key: string): Promise<StoryRecord | undefined>;
  save(record: StoryRecord): Promise<void>;          // atomic, increases record.revision
  listActive(): Promise<string[]>;                    // not DONE or CANCELLED, also a story whose state cannot be read
}
interface DocsStore {
  publishSpec(key: string, spec: SpecFiles): Promise<SpecLinks>;    // root, parts, clarifications log
  readReview(key: string): Promise<SpecReview>;                     // comments, decision: pending | approved | changes-requested
  startNewReview(key: string): Promise<void>;
}
interface CodeHost {
  readonly hostId: string;
  repoInfo(repo: RepoRef): Promise<RepoInfo>;                  // default branch, clone URL without credentials, required checks, up-to-date rule
  gitAuthEnv(repo: RepoRef): Promise<Record<string, string>>; // env for the orchestrator's own git calls (D-24)
  findPullRequest(repo: RepoRef, branch: string): Promise<PullRequest | undefined>;
  openDraftPullRequest(repo: RepoRef, input: PullRequestInput): Promise<PullRequest>;
  updatePullRequest(repo: RepoRef, n: number, input: Partial<PullRequestInput>): Promise<void>;
  markReady(repo: RepoRef, n: number): Promise<void>;
  requestReviewers(repo: RepoRef, n: number, users: string[], teams: string[]): Promise<void>;
  requestBotReview(repo: RepoRef, n: number): Promise<'requested' | 'disabled'>;
  latestBotReview(repo: RepoRef, n: number, afterIso: string): Promise<Review | undefined>;
  listReviews(repo: RepoRef, n: number): Promise<Review[]>; // submitted reviews with bodies, oldest first, no pending review
  readPullRequest(repo: RepoRef, n: number): Promise<PullRequestDetails>; // state, head sha, head repo, mergeable, behind, files with patch, commits, body
  listChecks(repo: RepoRef, sha: string): Promise<CheckRun[]>;
  readCheckLog(repo: RepoRef, check: CheckRun, maxLines: number): Promise<string>;
  listReviewThreads(repo: RepoRef, n: number): Promise<ReviewThread[]>;
  replyToThread(repo: RepoRef, n: number, threadId: string, body: string): Promise<void>;
  resolveThread(repo: RepoRef, threadId: string): Promise<void>;
  createReview(repo: RepoRef, n: number, review: ReviewInput): Promise<{ url: string }>; // event COMMENT only
  addLabels(repo: RepoRef, n: number, labels: string[]): Promise<void>;
  searchCode(query: string): Promise<CodeSearchHit[]>;
  parsePullRequestUrl(url: string): { repo: RepoRef; number: number } | undefined;
  parseRepositoryUrl(url: string): RepoRef | undefined; // https://<web host>/<owner>/<name>, only for the web host of this entry, an adapter can limit the owners
}
interface RepoLocator {
  locate(name: string, hints: RepoHints): Promise<LocatedRepo | undefined>;
  readFile(located: LocatedRepo, path: string): Promise<string>; // safe by contract
}
interface AgentRunner {
  readonly capabilities: AgentCapabilities; // webSearch, model, effortLevels?: string[], skills: { dir: string } | false, costReport, localModelApis? (section 3.12)
  version(): Promise<string>;
  run(input: AgentRunInput, signal: AbortSignal): Promise<AgentRunOutcome>;
}
interface Notifier { readonly id: string; notify(n: Notification): Promise<void> }
interface WebUi { start(control: ControlApi, auth: AuthProvider): Promise<{ url: string }>; stop(): Promise<void> } // auth: the provider that web.auth selects
interface AuthProvider {
  readonly id: string;                               // none | oidc | ldap
  readonly kind: 'none' | 'redirect' | 'form';
  begin(req: AuthRequest): Promise<AuthStep>;         // redirect URL with saved state, or a form
  complete(req: AuthRequest, saved: Record<string, string>): Promise<AuthUser>;
}
interface PromptStore { get(id: string): Prompt; role(id: string): Role; skill(name: string): Skill }
interface BestPracticesProvider {
  readonly id: string;                                 // library | none
  readonly writable?: boolean;                         // false: update stops before the agent run (AC-1402.4). Missing means writable
  list(): Promise<LibraryFileRef[]>;                   // technology, file (index, common, version line), updated
  read(ref: LibraryFileRef): Promise<string | undefined>;
  readWithoutOverrides?(ref: LibraryFileRef): Promise<string | undefined>; // the stored text, for update (AC-1401.5)
  write(ref: LibraryFileRef, content: string): Promise<void>; // only when the provider is writable
}
interface CoverageReader { readonly format: string; read(reportPath: string): Promise<CoverageModel> }
interface LeadAdvisor { readonly id: string; advise(incident: Incident, signal: AbortSignal): Promise<LeadDecision> }
```

`LocatedRepo` has the optional field `readFromRemote?: boolean` (true when the folder is the checkout of the user and must not be read from disk). `readFile` reads one text file of a located repository. A link or a special file is refused, and the file must be inside the repository. It rejects when the file does not exist.

`AgentRunInput`: `unit` (`id`, `promptId`, `partNumber?`, `round`, for logs and test fakes, the unit ID format is `<story key>[-<part NN>]:<prompt id>:<round>` and the run folder name is the unit ID with `:` replaced by `-`), `runDir`, `cwd` (the checkout, or the run directory for runs without a checkout), `promptFile`, `toolProfile` (`read-only`, `edit-build`, `web-research`), `model?`, `effort?` (one of `effortLevels`, D-63), `maxTurns`, `maxCostUsd`, `timeoutMs`, `stallMs`, `untrustedCheckout?` (`true` when the checkout holds code of another person, for a review request: the module must not load settings, rules or skills from the checkout, see D-56), `env` (the full allowed environment, FR-606), `onOutput(line)`, `onToolState?(running)` (true while a tool of the agent runs, AC-602.1), `localModel?` (the local server, set only for a run of a local role, section 3.12, D-93, D-101).
`AgentRunOutcome`: `status` (`completed`, `failed`, `stalled`, `timeout`, `waiting-for-input`, `crashed`), `sessionId?`, `costUsd?`, `turns?`, `usage?` (`AgentUsage`: `inputTokens`, `outputTokens`, `cacheReadTokens?`, `cacheWriteTokens?`, FR-112), `logFile`, `message?`. The engine reads `result.json` itself.
`Notification`: `kind` (`questions`, `spec-review`, `blocked`, `pr-ready`, `story-ready`, `best-practices-missing`, `reminder`, `breaker`, `process-crash`), `storyKey?`, `projectKey?`, `part?` (the number of the part, left out for the whole story), `title`, `action` (what to do), `where` (path or URL), `report?`, `recipients: TrackerUser[]`.

### 3.3 Manifest and module provider

```json
"railhand": {
  "kind": "module",                     // module | prompt-pack | best-practices-pack | content-pack
  "id": "markdown",
  "coreApi": 1,
  "modes": ["local"],
  "configKeys": ["markdown"],
  "provides": {
    "adapters": [{ "port": "IssueTracker", "id": "markdown" }],
    "prompts": [], "roles": [], "skills": [], "reviewChecks": [], "commands": []
  },
  "replaces": []                        // for example "prompt:write-spec", "role:quality-engineer", "skill:code-smells"
}
```

`reviewChecks[]`: `id`, `description`, `prompt`, `role`, `appliesTo` (globs, default `["**/*"]`).

```ts
interface ModuleProvider<C> {
  id: string;
  configSchema: z.ZodType<C>;                               // the blocks of configKeys, strict
  create(config: C, ctx: ModuleContext): Promise<ModuleInstance>; // adapters by port, commands
  check(instance: ModuleInstance): Promise<CheckResult>;    // no writes, for example read the current user
}
```

`create` gets one object with one key per entry of `configKeys` (for example `{ claudeCode: {...} }`), checked by `configSchema`. A missing block gives the default of the schema (D-34).

### 3.4 Module context

`ModuleContext`: `mode`, `logger` (JSON logger with masking), `http.json(url, init)`, `http.text(url, init)` and `http.request(url, init): Promise<Response>` for binary uploads and downloads (all three: `fetch` with a timeout of 30 s that `init.timeoutMs` replaces, and at most 3 retries of `transient` errors with backoff and `Retry-After`. A wait time over 60 s is not waited for. `init.retries` replaces the 3, and `0` means no retry, for a POST that is not idempotent. A call that the caller aborted is not retried. They throw `OrchError`, and `json` throws kind `permanent` for an answer that is not JSON, see AC-812.2), `secrets.get(name)` (environment variable or keychain entry), `mask(text)` (optional, the masking helper of FR-804, for a text that the module cuts, AC-804.5), `clock.now()` and `clock.sleep(ms, signal)`, `error(kind, message, details)` (creates an `OrchError`), `records.parseStoryRecord(json)` (FR-109), `isOrchError(value)` (type guard, the same as the export of core-api), `fs.writeFileAtomic(path, data, { mode? })` (the atomic write of FR-806 for text or bytes), `exec(command, args, options)` (FR-805), `paths` (`home`, `tmp`, `expand(path)` for `~`, `hideHome(text)`, AC-108.30), `dataDir` (private folder `<workDir>/modules/<id>/`), `localModel?` (the `LocalModelRef` of the config block `localModel`, set only for the module that `modules.agent` names, section 3.12).

`bestPracticesPackDir?(packageName)` gives the folder of a loaded plugin of kind `best-practices-pack`, also one of `plugins.dir`, and `undefined` for every other name (AC-1401.8, D-161). It is optional, so `coreApi` stays 1.

The `options` of `exec` have `cwd`, `env`, `input`, `timeoutMs`, `stallMs` (stop the program after that many milliseconds without output), `stallPaused?` (while it returns true the stall time does not count, AC-805.5), `signal` and `onLine`. The result has `exitCode`, `stdout`, `stderr`, `timedOut` and `stalled`. WHEN a module gives no `env`, the context gives the program a short allowlist (AC-812.4), never the whole environment of the orchestrator.

A module never needs a runtime import of `core-api`. It imports `core-api` with `import type` only and creates errors with `ctx.error` at run time. A module uses `ctx.isOrchError` and `ctx.fs.writeFileAtomic`, so it needs no copy of them (D-36, D-46).

### 3.5 Output schemas

| ID | Main fields |
|---|---|
| `requirements-review` | `kind` (`feature`, `bug`, `review`), `pullRequestUrl?`, `targetRepository?`, `relatedRepositories[]`, `requirements[]` (`id` like `REQ-001`, `text`, `acceptanceCriteria[]`), `dorChecks[]` (`id`, `passed`, `note`), `questions[]` (`id`, `title`, `context`, `options[]`, `recommended`), `glossaryConflicts[]` |
| `spec` | `index` (Markdown), `parts[]` (`number`, `title`, `slug` (pattern `^[a-z0-9][a-z0-9-]{0,62}$`, D-41), `delivers`, `content`, `requirementIds[]`, `acceptanceCriteriaIds[]`, `testCaseIds[]`, `dependsOn[]`), `assumptions[]` (`id`, `text`, `default`), `questions[]` |
| `findings` | `findings[]` (`id`, `severity`, `ruleId`, `location?` (`path`, `line?`), `quote`, `text`, `fix`), `summary` |
| `plan` | `plan` (Markdown), `tasks[]` (`id`, `title`, `requirementIds[]`, `testCaseIds[]`, `touches[]`, `dependsOn[]`) |
| `agent-result` | `summary`, `changedFiles[]`, `notes[]`, `planProblem?` (`reason`, `missing[]`) |
| `pr-description` | `title`, `body` |
| `pr-comment` | `action` (`fix`, `reply`), `reply`, `needsHuman?` (boolean, true when a rule forbids the request or a person must decide, D-100) |
| `lead-decision` | `action` (`retry`, `retry-with-hint`, `replan`, `wait`, `block`), `reason`, `hint?` (at most 2000 characters), `waitUntil?`, `report` |
| `repo-knowledge` | `profile`, `standards`, `limitations`, `glossary` (full Markdown of each file), `differences[]` |
| `knowledge-refresh` | `changed`, `content?`, `changeLogLine?` |
| `best-practices-update` | `changed`, `files[]` (`path`, `content`), `changeLogLine?` |

The package also exports `PART_SLUG_PATTERN` and `isPartSlug(slug)` for the `slug` of a part of the `spec` schema (D-41).

### 3.6 Coverage model

`CoverageModel`: `files[]` with `path` (as in the report, `/` separators, for example `com/example/Foo.kt`), `coveredLines[]`, `missedLines[]`, `methods[]` (`name`, `firstLine`, `lastLine`, `lineCoverage` from 0 to 1, `complexity?`). The engine maps `path` to a repository file by the longest path suffix match.

### 3.7 Control API

```ts
interface ControlApi {
  listStories(filter: { owner?: string; attention?: boolean }): Promise<StorySummary[]>;
  queue(): Promise<QueueEntry[]>;                       // position, unit, reason
  listFailures(filter: { open?: boolean; story?: string; sinceHours?: number }): Promise<FailureRecord[]>; // at most 200
  getFailure(id: string): Promise<FailureDetails | undefined>;
  status(): Promise<ProcessStatus>;                     // start, uptime, last crash, kill switch, breakers, module checks, last polls
  addIssue(input: string, user: AuthUser): Promise<AddIssueResult>; // key, URL, story file path, or PR URL
  act(key: string, action: 'check' | 'cancel' | 'resume', user: AuthUser): Promise<void>;
  setKillSwitch(on: boolean, user: AuthUser): Promise<void>;
  currentTrackerUser(user: AuthUser): Promise<TrackerUser | undefined>;
  settings?: SettingsControl;                           // module settings (section 3.11), missing in a core without them
}
```

`ProcessStatus` has the optional field `setupMode?: boolean`, true while `railhand serve --setup` runs (FR-815).

All text in answers of the control API is already masked (FR-804). The `web-ui` module adds its own CSRF token to its `/api/status` answer.

### 3.8 Persisted records

`StoryRecord`: `schemaVersion`, `revision`, `key`, `kind`, `state`, `stateBefore?`, `owner`, `priority` (1 to 5), `repository?`, `pullRequestUrl?`, `counters` (`refinementRounds`, `specFixRounds`, `adviceCalls`, `restarts` per unit, `transientRetries` per unit family: the unit ID without the round, default `{}`, see D-45), `costUsd?`, `expected` (status and own labels, principle 10), `knowledgeVersions` (file to `updated`), `handled` (comment IDs, file hashes, `fileMtimes?` with the modification time of each person file), `due[]` (unit, time), `lastFailure?`, `decisions[]` (last 20), `history[]` (time, from, to, reason), `parts[]`.
`PartRecord`: `number`, `title`, `slug`, `subTaskKey?`, `state`, `stateBefore?`, `specHash`, `planVersion`, `branch?`, `pr?` (`number`, `url`), `dependsOn[]`, `counters` (`gateRounds`, `ciRounds`, `botRounds`, `rebaseRounds`, `replans`), `findingFingerprints[]`, `handledThreadIds[]`, `expected?` (the sub-task status after the last write), `removed?` (true for a part that a changed spec removed, such a part does not count).

### 3.9 File layout

| File | New | Content |
|---|---|---|
| `src/index.ts` | new | Re-exports only |
| `src/domain.ts` | new | Section 3.1 |
| `src/ports/*.ts` | new | One file per port group |
| `src/manifest.ts`, `src/module.ts`, `src/context.ts` | new | Sections 3.3, 3.4 |
| `src/strict.ts` | new | Reports each unknown key with its path |
| `src/schemas/*.ts` | new | One file per output schema, `index.ts` with `outputSchemas` |
| `src/errors.ts`, `src/coverage.ts`, `src/control.ts`, `src/records.ts` | new | Sections 3.6 to 3.8, FR-105 |
| `src/settings.ts` | new (T-46) | Section 3.11, FR-110. `src/module.ts`, `src/control.ts` and `src/index.ts` get added lines only |
| `src/local-model.ts` | new (T-53) | Section 3.12, FR-111. `src/ports/agent.ts`, `src/context.ts` and `src/index.ts` get added lines only |
| `src/ports/agent.ts` | changed (T-63) | FR-112. The type `AgentUsage` and the field `AgentRunOutcome.usage` are added lines only |
| `scripts/write-schemas.ts` | new | Writes `schemas/*.schema.json` |
| `scripts/schema-files.ts` | new | Renders the JSON Schemas and finds drift |
| `schemas/*.schema.json` | new, generated, committed | FR-104 |
| `test/*.test.ts` | new | Section 4 |

### 3.10 Test seams

`ManifestSchema.safeParse`, `ModuleProviderSchema.safeParse`, `outputSchemas[id].safeParse`, `errorFromHttp(status, headers, now)`, `errorMessage(error)`, `errorCode(error)`, `parseStoryRecord(json)`, `parseSettingsView(value, actionIds)`, `SettingsDraftSchema.safeParse`, `ConfigChangeSchema.safeParse`, `LOCAL_MODEL_APIS`. No test doubles needed.

### 3.11 Module settings (M5.1)

A module can give sections of the page "Settings". A section describes its form as data, and the core and the web page show it. A module never gives HTML, JavaScript, CSS or a URL (D-77). The engine does the routing, the checks and the YAML (FR-214 to FR-216 of [config-and-plugins](core-engine/config-and-plugins.md)).

```ts
export const SETTINGS_FORMAT = 1;

type SettingsEffect = { kind: 'none' } | { kind: 'reads-external'; label: string };   // label, for example "Reads Jira"
interface SettingsActionDecl { id: string; label: string; effect: SettingsEffect; discardsDraft: boolean }
interface SettingsOption { value: string; label: string }   // the editor never reads meaning from a label
interface SettingsMessage { level: 'info' | 'warning' | 'error'; text: string; fieldId?: string }

interface FieldBase { id: string; label: string; help?: string; readOnly?: boolean; refresh?: string } // refresh: a declared action ID
type SettingsElement =
  | { type: 'group'; id: string; title: string; description?: string; children: SettingsElement[] }
  | (FieldBase & { type: 'text'; value: string; maxLength?: number })
  | (FieldBase & { type: 'number'; value: number; min?: number; max?: number; integer?: boolean })
  | (FieldBase & { type: 'toggle'; value: boolean })
  | (FieldBase & { type: 'select'; value: string; options: SettingsOption[] })
  | (FieldBase & { type: 'multiselect'; value: string[]; options: SettingsOption[] })
  | (FieldBase & { type: 'mapping'; keyLabel: string; valueLabel: string; options: SettingsOption[];
      rows: SettingsMappingRow[]; value: Record<string, string> })            // row key to the chosen option value
  | (FieldBase & { type: 'rows'; columns: SettingsColumn[]; value: SettingsRow[]; maxRows: number })
  | { type: 'info'; id: string; level: 'info' | 'warning' | 'error'; text: string }
  | { type: 'action'; id: string; action: string };                         // a button that runs a declared action
interface SettingsMappingRow { key: string; label: string; effective?: string; source?: string; note?: string; extraOptions?: SettingsOption[] }
interface SettingsColumn { id: string; label: string; kind: 'text' | 'number' | 'toggle' | 'select'; options?: SettingsOption[] }
type SettingsRow = Record<string, string | number | boolean>;
type SettingsValue = string | number | boolean | string[] | Record<string, string> | SettingsRow[];
type SettingsDraft = Record<string, SettingsValue>;                          // element ID to value
interface SettingsView { format: 1; sectionId: string; elements: SettingsElement[]; messages: SettingsMessage[] }

type SettingsSource = { kind: 'default' } | { kind: 'argument' } | { kind: 'file' | 'preset' | 'env'; name: string }; // name: file path or variable name
interface SettingsInput {
  draft?: SettingsDraft;                                   // missing in open
  config: Readonly<Record<string, unknown>>;               // a copy of the blocks of configKeys of the module, as create gets them (D-34)
  sourceOf(path: readonly string[]): SettingsSource;
}
interface ConfigChange { path: string[]; value?: unknown }    // replaces the block at path. Without value: removes it
interface SettingsChanges { changes: ConfigChange[]; messages: SettingsMessage[] } // a message with level error stops Generate

interface SettingsProvider {
  readonly id: string;                       // "<module id>.<name>", for example "atlassian.jira-workflow"
  readonly title: string;
  readonly description?: string;
  readonly configPaths: readonly string[];   // dotted patterns, "*" is exactly one segment, for example "jira.projects.*.workflow"
  readonly actions: readonly SettingsActionDecl[];
  readonly changesEffect: SettingsEffect;    // what changes() does outside, for example it reads Jira to check
  open(input: SettingsInput, signal: AbortSignal): Promise<SettingsView>;
  run(actionId: string, input: SettingsInput, signal: AbortSignal): Promise<SettingsView>;
  changes(input: SettingsInput, signal: AbortSignal): Promise<SettingsChanges>;
}
```

`ModuleInstance` gets `settings?: SettingsProvider[]`. The control API part:

```ts
interface SettingsSectionInfo { id: string; moduleId: string; title: string; description?: string; actions: SettingsActionDecl[]; changesEffect: SettingsEffect }
type SettingsErrorCode = 'unknown-section' | 'unknown-action' | 'invalid-draft' | 'provider-failed' | 'provider-timeout'
  | 'invalid-view' | 'foreign-key' | 'config-invalid' | 'save-unavailable' | 'conflict' | 'write-failed';
interface SettingsError { code: SettingsErrorCode; message: string }
interface SettingsTarget { file: string; exists: boolean; otherFiles: string[]; fileHash?: string; save: { available: boolean; reason?: string } }
type SettingsViewResult = { ok: true; view: SettingsView; target: SettingsTarget } | { ok: false; error: SettingsError };
type SettingsPlacement =
  | { kind: 'replace'; firstLine: number; lastLine: number }
  | { kind: 'add-under'; parentPath: string; line: number }
  | { kind: 'add-top-level' }
  | { kind: 'new-file' };
interface GeneratedBlock { path: string; action: 'replace' | 'remove'; yaml: string; placement: SettingsPlacement; instruction: string; warnings: string[] }
type GenerateResult =
  | { ok: true; blocks: GeneratedBlock[]; messages: SettingsMessage[]; target: SettingsTarget; note: string }
  | { ok: false; messages: SettingsMessage[]; error?: SettingsError };
type SaveResult = { ok: true; file: string; note: string } | { ok: false; messages: SettingsMessage[]; error: SettingsError };
interface SettingsControl {
  list(user: AuthUser): Promise<SettingsSectionInfo[]>;
  open(sectionId: string, user: AuthUser): Promise<SettingsViewResult>;
  run(sectionId: string, actionId: string, draft: SettingsDraft, user: AuthUser): Promise<SettingsViewResult>;
  generate(sectionId: string, draft: SettingsDraft, user: AuthUser): Promise<GenerateResult>;
  save?(sectionId: string, draft: SettingsDraft, fileHash: string, user: AuthUser): Promise<SaveResult>; // from T-51
}
```

Rules of the format:
- The values of a view are the new draft. A provider keeps the changes of the person when it builds a new view, and the page keeps no logic of its own (D-77).
- A dependency between fields is only `refresh: <action ID>`. When the field changes, the page runs that action with the draft and shows the new view.
- Limits: at most 500 elements in a view, 2000 options in one option list (the `options` of an element or of a column, or the `extraOptions` of one row), 200 rows in a `rows` element, 2000 characters in one text, 100 characters in an ID. The core also limits the JSON of a view to 256 KB and of a draft to 64 KB (FR-214).
- IDs of elements and actions match `^[A-Za-z0-9@:_.-]{1,100}$`. An option value has 1 to 100 characters and no control character, so it can hold a space, for example `@text:Code Review` (T-50, decided by the owner). Option values that start with `@` are special values of the provider, for example `@inherit`. The editor does not know them.

### 3.12 Local models (M7)

The core resolves a local inference server from the config block `localModel` ([config-and-plugins](core-engine/config-and-plugins.md) FR-217 to FR-219) and gives the result to the agent module in each run of a local role (D-89, D-93, D-101).

```ts
export type LocalModelProvider = 'splash' | 'openai-compatible' | 'anthropic-compatible';
export type LocalModelApi = 'anthropic-messages' | 'openai-completions';
export const LOCAL_MODEL_APIS: Readonly<Record<LocalModelProvider, readonly LocalModelApi[]>> = {
  splash: ['anthropic-messages', 'openai-completions'],
  'openai-compatible': ['openai-completions'],
  'anthropic-compatible': ['anthropic-messages'],
};
export interface LocalModelRef {
  provider: LocalModelProvider;
  baseUrl: string;            // no trailing slash and no /v1, for example http://127.0.0.1:8000
  roles?: readonly string[];  // mixed mode (D-101): only these roles use the local server. Without it every role does (D-93)
}
export interface LocalModelTarget extends LocalModelRef {
  contextWindow: number;
  maxOutputTokens: number;
  inputModalities: readonly ('text' | 'image')[];
  laterSystem: boolean;                                // the server keeps a later system message in place
  apiKeyEnv?: string;                                  // the name of the variable with the key of the server, never a value
}
// AgentCapabilities: localModelApis?: readonly LocalModelApi[];  the API that the module can use with a local server
// AgentRunInput:     localModel?: LocalModelTarget;              set for each run of a local role (every run without localModel.roles). AgentRunInput.model is then always set
// ModuleContext:     localModel?: LocalModelRef;                 only in the context of the module that `modules.agent` names
```

The model of a run is `AgentRunInput.model`. `LocalModelTarget` has no model, because each role can have its own served model (D-95).

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-101 | AC-101.1, AC-101.3 | the zod enums, and repository texts such as `public:yourcompany/demo-service`, `demo-service` and `gh:acme/..` | each union value is parsed, and the texts are read | all parse, `'UNKNOWN'` fails, and only the first text is a repository |
| TC-102 | AC-103.1, AC-103.2, AC-103.4 | a `content-pack` manifest with `reviewChecks` and `replaces`, a `module` without `id` and `modes`, `coreApi` 0, and a name in `provides.prompts` that is a path | parsed, then parsed again with an extra key `foo` | first passes, second fails with path `foo`, and each other case fails with the path of the wrong key |
| TC-103 | AC-103.3 | an object without `check` | `ModuleProviderSchema.safeParse` | fails with path `check` |
| TC-104 | AC-104.1 to AC-104.3 | a committed schema file changed by one character | `node --test` | `schemas-drift` fails and names the file |
| TC-105 | AC-104.4 | a `findings` result with `ruleId: ""` | parsed | fails with path `findings.0.ruleId` |
| TC-106 | AC-105.1, AC-105.2, AC-105.4, AC-105.5 | statuses 408, 429, 503, 401, 422 and 302, an `Error` with the code `ENOENT`, a plain object with a `code`, `null`, and a copy of an `OrchError` | `errorFromHttp`, `errorMessage`, `errorCode`, `isOrchError` | kinds `transient`, `transient`, `transient`, `permanent`, `permanent`, `unknown`. `errorCode` gives `ENOENT` for the first value and `undefined` for the others. `isOrchError` is true for the copy |
| TC-107 | AC-105.2, AC-105.3 | `Retry-After: 7`, an HTTP date 30 s after `now`, and `x-ratelimit-remaining: 0` with a reset 45 s after `now` | `errorFromHttp(429 or 403, headers, now)` | `retryAfterMs` 7000, 30000 and 45000 |
| TC-108 | AC-109.1, AC-109.2, AC-109.3 | records with `schemaVersion` 1 and 2, a record without `counters.transientRetries`, a record with `{ "TASK-0001:analyze-requirements": 3 }` and a negative count | `parseStoryRecord` | 1 passes, 2 returns an `OrchError` of kind `permanent`, the record without the field gets `{}`, the count 3 is kept, the negative count is rejected |
| TC-109 | AC-101.2, AC-102.1, AC-106.1, AC-107.1, AC-108.1 | `test/types.test.ts` with type-level checks | `tsc --noEmit` | compiles, and a `switch` over `StoryState` without one case fails to compile (checked with a `// @ts-expect-error` line) |
| TC-110 | AC-110.2 | a view with one element of each of the ten types, a `group` with a nested `group`, `refresh: load` and an `action` element for `load`, and `actionIds` `[load]` | `parseSettingsView` | `ok: true`, and the view is equal to the input |
| TC-111 | AC-110.2 | the view of TC-110 changed once for each case: `format: 2`, an extra key `html`, type `script`, two elements with the ID `a`, `refresh: other`, a `mapping` value for the key `NOPE`, 2001 options, a text of 2001 characters | `parseSettingsView` | `ok: false` for each case, and the issue names the path, for example `elements.0.html` |
| TC-112 | AC-110.3 | drafts with each allowed value type, a draft with a nested map `{ a: { b: { c: 1 } } }`, changes with the paths `[jira, workflow]`, `[]`, 9 segments and `[jira, "a.b"]` | `SettingsDraftSchema.safeParse`, `ConfigChangeSchema.safeParse` | the allowed drafts and `[jira, workflow]` pass, the other cases fail |
| TC-113 | AC-110.1 | `test/types.test.ts`: a `ModuleInstance` without `settings`, a `ControlApi` object without `settings`, and a `SettingsProvider` object with all members | `tsc --noEmit` | compiles, and a provider without `changes` fails to compile (checked with a `// @ts-expect-error` line) |
| TC-114 | AC-111.1 to AC-111.3 | `test/types.test.ts`: an `AgentRunner` and a `ModuleContext` without the new fields, capabilities with `localModelApis: ['openai-completions']`, an input with `localModel`, and `test/local-model.test.ts` | `tsc --noEmit` and `node --test` | compiles, `LOCAL_MODEL_APIS.splash` equals `['anthropic-messages', 'openai-completions']`, `LOCAL_MODEL_APIS['openai-compatible']` equals `['openai-completions']`, and a `LocalModelTarget` without `baseUrl` fails to compile (checked with a `// @ts-expect-error` line) |
| TC-115 | AC-112.1, AC-112.2 | `test/types.test.ts`: an outcome without `usage`, an `AgentUsage` with only `inputTokens` and `outputTokens`, one with the two cache numbers, an outcome with `usage`, and (with `@ts-expect-error`) a usage without `outputTokens` and a cache number that is explicitly `undefined` | `tsc --noEmit` | compiles, the outcome without `usage` has no `usage` key, and the two bad forms do not compile |
| TC-1842 | AC-108.30 | home folders of macOS, Linux and Windows, with a trailing separator, other letter case, both separators, doubled backslashes, `file:` and web URLs, folders with a longer name, and `/` | `hideHome` | the home folder is `~`, and each other path, URL and the root case are unchanged |

## 5. Traceability

| FR | AC | TC | Task |
|---|---|---|---|
| FR-101 | AC-101.1 to AC-101.3 | TC-101, TC-109 | T-01 |
| FR-102 | AC-102.1 | TC-109 | T-01 |
| FR-103 | AC-103.1 to AC-103.4 | TC-102, TC-103 | T-01 |
| FR-104 | AC-104.1 to AC-104.4 | TC-104, TC-105 | T-01 |
| FR-105 | AC-105.1 to AC-105.5 | TC-106, TC-107 | T-01 |
| FR-106 | AC-106.1 | TC-109 | T-01 |
| FR-107 | AC-107.1 | TC-109 | T-01 |
| FR-108 | AC-108.1, AC-108.30 | TC-109, TC-1842 | T-01 |
| FR-109 | AC-109.1, AC-109.2, AC-109.3 | TC-108 | T-01 |
| FR-110 | AC-110.1 to AC-110.3 | TC-110 to TC-113 | T-46 |
| FR-111 | AC-111.1 to AC-111.3 | TC-114 (T-53), TC-260 | T-53 |
| FR-112 | AC-112.1, AC-112.2 | TC-115, TC-1335, TC-1336 | T-63 |
