# @railhand/core-api

The stable contract of `railhand`: shared types, ports (interfaces), schemas, error kinds and the control API.

## Why this package exists

`railhand` is built from a core and many plugins (modules), such as a tracker, a code host or an agent. They must agree on the same data and the same interfaces. This package holds that agreement and nothing else. It is separate so that a module can use the contract without the engine, and so that a change of the contract is easy to see and review. Module authors and the engine developers need it.

## What it does

- Defines the shared types, such as story states, severities, error kinds and repository references.
- Defines the ports: the interfaces that a module implements, for example `IssueTracker`, `CodeHost` and `AgentRunner`.
- Defines the module manifest and the module interface, so the plugin loader can check a plugin.
- Defines one `zod` schema for each result file that an agent writes, and writes them as JSON Schema files in `schemas/`.
- Gives the error type `OrchError`, the story and part record schemas, the control API types and the module context types.
- Contains almost no logic. There are only schemas, type guards and a few small pure helpers.

## Install

You do not install this package alone to run `railhand`. It is part of the `railhand` distribution: [`@railhand/cli`](../cli/README.md) lists it in `dependencies`.

A module author adds it to their own plugin project as a dev dependency and imports only types from it:

```bash
npm install --save-dev @railhand/core-api
```

The package is on the npm registry, and the first release is `0.1.0`. The package has no `railhand` field, so the plugin loader never treats it as a plugin.

To work on this repository you need Node.js 24.12 or newer and npm 11.10 or newer:

```bash
export PATH=/opt/homebrew/bin:$PATH   # only when your default Node.js is older than 24.12
npm ci --ignore-scripts
```

## Configure

This package needs no config. It is a library, not a module, so it has no config block and no config keys. See [Configuration](#configuration) below.

## Make changes

Layout of `packages/core-api`:

- `src/index.ts` re-exports only
- `src/domain.ts`, `src/ports/*.ts`, `src/manifest.ts`, `src/module.ts`, `src/context.ts`, `src/strict.ts`
- `src/schemas/*.ts` one file per output schema, `src/schemas/index.ts` has the map `outputSchemas`
- `src/errors.ts`, `src/coverage.ts`, `src/control.ts`, `src/records.ts`, `src/local-model.ts`
- `scripts/write-schemas.ts` writes `schemas/*.schema.json` (generated and committed)
- `test/*.test.ts` and the helpers `test/builders.ts` and `test/temp.ts`

Write the test first. Start the test name with its test case ID, watch it fail, then write the code. Read the rules in [AGENTS.md](AGENTS.md) before you start. A breaking change of a port, of the plugin interface or of an output schema needs a new major version, so ask Kiryl first.

To add an output schema (the result file of a new agent task):

1. Write a failing test in `test/schemas.test.ts` for a valid and an invalid result.
2. Add `src/schemas/<id>.ts` with a `z.strictObject` schema, export it in `src/schemas/index.ts` and add it to `outputSchemas` under the ID.
3. Run `npm run build -w @railhand/core-api`. It writes `schemas/<id>.schema.json`. Commit the new file, because the test `schemas-drift` compares it.

## Check and build

```bash
npm run typecheck -w @railhand/core-api
npx eslint packages/core-api
npm test -w @railhand/core-api
npm run build -w @railhand/core-api
```

Run one test file:

```bash
node --test --conditions=source packages/core-api/test/schemas.test.ts
```

The build first writes the JSON Schema files and then compiles `src/` to `dist/`.

## Documentation

The pages of `docs/` explain the contract for a developer who writes a module or a company plugin. Start with the overview.

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the package holds, who uses it, the domain types and the control API |
| [docs/ports.md](docs/ports.md) | All 13 ports with their purpose, methods and implementers |
| [docs/manifest-and-provider.md](docs/manifest-and-provider.md) | The manifest, the provider, the loader checks and the module settings |
| [docs/module-context.md](docs/module-context.md) | What a module may use from the core: HTTP, secrets, clock, programs and files |
| [docs/errors-and-schemas.md](docs/errors-and-schemas.md) | Error kinds, `errorFromHttp`, all output schemas and the record schemas |

## Package facts

| Field | Value |
|---|---|
| Kind | Library. |
| Milestone | M1 |
| License | Apache 2.0 |
| Spec | [core-api.md](../../docs/spec/packages/core-api.md) |

It depends only on `zod`. The engine, the modules and the packs depend on it.

## What it exports

| Area | Names |
|---|---|
| Domain (FR-101) | `StoryKind`, `StoryState`, `PartState`, `Severity`, `GateId`, `GateStatus`, `ErrorKind`, `RunMode` with a `...Schema` each and a `STORY_STATES` style list. `RepoRef`, `TrackerUser`, `assertNever`, `formatRepoRef`, `parseRepoRef` |
| Ports (FR-102) | `IssueTracker`, `StateStore`, `DocsStore`, `CodeHost`, `RepoLocator`, `AgentRunner`, `Notifier`, `WebUi`, `AuthProvider`, `PromptStore`, `BestPracticesProvider`, `CoverageReader`, `LeadAdvisor` (interfaces only, no implementation) |
| Module (FR-103) | `ManifestSchema`, `ModuleProviderSchema`, `ModuleProvider`, `ModuleInstance`, `AdapterInstance`, `ModuleCommand`, `CheckResult`, `PORT_NAMES` |
| Output schemas (FR-104) | One schema per ID and the map `outputSchemas`, for example `FindingsSchema`, `SpecSchema`, `LeadDecisionSchema` |
| Errors (FR-105) | `OrchError`, `isOrchError`, `errorFromHttp`, `errorMessage`, `errorCode` |
| Coverage (FR-106) | `CoverageModelSchema`, `CoverageModel`, `CoverageReader` |
| Control API (FR-107) | `ControlApi` and its types |
| Module context (FR-108) | `ModuleContext` and its parts (`ModuleHttp`, `Clock`, `ExecOptions` and others) |
| Local models (FR-111) | `LOCAL_MODEL_APIS`, `LocalModelProvider`, `LocalModelApi`, `LocalModelRef`, `LocalModelTarget` |
| Module settings (FR-110) | `SETTINGS_FORMAT`, `parseSettingsView`, `SettingsDraftSchema`, `ConfigChangeSchema`, `SettingsProvider`, `SettingsView`, `SettingsElement` (ten element types), `SettingsControl` and the other types of section 3.11 |
| Records (FR-109) | `StoryRecordSchema`, `PartRecordSchema`, `parseStoryRecord`, `RECORD_SCHEMA_VERSION` |

## Configuration

This package has no config block and no config keys. It is a library, not a module, so its `package.json` has no `railhand` field and the plugin loader does not load it.

## Credentials

None. The package reads no secret and calls no system.

## `doctor`

`railhand doctor` prints the `zod` version of each plugin. The plugin loader compares its major version with the `zod` version of this package (FR-208). The package has no `check()` of its own.

## Limits per system

None. Fixed limits in the schemas: a `lead-decision` hint has at most 2000 characters, a `priority` is 1 to 5, a `schemaVersion` of a record is 1.

## Troubleshooting

- The test `schemas-drift` fails and names a file: an output schema changed and `schemas/<id>.schema.json` was not made again. Run `npm run build -w @railhand/core-api` and commit the changed files.
- `parseStoryRecord` returns an error about `schemaVersion`: the record was written by a newer version of `railhand`. Update `railhand`. Older code never changes a newer record.
- A manifest error such as `provides.reviewChecks.0.baz`: the path names the unknown or wrong key in the `railhand` field of the plugin `package.json`.

## Minimal example

```ts
import { errorFromHttp, outputSchemas, parseStoryRecord } from '@railhand/core-api';

// Check the result file of an agent run.
const result = outputSchemas.findings.safeParse(JSON.parse(text));

// Make an error from an HTTP answer. A 429 with Retry-After: 7 gives retryAfterMs 7000.
const error = errorFromHttp(response.status, response.headers, new Date());

// Read a saved story record. The result is an Error when the record is not valid.
const record = parseStoryRecord(JSON.parse(json));
if (record instanceof Error) throw record;
```

## Chosen details

The spec leaves these details open. Each one was chosen as the simplest solution that changes no contract, test or gate.

**Slug of a spec part.** `SpecPartSchema.slug` must match `^[a-z0-9][a-z0-9-]{0,62}$` (`PART_SLUG_PATTERN`, `isPartSlug`). The slug is part of a file name and of a branch name and comes from an agent result, so a path or a separator is refused when the result is checked. This tightens an output schema (the JSON Schema file `schemas/spec.schema.json` has the pattern). `PartRecordSchema.slug` stays a plain string, so old records still load. `parseRepoRef` returns `undefined` for `.` and `..` as owner or name.

**Tokens of a run (FR-112).** `AgentRunOutcome.usage?: AgentUsage` has `inputTokens`, `outputTokens`, `cacheReadTokens?` and `cacheWriteTokens?`. It is optional, so a module that reports no tokens still compiles. A module leaves it out when the CLI gave no numbers, and never writes 0 for an unknown value.

**Types that the spec names but does not spell out.** They are in `src/ports/*.ts`, `src/control.ts` and `src/records.ts`, from the fields that the other package notes use.

| Area | Types |
|---|---|
| Tracker | `StartRequest`, `Issue`, `IssueComment`, `IssueLink`, `IssueAttachment`, `Signal`, `SignalKind`, `TrackerMessage`, `QuestionRound`, `RoundAnswer`, `RoundAnswers`, `SubTaskInput`, `SubTaskRef`, `Attachment`, `ExpectedStatus` |
| State and docs | `SpecFiles`, `SpecFilePart`, `SpecLinks`, `SpecReview`, `SpecComment`, `SpecDecision` |
| Code host | `RepoInfo`, `PullRequestInput`, `PullRequest`, `PullRequestDetails`, `PrFile`, `PrCommit`, `Review`, `CheckRun`, `ReviewThread`, `ThreadComment`, `ReviewInput`, `ReviewComment`, `CodeSearchHit`, `RepoHints`, `LocatedRepo` |
| Agent | `AgentCapabilities`, `AgentUnit`, `AgentRunInput`, `AgentRunOutcome`, `ToolProfile`, `Notification`, `Incident` |
| Platform | `AuthRequest`, `AuthStep`, `AuthUser`, `Prompt`, `Role`, `Skill`, `LibraryFileRef` |
| Control API | `StorySummary`, `PartSummary`, `QueueEntry`, `FailureRecord`, `FailureDetails`, `FailureEvent`, `ProcessStatus`, `AddIssueResult` |
| Records | `StoryRecord`, `PartRecord`, `DecisionRecord`, `LastFailure`, `HistoryEntry` |

**Optional additions to the spec contract.**

- `OrchError` is made with `new OrchError(kind, message, { system?, retryAfterMs?, httpStatus?, details?, cause? })`. `system` is `unknown` when not given. `isOrchError` also accepts an error from another copy of this package.
- `errorFromHttp` has an optional fourth argument `{ system?, message?, details? }`. The system is `http` and the message is `HTTP <status>` by default. A `403` that has a wait time from `Retry-After` or from the rate limit headers is `transient`, because the `github` module needs it (AC-1209.2). Without a wait time a `403` is `permanent`. When both headers exist, `Retry-After` wins.
- `parseStoryRecord` returns the record or an `OrchError`. It does not throw. A caller checks `result instanceof Error`, so a module needs no runtime import of this package. For the same reason a module uses `ctx.error` to make an error and `ctx.isOrchError` to test one.
- Signal kind `pause` was added to the seven kinds of the spec. The `atlassian` module needs it for the status `BLOCKED` set by a person (AC-1804.1).
- `ExpectedStatus` is `{ status, labels? }`. `PartRecord` has the optional fields `expected` (the status of the sub-task) and `removed` (a part that a changed spec removed). `StoryRecord.handled` has the optional field `fileMtimes` for the change detection of person files.
- `StoryRecord.decisions` entries are `DecisionRecord` (time, unit, rule, action, reason, optional hint, waitUntil and applied). `StoryRecord.counters.transientRetries` is a map from unit family to the number of transient retries (default `{}`, so records from before this field still parse with `schemaVersion: 1`). `lastFailure` is `LastFailure` (unit, step, kind, fingerprint, time). A `history` entry has no `from` in the first entry.
- `ModuleInstance` is `{ adapters: AdapterInstance[], commands? }`. An `AdapterInstance` is `{ port, id, adapter }` and the type of `adapter` follows `port`. A module can return many adapters of one port (the `github` module makes one `CodeHost` for each `codeHosts[]` entry).
- Module settings (FR-110, M5.1) are in `src/settings.ts`. `ModuleInstance.settings`, `ControlApi.settings` and `ProcessStatus.setupMode` are optional, so the major version stays 1. `parseSettingsView(value, actionIds)` gives `{ ok: true, view }` or `{ ok: false, issues }`, and each issue is `{ path, message }` with the path as dotted text, for example `elements.0.html`. Each unknown key is its own issue with the path of the key. The element variants have the names `SettingsGroup`, `SettingsTextField`, `SettingsNumberField`, `SettingsToggleField`, `SettingsSelectField`, `SettingsMultiselectField`, `SettingsMappingField`, `SettingsRowsField`, `SettingsInfo` and `SettingsActionButton`. Limits that the spec names: 500 elements, 2000 options, 200 rows, 2000 characters per text, IDs of 1 to 100 characters. The draft keys are element IDs, so they follow the ID pattern. The spec names no limit for the rows of a `mapping` or the columns of a `rows` element, so the core limit of 256 KB for a view applies (FR-214).
- `CheckResult` is `{ ok, message, warnings? }`. `ModuleCommand` is `{ name, description, run(args, io) }`.

**Manifest.**

- An unknown key is reported with its own path. `z.strictObject` of `zod` 4 reports it at the parent path, so `ManifestSchema` checks the keys first (`src/strict.ts`) and then parses the known keys.
- Only `kind` and `coreApi` are always required. A `module` also needs `id` and at least one entry in `modes`. The other fields have empty defaults, so a pack can have a very short manifest.
- `provides.prompts`, `roles`, `skills` and `commands` are lists of names (IDs). A prompt, role or skill name has only letters, digits, `.`, `_` and `-`, and starts with a letter or a digit, because it becomes a file or folder name. `provides.reviewChecks` are objects. `replaces` entries look like `prompt:<id>`, `role:<id>` or `skill:<name>`. `provides.adapters[].port` is one of `PORT_NAMES`.
- `ModuleProviderSchema` allows extra keys and checks `configSchema` by its `safeParse` method, so a `zod` schema of another copy of `zod` passes. The plugin loader checks the `zod` major version.

**Output schemas.**

- All output schemas are `z.strictObject`. `schemas/<id>.schema.json` is made with `z.toJSONSchema` (draft 2020-12) by `scripts/write-schemas.ts`. `npm run build` runs it first. The package `exports` also has `./schemas/*.json`.
- Requirement IDs match `REQ-<digits>`. In `spec`, `dependsOn` has part numbers. In `plan`, `dependsOn` has task IDs. In a question, `recommended` is the text of the recommended option. `waitUntil` is a UTC time with `Z`.
- Sub-types are exported for the engine: `Question`, `Requirement`, `DorCheck`, `SpecPart`, `Assumption`, `Finding`, `PlanTask`, `PlanProblem`, `BestPracticesFile`, `LeadDecisionAction`.

**Module context.** `secrets.get` returns a promise because a keychain call runs a process. It gives `undefined` for a missing or empty secret. `clock.sleep(ms, signal?)` has an optional signal. `exec` takes `{ cwd?, env?, input?, timeoutMs?, stallMs?, stallPaused?, signal?, onLine? }` and returns `{ exitCode, stdout, stderr, timedOut, stalled? }`. `http.*` takes the `fetch` options and an optional `timeoutMs`.

**Tests.** The lint rule `switch-exhaustiveness-check` does not allow a `switch` with a missing case, so the negative check of TC-109 uses an `if` chain that ends in `assertNever`. The exhaustive `switch` check is in the same file. `scripts/` is part of the type check and the lint run of the package (`tsconfig.json` includes it), but not of the build output.

**Module context and port additions (all optional or additive).**

- `ExecOptions.stallMs` stops the program and its process tree when it writes nothing to stdout or stderr for that many milliseconds. `ExecResult.stalled` is then `true`.
- `ExecOptions.stallPaused?()` is asked when the stall time ends. While it returns `true`, the program is not stopped and the stall time starts again. `timeoutMs` still applies.
- `AgentRunInput.onToolState?(running)` tells the engine if a tool of the agent runs now. While one runs, the stall time does not count. A module that cannot see tool calls in its output does not call it.
- `PrComment.needsHuman?` is `true` when a rule forbids the requested change or a person must decide before the work can continue (AC-313.2).
- `ModuleContext.mask?(text)` hides secrets as the log does. A module calls it before it cuts a text that can hold a secret (AC-804.5). It is optional, so the major version stays 1.
- `ModuleContext.isOrchError(value)` is the type guard `isOrchError`. `ModuleContext.fs.writeFileAtomic(path, data, { mode? })` is the atomic file write of the core (temp file, flush, rename, retry on Windows). `data` is text (written with LF) or bytes.
- `ModuleContext.paths.hideHome(text)` writes the home folder as `~`. A module calls it for a text that goes to another system, because a local path holds the account name of the computer. The export `hideHome(text, home)` is the same rule for the engine and for tests.
- `Notification.part?` is the number of the part that a notification is about, so a notifier can keep one item for each part (AC-314.49).
- `Issue.repository?` is the repository that the story names. The `markdown` tracker gives it, so a record that is made from the issue keeps it (AC-302.49).
- The `OrchError` of `ctx.http` for a 403 has the start of the answer text in `details.responseText`, masked. A module reads there a rate limit that only the text names (AC-812.49).
- `HttpInit.retries` is the number of retries of a `transient` HTTP error. The default is 3. `0` means no retry, for a POST that is not idempotent.
- `CodeHost.listReviews(repo, n)` gives the submitted reviews of a pull request with their bodies, so a caller can look for a hidden marker before it posts a review.
- `RepoLocator.readFile(located, path)` reads one text file of a located repository. It is safe by contract: a link or a special file is refused and the file must be inside the repository. It rejects when the file does not exist. `LocatedRepo.readFromRemote` is `true` when the folder is the checkout of the user and must not be read from disk.
- `errorMessage(error)` gives the message of an `Error` or the text of any other value. `errorCode(error)` gives the `code` string of a Node.js error, or `undefined`.
- `AgentRunInput.untrustedCheckout` is `true` when the checkout holds code of another person (a review request). A module must not load settings, rules or skills from the checkout. The field is optional and the engine sets it only when it is `true`. This is an addition, so the major version stays 1.