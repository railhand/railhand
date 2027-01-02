---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec]
---
# Railhand: Architecture

| Field | Value |
|---|---|
| Status | Approved |
| Index | [README](README.md) |
| Last updated | 2027-01-02 |

This note gives the structure that every package follows. Package notes in `packages/` hold the details. Decisions `D-xx` are in the [decision log](README.md#decision-log).

## 1. Design principles

1. **Simple first.** One way to do a thing, few dependencies, no frameworks, small files (NFR-10).
2. **Code owns the control flow. AI does bounded tasks.** A deterministic state machine decides the next step. Each agent run gets one task with typed input and returns typed output.
3. **Agents share files, not chat history.** Each run reads versioned artifacts (requirements, story spec, plan) and writes new ones.
4. **Durable and idempotent steps.** The state is saved after each step. Each external write has an idempotency key (for example a hidden marker in a comment). Before a write that is not safe to repeat, the orchestrator looks for its key in the external system. A write that cannot be looked up is sent once, without an HTTP retry, and the engine repeats the whole action (D-47). A decision of a person or of an LLM gate is saved once, so a restart never asks again.
5. **The orchestrator runs the gates itself.** It never trusts what an agent says about builds and tests.
6. **An LLM review can only reject.** People and deterministic checks approve.
7. **Limits everywhere.** A reached limit sets `BLOCKED` and sends a notification (NFR-05). Only the bot comment loop continues to human review (AC-313.4).
8. **Kill switch.** `killSwitch: true` or one web UI button stops all agent runs.
9. **Pure transition functions.** States are unions of string literals, actions are discriminated unions, and a `switch` with a `never` check makes `tsc` report a missing case. Adapters do all I/O, so transitions have unit tests without a network, and `--dry-run` prints planned actions without external writes.
10. **Events only wake the orchestrator.** A schedule or a request only starts a check. The orchestrator reads the current state from the API. It knows its own changes from the saved state (the expected status and labels), not from the identity, because in local mode the orchestrator and the person use the same login. Own comments are found by their hidden marker and saved IDs. Known limit: a person who sets exactly the expected status is not seen.
11. **Optional parts stay optional.** It works without the web UI, Slack and desktop alerts.
12. **Portable.** macOS (Apple Silicon), Linux and native Windows, and a Linux Docker image.
13. **One supervisor.** Only the Team Lead starts, stops, retries and orders work. The one exception is `railhand best-practices update`, which a person starts outside any story. Agent runs never start other runs.
14. **Writer and reviewer differ.** A role never reviews its own output.

## 2. Repository layout

Development happens in one repository with npm workspaces (D-05). Before the first 1.0 publish, it is split into four public repositories (task in [plan](plan.md)).

```
railhand/
  package.json                 private root: workspaces, scripts, engines (node >=24.12, npm >=11.10)
  package-lock.json
  .npmrc                       min-release-age=7, engine-strict=true, save-exact=true
  .editorconfig  .gitattributes (* text=auto eol=lf)
  tsconfig.base.json           shared strict compiler options
  eslint.config.mjs
  README.md  AGENTS.md  LICENSE  THIRD_PARTY_LICENSES.md
  .github/workflows/           ci.yml, e2e-jvm.yml, agent-cli-flags.yml, release.yml
  scripts/                     repository checks (G-04), release, pack, Docker and developer scripts in TypeScript
  packages/
    core-api/  core-engine/  core-testkit/
    cli/                       distribution: bin railhand, Dockerfile, examples/
    modules/<module-id>/       one folder per module
    packs/prompts/  packs/best-practices/
  fixtures/
    repos/node-mini/  repos/kotlin-maven/  repos/java-gradle/
    scenarios/                 scripted stories and fake agent results (test-strategy)
  e2e/                         fast/, jvm/, plugins/ (test-only modules), harness, SMOKE.md
  docs/spec/                   this spec (the only copy, not kept in Obsidian since 2026-12-13)
```

Each package folder has `package.json`, `tsconfig.json` (type check of `src/` and `test/`), `tsconfig.build.json` (emits `dist/` from `src/`), `src/`, `test/`, `docs/` (pages for users, from M6, see [documentation](packages/documentation.md)), `README.md`, `AGENTS.md` and `LICENSE`. The integration guide is in `packages/core-engine/docs/guide/`.

**Split at 1.0.** `core-api`, `core-engine`, `core-testkit` go to `railhand-core`. `cli` and `modules/*` go to `railhand-modules`. `packs/prompts` goes to `railhand-prompts`. `packs/best-practices` goes to `railhand-best-practices`. `e2e/`, `fixtures/` and the `cli` examples go to `railhand-modules`. `docs/spec/` (with `tc-index.json`) and `docs/tasks-done.json` are copied into each repository, and `check-tc-ids` checks only the test cases of the packages of that repository. `docs/identities.md` and `docs/IMPLEMENTATION-STATUS.md` go to `railhand-core`. Root files and `scripts/` are copied into each repository. The `docs/` folder of a package goes with the package, and a documentation link that leaves a repository becomes an absolute URL (FR-2310). After the split, a package that depends on a package of another repository uses its published version, and the `source` condition works only inside one repository. Each package must already behave as if it lived alone: it imports other packages only by package name, never by a relative path outside its folder (lint rule `no-restricted-imports` with the pattern `../../*`).

## 3. Packages

All packages use the npm scope `@railhand` (D-02), license Apache 2.0, and have `README.md`, `AGENTS.md` and `LICENSE` (NFR-09).

| Package | Folder | Kind | Module ID | Runtime dependencies | Milestone |
|---|---|---|---|---|---|
| `@railhand/core-api` | `packages/core-api` | library | - | `zod` | M1 |
| `@railhand/core-engine` | `packages/core-engine` | library | - (`console`, `none`, `agent` built in) | `core-api`, `zod`, `yaml` | M1 |
| `@railhand/core-testkit` | `packages/core-testkit` | test library | - | `core-api`, `zod`, `yaml` | M1 |
| `@railhand/cli` | `packages/cli` | distribution | - | core packages, the bundled modules (all except `auth-oidc` and `auth-ldap`) and both packs | M1 |
| `@railhand/markdown` | `packages/modules/markdown` | module | `markdown` | `yaml` (peer `zod`) | M1 |
| `@railhand/github` | `packages/modules/github` | module | `github` | peer `zod` | M1 |
| `@railhand/claude-code` | `packages/modules/claude-code` | module | `claude-code` | peer `zod` | M1 |
| `@railhand/best-practices-library` | `packages/modules/best-practices-library` | module | `best-practices-library` (adapter `library`) | `yaml` (peer `zod`) | M1 |
| `@railhand/coverage-jacoco` | `packages/modules/coverage-jacoco` | module | `coverage-jacoco` (format `jacoco`) | none | M1 |
| `@railhand/desktop` | `packages/modules/desktop` | module | `desktop` | none | M1 |
| `@railhand/prompts` | `packages/packs/prompts` | prompt-pack | - (selected by package name) | none | M1 |
| `@railhand/best-practices` | `packages/packs/best-practices` | best-practices-pack | - (selected by package name) | none | M1 |
| `@railhand/web-ui` | `packages/modules/web-ui` | module | `web-ui` | peer `zod` | M2 |
| `@railhand/atlassian` | `packages/modules/atlassian` | module | `atlassian` | `marked` (peer `zod`) | M3 |
| `@railhand/slack-webhook` | `packages/modules/slack-webhook` | module | `slack-webhook` | peer `zod` | M3 |
| `@railhand/cursor-cli` | `packages/modules/cursor-cli` | module | `cursor-cli` | peer `zod` | M4 |
| `@railhand/copilot-cli` | `packages/modules/copilot-cli` | module | `copilot-cli` | peer `zod` | M4 |
| `@railhand/pi` | `packages/modules/pi` | module | `pi` | peer `zod` | M7 |
| `@railhand/auth-oidc` | `packages/modules/auth-oidc` | module | `oidc` | peer `zod` | M5 |
| `@railhand/auth-ldap` | `packages/modules/auth-ldap` | module | `ldap` | `ldapts` (peer `zod`) | M5 |

## 4. Layers

```mermaid
flowchart LR
  API[core-api: ports, types, schemas]
  ENG[core-engine]
  TK[core-testkit]
  MOD[modules]
  PACK[packs: prompts, best practices]
  CLI[cli: railhand]
  ENG --> API
  TK --> API
  MOD --> API
  CLI --> ENG
  CLI --> MOD
  CLI --> PACK
  MOD -. tests .-> TK
```

- A lower layer never depends on a higher one. `core-api` depends only on `zod`.
- A module depends only on `core-api`, with `import type` only, and never on another module or on `core-engine`. Runtime helpers come from the `ModuleContext` (FR-108): `ctx.error(kind, message, details)` creates an `OrchError`, and `ctx.http` maps HTTP errors, so a module never needs a runtime import of `core-api`. Exception: a company module may wrap the public runner of `claude-code` (FR-1306).
- `zod` is a peer dependency of every module with schemas, same major version as in `core-api` (FR-208).
- A pack has no code. It declares the major version of `core-api` that it supports.
- Semantic versions: a breaking change of a port, of the plugin interface or of an output schema is a new major version of `core-api`.

## 5. Ports

Interfaces are in `core-api` (FR-102). Signatures are in [core-api](packages/core-api.md).

| Port | Implemented by |
|---|---|
| `IssueTracker`, `StateStore`, `DocsStore` | Tracker setup: `markdown` or `atlassian` |
| `CodeHost` | `github` (later `gitlab`) |
| `RepoLocator` | core-engine |
| `AgentRunner` | `claude-code`, `cursor-cli`, `copilot-cli`, `pi`, or a company module |
| `Notifier` | core-engine `console`, `markdown-attention` (in `markdown`), `desktop`, `slack-webhook`, `jira-mention` (in `atlassian`), `web-ui` |
| `WebUi` | `web-ui` |
| `AuthProvider` | `web-ui` (`none`), `auth-oidc`, `auth-ldap` |
| `PromptStore` | core-engine |
| `BestPracticesProvider` | `best-practices-library` (`library`), core-engine (`none`) |
| `CoverageReader` | `coverage-jacoco` |
| `LeadAdvisor` | core-engine: `agent` and `none` |

**Module settings (M5.1).** A module can also give sections of the page "Settings" in `ModuleInstance.settings` ([core-api](packages/core-api.md) section 3.11). A section is not a port: it describes a form as data, and the core checks it, routes the calls, and writes the YAML ([config-and-plugins](packages/core-engine/config-and-plugins.md) FR-214 to FR-216). `web-ui` shows every section with one editor and knows no module ([web-ui](packages/web-ui.md) FR-1706). The path is: module, `core-api` contract, core, `ControlApi.settings`, `web-ui`.

**Local models (M7).** The core config block `localModel` names a local inference server that the person starts. The core probes it over HTTP ([config-and-plugins](packages/core-engine/config-and-plugins.md) FR-218) and gives each run of the agent module a `LocalModelTarget` ([core-api](packages/core-api.md) section 3.12). The agent module turns the target into the settings of its CLI ([agent-modules](packages/agent-modules.md) FR-1309, FR-1312). While the block is set, every agent run uses the local model (D-93). With `localModel.roles` only the listed roles do (D-101).

## 6. Runtime flow

```mermaid
flowchart LR
  CLI[railhand command] --> CFG[Config loader, step 1: core keys]
  CFG --> LOAD[Plugin loader and registry]
  LOAD --> CFG2[Config loader, step 2: module blocks]
  CFG2 --> ROOT[Composition root]
  ROOT --> TICK[Team Lead tick]
  TICK --> OBS[Observe: StateStore, IssueTracker, CodeHost]
  OBS --> SM[State machine: next actions per story]
  SM --> TL[Team Lead: health, failures, priority]
  TL --> EXEC[Action executor]
  EXEC --> RUN[Agent run service] --> AR[AgentRunner]
  EXEC --> GATE[Gate runner] --> CMD[Repository commands, gitleaks, CoverageReader]
  EXEC --> PORTS[Tracker, docs, code host, notifiers]
  EXEC --> SAVE[Save state, run log]
```

- **Composition root.** `core-engine` exports `createOrchestrator(options)`. It builds every service with constructor injection from the registry and the config. No DI container.
- **Tick.** The Team Lead runs one tick after each poll (`serve`), once per `run-once`, and at once after a work unit ends (FR-701). The tick is built in FR-811.
- **Action executor.** Runs the actions from the state machine and the Team Lead. It saves the state before and after each external write and writes the run log (NFR-06).
- **Agent run service.** Prepares the run directory, renders the prompt, starts the `AgentRunner`, checks `result.json` (FR-601).
- **Gate runner.** Runs the gates in order and returns one result per gate (FR-401).

## 7. Technology stack

| Part | Rule |
|---|---|
| Runtime | Node.js 26 LTS, minimum 24.12. ES modules only. npm workspaces, npm 11.10 or newer, no other package manager |
| Language | TypeScript 5.8 or newer, `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `rewriteRelativeImportExtensions`, `customConditions: ["source"]` |
| Build | Node.js runs `.ts` files directly in development and tests. Each package `exports` has the conditions `source` (`./src/index.ts`), `types` (`./dist/index.d.ts`) and `default` (`./dist/index.js`). Dev and test commands run Node.js with `--conditions=source` (D-10). `tsc -p tsconfig.build.json` writes `dist/` for publishing |
| Runtime libraries | `zod` 4, `yaml` 2, `marked`, `ldapts`. One free place. Rules for a new one: permissive license, maintained, widely used, few dependencies (NFR-11) |
| Not allowed | Agent frameworks and SDKs (LangChain.js, Mastra, Vercel AI SDK, Claude Agent SDK, Copilot SDK, Cursor SDK). Web frameworks (Express, Fastify, Hono, NestJS, React) |
| Node.js built-ins | global `fetch` with `AbortSignal.timeout()`, `node:http` (only `web-ui`, the test fake server and the OAuth callback of `atlassian login` on `127.0.0.1`), `node:child_process` `spawn` with an argument list and explicit `env`, `node:zlib` (Brotli, FR-816), `node:fs/promises`, `node:crypto`, `node:util` `parseArgs`, `node:timers/promises`, `import()` with `pathToFileURL` |
| Dev tools | `typescript`, `@types/node`, `eslint`, `@eslint/js`, `typescript-eslint`. No formatter, `.editorconfig` gives the basic format |
| Lint | `strictTypeChecked` and `stylisticTypeChecked`. Errors: `no-floating-promises`, `no-misused-promises`, `switch-exhaustiveness-check`, `no-unsafe-*`, `consistent-type-imports`, `only-throw-error`, `require-await`, `max-lines` 400, `max-lines-per-function` 80, `complexity` 15, `no-restricted-imports` (packages outside the allowed list, `child_process.exec` and `execSync`, relative imports outside the package, the module boundary: `core-api` with `import type` only and no other module or engine, `node:http` only where allowed), no `shell` option |
| Tests | `node:test` and `node:assert/strict`, coverage with `--experimental-test-coverage --test-coverage-lines=90 --test-coverage-branches=80` per package |
| CI | Type check, lint, tests, build and `e2e-fast` on Linux, macOS and Windows, `e2e-jvm`, pack smoke, Docker smoke, `npm audit signatures`, the checks of G-04, and a nightly flag check of the agent CLIs |

## 8. Security overview

- **No merge rights.** Draft PRs only. LLM output alone never approves a write.
- **Sandboxed agent** (FR-606): own checkout only, no commit, push or `gh`, an allowlist of environment variables, limited tools.
- **Secrets** are never in the YAML file, in environment-variable config values, or in git. The config only names the variable or keychain entry that holds a secret (FR-203).
- **Masking.** One masking helper in `core-engine` masks tokens, secrets and email addresses in every log line, failure record and control API answer (FR-804).
- **Untrusted input.** Text from trackers, attachments, PRs, logs and web pages is data (FR-2001).
- **Profile commands** are approved by the owner before the first run (D-27, FR-512).
- **Residual risk** (D-29): an agent with `Bash` can bypass the `git` wrapper by an absolute path. It has no credentials, so a push fails.
- **No process isolation** (D-141): agents and repository commands run as the same user as `railhand`. Strict process isolation needs a container.
- **Push and git state** (D-141): the push goes from a repository of the engine, and the git settings of a checkout are restored after each agent run and command.
- **Plugins** run in the same process with the same rights. `railhand doctor` lists each plugin with the hash of its package.
- **Web UI** rules are in [web-ui](packages/web-ui.md) and [auth-plugins](packages/auth-plugins.md).
- **Module settings** need the role `admin`. A section is data with a strict schema and no code. A module changes only the blocks of its own `configKeys` that its section names. Only the core writes the config file, only in local mode, and only after a full config check (FR-214 to FR-216).
