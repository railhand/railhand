# @railhand/core-testkit

Contract tests for each port, in-memory fakes, a fake HTTP server and test helpers for `railhand` modules.

## Why this package exists

Every module of `railhand` implements a port (an interface from [`core-api`](../core-api/README.md)), and the core must be able to trust each implementation. This package gives one shared set of contract tests per port, so all modules are checked in the same way. It also gives fakes, so a test needs no real GitHub, Jira or AI agent. Module authors need it, including a company that writes its own module. It is separate from the product code, so it is never shipped to users of `railhand`.

## What it does

- Gives a contract test function for each port, for example `describeIssueTrackerContract`. You pass a factory that makes your adapter and the test cases run against it.
- Gives in-memory fakes of the ports, such as `FakeIssueTracker`, `FakeCodeHost` and `FakeStateStore`.
- Gives `FakeAgentRunner`, which replays a scenario file (YAML) instead of starting a real AI agent.
- Gives a fake HTTP server on `127.0.0.1` with routes, reply sequences and a check for unexpected requests.
- Gives small helpers: a fixed clock, temp folders, `blockExternalFetch`, `runGit`, `testModuleContext` and builders for valid test data.

## Install

You do not need this package to run `railhand`. It is a dev dependency of the modules of this repository (and of [`@railhand/cli`](../cli/README.md)). It is not bundled in the `railhand` distribution.

A module author adds it to their own plugin project:

```bash
npm install --save-dev @railhand/core-testkit
```

The package is on the npm registry, and the first release is `0.1.0`. The package needs `git` on the `PATH` for some fakes. It has no `railhand` field, so the plugin loader never treats it as a plugin.

To work on this repository you need Node.js 24.12 or newer and npm 11.10 or newer:

```bash
export PATH=/opt/homebrew/bin:$PATH   # only when your default Node.js is older than 24.12
npm ci --ignore-scripts
```

## Configure

This package needs no config. It is a test library, not a module, so it has no config block and no config keys. See [Configuration](#configuration) below.

## Make changes

Layout of `packages/core-testkit`:

- `src/contracts/` one `describe<Port>Contract` function for each port (some small ports share a file)
- `src/fakes/` in-memory fakes of the ports
- `src/http/` the fake HTTP server (`fake-server.ts`, `routes.ts`)
- `src/util/` the clock, temp folders, `blockExternalFetch`, `testModuleContext`, `git` helper and call log
- `src/builders.ts` valid test data
- `test/` tests of the test kit

Write the test first. Start the test name with its test case ID, watch it fail, then write the code. Read the rules in [AGENTS.md](AGENTS.md) before you start. Other packages use the exported names, so do not rename them. Add optional parameters only.

To add a check to the contract of a port:

1. Write a failing test in `test/contracts-negative.test.ts` with a small broken adapter that the new check must reject.
2. Add the check to the contract file of the port in `src/contracts/`.
3. Make sure the fake of the port in `src/fakes/` passes the new check, and run the tests of the modules that use the contract.

## Check and build

```bash
npm run typecheck -w @railhand/core-testkit
npx eslint packages/core-testkit
npm test -w @railhand/core-testkit
npm run build -w @railhand/core-api -w @railhand/core-testkit
```

The build needs the `dist/` folder of `core-api`, so the last command builds both packages.

Run one test file:

```bash
node --test --conditions=source packages/core-testkit/test/fake-http.test.ts
```

## Documentation

The pages of `docs/` show how to run a contract test and how to use a fake in the test of a module. The page style is in [STYLE.md of core-engine](../core-engine/docs/STYLE.md).

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the package gives you and how the parts work together |
| [docs/contract-tests.md](docs/contract-tests.md) | Run the contract test of a port, with every contract and its options |
| [docs/fakes.md](docs/fakes.md) | Use a fake in a test, with what you can set and read for each fake |
| [docs/fake-http.md](docs/fake-http.md) | The fake HTTP server on `127.0.0.1`, with routes, requests and safety |

## Package facts

| Field | Value |
|---|---|
| Kind | Test library. |
| Milestone | M1 |
| License | Apache 2.0 |
| Spec | [core-testkit.md](../../docs/spec/packages/core-testkit.md) |

The package depends on `core-api`, `zod` and `yaml` (for the YAML scenario file of the fake agent).

## Configuration

This package has no config block and no config keys. It is a library, not a module, so its `package.json` has no `railhand` field and the plugin loader does not load it.

## Credentials

None. The package reads no secret and calls no external system. The fake HTTP server listens on `127.0.0.1` only.

## `doctor`

`railhand doctor` does not check this package. It is a dev dependency and has no `check()`.

## Limits per system

- It needs `git` on the `PATH` for `FakeCodeHost`, for `FakeAgentRunner` patches (`git apply`) and for `runGit`.
- `blockExternalFetch` allows only the host `127.0.0.1`. The name `localhost` is blocked on purpose.
- `FakeAgentRunner` writes its position file with a temp file and a rename, so a kill never leaves half a file.

## Troubleshooting

- `The fake HTTP server got N request(s) that no route matched`: the code under test called a path that has no route. The unmatched request gets a 404 answer with the header `x-fake-http-unmatched`. Add the route or fix the call. `close()` and `assertNoUnmatched()` throw this message.
- `FakeAgentRunner has no step left for prompt "<id>"`: the scenario file has no queue for that prompt ID, or the queue is used up. Check the file named in the message. With a `stateFile` the position is kept between runs. Remove the state file to start again.
- A contract fails with `A fresh adapter must have at least one pending start request`: the `IssueTracker` factory must give a tracker that has one start request (for example one inbox file).
- `git ... failed` from `FakeCodeHost` or a patch: the message has the error text of `git`. A patch must apply to the files in `cwd`.

## Minimal example

```ts
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  describeIssueTrackerContract, describeStateStoreContract, FakeIssueTracker, FakeStateStore,
  fixedClock, startFakeHttp, tempDir, blockExternalFetch,
} from '@railhand/core-testkit';

// A contract test of an adapter. Each case gets a fresh adapter from the factory.
describeIssueTrackerContract('FakeIssueTracker', () => new FakeIssueTracker());
describeStateStoreContract('FakeStateStore', () => new FakeStateStore());

// A fake HTTP server with a rate limit answer first.
test('retries after a 429', async (t) => {
  const restore = blockExternalFetch();
  t.after(restore);
  const server = await startFakeHttp(
    [{ method: 'GET', path: '/items/:id', sequence: [{ status: 429, headers: { 'Retry-After': '1' } }, { status: 200, json: { ok: true } }] }],
    t, // the server is closed after the test, and an unmatched request fails the test
  );
  assert.equal((await fetch(`${server.url}/items/7`)).status, 429);
  assert.equal((await fetch(`${server.url}/items/7`)).status, 200);
  const dir = await tempDir(t); // removed after the test
  assert.ok(dir.length > 0);
});
```

## What it exports

### Time, folders and network

| Name | What it does |
|---|---|
| `fixedClock(iso): FixedClock` | A `Clock` with a fixed start time. `advance(ms)` moves `now()` and ends all pending `sleep` calls. `pendingSleeps()` counts them. `sleep` rejects when its signal aborts. `sleep(0)` ends at once. |
| `systemClock` | The real `Clock`. |
| `tempDir(t?)` | Makes a temp folder (real path). With a test context `t` it is removed when that test ends. Without `t` it is removed when the process ends. |
| `directoryLinkType(platform?)` | The `type` for `symlink` of a folder: `junction` on Windows and `dir` on other systems. A symbolic link on Windows needs Developer Mode or an elevated terminal. |
| `blockExternalFetch(): () => void` | Wraps global `fetch`. A call to a host other than `127.0.0.1` throws. Returns a function that puts the old `fetch` back (test-strategy section 2). |
| `ALLOWED_TEST_HOST` | The text `127.0.0.1`. |
| `runGit(args, { cwd?, input? })` | Runs `git` with an argument list and no shell, with a clean environment (no user config). Failure is an `OrchError`. |
| `NULL_DEVICE` | The null device as `git` reads it: `NUL` on Windows and `/dev/null` elsewhere. Use it for `GIT_CONFIG_GLOBAL`, because `os.devNull` is `\\.\nul` on Windows and Git for Windows refuses that path. |
| `CallLog`, `FakeCall` | The call record that each fake has as `calls`: `calls.record`, `calls.of(method?)`, `calls.methods`. |
| `await testModuleContext(options?)` | A `ModuleContext` for module tests. Options: `mode`, `moduleId`, `secrets`, `clock`, `dataDir`, `home`. `paths.home` is a folder inside the data folder by default, so a test never uses the real home folder. `paths.hideHome` writes this folder as `~`, as the core does. `http` uses `fetch` with a timeout and no retry and gives the errors of the core: an error answer is mapped with `errorFromHttp`, a network error or a timeout is `transient`, an answer that is not JSON is `permanent`, and the URL in a message has no query. `exec` runs a program without a shell (a `.cmd` or `.bat` file on Windows runs through `cmd.exe`) and supports `signal`, `onLine` and `stallMs` (the result has `stalled`). Without `env` the program gets only `PATH`, `HOME` and the other names of the core allow list. On a timeout, a stall or an abort the program and its children are stopped. `isOrchError` and `fs.writeFileAtomic` are there too. `mask` replaces the secrets of the options with `***`. `secrets` come from `options.secrets`. `logs` has every logger line. Default clock: `fixedClock('2026-10-28T10:00:00Z')`. |

### Fake HTTP server (FR-903)

`startFakeHttp(routes, t?)` starts a `node:http` server on `127.0.0.1` with a random port and returns `FakeHttpServer`:

- `url`, `port`, `requests` (every request), `unmatched`, `addRoute(route)`, `requestsTo(method, path?)`, `assertNoUnmatched()`, `close()`.
- A route has `method` (a method or `ANY`), `path` (an exact path, a pattern with `:name` parts and a last `*`, or a `RegExp`) and optional `query` values that must be present.
- A reply has `status` (default 200), `headers`, and one body: `json`, `body` (text) or `fixture` (a file path, the content type comes from the extension). `delayMs` waits before the answer.
- `sequence: [reply, ...]` answers in order. The last reply repeats. `reply: (request) => reply` makes the answer from the request.
- The first matching route wins. A request without a route gets status 404 and is recorded in `unmatched`. `close()` throws when `unmatched` is not empty. With `t`, `close` runs after the test, so an unmatched request fails that test.
- A recorded request has `method`, `path`, `query`, `headers` (lower case names), `body`, `json` (parsed, or `undefined`) and `params`.

### Fakes (FR-902)

| Name | Notes |
|---|---|
| `FakeIssueTracker` | `new FakeIssueTracker({ clock?, starts? })`. The default clock is a fixed clock that does not move. To let `listChanged(since)` see a change, pass your own `fixedClock` and call `advance`. Has one start request by default. Passes its own contract. Test helpers: `addStart`, `addUser`, `setCurrentUser`, `addComment`, `pushSignal`, `clearSignals`, `setAnswers`, `addForeignLink`, `questionRounds`, `subTaskKeys`, `blockedBy`, `storedFiles`. Sub-task keys look like `TASK-0001-01`. Messages are idempotent by marker. `closeSubTask` sets `CANCELLED`, and `acceptStart` of a start with a `key` that exists keeps the story. |
| `FakeStateStore` | Validates each record with `parseStoryRecord`, stores a copy, and increases `record.revision` by one on each save (also on the object that the caller passed). `size`. |
| `FakeDocsStore` | `published(key)`, `setReview(key, decision, comments?)`. Links look like `fake-docs://<key>/01-<slug>.md`. |
| `FakeCodeHost` | `await FakeCodeHost.create({ dir, repos?, hostId?, defaultBranch?, baseUrl?, botReview?, clock? })`. The default clock is a fixed clock that does not move. To let `latestBotReview(afterIso)` see a newer review, pass your own `fixedClock` and call `advance`. Each repository has a real bare git repository at `bareRepoPath(repo)`, which is also `repoInfo().cloneUrl`. Push branches there. `headSha` comes from the branch tip when the branch exists. Helpers: `branches`, `branchTip`, `setPullRequest`, `setPullRequestContent`, `setChecks`, `setCheckLog`, `addThread`, `addBotReview`, `setSearchHits`, `createdReviews`, `reviewerRequests`, `botReviewRequests`, `pullRequests`. `listReviews` gives the bot reviews and the reviews of `createReview`. A second open PR for one branch fails with status 422. A subclass can keep the state elsewhere: it gives a `FakeCodeHostStore` to the constructor and adds its bare repositories with `useRepository` (`fakes/code-host-state.ts`). |
| `FakeNotifier` | `notifications`, `ofKind(kind)`, and `failWith` to make `notify` fail. |
| `FakeAdvisor` | `queue(decision)` for the next answers. Without a queued decision it takes the first allowed action. `incidents`. |
| `FakeAgentRunner` | Replays a scenario file, see below. |
| `FakeControlApi`, `FakeAuthProvider`, `FakeWebUi` | Small fakes that the `WebUi` contract and web tests need. `FakeAuthProvider` has kind `none`. |
| `initBareRepo`, `branchSha`, `listBranches` | The git helpers that `FakeCodeHost` uses. |

**`FakeAgentRunner`** (AC-902.2 to AC-902.4). `new FakeAgentRunner({ scenarioFile, stateFile?, version?, capabilities? })`.

```yaml
schemaVersion: 1
steps:
  implement-part#1:           # <prompt ID>#<part number> is looked up first, then <prompt ID>
    - result: results/impl-1.json   # copied to <runDir>/result.json
      patch: patches/part-1.diff    # applied to cwd with git apply
      costUsd: 0.42
      turns: 3
      log: ["line one", "line two"] # given to onOutput and written to <runDir>/agent.log
  fix-gate:
    - outcome: stalled              # stalled, crashed, waiting-for-input (also failed, timeout)
    - result: results/fix-1.json
```

Paths are relative to the folder of the scenario file. A run takes the next step of its queue. With `stateFile` the position of each queue is saved (JSON, `{ schemaVersion, positions }`) after each step, so a new runner goes on with the next step. A run with no step left throws an `OrchError` that names the prompt ID and the scenario file. A run whose signal is already aborted returns `failed` and takes no step. The session ID is the resumed ID or `fake-session-<unit id>`.

### Builders

`buildStoryRecord`, `buildPartRecord`, `buildNotification`, `buildIncident`, `buildStartRequest`, `buildSubTaskInput(number)`, `buildSpecFiles`, `buildQuestionRound(round)` and `buildAgentRunInput({ runDir, cwd, promptId?, partNumber?, round?, storyKey?, ... })` make valid test data. The unit ID of `buildAgentRunInput` follows `<story key>[-<part NN>]:<prompt id>:<round>`.

### Contract tests (FR-901)

Each port has `describe<Port>Contract(name, factory, options?)`, which registers `node:test` tests. The factory is called once for each test, so each test gets a fresh adapter. The lists of cases of eight contracts are public: `issueTrackerContractCases()`, `stateStoreContractCases()`, `codeHostContractCases(options)`, `moduleProviderContractCases(options)`, `repoLocatorContractCases(options?)`, `agentRunnerContractCases(options?)`, `coverageReaderContractCases(options)` and `bestPracticesContractCases(options?)`. Each gives a list of `{ name, run(subject) }`. `runContractCase(factory, case)` runs one case. A test can use them to check that a broken adapter fails (TC-902, TC-903). The other contracts have no public list.

| Function | Factory gives | Options | What it checks |
|---|---|---|---|
| `describeIssueTrackerContract` | `IssueTracker` with **one pending start request** | none | start requests, key and issue facts, idempotent `postMessage` by marker, idempotent `upsertSubTask`, repeatable `setBlockedBy` and `closeSubTask`, status and signals, `attach` replaces, unknown user, errors are `OrchError` |
| `describeStateStoreContract` | `StateStore` | none | unknown key and sub-task key, save then load equal (revision plus one), copy on load, `listActive` |
| `describeDocsStoreContract` | `DocsStore` | `storyKey?` | links per part, same links on a second publish, `pending` decision |
| `describeCodeHostContract` | `CodeHost` | `repo`, `head` (required), `base?`, `repositoryUrl?` (the web URL of the repository, to check `parseRepositoryUrl`) | repo info without credentials, draft PR flow, labels, reviews, URL parsing, errors are `OrchError` |
| `describeRepoLocatorContract` | `RepoLocator` | `knownName?`, `hints?`, `readable?` | unknown name gives `undefined`, known name gives a folder, `readFile` refuses a path outside the repository and a missing file, and with `readable` it reads that file |
| `describeAgentRunnerContract` | `(setup: { root, runDir, cwd }) => AgentRunner` | `promptId?` (default `contract-check`), `partNumber?`, `files?` | capabilities (`effortLevels` has levels or is not set), version, one scripted run that ends as `completed`, an aborted signal gives no `completed` run, nothing written outside `runDir` and `cwd` |
| `describeNotifierContract` | `Notifier` | none | `id`, accepts notifications |
| `describeLeadAdvisorContract` | `LeadAdvisor` | none | decision passes `LeadDecisionSchema`, action is allowed |
| `describeWebUiContract` | `WebUi` | none | `start` gives an http URL, `stop` can be called (the URL is not called) |
| `describeAuthProviderContract` | `AuthProvider` | none | kind, step fits kind, `complete` for `none`, refusal of wrong data for the other kinds |
| `describePromptStoreContract` | `PromptStore` | `promptId?`, `roleId?`, `skillName?` | unknown names fail with `OrchError`, known names have valid fields |
| `describeBestPracticesProviderContract` | `BestPracticesProvider` | `writable?` (default true) | list, unknown read, write then read, or refusal when read only, and the same reads for `readWithoutOverrides` when the provider has it |
| `describeCoverageReaderContract` | `CoverageReader` | `reportPath` (a path, required) | model has at least one file and passes `CoverageModelSchema`, `/` separators, missing report is an `OrchError` |
| `describeModuleProviderContract` | the default export of the module | `packageDir` (required), `validConfig?` | `ModuleProviderSchema`, `ManifestSchema`, manifest ID equals provider ID, `configSchema` rejects an unknown key, `zod` major version equals the core one |

Also exported: `expectOrchError(action)`, `registerContract`, and the types `ContractCase` and `Factory`.

## Chosen details

The spec leaves these details open. Each one was chosen as the simplest solution that changes no contract, test or gate.

- **Dependency `yaml`.** The scenario file of the fake agent is YAML (test-strategy section 3), so `yaml` (an allowed library) is a runtime dependency, next to `core-api` and `zod`. The architecture table lists only the last two.
- **Contract options.** The spec says `describe<Port>Contract(name, factory)`. Some ports need more than an adapter, so they take a third `options` argument (see the table). The `IssueTracker` contract needs no seed helper. It takes the first start request of a fresh adapter with `findStarts` and `acceptStart`, so it only uses the port. The `AgentRunner` factory gets `{ root, runDir, cwd }` so a fake binary or a scenario can use these folders.
- **`StateStore.save`.** The contract accepts a store that changes `record.revision` of the object it got, and a store that does not. It checks that the stored revision is the old one plus one and that all other fields are equal. `FakeStateStore` does both.
- **`ModuleProvider` zod check.** The major version is read from `peerDependencies`, then `dependencies`, then `devDependencies` of the module `package.json`. A module that does not name `zod` passes this check.
- **Unmatched HTTP request.** The server answers 404 and records the request. The test fails when `close()` or `assertNoUnmatched()` runs, not at the request itself, so the code under test sees a normal error answer first.
- **`FakeAgentRunner` failures.** A run with no step left, a bad scenario file, a bad state file or a patch that does not apply rejects with an `OrchError` of kind `permanent` and system `fake-agent`. This is a mistake in the test setup, not a result of an agent. The outcomes `failed` and `timeout` are accepted in a step as an addition to the three of the spec.
- **`FakeIssueTracker` signals** stay until `clearSignals`, because a status or a label of a person also stays.
- **`FakeCodeHost`** keeps pull requests in memory (or in the store of a subclass) and only the branches in git. `readPullRequest` does not compute files from git. A test sets them with `setPullRequestContent`.
- **Helpers.** The module tests need a `ModuleContext` that does not come from the engine, so `testModuleContext` exists (AC-902.5). The `WebUi` contract needs a control API and an auth provider, so `FakeControlApi` and `FakeAuthProvider` exist (AC-902.7).
- **File layout.** The contracts of `Notifier` and `LeadAdvisor` share `contracts/notifier.ts`. `WebUi` and `AuthProvider` share `contracts/web-ui.ts`. `PromptStore` and `BestPracticesProvider` share `contracts/prompt-store.ts`. The fakes of the notifier and the advisor share `fakes/notifier.ts`.
- **Tests of the test kit** use `node:test` `describe` names that start with `TC-901`, because the contract tests that a `describe*Contract` call registers have their own names.
- **Module context and locator.** `testModuleContext` has `isOrchError`, `fs.writeFileAtomic` (a temp file with a random name and a rename, without fsync, with a short retry of the rename for Windows), `exec` with `stallMs` (on macOS and Linux a stopped program gets `SIGTERM` for its process group, and `SIGKILL` 0.5 s later) and `http` that accepts `retries` (the test HTTP never retries) and gives the masked start of the text of a 403 in `details.responseText`, as the core does (AC-812.49). `FakeCodeHost.listReviews` gives the bot reviews and the reviews that `createReview` made (ID `review-<n>`, author `railhand`). The `CodeHost` contract checks `listReviews` after `createReview`. The `RepoLocator` contract checks that `readFile` refuses a path outside the repository (a real file that the contract writes next to the repository folder) and a missing file, and with the option `readable` that it reads a known file.