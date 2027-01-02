---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# core-testkit: Specification

| Field | Value |
|---|---|
| Package | `@railhand/core-testkit`, folder `packages/core-testkit` |
| Milestone | M1 (task T-02) |
| Depends on | `core-api`, `yaml`, `zod`. Dev dependency of every module, of `core-engine` and of `cli` |
| Index | [README](../README.md) |

## 1. Purpose

Contract tests that every adapter of a port must pass, and fakes for the engine tests and the end-to-end tests. A company module runs the same contract tests in its own CI.

## 2. Requirements

#### FR-901 Contract tests per port
- AC-901.1 THE package SHALL export one function per port, `describe<Port>Contract(name, factory)` (for example `describeIssueTrackerContract`), that registers `node:test` tests against a fresh adapter from the factory.
- AC-901.2 THE contracts SHALL check at least: idempotent writes (`postMessage` with the same marker twice gives one message, `upsertSubTask` twice gives one sub-task), `StateStore.save` then `load` returns an equal record, errors are `OrchError` with a valid `kind`, `CoverageReader.read` output passes `CoverageModelSchema`, and `AgentRunner` writes nothing outside `runDir` and `cwd` in a scripted run.
- AC-901.3 THE `ModuleProvider` contract SHALL check that the default export passes `ModuleProviderSchema`, the manifest passes `ManifestSchema`, `configSchema` rejects an unknown key, and the plugin's `zod` major equals the core one. It SHALL also check that the manifest ID equals the provider ID, and that a valid config (option `validConfig`) passes `configSchema`.
- AC-901.4 THE `CodeHost` contract SHALL check that a review made by `createReview` is in `listReviews` with its body, and that `parseRepositoryUrl` reads the web URL of a repository of the host (with and without `.git`) and refuses other text.
- AC-901.5 WHERE the option `knownName` is set, THE `RepoLocator` contract SHALL check that `readFile` refuses a path outside the repository and a file that does not exist, and (option `readable`) that it gives the text of a known file.
- AC-901.6 THE `AgentRunner` contract SHALL require that the scripted run ends with the status `completed`. Every other status, also `crashed`, SHALL fail the contract.
- AC-901.7 THE contracts SHALL also check: a second `postQuestions` of a round adds no comment, a second `setBlockedBy` adds no link, a closed sub-task is final, `attach` with the same name keeps one file, `CoverageReader.read` gives at least one file for its report and an `OrchError` for a missing report, and an `AgentRunner` run with an aborted signal does not end as `completed`. The `WebUi` contract checks only that `start` gives an `http` URL and that `stop` can be called.

#### FR-902 Fakes
- AC-902.1 THE package SHALL export in-memory fakes that pass their own port contract: `FakeIssueTracker`, `FakeStateStore`, `FakeDocsStore`, `FakeCodeHost` (with a local bare git repository for push and PR branches), `FakeNotifier` (records notifications), `FakeAdvisor`. `FakeCodeHost` gives the bot reviews and the created reviews (ID `review-<n>`, author `railhand`) through `listReviews`.
- AC-902.2 `FakeAgentRunner` SHALL replay a scenario file: for each key (the prompt ID, or `<prompt ID>#<part number>` for a step of one part, looked up first, from `AgentRunInput.unit`) a queue of steps. Each step MAY have a result file that is copied to `result.json`, a patch for `cwd`, an outcome (`stalled`, `crashed`, `waiting-for-input`, `failed`, `timeout`, else `completed`), a cost, a number of turns and log lines. A run with an aborted signal SHALL give `failed` and use no step.
- AC-902.3 WHEN `FakeAgentRunner` gets a prompt ID with an empty queue THE run SHALL fail with a message that names the prompt ID and the scenario file.
- AC-902.4 WHERE `FakeAgentRunner` gets a `stateFile` THE position of each queue SHALL be saved in that file after each step, so a restarted process goes on with the next step.
- AC-902.5 THE package SHALL export `testModuleContext()`, a `ModuleContext` for module tests. Its `exec` gives each line to `onLine` while the program runs, stops the program on `signal`, and supports `stallMs` and `stalled`. It has `isOrchError` and `fs.writeFileAtomic`. Its `http` accepts `retries` but never retries.
- AC-902.6 THE `FakeCodeHost` SHALL keep all facts that change as plain data in a store that a subclass can replace. The test-only code host of the end-to-end tests SHALL be `FakeCodeHost` with a store in a file, not a copy of it, so it passes the `CodeHost` contract.
- AC-902.7 THE package SHALL also export `FakeControlApi`, `FakeAuthProvider`, `FakeWebUi`, builders of valid test data, `blockExternalFetch`, `runGit`, `directoryLinkType`, `CallLog`, `expectOrchError`, `runContractCase`, and the case lists of the contracts of `IssueTracker`, `StateStore`, `CodeHost`, `RepoLocator`, `AgentRunner`, `CoverageReader`, `ModuleProvider` and `BestPracticesProvider`.

#### FR-903 Fake HTTP server
- AC-903.1 `startFakeHttp(routes)` SHALL start a `node:http` server on `127.0.0.1` with a random port, answer from a route table (method, path pattern, status, headers, JSON body or fixture file), record every request, and answer an unmatched request with status 404 and record it. The test fails later: `close()` and `assertNoUnmatched()` throw when an unmatched request exists. A route MAY also have a text body, a reply function, a delay and required query values. Its path MAY have `:name` parts, a final `*`, or be a regular expression. With a test context the server closes after the test.
- AC-903.2 THE fake server SHALL support a sequence per route (for example 429 with `Retry-After: 1`, then 200).

#### FR-904 Fixed clock and temp folders
- AC-904.1 THE package SHALL export `fixedClock(iso)` with `advance(ms)`, which moves the time and ends every waiting `sleep`, and `pendingSleeps()`. It SHALL export `tempDir(t?)`. With a test context the folder is removed after that test, else when the process ends.

## 3. Design

### 3.1 Scenario file (fake agent)

```yaml
schemaVersion: 1
steps:
  analyze-requirements:
    - result: results/analyze-1.json
  write-spec:
    - result: results/spec-1.json
  implement-part#1:
    - result: results/impl-1.json
      patch: patches/part-1.diff
      costUsd: 0.42
  fix-gate:
    - outcome: stalled
    - result: results/fix-1.json
      patch: patches/fix-1.diff
```

### 3.2 File layout

| File | Content |
|---|---|
| `src/contracts/*.ts` | FR-901, some files hold two ports |
| `src/fakes/*.ts`, `src/builders.ts` | FR-902 |
| `src/util/module-context.ts` | AC-902.5 |
| `src/http/fake-server.ts`, `src/http/routes.ts` | FR-903 |
| `src/util/clock.ts`, `src/util/temp.ts` | FR-904 |
| other files in `src/util/` | `git`, network block, call log, links, programs on Windows |

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-901 | AC-901.1, AC-901.2, AC-901.4, AC-901.5, AC-902.1, AC-902.7 | each fake and the stub ports of the test | its port contract | all contract tests pass |
| TC-902 | AC-901.2, AC-901.7 | a broken tracker fake that creates a second sub-task, and a broken adapter for each check of AC-901.7 | the contract | the test of the check fails |
| TC-903 | AC-901.3 | a provider whose schema accepts unknown keys | provider contract | fails |
| TC-904 | AC-902.2 | scenario with a patch | fake run | the file in `cwd` changed, `result.json` written, cost reported |
| TC-905 | AC-902.3 | scenario without `review-plan` | run `review-plan` | failure names `review-plan` and the file |
| TC-906 | AC-902.5, AC-903.1, AC-903.2 | route with 429 then 200 | two calls, then one unknown call | statuses 429, 200, and the test fails on the unknown call |
| TC-907 | AC-904.1 | `fixedClock('2026-10-28T10:00:00Z')`, `advance(60000)` | `now()` | `2026-10-28T10:01:00.000Z` |
| TC-908 | AC-902.2, AC-902.4 | scenario with `implement-part#1` and `implement-part#2`, a `stateFile` | run part 1, create a new runner from the same files, run part 2 and then part 1 again | part 2 gets its own step, the second part 1 run gets the second step of `implement-part#1` |
| TC-909 | AC-901.6 | a runner whose scripted run ends as `crashed` | the `AgentRunner` contract | fails |
| TC-910 | AC-902.6 | a `FakeCodeHost` with a store that keeps only text, and `fake-github` of the end-to-end tests | the `CodeHost` contract, two instances with one store, a bot review whose time has no milliseconds | all contract tests pass, the second instance sees the pull requests, threads, checks and logs of the first one, and the review times are compared as times |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-901 | TC-901 to TC-903, TC-909 | T-02 |
| FR-902 | TC-901, TC-904, TC-905, TC-906, TC-908, TC-910 | T-02 |
| FR-903 | TC-906 | T-02 |
| FR-904 | TC-907 | T-02 |
