# Quality gates

This page explains how the engine runs the quality gates. After it, you know which file runs each gate, how a result becomes the next step, and where to change a check.

The folder is `src/gates/`. The adapter that connects the gates to the workflow is `src/engine/gate-adapter.ts`. For what each gate means to a user, see [Processing workflow](../guide/processing-workflow.md).

## The rule behind the gates

The engine runs every gate itself and never trusts what an agent says. Gates 2 to 5 are deterministic. They run only the commands of the repository profile and the tool `gitleaks`. Gate 6 is an AI review that can only reject.

The engine never lowers a threshold, never turns off a check and never adds a tool or a flag to the target repository. Each profile command is split into words and started with an argument list, with no shell.

| Gate | Entry point | File | Checks |
|---|---|---|---|
| 0 | `checkGate0` | `spec-check.ts` | Every `dorChecks` item passed and no open question |
| 1 | `runGate1` | `spec-gates.ts`, `spec-check.ts` | Script checks of the spec, then the cold read `review-spec` |
| 2 | `runGate2` | `commands.ts` | `commands.format` and `commands.lint` |
| 3 | `runGate3` | `gate3.ts`, `coverage.ts`, `crap.ts` | Tests, new code coverage, CRAP score |
| 4 | `runGate4` | `commands.ts` | `commands.architecture` |
| 5 | `runGate5` | `gate5.ts`, `safety.ts`, `secrets.ts` | Diff size, blocked paths, tests, secrets, dependencies, `touches` |
| 6 | `runGate6` | `review.ts` | `review-code-spec`, `review-code-standards`, review checks of plugins |

## The runner

`runGates(input, deps)` in `runner.ts` runs Gates 2 to 6 for one part and returns one `GateResult` for each gate that ran. The caller can ask for a subset with `input.gates`.

Figure: the order of one gate run and the next step.

```mermaid
flowchart LR
  IN[checkout, profile, base ref]:::data --> G2[Gate 2: format and lint]:::core
  G2 --> DIFF[read the diff of Gates 3 and 6]:::core
  DIFF --> G3[Gate 3: tests, coverage, CRAP]:::core
  G3 --> G4[Gate 4: architecture]:::core
  G4 --> DIFF5[read the diff of Gate 5]:::core
  DIFF5 --> G5[Gate 5: safety]:::core
  G5 --> ANY{any FAILED or ERROR}:::core
  ANY -->|no| G6[Gate 6: AI reviews]:::agent
  ANY -->|yes| V[afterGates]:::core
  G6 --> V
  V --> OK[CONTINUE]:::done
  V --> FIX[FIXING]:::core
  V --> STOP[BLOCKED or LEAD]:::blocked
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: blue is the core, pink is an AI review, yellow is an input, teal is a pass and red is a stop.

These facts about the runner are important:

- Gates 2 to 5 always all run when asked for, so one call shows every problem. Gate 6 runs only when none of them failed.
- The diff of Gates 3 and 6 is read once, after the formatter and before the tests. The tests may write build output, and it must not count for coverage or the reviews.
- Gate 5 reads its own diff after Gate 4. The commit takes every file that git does not ignore, so Gate 5 must see each of them, also a file that a test wrote.
- The dependencies are `exec`, the coverage readers, `agents` (anything with `run(UnitInput)`), the clock and an optional logger. A test replaces `exec` and `agents`.
- The runner reads the diff with `safeGit`, which turns off the hooks and drivers of the checkout. It never writes into the checkout.

## Results and statuses

A `GateResult` has the status, the command, the exit code, the duration, a log excerpt and a reason. The status of a gate is the worst status of its checks, in this order: `ERROR`, `FAILED`, `NOT_VERIFIED`, `PASSED`.

- `NOT_VERIFIED` means that the engine could not check, for example because the profile has no command. It never blocks, and the report shows it as a warning.
- `ERROR` means that the tool itself failed. It goes to the Team Lead as kind `transient` and never to a fix agent. A failed review run keeps the kind and the system of the agent error, so a rate limit waits and a login problem blocks.
- `FAILED` starts a fix round.

The function `afterGates(results, gateRounds, maxFixRounds)` in `rounds.ts` turns the results into one verdict: `CONTINUE`, `FIXING`, `BLOCKED` or `LEAD`. The function `loopDecision` compares a loop counter with `limits.maxFixRounds`. The bot comment loop is the one loop that does not block at the limit. It continues to `HUMAN_REVIEW`.

## The diff

`collectDiff` in `diff.ts` finds the merge base with `git merge-base` and reads `git diff -U0 -M` against it. It adds the untracked files as added files. An untracked file over 1,000,000 bytes is not in the diff text, but the gates still read it and count its lines for `gates.maxDiffLines`. They keep the lines of these files up to 50 MB and 100,000 lines for all of them together. A file above a limit is marked `unread`, and a check that needs its lines does not pass. The git call uses fixed prefixes, `--text`, no external diff driver and no text conversion, so an attribute of the repository cannot hide a file.

A path in a diff header can be quoted. `diff-paths.ts` is the only reader of these paths. A header that it cannot read makes `collectDiff` reject. Then Gate 5 is `ERROR`, so a changed file never escapes the checks.

## Gate 3, the tests

- In `fix` mode the gate runs `fastTest` once for each changed module. The modules come from the optional `modules` list of `profile.md`. In `pre-pr` mode it runs `fullCheck` once.
- Before the gate runs, the engine deletes the coverage report and the test result folders of the profile. It refuses a path outside the checkout, under `.git`, or with tracked files. It also refuses a path in a submodule or another git repository below the checkout root, because `git ls-files` of the checkout does not list the files there.
- New code coverage is the covered added lines divided by the coverable added lines. A `CoverageReader` of the module for the report format gives the model. A changed file can be missing in the report although the report has its extension. Then coverage and CRAP are `NOT_VERIFIED` when nothing failed, and the reason names the file. The same happens for a new file of such a type that is too large to keep its lines. Test files, deleted files, `generatedPaths`, `package-info.java` and `module-info.java` do not count.
- The CRAP score is `CC² × (1 − coverage)³ + CC` for each method that overlaps an added line. The report lists the methods over `gates.maxCrap`, the highest first.

## Gate 5, safety

`checkSafety` in `safety.ts` is a pure function over the diff, the profile and the plan. `runGate5` adds the secret scan. The checks are:

1. The diff size against `gates.maxDiffLines`. A NUL byte takes no source or test file out of it. Only a new file that git does not track, with a NUL byte and a binary name, counts 0 lines.
2. A change under `.github/`, in `protectedPaths`, in a path of `overrides.md` or in a generated folder.
3. A deleted test file, fewer test cases in a file, or a new skip marker. The patterns per language are in `test-patterns.yaml`. A test that is turned into a comment counts as removed, also when only the start and the end of a block comment are new. For this `comments.ts` removes the comments from the old and the new text of each changed test file, and `test-sources.ts` reads these texts together with the diff. The reader takes one pass over a text: a test file of a reviewed pull request can be made to be slow, and the reader blocks the process.
4. A new dependency in a build or lock file. Then `commands.licenses` runs.
5. A changed file that is not in the `touches` list of the plan. A file that belongs to another running part adds a dependency. A build or a test that leaves files that git does not ignore fails this check. The block report then says how to fix it. After the resume of such a block the check also accepts `.gitignore` files and build and lock files.
6. A secret in the diff. `gitleaks stdin` scans the text, and `gitleaks dir` scans binary files in a temp folder.

The text has no removed lines, so a story that removes a leaked secret passes. It also has no old text after a hunk header. A secret in an added line is found, also when the line only moved. A secret of many lines, such as a private key, is found when all its lines that `gitleaks` needs are added lines. A secret in an unchanged line is not a finding. The secret that you remove stays in the git history, so revoke it at its service.

The rules of `gitleaks` come from the `.gitleaks.toml` of the merge base, never from the checkout, because the agent can write that file. For the same reason a `gitleaks:allow` comment does not hide a secret (`--ignore-gitleaks-allow`). To allow a test value, add it to the allowlist in `.gitleaks.toml` of the base branch. The report never holds the secret.

The matcher for paths is `glob.ts`. It supports `*`, `**`, `?` and `{a,b}`. A pattern that is too long or has too many options matches every path, which is the careful answer. Where a match allows a change (`touches`) or hides a file from the coverage (`generatedPaths`), such a pattern matches nothing.

## Gates 0, 1 and 6

- Gate 0 reads the result of `analyze-requirements`. It passes only when every `dorChecks` item passed and `questions` is empty.
- Gate 1 first runs the script `checkSpec`. It checks that no part number is used twice. It also checks the required sections, the words `TBD` and `TODO`, vague words without a number, and the links between requirement IDs, acceptance criteria and test cases. Then the agent run `review-spec` reads only the spec and the knowledge files.
- Gate 6 runs `review-code-spec`, `review-code-standards` and one run for each plugin review check whose `appliesTo` matches a changed file. All runs are read only. A finding without `ruleId` is dropped. A `CRITICAL` or `HIGH` finding of a core review fails the gate. A plugin check only adds findings.

## The report

`renderGateReport` in `report.ts` writes the Markdown report with one row for each gate. It lists the spec findings, the standards findings, the tests that did not run and the warnings. The function `toReport` in `gate-adapter.ts` makes the shorter report that a fix agent reads. It has the failed command, a log excerpt of at most 200 lines and the CRAP list. The whole output of a command is masked before it is cut to the excerpt.

## Where to change

- To add a check to a gate, add it to the file of that gate and give it a check ID. The status of the gate follows from its checks.
- To add a language to the test rules, edit `test-patterns.yaml`. The `postbuild` script copies it to `dist/`.
- To change a limit, change the config key and the guide page [Configuration](../guide/configuration.md), not a literal in the code.
- A new tool must start through `deps.exec` so that a test can replace it.

## Next steps

- [Agent runs](agent-runs.md)
- [Team Lead](team-lead.md)
- [Processing workflow](../guide/processing-workflow.md)
