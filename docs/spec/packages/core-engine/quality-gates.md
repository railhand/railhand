---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# core-engine: Quality gates

| Field | Value |
|---|---|
| Package | `@railhand/core-engine`, folder `src/gates/` |
| Milestone | M1 (task T-08) |
| Index | [README](../../README.md) |

## 1. Purpose

The orchestrator runs every gate itself and never trusts what an agent reports. Gates 2 to 5 are deterministic and use only the tools of the target repository (from `profile.md`) plus `gitleaks`. Gate 6 is an AI review that can only reject.

| Gate | When | Checks | Type |
|---|---|---|---|
| 0 Definition of Ready | After the analysis | Goal, acceptance criteria, target repository, needed contracts, no open questions | `dorChecks` of `analyze-requirements` |
| 1 Story spec | After the spec | Script checks, then the cold read `review-spec` | Script and LLM |
| 2 Static analysis | After each code change | `commands.format` and `commands.lint` | Deterministic |
| 3 Build and tests | After each code change | `commands.fastTest` or `commands.fullCheck`, repository thresholds, new code coverage, CRAP | Deterministic |
| 4 Architecture | After each code change | `commands.architecture` (for example ArchUnit, Konsist, dependency-cruiser) | Deterministic |
| 5 Safety | After Gates 2 to 4 in each round, and again before the commit | Diff size, blocked paths, deleted or weaker tests, secret scan, new dependencies and licenses, `touches` match | Deterministic |
| 6 AI code review | After Gates 2 to 5 pass | `review-code-spec`, `review-code-standards`, review checks of plugins | LLM, can only reject |

## 2. Requirements

#### FR-401 Gate runner and results
- AC-401.1 THE gate runner SHALL return one `GateResult` per gate with `status` `PASSED`, `FAILED`, `NOT_VERIFIED` or `ERROR`, the command, the exit code, the duration, a log excerpt and a reason.
- AC-401.2 IF a command of a gate is empty or missing in the profile THEN THE gate SHALL be `NOT_VERIFIED` with the reason "no command in profile".
- AC-401.3 IF the tool itself fails (the command cannot start, exits by a signal, times out, or `gitleaks` exits with a code other than 0 or 3) THEN THE gate SHALL be `ERROR`, which goes to the Team Lead as kind `transient` and never to a fix agent. A profile configuration error of Gate 3 (a cleanup path that AC-404.1 refuses) SHALL be `ERROR` of kind `permanent`, so the Team Lead does not retry it. A failed `git ls-files` of the cleanup stays `transient`. A diff or a coverage report that cannot be read, and a failed `commands.complexity`, also give `ERROR` of kind `transient`. A review run of Gate 1 or Gate 6 that gives no result gives `ERROR` with the kind of the agent error, so a rate limit waits and retries (AC-702.1). A review that does not start because of a stop gives `ERROR` of kind `agent`.
- AC-401.4 THE orchestrator SHALL NOT lower a threshold, turn off a check or add a tool to the target repository.
- AC-401.5 IF the checkout folder of the part is missing WHEN the code gates start THEN THE orchestrator SHALL run no gate and SHALL report a `permanent` failure that names the folder, so the Team Lead does not retry it.
- AC-401.6 WHEN the approved profile has `commands.install` THE orchestrator SHALL run it in the checkout of a part before an agent changes code there, and before Gates 2 to 4, once for each state of that checkout (D-120). The state is the command and the names and content of the build and lock files, which are the files of the `dependencies` patterns of `test-patterns.yaml`. THE command SHALL use the profile env, the time limit `timeouts.install` and the stop signal of the run. THE orchestrator SHALL NOT run it for the checkout of a review request (AC-320.4). A failure before an agent run is logged and does not stop the agent.
- AC-401.7 WHEN `commands.install` fails before the gates THE first gate of 2 to 4 SHALL be `FAILED` on a non-zero exit code, or `ERROR` as in AC-401.3, with a reason that names `commands.install`. The other gates of 2 to 4 SHALL NOT run and SHALL be `NOT_VERIFIED`. Gate 5 still runs.

#### FR-402 Gates 0 and 1
- AC-402.1 Gate 0 SHALL pass only WHEN every `dorChecks[]` item has `passed: true` and `questions[]` is empty.
- AC-402.2 THE Gate 1 script SHALL fail WHEN a mandatory section of the spec kind is missing or empty. Feature: `API Endpoints`, `Data Models`, `Error Handling`, `Test Scenarios`, `Acceptance Criteria`, `Out of Scope`. Bug: `Symptom`, `Root Cause`, `Fix`, `Verification`. A section with the text `Not applicable: <reason>` passes. `gates.spec.sections` replaces the defaults. WHEN the spec has parts, each part needs the sections, else the root document.
- AC-402.3 THE Gate 1 script SHALL fail on `TBD`, `TODO`, `???`, empty placeholders `<...>`, and the words of `gates.spec.vagueWords` (default `fast`, `robust`, `as needed`, `etc.`, `user-friendly`, `appropriate`, `scalable`) when the same sentence has no number. The script does not check code blocks and inline code. The digits of an ID such as `AC-001.1` are not a number.
- AC-402.4 THE Gate 1 script SHALL find the IDs of D-33 (`REQ-001`, `AC-001.1`, `TC-001`) and SHALL fail WHEN an acceptance criterion has no test case, a test case has no acceptance criterion, or a decision `DEC-NNN` of `decisions.md` is not referenced. A test case that needs a `Covers` link is a table row or a list item that starts with `TC-NNN`. A Markdown heading such as `### TC-001` is a detail heading only and SHALL NOT count as a test case without a criterion.
- AC-402.5 WHEN the script passes THE orchestrator SHALL run `review-spec` with only the spec and the knowledge files (no issue history), and Gate 1 SHALL pass only with no `CRITICAL` or `HIGH` finding.
- AC-402.42 (D-162) THE Gate 1 script SHALL fail WHEN two or more parts of the spec have the same number. The finding names the number and the titles of these parts.

#### FR-403 Gate 2
- AC-403.1 THE gate SHALL run `commands.format` and then `commands.lint` in the checkout, and SHALL be `FAILED` on a non-zero exit code.
- AC-403.2 WHEN the format command changed files THE orchestrator SHALL keep the changes and commit them with the part.

#### FR-404 Gate 3
- AC-404.1 BEFORE Gate 3 THE orchestrator SHALL delete the file of `coverageReport` and the test result folders of `testResults` from the profile. A path outside the checkout, the folder `.git` (or a path under it, without case), a path that has tracked files, or a path in a submodule or another git repository below the checkout root (the path itself or a folder above it has its own `.git` file or folder) SHALL NOT be deleted, and the gate SHALL be `ERROR` with the reason. A failed `git ls-files` counts as tracked. A folder with untracked files is deleted, when it is not in such a repository. THE checks SHALL use the real path on disk (links resolved, the stored letters), and that same path is deleted, so a link cannot lead to tracked files or into `.git`. Tracked files SHALL be compared without case. A path whose last name is a link loses only the link. A blank path and the checkout root are refused too.
- AC-404.2 IN fix rounds THE gate SHALL run `commands.fastTest`. WHEN it has `{module}`, it runs once for each changed module of `modules` and stops at the first failure. WHEN no changed module is known, `fullCheck` runs instead, and without `fullCheck` the check is `NOT_VERIFIED`. Before the PR it SHALL run `commands.fullCheck` once. With `autonomy: build-only`, `commands.build` replaces both (AC-312.7). A program with a relative path is looked for in the checkout.
- AC-404.3 THE PR report SHALL list the test groups of `skipTests` as "not run".
- AC-404.4 WHEN `fullCheck` fails before the PR THE part SHALL go to `FIXING`, and the round SHALL count in the gate loop.

#### FR-405 New code coverage
- AC-405.1 THE core SHALL compute the new code coverage as covered added lines divided by coverable added lines of the git diff against the merge base, using the `CoverageReader` of `coverageFormat`. THE diff SHALL be read with fixed prefixes (`a/` and `b/`), with `--text` (so an attribute of the repository cannot hide a file as binary), without external diff drivers and text conversion, and with the system attributes disabled (D-37). It SHALL be read once per round for Gates 3 and 6, after Gate 2 and before Gate 3, so that the build output of the tests is not in it. Gate 5 reads its own diff (AC-408.9). The diff is of the working tree against the merge base. It also has the untracked files that git does not ignore.
- AC-405.2 WHEN the value is under `gates.newCodeCoverage` (default 90 %) THE gate SHALL be `FAILED`. WHEN no added line is coverable, the check is `PASSED`, unless AC-405.3 applies.
- AC-405.3 IF no installed reader has the format, or the report file is missing after the build, THEN the check SHALL be `NOT_VERIFIED` and the report SHALL name the missing reader or file. A profile without `coverageFormat` or `coverageReport` also gives `NOT_VERIFIED`. A report that cannot be read gives `ERROR`. IF no other rule makes the check fail, and a changed file is not in the report although the report has files with the same extension, THEN the check SHALL also be `NOT_VERIFIED` and SHALL name such files (at most 20 names and the number of the others), because a skipped file must not give `PASSED`. A file counts only when it has added lines. Deleted files, test files (the test patterns of Gate 5 and the test source folders `src/test`, `src/testFixtures` and `src/*Test`), `generatedPaths` of the profile, `package-info.java` and `module-info.java` do not count. Other files without coverable code (for example a Java interface or an annotation) do count, because the gate cannot tell them from a file that the report lost. THE same `NOT_VERIFIED` SHALL apply to a new file whose lines are not known (AC-408.8) and whose extension the report has, also when the report has the file.

#### FR-406 CRAP score
- AC-406.1 THE core SHALL compute `CRAP = CC² × (1 − coverage)³ + CC` for each method that overlaps a changed line, with `CC` from the coverage model, else from `commands.complexity` output (JSON lines `{ "path", "method", "firstLine", "complexity" }`). A method overlaps a changed line WHEN an added line is between its first line and its last line with code. A row of `commands.complexity` belongs to a method by its first line, else by its name WHEN only one row of the file has this name. IF the command fails, the check is `ERROR`.
- AC-406.2 WHEN a method has a CRAP score over `gates.maxCrap` (default 8) THE gate SHALL be `FAILED`, and the excerpt of the gate report (which the fix agent reads) SHALL list the methods sorted by CRAP score, highest first.
- AC-406.3 IF changed methods exist and none has complexity data THEN THE CRAP check SHALL be `NOT_VERIFIED`. THE same SHALL apply when no method is over the limit and a changed file is not in the coverage report (the files of AC-405.3), and the reason SHALL name these files. WHEN only some changed methods have no data, a passed check gives their number.

#### FR-407 Gate 4
- AC-407.1 THE gate SHALL run `commands.architecture` and be `FAILED` on a non-zero exit code.

#### FR-408 Gate 5
- AC-408.1 WHEN the diff has more than `gates.maxDiffLines` (default 1000) added plus deleted lines THE gate SHALL be `FAILED`. A NUL byte SHALL NOT take a source or test file out of this limit or out of the other checks of the diff. THE lines of a file that git tracks SHALL count, also when the file is binary. A new file that git does not track yet SHALL be read and counted the same way, unless it has a NUL byte and its name has an ending of a known binary format (for example `.png`, `.pdf` or `.jar`). The lines of such a file are not read and count as 0.
- AC-408.2 WHEN the diff changes a file under `.github/`, a path of `protectedPaths`, a path of `overrides.md` or a generated folder THE gate SHALL be `FAILED`. A rename counts with its old and its new path. An entry without a wildcard also covers the files below a folder of that name.
- AC-408.3 WHEN the diff deletes a test file, lowers the number of test cases of a test file, or adds a skip marker (patterns per language in `test-patterns.yaml` of core-engine: for example `@Disabled`, `@Ignore`, `it.skip`, `@pytest.mark.skip`) THE gate SHALL be `FAILED`. The gate SHALL also fail WHEN a test file is renamed to a name that is not a test file name. A test case in a comment SHALL NOT count, also when the diff adds only the start and the end of a block comment around old tests, so THE gate SHALL compare the old and the new text of each changed test file. In Python a triple quoted string is such a comment. A comment mark inside a string or a regular expression SHALL NOT start a comment. A changed test file whose old or new text is over 2 MB, and the files after the texts of the changed test files reach 50 MB together, are not compared. THE `tests` check SHALL then be `NOT_VERIFIED` and name them, unless it fails. THE time of the comparison SHALL grow with the size of the texts only, also for a text made to be slow, because the author of a reviewed pull request writes these files and the comparison blocks the process.
- AC-408.4 THE gate SHALL scan the diff, without its removed lines (AC-408.12), with `gitleaks stdin --redact --ignore-gitleaks-allow` (D-14), so a `gitleaks:allow` comment hides nothing, and an allowlist of the base config still works. WHEN a leak is found it SHALL be `FAILED` with the file and line, and SHALL NOT log the secret. THE scan SHALL use the `.gitleaks.toml` of the base commit (`git show <merge base>:.gitleaks.toml`), written to a temp file outside the checkout and given with `--config`, and never the file of the checkout, because the agent can write it (D-48). WHEN the base commit has no such file THE scan SHALL use the defaults of gitleaks. THE program SHALL run in a temp folder, which also holds the report, and the folder SHALL be deleted after the scan.
- AC-408.5 WHEN the diff of a build or lock file adds a dependency THE gate SHALL run `commands.licenses`, and IF that command is empty THEN the check SHALL be `NOT_VERIFIED`.
- AC-408.6 WHEN the diff changes a file that is not in the `touches` list of the part plan (files changed by the format command, and lock files whose build file is in `touches`, do not count) THE gate SHALL be `FAILED`, and WHEN the file is in the `touches` of another running part, THE orchestrator SHALL add a dependency and stop the later part (FR-308). IF the plan of the part has no tasks (its plan files are missing, for example after the work folder was rebuilt) THEN the `touches` check SHALL be `NOT_VERIFIED` with the reason, and no file SHALL fail it, because a fix agent can not repair a missing plan.
- AC-408.7 THE gate SHALL also scan each added or changed file that is binary (a NUL byte in its first 8000 bytes, or listed as binary in the diff, for example a new large file or an archive) with `gitleaks dir` in a temp folder outside the checkout, with the same config as AC-408.4 and `--max-archive-depth 3`. THE folder SHALL hold a raw copy of the file and a text copy (ending `.txt`) of its printable runs (at least 8 characters), so a key inside a compiled file and a key inside an archive are found. THE copy names SHALL come from a number, never from the path, so two paths cannot meet in one name. A leak SHALL be `FAILED` with the path and no line. A file over 50 MB, and a binary file that is reached through a link, SHALL NOT be scanned, and then the check SHALL be `NOT_VERIFIED` and name the file, unless a leak was found. A symbolic link itself is not copied, because its target text is part of the diff of AC-408.4. A file that cannot be copied for the scan (for example an unreadable file) SHALL give `ERROR` and name the file.
- AC-408.8 THE checks of the gates SHALL see the lines of a new file that git does not track yet also when the file is too large for the diff text (over 1 MB), for example for a skip marker, a new dependency or coverage. THE lines of all such files of one diff SHALL be kept only up to 50 MB and 100,000 lines together, so they cannot use all the memory. Above a limit the lines of a file are counted and not kept, and the lines of a file that cannot be read are not known. A check that needs such lines SHALL NOT pass: `tests` is `NOT_VERIFIED` for a test file unless another test problem fails it, coverage and CRAP follow AC-405.3, and a build or lock file counts as adding a dependency (AC-408.5). THE size check still counts the lines. THE lines of a binary file of AC-408.1 are not read.
- AC-408.9 Gate 5 SHALL read its own diff after Gates 2 to 4, with the rules of AC-405.1, so it checks each file that goes into the commit. A file that a build or a test writes and that git does not ignore SHALL count like a change of the agent (D-142).
- AC-408.10 WHEN a part becomes `BLOCKED` and gates of its last gate run are `FAILED` or `ERROR` THE block report SHALL name each such gate with its reason (the rule and the files), and it SHALL reach the notification and the tracker. The `touches` check SHALL name at most 20 files and the number of the others. WHEN the `touches` check failed, the report SHALL say how to fix it (add a requirement to the story, for example that the files go into `.gitignore` or that the build removes them, then `resume`), and the action of the notification SHALL name Gate 5 and the files outside the plan.
- AC-408.11 AFTER a `resume` of a part THE units `implement-part`, `fix-gate` and `fix-findings` and the reviews of Gate 6 SHALL get the text and the comments of the story, read again, as the context file `story-after-resume.md`. WHEN the part was blocked with a failed `touches` check THE `touches` check of that part SHALL afterwards also accept `.gitignore` files and the build and lock files of AC-401.6.
- AC-408.12 THE text for `gitleaks stdin` SHALL be the diff without its removed lines and without the text after the second `@@` of a hunk header, which git copies from the old file. So a story that removes a leaked secret passes, and a finding still names the file and line of the new file (D-163).
- AC-408.13 THE scan SHALL still find a secret in the added lines: a secret of many lines such as a private key, a line that moved, a secret that leaves one file and comes into another, a new line of a renamed file and a line with a `gitleaks:allow` comment. A secret that the diff has in no added line SHALL NOT be a finding, for example in a file that only got a new name. A secret of many lines can be missed when a part that the rule needs is in an unchanged line, for example a new body between the old first and last line of a private key. Binary files are scanned whole (AC-408.7).

Glob rules (D-49): THE matcher for `protectedPaths`, `generatedPaths`, the paths of `overrides.md`, `touches`, `appliesTo` of review checks and the patterns of the inventory (FR-502) SHALL support `*` (no `/`), `**`, `**/` (zero or more folders), `?` and `{a,b}`. A pattern that ends with `/` matches every file below that folder. The matching time SHALL grow with the pattern length times the path length only, so a pattern from an agent cannot make it slow. A pattern with more than 64 brace options or more than 512 characters is not a real glob. It SHALL match every path in a list where a match is the careful answer (protected paths, conflicts between parts, `appliesTo`), and no path in `touches` and in the `generatedPaths` of the new code coverage, where a match allows or hides a change (D-139).

#### FR-409 Gate 6
- AC-409.1 THE gate SHALL run `review-code-spec` and `review-code-standards` in separate read-only runs, plus one run per plugin review check whose `appliesTo` matches a changed file. After a stop no review starts, and the gate is `ERROR`.
- AC-409.2 THE orchestrator SHALL drop a finding without `ruleId` and log it.
- AC-409.3 THE review input SHALL have the results of Gates 2 to 5, and the reviews SHALL NOT report what Gates 2 to 5 already check.
- AC-409.4 THE gate SHALL be `FAILED` WHEN `review-code-spec` or `review-code-standards` leaves at least one `CRITICAL` or `HIGH` finding. Findings of plugin review checks never fail the gate (AC-607.2). `MEDIUM` and `LOW` findings SHALL go to the PR report only.

#### FR-410 Fix agent input
- AC-410.1 WHEN Gate 6 failed, THE `fix-findings` prompt SHALL get the `CRITICAL` and `HIGH` findings. ELSE THE `fix-gate` prompt SHALL get, for the first failed gate, the failed command, the reason followed by the log excerpt of at most 200 lines (the lines with `error`, `fail` or `exception` without regard to case and their 5 neighbor lines first, then the last lines), and the tasks of the plan, each as its own variable (`failedCommand`, `logExcerpt`, `tasks`).

#### FR-411 Round limits
- AC-411.1 THE orchestrator SHALL keep one counter per loop (gates and AI review, CI checks, bot comments, rebase), compare each with `limits.maxFixRounds` (default 3), and at the limit set the part to `BLOCKED`, except the bot comment loop, which continues to `HUMAN_REVIEW` (AC-313.4).

#### FR-412 Gate report
- AC-412.1 THE gate report SHALL be Markdown with one row per gate (status, command, duration, reason), the spec findings and the standards findings in separate lists, the tests not run, and warnings (missing or old best-practices files, `NOT_VERIFIED` checks). Findings of plugin review checks are in their own list. A profile with `autonomy: unverified` gives a warning. WHEN the cost check of the story was `NOT_VERIFIED` (AC-703.5), the pull request report SHALL have a warning that says so.
- AC-412.2 WHEN the tokens of the story are known (AC-608.9), THE gate report of a pull request SHALL end with one line `Agent tokens of the story: <tokens>.` after the warnings, for example `Agent tokens of the story: 12,345 input, 678 output.` THE line SHALL be written by `renderGateReport` only, from the option `usage`. WHEN the tokens are not known, THE report SHALL have no such line. The line has no money sign, and it is the same WHILE `localModel` is set.
- AC-412.3 WHEN the run counts of the story are known (AC-608.10), THE gate report of a pull request SHALL include one line `Agent runs of the story: <runs>.` after the warnings (and after the tokens line when `usage` is also given), for example `Agent runs of the story: 12 runs, 2 repairs, 3 failed.` THE line SHALL be written by `renderGateReport` only, from the option `runStats`. WHEN `runStats` is not set, THE report SHALL have no such line. It is the same WHILE `localModel` is set.

## 3. Design

### 3.1 Profile commands

`profile.md` front matter `commands`: `install`, `format`, `lint`, `build` (runs only with `autonomy: build-only`), `fastTest` (with `{module}`), `fullCheck`, `architecture`, `complexity`, `licenses`. The optional `install` command installs the dependencies before the profile check of AC-504.5 and in the checkout of a part (AC-401.6). Other keys: `coverageReport`, `coverageFormat`, `testResults[]`, `skipTests[]`, `protectedPaths[]`, `generatedPaths[]`, `modules[]`, `humanReviewAreas[]`, `commitFormat`, `autonomy`, `timeouts` (minutes per command, default 30, `fullCheck` 60, and `gitleaks` for the secret scans).

### 3.2 File layout

| File | Content |
|---|---|
| `src/gates/runner.ts`, `result.ts`, `types.ts`, `rounds.ts` | Order, results, `ERROR` mapping, FR-411 |
| `src/gates/spec-check.ts`, `spec-gates.ts` | Gates 0 and 1 |
| `src/gates/commands.ts`, `tools.ts`, `install.ts` | Commands, timeouts, Gates 2 and 4, install |
| `src/gates/gate3.ts`, `clean.ts`, `modules.ts`, `coverage.ts`, `crap.ts`, `uncovered.ts` | Gate 3 |
| `src/gates/diff.ts`, `diff-paths.ts`, `format-changes.ts`, `glob.ts` | Diff and globs |
| `src/gates/gate5.ts`, `safety.ts`, `comments.ts`, `test-sources.ts`, `secrets.ts`, `secrets-binary.ts`, `patterns.ts`, `test-patterns.yaml` | Gate 5 |
| `src/gates/review.ts` | Gate 6 runs and finding checks |
| `src/gates/excerpt.ts`, `report.ts` | FR-410, FR-412 |

### 3.3 Test seams

| Unit | Signature | Test doubles |
|---|---|---|
| Gate runner | `runGates(input: GateInput, deps: { exec; coverage: CoverageReader[]; agents: ReviewRunner; clock; mask; logger? }): Promise<GateResult[]>` | Fake `exec` with scripted exit codes and output, fake `UnitRunner` with recorded findings |
| Spec check | `checkSpec(files: SpecFiles, kind: StoryKind, decisions: string, cfg): Finding[]` | none |
| Coverage | `newCodeCoverage(model: CoverageModel, diff: FileDiff[]): number \| undefined` | none |
| CRAP | `crap(cc: number, coverage: number): number` | none |
| Safety | `checkSafety(diff: FileDiff[], profile, plan, others: PlanTouches[], options: SafetyOptions): GateResult` | none |
| Excerpt | `excerpt(log: string, max: number): string` | none |

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-401 | AC-401.1, AC-401.2 | profile without `architecture` | run gates | Gate 4 `NOT_VERIFIED`, reason "no command in profile" |
| TC-402 | AC-401.3, AC-401.5 | fake `exec` throws `ENOENT` for the lint tool, and `gitleaks` exits 1. Also a checkout folder that is missing, refused cleanup paths of Gate 3 and a failed `git ls-files` | run gates | Gate 2 `ERROR`, Gate 5 `ERROR`, no fix action. A missing folder gives a `permanent` error that names it and runs no command. A refused path gives a `permanent` gate error, also next to a `transient` one, and the failed `git ls-files` a `transient` one |
| TC-403 | AC-402.1 | `dorChecks` with one `passed: false` | Gate 0 | `FAILED` |
| TC-404 | AC-402.2 | feature spec without `Data Models`, and one with `## Data Models` and `Not applicable: no data` | Gate 1 script | first fails naming the section, second passes |
| TC-405 | AC-402.3 | sentences "The API must be fast." and "The API must be fast: p95 under 200 ms." | Gate 1 script | first is a finding, second is not |
| TC-406 | AC-402.4 | `AC-002.1` without a test case, `DEC-003` not referenced. Also a table row `TC-001` with `AC-001.1` and a heading `### TC-001` with detail text | Gate 1 script | two findings for the first case. No finding for the heading when the table row has `Covers` |
| TC-407 | AC-402.5 | script passes, `review-spec` returns one `HIGH` | Gate 1 | `FAILED`, the run got no issue comments in its context |
| TC-408 | AC-403.1, AC-403.2 | format changes 2 files, lint exits 0 | Gate 2 | `PASSED`, the 2 files are in the commit list |
| TC-409 | AC-404.1, AC-404.2, AC-404.4, AC-405.1 | profile `fastTest: mvn -pl {module} -am test`, fix round in module `api`, old `jacoco.xml` present, and later a failing `fullCheck`. Also a profile path `.git` and a path with tracked files, the same places through a committed link or with another case, a path in a submodule and in another git repository below the checkout root, and a test that writes build output | Gate 3 | old file deleted before the run, command `mvn -pl api -am test`. The failing `fullCheck` gives `FIXING` and gate round +1. `.git`, the tracked path and the paths in another repository are not deleted and give `ERROR`, also through a link or with another case. The build output is not in the diff of Gate 3, and the `touches` check of Gate 5 fails on it (AC-408.9) |
| TC-410 | AC-404.3 | `skipTests: [smoke]` | report | line "smoke: not run" |
| TC-411 | AC-405.1, AC-405.2 | 10 coverable added lines, 8 covered, threshold 90 | coverage | 80 %, `FAILED` |
| TC-412 | AC-405.3, AC-406.3 | `coverageFormat: lcov`, no lcov reader. Also a changed `.kt` file that the report with `.kt` files does not have, and new test, generated and `package-info.java` files | Gate 3 | coverage `NOT_VERIFIED`, report names "no CoverageReader for lcov". The missing file gives coverage and CRAP `NOT_VERIFIED` with its name, the other files keep `PASSED` |
| TC-413 | AC-406.1 | CC 4, coverage 0.5 | `crap` | 6.0 |
| TC-414 | AC-406.2 | methods with CRAP 30, 12, 5 | Gate 3, then the gate report | `FAILED`, the report excerpt lists 30 then 12 |
| TC-415 | AC-406.3 | model without complexity, no `complexity` command | Gate 3 | CRAP `NOT_VERIFIED` |
| TC-416 | AC-407.1 | architecture command exits 1 | Gate 4 | `FAILED` |
| TC-417 | AC-408.1, AC-408.2 | diff of 1001 lines, and a diff of `.github/workflows/ci.yml` | Gate 5 | both `FAILED` with the reason |
| TC-418 | AC-408.3 | a test diff that adds `@Disabled` | Gate 5 | `FAILED` naming the file |
| TC-419 | AC-408.4 | `gitleaks` exits 3 with a report of one leak | Gate 5 | `FAILED` with file and line, the log has no secret value |
| TC-420 | AC-408.5 | `pom.xml` adds a dependency, no `licenses` command | Gate 5 | license check `NOT_VERIFIED`, gate not failed by it |
| TC-421 | AC-408.6 | diff changes `B.kt`, not in `touches`, and `B.kt` is in the plan of running part 3. A second case: the plan of the part has no tasks | Gate 5 | `FAILED`, action to add dependency and stop part 3. Second case: the `touches` check is `NOT_VERIFIED`, no conflict, and another failed check (a protected path) still fails the gate |
| TC-422 | AC-409.1 | review check with `appliesTo: ["**/*.kt"]` and a diff of only `.md` files | Gate 6 | the check does not run |
| TC-423 | AC-409.2, AC-409.4 | findings: one without `ruleId`, one `MEDIUM` | Gate 6 | first dropped and logged, gate `PASSED`, `MEDIUM` in the report |
| TC-424 | AC-409.3 | Gate 5 results | Gate 6 input | the context has the Gate 2 to 5 results file |
| TC-425 | AC-410.1 | a log of 5000 lines with one `ERROR` at line 1200 | `excerpt` | at most 200 lines, the error line and its 5 neighbors included |
| TC-426 | AC-411.1 | each of the four loops at its limit | decide | gates, CI and rebase loops give `BLOCKED`, the bot loop gives `HUMAN_REVIEW` |
| TC-427 | AC-412.1 | gate results with spec and standards findings | report | two separate lists and one row per gate |
| TC-428 | AC-401.4 | profile `fullCheck: mvn clean verify` | run gates | fake `exec` records exactly `mvn clean verify` (no added flag such as `-DskipTests` or `-Djacoco.skip`), and the gate runner writes no file in the checkout |
| TC-429 | AC-408.7 | a new file `assets/data.bin` with NUL bytes and a made-up access key inside, a file over the limit, a binary file below a linked folder, two paths whose copy names would meet, an unreadable file | Gate 5 | `gitleaks dir` runs in a temp folder with the raw copy and the printable text, the leak is `FAILED` with the path and no line, the large file and the file below the linked folder are skipped and named, both colliding paths are scanned, the unreadable file gives `ERROR` |
| TC-430 | AC-412.2 | `renderGateReport` and `composePrBody` with a usage of 12,345 input and 678 output tokens and a cache read number of 0, then without a usage. A pull request body made by `open-or-update-pr` for a story whose run log has no tokens, then with two `agent-run-end` events with tokens | report, pull request | one line `Agent tokens of the story: 12,345 input, 678 output.` after the warnings and no money sign, no line without a usage, and in the body of the pull request the sum of the two events (the second body replaces the first) |
| TC-431 | AC-412.3 | `renderGateReport` and `composePrBody` with `runStats` of 12 runs, 2 repairs and 3 failed, then without `runStats`. A pull request body made by `open-or-update-pr` for a story whose run log has no agent runs, then with valid, repair and failed `agent-run-end` events | report, pull request | one line `Agent runs of the story: 12 runs, 2 repairs, 3 failed.` after the warnings (and after the tokens line when both are set), no line without `runStats`, and the counts from the run log in the pull request body |
| TC-432 | AC-401.6 | a profile with `commands.install`, gate runs on one checkout with no change, a code change, a changed, new and deleted build or lock file, a new checkout and another command. Also a link where the state is saved | run gates | the command runs before the first gate command, again only for a new state, and the state is not written through the link |
| TC-433 | AC-401.7 | `commands.install` exits 1, and one that times out | run gates | Gate 2 `FAILED` with the command and its output, Gates 3 and 4 do not run, Gate 5 runs. The timeout gives `ERROR` of kind `transient` with the limit of `timeouts.install` |
| TC-434 | AC-401.6 | the checks of a review request, Gate 6, and a profile that is not approved | gate adapter | `commands.install` does not run |
| TC-435 | AC-401.6 | `implement-part` of a part with a checkout, a failing install, then the gates on the same state | the executor, the gate adapter | the install runs before the agent, a failure does not stop the agent, the gates do not run it again |
| TC-436 | AC-401.6 | a run that was stopped | the gate adapter, `run-code-gates` | `commands.install` gets the stop signal, and no outcome is saved, so the gates run again |
| TC-437 | AC-408.3 | old tests that get a new block comment around them (JavaScript, Java, Kotlin, Python), also in a renamed file. A second case: comment marks inside strings, a regular expression and a line comment | Gate 5 | the first is `FAILED` with fewer test cases, the second is `PASSED` |
| TC-438 | AC-408.8 | an untracked test file and `package.json` over 1 MB with a skip marker and a new dependency, and such a file with a NUL byte and a binary name | the diff, Gate 5 | the lines are read and are not in the diff text, the gate is `FAILED` and sees the dependency. The binary file has no lines |
| TC-439 | AC-408.1 | files like a PNG (NUL bytes and over 1000 line ends) that a commit adds, a later change and a delete, a new one that git does not track, and a text file | the diff, Gate 5 | the files that git tracks count their lines, the new one with the name `.PNG` counts 0, and the size check is `FAILED` |
| TC-440 | AC-408.2, AC-408.6, AC-405.3 | a pattern with 7 brace groups in `touches`, in `touches` of another part, in `protectedPaths` and in `generatedPaths` | `checkSafety`, the files that are not in the coverage report | the file is not in `touches`, the conflict and the protected path are found, and the new file still counts for coverage |
| TC-441 | AC-412.1, AC-703.5 | a pull request of a story, first without and then with the `budget-not-verified` mark | `open-or-update-pr` | only the second body has the warning that the story cost limit is not verified |
| TC-442 | AC-408.1, AC-408.3 | a tracked source file with a NUL byte and 600 changed lines, a new source file with a NUL byte and 600 lines, and new test files with a NUL byte and a skip marker, one of them over 1 MB | the diff, Gate 5 | all their lines are read and counted, the size check and the test check are `FAILED` |
| TC-443 | AC-408.8, AC-408.5 | untracked files over 1 MB: a log of 99,999 lines, then `package.json` with a new dependency and a test file with a skip marker. A second case: a log of 600,000 lines and a test file over 50 MB | the diff, Gate 5 with `maxDiffLines` over the count, then with the default | the log is kept and the later files are counted and not kept: `tests` and `licenses` are `NOT_VERIFIED`, the gate does not pass. Second case: nothing is kept, the size check is `FAILED`, `tests` and `secrets` are `NOT_VERIFIED` |
| TC-444 | AC-405.3, AC-406.3, AC-408.8 | new source files with over 100,000 lines, one that the report has and one that it does not have, and such a data file | Gate 3 | coverage and CRAP are `NOT_VERIFIED` and name the two source files, not the data file |
| TC-445 | AC-408.3 | a changed test file over 2 MB that gets a block comment around its test, and 13 changed test files with almost 2 MB of old and new text each | Gate 5 | `tests` is `NOT_VERIFIED` and names the file over 2 MB, and in the second case only the last file |
| TC-446 | AC-408.3 | texts of 128 KB with many comment openers without an end, nested openers with one end, strings, templates and classes without an end. A second case: a comment after each kind of literal or comment without an end | the comment reader | each text is read in under 2 s, and the later comments are found |
| TC-450 | AC-408.9 | `fullCheck` writes a file under `.github/`, `architecture` writes a file with a token | run gates | Gate 5 `FAILED` for the protected path and `touches`, and the secret scan reads the new file |
| TC-451 | AC-408.10 | 23 new files outside `touches` | Gate 5 | the reason of `touches` names 20 files and "3 more", and each file is a violation |
| TC-452 | AC-408.10 | a part at the round limit with a failed `touches` check, and one with a failed Gate 3 | decide | the notification and a tracker message have the gate and its reason. Only the first says how to fix files outside the plan and saves the marker of AC-408.11 |
| TC-453 | AC-408.10 | the last gate run of a part failed `touches` | the Team Lead blocks the part | the notification and the tracker message name the files and how to fix them |
| TC-454 | AC-408.11 | a part before a resume, after the resume of a `touches` block, and after another resume | `fix-gate`, then the code gates | no story file and the touches of the plan, then the story with the new comment and `.gitignore` and build files in the touches, then the story and the touches of the plan |
| TC-455 | AC-408.9, AC-408.10, AC-408.11 | a story on `node-mini` whose test command writes a file that git does not ignore | `run-once` until `BLOCKED`, the person adds a requirement to the story, `resume` | the block report in the story folder names the file and how to fix it, the fix run gets the new story text, `.gitignore` is in the pull request and the file is not |
| TC-456 | AC-408.12 | a change that removes a token and a private key: from a changed, a deleted, a renamed and a binary file. Old tokens stay in a hunk header and in a file that only gets a new name | Gate 5 | the secret scan passes, and the text for gitleaks has no removed line and no text after a hunk header |
| TC-457 | AC-408.13 | a new private key, a key that replaces lines, a moved line, a token and a key that go to other files, a renamed file with a new token, a `gitleaks:allow` comment, and a copy of a file with the git setting `diff.renames=copies` | Gate 5 with the real `gitleaks` | each secret is found in its new file |
| TC-458 | AC-408.12 | a diff with removed lines and a last line without a line end, and a report with a line of the text | Gate 5 | the violation has the file and line of the new file |
| TC-465 | AC-402.42, D-162 | a spec with the parts 1, 2 and 1, and one with the parts 1, 2 and 3 | Gate 1 script | the first has one `HIGH` finding that names the number 1 and the two titles, the second has no finding |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-401 | TC-401, TC-402, TC-428, TC-432 to TC-436 | T-08 |
| FR-402 | TC-403 to TC-407, TC-465 | T-08 |
| FR-403 | TC-408 | T-08 |
| FR-404 | TC-409, TC-410 | T-08 |
| FR-405 | TC-411, TC-412, TC-444 | T-08 |
| FR-406 | TC-413 to TC-415 | T-08 |
| FR-407 | TC-416 | T-08 |
| FR-408 | TC-417 to TC-421, TC-429, TC-437 to TC-440, TC-442, TC-443, TC-445, TC-446, TC-450 to TC-458 | T-08 |
| FR-409 | TC-422 to TC-424 | T-08 |
| FR-410 | TC-425 | T-08 |
| FR-411 | TC-426 | T-08 |
| FR-412 | TC-427, TC-441 (T-08), TC-430 (T-63), TC-431 (T-67) | T-08, T-63, T-67 |
