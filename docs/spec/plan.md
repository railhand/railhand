---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec]
---
# Railhand: Implementation plan

| Field | Value |
|---|---|
| Status | Approved |
| Index | [README](README.md) |
| Last updated | 2027-01-02 |

## 1. Prerequisites (done by a person)

| ID | Prerequisite | Needed before |
|---|---|---|
| P-01 | A GitHub repository `<github-org>/railhand` with GitHub Actions on, the secret `BLOCKED_WORDS`, and branch protection of `main` with the CI jobs as required checks | the CI part of T-00 |
| P-02 | Two public GitHub test repositories made from the JVM fixtures, and a GitHub token for them (A-05) | T-13 real call, T-21 |
| P-03 | A Claude Code login of the developer, and later Cursor and Copilot licenses | T-14, T-21, T-29 |
| P-04 | A test Jira project and Confluence space with the statuses of the default map | T-28 |
| P-05 | A GitHub App with the rights contents, pull requests, checks (read), actions (read) and commit statuses (read), and an Atlassian service account | T-32, T-36 |
| P-06 | A test OIDC provider and a test LDAPS server, and the npm scope `@railhand` | T-36, T-37 |
| P-07 | `splash` 1.8.0 (`brew install incoai/tap/splash`) and `pi` 1.10.0 (`curl -fsSL https://pi.dev/install.sh \| sh`), checked with `splash --version` and `pi --version` | the fixture recording of T-57, T-58 |

When a prerequisite is missing, the implementing agent finishes the parts of the task that do not need it, then stops and asks.

## 2. Milestones

| Milestone                     | Goal                                                                                                                                                                                         | Exit criteria                                                                      |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| M1 Local MVP                  | A full story runs end to end on local Markdown files under macOS, Linux and Windows                                                                                                          | T-00 to T-21 done, G-01 to G-10 pass, TC-2207, TC-2208, TC-2209, TC-2211 and TC-2219 pass   |
| M2 Web UI and PR reviews      | Web page, control API, PR review requests, plugin review checks                                                                                                                              | T-22 to T-24 and T-38 done, TC-2210, TC-2212, TC-2217 and TC-2218 pass                                         |
| M3 Jira and Confluence        | `atlassian` and `slack-webhook` in local mode                                                                                                                                                | T-25 to T-28 done, TC-2213 passes                                                  |
| M4 Cursor and Copilot         | Two more agent modules                                                                                                                                                                       | T-29 to T-31 done, TC-2214 passes                                                  |
| M5 GitHub Actions and service | `run-once` in jobs, GitHub App, `oauth2-client-credentials`, Docker image, login plugins                                                                                                     | T-32 to T-36 done, TC-2215 passes                                                  |
| M5.1 Module settings | The page "Settings" in `web-ui` with sections that modules give, the first section for the Jira workflow of `atlassian`, Generate of YAML, `serve --setup`, and Save in local mode (D-64 to D-80) | T-46 to T-52 done, TC-1725 and TC-2220 pass |
| M6 Documentation              | Module pages in every package, the integration guide (step-by-step local setup: config YAML, GitHub and Claude Code tokens including OAuth, answers, spec approval, story monitoring on macOS, Linux and Windows), colorful diagrams, and the `docs` check ([documentation](packages/documentation.md)) | T-39 to T-45 done, TC-2301 to TC-2310 pass, TC-2312 to TC-2314 checked by a person |
| M7 Pi agent and local models | The core block `localModel` for local inference servers, `claude-code` with a local model, and the new agent module `@railhand/pi` (D-88 to D-95) | T-53 to T-74 done, TC-2221 and TC-2222 pass |
| Follow-ups | Changes found in real runs and reviews (D-102 to D-126) | T-75 to T-87 done |
| Release 1.0                   | Four public repositories and npm packages                                                                                                                                                    | T-45, T-58 and T-37 done                                                           |

Version 0.1.0 was published from the one repository on 2026-12-19. The split and 1.0 are T-37.

```mermaid
flowchart LR
  T00[T-00 setup] --> T01[T-01 core-api]
  T01 --> T02[T-02 testkit]
  T02 --> T03[T-03 config, plugins] & T04[T-04 platform]
  T03 & T04 --> T05[T-05 agent runs]
  T05 --> T06[T-06 workflow 1] --> T07[T-07 workflow 2]
  T05 --> T08[T-08 gates] & T09[T-09 knowledge] & T17[T-17 prompts]
  T06 --> T10[T-10 Team Lead]
  T09 --> T18[T-18 best practices]
  T07 & T08 & T09 & T10 --> T11[T-11 composition, CLI, serve]
  T02 --> T12[T-12 markdown] & T13[T-13 github] & T14[T-14 claude-code] & T15[T-15 library, jacoco] & T16[T-16 notifiers]
  T11 & T12 & T13 & T14 & T15 & T16 & T17 & T18 --> T19[T-19 distribution] --> T20[T-20 e2e] --> T21[T-21 M1 smoke]
  T21 --> M2[M2] --> M3[M3] --> M4[M4] --> M5[M5] --> T46[T-46 settings contract]
  T46 --> T47[T-47 settings host, Generate] & T49[T-49 web-ui settings] & T50[T-50 Jira workflow section]
  T47 --> T48[T-48 setup mode]
  T47 & T49 --> T51[T-51 Save]
  T48 & T50 & T51 --> T52[T-52 M5.1 smoke] --> T39[T-39 docs base, guide]
  T39 --> T40[T-40 engine docs] & T41[T-41 core, packs, cli docs] & T42[T-42 tracker, host docs] & T43[T-43 agent docs] & T44[T-44 other module docs]
  T40 & T41 & T42 & T43 & T44 --> T45[T-45 docs review] --> T37[T-37 release]
  T45 --> T53[T-53 local model contract]
  T53 --> T54[T-54 config, probe, checks] & T56[T-56 claude-code local] & T57[T-57 pi module]
  T54 --> T55[T-55 run routing, e2e]
  T55 & T56 & T57 --> T58[T-58 M7 smoke] --> T37
  T05 & T09 --> T59[T-59 repair of knowledge files] --> T37
  T09 --> T60[T-60 command keys] --> T37
  T09 & T59 --> T61[T-61 technology version] --> T37
  T54 & T60 --> T62[T-62 probe of queued commands] --> T37
  T01 & T05 & T08 & T10 & T14 & T57 --> T63[T-63 token counter] --> T37
  T56 & T57 --> T64[T-64 server down is transient] --> T37
  T54 --> T65[T-65 later_system rule] --> T37
  T17 & T58 --> T66[T-66 prompt fixes of local runs] --> T37
  T05 & T08 & T10 & T63 --> T67[T-67 repair and failed run counter] --> T37
  T66 --> T68[T-68 align review-spec and fix-spec] --> T37
  T01 & T07 & T66 --> T69[T-69 pr-comment needsHuman] --> T37
  T61 --> T70[T-70 quiet empty version and JS edition hint] --> T37
  T07 & T11 --> T71[T-71 refuse resume and cancel on final stories] --> T37
  T09 & T10 & T64 --> T72[T-72 retry transient analyze-repository] --> T37
  T07 & T68 --> T73[T-73 independent parts deps and prompt fixes] --> T37
  T53 & T54 & T55 & T56 & T57 --> T74[T-74 mixed mode localModel.roles] --> T37
  T09 --> T75[T-75 commands.install] & T76[T-76 profile block reason] --> T37
  T09 & T17 --> T77[T-77 prompt size limit] --> T37
  T07 & T09 & T11 --> T78[T-78 one clone root] --> T82[T-82 no second Gate 6] --> T37
  T06 & T07 & T11 --> T79[T-79 story repository] --> T37
  T09 & T17 & T18 --> T80[T-80 maxFileKb 40] --> T37
  T07 & T17 --> T81[T-81 no local paths in PR] --> T37
  T10 & T12 & M2 --> T83[T-83 old problems] --> T84[T-84 cleanup] --> T37
  T57 --> T85[T-85 pi logs] --> T37
  T05 & T84 --> T86[T-86 Windows] --> T37
  M5 --> T87[T-87 plugin dependencies] --> T37
```

## 3. Tasks

Every task is test-first: write the test cases of the task as failing tests, run them and see them fail for the expected reason, then write the code. T-00 has no production code. HIGH tasks have a human gate (section 4).

`[P]`: the task can run at the same time as other `[P]` tasks whose dependencies are done. Shared files (`package.json`, `README.md`, `AGENTS.md` and `src/index.ts` of a package, `core-engine/src/cli/commands.ts`, `core-engine/src/actions/executor.ts` for one `HANDLERS` entry and `core-engine/src/actions/action-meta.ts` for one `META` entry, `packages/cli/package.json`, `docs/tasks-done.json`) are changed only by adding lines, and the task that merges later resolves conflicts. `package-lock.json` is made again with `npm install --package-lock-only --ignore-scripts` after such a merge, only after the person agreed. All other files belong to one task.

| ID | Task | Files | Covers | Depends on | Risk | Done when | Parallel |
|---|---|---|---|---|---|---|---|
| T-00 | Workspace setup: root `package.json` (workspaces, scripts of section 5, `engines`), `.npmrc`, `.editorconfig`, `.gitattributes`, `tsconfig.base.json`, `eslint.config.mjs`, CI workflows, `scripts/` checks with their own tests (TC-1312 for `scripts/scrub-fixture.ts`), `scripts/install-gitleaks.ts`, `docs/spec/tc-index.json`, `docs/tasks-done.json`, package folders with `package.json`, `tsconfig.json`, `tsconfig.build.json`, `README.md`, `AGENTS.md`, `LICENSE`. Copy this spec into `docs/spec/` | root files, `scripts/`, `packages/**/package.json`, `docs/spec/` | NFR-02, NFR-07, NFR-09 to NFR-11, NFR-13, AC-1307.3 (scrub script) | none | LOW | G-01, G-02, G-04 pass locally. After P-01: CI green on three systems | |
| T-01 | `core-api` | `packages/core-api/**` | FR-101 to FR-109 | T-00 | MEDIUM | G-01 to G-03 for the package | |
| T-02 | `core-testkit` | `packages/core-testkit/**` | FR-901 to FR-904 | T-01 | LOW | G-01 to G-03 | [P] |
| T-03 | Config, plugins, registry | `core-engine/src/config/`, `src/plugins/`, `src/commands/{config,doctor,plugin-list}.ts` | FR-201 to FR-212 | T-02 | MEDIUM | G-01 to G-03 | |
| T-04 | Platform helpers, module context, logs, lock, requests, `workDir`, checkouts | `core-engine/src/platform/` (with `module-context.ts`), `src/log/`, `src/work/` | FR-802 to FR-806, FR-812 (TC of T-04 in the note) | T-02 | MEDIUM | G-01 to G-03 on three systems | [P] |
| T-05 | Agent runs, prompt store, roles, skills, sandbox, read-only guard | `core-engine/src/runs/`, `src/prompts/` | FR-601 to FR-606 | T-03, T-04 | HIGH (sandbox) | G-01 to G-03 on three systems | |
| T-06 | Workflow part 1: `decide`, executor with the service interfaces, start to spec review | `core-engine/src/workflow/`, `src/actions/`, `src/engine/services.ts` | FR-301 to FR-306 | T-05 | MEDIUM | G-01 to G-03 | |
| T-07 | Workflow part 2: sub-tasks to story end, rebase, cancel | `core-engine/src/workflow/`, `src/actions/` | FR-307 to FR-319 | T-06 | MEDIUM | G-01 to G-03 | |
| T-08 | Quality gates | `core-engine/src/gates/` | FR-401 to FR-412 | T-05 | MEDIUM | G-01 to G-03 | [P] |
| T-09 | Repository knowledge and profile approval | `core-engine/src/knowledge/`, `src/commands/{knowledge,best-practices}.ts` | FR-501 to FR-512 | T-05 | MEDIUM | G-01 to G-03 | [P] |
| T-10 | Team Lead, its types and `LeadAction` handling | `core-engine/src/lead/`, `src/actions/lead-actions.ts`, `src/commands/lead-status.ts` | FR-701 to FR-707 (not TC-702, TC-722) | T-06 | MEDIUM | G-01 to G-03 | [P] |
| T-11 | Composition root, observe, tick, CLI, serve loop, health, locator, retention | `core-engine/src/engine/{orchestrator,observe,tick}.ts`, `src/cli/`, `src/serve/`, `src/repos/`, `src/work/retention.ts` | FR-801, FR-807 to FR-811 (M1 parts), TC-702, TC-722 | T-07 to T-10 | MEDIUM | G-01 to G-03 | |
| T-12 | `markdown` module with `markdown-attention` | `packages/modules/markdown/**` | FR-1101 to FR-1110 | T-02 | MEDIUM | G-01 to G-03 | [P] |
| T-13 | `github` module (token auth) | `packages/modules/github/**` | FR-1201 to FR-1209 (not AC-1202.2) | T-02 | HIGH (writes to code hosts) | G-01 to G-03 | [P] |
| T-14 | `claude-code` module | `packages/modules/claude-code/**` | FR-1301, FR-1302, FR-1306, FR-1307 | T-02 | HIGH (recording costs money) | G-01 to G-03, fixtures recorded and scrubbed | [P] |
| T-15 | `best-practices-library`, `coverage-jacoco` | two module folders | FR-1401, FR-1402, FR-1501 (TC-1501 with `sample.xml`) | T-02 | LOW | G-01 to G-03 | [P] |
| T-16 | `console` and `desktop` notifiers | `core-engine/src/notify/`, `packages/modules/desktop/**` | FR-1601, FR-1602 | T-02 | LOW | G-01 to G-03 on three systems | [P] |
| T-17 | Prompt pack | `packages/packs/prompts/**` | FR-2001 to FR-2004 | T-05 | MEDIUM | G-03, TC-2001 to TC-2006 | [P] |
| T-18 | Best-practices pack, 8 technologies | `packages/packs/best-practices/**` | FR-2101, FR-2102 (not TC-2102) | T-09 | MEDIUM | TC-2101, TC-2103 pass, person approved the content | [P] |
| T-19 | Distribution package and example configs, with the M1 modules as dependencies | `packages/cli/**` | FR-1001 | T-11 to T-18 | LOW | G-05, G-10 | |
| T-20 | Fixtures, e2e harness, test-only plugins, kill hook, real JaCoCo reports for TC-1501, TC-2102 | `fixtures/`, `e2e/`, `packages/modules/coverage-jacoco/test/fixtures/`, `core-engine/src/actions/test-hook.ts` | TC-2201 to TC-2206, TC-2216, TC-1501, TC-2102 | T-19 | LOW | G-06, G-07 | |
| T-21 | M1 manual smoke | `e2e/SMOKE.md` | TC-2207 to TC-2209, TC-2211, TC-2219 | T-20 | HIGH (real model cost, real PRs) | D-08 met, results written | |
| T-22 | `web-ui` (adds its package to `cli`) | `packages/modules/web-ui/**`, `packages/cli/package.json` | FR-1701 to FR-1705 | T-21 | HIGH (web server) | G-01 to G-03 | |
| T-38 | Control API in core-engine, start and stop of `WebUi` in `serve` | `core-engine/src/engine/control.ts`, `src/serve/loop.ts` | FR-813 | T-21 | MEDIUM | G-01 to G-03 | [P] |
| T-23 | Review requests and plugin review checks | `core-engine/src/workflow/review-steps.ts`, `src/actions/review-mapping.ts`, `src/runs/review-checks.ts` | FR-320, FR-607 | T-21 | MEDIUM | G-01 to G-03, G-06 | [P] |
| T-24 | M2 manual smoke | `e2e/SMOKE.md` | TC-2212, TC-2210, TC-2217, TC-2218 | T-22, T-23, T-38 | HIGH (real PR comments) | items seen and written | |
| T-25 | `atlassian`: client, `api-token` auth, Jira tracker and state, ADF, comments | `packages/modules/atlassian/src/{index,client}.ts`, `src/auth/api-token.ts`, `src/jira/**`, `src/commands/check-workflow.ts`, `packages/cli/package.json` | FR-1801 to FR-1807 (ADF part of FR-1806), FR-1810, AC-1809.1, AC-1809.4 | T-24 | MEDIUM | G-01 to G-03 | |
| T-26 | `atlassian`: Confluence, storage format, `jira-mention`, `oauth2-3lo`, `atlassian login` | `src/confluence/**`, `src/mention.ts`, `src/auth/oauth2-3lo.ts`, `src/commands/login.ts` | FR-1806 (storage), FR-1808, AC-1805.2, AC-1809.2 | T-25 | MEDIUM | G-01 to G-03 | |
| T-27 | `slack-webhook` | `packages/modules/slack-webhook/**`, `packages/cli/package.json` | FR-1603 | T-24 | LOW | G-01 to G-03 | [P] |
| T-28 | M3 manual smoke. A person answers each question round in one Jira comment with the lines `Q1: ...`, `Q2: ...` and then sets the status `Refined`. The check also covers the direction and the number of the `Blocks` links (Blocks check) | `e2e/SMOKE.md` | TC-2213 | T-26, T-27 | HIGH (writes to a real Jira site) | TC-2213 passes | |
| T-29 | Check Cursor and Copilot CLI flags, record fixtures | `packages/modules/{cursor-cli,copilot-cli}/test/fixtures/` | FR-1305, AC-1307.3 | T-28 | HIGH (recording costs money) | fixtures recorded and scrubbed, spec matches or was updated after asking | |
| T-30 | `cursor-cli`, `copilot-cli` | two module folders, `packages/cli/package.json` | FR-1303, FR-1304, FR-1307 | T-29 | MEDIUM | G-01 to G-03 | |
| T-31 | M4 manual smoke | `e2e/SMOKE.md` | TC-2214 | T-30 | HIGH (real model use) | TC-2214 passes | |
| T-32 | GitHub Actions mode: `run-once --list-due`, `--fresh-work-dir`, GitHub App auth, `oauth2-client-credentials`, example workflow | `core-engine/src/serve/list-due.ts`, `github/src/auth.ts`, `atlassian/src/auth/client-credentials.ts`, `packages/cli/examples/github-actions/` | FR-809, AC-1202.2, AC-1809.3, FR-1002 | T-31 | HIGH (credentials) | G-01 to G-03 | |
| T-33 | Docker image, service mode, release workflow | `packages/cli/Dockerfile`, `.github/workflows/release.yml` | FR-1003, FR-1004 | T-31 | MEDIUM | G-11 | [P] |
| T-34 | `auth-oidc` | `packages/modules/auth-oidc/**` | FR-1901 | T-22 | HIGH (authentication) | G-01 to G-03 | [P] |
| T-35 | `auth-ldap` (with `ldapts` in the package, D-126) | `packages/modules/auth-ldap/**` | FR-1902 | T-22 | HIGH (authentication) | G-01 to G-03 | [P] |
| T-36 | M5 manual smoke | `e2e/SMOKE.md` | TC-2215 | T-32 to T-35 | HIGH (credentials, real runs) | TC-2215 passes | |
| T-46 | Module settings contract: the types of core-api section 3.11, `SETTINGS_FORMAT`, `parseSettingsView`, `SettingsDraftSchema`, `ConfigChangeSchema`, and the optional fields `ModuleInstance.settings`, `ControlApi.settings` and `ProcessStatus.setupMode` | `packages/core-api/src/settings.ts`, `src/module.ts`, `src/control.ts` and `src/index.ts` (added lines), `packages/core-api/test/settings.test.ts`, `test/types.test.ts` | FR-110 | T-32 to T-35 | MEDIUM | G-01 to G-03 for core-api, and G-01 for every workspace, which still compiles without a change | |
| T-47 | Settings host and Generate in core-engine | `core-engine/src/settings/{registry,paths,host,generate,target}.ts`, added lines in `src/plugins/start.ts`, `src/config/types.ts`, `src/serve/web.ts` and `src/engine/control.ts`, tests in `core-engine/test/settings/` | FR-214, FR-215 | T-46 | MEDIUM | G-01 to G-03 | |
| T-48 | Setup mode `railhand serve --setup` | `core-engine/src/serve/setup.ts`, added lines in `src/cli/run-commands.ts`, `src/cli/options.ts`, `src/cli/commands.ts` and `src/engine/control.ts`, `core-engine/test/serve/setup.test.ts` | FR-815 | T-47 | MEDIUM | G-01 to G-03 | |
| T-49 | `web-ui`: the view `#settings`, the settings routes and the editor of format 1, and the demo sections | `packages/modules/web-ui/src/settings-api.ts`, `static/js/settings-model.js`, `static/js/settings.js`, added lines in `src/routes.ts`, `src/permissions.ts`, `src/static.ts`, `static/index.html`, `static/js/app.js`, `static/css/app.css` and `test/demo-control.ts`, tests in `test/settings*.test.ts` | FR-1706 | T-46 | HIGH (web server) | G-01 to G-03, and TC-1725 seen by a person with `npm run demo` | [P] |
| T-50 | `atlassian`: the section `atlassian.jira-workflow` | `packages/modules/atlassian/src/settings/**`, `src/jira/projects.ts`, added lines in `src/jira/workflow-check.ts`, `src/client.ts` and `src/index.ts`, tests in `test/settings*.test.ts` | FR-1811 | T-46 | MEDIUM | G-01 to G-03, and the tests of the module that existed before still pass | [P] |
| T-51 | Save in local mode | `core-engine/src/settings/save.ts`, added lines in `src/settings/host.ts`, `core-engine/test/settings/save.test.ts` | FR-216 | T-47, T-49 | HIGH (writes the config file of the user) | G-01 to G-03 | |
| T-52 | M5.1 manual smoke | `e2e/SMOKE.md` | TC-2220, TC-1725 | T-48, T-50, T-51 | HIGH (real Jira with real credentials) | TC-2220 passes | |
| T-39 | Documentation base and integration guide: `scripts/check-docs.ts` with tests, `docs/STYLE.md` with the palette and the page template, the integration guide (documentation section 3.2, including step-by-step config YAML, GitHub and Claude Code tokens with OAuth, answers, spec approval, and story monitoring on macOS, Linux and Windows), the tested example module `custom-notifier`, the section "Documentation" of the root README, `docs` in the `files` of every package and the check of it in `pack:smoke` | `scripts/check-docs.ts`, `scripts/test/check-docs.test.ts`, `packages/core-engine/docs/STYLE.md`, `packages/core-engine/docs/guide/**`, `packages/core-engine/docs/examples/custom-notifier/**`, `packages/core-engine/test/docs/custom-notifier.test.ts`, root `README.md`, `scripts/check-repo.ts` (one line), `scripts/pack-smoke.ts`, `package.json` of each package (one line in `files`) | FR-2301 to FR-2309, TC-2301 to TC-2310, NFR-15 | T-35, T-52 | MEDIUM | G-01 to G-04 and G-10 pass. The guide pages have all headings and diagrams of documentation section 3.2. Pages of other packages are not required yet | |
| T-40 | Docs of the engine parts: the pages of `internals/` | `packages/core-engine/docs/internals/**`, `packages/core-engine/README.md` (added lines) | FR-2301, FR-2302, FR-2305 (core-engine), TC-2310 | T-39 | LOW | G-04 passes with the `docs` check for `core-engine` | [P] |
| T-41 | Docs of `core-api`, `core-testkit`, `cli` and both packs | `packages/core-api/docs/**`, `packages/core-testkit/docs/**`, `packages/cli/docs/**`, `packages/packs/*/docs/**`, the README of each (added lines) | FR-2301, FR-2302, FR-2305, TC-2310 | T-39 | LOW | G-04 passes with the `docs` check for these packages | [P] |
| T-42 | Module docs: `markdown`, `github`, `atlassian` | `packages/modules/{markdown,github,atlassian}/docs/**`, the README of each (added lines) | FR-2301, FR-2302, FR-2304, TC-2310 | T-39 | LOW | G-04 passes with the `docs` check for these modules | [P] |
| T-43 | Module docs: `claude-code`, `cursor-cli`, `copilot-cli`, `best-practices-library`, `coverage-jacoco` | `packages/modules/<id>/docs/**` for the five modules, the README of each (added lines) | FR-2301, FR-2302, FR-2304, TC-2310 | T-39 | LOW | G-04 passes with the `docs` check for these modules | [P] |
| T-44 | Module docs: `desktop`, `slack-webhook`, `web-ui`, `auth-oidc`, `auth-ldap` | `packages/modules/<id>/docs/**` for the five modules, the README of each (added lines) | FR-2301, FR-2302, FR-2304, TC-2310 | T-39 | LOW | G-04 passes with the `docs` check for these modules | [P] |
| T-45 | Docs review: run the full `docs` check with all packages, fix links and diagrams, check the node count and the colors of each diagram, write the results of the three manual cases to `e2e/SMOKE.md` | the pages of any package (text fixes only), `e2e/SMOKE.md` | TC-2310, TC-2312 to TC-2314 | T-40, T-41, T-42, T-43, T-44 | MEDIUM | G-01 to G-05 and G-10 pass. TC-2312 to TC-2314 are done by a person (the agent lists them as skipped steps) | |
| T-53 | Local model contract in core-api: the types and the constant of core-api section 3.12, and the optional fields `AgentCapabilities.localModelApis`, `AgentRunInput.localModel` and `ModuleContext.localModel` | `packages/core-api/src/local-model.ts`, added lines in `src/ports/agent.ts`, `src/context.ts` and `src/index.ts`, `packages/core-api/test/local-model.test.ts`, `test/types.test.ts`, the docs of core-api (added lines) | FR-111 | T-45 | MEDIUM | G-01 to G-04 for core-api, and G-01 for every workspace, which still compiles without a change | |
| T-54 | Config block `localModel`, probe, model discovery, start checks and `doctor` lines | `core-engine/src/local-model/{config,probe,resolve,checks}.ts`, added lines in `src/config/core-schema.ts`, `src/plugins/start-checks.ts`, `src/commands/doctor.ts`, `src/serve/run-once.ts`, `src/serve/loop.ts`, `src/cli/runtime.ts`, `src/cli/run-commands.ts` and `src/prompts/roles.ts`, `packages/core-engine/docs/guide/configuration.md` (added lines, AC-2303.3), tests in `core-engine/test/local-model/` | FR-217 to FR-219 | T-53 | MEDIUM | G-01 to G-04 | [P] |
| T-55 | Runs with a local model: target and model in every run, sandbox credential and `NO_PROXY`, cost, web search, run log, read-only guard, and the `e2e-fast` case | added lines in `core-engine/src/runs/prepare.ts`, `src/runs/launch.ts`, `src/runs/sandbox.ts`, `src/runs/guard.ts`, `src/engine/services-build.ts`, `src/lead/health.ts`, `src/lead/config.ts`, `src/commands/best-practices.ts`, `src/cli/runtime.ts` and `src/platform/module-context.ts`, tests in `core-engine/test/runs/`, `e2e/harness/fake-local-model-server.ts`, `e2e/fast/local-model.test.ts`, added lines in `e2e/plugins/fake-agent/src/index.ts` | FR-608, TC-2222 | T-54 | HIGH (sandbox credentials) | G-01 to G-04, G-06 | |
| T-56 | `claude-code` with a local model | `packages/modules/claude-code/src/local-model.ts`, added lines in `src/args.ts`, `src/runner.ts`, `src/index.ts` and `src/check.ts`, tests in `packages/modules/claude-code/test/`, the README and the docs of the module (added lines) | FR-1309 | T-53 | HIGH (credential removal) | G-01 to G-04, and the tests of the module that existed before still pass | [P] |
| T-57 | `@railhand/pi` module, the `cli` dependency and the example config | `packages/modules/pi/**` with the hand-written fixtures of AC-1307.3, root `package.json` (one workspace line after `packages/modules/copilot-cli`), `package-lock.json` (only the new workspace, written with `npm install --package-lock-only --ignore-scripts` under the human gate, 0 new external runtime dependencies), `packages/cli/package.json` (one line), `packages/cli/examples/config/local-model.yaml`, one test in `packages/cli/test/` | FR-1310 to FR-1315, AC-1001.4, AC-1001.5 | T-53 | HIGH (lock file change, recording real runs) | G-01 to G-05 and G-10 pass with the hand-written fixtures. The agent runs no real `pi` and lists the fixture recording as a skipped step for Kiryl. Kiryl records and scrubs the fixtures under the human gate | [P] |
| T-58 | M7 manual smoke | `e2e/SMOKE.md` | TC-2221 | T-55, T-56, T-57 | HIGH (real local and cloud runs, real PRs) | the agent writes the M7 section of `e2e/SMOKE.md` and lists TC-2221 as a skipped step for Kiryl. TC-2221 passes when Kiryl has run it | |
| T-59 | Repair of knowledge files with feedback (D-96) | `core-engine/src/runs/{types,result,unit-runner}.ts`, `core-engine/src/knowledge/{types,units,save,analysis}.ts`, the prompt `analyze-repository` of `packages/packs/prompts` | AC-601.3, AC-503.3 | T-05, T-09 | MEDIUM | G-01 to G-04 | |
| T-60 | Command keys do not load a story record (AC-510.5), and `knowledge refresh` probes the local server (AC-218.1) | `core-engine/src/engine/unit-adapter.ts`, `core-engine/src/cli/queue-commands.ts` | AC-510.5, AC-218.1 | T-09, T-54 | LOW | G-01 to G-04 | |
| T-61 | A `technologies[].version` that is a phrase (D-97): check in the analysis with feedback, and a guard in the best-practices merge | `core-engine/src/knowledge/{version,best-practices,bp-sync,profile,save}.ts`, the prompt `analyze-repository` of `packages/packs/prompts` | AC-503.4, AC-509.6, AC-509.7 | T-09, T-59 | MEDIUM | G-01 to G-04 | |
| T-62 | The queued commands that run an agent in their own process probe the local server (AC-218.9) | `core-engine/src/cli/queue-commands.ts` | AC-218.9, AC-218.1, AC-218.3 | T-54, T-60 | LOW | G-01 to G-04 | |
| T-63 | Token counter of agent runs (D-98): `AgentRunOutcome.usage`, the numbers in the `agent-run-end` event, a sum in `lead status` and one line in the pull request report | `core-api/src/ports/agent.ts`, `claude-code/src/{stream,outcome}.ts`, `pi/src/{stream,outcome}.ts`, `core-engine/src/log/usage.ts`, `core-engine/src/runs/unit-runner.ts`, `core-engine/src/commands/lead-status.ts`, `core-engine/src/engine/status.ts`, `core-engine/src/gates/report.ts`, `core-engine/src/actions/{pr-body,pr-actions}.ts` | AC-112.1, AC-112.2, AC-1301.9, AC-1313.5, AC-608.8, AC-608.9, AC-707.4, AC-412.2 | T-01, T-05, T-08, T-10, T-14, T-57 | LOW | G-01 to G-04 | |
| T-64 | A stopped, restarting or slow server is a `transient` failure: network texts of `claude-code` (AC-1301.8) and `pi` (AC-1313.4), with recorded error runs of both CLIs | `claude-code/src/outcome.ts`, `pi/src/outcome.ts`, tests and fixtures of both modules, the README of both modules (added lines) | AC-1301.8, AC-1313.4, TC-1341, TC-1342 | T-56, T-57 | LOW | G-01 to G-04 | |
| T-65 | The `laterSystem` rule of the probe follows Splash 1.8.0: true only when every value of `chat_template.later_system` is `native` or `patched`, an empty map is true (D-95) | `core-engine/src/local-model/probe.ts` | AC-218.4 | T-54 | LOW | G-01 to G-04 | |
| T-66 | Prompt fixes of the local runs 4 to 8 of TC-2221: `handle-pr-comment` says clearly when it did not make a change that a rule forbids, and `write-spec` has independent parts, one place for each behavior and the section headings that Gate 1 needs | the prompts `handle-pr-comment` and `write-spec` and `test/required-phrases.yaml` of `packages/packs/prompts` | AC-2002.2, AC-308.1, AC-402.2 | T-17, T-58 | LOW | G-01 to G-04, TC-2004 | |
| T-67 | Counter of total, `repair-result` and failed agent runs (D-99): computed from `agent-run-end` events of the run log, shown in `lead status` and in the pull request report | `core-engine/src/log/run-stats.ts`, `core-engine/src/commands/lead-status.ts`, `core-engine/src/engine/status.ts`, `core-engine/src/gates/report.ts`, `core-engine/src/actions/{pr-body,pr-actions}.ts` | AC-608.10, AC-707.5, AC-412.3 | T-05, T-08, T-10, T-63 | LOW | G-01 to G-04 | |
| T-68 | Align `review-spec` and `fix-spec` (v2) with `write-spec` v2: independent parts, no extra `dependsOn` for shared files, exact Markdown headings for mandatory sections and one place for each behavior | `review-spec.md`, `fix-spec.md` and `test/required-phrases.yaml` of `packages/packs/prompts` | AC-2002.2, AC-2002.4, AC-308.1, AC-402.2 | T-66 | LOW | G-01 to G-04, TC-2004 | |
| T-69 | Optional `needsHuman` field in `pr-comment` (D-100): blocks the part instead of moving to `HUMAN_REVIEW` when a PR comment reply needs a human decision, and clears the flag on `resume` | `core-api/src/schemas/pull-request.ts`, `core-engine/src/workflow/{part-types,part-actions,code-steps,pr-steps,resume}.ts`, `core-engine/src/actions/part-handlers.ts`, `packages/packs/prompts/prompts/pr/handle-pr-comment.md` | AC-313.2, TC-354 | T-01, T-07, T-66 | LOW | G-01 to G-04 | |
| T-70 | Quiet best-practices fallback for empty technology versions (AC-509.7) and ECMAScript edition year hint in `analyze-repository` v5 | `core-engine/src/knowledge/bp-sync.ts`, `packages/packs/prompts/prompts/knowledge/analyze-repository.md`, `packages/packs/prompts/test/required-phrases.yaml` | AC-509.7, AC-503.4, TC-531 | T-61 | LOW | G-01 to G-04, TC-2004 | |
| T-71 | Refuse `resume` and `cancel` on `DONE` or `CANCELLED` stories and `resume` on `DONE` or `CANCELLED` sub-tasks with exit code 2 (AC-318.3) | `core-engine/src/engine/requests.ts` | AC-318.3, TC-355 | T-07, T-11 | LOW | G-01 to G-04 | |
| T-72 | Propagate `transient` errors from `analyze-repository` when `profile.md` is missing so Team Lead retries with `LEAD-TRANSIENT` (AC-511.2) | `core-engine/src/knowledge/{types,units,analysis,service}.ts`, `core-engine/src/commands/knowledge.ts` | AC-511.2, TC-532 | T-09, T-10, T-64 | LOW | G-01 to G-04 | |
| T-73 | Ignore `generatedPaths` in plan overlap dependencies (AC-308.5), raise unneeded `dependsOn` to `HIGH` in `review-spec` v3, and exclude generated/git-ignored files from `touches` in `write-plan` v2, `review-plan` v3 and `fix-plan` v2 | `core-engine/src/workflow/{dependencies,plan-steps,types}.ts`, `core-engine/src/engine/{observe,profile-service,services,tick-run}.ts`, `packages/packs/prompts/prompts/{spec/review-spec,plan/write-plan,plan/review-plan,plan/fix-plan}.md`, `packages/packs/prompts/test/required-phrases.yaml` | AC-308.5, AC-2002.2, AC-2002.4, AC-2002.6, TC-356 | T-07, T-68 | LOW | G-01 to G-04, TC-2004 | |
| T-74 | Mixed mode `localModel.roles` (D-101): route listed roles to the local server and unlisted roles to the cloud with two-way sandbox credential isolation, per-unit budget checks and fail-closed module rules | `core-api/src/local-model.ts`, `core-engine/src/local-model/{config,resolve,checks}.ts`, `core-engine/src/runs/{prepare,launch,unit-runner}.ts`, `core-engine/src/lead/{types,health}.ts`, `core-engine/src/engine/{services-build,build,tick,tick-run}.ts`, `core-engine/src/cli/{runtime,best-practices-deps}.ts`, `claude-code/src/{index,check,runner}.ts`, `pi/src/{index,runner}.ts`, `core-engine/docs/guide/{configuration,local-model}.md` | AC-217.6, AC-219.5, AC-608.11, TC-276, TC-640, TC-1343 | T-53, T-54, T-55, T-56, T-57 | HIGH (sandbox) | G-01 to G-05 | |
| T-75 | Approved dependency installation before the profile check (D-102): add optional `commands.install`, run it before `fullCheck`, and teach `analyze-repository` to write it | `core-engine/src/knowledge/{profile,profile-check}.ts`, `core-engine/src/engine/profile-service.ts`, `core-engine/src/gates/types.ts`, `core-engine/test/knowledge/profile-install.test.ts`, prompt `analyze-repository` and its required-phrases test, core-engine README, spec knowledge and quality-gates, this plan and decision log | AC-504.5, AC-504.6, TC-533, TC-534 | T-09 | MEDIUM | G-01 to G-04 | |
| T-76 | Actionable reason when the profile gate blocks (D-103): include the cause, resume instruction and optional-overrides explanation, and show the `changeLogLine` from an unchanged fix result | `core-engine/src/knowledge/profile-check.ts`, `core-engine/test/knowledge/profile-blocked-message.test.ts`, core-engine README, spec knowledge, this plan and decision log | AC-504.7, TC-535 | T-09 | LOW | G-01 to G-04 | |
| T-77 | Align the core knowledge prompts' file size rules with `knowledge.maxFileKb` (D-104) | `core-engine/src/knowledge/{analysis,refresh}.ts`, tests in `core-engine/test/knowledge/`, core prompt variables, prompts `analyze-repository` and `refresh-knowledge` and their catalog test, core-engine and prompts READMEs, spec knowledge and prompt-pack, this plan and decision log | AC-503.5, AC-507.4, TC-536, TC-537 | T-09, T-17 | LOW | G-01 to G-04 | |
| T-78 | One clone root and a fresh base before delivery (D-105): move the related cache and knowledge source under the managed root, use the knowledge source for the target context, order checkout removal before the final state, and check the default branch again after Gate 6 | `core-engine/src/work/layout.ts`, `core-engine/src/repos/{names,locator,clones}.ts`, `core-engine/src/knowledge/{kinds,service,types}.ts`, `core-engine/src/actions/{unit-inputs,part-inputs,part-handlers}.ts`, `core-engine/src/workflow/{code-steps,base-check,pr-steps,delivery-steps}.ts`, `core-engine/src/engine/{build,services-build}.ts`, core-engine tests, core-engine README and docs, the spec and this plan | AC-501.3, AC-803.7, AC-803.9, AC-808.3, AC-808.4, AC-808.7, AC-316.5, TC-357, TC-358, TC-359, TC-360, TC-361 | T-07, T-09, T-11 | MEDIUM | G-01 to G-04 | |
| T-79 | Normalize the story repository for the analysis and the answer to the repository question (D-106): share one pure converter, accept an unambiguous catalog short form, save the canonical value from Gate 0 and from the answered round, and update the analysis prompt | `core-engine/src/engine/{repo-resolve,build}.ts`, `core-engine/src/workflow/{analyze-steps,refine-steps,repository-answer,types}.ts`, `core-engine/test/engine/repo-resolve.test.ts`, `core-engine/test/workflow/{decide-analyze,decide-refine}.test.ts`, `core-engine/test/actions/repository-flow.test.ts`, `core-engine/test/actions/harness.ts`, `core-engine/test/builders.ts`, prompt `analyze-requirements` and its required-phrases test, core-engine README and AGENTS, spec cli-and-platform, workflow and prompt-pack, this plan, decision log and tasks-done | AC-814.2, AC-814.4, AC-303.3, TC-2315 to TC-2319 | T-06, T-07, T-11 | LOW | G-01 to G-04 | |
| T-80 | Raise the default `knowledge.maxFileKb` to 40 and ask the knowledge prompts for compact files (D-107) | `core-engine/src/config/core-schema.ts`, `core-engine/src/commands/best-practices.ts`, `core-engine/test/knowledge/files.test.ts`, `core-engine/test/commands/best-practices.test.ts`, prompts `analyze-repository`, `refresh-knowledge` and `update-best-practices` and the prompt structure test, core-engine and prompts READMEs, best-practices docs, spec knowledge, best-practices-pack and config-and-plugins, this plan and decision log | AC-503.5, AC-505.2, AC-507.4, AC-2102.1, TC-538, TC-539, TC-540 | T-09, T-17, T-18 | LOW | G-01 to G-04 | |
| T-81 | Keep local paths out of the pull request (D-108): safe link labels in the `Links` section and a last barrier before the code host write | `packages/core-engine/src/actions/{pr-links,pr-body,pr-actions}.ts`, `packages/core-engine/test/actions/{pr-links.test.ts,pr-body-report.test.ts,part-delivery.test.ts}`, `packages/cli/test/markdown-pr-links.test.ts`, prompt `write-pr-description` and its required-phrases test, `packages/core-engine/README.md`, `packages/modules/markdown/README.md`, the spec and this plan | AC-312.3, AC-312.8, TC-362 | T-07, T-17 | LOW | G-01 to G-04 | |
| T-82 | No new Gate 6 after a rebase of reviewed work (D-110): skip the review for a part with a pull request, and save that the review passed for a part without one | `core-engine/src/workflow/{code-steps,base-check,ids}.ts`, core-engine tests, README and docs, the spec and this plan | AC-316.3, AC-316.6, TC-359, TC-363 | T-78 | LOW | G-01 to G-04 | |
| T-83 | Old problems on the web page and the problem count (D-111): show only current records, close records at `DONE` and records of actions without a unit, count only open records and failed module checks, and remove old items from `ATTENTION.md` | `core-engine/src/engine/{control,control-failures}.ts`, `core-engine/src/lead/{decide,records,snapshot}.ts`, `core-engine/src/actions/record-actions.ts`, `web-ui/static/js/{problem-count,app}.js`, `web-ui/static/index.html`, `web-ui/src/static.ts`, `markdown/src/{attention-store,overview}.ts`, their tests, READMEs and docs, the spec and this plan | AC-706.5, AC-706.6, AC-813.3, AC-1108.2, AC-1703.7, TC-736, TC-737, TC-847, TC-848, TC-1117, TC-1727 | T-10, T-12, T-22, T-38 | LOW | G-01 to G-05 | |
| T-84 | Cleanup of finished stories (D-112): delete the agent logs, put the other files into one Brotli compressed tar archive, the commands `cleanup` and `cleanup unpack`, and the automatic run | `core-engine/src/work/{tar,story-scan,story-archive,story-unpack,cleanup,retention,layout}.ts`, `src/cli/{cleanup-command,commands,queue-commands,run-commands}.ts`, `src/serve/{loop,run-once}.ts`, `src/engine/{orchestrator,requests}.ts`, `src/config/core-schema.ts`, tests, docs, `e2e/fast/cleanup.test.ts`, the spec and this plan | FR-816, TC-849 to TC-859, TC-277, TC-2223 | T-83 | HIGH (deletes files) | G-01 to G-06 | |
| T-85 | Smaller `pi` logs while a story is in work (D-112): do not save the streamed pieces | `packages/modules/pi/src/runner.ts`, its test, README and docs, the spec and this plan | AC-1310.6, TC-1344 | T-57 | LOW | G-01 to G-04 | |
| T-86 | Windows compatibility (D-113): `~` in every path that a person writes, no fixed temp folder, `git` and `gh` wrappers for Git Bash, line endings and long paths of the clones, the TLS keys of the system git config, `tar` on Windows, the Windows variables of the sandbox and the developer scripts | `core-engine/src/{platform/paths,platform/safe-git,config/paths,config/load-core,cli/queue-commands,cli/read-commands,engine/control,plugins/add,runs/wrappers,runs/launch,runs/sandbox,work/checkouts,knowledge/source-git}.ts`, `markdown/src/tracker-starts.ts`, `core-testkit/src/util/module-context.ts`, `src/flags.ts` of the four agent modules, `scripts/{install-gitleaks,lib/run}.ts`, their tests, READMEs and docs, the spec and this plan | AC-N03.3 to AC-N03.5, AC-201.1, AC-201.3, AC-211.5, AC-606.1, AC-606.3, AC-606.8, AC-803.11, AC-806.3, AC-806.5 | T-05, T-84 | HIGH (sandbox and git safety) | G-01 to G-04, and the Windows CI job passes | |
| T-87 | Plugins that bring their dependencies (D-126): `plugin add` accepts bundled dependencies and gives a shrinkwrap to `npm ci` as the lock file, `auth-ldap` bundles `ldapts`, the release copies it into the package, and the pack smoke adds the login plugins | `core-engine/src/plugins/{add,bundled}.ts`, `scripts/{bundle-deps,pack-smoke}.ts`, `scripts/lib/pack.ts`, `auth-ldap/package.json`, `release.yml`, tests, docs, the spec and this plan | AC-211.1, AC-211.2, AC-211.7, AC-1001.6, AC-1004.3, AC-1902.13, TC-283 to TC-285, TC-1010, TC-1011, TC-1919 | T-35 | HIGH (release, plugin install) | G-01 to G-05, G-10 | |
| T-37 | Split into four repositories with `git filter-repo` (mapping in architecture section 2), switch cross-repository dependencies to published versions, publish 1.0 | new repositories, release tags, `scripts/rewrite-doc-links.ts` with its test | FR-1004, FR-2310, TC-2311 | T-36, T-45, T-58 | HIGH (public publish) | packages install from npm, `railhand doctor` passes after a fresh global install, links of the docs that leave a repository are absolute URLs | |

## 4. Human gates

For each HIGH task, the implementing agent stops before the risky step and writes exactly:

> I am about to <operation>. This affects <impact>. Type 'proceed' to continue or describe any changes.

| Task | Operation | Impact |
|---|---|---|
| T-05 | merge the sandbox code (environment allowlist, `git` and `gh` wrappers, read-only guard) | every agent run depends on it to keep secrets and pushes away from agents |
| T-13 | run the first real call against a GitHub test repository | creates branches, PRs and comments on a real repository |
| T-14, T-29 | record the agent CLI fixtures with the developer's login | two real model runs, at most 1 USD |
| T-18 | open the PR with the first best-practices content | rules that every story uses, a person must review them |
| T-21, T-24, T-28, T-31, T-36 | start the manual smoke run | real model cost (at most 10 USD per story), real PRs, comments or Jira issues |
| T-22, T-34, T-35 | merge the web server or login code | a login bug can expose the control actions and the kill switch |
| T-32 | use a real GitHub App key and Atlassian client secret | credentials with write rights |
| T-49, T-51 | merge the settings routes, and merge the Save code | a role bug can show the settings to a user who is not `admin`, and a Save bug can damage the config file of the user |
| T-52 | start the manual smoke run with the test Jira | reads a real Jira project with real credentials, and Save writes a real config file |
| T-55 | merge the sandbox change for local runs (model credential, `NO_PROXY`, read-only guard) | every local run depends on it to keep cloud credentials away from the agent |
| T-56 | merge the credential removal of `claude-code` for local runs, after a security review of the diff | a bug can send a cloud key or token to the local server or to the agent |
| T-57 | run `npm install --package-lock-only --ignore-scripts` to add the workspace `packages/modules/pi` to `package-lock.json` (0 new external runtime dependencies) | changes the committed lock file of all packages |
| T-57 | record the `pi` 1.10.0 fixtures of AC-1307.3: two local runs against Splash and one cloud run (P-07) | real agent runs, the cloud run costs at most 1 USD |
| T-57 | merge the `pi` module, after a security review of the isolation flags, the `models.json` file and the credential handling | a bug can load extensions or settings of the user, or give a cloud credential to a local run |
| T-58 | start the manual smoke run (P-07) | real local model runs, one cloud run of at most 10 USD, real PRs on the test repository |
| T-74 | merge the credential routing of mixed mode | a bug can give a cloud credential to a local run, or the local key to a cloud run |
| T-84 | merge the cleanup code | a bug can delete story files of the user |
| T-86 | merge the sandbox, wrapper and `safeGit` changes for Windows | a bug can let an agent commit or push, or run a program from the system git config |
| T-87 | merge the plugin install and release changes | a bug can install a plugin with wrong dependencies or publish a broken package |
| T-37 | publish packages and make repositories public | public and permanent |

T-45 has three manual checks (TC-2312 to TC-2314) that a person does. The agent does not do them and lists them as skipped steps in its report.

In M7 the implementing agent writes the code and the hand-written fixtures and never runs a real `splash`, `pi` or `claude`. It lists two steps as skipped steps for Kiryl: the fixture recording of T-57 and the manual smoke TC-2221 of T-58.

## 5. Quality gates

| ID | Gate | Command | Pass criterion | Runs |
|---|---|---|---|---|
| G-01 | Type check | `npm run typecheck` (`tsc -p tsconfig.json --noEmit` in each workspace, and `tsc` for `scripts/` and `e2e/`) | 0 errors | after each task |
| G-02 | Lint | `npm run lint` (`eslint .`) | 0 errors, 0 warnings | after each task |
| G-03 | Tests and coverage | `npm test`: in each workspace with TypeScript in `src/` (not the two packs and not `cli`) `node --test --conditions=source --experimental-test-coverage --test-coverage-include="src/**/*.ts" --test-coverage-exclude="test/**" --test-coverage-lines=90 --test-coverage-branches=80 "test/**/*.test.ts"`. The packs and `cli` run `node --test --conditions=source "test/**/*.test.ts"` without coverage (`cli` is covered by G-10). `npm run test:scripts` runs the root `scripts/` tests with the coverage flags (include `scripts/**/*.ts`). `web-ui/static/` is not counted. `npm test` runs up to 4 packages at the same time, and each test has a timeout of 60 s | 0 failures, thresholds met, schema drift test passes | after each task |
| G-04 | Repository checks | `npm run check:repo` (`blocked-words`, `package-docs`, `allowed-deps`, `long-strings`, `check-tc-ids`, `check-spec-refs`, and from T-39 `docs`) | 0 findings. Without `BLOCKED_WORDS` (local runs and PRs from forks) `blocked-words` prints "skipped". On pushes to `main` it is required | after each task |
| G-05 | Build | `npm run build` (`tsc -p tsconfig.build.json` in each workspace, core-api writes the schemas first) | 0 errors, `dist/` has `.js` and `.d.ts` | before each PR |
| G-06 | `e2e-fast` | `npm run e2e:fast` (two test files at a time, then the files of `e2e/fast/alone/`) | 0 failures | before each PR, CI on three systems |
| G-07 | `e2e-jvm` | `npm run e2e:jvm` | 0 failures | PRs to `main`, CI Linux |
| G-08 | CI matrix | GitHub Actions `ci.yml`: Node.js 26 on `ubuntu-latest`, `macos-latest` (Apple Silicon, arm64, never an Intel runner), `windows-latest`, and Node.js 24.12 on `ubuntu-latest`, pinned `gitleaks` with a SHA-256 check on all | all jobs green | before merge |
| G-09 | Supply chain | `npm audit signatures` | 0 invalid or missing signatures | CI |
| G-10 | Pack smoke | `npm run pack:smoke` (TC-1001) | `railhand doctor` lists the bundled modules, and `plugin add` loads each login plugin (TC-1011) | before each PR from T-19 on |
| G-11 | Docker | CI job `docker` (TC-1004) | build passes, the image settings and the UID are right, and `doctor` in the image lists the packages, `git` and `gitleaks` (exit code 1 is allowed) | from T-33 on |
| G-12 | Manual smoke | `e2e/SMOKE.md` checklist | criteria of the milestone in section 2 | end of each milestone |

## 6. Definition of Done

- [ ] The test cases of the task pass, and they were seen failing before the code. The task ID is added to `docs/tasks-done.json`.
- [ ] G-01 to G-04 pass, with the output shown in the task report. G-05 to G-11 pass where the table says.
- [ ] Every acceptance criterion of the task is covered by a passing test (traceability tables of the package notes).
- [ ] No file outside the Files column of the task was changed (a later task may change a file of an earlier task when its Files column names it), except shared files by adding lines (section 3) and `docs/spec/` after the user agreed to a spec change.
- [ ] The package `README.md` starts with the six overview sections of AC-N09.2 (why, what, install, configure, make changes, check and build) and follows NFR-16. After them come the reference parts (config block with defaults, credentials, `doctor`, limits per system, troubleshooting, a minimal example, and the types or details that the implementing agent chose) and `AGENTS.md` (purpose, boundaries, layout, check commands, rules) are updated.
- [ ] Every file, comment and doc uses only placeholder company values.
- [ ] From T-39 on: the pages of the part that the task changes (config keys, commands, modules, prompts, roles, skills) are updated, and the `docs` check passes (FR-2309).
- [ ] From T-53 on: no test starts a real `splash`, `pi` or `claude`, and no test sends a request to a host other than `127.0.0.1`. Without `localModel`, the tests of FR-1301 to FR-1308 and TC-601 to TC-628 pass without a change. The README of `core-engine`, `claude-code` and `pi` says what was checked with the real programs (Splash 1.8.0, pi 1.10.0) and what was not.

## 7. Agent boundaries

- **Always**: write the failing tests first. Run G-01 to G-04 after each task. Use `spawn` with an argument list. Use only placeholders such as `yourcompany`. Keep each package importable alone. Write plain English docs.
- **Ask first**: add or update a runtime library (NFR-11). Change a port, a schema of `core-api`, a prompt output schema or a config key in a way that is not an optional addition. Change an expected value in a test. Change anything in `docs/spec/`. Change a CI workflow beyond T-00 and T-33. Any step in the human gate table.
- **Never**: weaken, skip or delete a failing test to make it pass. Lower a coverage threshold or turn off a lint rule. Change files outside the task. Commit secrets, tokens or recorded data that is not scrubbed. Put prompt text in TypeScript code. Use `child_process.exec`, a shell, or a library on the not-allowed list. Add a company name, URL or internal product. Run a real model or write to a real external system outside a human gate.
- **Local models and `pi` (M7)**. Always: write `models.json` only inside the run directory, and give a run either the local key or the cloud credential, never both. Ask first: change the isolation flags of `pi`, add a local model provider, add `pi` to the nightly flag workflow, change `package-lock.json`. Never: start `splash`, `splash claude` or `splash pi`, write to `~/.pi/agent/`, write a key value into a file, write an `apiKey` that starts with `!`, run a local model in `github-actions`.

## 8. Risks

| ID | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R-01 | Agent CLI flags or stream formats change | High | High | Recorded fixtures of the tested versions, no version warning (A-04, owner decision of 2026-11-22), FR-1305 check before M4 |
| R-02 | Native Windows differences (paths, `.cmd`, process trees) | Medium | High | Platform tests on Windows CI from T-04 (TC-815 to TC-818) |
| R-03 | Real model output often does not match the schemas | Medium | Medium | One repair run (FR-601), smoke evals TC-2207 to TC-2211 |
| R-04 | Copilot bot review request is dropped | Medium | Low | Read back and GraphQL fallback (D-16) |
| R-05 | Node.js coverage flags change (experimental) | Low | Medium | Node.js versions pinned in CI, one place for the test command |
| R-06 | Best-practices content has wrong advice | Medium | Medium | Person review in T-18, repository rules win |
| R-07 | Jira status workflows differ per project | High | Medium | `check-workflow`, project maps, straight transitions only (FR-1803) |
| R-08 | An agent with `Bash` bypasses the `git` wrapper (D-29) | Low | Medium | No credentials in the agent environment, hooks off, Gate 5, only the orchestrator pushes |
| R-09 | Documentation falls behind the code | Medium | Medium | The `docs` check compares pages with config keys, commands and example configs, the example module has tests, and the Definition of Done has a docs bullet (FR-2308, FR-2309) |
| R-10 | Save damages the config file of the user or writes a wrong block | Low | High | Save only in local mode, the hash check for a conflict, the full config check before the write, the atomic write, a separate task with a human gate (FR-216) |
| R-11 | A settings section of a plugin sends a view that the page cannot show, or that tries to run code | Low | Medium | The strict schema of format 1 in the core, no field for HTML, a script or a URL, `textContent` only, one failed section does not stop the others (FR-214, FR-1706) |
| R-12 | A local model often gives output that does not match the schemas | High | Medium | One repair run (FR-601), the turn, time and fix round limits, TC-2221 |
| R-13 | The HTTP answers of Splash or the JSONL events of `pi` change | Medium | High | Probe texts that name the request, fixtures per CLI version, A-06 and A-07 |
| R-14 | Claude Code acts differently with a model name that it does not know (cost, model checks) | Medium | Medium | The cost is set to 0, no `--max-budget-usd`, `--disallowedTools WebSearch`, TC-2221 |

## 9. Recommended orchestration

- One task per session, in dependency order. Tasks marked `[P]` can run in parallel in separate git worktrees.
- Before the merge of each milestone, a reviewer on a different model reads the diff against the package notes (spec axis) and against `AGENTS.md` (standards axis), with no access to the implementing chat.

## 10. Instructions for the implementing agent

1. Read [README](README.md), [requirements](requirements.md), [architecture](architecture.md), this note and [test-strategy](test-strategy.md). Then read the package note of the current task.
2. Do T-00 first. After T-00, the copy in `docs/spec/` is the reference for the `check-tc-ids` gate.
3. For each task: write its test cases as failing tests with the test case ID in the test name, run them and confirm that they fail for the expected reason, then write the code, then run the "Done when" command and G-01 to G-04.
4. When the spec is unclear, contradicts itself or does not match a tool, stop and ask. Do not guess. After the answer, update `docs/spec/` and list the change in the task report.
5. A detail that is not in the spec and changes no contract, test or gate: choose the simplest solution and write it in the package `README.md`.
6. At the end of each task, report: what was done, the gate results with output, any change from the spec and why, and the next task.
