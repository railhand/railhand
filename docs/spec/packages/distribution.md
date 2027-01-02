---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# distribution (cli): Specification

| Field | Value |
|---|---|
| Package | `@railhand/cli`, folder `packages/cli` |
| Milestone | M1 (task T-19), GitHub Actions and service M5 (tasks T-32, T-33), `pi` and local models M7 (task T-57), Windows (T-86), plugins with dependencies (T-87) |
| Depends on | `core-engine` and all open source modules and packs |
| Index | [README](../README.md) |

## 1. Purpose

The installable product: the `railhand` binary with all open source modules and packs, example configs, the GitHub Actions example workflow, and the Linux Docker image for service mode.

## 2. Requirements

#### FR-1001 Package and binary
- AC-1001.1 THE package SHALL have `"bin": { "railhand": "./dist/bin.js" }`, and `bin.js` SHALL only call `runMain(process.argv.slice(2), { distributionDir })` of `core-engine`, where `distributionDir` is the package folder (from `import.meta.url`). Tests pass their own folder.
- AC-1001.2 `npm install --global @railhand/cli` followed by `railhand doctor` SHALL list the bundled modules (every open source module except `auth-oidc` and `auth-ldap`, which are plugins installed with `plugin add`) and both packs as loaded. Each module task adds its package to the `dependencies` of `packages/cli/package.json`.
- AC-1001.3 THE package SHALL ship `examples/config/local-markdown.yaml`, `local-atlassian.yaml`, `github-actions.yaml` and `service.yaml` with placeholder values only, and each SHALL pass `railhand config show --config <file>` with the needed environment variables set to dummy values.
- AC-1001.4 (M7) `packages/cli/package.json` SHALL have `@railhand/pi` in `dependencies`, so `doctor` lists it (AC-1001.2).
- AC-1001.5 (M7) THE package SHALL ship `examples/config/local-model.yaml` with `modules.agent: pi` and `localModel: { provider: splash }`, using only placeholder values. The file SHALL pass `railhand config show --config <file>` without any environment variable. `config show` makes no probe.
- AC-1001.6 THE pack smoke test (gate G-10) SHALL install the tarball of each login plugin (`auth-oidc`, `auth-ldap`) with `plugin add` and load the installed plugin.
- AC-1001.7 THE pack smoke test SHALL run `railhand --version` of the installed package and SHALL fail WHEN it does not print the `version` of `@railhand/cli` (AC-801.4).

#### FR-1002 GitHub Actions example (M5)
- AC-1002.1 `examples/github-actions/railhand.yml` SHALL have the triggers `schedule` (every 10 minutes), `workflow_dispatch` with the input `issue` and the input `action` (`run`, `resume` or `cancel`, default `run`), and optional `issue_comment` and `pull_request_review`. WHEN the action is `resume` or `cancel` THE workflow SHALL run `railhand resume <key> --issue <key>` or `railhand cancel <key> --issue <key>` for the input `issue`, because there is no running process that could read a request, and the job has the folder of that story only (AC-802.3). THE workflow SHALL install `gitleaks` in both jobs, because every start scans the skills of the prompt pack, and SHALL run the `install.cjs` of `@anthropic-ai/claude-code` after the install with `--ignore-scripts`, because the native binary of the agent is installed by it.
- AC-1002.2 THE workflow SHALL have a first job that runs `railhand run-once --list-due --json` (AC-809.4), and a matrix job that runs `railhand run-once --issue <key>` with `concurrency: railhand-<key>` and `max-parallel: 1`, with a comment that this number must equal `limits.maxParallelRuns`.
- AC-1002.3 THE workflow SHALL get a GitHub App token with `actions/create-github-app-token`, set `RAILHAND__WORK_DIR` to `${{ runner.temp }}/railhand`, restore `<workDir>/repos/*/knowledge` and `<workDir>/repos/*/repository.md` with `actions/cache/restore` (key: repository, ISO week, run, story key and run attempt, because a cache is never overwritten and a re-run must save again, and a restore key with the repository and the week, so that a run restores the newest one), restore `<workDir>/stories/<key>` of the story with `actions/cache/restore` (key: repository, story key, run and run attempt, restore key: repository and story key), because the spec and the results of the units are files of that folder and a story in `SPEC_REVIEW` cannot go on without them, restore and save the build caches (`~/.m2`, `~/.gradle`, `~/.npm`) with `actions/cache`, set `timeout-minutes` of the agent step lower than the job timeout, and upload the run log as an artifact with `if: always()`. THE workflow SHALL save the knowledge and the story folder with `actions/cache/save` and `if: always()`, so that a failed or cancelled job keeps its state. It SHALL save them only when the step that runs `railhand` started, and only a folder that holds a file, so that an empty or partial folder of an earlier step does not replace a good state. WHEN that step did not succeed THE workflow SHALL delete each `agent.log` of the story folder before the save, because a killed run did not hide the secrets in it. THE saved paths SHALL NOT hold the lock file of the work folder, so a killed job cannot block the next run.
- AC-1002.4 THE workflow SHALL have a watchdog job on a second schedule that, with `GITHUB_TOKEN` and `permissions: actions: write`, starts `workflow_dispatch` WHEN the last successful work run (a run whose first job ended with success) is older than 30 minutes.
- AC-1002.5 THE core user guide SHALL have the section "Debug GitHub Actions mode locally": `railhand run-once --mode github-actions --fresh-work-dir [--issue KEY]`, `--dry-run`, and optional `act`.
- AC-1002.6 A run for `pull_request_review` SHALL do no work, because a cache that it saves is not seen by later runs. A job `after-review` SHALL only start the workflow again on the default branch, and only for a review of a person on a pull request of the same repository.
- AC-1002.7 THE first job SHALL NOT start for a comment or a review of a bot. With the input `issue` it SHALL use that key. It SHALL fail WHEN the key does not match `^[A-Z][A-Z0-9]*-[0-9]+$`, or WHEN `resume` or `cancel` has no `issue`.
- AC-1002.8 THE artifact SHALL hold only log files (`<workDir>/logs/` and each `run-log.jsonl`), never a run folder. THE agent SHALL be installed before the build caches are restored.

#### FR-1003 Docker image (M5)
- AC-1003.1 THE `Dockerfile` SHALL build from `node:26-bookworm-slim`, install `git` and a pinned `gitleaks` release with a SHA-256 check, install the package with `npm ci --omit=dev --ignore-scripts`, run as user `orch` (UID 10001), and use `/app` for the code, `/app/plugins` for plugins and the volume `/data` for `workDir` and build caches (D-17).
- AC-1003.2 THE image SHALL have `ENTRYPOINT ["railhand"]`, `CMD ["serve"]`, and the environment `RAILHAND__MODE=service` and `RAILHAND__WORK_DIR=/data/work`. THE image SHALL set `RAILHAND__PLUGINS__DIR=/app/plugins` and SHALL have a health check that runs `railhand health`.
- AC-1003.3 THE README SHALL show a Kubernetes example with one replica, a `Recreate` strategy, a persistent volume, liveness and readiness probes that run `railhand health`, `terminationGracePeriodSeconds: 30`, and secrets from environment variables.
- AC-1003.4 THE README SHALL show how a team adds its toolchains with its own `FROM` image.

Image details (D-43): one build is for one CPU, because the pinned gitleaks SHA-256 is per CPU. The release builds `linux/amd64`. The image has no agent CLI, and teams add it with their own `FROM` image (D-17). The image has no `tini`. Run it with `docker run --init` or with `shareProcessNamespace` in Kubernetes, so that finished child processes of agent runs are collected. The release workflow calls `ci.yml` only (`workflow_call`), so a release needs all jobs of `ci.yml`, and not `e2e-jvm`.

#### FR-1004 Release
- AC-1004.1 THE `release.yml` workflow SHALL publish the packages to the public npm registry with npm provenance (trusted publishing), only from a tag `v*` on `main`, and only after all jobs of `ci.yml` pass.
- AC-1004.2 WHEN the publish of all packages fails THE release job SHALL publish each package whose version is not on the registry yet, in the order of the workspaces, so that a second run of the job can finish a partly done publish.
- AC-1004.3 BEFORE the publish THE release job SHALL copy each bundled dependency of a package, and what it needs, into the `node_modules` folder of that package, because npm leaves a missing one out of the published package without an error.
- AC-1004.4 THE release SHALL publish nothing WHEN the tagged commit is not on `main`, or the tag is not the version of every workspace package.
- AC-1004.5 A pre-release tag (with `-`) SHALL publish with the npm tag `next`, else `latest`.
- AC-1004.6 AFTER the npm publish THE release SHALL build and check the image and push it to `ghcr.io/railhand/railhand:<version>`, and also as `latest` for a version without `-`.
- AC-1004.7 EACH version pin in the examples and pages SHALL be the version of `cli`.

## 3. Design

| File | Content |
|---|---|
| `packages/cli/src/bin.ts` | FR-1001 |
| `packages/cli/examples/config/*.yaml` | AC-1001.3 |
| `packages/cli/examples/config/local-model.yaml` | AC-1001.5 (T-57) |
| `packages/cli/examples/github-actions/railhand.yml` | FR-1002 |
| `packages/cli/Dockerfile`, `packages/cli/.dockerignore` | FR-1003 |
| `scripts/docker-context.ts`, `scripts/docker-smoke.ts` | FR-1003 |
| `.github/workflows/release.yml`, `scripts/publish-missing.ts` | FR-1004 |
| `scripts/release-versions.ts` | FR-1004 |
| `scripts/bundle-deps.ts` | AC-1004.3 |
| `scripts/pack-smoke.ts` | AC-1001.2, AC-1001.6, AC-1401.7 |

`run-once --list-due --json` is defined in AC-809.4.

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-1001 | AC-1001.1, AC-1001.2, AC-2301.3 | `npm pack` of all packages, install of `cli` into a temp project | `railhand doctor` | all modules and packs listed (CI job `pack-smoke`, Linux) |
| TC-1002 | AC-1001.3 | each example config with dummy env values | `config show` | exit 0 |
| TC-1003 | AC-1002.1 to AC-1002.4, AC-1002.6 to AC-1002.8 | the example workflow | a test parses the YAML | triggers, jobs, `concurrency`, cache keys, `if: always()` upload and the watchdog exist |
| TC-1004 | AC-1003.1, AC-1003.2 | `docker build` in the CI job `docker` (Linux) | `docker run --rm image doctor` and `id -u` | doctor lists modules, UID 10001 |
| TC-1005 | AC-1002.5, AC-1003.3, AC-1003.4, AC-1004.1, AC-1004.4 to AC-1004.7 | docs and workflow files | `package-docs` check, a YAML test and the version pin test | the sections exist, the release jobs need the CI jobs and run only on `v*` tags, a wrong tag version and an old pin fail, and a pre-release tag gets `next` and no `latest` image |
| TC-1006 | AC-1002.1, AC-1002.3 | the example workflow | a test parses the YAML | the input `action` has the options `run`, `resume`, `cancel`, the run step calls `railhand resume` and `railhand cancel`, both jobs install gitleaks, the agent install runs `install.cjs`, and the knowledge cache has the key with the run and the story key, the restore keys, the path with `repository.md`, and a cache of the story folder for each story. `resume` and `cancel` have `--issue`, the state has a restore step and a save step with the same path and key, the key has the run attempt, and no saved path holds the lock file. The script that checks the state runs on a temp folder: a missing or empty folder is not saved, and after a failed or cancelled run each `agent.log` is deleted |
| TC-1007 | AC-1001.4, AC-1001.5 | `examples/config/local-model.yaml`, no environment variable of the config, and `packages/cli/package.json` | `config show --config <file>`, and read the package file | exit 0 and 0 HTTP requests, and `@railhand/pi` is in `dependencies` |
| TC-1008 | AC-N03.5 | the script runner and the gitleaks installer | run `npm --version`, choose the `tar` program | `npm` starts on every system. Windows uses `%SystemRoot%\System32\tar.exe` when it exists, else `tar` of `PATH`. A failed unpack gives a warning that gitleaks is not installed |
| TC-1009 | AC-1004.2 | a fake `npm` and a fake registry on `127.0.0.1`, one version already published | `scripts/publish-missing.ts`, and a read of `release.yml` | only the missing packages are published, in order, the first failed publish stops the script, another error of the registry publishes nothing, and the publish step runs the script after a failure |
| TC-1010 | AC-1004.3 | a workspace with a package that bundles a dependency of the root folder, then with that dependency not installed, and `release.yml` | `scripts/bundle-deps.ts`, and a read of `release.yml` | the dependency and what it needs are copied into the package folder once, a missing one stops the script, and the release job runs the script before `npm publish` |
| TC-1011 | AC-1001.6, AC-1004.3 | a fake `npm` and a fake `railhand`, and a login plugin with a bundled dependency | `scripts/pack-smoke.ts` | the tarball must hold the bundled dependency, each login plugin is added and loaded, a refusal or a load error fails the gate, and the copies are removed |
| TC-1012 | AC-1001.7 | a fake `npm` and a fake `railhand` that prints another version than its package | `scripts/pack-smoke.ts` | the gate fails and names the printed text |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-1001 | TC-1001, TC-1002 (T-19), TC-1007 (T-57), TC-1011, TC-1012 (T-87) | T-19, T-57, T-87 |
| FR-1002 | TC-1003, TC-1005, TC-1006 | T-32 |
| FR-1003 | TC-1004, TC-1005 | T-33 |
| FR-1004 | TC-1005, TC-1009 (T-33), TC-1010 (T-87) | T-33, T-87 |
| NFR-03 | TC-1008 | T-86 |
