# Implementation status

Date of this status: 2026-10-31, sections 1, 3 and 5 updated on 2026-11-22, sections 1, 3 and 5 again on 2026-11-28, the name Railhand and the numbers of section 2 on 2026-11-29, sections 1, 2 and 5 again on 2026-12-06 (CI on three systems, T-48, T-50, public repository), the nightly workflow line and the M7 line of section 5 on 2026-12-13, sections 1, 2, 3 and 5 again on 2026-12-13 (M6 and M7 state, test numbers) and the place of the spec on 2026-12-13, the M7 state after run 3 of TC-2221 on 2026-12-13, the count of tests and tasks (T-65) on 2026-12-13, the test counts and nightly workflow status on 2026-12-13, and sections 1, 2 and 5 on 2026-12-19 (test counts after T-74 and review fixes, P-01 `BLOCKED_WORDS` status, live mixed-mode, `pi.authEnv`, Atlassian regression and `web-ui` icon checks), and the state of the manual checks of T-45 and of the npm publish (T-37) and `auth-ldap` (T-87) on 2026-12-27. Spec: `docs/spec/` (the only place of the spec. It was copied from Obsidian on 2026-10-25 and is no longer kept there). This file lists what is built, how it was checked, what is open and what a person must still do.

## 1. What is built

All code of the open source part is in this folder. It is one npm workspace with 20 packages.

| Area | Packages |
|---|---|
| Core | `core-api`, `core-engine`, `core-testkit`, `cli` (the `railhand` command and the Docker image files) |
| Modules | `markdown`, `github`, `claude-code`, `cursor-cli`, `copilot-cli`, `best-practices-library`, `coverage-jacoco`, `desktop`, `slack-webhook`, `web-ui`, `atlassian`, `auth-oidc`, `auth-ldap`, `pi` |
| Packs | `prompts` (21 prompts, 4 roles, 6 skills), `best-practices` (19 technologies) |
| Test material | `fixtures/` (3 fixture repositories, scenarios, variants), `e2e/` (harness, test-only plugins `fake-agent` and `fake-github`, fast and JVM tests) |
| Repository checks | `scripts/` (blocked words, package docs, allowed dependencies, long strings, test case IDs, scrub, gitleaks install, Docker context and smoke) |

About 40 000 lines of source and 27 000 lines of tests. 73 plan tasks are marked done in `docs/tasks-done.json`.

### Plan tasks

| Done | T-00 to T-35, T-38 to T-74 (M1 to M7 code and the smoke test TC-2221, M5.1 settings, the documentation of M6, the token counter of agent runs D-98, network errors as transient failures T-64, the `laterSystem` rule T-65, prompt fixes T-66 and T-68, the repair and failed run counter D-99, `pr-comment` `needsHuman` D-100, local-run follow-ups T-70 to T-72, independent-part dependency and prompt fixes T-73, and mixed mode `localModel.roles` T-74) |
|---|---|
| Not done, needs a person (human gates) | T-36 (smoke run TC-2215: parts A and B were run and the open points were checked again on 2026-11-28. Still open: the login with a GitHub App and the schedule trigger, which GitHub never started), T-37 (split into four repositories and publish). The smoke runs of T-21, T-24, T-28, T-29, T-31 and T-58 were done, see `e2e/SMOKE.md` |
| Done, with notes | T-39 to T-45 (documentation, M6). TC-2314 reviewed on 2026-12-19 (improvements merged in PR 108). TC-2312 and TC-2313 are only partly done (see `e2e/SMOKE.md`). Still not checked manually: TC-2312 on Linux and Windows, the notification of TC-2313 in a test run, and the Obsidian render |

Parts of done tasks that need a person are listed in section 5.

## 2. How it was checked

Last run on macOS with Node.js 26.13 (see section 6 for the commands).

| Gate | Result |
|---|---|
| G-01 type check | 0 errors |
| G-02 lint | 0 errors, 0 warnings |
| G-03 tests and coverage | 3128 tests in 20 workspaces, 0 failures, 1 skipped (Windows-only part of TC-815), thresholds 90 % lines and 80 % branches met in every package. Scripts: 198 tests |
| G-04 repository checks | passed (`blocked-words` is skipped without the secret `BLOCKED_WORDS`) |
| G-05 build | passed |
| G-10 pack smoke | passed (all 14 bundled packages, 12 modules and both packs, listed by `railhand doctor`) |
| G-06 `e2e-fast` | TC-2201 to TC-2205 pass through the real CLI (TC-2203 kills the process after each of the 57 external writes). TC-2216 is skipped on macOS by design (Linux only) and was run once with a force flag (about 1 s) |
| G-07 `e2e-jvm` | TC-2206 passes for `kotlin-maven` and `java-gradle` with real Maven and Gradle builds and real JaCoCo reports |

CI is green on three systems (pull request 1: Node.js 26 on Ubuntu, macOS and Windows, Node.js 24.12 on Ubuntu, `docker`, `pack-smoke`, `e2e-jvm` and `supply chain` with `npm audit signatures`). On Windows some tests are skipped on purpose, because the check is not possible there (a `mkfifo` file in a tar archive, file names with a quote, a read-only folder through `chmod`, a fake `gitleaks` shell script in TC-419). The owner has not yet accepted these skips. Not run: every manual smoke test. `npm run docker:smoke` also passed locally on Colima (arm64) with the pinned gitleaks checksum of `linux_arm64`.

### Independent review

A third round closed the smaller review items: a review request without a linked issue says so (AC-320.2), the "pr-ready" and "story-ready" notices go to the owner, `knowledge clear` also clears approvals, the PR description uses the full gate report, related repositories are given to the spec prompts (FR-808), and the real prompt pack is booted in a core-engine test (it found that the skill `bug-fix-test-first` was never copied or secret-scanned at start). The e2e harness now fails when a scripted agent step is unused, and TC-2204 asserts the repair run, the replan and the stall. `e2e/SMOKE.md` has the manual checklists.

After the build, six reviewers (a different model from the implementers, with no access to the build chat) checked the code against the spec: traceability table per acceptance criterion, plus a search for real defects. The reports are in `docs/validation/`. Result of the first review: 1 CRITICAL, about 25 HIGH, many MEDIUM. Typical finding: a unit test passed because the test built its input by hand, while the real engine never supplied that input.

Two fix rounds followed. All CRITICAL and HIGH defects are fixed, each with a test that failed before the fix. Main fixes:

- Git hooks and git config in a checkout that an agent wrote can no longer run with the push token (`safeGit`, hardened `git` wrapper, guard on `.git/config` and hooks).
- A profile approval now binds to the exact commands the owner saw. Gates run only approved commands. Knowledge versions are recorded per story and read back.
- Gate 5 reads quoted diff paths, `overrides.md` rules and renames. Gate 3 uses the changed modules. Gate 6 gets the real gate results and the context files that the prompts promise.
- Failed actions (push, PR, comment) now have retry limits, waits and breakers. `resume` resets counters. A 429 or 5xx of the agent, and a network error such as a refused connection to a stopped local server (T-64), is a transient failure with a wait. Costs of knowledge, review and advisor runs reach the story budget. Breakers are saved.
- The spec slug is checked (path traversal). The engine now calls `IssueTracker.listChanged`. Stories added in the web page get the logged-in user as owner. The kill switch survives a restart.
- Plugins installed in `plugins.dir` can find their peer libraries. Lint now enforces the module boundaries.

The e2e run found 9 more wiring bugs before the review (see the core-engine README section "Kill hook and fixes of the first end-to-end run").

## 3. Open items from the review (not fixed)

Lower severity, or they need a decision or a real system:

- Binary or very large changed files are now scanned with `gitleaks dir` (AC-408.7, TC-429). Done on 2026-11-22.
- Several LOW gate details (for example gitleaks does not scan removed lines, the `GateResult.command` field joins all commands).
- `review-plan` and `review-code-spec` now read `requirements.md` and `decisions.md` (done on 2026-11-22). `review-spec` stays a cold read on purpose. Related repositories are still given only to `write-spec` and `analyze-requirements`.
- The padding of the review queues in the `feature-two-parts` scenario (2, 4, 5, 5 extra steps) is declared in `expected.yaml` but not measured.
- The direction of the Jira "Blocks" link was wrong. It was checked in a real Jira in TC-2213 and fixed (OD-06 is closed, AC-1807.2, TC-1812).
- The knowledge step stops on `SIGTERM`, the kill switch and `cancel` (agent runs and profile commands, fixed on 2026-11-29). The `git` calls of the source clone (`createSourceGit`) stop too (fixed on 2026-12-13).
- The nightly workflow `agent-cli-flags.yml` runs `scripts/check-agent-flags.ts` with the newest `claude`, `agent` and `copilot`, and opens an issue when a flag is gone (written on 2026-12-13). The script ran with the CLIs of one machine. The workflow ran by hand three times on 2026-12-13 (issue 64 was opened and closed), and scheduled runs passed on 2026-12-14 (19:25 UTC) and 2026-12-15 (23:13 UTC).
- Windows code paths (`.cmd` wrappers, `taskkill`, rename retry, toast) now run in the CI on `windows-latest` (green on 2026-12-06). The toast and a real user machine are still not checked by a person.
- The web page has an optional role seam (`web.roles`, AC-1705.3, TC-1712): without it any logged-in user can set the kill switch or cancel a story (spec assumption A-04). The page does not show or use the role yet.
- The best-practices content was checked again against official sources on 2026-11-28 (third fact check, all 9 technologies). The owner accepted it on the same day (TC-2104). The owner will improve the rules later.

## 4. Decisions for the spec owner

These were chosen by implementing agents where the spec was silent or unclear. Please confirm or change them in `docs/spec/`. The spec is no longer kept in Obsidian.

1. `ModuleProvider.create(config, ctx)` receives one object with one key per entry of `configKeys` (for example `{ claudeCode: {...} }`).
2. `codeHosts` is a shared core key. The `github` module lists it in `configKeys` and the loader allows that (`SHARED_CORE_KEYS`).
3. Plugins in `plugins.dir` get links to the host `zod` and `core-api` (junction on Windows). A module never imports `core-api` at run time.
4. `claude-code`: an error result with a non-zero exit is `crashed`, following AC-1301.6 literally. If a turn limit should be `failed`, change AC-1301.6. **Decided by the owner: it stays `crashed` (OD-01).**
5. Java `latest` in the best-practices pack is 25, because no file for Java 27 was written. Add `27.md` or change AC-2101.3. **Decided by the owner: no `27.md`, AC-2101.3 now says "latest line that has a file" (OD-02).**
6. `review-spec` (Gate 1) has no repository checkout, so it cannot check that a path exists. Decide whether Gate 1 needs a read-only clone (changes AC-402.5). **Decided by the owner: no clone, Gate 1 stays a cold read (OD-03).**
7. The approval question ID is `profile-approval-<hash>`. `autonomy` and `humanReviewAreas` are part of the approval. `agent.buildCredentials` is a new config key (list of environment variable names). It also takes Gradle property names `ORG_GRADLE_PROJECT_<name>` with lower case letters (D-52).
8. The guard on `.git/config` also fails a run when the agent changes the config legally (for example `--set-upstream-to`). **Decided by the owner: it stays strict.**
9. New own limits where the spec names only `ci.waitMinutes`: a running required check blocks the part after 4 times that value, a missing bot review after 2 times. A part without a PR checks once for a moved default branch (`rebase check`, at most 3 times `maxFixRounds`).
10. A review request is decided by `type: review` in the story file or the accepted PR URL, not by the model result (D-30).
11. `addIssue` with a key writes a request file. `setKillSwitch` acts at once in memory and is also saved in `<workDir>/kill-switch.json`. With Jira in local mode, `user.email` must be set, or a story added in the page is not found again by the poll.
12. TC-2204 "5 transient tracker errors" is done with transient errors of the test-only `fake-github` (system `code-host`), because the `markdown` tracker cannot fail on request.
13. `overrides.md` has no defined format. The code reads the front matter key `paths` and bullets under a `Paths` heading. `profile.md` may have an optional `modules` list.
14. The Docker image builds for one CPU (the gitleaks checksum is per CPU), has no agent CLI, and has no `tini`. **Decided by the owner: leave it until part B of TC-2215.**
15. `atlassian` uses `node:http` for the local OAuth callback (lint exception, 127.0.0.1 only).
16. `knowledge clear` also moves `approvals.json` and `profile-check.json` to `history/`, so the commands need approval again after a clear. The owner notices go to a user that matches the owner name, without a tracker lookup. `optionalSteps` of a scenario live in `expected.yaml` (the scenario file is strict).
17. Tests whose expected values changed because the design changed (please review): `claude-code` TC-1305 (turn limit now `crashed`), core-engine TC-704 and `lead-actions-more` (counter stays after release), TC-707 (advisor text is one part of the report), TC-323 and TC-328 (new `rebase` check and `set-part-state` steps), `review-steps` and `review-flow` (analysis unit position), TC-823 (clone folder name), `decide-spec` (REVIEWING has an action now), `github-actions-example` (`list-due.if` check), `adapters.test.ts` and `control-act.test.ts` (M3 and wake race).

## 5. What a person must still do

Human gates of the plan (nothing here was done by an agent):

- P-01: the GitHub repository is DONE (2026-11-29, `railhand/railhand`, public since 2026-12-07, in the GitHub organization `railhand`). The first CI run needed a fix: Node.js 24.12 has npm 11.6, so the workflow now updates npm first. The `uses:` lines of the workflows are pinned to commit SHAs (done on 2026-12-06) and the CI run on three systems is green. The ruleset "protect main" is active (linear history, pull request needed). The secret `BLOCKED_WORDS` is set (2026-11-30) and the `blocked-words` check passes on pushes to `main`.
- gitleaks pin: DONE on 2026-10-31. `scripts/gitleaks-checksums.json` has the SHA-256 values of gitleaks 8.28.0 for five platforms. They were computed from the downloaded files with `npm run install-gitleaks -- --pin` and all five match the official `gitleaks_8.28.0_checksums.txt` of the release. Still open: set the repository variable `RAILHAND_GITLEAKS_SHA256` for the CI workflow of the GitHub Actions example. For local use install the binary into a folder on your PATH: `npm run install-gitleaks -- --dest ~/.local/bin` (the default folder is a temp folder).
- T-14, T-29: DONE on 2026-11-08 (Claude Code 2.1.322) and 2026-11-22 (Cursor CLI 2026.11.22-e9042b2, Copilot CLI 1.0.115). Open: the installed Claude Code is 2.1.331, so `doctor` warns, because no fixtures of that version exist.
- T-13, T-21, T-24, T-28, T-31: DONE (see the result tables of `e2e/SMOKE.md`). T-18 (review TC-2104): accepted by the owner on 2026-11-28, without a pull request because the repository had no remote at that time. Open: T-36 (TC-2215): the login with a GitHub App (an App and its key do not exist yet) and the schedule trigger of GitHub Actions (no scheduled run was seen on 2026-11-22 and 2026-11-28).
- T-32: try the GitHub App key and the Atlassian client credentials. Check the Confluence calls and the Jira link direction on a real site.
- Review the security code: `auth-oidc` (`jwt.ts`, `claims.ts`, `jwks.ts`, `provider.ts`), `auth-ldap` (`provider.ts`, `login-limiter.ts`, `escape.ts`, `input.ts`, `ldapts-client.ts`), `web-ui` (`csrf.ts`, `session.ts`, `server.ts`, `login.ts`, `api.ts`), the control API, and the sandbox (`runs/sandbox.ts`, `wrappers.ts`, `guard.ts`, `git-state.ts`, `platform/safe-git.ts`).
- Review the hand-written expected files (`convert.adf.json`, `convert.storage.xml`, `required-phrases.yaml`) and the 4-line edit in `src/runs/` made by T-07.
- `favicon.ico`: DONE on 2026-11-22 (made once and committed as a file, served at `/favicon.ico`, no image tool is needed to build or run). The owner replaced the icon on 2026-11-28 with a robot mascot (source: `packages/modules/web-ui/assets/robot-source.svg`). The file has 3 sizes (16, 32 and 48 px, AC-1704.4). The icon set also has `icon.svg`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png` and `manifest.webmanifest`. Checked in a browser on 2026-12-17 via `npm run demo -w @railhand/web-ui` (all icon routes and the manifest returned HTTP 200 and rendered cleanly).
- M7 (pi and local models): T-53 to T-57 are done and merged (pull requests 67 to 70, merged by the decision of Kiryl). T-59 (repair of knowledge files, D-96), T-60 (`knowledge refresh` with a story tracker and a local model), T-61 (a technology version that is a phrase, D-97), T-62 (`check`, `start <key>`, `resume` and `cancel` probe the local server, AC-218.9), T-63 (the token counter of agent runs, D-98: `lead status` and the pull request report show the tokens of a story), T-64 (a stopped or restarting local server is a transient failure, AC-1301.8 and AC-1313.4) and T-67 (counter of total, `repair-result` and failed agent runs, D-99) are done too. T-58 (the smoke test TC-2221) is done. T-65 (the rule of `laterSystem` follows Splash 1.8.0, D-95, TC-275) is done. Runs 1 and 2 used a local model and run 3 used `pi` with the own login of `github-copilot` and no API key variable (see the results table in `e2e/SMOKE.md`). The runs found that a local model can leave out `## Change log`, that it can write a phrase as the version of a technology, and that `serve --setup` needs a `web` block. The cloud fixture `success-cloud.jsonl` of `pi` is a real recording of 2026-12-15 (with the own login of `pi`, see `e2e/SMOKE.md`). Mixed mode `localModel.roles` (T-74) also passed a live end-to-end story run on 2026-12-17 with `developer` on Splash and cloud roles on `pi` (`github-copilot`) against local `fake-github`. The rule `pi.authEnv` also passed a live end-to-end story run on 2026-12-17 (`pi` with `provider: anthropic` and `authEnv: ANTHROPIC_OAUTH_TOKEN`, isolated `<runDir>/pi-agent` folder, 0 secret leaks).
- `auth-ldap`: the package contains `ldapts` (T-87, D-126), because npm 12 does not support `npm-shrinkwrap.json`. Version `0.1.0` cannot be installed. A check with a real LDAP directory and the review of the login code are still open.
- T-37: first release `0.1.0` published on 2026-12-19 from the monorepo `railhand/railhand`: all 20 `@railhand/*@0.1.0` packages are live on npm with Sigstore provenance, and `ghcr.io/railhand/railhand:0.1.0` (`:latest`) is published on GHCR. The temporary `NPM_TOKEN` is deleted and `release.yml` publishes with trusted publishing only. Still open: add the npm Trusted Publisher to all 20 packages right before the next release (a new setting expires when no publish uses it within 2 days), and split into four repositories for 1.0.
- Clean up on this computer: 3 exited Docker containers (`elated_ride`, `crazy_kilby`, `condescending_goodall`) and 3 `<none>` images from the Docker test builds, some leftover `railhand-test-*` temp folders, and a few old hung `node --test` processes. Maven and Gradle downloads are in `~/.m2` and `~/.gradle`.

## 6. How to work with the repository

```bash
export PATH=/opt/homebrew/bin:$PATH      # Node.js 26 on this Mac (default is 22)
npm ci --ignore-scripts
npm run typecheck && npm run lint && npm test && npm run test:scripts && npm run check:repo
npm run build && npm run pack:smoke
npm run e2e:fast                          # about 12 minutes
npm run e2e:jvm                           # needs JDK 21 and network on the first run
```

Start with `README.md`, `AGENTS.md` and the README and AGENTS file of each package. Each package README has a section "Chosen details" with the decisions that the spec left open.

## 7. Files of the review

`docs/validation/01` to `06`: traceability tables, defects with `file:line`, and spec ambiguities per area. They describe the state before the fix rounds, so a finding there may be fixed now (section 2 lists the main fixes).
