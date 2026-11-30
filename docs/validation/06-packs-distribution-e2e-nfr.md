# Validation report: 06-packs-distribution-e2e-nfr

Scope: prompt pack (FR-2001 to FR-2004), best-practices pack (FR-2101, FR-2102), distribution (FR-1001 to FR-1004), test strategy (e2e TC-2201 to TC-2206, TC-2216, harness, fixtures) and NFR-01 to NFR-14 evidence.
Root: the repository root (paths below are relative to it).

## 1. Summary verdict

**PASS WITH DEFECTS.** All gates of the slice are green, the structural tests are strong and the TC rows are mostly asserted for real. The main problem is a contract gap between what the prompts tell the agent it has and what the engine gives it: several prompts promise context files (knowledge files, full spec, plan) that the engine never writes, and two review prompts must apply `limitations.md` and `overrides.md` without any input that has them. Other notable items: the `resolve-conflicts` prompt defines "ours" the wrong way for a rebase, the watchdog of the example workflow counts its own runs, and the Java best-practices folder does not keep the latest line.

Checks run (read only):

| Check | Result |
|---|---|
| `npm run typecheck -w` prompts, best-practices, cli, plus `tsc` of `scripts/` and `e2e/` | 0 errors |
| `npx eslint packages/packs packages/cli scripts e2e/fast e2e/harness e2e/plugins` | 0 problems |
| `npm test -w @railhand/prompts` | 18 pass, 0 fail |
| `npm test -w @railhand/best-practices` | 115 pass, 0 fail |
| `npm test -w @railhand/cli` | 41 pass, 0 fail |
| `npm run test:scripts` | 98 pass, lines 96.19 %, branches 87.78 % |
| `npm run check:repo` | passed (`blocked-words` skipped, no `BLOCKED_WORDS`) |
| `e2e:fast`, `e2e:jvm` | not run, as the brief says |

Counts (rows of the table in section 2): **OK 46, PARTIAL 7, MISSING 1, WRONG 0** (plus 1 manual row, TC-2104, not counted).

## 2. Traceability

### 2.1 Prompt pack

| AC | Code | Test | Verdict | Note |
|---|---|---|---|---|
| AC-2001.1 untrusted-input sentence | every `packages/packs/prompts/prompts/*/*.md`, "Rules for every run" | `test/prompts.test.ts` TC-2001 (checks `UNTRUSTED_NOTICE` of core-engine in each file) | OK | |
| AC-2001.2 only `result.json`, schema, stdout | same section | TC-2001 (three sentences) | OK | |
| AC-2001.3 B1, at most 150 lines, own text, `THIRD_PARTY_LICENSES.md` "none" | prompts 45 to 79 lines, `THIRD_PARTY_LICENSES.md` | TC-2002 (lines, "none", no long dash, no `;` in prose, no link) | OK | |
| AC-2002.1 21 prompts with role, schema, variables of 3.1 | front matter of each prompt | TC-2003 (`checkPrompts`, CATALOG copy of 3.1, render with all variables, loader and registry test) | PARTIAL | Front matter matches the catalog exactly, and the engine gives every listed variable (checked by hand for all 21: `actions/unit-inputs.ts`, `actions/part-inputs.ts`, `gates/review.ts:56`, `gates/spec-gates.ts:48`, `workflow/*-steps.ts`, `knowledge/*.ts`, `commands/best-practices.ts:175`, `lead/advisor.ts:160`, `runs/unit-runner.ts:113`). But 15 prompt bodies describe context files that the engine does not write (defect H-1) |
| AC-2002.2 write-spec content | `prompts/spec/write-spec.md` | TC-2004, `test/required-phrases.yaml` (21 phrases) | OK | |
| AC-2002.3 analyze-requirements questions | `prompts/requirements/analyze-requirements.md:55-60` | TC-2004 | OK | |
| AC-2002.4 review-spec cold read | `prompts/spec/review-spec.md` | TC-2004 | PARTIAL | Text is there, but check 5 asks to open the repository code, and Gate 1 runs the unit with no checkout (M-1) |
| AC-2002.5 implement-part rules | `prompts/code/implement-part.md:51-58` | TC-2004 | OK | |
| AC-2002.6 ruleId, quote, priority, not Gates 2 to 5 | four review prompts | TC-2004 (phrases and the priority order test) | PARTIAL | `review-plan` and `review-code-spec` must apply `overrides.md` and `limitations.md`, but they get no knowledge text (H-1) |
| AC-2002.7 review-code-spec tests HIGH, coupled, computed | `prompts/review/review-code-spec.md:46-47` | TC-2004 | OK | |
| AC-2002.8 lead-triage one allowed action, no confidence | `prompts/team-lead/lead-triage.md` | TC-2004 | OK | Schema has no confidence field either |
| AC-2002.9 update-best-practices query rules | `prompts/knowledge/update-best-practices.md:23-24` | TC-2004 | OK | |
| AC-2003.1 four roles, charter at most 15 lines | `roles/*.md` | `test/roles.test.ts` TC-2005 | OK | Default skills match 3.2 |
| AC-2004.1 six skills, Agent Skills format, "Use when", at most 500 lines | `skills/*/SKILL.md` | `test/skills.test.ts` TC-2006 (incl. `syncSkills`) | OK | |
| AC-2004.2 code-smells 12 smells, MEDIUM or LOW, repository wins | `skills/code-smells/SKILL.md` | TC-2006 (names, 12 headings, no HIGH, rule sentence) | OK | |

### 2.2 Best-practices pack

| AC | Code | Test | Verdict | Note |
|---|---|---|---|---|
| AC-2101.1 8 folders | `packages/packs/best-practices/<tech>/` | `test/structure.test.ts` TC-2101 | OK | |
| AC-2101.2 index front matter, versionModel | `*/index.md` | TC-2101 (via `parseIndex` of core-engine) | OK | |
| AC-2101.3 latest line and fixture lines, `history/` | `java/index.md:4-5` | `test/fixture-lines.test.ts` TC-2102 | PARTIAL | Fixture lines exist (Kotlin 2.4, Spring Boot 4.1, Java 21). Java `latest: "27"` but only lines 21 and 25 are kept (M-4). No `history/` folder (nothing older yet, acceptable) |
| AC-2102.1 knowledge file rules | all 37 files | `test/checks.test.ts` TC-2103 (`checkKnowledgeFile`, 20 KB, no link, no secret, merge check), `test/provider.test.ts` | OK | 289 rule headings, each with Good and Bad |
| AC-2102.2 `coreApi: 1`, no code | `package.json` | TC-2103 | PARTIAL | Manifest OK. The package still has `src/index.ts` (`export {}`) with the stale comment "Task T-18 writes the real code", and `dist` in `files` (L-1) |
| AC-2102.3 person review | | TC-2104 manual | manual | Not done by scope. See section 4 for rules a person must check |

### 2.3 Distribution

| AC | Code | Test | Verdict | Note |
|---|---|---|---|---|
| AC-1001.1 bin, `main` with `distributionDir` | `packages/cli/src/bin.ts`, `src/dist-dir.ts` | `test/bin.test.ts` TC-1001 | OK | Calls `runMain` (a 1-line wrapper of `main`). Deviation is documented in the README (ambiguity A-5) |
| AC-1001.2 doctor lists bundled modules and both packs | `package.json` dependencies | TC-1001 in-process doctor test, `scripts/pack-smoke.ts` (ci-job) | OK | |
| AC-1001.3 four example configs pass `config show` | `examples/config/*.yaml` | `test/examples.test.ts` TC-1002 (also start checks and placeholder hosts) | OK | |
| AC-1002.1 triggers | `examples/github-actions/railhand.yml:20-34` | `test/github-actions-example.test.ts` TC-1003 | OK | |
| AC-1002.2 list-due job, matrix, concurrency, max-parallel comment | `railhand.yml:43-108` | TC-1003 | OK | `--list-due` does not print logs to stdout (`cli/run-commands.ts:136`), so `$(...)` is safe |
| AC-1002.3 App token, workDir, caches, step timeout, upload `if: always()` | `railhand.yml:110-173` | TC-1003 | OK | |
| AC-1002.4 watchdog | `railhand.yml:175-197` | TC-1003 | PARTIAL | The check counts the successful runs of the watchdog itself (M-3) |
| AC-1002.5 "Debug GitHub Actions mode locally" | `packages/core-engine/README.md:522` | TC-1005 | OK | |
| AC-1003.1 Dockerfile base, git, gitleaks SHA, `npm ci`, UID 10001, `/app`, `/app/plugins`, `/data` | `packages/cli/Dockerfile` | `test/docker-files.test.ts` TC-1004, `scripts/docker-smoke.ts` (ci-job) | OK | |
| AC-1003.2 ENTRYPOINT, CMD, env | `Dockerfile:63-80` | TC-1004 | OK | |
| AC-1003.3 Kubernetes example | `packages/cli/README.md:122-183` | TC-1005 (parses the YAML block) | OK | |
| AC-1003.4 own FROM image | `packages/cli/README.md:185-199` | TC-1005 | OK | |
| AC-1004.1 release with provenance, `v*` on main, after CI | `.github/workflows/release.yml` | TC-1005 | OK | Never run (accepted scope) |

### 2.4 End-to-end tests (T-20 is not in `tasks-done.json`, so these are not yet required by G-04)

| TC | Test | Verdict | Note |
|---|---|---|---|
| TC-2201 | `e2e/fast/feature-two-parts.test.ts` | OK | Asserts state, parts, 2 sub-task files, 2 rounds, 2 merged PRs, 1 resolved bot thread with 1 reply, remote files, `ATTENTION.md` empty, DEC-001 text, last exit 0. Does not check that every scenario step was used (M-5) |
| TC-2202 | `e2e/fast/bug-fix.test.ts` | OK | Bug sections in the part spec, `bug-fix-test-first` in the `agent-run` event of `implement-part`, open PR |
| TC-2203 | `e2e/fast/feature-two-parts.test.ts` | OK | One kill for each idempotent action of each call, deep equal of the full snapshot with TC-2201, at least 20 kill points. Baseline is not checked against `expected.yaml` when the test runs alone (L-9) |
| TC-2204 | `e2e/fast/failures.test.ts` | PARTIAL | Replans 1, breaker open and closed once, record counts, `HUMAN_REVIEW`. The 5 transient errors come from the code host, not the tracker as the TC says (documented deviation, L-8). No direct assertion that the `repair-result` run happened (M-5) |
| TC-2205 | `e2e/fast/limits.test.ts` | OK | 3 gate rounds, five report headings, `resume` gives 6, `cancel` gives `CANCELLED` for story and parts |
| TC-2206 | `e2e/jvm/jvm-feature.test.ts` (placeholder, being written) | MISSING | In progress by another agent (T-20 part C). Not a defect now |
| TC-2216 | `e2e/fast/idle.test.ts` | OK | 50 waiting stories, second (warm) run under 5 s, Linux only (L-10) |

### 2.5 NFR evidence

| NFR | Evidence | Verdict |
|---|---|---|
| NFR-01 | TC-224 in `core-engine/test/plugins/add.test.ts`; TC-2213 manual | OK |
| NFR-02 | `scripts/blocked-words.ts` prints `path:line` only; grep of the tree finds no real company name or internal host | OK |
| NFR-03 | `ci.yml` matrix: Node 26 on three systems plus 24.12 on Linux | OK |
| NFR-04 | TC-2203 | OK |
| NFR-05 | TC-2205, TC-311, TC-323, TC-711, TC-730 exist | OK |
| NFR-06 | TC-813 in `core-engine/test/log/run-log.test.ts` | OK |
| NFR-07 | `scripts/long-strings.ts` (string, no-substitution and template literals, non-test `.ts` in `packages/`), passes. Only short sanctioned texts in TS (`UNTRUSTED_NOTICE`, skill hint lines) | OK |
| NFR-08 | TC-511 | OK |
| NFR-09 | `scripts/package-docs.ts` passes | OK |
| NFR-10 | `eslint.config.mjs:101-103` | OK |
| NFR-11 | `scripts/allowed-deps.ts` | OK |
| NFR-12 | TC-2216 | OK |
| NFR-13 | `.npmrc` (`min-release-age=7`, `save-exact`, `engine-strict`), `engines.npm >=11.10`, `npm audit signatures` job, provenance in release | OK (see L-6 for the example workflow) |
| NFR-14 | 16 workspaces with `--test-coverage-lines=90 --test-coverage-branches=80` | OK |

## 3. Defects

### HIGH

**H-1. Prompts promise context that the engine never gives, and two review prompts cannot apply the rule priority**
- Where: `packages/packs/prompts/prompts/plan/write-plan.md:26`, `plan/review-plan.md:34`, `plan/fix-plan.md:34`, `code/fix-gate.md:40`, `code/fix-findings.md:34`, `pr/handle-pr-comment.md:34`, `pr/write-pr-description.md:34`, `review/review-code-spec.md:39`, `spec/fix-spec.md:28`, against `packages/core-engine/src/actions/part-inputs.ts:65-69` (context files are only `requirements.md` and `decisions.md`), `gates/review.ts:57` (only the gate results file) and `actions/unit-inputs.ts:90-99` (no knowledge files).
- Spec: AC-2002.1 (prompt contract), AC-2002.6 (review prompts use `overrides.md`, `limitations.md`, `standards.md`, `best-practices/`), AC-601.1 (the run `context/` has the published spec).
- What is wrong: the prompts say "The context files of this run have the full spec / the plan / the knowledge files / plans of other parts". None of these are written. `review-plan` (variables `specPart`, `plan`, `tasks`) and `review-code-spec` (variables `specPart`, `diff`, `gateResults`, `reviewTarget`) must check against `limitations.md` and `overrides.md`, but they get the knowledge neither as a variable in the body nor as a file. The engine even puts `repoKnowledge` into the variables of `review-code-spec` (`gates/review.ts:56`), but the body never uses it, so it is dropped. `fix-gate`, `fix-findings` and `handle-pr-comment` must follow `limitations.md` and the rule priority with no knowledge at all. A reviewer that is told a file exists, and cannot find it, may report false findings or skip checks.
- Fix: make the engine write the knowledge files (`profile.md`, `standards.md`, `limitations.md`, `overrides.md`, `best-practices/*`), the full spec and the plan files as context files of every part unit and of the Gate 6 reviews (this also meets AC-601.1). As an alternative that needs the spec owner: add `repoKnowledge` to the catalog of `review-plan`, `review-code-spec`, `fix-gate` and `fix-findings`. In both cases change each "The context files of this run have ..." sentence to list only what the engine really gives, and add a test that compares these sentences with the context files of the unit.

### MEDIUM

**M-1. `review-spec` must read repository code, but Gate 1 runs without a checkout**
- Where: `prompts/spec/review-spec.md:24` and `:32` (check 5) against `packages/core-engine/src/gates/spec-gates.ts:42-52` (no `checkout`, no caller passes `knowledgeFiles`) and `runs/launch.ts:46` (cwd is the run directory).
- Spec: AC-2002.4, AC-402.5 (only the spec and the knowledge files).
- What is wrong: the prompt tells the agent to "Read the code of the repository" and to prove that each `Existing (do not recreate)` thing exists at its path. The run sees only the run directory. The sentence "The context files of this run have the same spec as files" is also false (no context file is passed). A reviewer may raise `SPEC-EXISTING` HIGH findings it cannot prove, which fails Gate 1 and uses fix rounds.
- Fix: either give Gate 1 the read-only source clone as `checkout` (and say so in AC-402.5), or drop the code checks from `review-spec` and keep check 5 to "the spec names a path for each existing thing". Fix the context sentence.

**M-2. `resolve-conflicts` defines "ours" and "theirs" the wrong way for a rebase**
- Where: `packages/packs/prompts/prompts/code/resolve-conflicts.md:43`.
- Spec: FR-316 (rebase), AC-2002.1.
- What is wrong: the prompt says "'Ours' is the work of the part ... 'Theirs' is the new commits". During `git rebase` it is the other way round: the `<<<<<<< HEAD` side (git "ours") is the default branch plus the commits already replayed, and the other side (git "theirs") is the part commit. An agent that maps the markers or `git checkout --ours` with these words drops the work of the part.
- Fix: do not use the words ours and theirs. Say "The side marked `<<<<<<< HEAD` is the default branch. The side marked `>>>>>>> <commit>` is the commit of the part".

**M-3. The watchdog of the example workflow counts its own successful runs**
- Where: `packages/cli/examples/github-actions/railhand.yml:185`.
- Spec: AC-1002.4.
- What is wrong: `gh run list --workflow railhand.yml --status success --limit 1` also returns the runs of the watchdog schedule (`7,37 * * * *`), where `list-due` and `run` are skipped and the run ends with success. The previous watchdog run is about 1800 s old, so `-gt 1800` is about random, and when the work schedule stops the watchdog still sees its own runs as fresh. The watchdog does not do its job.
- Fix: the event field cannot tell the two schedules apart, so put the watchdog in its own workflow file (then `gh run list --workflow railhand.yml` sees only work runs). Another way is to check the jobs of each run (`gh run view <id> --json jobs`) and count only runs where `list-due` ended with success. Add a test of the filter.

**M-4. Java keeps only the LTS lines, not the latest line**
- Where: `packages/packs/best-practices/java/index.md:4-5` and `:16`.
- Spec: AC-2101.3 ("SHALL keep the latest version line").
- What is wrong: `latest: "27"`, `lines: ["21", "25"]`. The index explains an LTS-only policy, which the spec does not allow. A repository on Java 26 or 27 gets the rules of 25 with no notice of the changes after 25.
- Fix: add `27.md` (and keep 21 for the fixtures), or ask the owner to change AC-2101.3 to "the latest LTS line for `major` technologies". Add a test that `index.lines` has the line of `latest`.

**M-5. The e2e harness never checks that every scenario step ran**
- Where: `e2e/harness/flow.ts`, `e2e/harness/snapshot.ts`, `e2e/fast/failures.test.ts`.
- Spec: TC-2201, TC-2204 (test-strategy section 4: "an invalid result fixed by repair").
- What is wrong: the fake agent replays queues by prompt ID, but no test compares `<workDir>/modules/fake-agent/position.json` with the queue lengths of `scenario.yaml`. When the engine skips a unit (for example a Gate 6 review or the `repair-result` run), the queue step is left unused and the test can still pass. TC-2204 never asserts that `repair-result` ran.
- Fix: in `drive` and `driveServe`, after the end, read `position.json` and assert that each queue of the scenario is fully used. In TC-2204 also assert an `agent-run` event with `promptId: repair-result` in the run log.

### LOW

- **L-1.** `packages/packs/best-practices/src/index.ts:1` and `packages/packs/prompts/src/index.ts:1`: placeholder `export {}` with the stale comment "Task T-18 (T-17) writes the real code". AC-2102.2 says the pack has no code. Fix: remove `src/`, `exports["."]` and `dist` from the packs, or change the comment to say the entry is intentionally empty.
- **L-2.** `prompts/knowledge/update-best-practices.md:47` allows 40 KB per file, but AC-2102.1 and the pack test (`test/checks.test.ts:8`) allow 20 KB. FR-505 allows two times for best practices. An update that writes 30 KB passes the engine and fails the pack test. Fix: align with the owner (ambiguity A-1).
- **L-3.** `skills/test-review/SKILL.md:31` uses the rule ID `TEST-REVIEW`, while `review-code-spec.md:43` uses `CODE-TEST-*`. Fix: use one set of IDs.
- **L-4.** `packages/core-engine/src/prompts/render.ts:95` puts untrusted text (story, comments, PR threads, diffs) inline between pseudo tags such as `<story>` without any escape. A story with `</story>` and a fake "Rules" heading can make text look like part of the prompt. FR-2001 is met, but the risk stays. Fix: put untrusted inputs in context files, or replace the closing tag text in values.
- **L-5.** `prompts/common/repair-result.md:7` says `outputSchema: agent-result`, but the run really uses the schema of the failed run (`runs/unit-runner.ts:105-115`). Fix: add a comment line in the body, or let the store accept `inherit` like the role.
- **L-6.** `examples/github-actions/railhand.yml:136` installs `@anthropic-ai/claude-code` with no version and both global installs run install scripts. This conflicts with the spirit of NFR-13. Fix: pin the version and add `--ignore-scripts` where the package allows it.
- **L-7.** `examples/github-actions/railhand.yml:30-33`: `issue_comment` also fires for comments that the orchestrator writes with the App token, so each own comment starts a run. Fix: add `if: github.event_name != 'issue_comment' || github.event.comment.user.type != 'Bot'` to `list-due`.
- **L-8.** `e2e/fast/failures.test.ts:21` makes the 5 transient errors in the code host, not in the tracker that TC-2204 names. The README explains it, but the AGENTS rule says to stop and ask when the spec cannot be met. Fix: get the owner's agreement and update the TC text.
- **L-9.** `e2e/fast/feature-two-parts.test.ts:36` sets `baseline` before the TC-2201 assertions, and TC-2203 does not compare the baseline with `expected.yaml`. Run alone, TC-2203 can compare kill runs with a wrong baseline. Fix: assert `pickKeys(base.snapshot, expected.snapshot)` in TC-2203 too.
- **L-10.** `e2e/fast/idle.test.ts:44-49` measures the second run after a warm run. This is a fair reading, but the spec does not say it. Fix: write it in the TC note or in `e2e/README.md` (it is only partly there).
- **L-11.** `packages/packs/best-practices/webflux/index.md:17` points to "the table in the Spring Boot index", which has no table.
- **L-12.** `packages/cli/README.md:3` still says "(in later tasks) the GitHub Actions example and the Docker image", and the Task field says only T-19.
- **L-13.** `packages/cli/README.md` Kubernetes example: a new PVC is empty (unlike a Docker named volume, Kubernetes does not copy `/data/home`, `/data/work` and `/data/cache` from the image). Check that `railhand serve` creates them, or add a note or an init step.
- **L-14.** `.github/workflows/ci.yml` has no `e2e-jvm` job, so the release, which "needs all CI jobs", does not wait for `e2e-jvm.yml` (ambiguity A-4).
- **L-15.** Content details: `java/25.md` BP-JAVA-25-005 "not JNI" has a Bad example about `sun.misc.Unsafe`, not JNI. BP-JAVA-25-012 says "Plan for the removal" of the 32-bit x86 port, which Java 25 already removed.

## 4. Best-practices content a person must check (TC-2104)

The files are well formed and most rules match public release notes that I know (Java 21 and 25, ES2024 and ES2025, Python 3.13 and 3.14, TypeScript 5.9, Spring Boot 4.0, WebFlux 7.0). These rules are doubtful or not verifiable and need the person review of T-18. I did not change them.

- `javascript/2026.md`: Map `getOrInsert` and `getOrInsertComputed` (BP-JAVASCRIPT-2026-007) and `Array.fromAsync` (001) as ES2026 parts, and the claim that `using` is not in ES2026 (008).
- `python/3.15.md`: `frozendict` and `sentinel` as built-ins (003), unpacking in comprehensions (005), `re.prefixmatch` (007), `TaskGroup.cancel` and TOML 1.1 in `tomllib` (011).
- `typescript/7.0.md`: the UTF-16 rule for template literal types (006) and the `@typescript/typescript6` package name (004).
- `spring-boot/4.1.md`: `InetAddressFilter` (004), `spring.datasource.connection-fetch` (005), the deprecation list (006), and the gRPC support (002).
- `grpc/1.85.md`: almost all rules are very specific to release notes (never-indexed metadata, server call events, hostname verification switch, Android API 24 in 1.84).
- `kotlin/2.3.md` and `2.4.md`: the stability level of `kotlin.time.Clock`, nested type aliases, explicit backing fields and the "all" meta-target in each line.

## 5. Spec ambiguities

- **A-1.** File size of best-practices files: AC-2102.1 says 20 KB, AC-505.2 says two times `knowledge.maxFileKb` for best practices. The prompt follows AC-505.2, the pack test follows AC-2102.1.
- **A-2.** The catalog of section 3.1 gives `review-plan` and `review-code-spec` no `repoKnowledge`, while AC-2002.6 asks every review prompt to use the knowledge rule priority. One of the two must change (see H-1).
- **A-3.** AC-2101.3 "the latest version line" for `major` technologies with short-term releases (Java 26, 27): the pack chose LTS only.
- **A-4.** AC-1004.1 "after all CI jobs pass": does `e2e-jvm.yml` count as a CI job?
- **A-5.** AC-1001.1 says `bin.js` "SHALL only call `main(...)`". The code calls `runMain`, a wrapper that sets `process.exitCode`. The intent is met, the text is not.
- **A-6.** TC-2204 asks for 5 transient tracker errors, but the test-only plugin list of section 3 has no way to make the `markdown` tracker fail.
- **A-7.** AC-402.5 (review-spec gets only spec and knowledge files) and AC-2002.4 with the "Existing (do not recreate)" check of AC-2002.2: the reviewer cannot check existence without the code.
