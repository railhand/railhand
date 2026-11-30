# Scenario jvm-feature

For contributors who change the JVM end-to-end test or a JVM fixture repository. This is the scenario of test case TC-2206 (`e2e/jvm/jvm-feature.test.ts`). The general rules of scenarios are in the [README of the scenarios](../README.md). The scenario has one folder for each JVM fixture repository, because the repository profile, the story and the patches are different:

| Folder | Fixture repository | New method | Lines of the new method |
|---|---|---|---|
| `kotlin-maven/` | `fixtures/repos/kotlin-maven` | `GreetingController.farewell` | 46, 47, 49 |
| `java-gradle/` | `fixtures/repos/java-gradle` | `PricingService.shippingCents` | 49, 50, 52 |

Each folder has the files of a scenario (`story.md`, `scenario.yaml`, `results/*.json`, `expected.yaml`). The test uses the name `jvm-feature/<repo>` as the scenario name.

## Story

One feature story with one part and no question round. The agent steps are the same as in the other scenarios. The two differences are in the code steps.

1. `implement-part#1` applies `fixtures/variants/<repo>/uncovered.diff`. It adds the new method and no test. The build passes, but new code coverage is 0 %. So Gate 3 is `FAILED` in the first round (`gates-fix`).
2. `fix-gate` applies `fixtures/variants/<repo>/covered-fix.diff`. It adds the tests. Gate 3 is `PASSED` in the second round, then the full check (`gates-pre-pr`) passes and the pull request is opened.

The scenario file names the patches of the variants directly (`../../../variants/<repo>/...`), so there is no copy that can become old. The line numbers in `expected.yaml` come from the README of the fixture repository.

## What the test checks

- The first round of Gate 3 has the status `FAILED`, with the reason `new code coverage 0.0 % is under 90 %`.
- CRAP is computed from the complexity counters of the real JaCoCo report. The test sets `gates.maxCrap` to 4. The new method has the complexity 2 and no coverage, so its CRAP score is 6 and the first round also has a failed CRAP check (`highest <method> with 6.0`). After the fix patch the score is 2, so the second round has no open check.
- Exactly one fix run happens and there is no third round.
- The pull request is open, the story is in `HUMAN_REVIEW`, and the pull request changes only the two files of the plan.
- The builds run in the copy of the harness. The fixture repository has no `target/`, `build/` or `.gradle/` after the test.

When a fixture repository or a variant patch changes, check the lines in `expected.yaml` and run `npm run e2e:jvm`. The profile in `results/analyze-repository.json` has the commands of the README of the fixture. The profile of `java-gradle` sets `GRADLE_OPTS` so that no Gradle daemon stays alive after the test.
