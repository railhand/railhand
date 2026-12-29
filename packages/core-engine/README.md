# @railhand/core-engine

The core of `railhand`: config, plugin loader, story workflow, quality gates, agent runs, Team Lead and CLI commands.

## Why this package exists

`core-engine` is the part of `railhand` that controls all the work. It reads the config, loads the plugins and decides what happens next with each story. It also runs the quality gates, starts AI agents for small tasks and offers the CLI commands. People who maintain `railhand` need it, and so do teams that build their own `railhand` distribution. It is the core and not a module, because a module (a plugin for one outside system, such as Jira, GitHub or an AI agent) depends on the core and the core must not depend on any module.

## What it does

- **Config and plugins.** Reads the config from arguments, environment variables and a YAML file. Loads the plugins and checks the setup at start. See [Config keys, defaults and sources](#config-keys-defaults-and-sources).
- **Story workflow.** Moves a story from the first analysis through open questions, a spec that a person approves, work parts and a draft pull request. It can also review a pull request of another developer. See [Workflow part 1](#workflow-part-1-decide-executor-and-services-srcworkflow-srcactions-srcengineservicests).
- **Quality gates.** Runs the checks that every part must pass: spec checks, format and lint, tests with coverage, architecture, safety checks and AI reviews. See [Quality gates](#quality-gates-srcgates).
- **Repository knowledge.** Builds and keeps notes about each repository (profile, standards, limits, glossary and best practices). The owner approves the commands that the profile contains. See [Repository knowledge and profile approval](#repository-knowledge-and-profile-approval-srcknowledge-srccommandsknowledgebest-practicests).
- **Agent runs.** Starts an AI agent for one bounded task in a sandbox, with limits for time, turns and cost, and checks its result. See [Agent runs, prompts, roles, skills and sandbox](#agent-runs-prompts-roles-skills-and-sandbox-srcruns-srcprompts).
- **Team Lead.** The only part that starts, stops and retries work. It orders the work, handles failures, asks an advisor agent for help and blocks a story when it makes no progress. See [Team Lead](#team-lead-srclead-srcactionslead-actionsts-srccommandslead-statusts).
- **CLI and serve loop.** Gives the `railhand` commands. `serve` polls the tracker and runs ticks, `run-once` does one pass. See [CLI, serve loop, health and retention](#cli-serve-loop-health-and-retention-srccli-srcserve-srcworkretentionts).
- **Control API.** Gives the web page and other callers a safe way to list stories, answer requests and set the kill switch. See [Control API and the web page in `serve`](#control-api-and-the-web-page-in-serve-srcenginecontrolts-srcservewebts).

The main flow of one story:

```mermaid
flowchart LR
  A[Story] --> B[Analyze and ask questions]
  B --> C[Write spec, a person approves it]
  C --> D[Split into parts]
  D --> E[Agent writes the code of a part]
  E --> F[Quality gates]
  F -->|a gate fails| E
  F -->|all gates pass| G[Draft pull request]
  G --> H[Review by people]
```

If a gate keeps failing, the Team Lead blocks the part after `limits.maxFixRounds` fix rounds and asks a person.

## Install

Most users do not install this package alone. It is part of the `railhand` command. Install that command as described in the [README of the `cli` package](../cli/README.md#install):

```bash
npm install --global @railhand/cli
railhand --help
```

To work on this package, use the repository root. You need Node.js 24.12 or newer and npm 11.10 or newer. Always install with `npm ci`, never with `npm install`:

```bash
export PATH=/opt/homebrew/bin:$PATH   # only on a Mac whose default Node.js is older than 24.12
npm ci --ignore-scripts
```

To call the engine from your own program, see [Use the engine from code](#use-the-engine-from-code).

## Configure

A config file is optional, because every key has a default. The default file is `~/.railhand/config.yaml`. Use `--config <file>` or the variable `RAILHAND_CONFIG` to name another file. This is a small config for local mode with Markdown stories and one GitHub host:

```yaml
mode: local

user:
  name: jdoe                       # required in local mode

modules:
  tracker: markdown
  agent: claude-code

repositories:
  roots: [~/projects]              # local clones for related repositories. The first root holds railhand-checkouts/ with all orchestrator clones

codeHosts:
  - id: public
    type: github
    apiUrl: https://api.github.com
    orgs: [yourcompany-oss]
    auth: { tokenEnv: RAILHAND_GITHUB_TOKEN }   # names an environment variable, never the secret

markdown:                          # a block of the `markdown` module
  dir: ~/railhand

limits:
  maxFixRounds: 2                  # a core key: replaces the default of 3
```

The config never holds a secret. A key that ends with `Env` names an environment variable. Check the result with `railhand config show --config <file>`. It prints each value and where it comes from.

The full list of core keys with their defaults, the order of the sources and the rules for secrets are in [Config keys, defaults and sources](#config-keys-defaults-and-sources). The blocks of the modules (`markdown`, `claudeCode` and others) are described in the README of each module. More examples are in `packages/cli/examples/config/`.

## Make changes

Read the [AGENTS.md of this package](AGENTS.md) and the [AGENTS.md of the repository](../../AGENTS.md) first. The spec notes are in [docs/spec/packages/core-engine](../../docs/spec/packages/core-engine/config-and-plugins.md).

What each folder of `src/` owns:

| Folder | Owns |
|---|---|
| `config/`, `plugins/` | The config schema and loading, the plugin loader, the registry and the start checks |
| `commands/` | The command logic for `config`, `doctor`, `plugin list`, `knowledge`, `best-practices` and `lead status` |
| `platform/`, `log/`, `work/` | Running programs, files, git, secrets, logging and masking, the work folder, the lock and the request files |
| `runs/`, `prompts/` | Agent runs (`UnitRunner`), the sandbox, prompt, role and skill files |
| `workflow/` | The pure rules (`decide`): what to do next for a story. No input or output |
| `actions/` | The executor. It is the only place that runs actions |
| `engine/` | The composition root `createOrchestrator`, `observe`, the tick, adapters and the control API |
| `gates/` | The quality gates 0 to 6 |
| `knowledge/` | Repository knowledge, the profile and its approval |
| `lead/` | The Team Lead: decisions, failures, breakers and the advisor |
| `repos/` | Repository lookup, clones and names |
| `notify/` | The console notifier and the dispatcher |
| `cli/`, `serve/` | The CLI, the `serve` loop, `run-once`, health and the web hook |

Rules that matter most:

- **Test first.** Write a failing test, see it fail for the expected reason, then write the code. The name of a test starts with its test case ID from the spec. The repository `AGENTS.md` shows an example.
- **Module boundary.** This package depends on `core-api`, `zod` and `yaml` only. It never imports a module. Modules are loaded as plugins and given to the engine as adapters.
- **No prompt text in TypeScript.** Prompts, roles and skills are files in the prompt pack.
- **Time.** Logic gets a `Clock`. Do not call `Date.now()` or `setTimeout`.

Where to add something:

- **A CLI command.** Write a `Handler` in a small file in `src/cli/` and add one line to `COMMANDS` in `src/cli/commands.ts`. Put larger logic in `src/commands/`.
- **A workflow action.** Add the kind to `src/workflow/actions.ts`. Then add one entry to `HANDLERS` in `src/actions/executor.ts` and one entry to `META` in `src/actions/action-meta.ts`. `tsc` fails when one of them is missing.
- **A check in a quality gate.** Add it to the file of that gate in `src/gates/`. `runGates` in `src/gates/runner.ts` calls the gates. The gate numbers (`GateId`) come from `core-api`, so a new gate number needs a change in `core-api` and the spec. Ask the owner first.

## Check and build

Run these commands from the root of the repository:

```bash
npm run typecheck -w @railhand/core-engine
npx eslint packages/core-engine
npm test -w @railhand/core-engine
npm run build -w @railhand/core-engine
```

Run one test file:

```bash
node --test --conditions=source packages/core-engine/test/<file>.test.ts
```

`npm test` uses real files and a real `git` in temporary folders, and it needs coverage of at least 90 % of lines and 80 % of branches. Run it in a normal shell. A restricted sandbox can block `git` and make tests fail. A build also copies the files `test-patterns.yaml` and `known-files.yaml` to `dist/` (script `postbuild`).

## Documentation

The guide has one page for each task. Start with the [guide index](docs/guide/README.md). The pages of `docs/internals/` explain the parts of the engine. The page style is in [STYLE.md](docs/STYLE.md).

| File | What it is |
|---|---|
| [docs/guide/README.md](docs/guide/README.md) | Index of the guide and the big picture |
| [docs/guide/architecture.md](docs/guide/architecture.md) | The parts of `railhand` and how they connect |
| [docs/guide/concepts.md](docs/guide/concepts.md) | Story, part, port and module |
| [docs/guide/getting-started-local.md](docs/guide/getting-started-local.md) | From a clean computer to a first story |
| [docs/guide/configuration.md](docs/guide/configuration.md) | Config sources, keys and tokens |
| [docs/guide/run-modes.md](docs/guide/run-modes.md) | Local, GitHub Actions and service mode |
| [docs/guide/processing-workflow.md](docs/guide/processing-workflow.md) | The states of a story, the gates and where a person acts |
| [docs/guide/customize-workflow.md](docs/guide/customize-workflow.md) | Change the workflow, from a setting to the code |
| [docs/guide/replace-modules.md](docs/guide/replace-modules.md) | Replace the tracker, the agent, the notifiers or the login |
| [docs/guide/local-model.md](docs/guide/local-model.md) | Run with a local model: setup, probe, limits and troubleshooting |
| [docs/guide/write-a-custom-module.md](docs/guide/write-a-custom-module.md) | Write a module and load it |
| [docs/guide/cli-reference.md](docs/guide/cli-reference.md) | Commands, options and exit codes |
| [docs/guide/troubleshooting.md](docs/guide/troubleshooting.md) | Causes and fixes of common problems |
| [docs/internals/overview.md](docs/internals/overview.md) | Layers, the composition root and one tick |
| [docs/internals/config-and-plugins.md](docs/internals/config-and-plugins.md) | The config loader, the plugin loader and the registry |
| [docs/internals/workflow.md](docs/internals/workflow.md) | Decide, actions, outcomes and the executor |
| [docs/internals/quality-gates.md](docs/internals/quality-gates.md) | Gates 0 to 6, the runner and the results |
| [docs/internals/knowledge.md](docs/internals/knowledge.md) | Repository knowledge and the approval of the profile |
| [docs/internals/agent-runs.md](docs/internals/agent-runs.md) | One agent run, prompts, roles, skills and the sandbox |
| [docs/internals/team-lead.md](docs/internals/team-lead.md) | Failures, priority, health checks and the advisor |
| [docs/internals/platform.md](docs/internals/platform.md) | Work folder, lock, requests, logs, polling and the console notifier |
| [docs/STYLE.md](docs/STYLE.md) | Palette, page template and rules for the pages |

## Contents

The six sections before "Documentation" are the overview. Everything below is the reference. Use these links to find a topic.

- [Reference: config, plugins and start](#reference-config-plugins-and-start)
  - [Config keys, defaults and sources](#config-keys-defaults-and-sources)
  - [Credentials](#credentials)
  - [Use the engine from code](#use-the-engine-from-code)
  - [Config, plugins and registry](#config-plugins-and-registry-srcconfig-srcplugins-srccommandsconfigdoctorplugin-listts)
  - [`doctor`](#doctor)
- [Reference: running the orchestrator](#reference-running-the-orchestrator)
  - [CLI, serve loop, health and retention](#cli-serve-loop-health-and-retention-srccli-srcserve-srcworkretentionts)
  - [GitHub Actions mode](#github-actions-mode-srcservelist-duets-srcclirun-commandsts)
  - [Debug GitHub Actions mode locally](#debug-github-actions-mode-locally)
  - [Control API and the web page in `serve`](#control-api-and-the-web-page-in-serve-srcenginecontrolts-srcservewebts)
  - [Limits per system](#limits-per-system)
  - [Troubleshooting](#troubleshooting)
- [Reference: platform, logs, notifications and agent runs](#reference-platform-logs-notifications-and-agent-runs)
  - [Platform, logs, work folder and module context](#platform-logs-work-folder-and-module-context-srcplatform-srclog-srcwork)
  - [Notifications](#notifications-srcnotify)
  - [Agent runs, prompts, roles, skills and sandbox](#agent-runs-prompts-roles-skills-and-sandbox-srcruns-srcprompts)
  - [Git in a checkout that an agent wrote](#git-in-a-checkout-that-an-agent-wrote)
- [Reference: workflow, Team Lead and review requests](#reference-workflow-team-lead-and-review-requests)
  - [Workflow part 1: `decide`, executor and services](#workflow-part-1-decide-executor-and-services-srcworkflow-srcactions-srcengineservicests)
  - [Workflow part 2: parts, delivery, rebase, cancel](#workflow-part-2-parts-delivery-rebase-cancel-srcworkflow-srcactions)
  - [Team Lead](#team-lead-srclead-srcactionslead-actionsts-srccommandslead-statusts)
  - [Composition root, observe, tick and repositories](#composition-root-observe-tick-and-repositories-srcengine-srcrepos)
  - [Review requests and plugin review checks](#review-requests-and-plugin-review-checks)
- [Reference: quality gates and repository knowledge](#reference-quality-gates-and-repository-knowledge)
  - [Quality gates](#quality-gates-srcgates)
  - [Repository knowledge and profile approval](#repository-knowledge-and-profile-approval-srcknowledge-srccommandsknowledgebest-practicests)
  - [Approved profile and recorded knowledge](#approved-profile-and-recorded-knowledge)
- [Chosen details and fix history](#chosen-details-and-fix-history)
  - [Kill hook and wiring faults found by the end-to-end tests](#kill-hook-and-wiring-faults-found-by-the-end-to-end-tests-srcactionstest-hookts)
  - [Plugin peers, git, clones and logs](#plugin-peers-git-clones-and-logs)
  - [Tracker poll, owner of web stories, kill switch and path checks](#tracker-poll-owner-of-web-stories-kill-switch-and-path-checks)
  - [Failures, resume, waits and status](#failures-resume-waits-and-status)
  - [Workflow arcs, git work in the tick, costs and breakers](#workflow-arcs-git-work-in-the-tick-costs-and-breakers)
  - [More details of gates, knowledge and runs](#more-details-of-gates-knowledge-and-runs)
  - [Review notices, knowledge clear, best-practices update, PR report and related repositories](#review-notices-knowledge-clear-best-practices-update-pr-report-and-related-repositories)

## Package facts and specification

| Field | Value |
|---|---|
| Kind | Library. |
| Milestone | M1 |
| License | Apache 2.0 |
| Spec | [core-engine/config-and-plugins.md](../../docs/spec/packages/core-engine/config-and-plugins.md), [core-engine/workflow.md](../../docs/spec/packages/core-engine/workflow.md), [core-engine/quality-gates.md](../../docs/spec/packages/core-engine/quality-gates.md), [core-engine/knowledge.md](../../docs/spec/packages/core-engine/knowledge.md), [core-engine/agent-runs.md](../../docs/spec/packages/core-engine/agent-runs.md), [core-engine/team-lead.md](../../docs/spec/packages/core-engine/team-lead.md), [core-engine/cli-and-platform.md](../../docs/spec/packages/core-engine/cli-and-platform.md) |

## Reference: config, plugins and start

### Config keys, defaults and sources

The core keys are in `src/config/core-schema.ts` (one `zod` schema, the type `CoreConfig` comes from it). All keys have defaults, so a config file is optional.

| Key | Default |
|---|---|
| `mode` | `local` (`local`, `github-actions` or `service`) |
| `killSwitch` | `false` |
| `codeHosts`, `roles` | `[]`, `{}` |
| `plugins.dir` | `~/.railhand/plugins` |
| `modules.tracker`, `modules.agent`, `modules.bestPractices` | `markdown`, `claude-code`, `library` |
| `modules.coverage`, `modules.notifiers`, `modules.extensions` | `[coverage-jacoco]`, `[]`, `[]` (the tracker adds `markdown-attention` or `jira-mention` to the notifiers) |
| `modules.allowed`, `user.*`, `prompts.overrideDir`, `skills.overrideDir`, `knowledge.knownFiles` | not set |
| `repositories.roots`, `pullDefaultBranch`, `catalog`, `cacheMaxMb` | `[]` (the first entry holds `railhand-checkouts/`, the root of all orchestrator clones), `true`, `{}`, 5000 |
| `agent.maxTurns`, `maxCostUsd`, `timeoutMinutes`, `stallMinutes` | 80, 10, 90, 10 |
| `agent.buildCredentials` | `[]` (names of environment variables, or Gradle property names `ORG_GRADLE_PROJECT_<name>` in any case, see "Approved profile and recorded knowledge") |
| `prompts.pack` | `@railhand/prompts` |
| `review.minSeverity`, `review.maxComments` | `MEDIUM`, 20 |
| `workDir` | `~/.railhand/work` |
| `knowledge.ttl`, `maxFileKb` | `7d`, 40 |
| `bestPractices.maxAge`, `maxTechnologies` | `90d`, 6 |
| `notify.reminderWorkingDays`, `notify.console.terminalSignals` | 2, `true` |
| `gates.newCodeCoverage`, `maxCrap`, `maxDiffLines` | 90, 8, 1000 |
| `gates.spec.bugIssueTypes`, `sections.feature`, `sections.bug`, `vagueWords` | `[Bug]` and the lists of FR-402: feature sections `API Endpoints`, `Data Models`, `Error Handling`, `Test Scenarios`, `Acceptance Criteria`, `Out of Scope`, bug sections `Symptom`, `Root Cause`, `Fix`, `Verification`, and the vague words `fast`, `robust`, `as needed`, `etc.`, `user-friendly`, `appropriate`, `scalable` |
| `ci.waitMinutes` | 30 |
| `limits.maxFixRounds`, `maxRefinementRounds`, `maxParallelParts`, `maxParallelRuns`, `maxRestarts`, `maxStoryCostUsd` | 3, 5, 1, 1, 3, 50 |
| `teamLead.*` | `advisor: agent`, `maxTransientRetries` 10, `maxTurns` 20, `maxCostUsd` 1, `maxAdviceCalls` 5, `maxLogLines` 200, `maxWaitMinutes` 60, `maxReadyHours` 8, `onError: {}`, `breaker.failures` 5, `breaker.cooldownMinutes` 10 |
| `logs.retentionDays`, `extraContext` | 90, empty |
| `cleanup.enabled`, `cleanup.afterDays` | `true`, 0. The automatic cleanup of finished stories, and the days after `DONE` or `CANCELLED` (FR-816) |
| `localModel` | not set. In the block: `provider` (`splash`, `openai-compatible` or `anthropic-compatible`, required), `baseUrl` (`http://127.0.0.1:8000` for `splash`, else required, no `/v1`), `maxOutputTokens` 32768, and the optional `model`, `apiKeyEnv`, `contextWindow`, `inputModalities` and `laterSystem`. See [Run railhand with a local model](docs/guide/local-model.md) |

Sources, first match wins: the arguments `--config <file>` and `--mode <mode>`, then the environment, then the YAML file (with `extends` presets), then the defaults. The file is `--config`, else `RAILHAND_CONFIG`, else `~/.railhand/config.yaml`. `RAILHAND__<PATH>` sets a key (`RAILHAND__LIMITS__MAX_FIX_ROUNDS=2`, `RAILHAND__ROLES__QUALITY_ENGINEER__MODEL=m2`). The value is parsed as YAML. An empty variable is not set.

### Credentials

The config never holds a secret. A module reads a secret with `secrets.get('NAME')` (an environment variable) or `secrets.get('keychain:entry')` (the keychain, not on Windows). A key that ends with `Env` names an environment variable (`^[A-Z][A-Z0-9_]*$`) and a key that ends with `Keychain` names a keychain entry. This is checked for the core keys and for every module block.

The sandbox of an agent run keeps only the environment variables that it allows. See "Agent runs, prompts, roles, skills and sandbox".

### Use the engine from code

```ts
import os from 'node:os';
import { prepareStart, startChecks, startModules } from '@railhand/core-engine';

// `distributionDir` and `createContext` come from your own program.

const start = await prepareStart({ args: process.argv.slice(2), env: process.env, platform: process.platform, home: os.homedir(), distributionDir });
if (!start.ok) { console.error(start.error.join('\n')); process.exit(2); }
const { loaded, registry } = start.value;
const errors = startChecks(loaded.config, registry, loaded.config.mode);
const modules = await startModules({ config: loaded.config, registry, command: 'serve', platform: process.platform, createContext });
```

### Config, plugins and registry (`src/config/`, `src/plugins/`, `src/commands/{config,doctor,plugin-list}.ts`)

**Chosen details.**
- `configSchema` of a module is a strict object whose keys are the `configKeys` of the manifest. The loader takes each block from its shape, makes it optional in the full schema, and gives `create` exactly one object with the configKeys, validated by the provider schema (defaults filled, paths expanded). A module with no `configKeys` gets `{}`.
- The two-step load is `loadCoreStage` (steps 1 to 4) and `finishConfig` (steps 6 to 9). `loadConfig` runs both with the `modules` input. `prepareStart` runs the whole order of AC-202.4 with the plugin loading in between and returns error lines (exit code 2).
- A preset ID is a value of `extends` without a path separator, without `~` or `.` at the start and without `.yaml`. The ID presets are merged below the file values. A preset cannot set `modules` or `plugins.dir`.
- Path values (AC-201.3): the core keys `workDir`, `plugins.dir`, `prompts.overrideDir`, `skills.overrideDir`, `repositories.roots`, `knowledge.knownFiles`, and in module blocks every key that is `dir` or ends with `Dir`, `Path`, `File`, `Files` or `Roots`.
- `user.name` is required in the mode `local` by `startChecks`, not by the schema, because TC-201 loads a config with no file. `user.name` and `user.email` are the git author (`gitUserOf`, AC-213.1). The tracker account is `IssueTracker.currentUser` (`configuredTrackerUser`, AC-213.2). See [Who you are](../../docs/identities.md).
- A `web` block is accepted by the loader when no module owns it, so `startChecks` gives the message of AC-209.1 ("the web-ui module is not installed").
- `startChecks` also checks that `modules.tracker` has an `IssueTracker` adapter and `modules.agent` an `AgentRunner` adapter, and that all installed plugins have `coreApi` equal to `CORE_API_MAJOR` (1).
- `gates.spec.sections` is a map `{ feature: [...], bug: [...] }` (the spec does not give its shape).
- A plugin folder in `plugins.dir` is named after the package. `@scope/name` becomes `scope-name`. `plugin add` refuses to replace an existing folder. It runs `npm ci` only when the package has `npm-shrinkwrap.json`. After the unpack (and after `npm ci`) it links the peers `zod` and `@railhand/core-api` into `<plugin>/node_modules` (see "Plugin peers, git, clones and logs").
- `doctor` also exits with code 1 when `git` is missing, or a module check or a start rule fails.
- Registry: a prompt, role or skill is found in the manifest lists and, for the selected prompt pack (`prompts.pack`), by scanning `prompts/**`, `roles/` and `skills/*/SKILL.md`. Built-in adapters: `Notifier:console`, `BestPracticesProvider:none`, `LeadAdvisor:agent` and `LeadAdvisor:none`.
- `startChecks` is pure. `startModules` creates the modules and runs `check()` (`serve`, `doctor`) or not (`run-once`). The caller injects `createContext` and `exec`. `contextFactory(..., signal)` in `src/cli/runtime.ts` wraps the `exec` and `http` of a module context, so each call also stops when the signal aborts (`doctor` uses it).
- Shared core keys: `SHARED_CORE_KEYS` in `src/config/core-schema.ts` is `['codeHosts']` (D-25). A module may list such a key in `configKeys`. This is not a `plugin-clash`, the core schema stays the only owner and checks the key (no block is added to the full schema), and the module gets the value in its `create` input and checks it with its own `configSchema`. The `github` module needs this.

### `doctor`

`doctor` and `plugin list` both print each plugin with version, SHA-256 of the package folder (without `node_modules`), adapters, prompts, roles, skills, review checks, commands and replacements, and the files of the override folders. `doctor` also prints the `zod` version of each plugin, the result of each module `check()`, the line `Notifiers:` (`console` first, then the notifiers of `modules.notifiers` and the one that the tracker adds), start problems, and the versions of `git` and `gitleaks`. When only `console` is on, it prints a `warning:` line and the exit code does not change. It also prints the line `Git author:` (the config, or the git config of the machine) or a warning when there is no identity, and never prints the name or the e-mail (AC-213.4). It exits with code 1 when `gitleaks` is missing or older than 8.19. With the block `localModel`, `doctor` probes the server and prints `Local model: <provider> at <baseUrl>, model <model>, <n> context tokens, input <modalities>`, or `error: local model: <text>` with exit code 1, and a warning for an `http` address on another computer (AC-219.3). The probe code is in `src/local-model/`. `run-once` does not run `check()`. SIGINT and SIGTERM stop the version calls of `git` and `gitleaks` and the `exec` and `http` calls of the module checks. The exit code is 130 after SIGINT and 1 after SIGTERM. When the signal comes while the module checks run, no report is printed.


## Reference: running the orchestrator

### CLI, serve loop, health and retention (`src/cli/`, `src/serve/`, `src/work/retention.ts`)

**Entry.** `main(argv, options): Promise<number>` returns the exit code. `runMain(argv, options)` runs it and sets `process.exitCode`. The `bin.js` of the distribution calls `runMain(process.argv.slice(2), { distributionDir })` (AC-1001.1). `CliOptions` also has test seams: `io`, `env`, `platform`, `home`, `clock`, `pid`, `isAlive`, `exec`, `tmpDir`, `proc` (signals), `stdout`, `files` and `orchestrator` (replaces `adapters`, `services`, `advisor` of `createOrchestrator`).

**Exit codes (AC-801.2).** 0 success. 1 a check or the command failed, or another process holds the lock (message with the PID). 2 usage or config error, a failed start check, a failed module `check()` in `serve` (TC-221), a wrong or unknown command. 130 stopped by SIGINT. Errors of the engine that carry `details.exitCode` (usage errors of `start`, `review`, `resume`, `cancel`) keep that code.

**Commands.** The table is `COMMANDS` in `src/cli/commands.ts`. A new command adds one line there. `--help` prints it with the global options and the commands of the installed modules under their module ID (`atlassian check-workflow`). `railhand <module id> <command> [args]` creates the modules like `run-once` (no `check()`), runs the command and takes no lock. A module that the config does not select gives exit code 2.

| Group | Commands | Lock |
|---|---|---|
| Loop | `serve`, `run-once [--issue KEY] [--dry-run]` | takes it (not in a dry run) |
| Requests | `check`, `start`, `review`, `resume`, `cancel`, `cleanup [<key>]`, `knowledge refresh`, `knowledge clear` | request file when a process holds the lock, else takes it, acts and releases it |
| Read only | `lead status`, `knowledge show`, `best-practices status`, `config show`, `config schema`, `plugin list`, `doctor`, `health` | never (AC-802.4) |
| Own files | `best-practices update`, `plugin add`, `cleanup unpack <key>` | never. The first two write files outside the work folder (the library folder and `plugins.dir`). `cleanup unpack` writes only below `<workDir>/unpacked/` |

**Serve loop (FR-807).** Order: config, start checks, lock (exit 1 with the PID when held), modules with `check()`, record of a stale lock (`recordStaleLock`) and `installCrashHandlers`, then `runServe`. The loop calls `tick({ poll: true })` at the poll interval of the tracker (`markdown.pollSeconds`, default 60, or `jira.pollIntervalMinutes`, default 10), then `lock.heartbeat()`. A tick error is logged and the loop goes on. A change in `requests/` calls `wake()` (a tick without a poll), and a `check` request makes that tick poll at once. The retention runs after the first tick and then every 24 hours. SIGTERM ends with code 0, SIGINT with 130: the units are stopped with `killTree`, the web hook and the watch stop, the lock is released. The stop is cut after 20 seconds, so the whole exit stays under 25 seconds (AC-807.3). The kill switch starts from the config (`killSwitch`) and from the saved file `kill-switch.json` of the work folder (see "Tracker poll, owner of web stories, kill switch and path checks"). `serve` writes a warning when it is on. The web page is the `web` option of `runServe` (see "Control API and the web page in `serve`").

**`run-once` (FR-809).** One tick with a poll accepts the new starts and starts the units that are due. Then `settled()` waits until no unit runs. The tick after each unit runs the next due unit, so all due units run in the order of the Team Lead. `--issue KEY` limits all ticks, also the ones after a unit, to one story (`Orchestrator.limitTo`). `--dry-run` prints one JSON line for each action, takes no lock, writes nothing and skips the retention. It is only for `run-once`: any other command with `--dry-run` stops with exit code 2. Exit 0 also when a story had a failed action. The failure is in the notifications and in `lead status`. When `findStarts` fails, the units that are due still run, then the command prints `run-once: the poll of the tracker failed: <message>` and exits with 1 (AC-809.5). `--list-due`, `--json` and `--fresh-work-dir` are described in the section "GitHub Actions mode". The idle path is one tick: a read of `requests/`, one `findStarts`, one `listActive`, no agent start and no clone.

**Setup mode (`serve --setup`, FR-815, `src/serve/setup.ts`).** A wrong Jira status map makes `check()` of a module fail, and then `serve` stops before the web page starts. With `--setup` the same steps run up to the module checks (config, start checks, lock, `create` and `check()`), but a failed `check()` (`ok: false` or an error) is printed as `warning: Module <id>: <message>` and the start goes on (`startModules` with `tolerateCheck`). A wrong config, a start problem, a module block that its schema refuses and a module whose `create` throws still give exit code 2. Without a `web` block, or when the `web-ui` module or the login method is not live, it prints "serve --setup needs the web page. Add a web block and the web-ui module" and gives exit code 2. Then `runSetup` starts the web page, prints "Setup mode: only the web page runs. No story is handled." and waits for SIGINT (exit 130) or SIGTERM (exit 0). There is no tick, poll, request file, retention, unit, gate or notification. The control API has `ControlOptions.setupMode`: `addIssue`, `act` and `setKillSwitch` are refused with a plain message and written to the audit log as `failed`, `status()` has `setupMode: true` and the failed module checks, and the reads and `settings` work. `--setup` with another command is exit code 2 with the usage line. Chosen details: a page that does not start gives exit code 1 and releases the lock. A stale lock is taken over without the crash record and the notification of `recordStaleLock`, because setup mode sends nothing.

**Request commands without a running process.** The command takes the lock, boots the orchestrator without `check()`, acts, and releases the lock. `check`, `resume` and `cancel` then run one pass like `run-once`. So `resume` waits until the units that it starts have ended. `start <file>` and `review <url>` only save a file in the inbox of the tracker. `start <key>` runs one pass. With a running process the same commands only write `requests/<time>-<random>.json` and print "Request saved, serve handles it at the next tick". The arguments are checked before a request is saved, so a wrong call is exit code 2 and writes nothing.

**`health` (AC-807.2).** It reads `<workDir>/heartbeat` and exits 0 when the heartbeat is not older than 3 poll intervals, but at least 300 seconds. A missing or broken file gives exit 1. A wrong config gives exit 2.

**Retention (FR-810).** `runRetention` deletes the story folder of a story that is `DONE` or `CANCELLED` and ended before `logs.retentionDays` (the time of the last history entry that goes to the final state), the files of `requests/done/` and `requests/failed/` (the time is in the file name, else the modification time), and the lines of `logs/process.jsonl` with an older `time`. A story without a record and a line without a time are kept. A line that a unit appends during the rewrite of the process log can be lost. A deleted story also takes `<workDir>/unpacked/<KEY>/` with it.

**Cleanup of finished stories (FR-816, `src/work/{story-scan,story-archive,cleanup,story-unpack,tar}.ts`).** For a `DONE` or `CANCELLED` story the cleanup deletes each `agent.log` and `pi-agent/` folder of the run folders. It puts all other files into `story-archive.tar.br` (tar with Brotli, quality 11). `story.md`, `logs/run-log.jsonl` and the archives stay. An archived file is deleted only after the archive was decompressed with the same SHA-256. A second archive is `story-archive-2.tar.br`, so no archive is overwritten. Links are deleted and never followed. A file with a `\` or a `:` in its path stays, because not every system can write it. The folders `stories/knowledge-<repository>/` are cleaned too, and they end at the newest modification time of their files. `serve` runs the cleanup after each tick and `run-once` at the end of its pass, at most 5 stories each time and never at the same time as a tick. A failed story waits 24 hours. `railhand cleanup [<key>]` cleans at once and ignores `cleanup.afterDays` and `cleanup.enabled`. `railhand cleanup unpack <key>` writes the files of all archives to `<workDir>/unpacked/<KEY>/`.

**Chosen details.**
- Logs go to the output only for `serve` and `run-once`. The other commands write the log file `logs/railhand.log` only, so their output stays clean.
- `--version` and `--all` are global flags of the parser (used by `best-practices update`). `--help` after a command prints the same help.
- SIGTERM during `run-once` gives exit code 1, because the work is not finished. SIGINT gives 130.
- `Orchestrator` got `tick({ only })`, `limitTo(key)` and `signal(kind, key)`. A `check` request sets a flag, so the tick that handles it polls the tracker.
- Not done: reload of the config value `killSwitch` while `serve` runs. The saved file `kill-switch.json` is read at the start of each tick.

### GitHub Actions mode (`src/serve/list-due.ts`, `src/cli/run-commands.ts`)

**`run-once --list-due [--json] [--issue KEY]` (AC-809.4).** It prints the keys of the stories that need a run and writes nothing. It takes no lock, so it also works while `serve` runs. The command boots the modules in dry mode (the executor prints instead of writing) and keeps the log off the output, so `--json` prints exactly one line with a JSON array, for example `["TASK-0002","TASK-0001"]`. Without `--json` it prints one key on each line, or `No story is due.`. Exit 0, or 1 when the tracker or the state cannot be read. `--json` without `--list-due` is exit 2.

How the list is made (`Orchestrator.listDue`, `dueStoryKeys`, `newStartKeys`):
- The tracked stories are read and decided like in a tick (`prepare` in dry mode, `snapshot` in peek mode). Then `decideLead` runs on a free queue (no running unit, `maxParallelRuns` unlimited). A story is listed when at least one of its units would start now. So stories that are done, blocked, held by a breaker, over the cost limit, or waiting for a later `due` time are not listed. The order is the order of FR-707: tier, story priority (1 first), part number, ready time. A unit that waited more than `teamLead.maxReadyHours` comes first.
- The new starts come from `findStarts` (read only, no `acceptStart`). Their keys follow the tracked stories. A key that is already in the list is not repeated. A start without a key is not listed, because the tracker gives the key at `acceptStart`.
- Signals of `resume` and `cancel` requests are in memory, so a new process has none. Answers and PR changes are found by `observe`, as in a tick.

**`--fresh-work-dir` (AC-809.3).** `run-once` makes a new folder `railhand-XXXXXX` under the temp folder (`os.tmpdir()`), uses it as `workDir` instead of the configured one, and deletes it after the run. It is also deleted after an error or a stop signal, and when the lock cannot be taken. A config error makes no folder. The configured `workDir` is not read and not changed. Because the folder is new, a login file in `<dataDir>` (for example the `oauth2-3lo` file) is not there. Use `api-token` or `oauth2-client-credentials` for such a run.

**Mode `github-actions` (AC-809.2).** The console notifier writes one `::notice title=<key>::<title> - <action>` line for each notification. Only modules that list the mode in their manifest start (the start checks).

### Debug GitHub Actions mode locally

A run in GitHub Actions starts with an empty work folder, uses clones instead of local checkouts and writes `::notice::` lines. You can do the same on your machine without a runner.

1. Run one story the way a job does:

   ```bash
   railhand run-once --mode github-actions --fresh-work-dir --issue PAY-123
   ```

   Leave out `--issue` to run everything that is due. The folder is new at each start and is deleted at the end, so nothing of the earlier runs is reused. Use the same secrets as a job: the variables named in the config (`RAILHAND_ATLASSIAN_EMAIL` and the others) must be set in your shell.
2. Look at what would happen, without any write:

   ```bash
   railhand run-once --mode github-actions --fresh-work-dir --dry-run
   railhand run-once --list-due --json
   ```

   `--dry-run` prints one JSON line for each action. `--list-due --json` prints the list that the first job of the workflow gives to the matrix job.
3. To run the whole workflow file, use [act](https://github.com/nektos/act). `act` cannot make the GitHub App token and does not know your repository secrets, so give it a secrets file and expect that the step with `actions/create-github-app-token` needs a real App or a skip:

   ```bash
   act workflow_dispatch -W packages/cli/examples/github-actions/railhand.yml --secret-file .secrets --input issue=PAY-123 -j run
   ```

   Use `act` to check the YAML and the order of the steps. Use the commands of step 1 to check the orchestrator itself.

### Control API and the web page in `serve` (`src/engine/control*.ts`, `src/serve/web.ts`)

**What it is.** `createControlApi(orch, options?)` makes the `ControlApi` of core-api (section 3.7) over an `Orchestrator`. `webHookOf({ config, adapters, orch, logger, moduleChecks })` makes the `WebHook` of `runServe`. `serveHandler` builds it after the start checks, the modules and the crash record, so `WebUi.start(control, auth)` runs once before the first tick and `WebUi.stop()` runs on SIGTERM or SIGINT after the units stopped (AC-813.2). No `web` block means no hook and no web server. A web page that cannot start (module or login method not live, or `WebUi.start` fails) is logged and `serve` goes on.

**Login method.** The `AuthProvider` is the live adapter whose ID is `web.auth` (`none` from `web-ui`, `oidc` from `auth-oidc`, `ldap` from `auth-ldap`). A missing `web.auth` means `none`.

| Method | Source |
|---|---|
| `listStories({ owner?, attention? })` | `StateStore.listActive()`. `owner` is compared with `record.owner` (a tracker user ID, the page sends `currentTrackerUser(user).id`). `attention` is true for `NEEDS_REFINEMENT`, `SPEC_REVIEW`, `HUMAN_REVIEW`, `REVIEWED`, `BLOCKED`, and for a story with a part in `BLOCKED` or `HUMAN_REVIEW`. The title and URL come from `IssueTracker.readIssue`, kept for 5 minutes. `specUrl` is `spec/links.json`. `queue` is the place of the first ready unit of the story. |
| `queue()` | The ready units that did not start in the last tick (`Orchestrator.waiting`), ordered by `orderReady`, with `tierReason`. It reads no port. |
| `listFailures`, `getFailure` | The failure records of `logs/process.jsonl` and the run log of each story folder (`readFailureRecords`). At most 200, newest first. `getFailure.logPath` is the run directory of the unit, or else the log file of the record. The filter `open` and `openFailures` of a story use one rule, see "Open records" below. |
| `status()` | Start time of the control API, uptime, last `process crash` record, kill switch, breakers (`BreakerBook`), the module checks that `serve` gave, the last poll of the tracker (`Orchestrator.lastPoll`). |
| `act(key, action, user)` | Checks the key (a story key or a sub-task key), writes the same request file as `railhand resume`, `cancel` or `check`, and calls `wake()`. The next tick handles it. |
| `addIssue(input, user)` | A key or an issue URL calls `Orchestrator.start(key)`. A pull request URL of a known code host calls `Orchestrator.review(url)`. A story file path calls `Orchestrator.start(path)` and only in local mode. |
| `setKillSwitch(on, user)` | `Orchestrator.setKillSwitch(on)`. On stops the running units at once. |
| `currentTrackerUser(user)` | `IssueTracker.findUserByEmail` of the e-mail of the logged-in user. The local user of `none` gets the account from `IssueTracker.currentUser` (`configuredTrackerUser`, AC-213.2). `user.email` of the config is the git author and is not used here. |

**Open records (AC-813.3).** A record of a `DONE` or `CANCELLED` story is never open. It stays in the list without the filter `open`. Else a record is open when it is `retrying` or `waiting`. It is also open when it is `blocked` and its part is blocked now, by a block after the last `resume` of the part. For a record without a part, the story or any part must be blocked, after the last `resume` of the story. The control API loads each story that has such a record by its key, because `listActive` has no `DONE` story.

**Audit (AC-813.1).** Each change writes one event `{ kind: 'audit', user, userName, tool: 'control-api', action, target, storyKey?, result }` to the run log of the story (`act` on a story or sub-task) or to `logs/process.jsonl` (`check`, `addIssue`, kill switch). `user` is `AuthUser.id`. The request file has the same user. A refused call (unknown key, wrong input) writes no request file, but it is audited with `result: 'failed'`. An error while the audit event is written is only logged and never hides the result of the call.

**Answers and errors.** Every text is masked again before it leaves (`Masker`). An error is an `OrchError` with a plain message that is masked, never a stack trace.

**Chosen details.**
- The control API does not check who may do what. The login method of the page decides who gets in. A person must review this before `web.auth: oidc` or `ldap` is used with `mode: service`, because the page can set the kill switch and cancel stories.
- `addIssue` does not set the owner from the logged-in user. The owner of the new story is the reporter of the issue in the tracker (the existing `start` path).
- A story file path is refused in service mode, because the file is read from the disk of the orchestrator.
- `listStories` shows only active stories (`listActive`), so a story that ended is not in the list.
- `lastPolls` holds one entry, the tracker. The code hosts are read during `observe` and have no own poll time.
- `Orchestrator` got two read only getters, `waiting` and `lastPoll`, for the control API.
- `serve` does not reload the `web` block. Change of the config needs a restart.

### Module settings host and Generate (`src/settings/`, FR-214, FR-215)

`webHookOf` collects the `settings` of the live modules when the config has a `web` block (`collectSettings`, `registry.ts`), and passes the host as `ControlOptions.settings`, so `ControlApi.settings` exists. A wrong section stops `serve` with exit code 2 and a message that names the module. The host (`host.ts`) keeps no state. `open`, `run` and `generate` call the provider with a limit of 25 seconds of the `Clock` (`call.ts`), check the view with `parseSettingsView`, mask every text, and `run` and `generate` write an audit event with `tool: settings` to `logs/process.jsonl` (`audit.ts`). `generate` changes the text of the config file in memory with the `yaml` Document API (`generate.ts`), checks it with `PreparedStart.recheck` (the same `loadConfig` input as the start, with the new text in place of the file), and gives one block for each change with the placement, the instruction and the warnings (`target.ts`). It writes no file. `save` (FR-216, `save.ts`) runs the same steps and then writes the new text, but only when the mode is `local`, the config file exists, is a regular file and not a link, the process may write it, and no variable sets a changed path. `open` gives `target.fileHash` (SHA-256 of the file), and `save` reads the file again right before the write and gives `conflict` when the hash differs. The write uses `atomicWrite` with the file mode of the old file, so comments and keys outside the changed blocks stay (a comment inside a replaced block is lost). A failed write gives `write-failed` and the old file stays. The result says "Restart railhand to use it", because the running process keeps its old config. `run`, `generate` and `save` each write one audit event, and the event has no value.

Chosen details: `collectSettings(live)` has no `registry` argument, because the manifest of each live module has what it needs. For a placement `add-under` the YAML of the block starts below the parent key (the lines of the parent keys are dropped), as the instruction table of the spec says, and other placements have the full nesting. A change without a value for a path that only a preset has gives a block with `action: remove`, an empty YAML, an instruction "There is nothing to remove in <file>" and the preset warning. `sourceOf` of a map without an own source gives the source of its first key. Masking covers the YAML of a block too, so an e-mail address in a generated value is shown masked.

### Limits per system

**Platform helpers.**

| Topic | macOS and Linux | Windows |
|---|---|---|
| Program lookup | `PATH` of the env that the caller gives, then `PATH` of this process | the same, with `PATHEXT`. A bare name without extension never matches, so `npm` finds `npm.cmd` |
| `.cmd` and `.bat` | started directly | run as `cmd.exe /d /s /c "<line>"` with `windowsVerbatimArguments`. Each argument is quoted and each `cmd.exe` special character gets `^` (same method as the `cross-spawn` package). The code is tested on every system with `buildSpawnPlan`. The real run (TC-815) is tested on Windows only |
| Stop a process tree | the child is a group leader (`detached: true`). `killTree` sends `SIGTERM` to the group, and `SIGKILL` after 2 s | `taskkill /T /F /PID <pid>` (full path in `System32`) |
| `atomicWrite` | temp file in the same folder, `fsync`, `rename` | the same, plus up to 5 retries of `rename` on `EPERM` or `EBUSY` (50, 100, 200, 400, 800 ms) |
| Keychain | `security find-generic-password -w -s <entry>` (macOS), `secret-tool lookup service <entry>` (Linux) | not supported, `assertKeychainSupported` fails the start with "keychain not supported on Windows, use an environment variable" |
| Checkout removal | `fs.rm` | `fs.rm` with 5 retries (read-only git files and virus scanners) |
| Home folder `~` | the shell replaces it in most cases, and `expandHome` does it for the rest | PowerShell and `cmd` do not replace it, so `expandHome` does it (AC-806.5) |
| Temp folder | `os.tmpdir()` | `os.tmpdir()`. No code opens `/tmp` (TC-862) |
| `git` and `gh` wrappers | shell scripts | `.cmd` files for `cmd` and PowerShell, shell scripts for Git Bash, and `BASH_ENV` (AC-606.3) |
| Clones for an agent | `core.autocrlf=false`, `core.longpaths=true` (AC-803.11) | the same. Without them the system config of Git for Windows writes CRLF |

**Plugins.** `plugin add` needs `tar` and `npm`. macOS and Linux have `tar`. Windows has it from Windows 10 version 1803 and Windows Server 2019. On an older Windows run `plugin add` in Git Bash, which has its own `tar`. A tarball is unpacked with `tar -xzf` in its own folder, so a GNU `tar` never sees a drive letter. When `tar` is missing or fails, the command prints a warning that the plugin is not installed and exits with code 1. No other command needs `tar`, because the cleanup writes its archives itself. A package with runtime dependencies needs `npm-shrinkwrap.json`, else the command exits with code 2. `keychain` keys do not work on Windows.

### Troubleshooting

- "Another railhand process (PID n) holds the work folder lock": stop that process. When it is gone, the next start removes the lock by itself and records a process crash.
- A request stays in `requests/`: `serve` is not running, or it has not reached its next tick. Failed requests are in `requests/failed/` with the reason.
- "Checkout kept": the checkout has uncommitted files or commits that are not on the remote. Push or discard them, then the next release removes the folder.
- `Cannot start <program>: not found on PATH`: the env that was given to `exec` has no `PATH` entry with that program.
- `[step 4] limits.maxFixRound: unknown key ... (file:/path/config.yaml)`: a typo. The text names the key path and the file or variable that set it.
- `[step 9] markdown: unknown key markdown`: the module that owns the block is not installed. Install it with `railhand plugin add`.
- `uses zod 3.x, but core-api uses zod 4.x`: rebuild the plugin with the same `zod` major version as the core.
- `[step 3] RAILHAND__LIMITS__NOPE: No config key matches this variable`: the variable has the prefix but no key.


## Reference: platform, logs, notifications and agent runs

### Platform, logs, work folder and module context (`src/platform/`, `src/log/`, `src/work/`)

**Exports.** `exec`, `killTree`, `resolveExecutable`, `buildSpawnPlan`, `atomicWrite`, `readText`, `expandPath`, `runGit`, `createModuleContext`, `createSecrets`, `createHttp`, `createLogger`, `Masker`, `mask`, `RunLog`, `readRunLog`, `workPaths`, `ensureWorkDir`, `ensureStoryDir`, `acquireLock`, `inspectLock`, `writeRequest`, `drainRequests`, `watchRequests`, `dispatchCommand`, `classifyCommand`, `KeyedMutex`, `createCheckout`, `releaseCheckout`. They are all exported from the package index.

**Chosen details.**

- `exec` has `exitCode` -1 when the process had no exit code (it was stopped by a signal) and when the signal was already aborted (nothing starts then). A program that cannot start rejects with an `OrchError` of kind `permanent`. `exec` also stops the process tree when the program writes nothing to stdout and stderr for `stallMs` (the result has `stalled: true`), and `onLine` gets each complete output line. A missing `env` option means an empty env (the helper never copies `process.env`). Only the program lookup falls back to `PATH` of this process.
- `killTree` refuses a process ID below 2, because `process.kill(-1)` would signal every process of the user.
- `runGit` (in `src/platform/git.ts`) is the helper for the orchestrator's own `git` calls. Its env is a short allowlist of this process env (`PATH`, home folder, temp folders, `SSH_AUTH_SOCK`, `LANG`) plus `GIT_TERMINAL_PROMPT=0` and the variables that the caller gives (`CodeHost.gitAuthEnv`).
- `secrets.get('NAME')` reads the environment variable. `secrets.get('keychain:entry')` reads the keychain. A plain name never reads the keychain, so no keychain prompt appears by surprise. Every value that is read is registered in the shared `Masker`, so each logger hides it from then on. Secrets shorter than 4 characters are not masked.
- Masking replaces `Bearer <value>` and `Basic <value>` (case sensitive). This also changes normal text such as "Basic authentication", which is safer than a leak.
- `createLogger` writes the file line with a synchronous append, so a crash cannot lose a line. A child logger (`logger.child(fields)`) adds fields. The module logger has the field `module`.
- `ctx.http` retries a `transient` error 3 times. `init.retries` changes the number, and `0` means no retry (for a POST that is not idempotent). A `retryAfterMs` of more than 60 s (for example a rate limit with a reset in 40 minutes) is not waited for in the call. The error is thrown at once with the full `retryAfterMs`, so a tick is not blocked and the Team Lead waits (AC-702.1). It also treats a network error and a timeout as `transient`. The URL in an error message has no query string. An abort by the caller is never retried.
- The lock file is JSON `{ schemaVersion, pid, startedAt, heartbeatAt }`. `acquireLock` returns `{ heldBy }` or a `Lock` with `heartbeat()`, `release()` and `staleFrom` (the content of an old lock of a dead process, for the process crash record of FR-706). `heartbeat()` also writes `<workDir>/heartbeat`. A broken lock file counts as stale.
- A request file is `{ schemaVersion: 1, command, args, user, time }` named `<yyyyMMddTHHmmss.mmmZ>-<8 hex>.json` (no colons, so it is valid on Windows). `done/` files hold `{ request, result, handledAt }`. `failed/` files hold `{ raw, reason, failedAt }`. A file whose name is already in `done/` is only removed, so a crash never runs a request twice.
- `dispatchCommand` is the one place for the rules of AC-802.3 and AC-802.4. The CLI calls it with the command words (for example `knowledge refresh`). Commands `serve` and `run-once` call `acquireLock` themselves.
- `ensureStoryDir(workDir, key, { known })` makes the folder. With `known: true` and a missing folder it writes the `rebuilt` event as the first line of the new run log and returns `'rebuilt'`. The caller (the tick) writes `story.md` and the other files from the tracker.
- `createModuleContext` gives each module `isOrchError` (so a module needs no run-time import of `core-api`) and `fs.writeFileAtomic(path, data, { mode? })`, which calls `atomicWrite`.
- `ctx.exec` of a module gives the program the variables of `FIXED_ENV_NAMES` (`PATH`, `HOME` and so on) when the module passes no `env` (AC-812.4). A program that starts with `#!/usr/bin/env node`, like the npm install of `copilot`, needs `PATH`. A module that passes its own `env` gets exactly that `env`.
- Names that become folder names (story key, sub-task key, module ID, repository name) must match `^[A-Za-z0-9][A-Za-z0-9._-]*$` without `..` (`safeSegment`).
- `createCheckout` clones into a temp folder and renames it, then sets `origin` to the real URL without credentials (`stripCredentials`). Use `baseBranch` so a local repository on a feature branch still gives the default branch. `releaseCheckout` keeps the folder when `git status --porcelain` has output or `git rev-list --count HEAD --not --remotes=origin` is not 0.
- `KeyedMutex` is the in-process lock per repository of AC-802.6. Its tests have no test case ID of their own.

### Notifications (`src/notify/`)

- **Config.** `notify.console.terminalSignals` (default `true`) turns BEL and OSC 9 on or off. `console` is always on and is not listed in `modules.notifiers`.
- **Exports.** `createConsoleNotifier({ mode, logger, stdout?, env?, terminalSignals?, mask? })` and `createNotifyDispatcher({ console, others, logger })`. The dispatcher is a `Notifier` with the ID `dispatch`. It calls `console` first and then each other notifier in config order, one after the other. A notifier that rejects or throws gives the log warning `Notifier failed` with `notifier`, `kind` and `error`, and the other notifiers still run (AC-1601.4).
- **Modes.** `local`: the three-line block on stdout, then BEL on a TTY, and OSC 9 (`ESC ] 9 ; <title> BEL`) only when `TERM_PROGRAM` is `iTerm.app`, `WezTerm` or `ghostty` (D-15). `github-actions`: one `::notice title=<key>::<title> - <action>` line, escaped for the workflow command syntax. `service`: no stdout text and no signals.
- **Log.** In every mode `console` writes one `info` log line `ACTION NEEDED` with the fields `kind`, `storyKey`, `projectKey`, `title`, `action`, `where` and `report`. The logger of the core writes JSON lines (FR-804.1), so this is the JSON log line of AC-1601.3. The Team Lead report of `blocked` is only in this log line, the console block always has three lines.
- **Key.** `<key>` is the story key, else the project key, else the kind.
- **Safety.** Control characters in title, action and path become spaces, so a notification cannot send its own terminal sequences. The optional `mask` function (the masking helper of FR-804) is applied to everything written to stdout.

### Agent runs, prompts, roles, skills and sandbox (`src/runs/`, `src/prompts/`)

**Exports** (from the package index). Runs: `UnitRunner`, `resultAs`, `formatUnitId`, `runDirOf`, `toolProfileOf`, `limitsFor`, `startWatchdog`. Sandbox: `buildAgentEnv`, `prependPath`, `snapshotEnv`, `isSecretName`, `writeWrappers`, `findRealGit`, `makeWrapperDir`, `snapshotRun`, `checkReadOnly`. Prompts: `FilePromptStore`, `registrySources`, `checkPrompts`, `CORE_PROMPT_IDS`, `render`, `renderPromptDocument`, `resolveRole`, `syncSkills`, `gitleaksScan`, `copyRunSkills`. Types: `UnitInput`, `UnitResult`, `UnitSuccess`, `UnitFailure`, `UnitRunnerDeps`, `PromptNeeds`, `EnvAllow`.

**How a caller uses it.**

```ts
const sources = registrySources(registry, { prompts: config.prompts, skills: config.skills });
const store = await FilePromptStore.load(sources);
const errors = [...checkPrompts(store, { promptIds: CORE_PROMPT_IDS, coreApi: CORE_API_MAJOR, roles: config.roles, packs, reviewChecks: registry.reviewChecks }, outputSchemas)];
const skills = await syncSkills({ workDir, store, names: neededSkillNames, scan: gitleaksScan(baseEnv) });
const runner = new UnitRunner(agent, store, { clock, logger, masker, config, workDir, baseEnv: snapshotEnv(process.env), envAllow: { modelCredentials: [authEnvName] } });
const result = await runner.run({ storyKey, partNumber, promptId: 'implement-part', round: 1, variables, contextFiles, baseDir: storyOrSubTaskDir, checkout });
if (result.ok) { const out = resultAs(result, 'agent-result'); } else { /* result.error.kind is 'agent', result.outcome says why */ }
```

**Run directory** `<baseDir>/logs/agents/<unit id with : as ->/` has `prompt.md`, `context/`, `output-schema.json`, the skills (in `capabilities.skills.dir`, or `skills/`), `agent.log` and `result.json`. `baseDir` is the story folder, or the sub-task folder for a part. The unit ID is `<story key>[-<NN>]:<prompt id>:<round>`.

**Chosen details.**
- **Constructor.** `new UnitRunner(agent, store, deps)`. The spec seam is `(agent, store, fs, clock)`. The file system is real, so `deps` holds the clock and the other services. `store` is the `PromptStore` port. `FilePromptStore` also has the start check helpers.
- **Result of a unit.** `run` returns `{ ok: true, result, outputSchema, runDir, sessionId?, costUsd, repaired, runs }` (`sessionId` is for the log only) or `{ ok: false, error, outcome, runDir, costUsd, runs }`. The error kind is always `agent`. `outcome` is `stalled`, `timeout`, `crashed`, `failed`, `waiting-for-input`, `missing-result`, `invalid-result` or `read-only-violation`. It rejects only for a caller mistake (unknown prompt, a variable without a value, a bad context file name, a checkout with uncommitted changes in a read-only run, no `git` on `PATH`). When a repair run was needed, `runDir` is the folder of the repair run, because it holds the valid `result.json`. The invalid first file is kept as `result.invalid.json` in the first folder.
- **Repair.** Only an invalid `result.json` (bad JSON or schema errors) starts one `repair-result` run. A caller can also pass `UnitInput.checkResult`, a function that lists problems of a result that passed the schema. A problem starts the same one repair run, with the lines as the validation errors, and the check runs again on the repaired result (AC-601.3, TC-636). The knowledge step uses this for `analyze-repository` (AC-503.3, D-96). A missing file is an immediate failure (TC-602). A run that did not complete (`stalled`, `crashed` and so on) gets no repair. The repair prompt gets the variables `result` and `validationErrors` (two additions to the known variables of section 3.3). It runs with the role, schema and tool profile of the failed run, so the pack file `repair-result.md` should use `role: inherit` and any known `outputSchema` (the engine replaces both).
- **No session reuse.** No run continues a session. Each run starts a new session, also a fix round and a retry, because a long session grows its context, the CLI shortens it and an important fact can get lost. The session ID of a run goes to the run log and to the outcome file, so a person can open it in the CLI. A retry gets what it needs from its own prompt and the variable `leadHint`. When the run before of `implement-part`, `fix-gate` or `fix-findings` ended `stalled`, `timeout` or `crashed`, the engine also gives the variable `previousRun` (AC-602.4, `src/actions/previous-run.ts`). It has the status, `git status --short --untracked-files=all` and `git diff --stat HEAD` of the checkout, each cut at 40 lines, and no log. The renderer shows it as the section "Earlier run of this unit" of `prompt.md`, and the three prompts say what to do with it. A run that ended in another way gives no note.
- **Limits.** `agent.*` for all prompts, `teamLead.maxTurns` and `teamLead.maxCostUsd` for `lead-triage`. `UnitInput.limits` can change one unit. The watchdog uses the injected clock. Each output line (`onOutput`) restarts the stall time, and the stall time does not count while a tool of the agent runs (`onToolState`). On a limit it aborts the signal of the run, the agent module stops the process tree (FR-805), and the status is `stalled` or `timeout` whatever the module returns. When the module does not end within 10 s (`graceMs`) after the abort, the run counts as stopped.
- **Local model (FR-608, D-92, D-93).** While the config has `localModel`, every run gets the target and the model of its role (`AgentRunInput.localModel` and `model`), also the runs of the gates, the knowledge step, the advisor and the repair step. The sandbox drops the cloud credentials (the variable of the `authEnv` of the agent module, `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN`) and passes only the variable of `localModel.apiKeyEnv` as the model credential. When the run env has a proxy variable, `NO_PROXY` and `no_proxy` get the host of the server (`withLocalNoProxy`, TC-631). The cost check gives `ok`, no cost is added to the story, and no `budget-not-verified` note is written. The `agent-run` event has `model` and `localModel` (`provider` and `baseUrl`, no key). The probe runs once per process, in `doctor`, `serve`, `run-once` (not with `--dry-run` or `--list-due`), `knowledge refresh` and `best-practices update`.
- **Tool profile** comes from a table of prompt IDs in `src/runs/profiles.ts` (section 3.2). A prompt ID that the core does not know (for example the prompt of a plugin review check) is `read-only`.
- **Sandbox env.** `buildAgentEnv(base, allow)` keeps the fixed names, the profile env without secret looking names, and the named credentials (`buildCredentials`, `modelCredentials`). Names with the prefix `RAILHAND_` are never kept, not even as a credential. The profile env can not set a fixed name such as `PATH`. On Windows names are compared without case. The caller gives `baseEnv` (a copy of `process.env`) and the name of the model credential, for example `claudeCode.authEnv`. Nothing in `src/runs/` reads `process.env`.
- **Wrappers.** `<workDir>/sandbox-bin/` has `git` and `gh` (on Windows also `git.cmd`, `gh.cmd` and `bash-env.sh`). It is first on the `PATH` of each run. Git Bash starts the scripts without an extension, and its launcher puts the folders of Git first on `PATH`, so `BASH_ENV` puts the wrapper folder first again. The `git` wrapper skips global options (`-C <dir>`, `-c <k=v>`, `--git-dir <dir>`, `--work-tree <dir>`, `--namespace`, `--super-prefix`, `--config-env`) and the options that start with `-`, and blocks the first word `commit` or `push` with exit 1 and "blocked by railhand". The real `git` path is written into the script, found on the `PATH` of `baseEnv`. The `.cmd` text can only be run on Windows, so only its text is tested on other systems (TC-618 and TC-642 run for real on macOS and Linux, and on the Windows CI job). An absolute path to `git` is not blocked (D-29).
- **Read-only guard.** `snapshotRun` is taken after the run directory is written and before the agent starts. It refuses a checkout with uncommitted changes (a read-only run must start clean, so the revert can never delete work of the story). `checkReadOnly` runs after the agent, also after a stalled run, and fails the run when the checkout changed (status, new commit, other branch) or the run directory has a new file other than `result.json`, `claude-settings.json`, `*.log` and `*.jsonl`. The revert is `git reset --hard <old commit>` and `git clean -fd` (after `git checkout -f <old branch>` when the branch changed). This also removes staged changes, which `git checkout -- .` would keep. New files and folders in the run directory are deleted. The caller must commit the work of a part before a review run.
- **Run log.** One `agent-run` event at the start of each run (`storyKey`, `unit`, `promptId`, `promptVersion`, `pack`, `packVersion`, `sha256`, `role`, `skills[]` with `name` and `sha256`, `toolProfile`, `model?`, `effort?`, `configHash`) and one `agent-run-end` event (`status`, `sessionId?`, `costUsd?`, `turns?`, `inputTokens?`, `outputTokens?`, `cacheReadTokens?`, `cacheWriteTokens?`, `durationMs`, `resultValid`, `readOnlyViolations`). `durationMs` is the wall time of the run by the clock of the engine, so a sleep of the computer counts in it. The log is `stories/<key>/logs/run-log.jsonl` unless `deps.runLog` is given. `agent.log` is masked with the shared `Masker` after the run (files over 20 MB are not rewritten).
- **prompt.md** has the sections Role (charter), Task (body), Untrusted input, Extra context, Hint from the Team Lead, Files of this run (absolute paths of the run directory, `result.json`, `output-schema.json` and the context files) and Skills. The untrusted-input notice is one short sentence in `src/prompts/render.ts` (a safety net, the pack prompts say it too). `Extra context` is the config key `extraContext` plus the variable of the unit. A section for `extraContext` or `leadHint` is left out when the prompt body already uses `{{extraContext}}` or `{{leadHint}}`. The values of `leadHint` and `extraContext` default to an empty text, every other variable of the prompt needs a value.
- **Prompt store.** `FilePromptStore.load(sources)` reads all prompts, roles and skills once, so `get`, `role` and `skill` are synchronous (the port needs that). A bad file is kept in `store.problems` and `checkPrompts` reports it. A prompt file is found in `prompts/<id>.md` or `prompts/<group>/<id>.md` (one folder level, as the registry scans). Two files with the same ID in one root folder are a duplicate error that names the paths. Different roots are the business of `replaces` (AC-210.3).
- **Role files** are strict (`id`, `title`, `description`, `skills`, `model`, `effort`). `model` and `effort` may be missing. The ID must equal the file name. `roles.<id>.skills` of the config are added.
- **Model and effort of a role (D-63).** Each of them is the first value that is not empty of `roles.<id>.<key>` in the config, the role file and `agent.<key>` (`resolveRole(role, override, defaults)`). The word `default` ends the search and passes nothing, so the agent module uses its own value. A role can use it to switch off a default of the `agent` block, for example for a model that has no effort setting. The effort is a text that only the agent module knows. The agent module lists its levels in `capabilities.effortLevels`, and the run passes `effort` only to a module that has levels. `checkEffort` (run by `bootPrompts` at the start) refuses an unknown level, and the effort of a role for a module without levels. `agent.effort` is only a default, so such a module ignores it. The context size is part of the text of `model`, for example `sonnet[1m]`.
```yaml
agent:
  model: claude-sonnet-5-5[1m]
  effort: high                  # for all roles
roles:
  developer:
    effort: xhigh               # only this role
  team-lead:
    model: haiku
    effort: default             # pass no effort for this role
```
- **Start checks.** `checkPrompts` checks duplicates, bad files, missing needed prompts, unknown output schemas, unknown roles and skills, variables (`{{x}}` not in the list, and listed names that the code does not give), the four review pairs, plugin review checks with the role `developer`, packs with another `coreApi` and unknown keys of `roles.*`. `CORE_PROMPT_IDS` lists the 21 IDs of the core. The caller adds the prompt IDs that loaded modules need.
- **Skills.** `syncSkills` checks the skills that roles, prompts and config name: `name` and `description` in the front matter, name equal to the folder, at most 500 lines and a clean `gitleaks dir`. The copy is `<workDir>/skills/<name>/` and `skills.json` has `{ schemaVersion: 1, skills: { <name>: { source, version, sha256 } } }`. A skill is copied again only when its folder hash changed or its copy was changed. `gitleaksScan(env)` runs `gitleaks dir <folder> --exit-code 3 --report-format json --report-path <tmp> --no-banner` (D-14). Tests use a fake `gitleaks` script, a real run needs gitleaks 8.19 or newer. A run copies the skills of its role and prompt from `<workDir>/skills/` (or from the pack when that copy is missing). The `scripts/` folder is copied only for `edit-build` runs, and `prompt.md` says that scripts can not run in other runs.
- **Plugin review checks** (FR-607, TC-620) are described in "Review requests and plugin review checks". The role check of AC-604.2 is done in `checkPrompts`.

### Git in a checkout that an agent wrote

**Chosen details.**

- **Why.** An agent with `Bash` can write `.git/hooks/*` and `.git/config` in its checkout. A plain `git add`, `commit`, `push`, `status` or `reset` of the orchestrator would then run that code, with the push token of `CodeHost.gitAuthEnv` in the environment.
- **One helper.** `safeGit(args, options)` in `src/platform/safe-git.ts` has the signature of `runGit`. Every `git` call that touches a checkout or a clone that an agent could write uses it: `actions/git.ts` (and so `delivery-actions.ts`), `actions/review-checkout.ts`, `knowledge/source-git.ts`, `work/checkouts.ts`, `repos/clones.ts`, `runs/guard.ts`, `gates/diff.ts`, `gates/format-changes.ts` and the diff of `commands/best-practices.ts`. `repos/locator.ts` works in the repositories of the developer and still uses `runGit`.
- **What it turns off.** With `-c` values (they win over `.git/config`): `core.hooksPath` (the null device, so `.git/hooks` is ignored and not deleted), `core.longpaths=true` (Windows), `core.fsmonitor=false`, `core.sshCommand=ssh`, an empty `credential.helper`, `core.askPass`, `core.pager=cat`, `core.editor=true`, `sequence.editor=true`, `protocol.ext.allow=never`, `protocol.git.allow=never`, `submodule.recurse=false`. With env: `GIT_CONFIG_NOSYSTEM=1`, `GIT_ATTR_NOSYSTEM=1`, `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=true`, `GIT_PAGER=cat`. The caller cannot weaken these.
- **System config.** `GIT_CONFIG_NOSYSTEM=1` also hides the TLS settings that the installer of Git for Windows writes. So `safeGit` gives `http.sslBackend` and `http.sslCAInfo` of the system config to the call again, unless the global config has its own value (AC-606.8). Other system settings, for example a Git LFS filter that is only in the system config, stay hidden.
- **Keys with a free name.** Before each call, `safeGit` reads the config (`git config --list --show-scope`) and overrides the keys of the local and worktree config that can run a program: `filter.<n>.clean|smudge|process` (empty, and `required=false`), `diff.<n>.textconv` (`cat`) and `command`, `merge.<n>.driver`, `credential.*.helper`, `pager.<cmd>`, `core.alternateRefsCommand`, `gpg.*program`, `gpg.ssh.defaultKeyCommand`, `trailer.<n>.cmd`. The config of the developer (global scope) is kept, so a global Git LFS setup still works.
- **Flags.** `diff`, `log` and `show` get `--no-ext-diff --no-textconv`. `fetch`, `pull`, `clone` and `ls-remote` get `--upload-pack=git-upload-pack`, and `push` gets `--receive-pack=git-receive-pack`, because `remote.<name>.uploadpack` in `.git/config` wins over a `-c` value.
- **Errors.** `safeGit` renames the first word of the error text back to the real subcommand (`git push failed ...`).
- **Tests.** `test/actions/safe-git-hooks.test.ts`, `test/runs/guard-hostile-checkout.test.ts` and `test/knowledge/source-git-safety.test.ts` build a checkout with hooks, `core.fsmonitor`, `core.sshCommand`, filters, drivers and attributes, and assert that no marker file is created. A control test shows that plain `git` does create them.
- **Residual risk (D-29).** Not closed by this fix: (1) AC-606.1 keeps the real `HOME`, so an agent can write `~/.gitconfig`, `~/.ssh/config` or read `~/.git-credentials`, `~/.netrc`, `~/.npmrc` and `~/.config/gh/hosts.yml`. Local mode needs the login of the developer, so the home folder is not changed. The global scope of the developer config is still read by `safeGit`. (2) An agent can set `remote.origin.url` or `url.<base>.insteadOf` to another server, so the auth header of the next push goes there. (3) `core.worktree` and `.git` redirects are not checked. (4) The agent can call the real `git` by its absolute path (D-29). (5) On Windows the wrappers are tested with Git Bash, `cmd` and PowerShell (TC-642), but not with a real agent CLI.
- **Symlinks and FIFOs.** `KnowledgeGit.listFiles` reads `git ls-tree -r -z` and keeps only regular blobs (modes 100644 and 100755), so symlinks and submodules are not inputs. `readFile` and the context files of the analysis (`knowledge/context-files.ts`) use `lstat` and a real path check (`src/platform/regular-file.ts`): a symlink, a FIFO, a device or a path that leaves the clone is refused or skipped, and nothing is opened. `writeContextFiles` (`runs/run-dir.ts`) refuses a `from` that is a symlink or another special file, and copies a folder without symlinks and special files.
- **Git wrapper (AC-606.3).** The wrapper now also refuses `-c`, `--config-env` and `--exec-path` and any global option that it does not know, drops `GIT_CONFIG_COUNT` and `GIT_CONFIG_PARAMETERS` from the environment, and runs the real `git` with an empty `alias.<command>` for the first word that is not an option, so `git -c alias.ci=commit ci` and an alias in `.git/config` do not commit. A word that cannot be an alias (not letters, digits and `-`) passes unchanged. A built-in command is not affected. Not blocked: `-C` to another folder, and other commands that make commits (`merge`, `cherry-pick`, `revert`, `am`, `rebase`, `commit-tree`). Decision for the owner: block those too, or accept them as the spec says (D-29).


## Reference: workflow, Team Lead and review requests

### Workflow part 1: `decide`, executor and services (`src/workflow/`, `src/actions/`, `src/engine/services.ts`)

**Exports.** `decide`, `decideStart`, `deriveStoryState`, `addWorkingDays`, `workflowConfig`, `ActionExecutor`, `readOutcomes`, `pendingOutcomes`, `highestRounds`, `readSpec`, `readSpecLinks`, `openRound`, `postedRounds`, and the types `Action`, `Observation`, `Outcome`, `WorkflowConfig`, `ExecutorPorts`, `ExecutorServices` and the four service interfaces.

**How the pieces fit.** A tick is `observe`, then `decide(record, obs, cfg, now)`, then `executor.execute(actions)`. `decide` is pure. It says what to do next. The executor does it, saves the record, and writes the run log. A new start request has no record yet, so `decideStart(startObservation, cfg)` handles it.

```ts
const executor = new ActionExecutor({ tracker, docs, notifier }, { units: unitRunner, gates, knowledge, failures }, stateStore, (key) => new RunLog(paths.runLog(key), { clock, masker }), clock, { workDir, dryRun });
const actions = decide(record, obs, workflowConfig(config), clock.now());
await executor.execute(actions);
```

**Outcomes are the link between two ticks.** A unit, a gate run and a knowledge step can take minutes, so their result is not an action result. The executor saves each one as `<story folder>/outcomes/<seq>-<id>.json` (`UnitDone`, `GatesDone`, `KnowledgeDone` or `StepFailed`). `observe` reads them with `readOutcomes(storyDir)`, takes the ones that are not used with `pendingOutcomes(all, record)`, and the highest round of each prompt with `highestRounds(all)`. An outcome is used when its ID is in `record.handled.commentIds`. A `set-state` or `update-record` action adds the IDs in the same save as its change (field `handle`), so a crash can never use an outcome without the change, or the change without the outcome. The outcome ID of a unit is the unit ID. Gates use `<key>:gate-1:<round>` and the knowledge step `<key>:knowledge:<round>`.

**What `observe` gives.** `Observation` has the pending `outcomes` (oldest first), `rounds`, `signals`, `issue` (text, final status, reporter, assignee), `answers` of the open round (`tracker.readAnswers(key, openRound(record).number)`), `roundQuestions` (file `rounds/<kind>-<n>.json` that `post-questions` writes), `review` (`docs.readReview`, only in `SPEC_REVIEW`), `decisionsText` (file `decisions.md` of the story folder) and `spec` (`readSpec(storyDir)`). `test/actions/harness.ts` has a small version of `observe` for tests.

**Actions of the spec flow** (one entry each in the table `HANDLERS` of `ActionExecutor`): `accept-start`, `set-state`, `update-record`, `run-unit`, `prepare-knowledge`, `run-gates`, `post-questions`, `post-message`, `publish-spec`, `start-new-review`, `upsert-subtasks`, `notify`, `report-failure`, `schedule`, `record-decisions`, `write-spec-files`, `write-requirements`, `log`. A write action has an `idempotencyKey`. The state flow of these actions is `ANALYZING`, `NEEDS_REFINEMENT`, `SPEC_DRAFTING`, `SPEC_REVIEW`, and from the approval on `PLANNING`.

**Round markers and counters.** A posted round has the marker `railhand:<key>:round-<n>` (questions) or `railhand:<key>:approval-<n>` (profile approval). Both share one number sequence. The marker goes into `handled.commentIds` with the `set-state NEEDS_REFINEMENT` of the round, and a new question round marker also adds one to `counters.refinementRounds` (so a repeated save never counts twice, approval rounds never count). The open round is the highest posted round that has no `<marker>:answered` entry (`openRound(record)`). The reminder is a `due` entry `<key>:reminder:<n>` that `decide` schedules with `addWorkingDays`. The sent reminder and every other notification is found by its key in `handled.commentIds`.

**Chosen details.**
- **Spec review loop.** On `changes-requested` the story stays in `SPEC_REVIEW` (AC-306.3 "stay in the review loop"), not in `SPEC_DRAFTING` as the first diagram shows. `decide` runs `fix-spec` with the comments (variable `findings`), then Gate 1, then `publish-spec`, `start-new-review` and a new `spec-review` notification. The decision of the docs store stays `changes-requested` until `startNewReview`, so a crash anywhere in the loop continues at the same step. This fix is not limited by `limits.maxFixRounds`, only the Gate 1 fixes are (counter `specFixRounds`, set to 0 by each publish).
- **Fix loop of Gate 1.** `limits.maxFixRounds` is the number of `fix-spec` runs. The next failed Gate 1 after the last allowed run gives `BLOCKED`. The counter goes up when the unit has ended (`increments: 'specFixRounds'`).
- **Failures.** A unit, gate or knowledge step that fails is given to `FailureSink` by the executor, once, and its outcome stays pending. `decide` returns no action while a failed outcome is pending, so only the Team Lead starts the unit again: it adds the outcome ID to `handled.commentIds` (action `update-record` with `handle`), then `decide` runs the unit with the next round. A gate with the status `ERROR` is a failure of kind `transient` (AC-401.3). An error that an action throws gets the kind of its `OrchError` (else `unknown`), stops the later actions of the same story and lets other stories go on.
- **Blocking.** `block()` returns a `blocked` notification first and then `set-state BLOCKED` with `stateBefore` set to the state before and all pending outcomes marked as used, so `resume` starts the step again.
- **Knowledge step.** `ANALYZING` and `SPEC_DRAFTING` run `prepare-knowledge` first when the record has a repository and no `<key>:knowledge-ready` marker. The service interface `KnowledgeStep` has `prepare(repository, story)` and `answer(repository, story, answers, user)`. `KnowledgeService` has both, with its own `RepoRef` and `StoryRef`, so `KnowledgeAdapter` is the small adapter. The user of the answer is the owner of the story. The workflow replaces the round number and the marker of a `needs-approval` round (AC-303.5). A story without a repository runs the analysis first and gets its repository from `targetRepository`. `WorkflowConfig.resolveRepository` converts the record value or `targetRepository` to `host:owner/name` (AC-814.2), so an unambiguous catalog short form works and no question is needed. When Gate 0 passes and no repository is resolved, one question asks for it. An answer to `Q-REPOSITORY` is converted once with the same function and saved by the same `set-state` that returns the story to `ANALYZING` (AC-814.4). The exact answer stays in `decisions.md`. An empty, invalid or ambiguous answer changes no record, so the next analysis asks again and the round limit still applies.
- **Service interfaces.** They are in `src/engine/services.ts` with the names `UnitService`, `GateService`, `KnowledgeStep`, `FailureSink`, `GateRequest`, `GateReport`, `StepFailure`, so they do not collide with the classes of the gates, the knowledge step and the Team Lead in the package index. `GateRequest` is the union of `SpecGateRequest` (Gate 1) and `CodeGateRequest` (the code gates). The adapters are in `src/engine/`.
- **Executor constructor.** `new ActionExecutor(ports, services, stateStore, runLog, clock, options)`. The sixth argument has `workDir`, `dryRun`, `out`, `logger`, `maxAttachmentBytes` and `repoFolder`. `runLog` is a function from a story key to a `RunLog`.
- **Run log (NFR-06).** Each external write is one `external-write` event with `time`, `user` (the owner), `tool`, `target`, `action`, `storyKey`, `result` and `idempotencyKey`. A failed write logs `result: error: <message>` and throws. Other events: `start`, `duplicate-start`, `state`, `decisions`, `spec-written`, `unit-end`, `knowledge`, `gates`, `failure`, `action-failed`.
- **State before and after a write.** `set-state` saves the new state first, then calls `setStatus`, then saves `expected`. `accept-start` calls the tracker first, because the key comes from it (a story file of the `markdown` tracker has no key before). A crash between `acceptStart` and the first save leaves a story that the tracker took but the store does not know. `listChanged` can find it.
- **Dry run.** With `dryRun: true` the executor prints each action as one JSON line to `out` (default stdout) and touches no port, no store, no file and no service.
- **Recipients.** The reporter and the assignee of the issue, else the owner as one `TrackerUser` (with `markdown` the owner is the only person).
- **Working days.** Monday to Friday in UTC. Time of the day stays. Friday 10:00 plus 2 days is Tuesday 10:00.
- **Files in the story folder.** `requirements.md`, `decisions.md` (blocks `## DEC-NNN`, `Question <id>: <title>`, `Context:`, `Options:` with the letters of the tracker, `Answer: <exact text>` and `Chosen option:` when the answer starts with the letter of an option, see `src/workflow/choice.ts`), `spec/index.md`, `spec/NN-<slug>.md`, `spec/spec.json` (the `spec` result, with the part data), `spec/links.json` (links of `publishSpec`), `attachments/`, `rounds/`, `outcomes/`.
- **Sub-tasks.** `upsert-subtasks` creates one sub-task per part (title `[AI] NN <title>`, description with goal, requirement IDs and spec link) and the part records with state `PLANNING`, `specHash` (SHA-256 of the part document) and `dependsOn`. The part rules add dependency links, closing of removed parts and the changed spec rules.
- **Review requests.** A result with `kind: review`, a URL in the story text and a code host that accepts it moves the story to `REVIEWING` (`patch.kind: review`). `decideReview` (`src/workflow/review-steps.ts`) handles it, see "Review requests and plugin review checks".
- **`deriveStoryState`.** A cancelled part does not count, like a removed part.

### Workflow part 2: parts, delivery, rebase, cancel (`src/workflow/`, `src/actions/`)

**Exports.** `buildDependencies`, `checkPlan`, `forAutonomy`, `parseAutonomy`, `planSubTasks`, `partMarker`, `partUnitId`, `planPassedMarker`, `roundKey`, `composePrBody`, `renderReport`, `readDelivery`, and the types `PartObservation`, `Delivery`, `HostFacts`, `Autonomy`, `CodeGateRequest`, `RepoSettings`, `ProfileService`, `RebaseDone`, `PartAction`, `DeliveryAction`, `CheckoutSource`.

**What `observe` adds for parts.** `Observation.parts` is a map from the part number to `PartObservation`: `plan` (files `plan.md` and `tasks.json` of the sub-task folder), `delivery` (file `delivery.json`), `signals` of the sub-task (`resume`), the pull request (`readPullRequest` when the part has one), `requiredChecks` and `requireUpToDate` (`repoInfo`), the `checks` of the head commit, `checkLogs` of the failed checks (the rules cut them to 200 lines), `threads`, the newest bot review after the last push (`latestBotReview(repo, n, delivery.pushedAt)`) and `host` (`botReviewer`, `reviewers`, `reviewerTeams` of the code host config). `test/actions/observe-parts.ts` is a small version to copy. `highestRounds` now keys a prompt of a part as `<prompt>@<part>` (`roundKey`).

**What the composition root gives.** `ExecutorPorts.codeHost(hostId)`, the option `gitUser` and `stopRuns(storyKey, partNumber?)` (the kill hook, called for each part first and then for the story), and `ExecutorServices.profiles` (`ProfileService.settings(repository)` with `autonomy`, `commitFormat` and `humanReviewAreas` from `profile.md`). Without `profiles` every repository has `autonomy: full`. The gate adapter gets `CodeGateRequest` (`gate: 'code'`): it adds the `GateProfile`, the settings, the env and the review checks, calls `forAutonomy(profile, request.autonomy)`, runs `runGates` with `gates: [2,3,4,5]` for the stages `fix` (`testMode: 'fix'`) and `pre-pr` (`testMode: 'pre-pr'`) and `gates: [6]` for the stage `review`, and maps each `GateResult` to a `GateReport` (`name`, `conflicts` of Gate 5, `notRun` of Gate 3, and for Gate 6 all findings in `findings`).

**Flow of a part.** `PLANNING`: `write-plan`, files, code check (`checkPlan`), `PLAN_REVIEW`: `review-plan`, then `set-dependencies`, `attach-plan` (files with `-vV`, `V` is the number of plan results so far) and `PLANNED`. A part starts when the first plan of every part has passed, every blocking part is `DONE` and a slot of `limits.maxParallelParts` is free: `CODING` with `create-checkout` and `implement-part`. After each code unit the gates run in three calls: `gates-fix` (Gates 2 to 5, `fastTest`), `gates-pre-pr` (Gates 2 to 5 with `fullCheck`), then the work is committed (`commit-push` with `push: false`, so the read-only review sees a clean checkout) and `gate-6` runs. After Gate 6 the branch is pushed, `write-pr-description` runs, and `open-or-update-pr` opens a draft PR (state `PR_REVIEW`). The step of a part is found from the newest pending outcome of the part (`gates-fix`, `gates-pre-pr`, `gate-6`, a prompt ID or `rebase`), so a restart continues at the same step.

**Chosen details.**
- **Context files of part units (AC-601.1).** `src/actions/part-context.ts` has the table `CONTEXT_GROUPS` that matches the sentence "The context files of this run have ..." of each prompt: `write-plan` gets `spec/index.md`, `spec/NN-<slug>.md` and `plans/part-NN-plan.md` of the other parts, `fix-plan` and `review-plan` the spec and the `knowledge/` files, `fix-findings`, `handle-pr-comment` and `write-pr-description` `plan.md`, `tasks.json` and the knowledge files, `fix-gate` its spec part, the plan and the knowledge files. `fix-spec` (story unit) gets the knowledge files. The `knowledge/` files are `profile.md`, `standards.md`, `limitations.md`, `glossary.md`, `overrides.md` and `best-practices/<name>.md`, read through `readStoryKnowledge` (recorded versions). Gate 6 and the review of a pull request get the same knowledge files, so the rule priority of AC-2002.6 can be applied. A prompt that is not in the table gets no more files. When you change a sentence of a prompt, change the table.
- **Round counters.** `RunUnitAction.partCounter` is increased by the executor when the unit has ended (like `increments`), so a repeated decision never counts a round twice. `gateRounds` counts the fix rounds of the gates and of the AI review, and also the plan fix rounds while the part plans (it is set to 0 when the plan passes). `ciRounds`, `botRounds` and `rebaseRounds` count their own loops. At the limit a loop blocks the part, the bot loop continues to `HUMAN_REVIEW` with the open comments in the PR body and in a message of the sub-task (AC-313.4).
- **Resume.** `resume` of a blocked part (signal of the sub-task, or a `resume` signal of the story) sets every loop counter that reached `limits.maxFixRounds` to 0 and returns to `stateBefore`. Blocking marks the pending outcomes of the part as used, so the step starts again. A story in `BLOCKED` returns to its `stateBefore` and resets `refinementRounds` and `specFixRounds` at their limit.
- **Plan problem.** A result with `planProblem` gives one `report-failure` of kind `agent` with the problem and a marker `railhand:<key>:plan-problem-NN:<unit id>`. The outcome stays pending and the part stays in `CODING` until the Team Lead replans or blocks (the Team Lead marks the outcome as used).
- **Dependencies.** `buildDependencies` keeps the edges of the records (also those of people), adds the `dependsOn` of the spec and one edge per pair of plans that touch the same file (folders and globs count), the lower number first, but a part past `PLANNED` always comes first. It adds no edge against an existing path. A cycle goes to `fix-plan` as a finding, and `BLOCKED` at the round limit. A Gate 5 `conflicts` entry adds an edge (lower number first) and puts the later part back to `PLANNED` (its pending outcomes are marked as used).
- **Changed spec.** `planSubTasks` compares `specHash`. A new part is created, a changed part that is not `DONE` goes back to `PLANNING` (counters reset except `replans`, branch and pull request stay, so the PR is updated), a part that the spec dropped gets `close-subtask` and `removed: true`. The sub-task is never deleted.
- **Commit.** `commitAll` stages everything and commits `feat: <title> (<sub-task key>)` (`fix:` for every kind except a feature, or the template `commitFormat` with `{type}`, `{title}`, `{key}`) with the trailer `Railhand-Unit: <unit id>`. A retry finds the commit by the trailer. The unit ID is the one of the last code unit or rebase step. When no such step is open, for example after `resume`, it is the ID of the last gate run, so new changes get a new trailer. The branch name is `ai/<sub-task key>-<slug>` in lower case. Push uses `--set-upstream`, and `--force-with-lease` only after a rebase.
- **Pull request.** The body is the description, the links (sub-task, story, spec part, PRs of blocking parts), the gate report (`renderReport`) and the open bot comments. It has no tool name. `## Links` prints a link only when the tracker, the docs store or the part record gives an absolute `http` or `https` URL with a host. The URL must have no user, no password and no loopback host. Another value prints the sub-task key, the story key or `<story key>, part <number>`. Before `openDraftPullRequest` or `updatePullRequest`, a barrier checks the final title and body for local paths, `file:` URLs and the folders of the run. A finding is a `permanent` error with the section, line and type, and no path text. The code host is not called. `findPullRequest` runs before `openDraftPullRequest`. Labels: `not-verified` for `build-only` and `unverified`, `ai-needs-human` when the diff touches a glob of `humanReviewAreas`. For `build-only` the report says "tests: not run (build-only)".
- **CI and bot.** A required check that failed starts `fix-findings` with at most 200 log lines per check. A check that has not started after `ci.waitMinutes` goes once to the PR report and to a message of the sub-task, then the part continues. The bot review is requested once per pushed commit (`delivery.botRequestedFor`). A thread is handled when a bot opened it, it is not resolved and its ID is not in `handledThreadIds`. After a fix, the push, the reply with the link of the commit and the resolve of the thread happen in `reply-thread` (it also saves the thread ID). A `reply` answer replies and does not resolve.
- **Repository of a story and checkouts (FR-814, AC-803.7).** The `repository` of a story may be `https://github.com/owner/name`, `host:owner/name`, a key of `repositories.catalog` or an unambiguous catalog short form `owner/name`. `repositoryNormalizer` (`src/engine/repo-resolve.ts`) turns a value into `host:owner/name` for `accept-start`, for `targetRepository` of the analysis and for the answer to `Q-REPOSITORY`. A catalog value must itself be a valid `host:owner/name`. A URL is read by `CodeHost.parseRepositoryUrl`, the first code host in list order that accepts it wins. The short form is accepted only when exactly one catalog entry has that owner and name, and a missing or ambiguous match is not guessed. `repositoryResolver` wraps the same converter for `accept-start`, and `WorkflowConfig.resolveRepository` gives the pure converter to `decide`. Any other text stays at the start and the knowledge step fails with a message that names it and the three forms. The checkouts are always new full clones from the clone URL of the code host (`gitAuthEnv`, never `gh`, and never a local copy, AC-803.2). `RepoSources` gives the knowledge step its repository (the clone URL and the folder name). The executor clones from `RepoInfo.cloneUrl` itself. A checkout is removed when its part reaches `HUMAN_REVIEW` or `DONE`, on cancel and after a review request (`checkout-folder.ts`, AC-803.9). The `remove-checkout` action comes before the action that saves the final state, so a failed write does not orphan it. With `repositories.roots` set the managed root is `<first root>/railhand-checkouts/`, else `<workDir>/checkouts/`. The root holds the part checkouts in `<sub-task key>/`, the review checkouts in `<story key>-pr/`, the shallow related cache in `.clones/<cloneKey>/` and the knowledge source clone in `.knowledge/<repository>/`. A folder for each sub-task key lets any number of stories change one repository at the same time. The target repository folder in `repositories.md` is the knowledge source clone. The engine never calls the locator for the target repository, so a story does not make a second shallow clone of it. `checkoutsOption(roots, tracker)` (`work/layout.ts`) gives the folder name `railhand-checkouts`, which cannot be the name of a repository of the user, and `ExecutorOptions.checkoutsDir` carries the folder to `workPaths(workDir, checkoutsDir)`, `createCheckout` and `releaseCheckout`. With the tracker `markdown`, `ExecutorOptions.announceCheckouts` makes `create-checkout` post the tracker message `railhand:<sub-task key>:checkout` with the folder, the repository and the branch (`stories/<KEY>/messages/`) once for each sub-task. The key is saved in `handled.commentIds`, and a tracker that fails only gives a warning. Other trackers get no message, because the path is private to the computer. Finish or cancel running stories before you change `repositories.roots`, because the expected clone root moves.
- **Pull request fix request (FR-321).** A story of the kind `pr-fix` (`markdown`: `type: pr-fix`) names an existing pull request. `decideAnalyzing` hands it to `decidePrFixStart` (`src/workflow/pr-fix-steps.ts`): the knowledge step, then the action `adopt-pr` (`src/actions/pr-fix-actions.ts`) and `IMPLEMENTING`. `adoptPr` reads the pull request and refuses it with a `permanent` error when it is closed or merged, comes from a fork (`PullRequestDetails.headRepo`), has the same head and base branch, or does not target the default branch. Then it makes one sub-task and saves part 1 in the state `PR_REVIEW` with the branch and the link of the pull request. The time of the adoption is the first `pushedAt`. From here the normal part rules work, and `PartPolicy` (`part-helpers.ts`, chosen once by `partContext`) changes what a part may do: `threadStep` handles the open threads of every author one at a time with `handle-pr-comment` (`specPart` is the story text, no bot review request and no `maxFixRounds` limit), `afterPrePr` skips Gate 6, `deliver` and `humanReview` leave the title and the body of the pull request alone and request no reviewers, and the commit type is `fix`. An open thread is not resolved, not in `handledThreadIds` and does not end with a reply of the orchestrator (`<!-- railhand:`). `replyThread` resolves bot threads only, so a human thread gets a reply and stays open for the person. The repository comes from the pull request URL (`startRepository` in `record-actions.ts`). A rebase of a `pr-fix` part pushes with `--force-with-lease`, and `missingReport` never rewrites the body of the pull request. Not done: general comments of the pull request conversation (the port has no method), the kind with `atlassian`, a guard against two `pr-fix` stories for one pull request (the second push is refused), and the recovery of a `pr-fix` story whose record was lost (the recovered start has no `pullRequestUrl`, so it is blocked with a message).
- **Human review.** `open-or-update-pr` (final), `request-reviewers`, notification `pr-ready`, status `HUMAN_REVIEW` (the PR link is written to the sub-task with `upsertSubTask`), and `remove-checkout` (`releaseCheckout` keeps the folder when work is not on the remote). The PR stays a draft. A person marks it ready and merges it. A merged PR is `DONE`, a PR closed without a merge blocks the part.
- **Rebase.** The part keeps the state `REBASING` until the push. `rebase start` aborts a rebase that was left open, fetches and rebases onto `origin/<default>`, `resolve-conflicts` gets the files and the new commits, `rebase continue` runs `git add --all` and `git rebase --continue`. Each step saves a `RebaseDone` outcome. Before the first pull request, `AI_REVIEW` runs a `rebase check` before Gate 6. It also runs one after Gate 6 passes, immediately before the push and `write-pr-description`. A moved default branch starts `REBASING`. After a rebase, Gates 2 to 5 run again before the push. A passed Gate 6 is not repeated (AC-316.6): a part with a pull request goes to the push at once, and a part without one checks the default branch again and then pushes. A part whose Gate 6 did not pass yet, or that was implemented again, runs Gate 6. After the gates the push uses `--force-with-lease`, a PR comment lists the conflicted files and the part returns to its `stateBefore` (a part that returns to `HUMAN_REVIEW` loses its checkout again). A later fix, comment or rebase makes a new clone of the pushed branch when the checkout is missing.
- **Commits of other people (AC-316.7, D-114).** `takeRemoteCommits` (`src/actions/part-branch.ts`) fetches the part branch before agent work from the pushed branch and before `rebase start`. A branch that is only behind is fast forwarded. A branch with own commits and new remote commits blocks the part, except when the difference is a rebase of the orchestrator that is not pushed yet. A force push uses `--force-with-lease=<branch>:<last known head>`, and a refused push blocks the part with the same message. A merge commit with own changes blocks the rebase.
- **Cancel.** `stop-runs` (parts first, then the story, through the option `stopRuns`), one PR comment "Stopped by cancel." for each open PR, `remove-checkout` (clean and pushed work only), parts `CANCELLED`, then the story. Remote branches and open PRs stay.
- **Needs refinement.** The signal in any state except `ANALYZING`, `NEEDS_REFINEMENT`, `BLOCKED`, the review states and the final states posts one question round (`Q-REFINE`) and the story returns to `ANALYZING` after the answer. The round counts in `limits.maxRefinementRounds`.
- **Bug stories.** `analyze-requirements` sets the story kind `bug` for an issue type of `gates.spec.bugIssueTypes` (case insensitive). Gate 1 then uses the bug sections. The executor adds `UnitInput.extraSkills: ['bug-fix-test-first']` to the units of the Developer prompts of a bug story, and the unit runner adds these names to the skills of the role (small change in `src/runs/`).
- **Units of a part.** Their `baseDir` is the sub-task folder. Code prompts and `write-pr-description` run in the checkout, the plan prompts in the source clone of the knowledge when it exists. The variables `specPart`, `plan`, `tasks`, `repoKnowledge`, `gateResults` and `diff` are made by the executor, the rule gives `failedCommand`, `logExcerpt`, `findings`, `conflictedFiles`, `newCommits` and `pullRequest`. The session of the agent is not resumed between rounds.
- **Story state.** `deriveStoryState` runs at each tick for `PLANNING`, `IMPLEMENTING` and `HUMAN_REVIEW`. `HUMAN_REVIEW` posts one message with all PR links and a `story-ready` notification, `DONE` ends the tracking. `pendingIds` and `lastOutcome` of the story rules ignore outcomes of parts.
- **No session resume.** The Developer never continues a session (see "No session reuse" in the run section). The Team Lead `replan` action restarts the part from `PLANNING`.

### Team Lead (`src/lead/`, `src/actions/lead-actions.ts`, `src/commands/lead-status.ts`)

**Config** (`teamLead`, with the defaults of the schema): `advisor` `agent`, `maxTransientRetries` 10, `maxTurns` 20, `maxCostUsd` 1, `maxAdviceCalls` 5, `maxLogLines` 200, `maxWaitMinutes` 60, `maxReadyHours` 8, `onError` `{}`, `breaker.failures` 5, `breaker.cooldownMinutes` 10. The Team Lead also reads `limits.maxFixRounds`, `maxParallelRuns`, `maxParallelParts`, `maxRestarts`, `maxStoryCostUsd`, `agent.maxCostUsd` and `killSwitch`. `leadConfig(core, { costReport })` makes the `LeadConfig`.

**Exports.** `decideLead`, `leadConfig`, `orderReady`, `tierOf`, `checkAdvice`, `reviewAdvice`, `AgentAdvisor`, `NoneAdvisor`, `stepBreaker`, `BreakerBook`, `classifyFailure`, `leadStoryOf`, `leadToActions`, `LeadFailureSink`, `leadHintFor`, `readFailureRecords`, `recordProcessCrash`, `scanRunningUnits`, `installCrashHandlers`, `leadStatusCommand` and the types `LeadSnapshot`, `LeadStory`, `ReadyUnit`, `LeadAction`, `LeadRuntime`.

**How the tick uses it.** One tick is: build `LeadStory` with `leadStoryOf(record, { outcomes, pending, extraFailures: sink.drain(), events })`, make a `ReadyUnit` from each `run-unit`, `run-gates` or `prepare-knowledge` action that `decide` returned (tier from `tierOf`, `needs` with the system names of `StepFailure.system`, `orphan: true` for a unit in `scanRunningUnits` of the last process, `actions` is what `decide` returned), call `decideLead(snapshot, leadConfig(core, { costReport }), now)` and run `leadToActions(result)` with the executor. The executor needs `ExecutorOptions.lead` (`LeadRuntime`: config, advisor, process log, mask, `stopRun`, a `BreakerBook`, recipients). Keep the actions of a story that has an open `due` entry for a unit out of the ready list, and give `leadHintFor(record, unitId)` as `leadHint` to the unit. At start call `acquireLock`, and when it has `staleFrom` call `scanRunningUnits` and `recordProcessCrash`, then notify with kind `process-crash`. Call `installCrashHandlers(processLog, process)` once. `snapshot.successes` lists the systems of units that ended well since the last tick (for the breaker).

**Chosen details.**
- **Level triggered failures.** A failed outcome stays pending until the Team Lead uses it. Each tick looks at the saved decision of the unit (`record.decisions`, field `unit`): no decision means a new rule or advice, a decision that is not `applied` is applied again (AC-704.7), a `wait` decision that is due gives a `release`. `release` and `retry` use the outcome with `handled.commentIds` and the workflow starts the unit with the next round. The decision is saved first, `applied` is set after the effect.
- **Transient waits.** 10 s doubled for each earlier transient retry of the same unit family (the unit ID without the round) up to 300 s, or `retryAfterMs` cut to `maxWaitMinutes`. The retry count is `record.counters.transientRetries[family]`. `saveDecision` adds 1 with each `LEAD-TRANSIENT` decision, in the same save as the decision. The block `LEAD-TRANSIENT-LIMIT` and the action `close-record` (the unit ended well) remove the key. The limit does not depend on `record.decisions` (last 20), so `maxTransientRetries` can be any number. HTTP 429 counts as transient whatever kind the module gave, and the other ready units of that system get a `wait` action with the same due time.
- **Rule ID of config choices.** `onError: block` uses `LEAD-PERMANENT`, `onError: retry` for a kind that is not transient uses `LEAD-ASK`. A stalled or timed out unit asks with `LEAD-STALL`. The same fingerprint check (AC-704.5) is not applied to transient failures, because they repeat by nature.
- **Round limit.** `counters.specFixRounds` for the story and the largest of `gateRounds`, `ciRounds` and `rebaseRounds` for a part (not `botRounds`, AC-313.4). At the limit the allowed actions are only `block`, and the advisor writes only the report (this counts as one advice call). `replan` is allowed only when the failure has a `planProblem` and the part has fewer than `limits.maxFixRounds` replans (`counters.replans`). At that limit the advice `replan` becomes `block` with `LEAD-LIMIT`.
- **Blocking.** A failure of a part blocks only the part (`state BLOCKED`, `stateBefore`, tracker status of the sub-task). A failure of the story uses `set-state BLOCKED`. Pending outcomes are marked as used. The report goes to the notification (kind `blocked`) and to the tracker message.
- **No progress.** `loopsOf` measures each gate outcome (failed gates plus `CRITICAL` and `HIGH` findings) and ignores outcomes from before the last move out of `BLOCKED` in the story history. Two rounds in a row that do not go down, or a fingerprint (16 hex characters of SHA-256 over rule, path and quote) that comes back, block with `LEAD-NO-PROGRESS`.
- **Breaker.** State is kept in memory (`BreakerBook`), so a restart of the process starts with closed breakers. A success of any unit of the system while the breaker is half-open closes it.
- **Failure records.** Events of kind `failure-record` with `recordId` in `run-log.jsonl` (or `logs/process.jsonl`), `errorKind` for the error kind. `readFailureRecords` folds them, the last event is the status. The record is closed (`resolved`) at the tick after a unit of the same family ended well. A record of an action without a unit (`lead`, `report-failure`, `accept-start`) is closed after any unit of the story ended well. When a story becomes `DONE`, its `retrying` and `waiting` records are closed as `resolved`, and when it is cancelled as `cancelled`.
- **Advisor.** `AgentAdvisor(units, { maxLogLines, baseDirOf, mask })` runs `lead-triage` with the unit ID `<key>:lead-triage:<advice call number>`. The tool profile, turn and cost limits and the model come from `UnitRunner`. It passes no session. A failed run rejects and the Team Lead turns it into `block` with `LEAD-ADVISOR-FAILED`.
- **Executor.** One `lead` action wraps each Team Lead action (`LeadActionAction`, one entry in `HANDLERS` of `ActionExecutor`). `start` is not wrapped: `leadToActions` gives the actions of its unit. `unit-actions.ts` now copies `httpStatus` and `retryAfterMs` of the agent error into the failure.

### Composition root, observe, tick and repositories (`src/engine/`, `src/repos/`)

**Exports.** `createOrchestrator(options)` and the class `Orchestrator`, `observe`, `observeStory`, `observeParts`, `prepareEngineConfig`, `pickAdapters`, `GateAdapter`, `KnowledgeAdapter`, `FileProfileService`, `createUnitService`, `RunningUnits`, `RepoSources`, `handleRequest`, `SignalBox`, `RepositoryLocator`, `Clones`, `RepoNames`, `SearchLimiter`.

**How a caller uses it.**

```ts
const config = prepareEngineConfig(loaded.config);                       // user.name -> markdown.owner, keychain check
const started = await startModules({ config, registry, command: 'serve', createContext });
const adapters = started.live.flatMap((module) => module.instance.adapters);
const orch = await createOrchestrator({ config, registry, clock, mode: config.mode, adapters });
await orch.recordStaleLock(lock.staleFrom);                              // only when acquireLock returned staleFrom
orch.installCrashHandlers(process);
await orch.tick();                                                       // serve: after each poll. run-once: tick() then settled()
await lock.heartbeat();
```

**Tick (FR-811.2).** `tick({ poll? })` runs one pass: drain `requests/`, handle new starts (`findStarts` and `start <key>` requests), `observe` and `decide` for each active story, run the instant actions, build the `LeadSnapshot`, `decideLead`, run the Team Lead actions, and start the units. A unit start (`run-unit`, `prepare-knowledge`, `run-gates`, `run-code-gates`) is never run by the story rule. The Team Lead starts it as a `ReadyUnit` and it runs in the background. When a unit ends, `wake()` queues one more tick (AC-701.2, TC-702), also when an action fails or a request file arrives. `settled()` waits until no unit runs and no tick is queued (use it in `run-once`). `stop()` aborts all running units and waits until no tick runs. A tick that `wake()` queued before `stop()` does not run after it. Ticks never overlap. A failing `findStarts` does not end the tick: the warning is logged, the `start <key>` requests are still handled, the active stories run, `TickReport.pollError` has the message and `lastPoll.ok` is false (AC-811.4). With `dryRun` the tick prints one JSON line for each action of `decide` and `decideLead` and writes nothing.

**Chosen details.**
- `createOrchestrator` is async. It needs the live adapters of the started modules (`adapters`), because `Registry` only describes them. Test seams: `services.units|gates|knowledge|profiles`, `advisor`, `promptStore`, `locator`.
- `observe` reads the code host only for a part with a pull request that is not `DONE` or `CANCELLED`. A story that `observe` cannot read is skipped and logged (`The story could not be read`). It is not given to the Team Lead.
- Signals of `resume` and `cancel` requests are kept in memory (`SignalBox`) and merged into `Observation.signals` (or into the signals of a part when the key is a sub-task key). They are used after a tick has run the actions of the story without a failure.
- `ReadyUnit`: tier from `tierOf`, `needs` is the agent module ID for agent units and `code-host` for the knowledge step, `readySince` is the first tick that saw the unit, `orphan: true` for a unit that `recordStaleLock` found in the run logs.
- A unit that a stop or the kill switch cut off has its failed outcome deleted (`discardFailedOutcome`), so the Team Lead never sees a failure that a person caused. The unit starts again with the same round. Its cost and its round counter stay counted.
- The hint of a saved `retry-with-hint` decision is passed as the variable `leadHint` by `createUnitService` (AC-704.3, TC-722).
- `RepoNames` gives each repository a folder name: the repository name, or `<owner>--<name>` when it is used (AC-803.5). It writes `repos/<name>/repository.md` with `[[links]]` to the knowledge files (AC-803.6). The tick writes `story.md` and `subtask.md` with links, and rebuilds a missing story folder (`rebuilt` event, AC-803.4).
- `profile.md` may have the optional key `humanReviewAreas` (list of globs). The gate adapter reads the commands, `coverageReport`, `skipTests`, `protectedPaths`, `generatedPaths`, `timeouts`, `env` and `autonomy` from the same front matter.
- `RepositoryLocator.readFileOf` reads a file of a checkout that is not on a clean default branch with `git show origin/<default>:<path>` (AC-808.2). A shallow clone is made with `--no-local --depth 1`, so it also works for a local path. A clone saves the time of its last use in `.git/.railhand-used`.

### Review requests and plugin review checks

A review request is a story whose analysis result has `kind: review` and a pull request URL that is in the story text and that a configured code host accepts (AC-303.2). The only result is one review on the pull request. The code of the pull request is never built or run (AC-320.4).

```mermaid
stateDiagram-v2
  [*] --> ANALYZING
  ANALYZING --> REVIEWING: kind review, URL accepted
  REVIEWING --> REVIEWED: review posted, or nothing to post, or pull request closed
  REVIEWED --> ANALYZING: signal resume
```

**Steps in `REVIEWING`** (`src/workflow/review-steps.ts`, all driven by outcome files, so a restart goes on where it stopped):

1. `review-read` (instant action, `src/actions/review-read.ts`). Reads title, body, branches, head SHA, files with patches, commits and CI checks. Reads the issues named by keys in the title, branch, body and commit messages (at most 5). Writes `<story>/review/pr.json` and `review/story.md` (the text that the reviews get as `specPart`, with "No linked issue was found" when no issue can be read). Fetches `pull/<n>/head` and the base branch into the checkout `<checkouts folder>/<KEY>-pr` (`review-checkout.ts`), and sets the repository of the story to the repository of the pull request. A closed or merged pull request gives an outcome with `stopped`: the rule posts a message and sets `REVIEWED`.
2. The knowledge step (`prepare-knowledge`) for the repository of the pull request.
3. `review-gates` (instant action). Calls `GateService.runPullRequest` (`GateAdapter` implements it with `src/engine/review-gates.ts`): Gate 5 only (secret scan, deleted or skipped tests, protected paths, new dependency). Every violation becomes a `HIGH` finding with rule ID `GATE5-<RULE>`. The profile commands are not run, so no build, test or license program of the pull request runs. The size of the diff and the `touches` rule do not apply. The result is the reports and the plan of the review runs (`plannedReviews`: `review-code-spec`, `review-code-standards`, then each plugin check whose `appliesTo` matches a changed file, FR-607). The reports and the CI checks are written to `review/gate-results.md`.
4. One `run-unit` for each planned review, one after the other, with the variable `reviewTarget: pull-request`. `buildReviewUnitInput` (`src/actions/review-units.ts`) gives the diff, `specPart`, `gateResults`, `repoKnowledge` and the checkout. The runs are read only. A failed run waits for the Team Lead (like every unit).
5. `create-review` (instant action, `src/actions/review-actions.ts`). `mapFindings` (`src/actions/review-mapping.ts`) keeps findings with a severity of at least `review.minSeverity`, skips a fingerprint that a thread or `review/posted.json` already has, puts findings on a line of the patch into inline comments (worst first, at most `review.maxComments`), and puts all other findings into the review body. The review has the event `COMMENT` only (`createReview`), the head SHA as `commitSha`, and the marker `<!-- railhand:review:<fingerprint> -->` for each finding. With no finding left nothing is posted.
6. The rule posts the tracker message (counts per severity and the link, or "No problems found") and a `story-ready` notification, then sets `REVIEWED`.

`resume` of a `REVIEWED` story sets `ANALYZING`. The analysis runs again, then `REVIEWING` reads the pull request again (a new head is fetched) and posts only findings that are new.

**Plugin review checks (FR-607).** `src/runs/review-checks.ts` has `selectReviewChecks` and `plannedReviews`. Gate 6 (`src/gates/review.ts`) and the review request use them. A review check only adds findings. It never changes a gate result or the next state (AC-607.2).

**Chosen details.**
- The analysis of a review request runs in `ANALYZING`, before the pull request is read. When the story has no repository at that time, the knowledge step runs in `REVIEWING` after `review-read`, so the order is analysis, knowledge, diff checks, reviews in that case.
- A closed or merged pull request ends in `REVIEWED` with a message (no new state).
- Inline comments are accepted on added and context lines of the patch (right side). A finding on a line outside the patch, or on a file without a patch, goes to the body.
- The unit actions are the normal `run-unit` action. `runUnit` builds the input with `buildReviewUnitInput` when `variables.reviewTarget` is `pull-request`. The Team Lead schedules them like other units.
- Small edits outside the review files: `services.ts` (optional `GateService.runPullRequest`, `PullRequestGateRequest`), `gate-adapter.ts` (the method), `context.ts` and `build.ts` (`ExecutorPorts.codeHostOfUrl`), `unit-actions.ts` (one branch), `types.ts` (three outcome types), `requests.ts` (the text of AC-320.8, TC-344), `gates/review.ts` (uses `selectReviewChecks`), `test/actions/harness.ts` (`codeHostOfUrl`), `test/workflow/decide-spec.test.ts` (`REVIEWING` is no longer an empty state).
- **Untrusted checkout.** The checkout of a review request holds the code of another person. `buildReviewUnitInput` is the one builder of these units. It sets `UnitInput.untrustedCheckout: true`, `UnitRunner` copies it to the `RunSpec` (also for the repair run), and `AgentRunInput.untrustedCheckout` is set only when it is `true`. This holds for the two core reviews and for each plugin review check of a review request. The analysis of a review request and Gate 6 of a story (code of the orchestrator, `src/gates/review.ts`) do not set it. An agent module must then not load settings, rules or skills from the checkout.
- The checkout `<checkouts folder>/<KEY>-pr` is removed after the review is posted (`create-review` calls `releaseCheckoutOf`, AC-803.10). Work that is not on the remote keeps it. The next `resume` clones again.
- Not done: `review.runGates` (build and test of the pull request) and automatic reviews of new commits are out of scope.


## Reference: quality gates and repository knowledge

### Quality gates (`src/gates/`)

**Exports** (from the package index). `runGates(input, deps)` runs Gates 2 to 6 and returns one `GateResult` per gate that ran. `checkGate0`, `checkSpec` and `runGate1` are Gates 0 and 1. Pure helpers: `checkSafety`, `newCodeCoverage`, `crap`, `excerpt`, `parseDiff`, `renderGateReport`, `loopDecision` and `afterGates`. `toReport` (from `src/engine/gate-adapter.ts`) turns a gate result into the report that the fix agent reads: the command, the log excerpt and the CRAP list.

**How a caller uses it.**

```ts
const results = await runGates(
  { storyKey, partNumber, round, checkout, baseDir, baseRef: 'origin/main', profile, settings: { gates: config.gates, maxFixRounds: config.limits.maxFixRounds },
    plan: { part, touches, task }, others, changedModules, testMode: 'fix', env, specPart, repoKnowledge, reviewChecks: registry.reviewChecks },
  { exec, coverage: coverageReaders, agents: unitRunner, clock, logger },
);
const verdict = afterGates(results, part.counters.gateRounds, config.limits.maxFixRounds);   // CONTINUE, FIXING, BLOCKED or LEAD
const gateReport = toReport(failedResult);                                                   // report for the fix agent: command, log excerpt, CRAP list
const report = renderGateReport(results, { skipTests: profile.skipTests });                  // Markdown for the PR
```

**Chosen details.**
- **Seams.** `deps` has `exec` (the platform `exec` or a double), `coverage` (the `CoverageReader` list), `agents` (anything with `run(UnitInput)`, `UnitRunner` fits), `clock` and an optional `logger`. The spec seam has three keys, `clock` is added because durations must not use `Date.now()` (D-21).
- **Git.** The gates read the diff with the real `runGit` (`git merge-base HEAD <baseRef>`, then `git diff -U0 -M <merge base>` plus untracked files as added files). They never write to the checkout. Only the commands of the profile and `gitleaks` go through `deps.exec`.
- **Commands.** A profile command is split into words (quotes group words) and started with an argument list, no shell. `./tool` is made absolute inside the checkout. The runner adds no flag (AC-401.4). The env is `input.env` only.
- **Results.** `status` of a gate is the worst status of its `checks` (`ERROR`, `FAILED`, `NOT_VERIFIED`, `PASSED`). So a missing command or a missing coverage reader makes the gate `NOT_VERIFIED`. `NOT_VERIFIED` never blocks (`afterGates` gives `CONTINUE`) and the report counts it as a warning. `ERROR` has `errorKind: 'transient'` (`'agent'` when a review run failed) and `afterGates` gives `LEAD`, never `FIXING`.
- **Order.** Gates 2 to 5 always all run when asked for, so one call shows every problem. Gate 6 runs only when none of them is `FAILED` or `ERROR`, else it is left out of the list. The caller must commit the work of the part before Gate 6, because a read-only run refuses a dirty checkout.
- **Gate 2.** The files that the format command changed (hash before and after) are `changedFiles`. The caller commits them with the part. Gate 5 does not count them as outside `touches`.
- **CRAP methods.** A method counts as changed when an added line is between its first and its last line of code. The reader gives a method the lines up to the next method, so the Javadoc and the signature of a new method do not make the method before it changed. Without code lines in the model the reader value stays.
- **Gate 3.** In `fix` mode `fastTest` runs once per changed module (`{module}` replaced). The modules come from the optional `modules` list of `profile.md` (a list of folders, or objects with a `path`, `.` is the root module): a module is changed when a changed file is below its folder (longest folder wins). When no module is known (no list, an empty diff or a file outside every module when the list has no `.`, for example the root build file), the gate runs `fullCheck` and never the root module, and without `fullCheck` it is `NOT_VERIFIED` (AC-404.2). In `pre-pr` mode `fullCheck` runs once. A failed test command skips coverage and CRAP. The new code coverage is in percent. A diff with no coverable added line passes with that reason. CRAP uses the methods that overlap an added line. `commands.complexity` runs only when the model lacks complexity for such a method. The gate has `crap` (only the methods over `gates.maxCrap`, highest first), `coveragePercent` and `notRun` (`skipTests`). The cleanup paths of `coverageReport` and `testResults` are trimmed. A blank path is not set. Gate 3 refuses a blank path and the checkout root, and its reason names the profile field.
- **Diff paths.** `git diff` writes a path in C-style quotes when it has a quote, a backslash or a control character, and adds a tab after a path with a space. `diff-paths.ts` reads both forms (also octal escapes of UTF-8) in the `diff --git` header and in the `---`, `+++` and `rename` lines. A `diff --git` line that cannot be read makes `collectDiff` reject, so Gate 5 is `ERROR` and a changed file never escapes the checks. Synthetic headers of untracked files use the same quoting.
- **overrides.md paths (Gate 5).** The file has no fixed format. The engine reads the front matter key `paths` (a list) and the bullet list below a heading `Paths` or `Protected paths`. An entry is a path, a folder (ends with `/`) or a glob, and may be in backticks. Other text of the file is not a path (AC-408.2). This is a decision for the owner.
- **Gate 5.** `test-patterns.yaml` (copied to `dist/gates/` by the `postbuild` script) has the test file globs, test case and skip patterns per language, the dependency patterns of build and lock files, and the lock file to build file map. A lock file counts as in `touches` when its build file in the same folder is. Lock files count in the diff size as every file does. `gitleaks stdin` gets the diff as text, with `--redact` added to D-14 flags, and the report goes to a temp file outside the checkout. The rules come from the `.gitleaks.toml` of the base commit (`git show <merge base>:.gitleaks.toml`), never from the checkout, because the agent can write that file. When the base commit has none, the default rules of gitleaks apply. The program runs in a temp folder, so it reads no file of the checkout. Exit 0 is clean, 3 is a leak, anything else or a program that cannot start is `ERROR`. A leak is reported as `file:line` from the report, or mapped from the stdin line to the diff. Only the rule ID, file and line are copied. A missing `gitleaks` is `ERROR`, not `NOT_VERIFIED`.
- **Touches.** Entries of `touches` are paths, folders (a path that is a folder or ends with `/`) or globs (`*`, `**`, `?`, `{a,b}`). A file outside `touches` gives `conflicts` for each other running part that has it, so the caller can add the dependency and stop the later part. A plan with no tasks (`plan.noPlan`, the plan files are missing) makes the `touches` check `NOT_VERIFIED` and gives no conflict, because a fix agent can not repair a missing plan.
- **Gate 1.** Mandatory sections are checked in each part document (in the root document when there are no parts). A heading in any level counts, a numbered prefix is ignored, an empty section fails unless it has `Not applicable: <reason>`. IDs are matched by line start: an `AC-` line defines an acceptance criterion, a `TC-` line defines a test case and its `AC-` IDs in the same line are its coverage. All script findings are `HIGH`. `review-spec` gets only the variables `spec` and `repoKnowledge` and the knowledge files, no issue text and no comments.
- **Gate 6.** Runs `review-code-spec`, `review-code-standards` and one run per plugin review check with a matching changed file. Each gets the variables `specPart`, `diff`, `gateResults` and `reviewTarget` (`review-code-standards` and the plugin checks also get `repoKnowledge`, `review-code-spec` reads the knowledge files of its context, as the catalog says), and the file `gate-results.md`. Gate 6 runs alone (`gates: [6]`), so the adapter gives it the saved `gate-results.md` of the earlier stage in `GateInput.gateResults` (the table of this call is used only when Gates 2 to 5 ran in the same call). The context files of the request (`GateInput.contextFiles`: `plan.md`, `tasks.json` and the `knowledge/` files) go to every review. Findings without `ruleId` are dropped and logged. A `CRITICAL` or `HIGH` finding of a core review fails the gate. Findings of plugin checks only go to the report (AC-607.2 is more specific than AC-409.4). A plugin check whose run fails does not change the gate. It adds one `MEDIUM` finding with the rule `REVIEW-CHECK-NOT-RUN` and a warning in the log. A core review that fails is still `ERROR`.
- **Rounds.** `loopDecision(loop, rounds, max)` gives `FIXING` with `rounds + 1`, or at the limit `BLOCKED` (`HUMAN_REVIEW` for the bot loop). The state machine of the workflow uses these two functions.
- **Report.** `renderGateReport` has one table row per gate, the lists "Spec findings" (script, `review-spec`, `review-code-spec`) and "Standards findings", a list for plugin checks, "Tests not run" and "Warnings" (the `NOT_VERIFIED` checks and the warnings of the caller).

### Repository knowledge and profile approval (`src/knowledge/`, `src/commands/{knowledge,best-practices}.ts`)

**Exports.** `KnowledgeService` (`prepare`, `answer`, `versionsOf`), `createSourceGit`, `createKnowledgeUnits`, `checkKnowledgeFile`, `checkBeforeSave`, `isFresh`, `buildInventory`, `loadKnownFiles`, `versionLine`, `mergeBestPractices`, `readProfile`, `parseCommand`, `expandModule`, `approvalHash`, `knowledgeDirOf`, `sourceDirOf`, `knowledgeCommand`, `bestPracticesCommand`. The best-practices pack check uses `checkKnowledgeFile(content, 'library' | 'library-index', 20)` for the pack files (TC-2103). The gates use `readProfile`, `parseCommand` and `expandModule` for the commands of the profile.

**How the workflow uses it.**

```ts
const service = new KnowledgeService(createSourceGit(), createKnowledgeUnits(unitRunner, { baseDirOf: (key) => paths.storyDir(key) }), bestPracticesProvider, gitleaksScan(env), clock, { workDir, config, logger, baseEnv, notifier, mutex, mask });
const result = await service.prepare(repo, { key, owner });
// ready: save result.versions as knowledgeVersions. needs-approval: post result.round, then call service.answer(...) and prepare again. blocked: BLOCKED with result.reason.
```

**Config keys used.** `knowledge.ttl` (7d), `knowledge.maxFileKb` (40, also the analysis and refresh prompts' per-file limit), `knowledge.knownFiles`, `bestPractices.maxAge` (90d), `bestPractices.maxTechnologies` (6). No new key.

**Files** in `<workDir>/repos/<repository>/knowledge/`: `profile.md`, `standards.md`, `limitations.md`, `glossary.md`, `best-practices/<technology>.md`, `overrides.md` (people only), `inventory.json`, `approvals.json`, `profile-check.json`, `history/`.

**Limits per system.** `git` is the only program that the service starts itself. Profile commands run with `exec` (no shell), so a `.cmd` wrapper on Windows works. Their env is the sandbox allowlist plus the `env` of the profile.

**Troubleshooting.**
- A BLOCKED profile check names the cause and the command to resume the story. `overrides.md` in that message is optional and is never created or edited by railhand. Create or update it only when agents need extra facts or rules that are not in the repository. Write plain Markdown, for example "Use JDK 21 for builds" or "Do not change files under docs/spec". It does not repair a failed profile command. A `fix-profile` result with `changed: false` can give the cause in its `changeLogLine`; the blocked reason includes it.
- A knowledge file stays old and the log has "was not refreshed, the old file stays": the new text failed a check (missing `## Change log`, a link, a secret, too large). The reason is in the log line. Raise `knowledge.maxFileKb` in the config when the rules of a large repository do not fit. The default is 40 KB.
- "needs the approval of the owner": the profile commands are new or changed. Answer "approve" or "change" in the tracker.
- `knowledge clear <repository>` and then the next story analyses the repository again. `overrides.md` stays.

**Chosen details.**
- **Constructor.** The spec seam is `(git, units, provider, scanner, clock, fs)`. The file system is real, so the last argument is an `options` object (work folder, config, logger, base env, notifier, mutex, command runner, mask). The scanner is a `SkillScan` (`gitleaks dir` on a temp folder with the file).
- **Checks.** `checkKnowledgeFile(content, kind, maxKb)` is pure and has no scanner, and `checkBeforeSave` adds the scan. Best practices may be twice as large (`maxKb` is the limit of one file). The kinds `library` and `library-index` check the files of the best-practices library (front matter `updated`, rule IDs `BP-...`, change log, size, no link). A pack file keeps its own 20 KB limit (AC-2102.1), also when `knowledge.maxFileKb` is different.
- **Compact prompts.** `analyze-repository` and `refresh-knowledge` ask for short text. A rule that appears in several source files is written once, and long text or code is not copied. `refresh-knowledge` keeps the `## Change log` section of the current file and the orchestrator adds the `changeLogLine` once with its date. A knowledge file stays self-contained and holds no link to the checkout.
- **Who writes which front matter.** The agent writes `type`, `kind` and the profile keys. The orchestrator always sets `type`, `kind`, `repository`, `created`, `updated`, `validated`, `sourceCommit` and `inputsHash`, whatever the agent wrote. For `update-best-practices` the orchestrator sets `updated` (date) and adds the `changeLogLine`. A new or changed profile always gets `verified: false` until `fullCheck` passes.
- **Inputs of a file.** Each file expires when one of its own categories of input files changes (`src/knowledge/kinds.ts`): profile (build, dependency, wrapper, tool, ci), standards (tool, ci, markdown, ai), limitations (build, dependency, lock, wrapper, ai, markdown), glossary (markdown, ai). `inputsHash` is the SHA-256 over the sorted `path` and file hash of these inputs.
- **`changed: false`.** The refresh sets `validated`, `sourceCommit` and also `inputsHash` (else the file would expire again at once). `updated` and the text stay.
- **Missing files.** When only `standards.md`, `limitations.md` or `glossary.md` is missing, `analyze-repository` runs again and only the missing files are written. Only a missing or failed `profile.md` blocks the story.
- **Order in `prepare`.** Files, then inventory, then best-practices merge, then the profile gate (grammar, approval, tools, `install`, `fullCheck`). The merge runs before the approval, so a new repository has its best practices after the first call.
- **Dependency installation (AC-504.5, AC-504.6).** A profile may have `commands.install`, for example `npm ci --ignore-scripts` for a Node.js repository. After approval and the tool checks, the knowledge step runs it once in the source clone before the first `fullCheck` of an unverified profile. It uses the approved profile env and the same command runner as `fullCheck`. A zero exit continues. A non-zero exit goes to `fix-profile` with the command and its output excerpt, so a changed command needs a new approval. A timeout or a stop blocks the story without a fix round. A missing or empty command runs nothing, and a verified profile does not run it again. The `analyze-repository` prompt version 6 asks for the command. When the repository has a lock file but no written install command, the agent may use the standard non-interactive install for that package manager and must state that choice in the profile text.
- **Approval flow.** The approval question has the ID `profile-approval`, the options `approve` and `change`, and the marker `railhand:knowledge-approval:<repository>:<hash prefix>`. `approvals.json` holds `{ schemaVersion, approved: { hash, user, time }, round, pendingHash }`. The question ID is `profile-approval-<first 16 characters of the hash>`, see "Approved profile and recorded knowledge". Each `fix-profile` round gives a new profile and so a new approval, so `prepare` returns `needs-approval` between the rounds. The count of rounds is in `profile-check.json` and is reset on success or on `blocked`.
- **Answer "change".** The lines are `<name>: <command>` with a name of `install`, `format`, `lint`, `fastTest`, `fullCheck`, `architecture`, `complexity` or `licenses`. The text goes into the front matter of `profile.md` (the old file moves to `history/`). The grammar of the new command is checked by the next profile check.
- **Tools.** The `expect` pattern is a regular expression on the joined standard output and error. When it is not a valid expression, a plain substring test is used. A tool that cannot start counts as missing.
- **Stop of the knowledge step.** The step runs as the unit `<story>:knowledge:<round>`. A stop of the process (`SIGTERM`), the kill switch and `cancel` abort the signal of that unit (`ExecutorOptions.signalOf`). `prepare` takes it as `flags.signal` and gives it to the agent runs (`UnitCall.signal`) to the profile commands (`CommandRunner` option `signal`, `exec` kills the process tree) and to the `git` calls of `createSourceGit` (`KnowledgeGit.sync` takes the signal, a clone that was stopped leaves no folder). The gate then returns `blocked` with "The profile check was stopped". A stopped `git` call gives `blocked` with the message of the aborted call. The executor saves no outcome and keeps the answers of the person, so `decide` runs the step again.
- **Source clone.** `createSourceGit` clones once with `git clone --branch <default>` from `sourceUrl`, sets `origin` to the real remote, and later runs `git fetch --prune origin`, `git checkout -f -B <default> origin/<default>`, `git reset --hard` and `git clean -fd` (no `-x`, so build outputs stay). A failed `git` call makes the story `blocked` with the message.
- **Best-practices copy in `history/`.** `history/<name>-<updated with : as ->.md`. A file `best-practices/kotlin.md` becomes `best-practices-kotlin-<updated>.md`.
- **Notification.** `best-practices-missing` is sent once, when the merged file is written. `action` is the exact command `railhand best-practices update <technology> --version <line>`. The warnings (old library file) are in `PrepareResult.warnings` for the PR report and in the log.
- **Version of a technology.** `technologies[].version` of `profile.md` should hold only a version number such as `21`, `v22`, `4.1.3`, `2.0.0-rc1` or `3.5.x`, or an empty text when the version is unknown (`src/knowledge/version.ts`, AC-503.4). The check of the analysis lists each other value as a problem, so the one repair run (AC-503.3) asks the agent to write only the number and to put the source in the body. The merge is also safe for a profile that still has a phrase (AC-509.6, AC-509.7). A phrase with a number uses its first number group (`Node.js 24.12 or newer` gives `24.12`). A phrase without a number and an empty text mean an unknown version: the merge uses `common.md` and the newest line of `index.md` (the highest number), sends no `best-practices-missing` notification, and writes one warning to the log and to `PrepareResult.warnings`. `technologyVersion` of the merged file is then the line that was used. The command of a notification always has a real version line, never a phrase. `railhand best-practices status` still prints the version of the profile as it is.
- **`knowledge show`.** The freshness uses `inventory.json` of the last step and does not call `git`. Use `knowledge refresh` to refresh at once.
- **`best-practices update`.** It exits with code 2 when the mode is not `local`, the agent has no `webSearch` (a config with `localModel` counts as no web search, AC-608.5), there is no provider, a technology is missing, or the provider is read only. Without `--version` it uses the last line of `index.md`. All files are checked first, and nothing is written when one file fails (exit code 1). `git diff -- .` runs in `libraryDir` after the write. The command never uses `workDir` or the lock, and it passes no `sourceDir`.
- **Commands and the lock.** `knowledge refresh` and `knowledge clear` change files, so the CLI calls them through `dispatchCommand` (AC-802.3). `knowledge show` and `best-practices status` only read.
- **Local model probe of queued commands.** `check`, `start`, `resume`, `cancel` and `knowledge refresh` probe the local server before they act, because a tick or the knowledge step can start an agent run in the same process (AC-218.9). `review`, `knowledge clear` and the read only commands do not probe.

### Approved profile and recorded knowledge

**Chosen details.**

- **Approval is bound to what the owner saw.** The question ID of the approval round is `profile-approval-<first 16 characters of the SHA-256 of commands, env and tools>` (`approvalQuestionId`). The tracker keeps the ID with the answer. `KnowledgeService.answer` accepts "approve" only when the ID of the answer names the hash of the profile now. Otherwise nothing is approved and the owner gets a new round for the current commands. A plain `profile-approval` ID (an old round) never approves. The round number of the workflow cannot be used, because it is not the round of the service. "change" works with any ID, because it only edits the commands and asks again.
- **One accessor for profile commands (D-27).** `readApprovedProfile(dir)` in `knowledge/approved-profile.ts` gives the profile whose hash equals `approvals.json`. When `profile.md` changed after the approval (a refresh), the newest copy in `history/` with the approved hash is used, so a running story keeps its approved commands. A missing `profile.md` or a profile with no command and no tool needs no approval. `FileProfileService.facts` and `env` never give the commands or the env of an unapproved profile. `FileProfileService.approvedFacts` throws a `permanent` error, and `GateAdapter` calls it for the code gates of stages `fix` and `pre-pr` (Gate 6 and the review of a pull request run no profile command). `runProfileCommand` of the knowledge step checks the hash again before it starts a command.
- **One command parser.** `parseCommand` of `knowledge/profile.ts` is the only parser. `FileProfileService` writes each approved argument list with `formatCommand` (a word with a space is put in double quotes), and `splitCommandLine` of the gates reads it with `parseCommand`. Single quotes do not group words, as in the approved grammar. A command against the grammar is "not set" in the gate profile. A list word with a double quote cannot be written and also counts as "not set".
- **Profile env.** An `env` entry with an empty value takes the value from the copy of `process.env` (`FileProfileService(workDir, folderOf, baseEnv)`), like the profile check of the knowledge step does. A secret looking name is still dropped by the sandbox (AC-606.2). The part units that run in a checkout (`implement-part`, `fix-gate`, `fix-findings`, `resolve-conflicts`, `handle-pr-comment`, `write-pr-description`) get `profileEnv` from `ProfileService.env` (`actions/part-inputs.ts`).
- **Build credentials.** New config key `agent.buildCredentials`, a list of environment variable names, default `[]`. Example: `agent: { buildCredentials: [NEXUS_TOKEN] }`. The names go to the `UnitRunner` (`envAllow.buildCredentials`), to the gates and to the profile commands of the knowledge step. The value is copied from the environment of the orchestrator. The names may look like secrets, so use only credentials that a build needs. A name is `^[A-Z][A-Z0-9_]*$` or `^ORG_GRADLE_PROJECT_[A-Za-z0-9_]+$` (Gradle project properties, for example `ORG_GRADLE_PROJECT_nexus_user`). The `*Env` keys keep the strict upper case rule, so a pasted token with mixed case is still refused there.
- **Recorded knowledge versions (AC-501.2, AC-508).** The knowledge step saves `knowledgeVersions` (`updated` time of each file) in the story record once. Every later unit and gate reads the files through `readStoryKnowledge` (`actions/knowledge-read.ts`): `readKnowledge` (units, Gate 1 through `SpecGateRequest.repoKnowledge`, code gates) and `knowledgeContextFiles` (context files). `readPinnedKnowledge` (`knowledge/pinned.ts`) reads each recorded file at its version, from the current file or from `history/`. A file that is not in the record is left out, `overrides.md` (written by people) is always current. A recorded version that is not in `history/` falls back to the current file. A story without a record reads the current files. In the mode `github-actions` (`ExecutorOptions.knowledgeMode: current`) the current files are read, each file whose time differs from the record is logged as `knowledge-changed`, the new time is saved in the record, and a line goes to `knowledge-changes.md` of the story folder and to the warnings of the PR report.
- **Repair run folder.** The repair run of a unit has the folder `<unit id>-after-<failed prompt id>`, for example `TASK-0001-repair-result-1-after-review-spec`. The unit ID `<story>:repair-result:<round>` stays as core-api says, so two repairs of one round have the same ID in the run log but different folders and logs.
- **Tests.** `test/knowledge/service-approval-hash.test.ts`, `pinned-versions.test.ts`, `test/engine/profile-approval.test.ts`, `build-credentials.test.ts`, `test/actions/knowledge-recorded-versions.test.ts`, `part-profile-env.test.ts`, `test/runs/unit-runner-repair-dir.test.ts`. A gate test that writes a `profile.md` must approve it with `approveProfileIn(knowledgeDir)` of `test/engine/profile-helpers.ts`.
- **Decisions for the owner.** (1) The ID of the approval question changed (it holds the hash). An approval round that was posted before the change is asked again. (2) A running story keeps using the approved profile from `history/` after a refresh. A new profile needs a new approval before a later story runs commands, and until then the code gates of a story that has no approved copy fail with a `permanent` error. (3) `agent.buildCredentials` is the new key, and a plain list of names was chosen as the simplest form.


## Chosen details and fix history

Later changes and decisions that touch several areas, with the reason for each. Most topic references above also have a short "Chosen details" list. Read this part after the topic references.

### Kill hook and wiring faults found by the end-to-end tests (`src/actions/test-hook.ts`)

**Kill hook.** The executor calls `killAfterWrite(action)` after each action (one line in `execute`). WHEN the environment variable `RAILHAND_TEST_KILL_AFTER_WRITE=<n>` is set, the process exits with code 137 right after the n-th action that has an `idempotencyKey`. Without the variable it does nothing. The tests of TC-2203 (`e2e/fast/`) use it.

**What the first end-to-end run found and what was changed.** The e2e tests run whole stories through the real CLI, so these faults of the wiring showed for the first time. Each one has a unit test.
- `modules.coverage` named a module ID (`coverage-jacoco`, the default), but `pickAdapters` matched adapter IDs only. So no coverage reader was live and Gate 3 never checked the new code coverage. Readers that an adapter ID names come first, the other live readers follow (`src/engine/ports.ts`).
- `record-decisions` was not safe to repeat. A kill after the write gave the same answer a second time under the next `DEC` number, and Gate 1 then failed on the unused decision. The entries of one round now end with the hidden marker of the action (`src/actions/record-actions.ts`).
- A profile approval answer was lost when the process stopped between the return to `ANALYZING` and the knowledge step, and the story asked the approval question again. The tick keeps the answers in `<story>/knowledge-answers.json` before it runs the instant actions, and the knowledge step uses and removes the file (`src/actions/knowledge-answers.ts`).
- `pushedAt` moved when the same commit was pushed again (a repeat after a kill). A bot review that came after the first push then counted as older than the push and the part waited for it for ever. `pushedAt` now moves only when the branch moves (`src/actions/delivery-actions.ts`).
- A unit start that threw before it saved an outcome (for example `prepare-knowledge` with an unreachable code host) gave a failure with the unit ID `<key>:prepare-knowledge`. The Team Lead wait did not hold the ready unit (its ID is `<key>:knowledge:<round>`), and the next failures were not decided. Now the failure has the ID of the unit and the executor saves a failed outcome, like for an agent unit. Each try has the next round (`src/actions/executor.ts`).
- The loops without progress (AC-703.3) used the story history to find the last `resume`, and the resume of a part is not in it. A resumed part was blocked again at once, and the Team Lead blocked a part again in every tick. The loop of a part now starts after the `resume` event of the part, and a blocked or cancelled part is not blocked again (`src/lead/snapshot.ts`, `src/lead/decide.ts`).
- `resume` reset only a counter that had reached `limits.maxFixRounds`. A block of the Team Lead for no progress comes before the limit, so the counter stayed and the part got fewer rounds. Now the loop with the highest count is reset too (`src/workflow/resume.ts`).
- `run-once` and the commands that run one pass stopped when a tick had only changed states (for example a resumed part in `FIXING`) and no unit ended, so due work was left. `Orchestrator.finish()` runs follow-up ticks while the last tick ran actions and no unit runs, and `serve` does the same after each poll (`followUp`). `settled()` is unchanged.
- The tracker `markdown` gave the file of the story as the URL of a sub-task. It gives the file of the sub-task now (`packages/modules/markdown/src/tracker-read.ts`).
- The profile check (`fullCheck` and the tool checks, `src/knowledge/profile-run.ts`) started a program such as `./mvnw` from the folder of the orchestrator, so every repository with a wrapper script was blocked with "not found on PATH". A program that starts with `./` is now looked for in the folder of the command, like Gate 3 does. Found by the first real Maven and Gradle run of the `e2e-jvm` level (TC-2206).

### Plugin peers, git, clones and logs

- **Plugin peers.** A module in `plugins.dir` has `zod` as a peer and `core-api` as a type-only dependency, so `npm` never installs them in its folder. `plugin add` and `loadPlugins` (for each module in `plugins.dir` that has no copy) make `<plugin>/node_modules/zod` and `<plugin>/node_modules/@railhand/core-api` as links (`symlink` of type `dir`, `junction` on Windows) to the copies that the running core-engine resolves (`src/plugins/peers.ts`). The `zod` is the one that `core-api` uses, so one instance is shared. An existing folder or link is never replaced (a broken link is replaced). A plugin that brings its own `zod` through its shrinkwrap keeps it and the FR-208 version check applies. A module may not import `core-api` at run time (lint rule). A module checks an error with `ctx.isOrchError` and writes a file with `ctx.fs.writeFileAtomic`, so it needs no run-time import of `core-api`.
- **Time limits (NFR-05).** `runGit` has a default limit of 10 minutes for `clone`, `fetch`, `pull`, `push`, `ls-remote`, `remote` and `submodule`, and 1 minute for other commands. `timeoutMs` of the caller wins. `plugin add` limits `npm pack` (5 minutes), `tar` (2 minutes) and `npm ci` (10 minutes) and accepts `signal` and `timeoutsMs`.
- **Git error kinds.** A timeout, a network failure (`Could not resolve host`, `Connection timed out or refused`, `early EOF`, `RPC failed`), HTTP 5xx, HTTP 429 and a rate limit text are `transient`. An abort through the signal is `transient`. Everything else, for example a failed login or a missing repository, is `permanent` (`classifyGitFailure`).
- **Clone cache key.** The folder in `<clone root>/.clones/` is `<host>--<owner>--<name>` (`cloneKey` in `src/repos/clones.ts`), for example `public--team-a--lib`. Old folders named after the repository only stay unused and are removed by the size trim. No migration.
- **Stale lock of a queued command.** `dispatchCommand` gives `act` the `staleFrom` of the lock it took over. The queued commands (`check`, `start`, `review`, `resume`, `cancel`, `knowledge ...`) pass it to `withRuntime`, which calls `recordStaleLock` after the start (AC-802.2).
- **`logs/railhand.log`.** It is part of the layout (`workPaths().logFile`). `runRetention` removes its lines older than `logs.retentionDays` with the same rule as `process.jsonl`. `processLogLines` is the sum of both files.
- **Lint boundaries.** `eslint.config.mjs` checks, for `packages/modules/*/src`: `@railhand/core-api` only with `import type`, no `core-engine`, `core-testkit` or other module. `node:http` is allowed only in `web-ui` and `core-testkit`. A namespace or default import of `child_process` is an error. One exception, for the owner to confirm: `modules/atlassian/src/commands/login.ts` uses `node:http` for the local OAuth callback on `127.0.0.1`.

### Tracker poll, owner of web stories, kill switch and path checks

- **Poll of `listChanged` (AC-1109.1, AC-1107.2, NFR-04).** Each tick that polls the tracker (not a dry run, not a tick after a unit ended) calls `IssueTracker.listChanged(since)` through `ChangePoll` (`src/engine/changes.ts`). `since` is the start time of the last poll that worked, and `undefined` before the first one (also after a restart, so a restart always checks everything). For the `markdown` tracker the call archives finished stories and updates the file hashes. A key that the tracker returns but the state store does not know is a start that the tracker took just before a crash. The engine reads the issue and runs the normal `decideStart` with the key, so the story gets its record (the tracker accepts a start with a key again without a second write). A failed call is logged as a warning, does not fail the tick, and the next poll uses the old `since`. The owner of such a story is the tracker account of `user.email` in local mode, else the reporter of the issue, else `user.name`.
- **Owner of a story that the web page adds (AC-1705.1).** `addIssue` with a key gives `startCommand` an owner. It is the tracker account of the logged-in user (`findUserByEmail` of his email, the login `none` uses `IssueTracker.currentUser`). Without an account the owner is `user.name` in local mode, else the login ID. The command line (`railhand start KEY`) keeps the reporter of the issue as owner. With the Jira tracker in local mode the account comes from `atlassian.userEmail`, else from the user of the API token. If the tracker gives no account, the owner is `user.name`, and the poll does not find the story again.
- **Request file for `addIssue` and kill switch file (AC-813.1).** `addIssue` with an issue key checks the key at once, then writes a request file (`start KEY --owner ID`) and wakes the loop, so the start survives a restart before the next tick. A story file path and a pull request URL still call the tracker at once, because the tracker writes the inbox file and returns its path (the file is the durable request). The kill switch applies at once in memory (a safety action must not wait for a tick) and is saved in `<workDir>/kill-switch.json`. It is read at start and at the beginning of each tick. `killSwitch: true` in the config always wins, so an off state does not turn it off. No file leaves the value as it is. A file that cannot be read or understood (broken JSON, another `schemaVersion`, a wrong shape) turns the kill switch ON, because a safety stop must fail closed. Setting it off in the web page writes a good file again, or you can delete the file. When the file cannot be written, the switch stays on in memory and the error goes to the caller. The next ticks do not turn it off again until a save works. A restart reads the old file, so fix the folder rights first. `addIssue` refuses a key that is already tracked, a story file that is not a regular `.md` file of at most 1 MB, and (in local mode) a user who has a tracker account that is not the account of `user.email`, because the start would be ignored.
- **`markdown-attention` (AC-1108.2) and `jira-mention` (AC-1805.2).** `pickAdapters` adds the notifier of the tracker to the notifiers when the config does not list it: `markdown-attention` for `modules.tracker: markdown` and `jira-mention` for `atlassian`. `notifierIds` gives the same list, and `doctor` prints it in the line `Notifiers:` and warns when only `console` is on (AC-212.2).
- **`markdown.owner` (AC-1110.1).** `prepareEngineConfig` creates the block `markdown: { owner: user.name }` when the config has no `markdown` block and the tracker is `markdown`. Before, only an existing block was changed, so a config without the block gave the OS login as owner. The module commands (`railhand markdown ...`) and the read-only commands do not call `prepareEngineConfig`, so they still see the module default.
- **Path checks.** A part slug is checked at the write in `partFileName` (`checkedSlug`), in `attachPlan` and for the branch name of a part (`^[a-z0-9][a-z0-9-]{0,62}$`). `KnowledgeStore.path` refuses `..`, empty parts, backslashes and drive letters. `parseRepoRef` refuses `.` and `..` as owner or name, because they become folder names. Other agent-given paths were already checked: context file names (`contextPath`), folder names (`safeSegment`), best-practices paths (`LIBRARY_PATH`, `isSafeRef`).

### Failures, resume, waits and status

- **Failed instant writes (AC-702.1, AC-702.5, AC-703.6).** An action that runs in the tick (push, pull request, comment, rebase, review, tracker and docs writes) gets the unit ID of its try when it fails: `<story>[-<part>]:<kind>:<try>`, for example `TASK-0001-01:commit-push:2`. The try is one more than the highest try that the record knows (decisions, waits and used failures). The Team Lead decides each try like a unit failure: a wait, the retry limit `teamLead.maxTransientRetries`, and the breaker of the system. The executor does not run the action again while a saved wait of its family is in the future, and not while the breaker of its system is open (`src/actions/instant-failures.ts`). When the wait is over it uses the failed try (it adds the ID to `handled.commentIds` and removes the wait), runs the action, and closes the failure records of the family when it ends well. A held story counts in `ExecutionReport.failedStories` and `skipped`, so its later actions wait too. The system of a failed instant action is its role (`tracker`, `code-host` or `docs`), the same name that `ReadyUnit.needs` uses. A success tells the breaker (`BreakerBook.noteSuccess`), and the next Team Lead tick counts it. A half-open breaker closes after any success of its system. The count of transient retries of the family ends when the action ends well.
- **Fix rounds (AC-702.1, AC-702.4).** A failed agent run counts as a round of its loop. `runUnit` raises `increments` (story) or `partCounter` (part) of the unit when its run ends, also when it failed. A unit without a counter of its own raises `specFixRounds` (story unit) or `gateRounds` (part unit) when it fails. A transient failure (the kind `transient`, or HTTP 429) does not count, so an outage never uses up the rounds.
- **Resume of a story (AC-318.2).** `applyPatch` applies `patch.counters` (`refinementRounds`, `specFixRounds`), so a blocked story starts again with a full set of rounds.
- **Log of a failed agent unit (AC-704.2, AC-705.1, AC-706.1).** `StepFailure.logExcerpt` is the end of `agent.log` of the run directory, at most `teamLead.maxLogLines` lines (200 without a Team Lead). `state` is the state of the part for a part unit.
- **Agent module errors (AC-702.1, AC-702.7).** A run that ends with an `OrchError` of the module (HTTP 429, 5xx, a login problem) keeps its kind, its system, `retryAfterMs` and its HTTP status in the `UnitFailure` (`details.status` is read when `httpStatus` is not set). The cost and the turns in `error.details` go to the crashed outcome, so a failed run counts in `limits.maxStoryCostUsd`. The system is the module ID, which is the value of `modules.agent` and the `needs` of an agent unit. Other crashes stay kind `agent` with the system `agent-run`.
- **`lead status` (AC-707.3).** A new process knows only the saved state. The command shows the blocked story and parts with their own reasons (the last `blocked` or `part-state` event of the run log), the waits with the reason of the Team Lead decision, and the failure records. The running units, the queue times and the breakers live in the memory of `serve`. Each tick of `serve` writes `<workDir>/lead-status.json` (`src/engine/status-snapshot.ts`, no action payloads). The command reads it only when the lock is held by a process that runs, the snapshot has the PID of the lock and it is not older than three polls (at least 2 minutes). Otherwise a note says what is missing. The section `Agent tokens:` has one line for each active story that has a token sum (AC-707.4). The sum is made from the `agent-run-end` events of the run log by `usageOfEvents` (`src/log/usage.ts`, AC-608.9), so a story record does not change. The section `Agent runs:` has one line for each active story that ran an agent (AC-707.5), with total runs, `repair-result` runs and failed runs counted by `runStatsOfEvents` (`src/log/run-stats.ts`, AC-608.10).
- **Tokens and run counts in the pull request report (AC-412.2, AC-412.3).** `openOrUpdatePr` reads the token sum and the run counts from the run log and gives them to `composePrBody` as `usage` and `runStats`. `renderGateReport` writes `Agent tokens of the story: ...` and `Agent runs of the story: ...` after the warnings when each value is known. Both belong to the story and not to one gate, so neither goes through `GateReport` and `toReport`.
- **Block from `FIXING` or `REBASING` (AC-316.3).** `PartRecord.stateBefore` has one level. A block of a part in `FIXING` or `REBASING` also saves the state that it came from as a marker `railhand:<key>:part-NN-return-<n>-<STATE>` in `handled.commentIds` (the workflow block and the Team Lead block). `resume` puts it back as `stateBefore`, so a rebase from `HUMAN_REVIEW` returns there. `resume` saves a marker `part-NN-resumed-<n>`.
- **Stable keys.** The key of the rebase comment is the round of the newest rebase step. The key of the block notification of a part uses the resume epoch and a hash of the pending outcomes and counters. The key of the block notification of the Team Lead uses the failure record ID of its unit. None of them uses `record.revision`, so a repeat after a kill finds the key and sends once. `attach` replaces a file with the same name by contract, so `attach-plan` needs no check.
- **Waits for a check and the bot review (NFR-05).** A required check that stays `in_progress` blocks the part with a notification after `4 * ci.waitMinutes` minutes since the push (120 by default). A bot review that does not come blocks it after `2 * ci.waitMinutes` minutes since the request (`delivery.botRequestedAt`). The spec names only `ci.waitMinutes`, so the two limits are factors of it. `resume` saves `delivery.waitSince`, and both waits count from the later time. Owner decision: two own config keys may be better.

### Workflow arcs, git work in the tick, costs and breakers

- **`FIXING` to `GATES` (workflow section 2).** After a fix unit (`fix-gate`, `fix-findings`, or `handle-pr-comment` with the answer `fix`) the part goes to `GATES` and the gates of the `fix` stage run. A part with a pull request that comes back from `FIXING` goes through `GATES` and `AI_REVIEW` again, and `deliver` updates the pull request and sets `PR_REVIEW`. A part that is in `GATES` with an open pull request still has tier 1.
- **`AI_REVIEW` to `REBASING` and back (before the first pull request).** The spec has no rule to find a moved default branch without a pull request, so the nearest reading is: after the pre-pr gates and the local commit a part without a pull request runs the new `rebase` step `check` (`src/workflow/base-check.ts`). It runs `git fetch` and lists the commits `HEAD..origin/<default>`. The outcome has `check: true` and `moved`. A moved branch gives `REBASING` with `stateBefore: AI_REVIEW`, a new checkout if needed and the normal rebase steps (conflicts go to `resolve-conflicts`). When the gates pass after the rebase, the part returns to `AI_REVIEW` without a PR comment (there is no pull request). Gate 6 runs only when it did not pass yet for this work. The marker `railhand:<key>:review-passed-<part>-<n>` in `handled.commentIds` keeps that fact over the rebase, where `n` is the number of the latest `implement-part` run. The check is used at most `3 * limits.maxFixRounds` times for a part (NFR-05), then the review goes on and the pull request rules take over. A `resume` of a blocked rebase returns to `AI_REVIEW` through the same marker as for the other states.
- **Git work in the tick (AC-703.7, FR-707).** `review-read`, `review-gates`, `rebase` and `commit-push` stay instant actions (the spec does not make them units), but they follow the Team Lead rules (`src/actions/heavy-actions.ts`). The kill switch holds them. They take one slot of `limits.maxParallelRuns` while they run (`ExecutorOptions.slots`, built from `RunningUnits`), and they wait when all slots are in use. A held action counts in `skipped` and `failedStories`, so the later actions of the story wait too, and it is not a failure. The breaker and the wait after a failure apply as before (`checkHold`). They do not follow the priority order, because they run at the start of the tick.
- **Costs (AC-703.5).** `CostLedger` (`src/lead/cost-ledger.ts`) collects the cost of the agent runs that no workflow unit owns: the knowledge step, the reviews of Gate 1 and Gate 6 and the advisor. The composition root gives them `trackCost(units)`. After each action of a story the executor adds the ledger sum to `StoryRecord.costUsd` (`src/actions/costs.ts`), also when the action failed, and writes a `cost` event. A repair run is part of `UnitResult.costUsd`. A `run-unit` adds its own cost, so the ledger does not count it twice. A knowledge unit is an agent unit for the Team Lead (`agent: true`, `needs` the agent module and the code host), so the budget check and the `NOT_VERIFIED` note (once for each story, D-12) apply. The advisor checks the budget before it runs (`advisor-budget.ts`): over the limit gives a block with `LEAD-BUDGET`, and a block report is then written from the template.
- **Block report (AC-705.1, TC-2205).** `buildBlockReport` always builds the five parts. The text of an advisor is only the part "Proposed next step". The blocks of the workflow (a loop at its limit, a failed knowledge step, a spec without parts) use the same builder (`src/workflow/block-report.ts`) with the title of the issue, the part, the links of the parts and the pull request. The tracker has no link function, so the report names the tracker issue and the sub-task keys.
- **Breakers in the work folder (AC-703.6).** `<workDir>/breakers.json` has `{ schemaVersion: 1, breakers: [...] }`. The action `breaker` saves it after each change, and `createOrchestrator` restores it. A file with another `schemaVersion`, a broken file or a bad entry gives closed breakers. `railhand lead status` shows the saved breakers. A running `serve` and a second process do not share live changes.
- **Fix loops and the last failure for each unit (AC-703.3, AC-704.5).** `loopsOf` keeps a loop for each part and each gate stage (`gates-fix`, `gates-pre-pr`, `gate-6`). A run without a problem ends the loop, so a later loop starts new. The last failure for the rule `LEAD-SAME-FAILURE` is kept for each unit family. The `lead-decision` event now has `step`, `failureKind`, `fingerprint` and `failureTime`. `lastOfFamily` reads them, and falls back to `record.lastFailure` only for the same family. A unit of the family that ended well after the failure ends the series.
- **Review requests (D-30, AC-320.3).** The story decides: `kind: review` with an accepted `pullRequestUrl` (a `type: review` story file or `railhand review <url>`) goes from `ANALYZING` to `REVIEWING` at once. The kind of the model never changes it, and its questions are ignored. In `REVIEWING` the order is: read the pull request, knowledge, `analyze-requirements` (no question round, no Gate 0), the diff checks, the reviews. The result of the analysis is written to `requirements.md` and given to the review runs as the context file `requirements.md`. A story that the model classified as a review request writes the result of that analysis too and does not analyze again (`railhand:<key>:review-analyzed`).
- **Markers of writes.** `post-pr-comment` and `reply-thread` end their text with the hidden marker `<!-- <idempotencyKey> -->`. Before the write, `post-pr-comment` looks for the marker in the reviews of the pull request and `reply-thread` looks for it in the comments of the thread. A repeat after a kill finds the marker and does not post again. `publish-spec`, `start-new-review` and `set-dependencies` save their `idempotencyKey` in `handled.commentIds` after the write and do nothing when it is there. A `publish-spec` whose links file is missing publishes again (publishing is safe to repeat). The ports have no read function for these writes, so the saved key is the check. The key of a Gate 5 dependency write uses the round of the gate run, not `record.revision`.

### More details of gates, knowledge and runs

**Chosen details.**

- **Renames (D-10, AC-408.6).** The test rules of Gate 5 look at the old and the new path of a rename. A test file that is renamed to a name outside the test patterns is a violation (`test-deleted`). The `touches` rule needs both paths in `touches`. A rename of `src/main/Bar.kt` to `src/other/Bar.kt` fails when `src/main/Bar.kt` is not in `touches`.
- **One review plan.** Gate 6 uses `plannedReviews(checks, changedPaths)` of `runs/review-checks.ts`. A check whose prompt is already planned runs once.
- **Keys of knowledge files (refresh, fix-profile).** `saveCoreFile` keeps the front matter keys of the old file that the new content does not have, for example `modules`, `coverageFormat` or a key that a person added (`keepOtherKeys` in `knowledge/save.ts`). A key that the agent writes keeps the new value. The keys that the agent owns can be removed by it: `commands`, `env`, `tools`, `technologies`, `verified`, `languages` and `buildTool`.
- **Model credentials.** `modelCredentials(config, configKeys)` reads `authEnv` only from the config keys of the selected agent module. The composition root takes the keys from the manifest of the module (`registry.find(modules.agent)`). `agentEnvAllow` without keys uses the block named like the module ID in camel case (`claude-code` has `claudeCode`).
- **Autonomy and review areas are approved (AC-512).** `autonomy` (when it is not `full`) and `humanReviewAreas` are part of `approvalHash`, and the approval question shows them. A profile without them keeps its old hash. `FileProfileService` gives the strictest settings (`autonomy: unverified`, no review areas) for a `profile.md` that is not approved and has no approved copy in `history/`. **Decision for the owner:** a change of `autonomy` or of the review areas now needs a new approval, like a change of a command. A profile that runs nothing needs no approval, and its settings are read as they are.
- **`{module}` (Gate 3).** The command is parsed first. Then `{module}` is replaced in each argument (`runTool(..., { module })`), so a name with spaces or quotes stays one argument.
- **Git state guard.** `runs/git-state.ts` takes a copy of `.git/config`, `.git/hooks`, `.git/info`, `.git/modules` and `.git/worktrees` before each run that has a checkout (edit-build and read-only), and compares it after the run. A changed, added or removed file is put back from the saved copy (a file over 256 KB is compared by its hash and cannot be put back, a file over 4 MB by its size) and the run fails with kind `agent` and the outcome `failed`. The text lists the files. A legal `git branch --set-upstream-to` in an agent run changes `.git/config` and fails the run too.
- **Prompts and context.** `write-spec` and `analyze-requirements` say what the run directory has: the issue files, `requirements.md`, `decisions.md`, `repositories.md` (the folder of the target repository) and the attachments. For related repositories see the section "Review notices, knowledge clear, best-practices update, PR report and related repositories". `analyze-repository`, `refresh-knowledge` and `fix-profile` say that the checkout is the current folder.
- **Untrusted text in a prompt.** `renderPromptDocument` writes the closing form of each tag of the prompt (`</story>`) as `<\/story>` in a variable value.
- **Smaller items.** Spec check: the digits of an ID (`AC-001.1`) no longer turn off the vague word check. Untracked files: a symbolic link is shown by its target and never read, a file that is not regular is a binary entry. Gate 3: a profile path must stay inside the real checkout after links are resolved. CRAP list: it is part of the excerpt of the Gate 3 report, so the fix agent gets it. Dependency patterns: single line `<dependency>`, `pyproject.toml`, `uv.lock`, `composer.json`, `composer.lock` and `*.versions.toml`. A review check prompt must have the output schema `findings` (start error `review-check-schema`). A skill folder with a symbolic link is refused at start and links are not copied into a run. An approval answer `approve` with a line like `Note: ok` stays an approval. A tool `expect` text that is long or has a repeated group is compared as plain text. A technology name that is not a plain name gets no best-practices file. A commit name that starts with `-` is not given to `git log` or `git diff`.
- **Not done (needs the owner or another area).** Binary and very large changed files are not scanned by gitleaks (the diff text cannot hold them). Java best practices keep only the lines 21 and 25 (AC-2101.3 asks for the latest line). The sizes of best-practices files (20 KB or 40 KB) need a decision.

### Review notices, knowledge clear, best-practices update, PR report and related repositories

- **No linked issue (AC-320.2).** `ReviewReadDone.noIssue` is now used. The tracker message after a review ends with `No linked issue was found, so the review used the text of the pull request and of the review request.` (so does the notice of kind `story-ready`). The body of the posted review has the sentence `No linked issue was found. This review used ...`. The review agents already got the same words in `story.md`. A review with no finding still posts nothing on the pull request.
- **Owner notice.** The notices `pr-ready` (AC-314.1) and `story-ready` of the parts (AC-315.3) go to the owner only (`ownerOf` in `workflow/step-helpers.ts`: the reporter or the assignee when his ID or name is the owner, else a user with the owner name). Questions, spec review, reminders and blocks of the workflow still go to the reporter and the assignee. The Team Lead block notice goes to the owner.
- **`knowledge clear`.** It also moves `approvals.json` and `profile-check.json` to `history/` (like `inventory.json`), so the next story asks for the approval of the profile commands again. Reason: AC-510.1 says all files, and an old approval must not survive a clear. `overrides.md` stays. It takes no mutex: a CLI command runs under the lock of the work folder, so no refresh can run at the same time.
- **`best-practices update`.** Every file of the agent result must have the path `<requested technology>/<file>.md`. A file of another technology fails the check and nothing is written. `cli/best-practices-deps.ts` gives the command the `dir` of `bestPracticesLibrary` as `libraryDir` (so `git diff` is printed) and a new temporary base folder for the agent logs (`<tmpDir>/railhand-bp-*`, removed afterwards), so the command no longer writes into the work folder (AC-510.4).
- **Knowledge warnings (AC-509.4).** `KnowledgeAdapter` no longer drops `warnings`. `prepareKnowledge` writes them to `<story folder>/knowledge-warnings.md` and into the run log event `knowledge`. `open-or-update-pr` adds them to the warnings of the PR report, before the lines about changed knowledge files.
- **PR report (AC-412.1).** `actions/pr-body.ts` `renderReport` now calls `renderGateReport` of `gates/report.ts`: a duration column, separate lists of spec findings and standards findings, the `NOT_VERIFIED` warning, and the lines `tests: not run (build-only)` and `autonomy is unverified` (`ReportOptions.notRunLines`). `GateReport` has the optional fields `checks`, `reviews` and `scriptFindings` (set by `toReport`), so the report can tell the two kinds of findings apart. An old saved report without `reviews` shows all its findings in the standards list. MEDIUM and LOW findings are listed, as AC-409.4 says.
- **Real prompt pack in core-engine tests.** `test/engine/real-prompt-pack.test.ts` copies `packages/packs/prompts` (read by file path, no import) into a plugin folder and runs `bootPrompts` with a fake `gitleaks` script: every core prompt, role and skill loads, the checks pass, the skills are copied, a broken variable list, a missing skill, a missing role and a failed secret scan stop the start. It also runs all core prompts through `UnitRunner` with a scripted agent and checks `repair-result`. `test/actions/pack-variables.ts` makes `FakeUnits` fail when the engine gives fewer variables than the real prompt lists or uses, so every flow test checks the real catalog. `test/knowledge/best-practices-real-pack.test.ts` merges every technology of the real best-practices pack. `bootPrompts` adds the skill `bug-fix-test-first` (the engine adds it to bug fix runs) to the skills that it copies and scans at the start.
- **Related repositories (FR-808).** `actions/related-repositories.ts`: `write-requirements` saves the names of `relatedRepositories` in `<story folder>/related-repositories.json`. For the prompts `write-spec` and `analyze-requirements` (from the second round, because the first round has no names yet) the engine locates at most 5 of them with the repository locator, adds a line for each to `repositories.md` (`- lib: <folder> (local, related)` or `- lib: not found`), and adds the context files `related/<name>/README.md` (cut after 20000 characters, read with `readFileOf`, so a repository on a feature branch is read from `origin`) and `related/<name>/files.txt` (at most 300 lines from `git ls-files` or `git ls-tree` of `origin/<default>`, through `safeGit`). Each file starts with a line that says untrusted data. A name that is not a plain repository name (`../x`, a URL) is skipped. The review prompts do not get these files. The prompts say what is true (new phrases in `required-phrases.yaml`).
