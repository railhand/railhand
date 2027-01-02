# End-to-end tests

For contributors who change the engine, a module or a fixture. These tests run whole stories through the real `railhand` command and check the end state. They use the same engine code as production. Only the agent and the code host are replaced by the test-only plugins `fake-agent` and `fake-github`, so no real model and no real GitHub is used (decision D-04). Spec: [test-strategy.md](../docs/spec/test-strategy.md), sections 3 and 4.

There are three levels:

| Level | Command | What it needs |
|---|---|---|
| `e2e-fast` (gate G-06) | `npm run e2e:fast` | `git` and Node.js 24.12 or newer. No network and no `gitleaks` (the harness writes a fake one) |
| `e2e-jvm` (gate G-07) | `npm run e2e:jvm` | JDK 21 and network on the first build. The wrappers of the fixtures download Maven and Gradle |
| Manual smoke tests | none | A person with a real agent, real GitHub and real Jira. See [SMOKE.md](SMOKE.md) |

## Run the fast tests

```bash
export PATH=/opt/homebrew/bin:$PATH   # only when your default Node.js is older than 24.12
npm run e2e:fast
```

It takes some minutes, because TC-2203 and TC-2204 are long. Two test files run at the same time. TC-2216 measures time, so it is in `fast/alone/` and runs alone after the other files. A failure of another file stops the command before TC-2216.

Node.js can keep the compiled code of the sources, so that each start of `railhand` needs less CPU time. To use this, set `NODE_COMPILE_CACHE` to a folder of your own. The harness gives it to `railhand`. CI sets it for the e2e step only.

Run one test file:

```bash
node --test --conditions=source e2e/fast/bug-fix.test.ts
```

## Run the JVM test (TC-2206)

```bash
npm run e2e:jvm
```

The test runs the scenario `jvm-feature` on [`fixtures/repos/kotlin-maven`](../fixtures/repos/kotlin-maven/README.md) and on [`fixtures/repos/java-gradle`](../fixtures/repos/java-gradle/README.md). The builds are real, so the test needs JDK 21 on `PATH` and a network connection on the first build (Maven Central and services.gradle.org). Later builds use the files in `~/.m2` and `~/.gradle`. It takes about one minute with a warm cache. It runs on Linux in CI (`.github/workflows/e2e-jvm.yml`) and on macOS.

- `E2eEnv.create` gets the option `linkBuildCaches: true`. The harness uses an isolated home folder, so it links `.m2` and `.gradle` of the real home folder into it. The wrapper script of Maven then finds its downloaded distribution. The build tools write all other files to the temp copy of the repository, never into `fixtures/repos`.
- `drive` gets the option `timeoutMs` for the time limit of one `run-once` call (the default is 180 s, a first build needs more).
- The harness takes the repository name from the fixture folder (`env.repoName`, `env.repoRef`, `env.repoKey`). The owner is always `acme`.
- The gate results of each round are read from `outcomes/` of the story with `gateOutcome`.
- The test sets `gates.maxCrap: 4`, so the CRAP check is visible in the first round (see [fixtures/scenarios/jvm-feature/README.md](../fixtures/scenarios/jvm-feature/README.md)).

## Layout

| Folder or file | Content |
|---|---|
| `fast/` | The `e2e-fast` tests: TC-2201 to TC-2205, TC-2216, TC-2222 and TC-2223 (a local model with a fake Splash server), TC-455 (a test leaves a file that git does not ignore), one test of the poll and recovery of `run-once`, and small tests of the harness |
| `fast/alone/` | TC-2216. It is a part of `e2e-fast`, but no other test file may run at the same time |
| `jvm/` | The `e2e-jvm` test: TC-2206 on `kotlin-maven` and `java-gradle` with real Maven and Gradle builds |
| `harness/` | Helpers: the environment of one test, the start of `railhand`, the person, the fake code host, the snapshot |
| `plugins/fake-agent/` | Test-only agent module. It wraps `FakeAgentRunner` of `core-testkit` |
| `plugins/fake-github/` | Test-only code host module of the type `fake-github` |
| `SMOKE.md` | Checklists and result tables of the manual smoke tests. A person fills in the results |

The plugins are loaded through `plugins.dir` of the test config. They are not part of the `cli` package. The test data (fixture repositories and scenarios) is in [`fixtures/`](../fixtures/README.md).

## How a test works

1. `E2eEnv.create` copies a fixture repository (`fixtures/repos/node-mini`) into a temp folder and makes it a git repository with a bare remote. It makes the Markdown folder and the work folder, writes a fake `gitleaks` into a `bin/` folder and writes the config.
2. `drive` puts the story file of the scenario (`fixtures/scenarios/<name>/story.md`) into `inbox/`. Then it calls `railhand run-once` as a child process until the story is done. Between two calls the harness plays the person and the bot:
   - it answers the question rounds (the profile approval with `approve`),
   - it sets `decision: approved` in `spec-review.md`,
   - it adds the bot review and the bot thread,
   - it merges the pull requests.

   It edits the same files that a person edits.
3. `driveServe` does the same with `railhand serve` in the background (TC-2204 needs it, because the breaker of the Team Lead lives in memory).
4. The test compares the end state with `expected.yaml` of the scenario (`snapshotOf` in `harness/snapshot.ts`).
5. The test calls `assertAllStepsUsed` (`harness/agent-steps.ts`). It fails when a scripted step of the fake agent did not run, so a skipped unit cannot pass unseen. The rule for queues that are longer on purpose (TC-2203) is in [fixtures/scenarios/README.md](../fixtures/scenarios/README.md).

## Test-only plugins

`fake-agent` (module ID `fake-agent`, config `fakeAgent.scenario: <path>`) replays the scenario file. The position of each queue is saved in `<workDir>/modules/fake-agent/position.json` (AC-902.4), so a restart goes on with the next step.

`fake-github` (code host type `fake-github`, config `fakeGithub.remotes: { owner/name: <bare repository> }`) is `FakeCodeHost` of `core-testkit` with a store in a file. So it behaves like the fake of the unit tests (TC-910). It keeps pull requests, threads and reviews in `<workDir>/modules/fake-github/state.json`, and the code in the bare remote. The state survives a kill. A person (the harness) can edit the file between two runs, for example to merge a pull request or to add a bot review. A file `faults.json` in the same folder makes the next calls fail with a transient error (`{ "failNext": 5, "retryAfterMs": 1000 }`).

## Kill hook (TC-2203)

The executor of core-engine calls `killAfterWrite` (`packages/core-engine/src/actions/test-hook.ts`) after each action. WHEN the environment variable `RAILHAND_TEST_KILL_AFTER_WRITE=<n>` is set, the process exits with code 137 right after the n-th action with an `idempotencyKey` (an external write). Without the variable the hook does nothing.

TC-2203 first plays the story of TC-2201 and counts the external writes of each call from the run log. Then, for each call, it sets the variable to 1, 2, 3 and so on until a call ends without a kill, so each action with an `idempotencyKey` is killed once. After each kill the harness starts the call again and plays the story to the end. The end state must be equal to the end state of TC-2201. Four calls are tested at the same time.

The calls before the kill call do the same work for each kill point, so TC-2203 runs them only once for each call (`driveUpTo`). It then keeps a copy of the temp folder (`keepCopy` in `harness/keep-copy.ts`) and starts each kill point from this copy (`finishDrive`). The copy goes back into the same path, because the state files and git hold absolute paths. At the end the test prints the number of kill points of each call.

A failed kill point names the call and the write, and each key of the end state that differs. It also shows how each call ended, the last output of the command, the last events of the run log, and the work folder lock with the process that has its ID (`describeStuck` in `harness/stuck.ts`).

## Chosen details

- **Scenario folder `_shared`.** The results of the repository knowledge and a review without findings are the same in all scenarios, so they are in `fixtures/scenarios/_shared/results/`. A scenario file names them with `../_shared/...`.
- **Faults in the code host.** TC-2204 asks for 5 transient tracker errors. The `markdown` tracker has no way to fail on request, and the spec lists only two test-only modules. So the faults are made by `fake-github` (system name `code-host`). The breaker and the Team Lead handle a failure of any system in the same way.
- **Breaker cooldown.** The least value of `teamLead.breaker.cooldownMinutes` is 1, so TC-2204 takes more than a minute.
- **TC-2216 on other systems.** The test skips itself with a reason on a system that is not Linux. Set `RAILHAND_E2E_IDLE_ANYWHERE=1` to run it anyway.
- **Gate 5 needs `gitleaks`.** The harness puts a fake `gitleaks` that finds nothing in front of `PATH` of the child process.
