# Validation report: slice 03 (gates, knowledge, agent runs)

Spec notes: `docs/spec/packages/core-engine/quality-gates.md`, `knowledge.md`, `agent-runs.md`. Code: `packages/core-engine/src/{gates,knowledge,runs,prompts}` and the engine wiring that uses them. Date: 2026-10-31. No project file was changed.

## Summary verdict

**PARTIAL PASS. Do not ship until the CRITICAL and HIGH defects are fixed.** Each TC ID of the slice has at least one test. All tests pass: core-engine has 777 tests, 776 pass and 1 is skipped (Windows only). Typecheck, lint and `check:repo` pass. The unit level logic is mostly correct and well tested. The main problems are in three places:

1. Security boundaries. An agent can make orchestrator `git` run its own code while the token is in the env (git hooks or config). The owner approval of profile commands can be bypassed. Gate 5 can be bypassed with a quoted file name.
2. Production wiring. Several ACs pass their unit tests, but the engine never gives the gates or the runs the data they need: `overridePaths`, `changedModules`, knowledge versions, build credentials, profile env, and Gate 2 to 5 results for the review.
3. Some tests cover dead code (`renderGateReport`, `resolveVersions`, `readAt`, `fixInput`).

Counts over all three parts (AC rows, TC rows merged into them):

| Part | OK | PARTIAL | MISSING | WRONG |
|---|---|---|---|---|
| A Quality gates (FR-401 to FR-412) | 26 | 6 | 0 | 3 |
| B Knowledge (FR-501 to FR-512) | 27 | 9 | 0 | 2 |
| C Agent runs, prompts (FR-601 to FR-607) | 17 | 4 | 0 | 1 |
| **Total** | **70** | **19** | **0** | **6** |

Note: during the review, `packages/core-engine/src/knowledge/profile-run.ts` changed (about 16:44, it added `./` program lookup). Someone else is editing the tree. Findings on that file can be out of date.

## Defects ranked (all parts)

### CRITICAL

- **C-1 (runs, D-C0)** A token can reach agent code through git hooks or git config in the checkout. `actions/git.ts:18-20,44,55` runs `git add`, `commit` and `push` with the `gitAuthEnv` token variables in a checkout that an `edit-build` agent wrote. Hooks, `core.fsmonitor`, `core.sshCommand` and `credential.helper` are not turned off. See part C for the fix.

### HIGH

- **H-1 (knowledge)** The approval at `knowledge/service.ts:208-211` approves the current `profile.md`, not the version the owner saw. A refresh between question and answer makes "approve" run new commands. This was proved with a scratch test (`mvn deploy` ran). Ref AC-512.2, D-27.
- **H-2 (gates, D-5)** The gates read `profile.md` fresh and never check `approvals.json` (`engine/gate-adapter.ts:111`, `engine/profile-service.ts:95`). The knowledge step writes `profile.md` before approval, so a running part can run commands nobody approved. Ref D-27, AC-512.2.
- **H-3 (gates, D-1)** `gates/diff.ts:23,61-68` does not parse quoted diff headers (`diff --git "a/..." "b/..."`). A new file `.github/workflows/c"i.yml` gave Gate 5 `PASSED` in a probe. Ref AC-408.2, AC-408.3, AC-408.6.
- **H-4 (gates, D-2)** `engine/gate-adapter.ts:116-135` never passes `overridePaths`, so the `overrides.md` rule of Gate 5 is off in production. Ref AC-408.2.
- **H-5 (gates, D-4)** `engine/gate-adapter.ts:128` always passes `changedModules: []`, so Gate 3 runs `mvn -pl . -am test` (root only) or a broken Gradle command. Ref AC-404.2.
- **H-6 (knowledge)** `resolveVersions` and `readAt` (`knowledge/service.ts:172-190`) have no caller. Later steps read the current knowledge, not the recorded versions. There is no `knowledge-changed` event or PR line in github-actions mode. Ref AC-501.2, AC-508.1, AC-508.2.
- **H-7 (knowledge)** Symlinks and FIFOs in the repository are followed (`knowledge/source-git.ts:56-58`, `context-files.ts:36-37`, `runs/run-dir.ts:40`). This can hang the step, or point the agent to a secret outside the repository. Possibly MEDIUM, because the agent can read the home folder anyway. Ref AC-501.3.

### MEDIUM and LOW

These are listed in parts A, B and C below. In short:
- A: D-3, D-6 to D-11
- B: four MEDIUM items
- C: D-C1 to D-C4 MEDIUM, D-C5 to D-C10 LOW

The MEDIUM items with the most weight:
- C D-C1: a failed plugin review check makes Gate 6 `ERROR` (AC-607.2 WRONG).
- C D-C2: the git wrapper can be passed with `git -c alias.ci=commit ci` (verified).
- C D-C3: build credentials and the profile env never reach agent runs.
- A D-6: the gate splits profile commands differently from the approved grammar.
- A D-7: Gate 6 gets an empty Gate 2 to 5 table.

## Spec ambiguities (all parts)

- Git hooks and git config written by an agent are not in the threat model of D-29 or FR-606. The spec should say that orchestrator `git` calls in an agent checkout turn off hooks and command-running config.
- AC-606.1 keeps the real `HOME`. Tools such as `gh` (`~/.config/gh/hosts.yml`), `~/.git-credentials`, `~/.netrc` and `~/.npmrc` can hold tokens there. So "no credentials in the agent environment" (D-29) holds only for env variables. The spec should decide between a temp `HOME` per run and an accepted residual risk.
- AC-606.1 names "the build credentials named in the config", but no config key is defined in the spec.
- AC-606.3 names only `git commit` and `git push`. Aliases, `merge`, `cherry-pick`, `am`, `rebase` and `commit-tree` also make commits.
- AC-606.6 checks `git status --porcelain`, so ignored files (`build/`, `.env`) and files outside the checkout and run directory are not seen.
- AC-607.1 says "the Quality Engineer (or the role of the check)", but a check also names a prompt that has its own `role`. It is not clear which one wins.
- AC-409.4 and AC-607.2: the code follows AC-607.2 (plugin HIGH findings do not fail Gate 6). See gates A-2.
- Gates A-1, A-3 to A-7 and knowledge ambiguities are listed in parts A and B.

---
## Part A: Quality gates (quality-gates.md, FR-401 to FR-412, TC-401 to TC-428)

Paths are under `packages/core-engine/`. All 28 TC IDs have tests. 77 gate tests pass.

### Traceability

| AC/TC | Code | Test | Verdict |
|---|---|---|---|
| AC-401.1 / TC-401 | src/gates/result.ts:31, types.ts:96 | commands.test.ts "TC-401 a profile without architecture..." | OK |
| AC-401.2 / TC-401 | tools.ts:99,104, commands.ts:10 | "TC-401 an empty command string counts as missing" | OK |
| AC-401.3 / TC-402 | tools.ts:78-83, secrets.ts:55-58, result.ts:37 | "TC-402 a tool that cannot start...", "TC-402 a timeout..." | OK |
| AC-401.4 / TC-428 | tools.ts:63, runner.ts | "TC-428 the exec call is exactly..." | OK |
| AC-402.1 / TC-403 | spec-check.ts:24 | spec-check.test.ts "TC-403 ..." | OK |
| AC-402.2 / TC-404 | spec-check.ts:73-88 | 4 TC-404 tests | OK (a section with only a sub-heading counts as filled, LOW) |
| AC-402.3 / TC-405 | spec-check.ts:98-113 | 2 TC-405 tests | PARTIAL: line 107 skips the vague word check for any sentence with a digit, and every AC line has digits in its ID. `- AC-001.1 The API must be fast.` gives no finding (probe) |
| AC-402.4 / TC-406 | spec-check.ts:115-142 | 2 TC-406 tests | OK (`text.includes(id)` lets `DEC-0010` count as a use of `DEC-001`, LOW) |
| AC-402.5 / TC-407 | spec-gates.ts:35-67 | 3 TC-407 tests | OK |
| AC-403.1 / TC-408 | commands.ts:19-28 | 2 TC-408 tests | OK |
| AC-403.2 / TC-408 | commands.ts:22-24, format-changes.ts, actions/git.ts:41 | TC-408 | OK |
| AC-404.1 / TC-409 | gate3.ts:23-38 | "TC-409 old reports are deleted..." | OK |
| AC-404.2 / TC-409 | gate3.ts:40-47 | TC-409 module tests | WRONG in product: engine/gate-adapter.ts:128 passes `changedModules: []` (H-5) |
| AC-404.3 / TC-410 | gate3.ts:134, actions/pr-body.ts:50 | 2 TC-410 tests | OK |
| AC-404.4 / TC-409 | rounds.ts:45, workflow/code-steps.ts:103 | TC-409 | OK |
| AC-405.1, AC-405.2 / TC-411 | coverage.ts:18-34, gate3.ts:82-88, diff.ts:127 | TC-411 | OK |
| AC-405.3 / TC-412 | gate3.ts:66-80 | 2 TC-412 tests | OK |
| AC-406.1 / TC-413 | crap.ts:15-17,49-68 | TC-413 | OK (only added lines count as changed, LOW) |
| AC-406.2 / TC-414 | crap.ts:67, gate3.ts:99-108, excerpt.ts:62 | TC-414 | PARTIAL: `fixInput` is never called in production, the CRAP list never reaches the fix agent (D-9) |
| AC-406.3 / TC-415 | gate3.ts:101 | TC-415 | OK |
| AC-407.1 / TC-416 | commands.ts:31 | TC-416 | OK |
| AC-408.1 / TC-417 | safety.ts:24 | 2 TC-417 tests | OK (see D-3) |
| AC-408.2 / TC-417 | safety.ts:33-51 | TC-417 | WRONG in product: no `overridePaths` (H-4), quoted paths escape (H-3) |
| AC-408.3 / TC-418 | safety.ts:57-70, test-patterns.yaml | 2 TC-418 tests | PARTIAL: renaming a test file to a name outside the patterns passes (probe, D-10) |
| AC-408.4 / TC-419 | secrets.ts:69-82 (D-14 flags plus `--redact`) | TC-419 | PARTIAL: binary and large files are never scanned (D-3). The test checks only `:\d+` |
| AC-408.5 / TC-420 | safety.ts:100-120, gate5.ts:49-53 | 3 TC-420 tests | OK (pattern gaps, LOW) |
| AC-408.6 / TC-421 | safety.ts:87-98, code-steps.ts | 3 TC-421 tests | PARTIAL: the old path of a rename is not checked against `touches`, quoted paths escape |
| AC-409.1 / TC-422 | review.ts:64-72 | 2 TC-422 tests | OK |
| AC-409.2 / TC-423 | review.ts:20-43 | TC-423 | OK |
| AC-409.3 / TC-424 | review.ts:79-81 | TC-424 | WRONG in product: Gate 6 runs alone (`gates: [6]`, gate-adapter.ts:115), so `gate-results.md` holds only the header (D-7) |
| AC-409.4 / TC-423 | review.ts:91 | TC-423 | OK (see ambiguity A-2) |
| AC-410.1 / TC-425 | excerpt.ts:34-54 | 3 TC-425 tests | OK ("failed command" lists every command of the gate, LOW) |
| AC-411.1 / TC-426 | rounds.ts:21-24 | 2 TC-426 tests | OK |
| AC-412.1 / TC-427 | report.ts:51 | TC-427, TC-410 | PARTIAL: `renderGateReport` is dead code. The real PR report (actions/pr-body.ts:60) has no duration column, mixes spec and standards findings, and has no NOT_VERIFIED warning (D-8) |

### Defects

HIGH: H-2 (D-5), H-3 (D-1), H-4 (D-2), H-5 (D-4), listed in the summary. Fixes:
- D-1: get exact paths with `git diff -z --name-status`, or unquote C-style headers and `+++` and `---` lines. Fail closed (ERROR) on a `diff --git` line the parser cannot read.
- D-2: read the paths of `overrides.md`, pass them as `overridePaths`, and add an adapter test.
- D-4: work out the modules from the diff or the plan. With no module, run `fullCheck` or give NOT_VERIFIED, never `.`.
- D-5: in the adapter, compare `approvalHash(profile)` with the approved hash. Give ERROR or BLOCKED when they differ.

MEDIUM:
- **D-3** `diff.ts:101-112`, `secrets.ts`. An untracked file over 1,000,000 characters or with a NUL byte, and every tracked binary file, becomes "Binary" with 0 lines. So the secret scan and the size limit can be avoided. `readFile` follows symlinks and opens FIFOs, so an agent can make the gate hang. Fix: use `lstat` and skip files that are not regular files, read with a size cap, and run `gitleaks dir` on binary or large changed files.
- **D-6** `engine/profile-service.ts:20-22`, `gates/tools.ts:27`. A YAML list command is joined with spaces and split again. `splitCommandLine` groups single quotes, but `knowledge/profile.ts` `splitWords` (the approved grammar) does not. So the argv that runs can differ from the approved argv, and shell operators are not checked again (AC-512.1, D-27). Fix: keep the `argv` of `parseCommand` all the way to `runTool`.
- **D-7** `review.ts:81` with `gate-adapter.ts:115`. The review gets an empty Gate 2 to 5 table (AC-409.3). Fix: pass the saved results of the pre-PR run.
- **D-8** `pr-body.ts:60-75`, `gates/report.ts:51`. The real PR report does not follow AC-412.1, and TC-427 tests dead code. Fix: use `renderGateReport` in the PR body and point TC-427 at that path.
- **D-9** `gate-adapter.ts:60`, `code-steps.ts:94`. The sorted CRAP list never reaches the fix agent (AC-406.2). Fix: add `crap` to `GateReport` and put the list into `logExcerpt`.
- **D-10** `safety.ts:57-62,90-96`. For a rename, only the new path is checked against the test patterns and `touches`. `git mv FooTest.kt Foo.kt.bak` passes. Fix: check `oldPath` too.
- **D-11** `spec-check.ts:107`. IDs with digits turn off the vague word check (AC-402.3). Fix: remove ID tokens before the `/\d/` test.

LOW:
- gitleaks also scans removed lines, so removing a secret fails the gate. The line mapping is not verified by TC-419.
- `crap.ts:58` matches the complexity row by method name only, so an overload can match the wrong row.
- A failing `complexity` command gives ERROR with `transient` kind, which may retry without end.
- Dependency patterns miss a single-line `<dependency>`, `pyproject.toml`, `uv.lock`, `composer.json` and `libs.versions.toml`.
- `review.ts:64` repeats `plannedReviews` without the dedupe (also C D-C9).
- `GateResult.command` joins all commands of the gate.
- `insideCheckout` does not resolve symlinks before `rm` (`gate3.ts:23-35`).

### Ambiguities

- A-1: Section 1 says Gate 2 runs format "(check mode)", but AC-403.2 commits the changes of the formatter.
- A-2: AC-409.4 (any HIGH finding fails Gate 6) and AC-607.2 (plugin checks only add findings) conflict for plugin findings.
- A-3: AC-402.2 does not say whether the sections are needed per part or once per spec.
- A-4: AC-404.2 does not say what runs when no module changed.
- A-5: AC-401.3 does not list the extra ERROR cases: a coverage reader that throws, a failing `complexity` command, and a diff that cannot be read.
- A-6: D-14 does not name `--redact`. The code adds it, which is safe.
- A-7: AC-405.1 does not define "coverable" for a new file that the coverage report does not list. Today such a file passes.

## Part B: Knowledge (knowledge.md, FR-501 to FR-512, TC-501 to TC-526)

80 tests (knowledge and the two command test files) pass. Profile commands use `exec` without a shell. `gitleaksScan` follows D-14.

### Traceability

| AC / TC | Code | Test | Verdict |
|---|---|---|---|
| AC-501.1 / TC-501 | src/knowledge/service.ts:70-120 | service.test.ts TC-501 x2, units.test.ts TC-501 | OK |
| AC-501.3 / TC-526 | source-git.ts:20-52 | source-git.test.ts TC-526 x2 | OK (see H-7) |
| AC-501.2, AC-508.1 / TC-502 | workflow/knowledge-step.ts:29 saves versions. `resolveVersions` and `readAt` have no caller | service-refresh.test.ts TC-502 (service method only) | WRONG (H-6) |
| AC-508.2 / TC-515 | service.ts:172-185 (dead code) | service-refresh.test.ts TC-515 | WRONG (H-6) |
| AC-502.1, AC-502.2 / TC-503 | inventory.ts:29-69, known-files.yaml | inventory.test.ts TC-503 x3 | OK (no `-z`, LOW) |
| AC-502.3 / TC-504 | known-files.ts:41-45 | inventory.test.ts TC-504 x2 | OK |
| AC-503.1 | analysis.ts, context-files.ts:16-61 | units.test.ts, service.test.ts TC-501 | PARTIAL: inputs over 300 files or 200 KB are dropped without telling the agent |
| AC-503.2 / TC-505 | save.ts:17-21 | service.test.ts TC-505 x2, files.test.ts TC-505 | OK |
| AC-504.1 / TC-506 | profile-check.ts:42-63,126-127 | service.test.ts TC-506 x2 | OK |
| AC-504.2 | profile-check.ts:133-150 | service.test.ts TC-501 | OK |
| AC-504.3 / TC-507 | profile-check.ts:71-97 | service-profile.test.ts TC-507 x2 | OK |
| AC-505.1, AC-505.2 / TC-508 | checks.ts:14-78, frontmatter.ts:37-50 | files.test.ts TC-508 x5 | OK |
| AC-505.3, AC-511.1 / TC-509 | save.ts:48-49, service.ts:145-153, bp-sync.ts:101-107 | service.test.ts TC-509 x2, service-bp.test.ts TC-509 | OK |
| AC-505.4 / TC-510 | files.ts:70-85 | files.test.ts, commands/knowledge.test.ts TC-510 | OK |
| AC-506.1 / TC-511 | freshness.ts:20-25 | freshness.test.ts TC-511 x4 | OK |
| AC-506.2 / TC-512 | freshness.ts:21, inventory.ts:77-81 | freshness.test.ts, inventory.test.ts TC-512 | OK |
| AC-507.1 | refresh.ts:31-43 | service-refresh.test.ts, source-git.test.ts | OK |
| AC-507.2 / TC-513 | refresh.ts:20-25 (also sets `inputsHash`) | service.test.ts TC-513 | PARTIAL (the code is reasonable, see ambiguities) |
| AC-507.3 / TC-514 | refresh.ts:49-52, files.ts:22-26 | service-refresh.test.ts, files.test.ts TC-514 | OK |
| AC-509.1, AC-509.2 / TC-516 | best-practices.ts:43-83, bp-sync.ts:118-125 | best-practices.test.ts TC-516 x4, service-bp.test.ts TC-516 x2 | OK |
| AC-509.3 / TC-517 | best-practices.ts:47-49, bp-sync.ts:29-40 | service-bp.test.ts TC-517 x2 | OK |
| AC-509.4 / TC-518 | bp-sync.ts:18-27,97. `knowledge-step.ts:27-29` drops the warnings | service-bp.test.ts TC-518 x2 (log only) | PARTIAL: no PR report warning |
| AC-509.5 / TC-519 | bp-sync.ts:132-135 | service-bp.test.ts TC-519 | OK |
| AC-510.1 / TC-510, TC-520 | commands/knowledge.ts | commands/knowledge.test.ts | PARTIAL: `clear` keeps `approvals.json` and `profile-check.json` |
| AC-510.2 / TC-520 | commands/best-practices.ts:51-95 | best-practices command test TC-520 x2 | OK |
| AC-510.3 / TC-521 | best-practices.ts:211-228, runs/profiles.ts:25 | TC-521 x2 | OK |
| AC-510.4 / TC-522 | best-practices.ts:125-209 | TC-522 x4 | PARTIAL: real wiring has no `libraryDir` and writes into workDir |
| AC-512.1 / TC-523 | knowledge/profile.ts:39-114 | profile.test.ts TC-523 x4, service-profile.test.ts TC-523 | OK |
| AC-512.2 / TC-524 | profile-check.ts:99-125, approval.ts:48-81 | service-profile.test.ts, profile.test.ts, commands/knowledge.test.ts TC-524 | PARTIAL: approval bypass (H-1) |
| AC-512.3 | approval.ts:13-40, service.ts:208-211 | service-profile.test.ts TC-524 | PARTIAL: the saved user is always `record.owner` (actions/unit-actions.ts:67) |
| AC-512.4 / TC-525 | profile.ts:135-142, service.ts:213-221 | service-profile.test.ts TC-525 x2, profile.test.ts TC-525 | PARTIAL: the test never creates `overrides.md`, so "unchanged" is not checked |
| Section 3.3 seams | signatures match (6th argument is `options`, not `fs`) | n/a | OK |

### Defects

HIGH: H-1, H-6, H-7, listed in the summary. Fixes:
- H-1: approve only when `pendingHash === approvalHash(current)` and the round matches. Otherwise ask again with a new round. Add a TC-524 test for a refresh between question and answer. The scratch test that proves the bypass was `scratchpad/k-fork/race.test.ts`. It was a temporary file of the review and is not kept in the repository.
- H-6: load knowledge with `readAt` and `record.knowledgeVersions` in `readKnowledge` and `knowledgeText` (`actions/unit-inputs.ts:22-37`, `engine/gate-adapter.ts:40-52`). Call `resolveVersions` in github-actions mode and add the lines to the PR report.
- H-7: read blobs with `git cat-file` and a size limit, skip mode 120000 (`ls-tree -r -z`), and use `lstat` in `context-files.ts`.

MEDIUM:
- `cli/read-commands.ts:106-118`: `best-practices update` passes no `libraryDir`, so no `git diff` is printed. The run writes into `<workDir>/stories/best-practices-<tech>/` (AC-510.4). Fix: wire the provider folder and use a temp base folder.
- `workflow/knowledge-step.ts:27-29` drops `result.warnings`, so library warnings never reach the PR report (AC-509.4). Fix: save the warnings in the record and add them to the PR body.
- `commands/knowledge.ts:81-108`: `clear` keeps `approvals.json` and `profile-check.json` (AC-510.1, AC-512.2). It also does not take the per-repository mutex (AC-802.6, overlap not confirmed). Fix: archive both files and run inside `service.mutex.run(repo)`.
- `commands/best-practices.ts:35,128`: the agent result can write files of other technologies. Fix: require that the path prefix is the requested technology.

LOW:
- `service.ts:135-139`: dead set `fresh`.
- `bp-sync.ts:95`, `files.ts:41-43`: `tech.name` from the AI-written profile is not checked with `safeSegment` (`../overrides` would map to `overrides.md`). It is reachable only when the provider lists that name.
- `source-git.ts:54`: `ls-tree` without `-z` quotes non-ASCII paths, so those files are lost from the inventory.
- `profile-check.ts:57-62`: the AI-written `expect` text is compiled as a regular expression, so there is a ReDoS risk.
- `approval.ts:87-95`: a line like `Note: ok` turns "approve" into "change".
- `bp-sync.ts:97`: a patch version change inside one version line does not merge again.
- `source-git.ts:63-65`: no `--end-of-options` before the commit arguments. This is defence in depth only.
- `runs/sandbox.ts:36-41`: names like `DB_PASS`, `DOCKER_AUTH_CONFIG` and `GITHUBTOKEN` are not secret names under the AC-606.2 rule. A profile `env` entry with an empty value copies the real value from the base env (`knowledge/profile-run.ts:19-27`). The rule follows the spec, so this is a spec gap.

### Ambiguities

- AC-507.2 names only `validated` and `sourceCommit`. Without `inputsHash`, a file with changed inputs would expire again at every story.
- AC-505.2 does not say whether `## Rules` is needed for `profile` and `glossary`.
- AC-512.1 forbids operators but not `sh -c` or `bash -c`. Only the owner approval guards this.
- `{module}` in `fullCheck` or `tools` during the knowledge step stays literal text.
- AC-510.1 does not say what happens to `approvals.json` on `clear`.
- AC-512.3 says "the user", but the port never gives the identity of the person who answered.

---
## Part C: Agent runs, prompts, roles, skills (agent-runs.md, FR-601 to FR-607)

### Traceability

| AC / TC | Code | Test | Verdict | Note |
|---|---|---|---|---|
| AC-601.1 / TC-601 | `runs/prepare.ts:30-61`, `runs/run-dir.ts:13-52`, `runs/unit-id.ts:24` | `test/runs/unit-runner.test.ts` "TC-601 a unit makes the run directory..." and 2 more | PARTIAL | Layout is right. "Outside the checkout" is not checked (`baseDir` is trusted). The test has 2 context files but only 1 skill (role and prompt both name `code-smells`), the TC says 2 skills |
| AC-601.2 / TC-602 | `runs/result.ts:18-35`, `runs/unit-runner.ts:133` | `unit-runner.test.ts` "TC-602 valid JSON on stdout..." | OK | stdout is never read |
| AC-601.3 / TC-603 | `runs/unit-runner.ts:77,104-119` | `unit-runner.test.ts` TC-603 (5 tests) | OK | One repair, failure after exactly 2 runs. See D-C4 (run folder name collision) |
| AC-602.1 / TC-604 | `runs/watchdog.ts`, `runs/launch.ts:75-120,123-134` | `test/runs/unit-runner-limits.test.ts` TC-604 (5 tests, a real child process is stopped) | OK | Injected clock, real tree kill through the abort signal |
| AC-602.2 / TC-605 | `runs/launch.ts:19-22`, `runs/unit-runner.ts:87`, `runs/evaluate.ts:8` | `unit-runner-limits.test.ts` "TC-605 a fix round after a stalled run..." | OK | The dropped set is in memory only. The caller must also honour `dropSession` after a restart |
| AC-602.3 / TC-605 | `runs/profiles.ts:45-47`, `launch.ts:21` | `unit-runner-limits.test.ts` "TC-605 a review run never resumes..." | OK | |
| AC-603.1 / TC-606 | `prompts/sources.ts:10-29`, `prompts/checks.ts:59-63` | `test/prompts/checks.test.ts` TC-606 (2 tests) | OK | |
| AC-603.2 / TC-607 | `prompts/checks.ts:65-79`, `prompts/variables.ts`, `prompts/render.ts:19-25` | `checks.test.ts` TC-607, `render.test.ts` TC-607 | OK | |
| AC-603.3 / TC-608 | `prompts/checks.ts:135-143`, `engine/boot.ts:12-24` | `checks.test.ts` TC-608 (5 tests) | OK | See D-C7 (boot can stop on the first bad file instead of listing all errors) |
| AC-603.4 / TC-609 | `prompts/render.ts:82-92` | `render.test.ts` TC-609 (3), `unit-runner-setup.test.ts` TC-609 | OK | |
| AC-603.5 / TC-610 | `runs/prepare.ts:64-83` | `unit-runner-setup.test.ts` "TC-610 each run writes one agent-run event..." | OK | |
| AC-604.1, AC-604.4 / TC-611 | `prompts/roles.ts:27-31`, `prepare.ts:20-22`, `launch.ts:25-27` | `unit-runner-setup.test.ts` TC-611 (2), `store.test.ts` TC-611 | OK | |
| AC-604.2 / TC-612 | `prompts/roles.ts:13-21`, `prompts/checks.ts:107-128` | `checks.test.ts` TC-612 (2) | OK | |
| AC-604.3 / TC-613 | `prompts/files.ts:42-48` (strict role schema), `runs/profiles.ts:5-34` | `checks.test.ts` TC-613 (2), `unit-runner-setup.test.ts` TC-613 | OK | |
| AC-605.1 / TC-614 | `prompts/files.ts:104-118`, `prompts/skills.ts:47-133`, `engine/boot.ts:17-22` | `test/prompts/skills.test.ts` TC-614 (7) | OK | gitleaks flags and exit codes match D-14. See D-C8 (symlinks) |
| AC-605.2, AC-605.3 / TC-615 | `prompts/run-skills.ts:41-56`, `render.ts:64-75` | `unit-runner-setup.test.ts` TC-615 (3), `render.test.ts` TC-615 | OK | |
| AC-605.4 / TC-616 | `run-skills.ts:48-52`, `render.ts:69-73` | `unit-runner-setup.test.ts` TC-616 (2), `render.test.ts` TC-616 | OK | |
| AC-606.1, AC-606.2 / TC-617 | `runs/sandbox.ts:60-78`, `runs/launch.ts:30-39` | `test/runs/sandbox.test.ts` TC-617 (7), `unit-runner-setup.test.ts` TC-617 | PARTIAL | `buildAgentEnv` is right and well tested. Wiring is not: build credentials never reach an agent run, and workflow runs never get the profile `env` (D-C3). `modelCredentials` takes `authEnv` from every config block (D-C6) |
| AC-606.3 / TC-618 | `runs/wrappers.ts`, `runs/wrapper-dir.ts` | `test/runs/wrappers.test.ts` TC-618 (8) | PARTIAL | `git -c alias.ci=commit ci` passes the wrapper and makes a commit (verified, D-C2) |
| AC-606.4 / TC-619 | `work/checkouts.ts:10-20,66` | `unit-runner.test.ts` "TC-619 ..." | OK | |
| AC-606.5 / TC-1310 | agent modules (other slice) | not in this slice | n/a | |
| AC-606.6 / TC-621 | `runs/guard.ts`, `runs/launch.ts:149-153`, `runs/evaluate.ts:19-22` | `test/runs/guard.test.ts` TC-621 (7), `unit-runner-setup.test.ts` TC-621 (3) | OK | Uses `reset --hard` instead of `checkout -- .` (stronger). Ignored files are not seen (as in the spec text). `claude-settings.json` is an extra allowed file |
| AC-607.1 / TC-620 | `runs/review-checks.ts`, `gates/review.ts:64-100` | `test/runs/review-checks.test.ts` TC-620 (3) | PARTIAL | The `role` of the check is never used for the run (the prompt role is used). Nothing checks that the check prompt has output schema `findings` (D-C5) |
| AC-607.2 / TC-620 | `gates/review.ts:84-99`, `gates/result.ts:31-51` | `review-checks.test.ts` TC-620 | WRONG | A plugin check whose run fails gives a check `ERROR`, and `gateFromChecks` makes Gate 6 `ERROR`. The plugin check changes the gate result (D-C1) |

Contracts: spec 3.5 says `new UnitRunner(agent, store, fs, clock)`. Code is `new UnitRunner(agent, store, deps)` (`runs/unit-runner.ts:37`). Other seams (`render`, `checkPrompts`, `buildAgentEnv`, `writeWrappers`) match. File layout of 3.4 matches.

### Defects (runs and prompts)

- **D-C0 CRITICAL (C-1 in the summary). A token can reach agent code through git hooks or git config in the checkout.** `actions/git.ts:18-20,44,55` and `actions/delivery-actions.ts:37` run `git add`, `git commit` and `git push` in the checkout that an `edit-build` agent just wrote, with the `CodeHost.gitAuthEnv` variables (`GIT_CONFIG_KEY_0` / `GIT_CONFIG_VALUE_0` with the auth header). Nothing turns off hooks or dangerous config: no `-c core.hooksPath=<empty dir>`, no `--no-verify`, no `-c core.fsmonitor=false`, no check of `.git/config`. An agent with `Bash` can write `.git/hooks/pre-commit` or `pre-push`, or set `core.fsmonitor`, `core.sshCommand` or `credential.helper` in `.git/config`. That code then runs in the orchestrator's `git` process and can read the token from its env. This breaks the goal of FR-606 and D-29 ("no credentials in the agent environment", "only the orchestrator pushes"). The spec does not name this path (see ambiguities). Fix: for every orchestrator `git` call in a checkout that an agent touched, pass `-c core.hooksPath=<empty folder> -c core.fsmonitor=false -c credential.helper= -c core.sshCommand=ssh`, and use `commit --no-verify`. Also check that `.git/config` and `.git/hooks` did not change after an `edit-build` run (keep a hash in the snapshot), and fail the run with kind `agent` when they did. Add a test where a fake agent writes a `pre-commit` hook that writes its env to a file, and assert that the file is not created.
- **D-C1 MEDIUM. A failed plugin review check changes the result of Gate 6 (AC-607.2).** `gates/review.ts:86-88` pushes `{ status: 'ERROR' }` for any failed review run, plugin checks too. `gates/result.ts:32` takes the worst status, so Gate 6 becomes `ERROR` with `errorKind: 'agent'`. Fix: for `origin === 'plugin'`, record the failure in `reviews` or as a check with a status that does not count (or leave it out of `worstStatus`), and log a warning. Add a TC-620 test where the plugin check run fails and Gate 6 stays `PASSED`.
- **D-C2 MEDIUM. The git wrapper can be passed with an alias (AC-606.3).** `runs/wrappers.ts:28-57` skips the value of `-c` and stops at the first word that is not an option. `git -c alias.ci=commit ci -m x` exits 0 and makes a commit. This was checked in a temp repository with the generated wrapper. A repository alias in `.git/config` works the same way. `merge`, `cherry-pick`, `revert`, `am`, `rebase` and `commit-tree` also make commits. D-29 accepts that an agent can call the real git by its absolute path, so this is defence in depth. But the AC text says `git commit` is blocked, and the alias form is an easy bypass. Fix: block any `-c` value that starts with `alias.`. For the first word that is not an option, ask the real git for `alias.<word>` (`"$REAL_GIT" config --get alias.<word>`) and block the call when the alias exists. Add a test for both alias forms, and document that other commands that make commits are not blocked.
- **D-C3 MEDIUM. Build credentials and the profile env never reach an agent run (AC-606.1).** `engine/services-build.ts:80` gives the `UnitRunner` only `modelCredentials`. No code sets `buildCredentials` (grep: only `engine/gate-adapter.ts:30` has the option, and no caller fills it). `actions/part-inputs.ts:79-89` builds the `implement-part` and `fix-gate` units without `profileEnv`. Only the knowledge `fix-profile` path sets it (`knowledge/units.ts:32`). So an `edit-build` agent that runs the build gets no `JAVA_HOME` or similar from the profile and no private registry credential. There is also no config key for build credentials at all. Fix: add the config key (after the owner decides the name, see ambiguities), pass it to `UnitRunner` and `GateAdapter`, and pass the profile `env` of the repository in `part-inputs.ts`. Add an engine level test.
- **D-C4 MEDIUM. Two repair runs in one part and round use the same run directory.** `runs/unit-runner.ts:106` makes the repair ID from `{ ...input, promptId: 'repair-result' }`, so the ID does not hold the prompt that failed. When `review-code-spec` and `review-code-standards` both need a repair in Gate 6 round 1, both repairs use `<base>/logs/agents/<key>-NN-repair-result-1/`. The second run overwrites `agent.log`, `prompt.md` and `context/` of the first, and the run log has two runs with the same unit ID (NFR-06 traceability). Fix: include the failed prompt ID, for example `<key>:repair-result-<prompt id>:<round>`, or put the repair run in a sub-folder of the failed run.
- **D-C5 LOW. The review check contract is not fully enforced (AC-607.1).** `gates/review.ts:51-61` runs the check prompt with the role of the prompt file. The `role` field of the check is only checked at start (`prompts/checks.ts:118-128`). Nothing checks that the check prompt has `outputSchema: findings`. With another schema, `runFindingsUnit` (`gates/review.ts:34-43`) reads `findings` as `undefined` and reports 0 findings as `PASSED`. Fix: add a start check `review-check-schema`, and use the role of the check for the run, or check that it is the same as the prompt role.
- **D-C6 LOW. `modelCredentials` takes `authEnv` from every config block.** `engine/services-build.ts:58-65` keeps the `authEnv` value of any module block, not only the block of the selected agent module. A future module with an `authEnv` key (for example a tracker token) would reach the agent. Fix: read `authEnv` only from the block of `modules.agent`, or ask the agent module for its credential name.
- **D-C7 LOW. `bootPrompts` can stop on the first bad file.** `engine/boot.ts:18-19` calls `store.get(id)` and `store.role(id)` when `store.has` is true. `has` is also true for a file with a problem, so `get` or `role` throws before the full error list is built. The start still fails with exit 2, but the user sees one error, not all. Fix: use `store.promptIds()` and `store.roleIds()` (only files that were read without a problem).
- **D-C8 LOW. Symbolic links in skill folders and context folders.** `prompts/skills.ts:109` and `prompts/run-skills.ts:52` copy with `cp(..., { recursive: true })`, and `runs/run-dir.ts:40` copies context folders the same way. Symbolic links are copied as links. `gitleaks dir` does not follow links by default, so a skill with a link to a secret file passes the scan, and a related repository with a link gives the agent a path outside the run directory. Fix: refuse symbolic links in skill folders at start, and use `dereference: false` with a filter that drops links for context folders.
- **D-C9 LOW. Two `plannedReviews` functions.** `runs/review-checks.ts:32-39` drops a check whose prompt is already planned. `gates/review.ts:64-72` does not. Gate 6 can run the same prompt twice while `engine/review-gates.ts:53` plans it once. Fix: keep one function (the one in `runs/`) and use it in Gate 6.
- **D-C10 LOW. Small items.** The test "TC-604 front matter: ..." in `test/prompts/store.test.ts:55` tests front matter, not AC-602.1, so the TC ID is wrong. `findRealGit` (`runs/wrappers.ts:123`) uses `process.platform` and ignores `deps.platform`. `AC-601.1` "outside the checkout" is not checked in `runDirOf` or `UnitRunner.run`.

### Checks run

- `node --test --conditions=source packages/core-engine/test/runs/*.test.ts packages/core-engine/test/prompts/*.test.ts`: 102 pass, 0 fail.
- `npm test -w @railhand/core-engine`: 777 tests, 776 pass, 1 skipped (TC-815, Windows only), coverage 98.75 % lines and 90.01 % branches for all files.
- `npm run typecheck -w @railhand/core-engine`: exit 0. `npx eslint` on `src/{runs,prompts,gates,knowledge}` and their tests: exit 0. `npm run check:repo`: passed (blocked-words skipped, `BLOCKED_WORDS` is not set).
- No `Date.now()`, `setTimeout`, `child_process` or `shell` in `src/runs` and `src/prompts`.
