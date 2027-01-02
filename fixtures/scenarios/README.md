# Scenarios of the end-to-end tests

For contributors who write or change an end-to-end test. A scenario is the script of one test: the story, the answers of the fake agent, and the end state that the test must reach. There is one folder for each scenario. See [test-strategy.md](../../docs/spec/test-strategy.md), section 3, and [e2e/README.md](../../e2e/README.md) for the harness.

## Files of a scenario

| File | Content |
|---|---|
| `story.md` | The story file that the person puts into `inbox/` |
| `scenario.yaml` | The steps of the fake agent (`FakeAgentRunner` of `core-testkit`). The paths are relative to this file |
| `results/*.json` | The `result.json` of each step |
| `patches/*.diff` | The changes that a step applies to the checkout with `git apply` |
| `expected.yaml` | The final facts that the harness checks (`snapshot` has the keys of `Snapshot` in `e2e/harness/snapshot.ts`). The key `optionalSteps` is described below |

`_shared/` has results that all scenarios use (the repository knowledge and a review without findings). It is not a scenario.

## The scenarios

| Scenario | Test cases | Fixture repository |
|---|---|---|
| `feature-two-parts` | TC-2201, TC-2203 | `node-mini` |
| `bug-fix` | TC-2202 | `node-mini` |
| `failures` | TC-2204 | `node-mini` |
| `limits` | TC-2205 | `node-mini` |
| `build-output` | TC-455 | `node-mini` |
| [`jvm-feature`](jvm-feature/README.md) | TC-2206 | `kotlin-maven`, `java-gradle` (one folder for each) |

The patches are made with `git diff` against `fixtures/repos/node-mini`. When that fixture changes, make the patches again.

The scenario `jvm-feature` has no patch copies. Its `scenario.yaml` names the patches of `fixtures/variants/<repo>/`.

## Each step must be used

At the end of a scenario run the harness (`assertAllStepsUsed` in `e2e/harness/agent-steps.ts`) reads the position file of the fake agent (`<workDir>/modules/fake-agent/position.json`) and compares it with the queues of `scenario.yaml`. A queue with a step that did not run fails the test, because the engine skipped a unit (for example a review or the `repair-result` run). A scenario has no spare steps.

The one exception is a queue that is longer on purpose, because a kill can make the engine run a unit again (TC-2203). The scenario names such a queue in `expected.yaml`:

```yaml
optionalSteps:
  review-plan: 4   # the last 4 steps of the queue are for a rerun after a kill
```

The rule for a queue with `optionalSteps: n`, with `s` steps in `scenario.yaml`:

- A run without a kill must use exactly `s - n` steps. A lower number is a skipped unit and a higher number is a unit that ran twice without a reason.
- A run with a kill (`DriveResult.killed`) must use at least `s - n` steps and may use all `s`.
- A queue without `optionalSteps` must be used in full in every run.
- A name in `optionalSteps` that is not in the scenario, or a number over `s`, fails the test.

The tests that start no unit (`TC-2216`) check that the position file is empty (`assertNoAgentRun`).
