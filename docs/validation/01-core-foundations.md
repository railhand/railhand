# Validation report: 01-core-foundations

Scope: `core-api` (FR-101 to FR-109), `core-testkit` (FR-901 to FR-904), core-engine config and plugins (FR-201 to FR-212), CLI and platform (FR-801 to FR-812), and the T-00 scope (root files, `scripts/` checks, ESLint config, workflows, `tc-index.json`).
Reviewer: independent validation agent. No project file was changed.

## 1. Summary verdict

**PASS WITH DEFECTS.** The contract package, the testkit and most of the engine slice match the spec closely, and the tests are strong (they would fail if the behavior broke). Every TC of the slice has at least one test with its ID. There is one HIGH defect: a plugin installed in `plugins.dir` with `railhand plugin add` cannot load at run time, because it cannot resolve `zod` (peer dependency) or `@railhand/core-api` (a dev dependency that four modules import at run time). This breaks the documented install path of `auth-oidc` and `auth-ldap`. There are six MEDIUM defects and several LOW ones.

| Verdict | Count |
|---|---|
| OK | 102 |
| PARTIAL | 9 |
| MISSING | 0 |
| WRONG | 1 |

Defects: CRITICAL 0, HIGH 1, MEDIUM 6, LOW 14.

### Gate runs (Node v26.12.0, `export PATH=/opt/homebrew/bin:$PATH`)

| Gate | Command | Result |
|---|---|---|
| G-01 | `npm run typecheck -w core-api -w core-testkit -w core-engine` | 0 errors |
| G-02 | `npx eslint packages/core-api packages/core-testkit packages/core-engine scripts` | 0 errors, 0 warnings |
| G-03 | `npm test -w @railhand/core-api` | 71 pass, 0 fail, lines 100 %, branches 97.25 % |
| G-03 | `npm test -w @railhand/core-testkit` | 122 pass, 0 fail, lines 99.83 %, branches 96.27 % |
| G-03 | `npm test -w @railhand/core-engine` | 775 pass, 0 fail, 1 skipped (TC-815 Windows only, by platform), lines 98.74 %, branches 90.03 % |
| G-03 | `npm run test:scripts` | 98 pass, 0 fail, lines 96.19 %, branches 87.78 % |
| G-04 | `npm run check:repo` | passed (blocked-words skipped, no `BLOCKED_WORDS`) |
| - | `node scripts/build-tc-index.ts --check` | up to date (352 test cases) |

Extra experiment (in the scratchpad, outside the project): a copy of `packages/modules/auth-oidc` (with `dist/`, without `node_modules`) in a plain `plugins/` folder fails on import with `ERR_MODULE_NOT_FOUND Cannot find package 'zod' imported from .../plugins/auth-oidc/dist/config.js`. This is the state that `plugin add` leaves for a package without runtime dependencies.

## 2. Traceability table

Paths are relative to `packages/` unless they start with a root folder. Test files are relative to the package `test/` folder.

### core-api

| AC | Code | Test | Verdict | Note |
|---|---|---|---|---|
| AC-101.1 | `core-api/src/domain.ts:4-71` | `domain.test.ts` TC-101 (all unions, `UNKNOWN`, GateId `7` and `"0"`) | OK | `RunMode` also has a schema |
| AC-101.2 | `core-api/src/domain.ts:88-90` | `types.test.ts` TC-109 (`@ts-expect-error` at line 128) | OK | tsconfig includes `test/`, so the expect-error is type checked |
| AC-102.1 | `core-api/src/ports/*.ts` | `types.test.ts` TC-109 (key maps of every port, no implementation exported) | OK | Signatures match section 3.2 |
| AC-103.1 | `core-api/src/manifest.ts:62-79` | `manifest.test.ts` TC-102 | OK | |
| AC-103.2 | `core-api/src/strict.ts:8-18` | `manifest.test.ts` TC-102 (paths `foo`, `provides.bar`, `kind`, `coreApi`) | OK | |
| AC-103.3 | `core-api/src/module.ts:85-90` | `manifest.test.ts` TC-103 | OK | |
| AC-104.1 | `core-api/src/schemas/index.ts:23-35` | `schemas.test.ts` TC-104 | OK | 11 IDs, all strict |
| AC-104.2 | `core-api/package.json` `build`, `core-api/scripts/write-schemas.ts` | `schemas-drift.test.ts` TC-104 (build string) | OK | |
| AC-104.3 | `core-api/scripts/schema-files.ts:28-37` | `schemas-drift.test.ts` TC-104 (one char changed, missing, stray) | OK | |
| AC-104.4 | `core-api/src/schemas/findings.ts:15` | `schemas.test.ts` TC-105 | OK | |
| AC-105.1 | `core-api/src/errors.ts:16-33` | `errors.test.ts` TC-106 | OK | |
| AC-105.2 | `core-api/src/errors.ts:52-58` | `errors.test.ts` TC-106 | OK | |
| AC-105.3 | `core-api/src/errors.ts:60-82` | `errors.test.ts` TC-107 | OK | A 403 with a wait time becomes `transient` (documented extension) |
| AC-106.1 | `core-api/src/coverage.ts` | `coverage-model.test.ts`, TC-109 | OK | |
| AC-107.1 | `core-api/src/control.ts:116-128` | TC-109 | OK | |
| AC-108.1 | `core-api/src/context.ts:90-108` | TC-109 | OK | |
| AC-109.1 | `core-api/src/records.ts:23-139` | `records.test.ts` TC-108 | OK | |
| AC-109.2 | `core-api/src/records.ts:149-161` | `records.test.ts` TC-108 | OK | |

### core-testkit

| AC | Code | Test | Verdict | Note |
|---|---|---|---|---|
| AC-901.1 | `core-testkit/src/contracts/*.ts` | `contracts-fakes.test.ts` TC-901 | OK | One `describe<Port>Contract` per port, plus module provider |
| AC-901.2 | `contracts/issue-tracker.ts`, `state-store.ts`, `coverage-reader.ts`, `agent-runner.ts` | TC-901, TC-902 (`contracts-negative.test.ts`) | PARTIAL | `StateStore` contract has no "errors are OrchError" case. The `AgentRunner` "nothing outside" case only checks the temp root (`agent-runner.ts:91-99`), and no negative test proves that a writer outside fails (see L2) |
| AC-901.3 | `contracts/module-provider.ts:46-92` | TC-903 | PARTIAL | The zod check reads the declared range, not the resolved version, and passes when no zod entry exists (see L3) |
| AC-902.1 | `core-testkit/src/fakes/*.ts` | TC-901 | OK | |
| AC-902.2 | `fakes/agent-runner.ts:35-108`, `fakes/agent-scenario.ts` | `fake-agent.test.ts` TC-904, TC-908 | OK | |
| AC-902.3 | `fakes/agent-runner.ts:86-92` | TC-905 | OK | |
| AC-902.4 | `fakes/agent-scenario.ts:63-85` | TC-908 | OK | |
| AC-903.1 | `http/fake-server.ts:96-161` | `fake-http.test.ts` TC-906 | OK | Fails the test only with `t` or `close()` (see L4) |
| AC-903.2 | `http/fake-server.ts:102-108` | TC-906 | OK | |
| AC-904.1 | `util/clock.ts`, `util/temp.ts` | `clock-temp.test.ts` TC-907 | OK | |

### core-engine: config and plugins

| AC | Code | Test | Verdict | Note |
|---|---|---|---|---|
| AC-201.1 | `config/load-core.ts:61-79` | `config/load.test.ts` TC-201 | OK | |
| AC-201.2 | `config/load-core.ts:80-89` | TC-202 | OK | Argument `--mode` wins over env |
| AC-201.3 | `config/paths.ts` | TC-203 | OK | |
| AC-202.1 | `config/issues.ts`, `config/types.ts:4`, `cli/main.ts` | TC-204, `cli/main.test.ts` (config error exit 2) | OK | |
| AC-202.2 | `config/load.ts:18-25,64-80`, `plugins/start.ts` | TC-205 (`load.test.ts`, `plugins/start.test.ts`) | OK | |
| AC-202.3 | `config/core-schema.ts:164` | TC-204 type test, G-01 | OK | |
| AC-202.4 | `plugins/start.ts:76-96` | `plugins/start.test.ts` TC-205, TC-215 | OK | |
| AC-203.1 | `config/core-schema.ts:8`, `config/issues.ts:40-55` | TC-206 | OK | Module block `*Env` keys are checked too |
| AC-204.1 | `config/env-map.ts` | TC-207 | OK | |
| AC-204.2 | `config/env-map.ts:59-65` | TC-208 | OK | |
| AC-204.3 | `config/env-map.ts:92-110` | TC-209 | OK | |
| AC-204.4 | `config/env-map.ts:68-77` | TC-210 | OK | |
| AC-204.5 | `config/merge.ts:29-46` | TC-211 | OK | |
| AC-204.6 | `config/env-map.ts:72` | TC-212 | OK | |
| AC-205.1 | `config/presets.ts:57-79` | TC-213 | OK | |
| AC-205.2 | `config/presets.ts:58-60` | TC-214 | OK | |
| AC-205.3 | `plugins/start.ts:58-68`, `config/presets.ts:91-100` | TC-215 | OK | |
| AC-206.1 | `commands/config.ts:11-16` | `commands/config.test.ts` TC-216 | OK | |
| AC-206.2 | `commands/config.ts:18-46`, `config/sources.ts` | TC-216 | OK | |
| AC-207.1 | `plugins/discover.ts`, `plugins/load.ts:65-87` | `plugins/load.test.ts` TC-217 | PARTIAL | Discovery and `import(pathToFileURL())` match the text, but a plugin in `plugins.dir` cannot resolve `zod` or `core-api` (H1) |
| AC-207.2 | `plugins/load.ts:30-49,65-87` | TC-217 | OK | |
| AC-207.3 | `plugins/registry.ts:72-103` | `plugins/registry.test.ts` TC-218 | OK | |
| AC-208.1 | `plugins/load.ts:51-58` | TC-219 | OK | When the plugin resolves no zod at all the check is skipped and the start fails later on import (H1) |
| AC-209.1 | `plugins/start-checks.ts`, `plugins/selection.ts` | `plugins/start-checks.test.ts` TC-220 (all eight cases), `cli/run.test.ts` TC-220 | OK | False "too-many" risk (L5) |
| AC-209.2 | `plugins/start-modules.ts:63-85`, `cli/runtime.ts:89-98` | `plugins/start-modules.test.ts`, `cli/run.test.ts` TC-221 | OK | |
| AC-210.1 | `plugins/registry.ts:62-69` | TC-222 | PARTIAL | Code is right. The test named "distribution first" uses only plugin folders (L9) |
| AC-210.2 | `plugins/registry.ts:123-127` | TC-222 | OK | |
| AC-210.3 | `plugins/registry-items.ts:46-70` | TC-223 | OK | |
| AC-211.1 | `plugins/add.ts:78-111` | `plugins/add.test.ts` TC-224 | WRONG | `npm ci --omit=dev --ignore-scripts` runs only when `npm-shrinkwrap.json` exists. A package without runtime dependencies gets no `node_modules`, so its peer `zod` is missing and it cannot load (H1). Folder is `scope-name`, not `<name>` (documented) |
| AC-211.2 | `plugins/add.ts:66-69` | TC-224 | OK | |
| AC-212.1 | `commands/plugin-list.ts`, `plugins/package-info.ts:68-77` | `commands/doctor.test.ts` TC-225 | OK | |
| AC-212.2 | `commands/doctor.ts` | TC-225 | OK | |

### core-engine: CLI, work folder and platform

| AC | Code | Test | Verdict | Note |
|---|---|---|---|---|
| AC-801.1 | `cli/options.ts`, `cli/commands.ts` | `cli/main.test.ts` TC-801, `cli/process.test.ts` | OK | |
| AC-801.2 | `cli/main.ts`, `serve/loop.ts:150` | TC-801, TC-821 | OK | |
| AC-801.3 | `cli/module-command.ts` | TC-802 | OK | |
| AC-802.1 | `work/lock.ts:117-145` | `work/lock.test.ts` TC-803, `cli/run.test.ts` TC-803 | OK | |
| AC-802.2 | `work/lock.ts:132-140`, `cli/run-commands.ts:107-110` | `lead/records-crash.test.ts` TC-804, `cli/run.test.ts` TC-821 | PARTIAL | `serve` and `run-once` record the crash. The queued commands drop `staleFrom` (M2) |
| AC-802.3 | `work/requests.ts:143-171`, `cli/queue-commands.ts` | TC-805 | OK | |
| AC-802.4 | `cli/read-commands.ts` | TC-806 | PARTIAL | Lock untouched, but `lead status`, `best-practices status` and `doctor` create folders and run module `create()` (L1) |
| AC-802.5 | `work/requests.ts:68-100,176-185` | TC-807 | OK | |
| AC-802.6 | `work/keyed-mutex.ts`, `knowledge/service.ts:71` | `knowledge/service-refresh.test.ts` TC-808 | OK | |
| AC-803.1 | `work/layout.ts` | TC-811 | PARTIAL | Extra `logs/railhand.log` outside the layout and outside retention (M6) |
| AC-803.2 | `work/checkouts.ts:56-76` | `work/checkouts.test.ts` TC-809 | OK | |
| AC-803.3 | `work/checkouts.ts:92-117` | TC-810 | OK | |
| AC-803.4 | `work/layout.ts:100-115`, `engine/tick-run.ts:109` | TC-811, `engine/orchestrator-api.test.ts` | OK | |
| AC-803.5 | `repos/names.ts` | `repos/clones-names.test.ts` TC-812 | OK | `clones/` does not use these names (M1) |
| AC-803.6 | `repos/names.ts:12-16` | TC-812 | OK | |
| AC-804.1 | `log/logger.ts` | `log/logger.test.ts` TC-813 | OK | |
| AC-804.2 | `log/mask.ts` | `log/mask.test.ts` TC-814 | OK | Secrets under 4 characters are not masked (L8) |
| AC-804.3 | `log/logger.ts:47-49`, `log/run-log.ts:54`, `work/requests.ts:92` | TC-814 | OK | For the parts in this slice |
| AC-804.4 | `log/run-log.ts:59-67` | TC-813 | OK | |
| AC-805.1 | `platform/exec.ts`, `platform/exec-resolve.ts` | `platform/exec.test.ts` TC-815 | OK | |
| AC-805.2 | `platform/exec-resolve.ts:77-112` | TC-815 (unit, and a real test that is skipped off Windows) | OK | Real Windows run only in CI |
| AC-805.3 | `platform/kill-tree.ts` | TC-816 | OK | |
| AC-805.4 | `platform/exec.ts:68-81` | TC-816 | OK | |
| AC-806.1 | `platform/files.ts:41-81` | `platform/files.test.ts` TC-817 | OK | |
| AC-806.2 | `platform/files.ts:17-30` | TC-818 | OK | |
| AC-806.3 | `platform/paths.ts` | TC-818 | OK | |
| AC-807.1 | `serve/loop.ts`, `serve/health.ts:22-25`, engine observe | `serve/loop.test.ts`, `serve/tick-options.test.ts` TC-819 | OK | |
| AC-807.2 | `serve/health.ts`, `work/lock.ts:103-108` | `serve/health.test.ts` TC-820 | OK | |
| AC-807.3 | `serve/loop.ts:73-82,128-151` | TC-821 (`serve/serve-signal.test.ts`, `loop.test.ts`) | OK | |
| AC-808.1 | `repos/locator.ts:83-106` | `repos/locator.test.ts` TC-822 | OK | |
| AC-808.2 | `repos/locator.ts:117-129` | TC-822 | OK | |
| AC-808.3 | `repos/locator.ts:136-152`, `repos/clones.ts:58-73` | TC-823 | PARTIAL | Clones are keyed by the bare repository name (M1) |
| AC-808.4 | `repos/clones.ts:82-98` | TC-824 | OK | |
| AC-808.5 | `repos/rate-limit.ts` | TC-825 | OK | |
| AC-809.1 | `serve/run-once.ts` | `serve/run-once.test.ts`, `cli/run.test.ts` TC-826 | OK | |
| AC-809.2 | `notify/console.ts`, markdown manifest `modes: [local]` | `cli/actions-mode.test.ts` TC-827 | OK | "atlassian only" is enforced by the module manifests, not by the core |
| AC-809.3 | `cli/run-commands.ts:55-74` | TC-827 | OK | |
| AC-809.4 | `serve/list-due.ts` | TC-831 | OK | |
| AC-810.1 | `work/retention.ts` | `work/retention.test.ts` TC-828 | OK | |
| AC-811.1 to AC-811.3 | `engine/orchestrator.ts`, `engine/tick-run.ts` | `engine/tick.test.ts` TC-829 | OK | |
| AC-812.1 | `platform/module-context.ts` | `platform/module-context.test.ts` TC-832 | OK | |
| AC-812.2 | `platform/http.ts` | TC-832 | OK | |
| AC-812.3 | `platform/secrets.ts`, `engine/config-defaults.ts:10` | TC-833 | OK | Keychain needs the name prefix `keychain:` (L13) |

### T-00 scope

| Item | Code | Verdict | Note |
|---|---|---|---|
| Root `package.json`, `engines`, workspaces order, scripts of plan section 5 | `package.json` | OK | |
| `.npmrc` (`min-release-age=7`, `engine-strict=true`), `.editorconfig`, `.gitattributes` | root | OK | |
| ESLint against architecture section 7, NFR-10, NFR-11 | `eslint.config.mjs` | PARTIAL | Limits, typed rules and relative-import rule are right. No rule enforces "module imports core-api with `import type` only", "never another module or core-engine", or "`node:http` only in web-ui and the fake server". The `exec` ban covers only named imports (M5) |
| Workflows against G-08, G-09, NFR-13 | `.github/workflows/ci.yml` | OK | Matrix and `npm audit signatures` match. Small gaps in L10 |
| `scripts/` checks (blocked-words, package-docs, allowed-deps, long-strings, check-tc-ids) | `scripts/*.ts` with tests | OK | |
| `docs/spec/tc-index.json` | `scripts/build-tc-index.ts --check` | OK | Up to date. Not checked in CI (L10) |
| `docs/tasks-done.json` | | OK | |

All test cases of the slice have tests with their ID: TC-101 to TC-109, TC-201 to TC-225, TC-801 to TC-829, TC-831 to TC-834, TC-901 to TC-908.

## 3. Defects

### HIGH

**H1. A plugin installed in `plugins.dir` cannot load: `zod` and `@railhand/core-api` do not resolve.**
- Where: `core-engine/src/plugins/add.ts:96-104` (runs `npm ci` only when `npm-shrinkwrap.json` exists), `core-engine/src/plugins/load.ts:60-72` (imports the entry without any resolution help). Runtime imports of `core-api` that is only a dev dependency: `modules/github/src/auth.ts:2`, `modules/auth-ldap/src/provider.ts:2`, `modules/auth-oidc/src/remote.ts:1`, `modules/atlassian/src/auth/client-credentials.ts:1` (`isOrchError`).
- Spec: AC-207.1, AC-211.1, FR-208 ("the zod that a plugin resolves"), architecture section 4 ("a module depends only on core-api, with `import type` only"). `modules/auth-oidc/README.md:19` says the install path is `railhand plugin add @railhand/auth-oidc`.
- What is wrong: `zod` is a peer dependency of each module and `core-api` is a dev dependency. `plugin add` of `auth-oidc` (no runtime dependency, so no shrinkwrap and no `npm ci`) leaves a folder with no `node_modules`. Node.js then looks for `zod` in the parent folders of `~/.railhand/plugins/...` and finds nothing. The scratchpad experiment gives `ERR_MODULE_NOT_FOUND Cannot find package 'zod'`. `auth-ldap` (with shrinkwrap) gets `zod` only if the shrinkwrap lists the peer, and it never gets `core-api`, which `provider.ts` imports at run time. Bundled modules work only because the distribution hoists both packages. The FR-208 check is also skipped in this case, because `installedVersion('zod', dir)` gives `undefined`.
- Fix: (1) Replace the runtime `isOrchError` imports in modules with a shape check or a `ctx` helper, and add a lint rule (see M5). (2) Decide in the spec how a `plugins.dir` plugin resolves `zod`: either `plugin add` always installs the peers (`npm install --omit=dev --ignore-scripts --no-save` or a shrinkwrap that must list `zod`), or the loader registers a resolve hook (`module.register`) that maps `zod` and `@railhand/core-api` to the core copies. (3) Add a test that loads a real module from a temp `plugins/` folder outside the workspace.

### MEDIUM

**M1. The clone cache is keyed by the bare repository name.**
- Where: `core-engine/src/repos/locator.ts:146`, `core-engine/src/repos/clones.ts:58-73`.
- Spec: AC-808.3, AC-803.5 (names must not collide), layout section 3.2.
- What is wrong: `team-a/common-lib` and `team-b/common-lib` both use `clones/common-lib`. When the folder exists, `use()` only fetches its old `origin`, so a later locate of `team-b/common-lib` silently gives the files of `team-a/common-lib` to the agent.
- Fix: use a unique folder (for example the `RepoNames` scheme `owner--name`, or `host-owner-name`), and check `git remote get-url origin` against `info.cloneUrl` before reuse.

**M2. A stale lock taken by a queued command loses the crash record.**
- Where: `core-engine/src/work/requests.ts:162-170`, `core-engine/src/cli/queue-commands.ts:73-82`.
- Spec: AC-802.2.
- What is wrong: `dispatchCommand` takes a stale lock and replaces it, but `lock.staleFrom` is never given to `orch.recordStaleLock`. After a crash of `serve`, a `check` or `cancel` command removes the old lock and the process crash is never reported.
- Fix: return `staleFrom` from `dispatchCommand` (or pass it into `act`) and call `recordStaleLock` in `withRuntime`, as `startRecorded` does for `serve`.

**M3. Every `git` failure is `permanent`.**
- Where: `core-engine/src/platform/git.ts:37-40`.
- Spec: FR-702 (kind decides the Team Lead action), NFR-05.
- What is wrong: a network failure of `clone`, `fetch` or `pull --ff-only` (used by the locator, the clone cache and checkouts) becomes `permanent`, so the Team Lead blocks the story instead of a retry.
- Fix: map a timeout and typical network texts (`Could not resolve host`, `Connection timed out`, `early EOF`, HTTP 5xx, `RPC failed`) to `transient`.

**M4. No time limit on `git`, `npm pack`, `npm ci` and `tar`.**
- Where: `core-engine/src/platform/git.ts:31-36` (no default `timeoutMs`), callers in `repos/locator.ts`, `repos/clones.ts`, `work/checkouts.ts`, and `plugins/add.ts:49,55,98`.
- Spec: NFR-05 ("every wait has a limit").
- What is wrong: a hung network call blocks the tick, so the heartbeat stops and the whole `serve` loop is stuck.
- Fix: a default timeout in `runGit` (for example 10 minutes for clone and fetch, 1 minute for local commands) and in `addPlugin`.

**M5. The lint config does not enforce the package boundaries of architecture sections 4 and 7.**
- Where: `eslint.config.mjs:12-37,59-65`.
- Spec: architecture section 4 ("a module depends only on core-api, with import type only, and never on another module or on core-engine"), section 7 (`node:http` only in `web-ui` and the test fake server, `child_process.exec` banned), `AGENTS.md` rules.
- What is wrong: `@railhand/` is allowed for every file. So a runtime import of `core-api` in a module, or an import of `core-engine` or of another module, passes. Four runtime imports already exist (H1). `import * as cp from 'node:child_process'` with `cp.exec(...)` passes the `exec` ban. `node:http` is used in `modules/atlassian/src/commands/login.ts` with no lint finding (this may be a needed exception, but the spec does not list it).
- Fix: for `packages/modules/**`, add `no-restricted-imports` paths for `@railhand/core-api` with `allowTypeImports: true`, and patterns that forbid `@railhand/core-engine` and the other module packages. Add `no-restricted-syntax` or `importNames: ['default']` for namespace imports of `child_process`. Add a `node:http` restriction with the allowed files.

**M6. `logs/railhand.log` is outside the layout and never trimmed.**
- Where: `core-engine/src/cli/runtime.ts:82`, `core-engine/src/work/retention.ts:90-104`.
- Spec: AC-803.1 (layout has `logs/process.jsonl` only), AC-810.1, NFR-06.
- What is wrong: every log line of every command is appended to `railhand.log` forever. A long `serve` run grows the file without limit.
- Fix: add the file to the layout and trim it in `runRetention` (the same time rule as `process.jsonl`), or write the process log lines to `process.jsonl`.

### LOW

- **L1.** `core-engine/src/cli/read-commands.ts:85-124` and `cli/runtime.ts:79`: `lead status`, `best-practices status` and `doctor` run `ensureWorkDir`, `createModuleContext` (`mkdir` of `dataDir`, `platform/module-context.ts:46`) and each module `create()` (for example markdown `first-start.ts:19-20` makes folders). AC-802.4 says these commands "SHALL only read files". Fix: boot read-only commands without `ensureWorkDir` and with a context that does not create `dataDir`, or write the exception in the spec.
- **L2.** `core-testkit/src/contracts/agent-runner.ts:91-99`: the "nothing outside `runDir` and `cwd`" case only snapshots the temp root, not `os.tmpdir()` or the home folder. `contracts/state-store.ts` has no "errors are OrchError" case (AC-901.2). There is no negative test that a runner that writes outside fails. Fix: add the cases and a broken-runner test in `contracts-negative.test.ts`.
- **L3.** `core-testkit/src/contracts/module-provider.ts:84-90`: the zod case reads the declared range, and returns early when no zod entry exists. Fix: resolve `zod/package.json` from the package folder, and fail when the module imports zod but declares none.
- **L4.** `core-testkit/src/http/fake-server.ts:139-143`: an unmatched request fails the test only when the caller passes `t` or calls `close()`. Fix: make `t` required, or document it in the README contract.
- **L5.** `core-engine/src/plugins/start-checks.ts:37-40`: "more than one tracker setup" counts every selected module with an `IssueTracker` adapter. A notifier from a tracker module (for example `markdown-attention` with `modules.tracker: atlassian`) gives a false start error. Fix: count only the module of `modules.tracker`, or the adapters that the config selects for the port.
- **L6.** D-21: `core-engine/src/platform/kill-tree.ts:58-59` uses `Date.now()` and `platform/exec.ts:75` uses `setTimeout`. These are platform helpers with real-process tests (allowed by the test seams), but the rule text says "never". Fix: accept in the spec as a platform exception, or inject a clock.
- **L7.** `core-engine/src/plugins/start-modules.ts:72` uses `process.platform`, and `platform/module-context.ts:50` uses `homedir()` instead of the injected home of the CLI context. Windows path behavior of module blocks cannot be tested on another system.
- **L8.** `core-engine/src/log/mask.ts:4`: secrets shorter than 4 characters are not masked. AC-804.2 says every secret. It is documented in the README. Fix: warn at `secrets.get` for a short secret.
- **L9.** `core-engine/test/plugins/registry.test.ts:84`: the test is named "distribution first" but uses only plugin folders, so the `rank()` order of `registry.ts:62-69` is not tested.
- **L10.** CI (`.github/workflows/ci.yml`): `npm run lint` has no `--max-warnings 0` (G-02 says 0 warnings). `build-tc-index --check` is not run, so `tc-index.json` can drift from the spec. No step makes sure npm is 11.10 or newer (NFR-13). With `engine-strict=true` the Node.js 24.12 job fails if its bundled npm is older (not verified, depends on the npm version that Node.js 24.12 bundles).
- **L11.** `core-testkit/README.md:158` says the root `package-lock.json` still needs an `npm install` for `yaml`. The lock file is in sync now (checked). The text is stale.
- **L12.** `core-engine/src/platform/files.ts:17-19,74`: `atomicWrite` turns every `\r` into `\n`, also a lone CR that the content needs. Fix: change only CRLF, or add an option for raw content.
- **L13.** `core-engine/src/platform/secrets.ts:56-61`: a keychain secret is read only with the name prefix `keychain:`. No module uses this prefix, so a `*Keychain` config key (FR-203) has no working path. Fix: document the module side (a module calls `get('keychain:' + value)` for `*Keychain` keys) in core-api `ModuleSecrets`, or let the core resolve `*Keychain` keys.
- **L14.** `core-engine/src/platform/http.ts:68-75`: a retry of `ctx.http.request` with a stream body sends a used stream. Fix: retry only when the body is a string, a `Uint8Array` or absent, and document it.

## 4. Spec ambiguities

1. **Plugin dependency resolution (FR-207, FR-208, FR-211).** Modules have `zod` as a peer and `core-api` for types. The spec does not say how a plugin in `plugins.dir` gets them. AC-211.1 says "run `npm ci`", but `npm ci` needs a lock file, and AC-211.2 asks for a shrinkwrap only when there are runtime dependencies. This gap causes H1.
2. **Override of roles (AC-210.2).** The override folders are `prompts.overrideDir` and `skills.overrideDir`. The AC says "a prompt, role or skill", but no folder for roles is named. The code supports prompt and skill overrides only.
3. **Keychain key naming (AC-812.3, FR-203).** `secrets.get(name)` gets only a name, but the AC selects the keychain by the key suffix `*Keychain`, which the core never sees. The implementation chose the prefix `keychain:`.
4. **Plugin folder name (AC-211.1).** `<plugins.dir>/<name>/` for a scoped name. The code uses `scope-name` (documented).
5. **Order "plugin folders by name" (AC-210.1).** Folder name or package name? The code sorts by package name.
6. **"Only read files" (AC-802.4).** `lead status` and `best-practices status` need modules (tracker, state store) to read. Creating modules may create folders. The spec should say if this is allowed.
7. **`fixedClock.advance` (test-strategy section 2).** It ends all pending sleeps, whatever their length. Tests of wait lengths must record the `sleep` arguments instead (as TC-832 does). The spec could say this.
8. **"Atlassian tracker only" in GitHub Actions mode (AC-809.2).** It is enforced only by the `modes` of each module manifest, not by a core start check.
9. **`core-testkit` runtime dependency `yaml`.** The architecture table lists only `core-api` and `zod`, but the scenario file of section 3.1 is YAML.
