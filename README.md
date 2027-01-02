# Railhand

**Code-owned workflow orchestration for AI coding agents.**

Turn a local Markdown file or a Jira issue into reviewed draft pull requests. Code controls every state and quality gate. People answer open questions, approve the specification, and review and merge every pull request.

[![CI](https://github.com/railhand/railhand/actions/workflows/ci.yml/badge.svg)](https://github.com/railhand/railhand/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/%40railhand%2Fcli.svg)](https://www.npmjs.com/package/@railhand/cli)
[![GHCR](https://img.shields.io/badge/GHCR-railhand%2Frailhand-2496ED.svg)](https://github.com/railhand/railhand/pkgs/container/railhand)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-24.12%2B%20%7C%2026%20LTS-339933.svg)](package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-ESM-3178C6.svg)](tsconfig.base.json)

**[Guide Index](packages/core-engine/docs/guide/README.md)** ·
**[Architecture](packages/core-engine/docs/guide/architecture.md)** ·
**[Getting Started](packages/core-engine/docs/guide/getting-started-local.md)** ·
**[Configuration](packages/core-engine/docs/guide/configuration.md)** ·
**[Processing Workflow](packages/core-engine/docs/guide/processing-workflow.md)** ·
**[Local Models](packages/core-engine/docs/guide/local-model.md)** ·
**[CLI Reference](packages/core-engine/docs/guide/cli-reference.md)** ·
**[All Docs](#documentation)**

> [!NOTE]
> **Release `0.2.0` is live.** All 20 `@railhand/*` packages are published on [npm](https://www.npmjs.com/package/@railhand/cli) with Sigstore provenance, and the Docker image is published on [GHCR](https://github.com/railhand/railhand/pkgs/container/railhand) (`ghcr.io/railhand/railhand:0.2.0`). Verified in CI on Linux, macOS and Windows (more than `4,000` package tests and `250` script tests), with live end-to-end runs for local Markdown, GitHub, Jira and Confluence, cloud agents, `pi`, and mixed local-model mode. See [docs/IMPLEMENTATION-STATUS.md](docs/IMPLEMENTATION-STATUS.md) and [e2e/SMOKE.md](e2e/SMOKE.md).

## Why Railhand

AI coding agents such as Claude Code, Cursor CLI, Copilot CLI and `pi` handle small tasks well. Without a strict process, they guess requirements, skip tests and edit the wrong files. Railhand separates orchestration from generation so code owns the workflow and agents only run bounded tasks.

| Principle | What Railhand does |
|---|---|
| **Code owns the workflow** | Deterministic state machines and the Team Lead scheduler drive every step. Agents never decide the next state and never start other agents. |
| **Seven real quality gates** | `railhand` runs lint, build, tests, new-code coverage, architecture rules, diff safety, `gitleaks` secret scanning and dual read-only AI review itself. It never trusts an agent claim. |
| **Human control by design** | People answer open questions, approve the written specification, and review and merge every pull request. `railhand` only opens draft pull requests and never merges. |
| **Pluggable ports and modules** | Trackers (`markdown`, `atlassian`), agents (`claude-code`, `cursor-cli`, `copilot-cli`, `pi`), code hosts (`github`), notifiers and login plugins all sit behind typed ports. |
| **Cloud, local or mixed models** | Run cloud agents, run a local OpenAI-compatible server through `pi`, or route chosen roles locally with `localModel.roles` to reduce cloud token cost. |
| **Three run modes plus PR review** | Run locally on your computer, in GitHub Actions or as a Docker service. You can also run `railhand review <pr-url>` to post review comments without running the code of the pull request. |

## How it works

Figure: end-to-end story flow across the three stages. Purple boxes wait for a person, pink boxes run an AI agent, and blue boxes are controlled by `railhand` code.

```mermaid
flowchart TB
  subgraph S1["1. Intake and Specification"]
    direction LR
    STORY["Story<br/>Markdown or Jira"]:::external --> ANALYZE["Analyze and Gate 0<br/>readiness check"]:::agent
    ANALYZE -->|questions| QUESTIONS["People answer<br/>questions"]:::person
    QUESTIONS -->|answers| ANALYZE
    ANALYZE -->|ready| SPEC["Write spec and Gate 1<br/>cold spec review"]:::agent
    SPEC --> APPROVE{"Approve<br/>spec?"}:::person
    APPROVE -->|changes| SPEC
  end

  subgraph S2["2. Per-Part Delivery Loop (owned by core-engine)"]
    direction LR
    CODE["Plan and code part<br/>Claude, Cursor, Copilot or pi"]:::agent --> GATES["Gates 2 to 5 (code)<br/>lint, build, tests, coverage,<br/>architecture, diff, gitleaks"]:::core
    GATES -->|passed| AIREV["Gate 6: Dual AI Review<br/>spec + standards"]:::agent
    GATES -->|failed| LIMIT{"Fix limit<br/>reached?"}:::core
    AIREV -->|findings| LIMIT
    LIMIT -->|within limit| CODE
    LIMIT -->|limit reached| BLOCKED["BLOCKED<br/>report to people"]:::blocked
  end

  subgraph S3["3. Review and Merge"]
    direction LR
    PR["Draft Pull Request<br/>GitHub, CI, bot review"]:::external --> MERGE["Human review and merge<br/>railhand never merges"]:::person
    MERGE --> DONE(["DONE"]):::done
  end

  S1 -->|spec approved, split into parts| S2
  S2 -->|all gates passed| S3

  style S1 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S2 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S3 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: gray is an outside system, pink is an AI agent run, purple is a person, blue is `core-engine` code, red is a safe stop and teal is finished.

1. **Intake and specification.** `railhand` reads the story and repository knowledge, asks people open questions in one round, and drafts a specification. A person approves the specification before any code changes happen.
2. **Per-part delivery loop.** The story splits into parts (one pull request per part). For each part, an agent plans and codes, then `railhand` runs Gates 2 to 6 itself. Failures loop back for a bounded number of fix rounds, or stop cleanly in `BLOCKED` with a structured report.
3. **Review and merge.** Passing parts open a draft pull request on GitHub with a full gate report. A person reviews and merges. `railhand` never merges.

Read [Architecture](packages/core-engine/docs/guide/architecture.md) for the system design and [Processing workflow](packages/core-engine/docs/guide/processing-workflow.md) for every state, gate and limit.

## Documentation

Start with the [Guide Index](packages/core-engine/docs/guide/README.md). Every package in this repository has its own `docs/` folder with diagrams, configuration tables and troubleshooting guides.

### Integration guide

| Goal | Page |
|---|---|
| Browse the full documentation map | [Guide index](packages/core-engine/docs/guide/README.md) |
| Understand the parts of `railhand` and how they connect | [Architecture](packages/core-engine/docs/guide/architecture.md) |
| Learn what a story, a part, a port and a module are | [Concepts](packages/core-engine/docs/guide/concepts.md) |
| Go from a clean computer to your first draft pull request | [Getting started in local mode](packages/core-engine/docs/guide/getting-started-local.md) |
| Write the config, set tokens and see every core key | [Configuration](packages/core-engine/docs/guide/configuration.md) |
| Let agent runs load your own settings and know the risk | [Your own agent settings](packages/core-engine/docs/guide/agent-settings.md) |
| Choose between local, GitHub Actions and Docker service mode | [Run modes](packages/core-engine/docs/guide/run-modes.md) |
| Follow a story through states, Gates 0 to 6 and the Team Lead | [Processing workflow](packages/core-engine/docs/guide/processing-workflow.md) |
| Change how `railhand` works for your team | [Customize the workflow](packages/core-engine/docs/guide/customize-workflow.md) |
| Replace the tracker, agent, notifiers or login plugin | [Replace modules](packages/core-engine/docs/guide/replace-modules.md) |
| Run with a local model or mixed mode (`localModel.roles`) | [Run railhand with a local model](packages/core-engine/docs/guide/local-model.md) |
| Write your own module and load it as a plugin | [Write a custom module](packages/core-engine/docs/guide/write-a-custom-module.md) |
| Look up a command, option or exit code | [CLI reference](packages/core-engine/docs/guide/cli-reference.md) |
| Diagnose an error, a waiting story or a `BLOCKED` unit | [Troubleshooting](packages/core-engine/docs/guide/troubleshooting.md) |

### Module guides

| Role | Module | Overview | Config | Internals |
|---|---|---|---|---|
| Tracker | `markdown` | [Overview](packages/modules/markdown/docs/overview.md) | [Config](packages/modules/markdown/docs/configuration.md) | [How it works](packages/modules/markdown/docs/how-it-works.md) |
| Tracker | `atlassian` (Jira + Confluence) | [Overview](packages/modules/atlassian/docs/overview.md) | [Config](packages/modules/atlassian/docs/configuration.md) | [How it works](packages/modules/atlassian/docs/how-it-works.md) |
| Code host | `github` | [Overview](packages/modules/github/docs/overview.md) | [Config](packages/modules/github/docs/configuration.md) | [How it works](packages/modules/github/docs/how-it-works.md) |
| Agent | `claude-code` | [Overview](packages/modules/claude-code/docs/overview.md) | [Config](packages/modules/claude-code/docs/configuration.md) | [How it works](packages/modules/claude-code/docs/how-it-works.md) |
| Agent | `cursor-cli` | [Overview](packages/modules/cursor-cli/docs/overview.md) | [Config](packages/modules/cursor-cli/docs/configuration.md) | [How it works](packages/modules/cursor-cli/docs/how-it-works.md) |
| Agent | `copilot-cli` | [Overview](packages/modules/copilot-cli/docs/overview.md) | [Config](packages/modules/copilot-cli/docs/configuration.md) | [How it works](packages/modules/copilot-cli/docs/how-it-works.md) |
| Agent | `pi` (cloud + local models) | [Overview](packages/modules/pi/docs/overview.md) | [Config](packages/modules/pi/docs/configuration.md) | [How it works](packages/modules/pi/docs/how-it-works.md) |
| Quality | `best-practices-library` | [Overview](packages/modules/best-practices-library/docs/overview.md) | [Config](packages/modules/best-practices-library/docs/configuration.md) | [How it works](packages/modules/best-practices-library/docs/how-it-works.md) |
| Quality | `coverage-jacoco` | [Overview](packages/modules/coverage-jacoco/docs/overview.md) | [Config](packages/modules/coverage-jacoco/docs/configuration.md) | [How it works](packages/modules/coverage-jacoco/docs/how-it-works.md) |
| Notifier | `desktop` | [Overview](packages/modules/desktop/docs/overview.md) | [Config](packages/modules/desktop/docs/configuration.md) | [How it works](packages/modules/desktop/docs/how-it-works.md) |
| Notifier | `slack-webhook` | [Overview](packages/modules/slack-webhook/docs/overview.md) | [Config](packages/modules/slack-webhook/docs/configuration.md) | [How it works](packages/modules/slack-webhook/docs/how-it-works.md) |
| Web UI | `web-ui` | [Overview](packages/modules/web-ui/docs/overview.md) | [Config](packages/modules/web-ui/docs/configuration.md) | [How it works](packages/modules/web-ui/docs/how-it-works.md) |
| Login | `auth-oidc` | [Overview](packages/modules/auth-oidc/docs/overview.md) | [Config](packages/modules/auth-oidc/docs/configuration.md) | [How it works](packages/modules/auth-oidc/docs/how-it-works.md) |
| Login | `auth-ldap` | [Overview](packages/modules/auth-ldap/docs/overview.md) | [Config](packages/modules/auth-ldap/docs/configuration.md) | [How it works](packages/modules/auth-ldap/docs/how-it-works.md) |

### Core libraries, engine internals and content packs

| Area | Start here |
|---|---|
| Engine internals | [Overview](packages/core-engine/docs/internals/overview.md) · [Workflow](packages/core-engine/docs/internals/workflow.md) · [Quality gates](packages/core-engine/docs/internals/quality-gates.md) · [Team Lead](packages/core-engine/docs/internals/team-lead.md) |
| Core contracts and testing | [`core-api` overview](packages/core-api/docs/overview.md) · [`core-testkit` overview](packages/core-testkit/docs/overview.md) |
| CLI, Docker and GitHub Actions | [`cli` overview](packages/cli/docs/overview.md) · [Docker](packages/cli/docs/docker.md) · [GitHub Actions](packages/cli/docs/github-actions.md) |
| Content packs | [`prompts` overview](packages/packs/prompts/docs/overview.md) · [`best-practices` overview](packages/packs/best-practices/docs/overview.md) |
| Identities and style rules | [Git and tracker identities](docs/identities.md) · [Documentation style guide](packages/core-engine/docs/STYLE.md) |

## Quick start

**Prerequisites:**

- Node.js 24.12 or newer (Node.js 26 LTS is the target) and npm 11.10 or newer
- `git` and `gitleaks` 8.19 or newer
- An installed agent CLI, for example `claude` (Claude Code) or `pi`
- A GitHub token for the test repositories that agents change

**1. Install `railhand` from npm:**

```bash
npm install --global @railhand/cli
railhand --help
```

PowerShell on Windows uses the same command:

```powershell
npm install --global @railhand/cli
railhand --help
```

If PowerShell blocks the `railhand` script, use `railhand.cmd` in place of `railhand`.

**2. Configure and start local Markdown mode:**

On macOS and Linux:

```bash
mkdir -p ~/.railhand
cp "$(npm root --global)/@railhand/cli/examples/config/local-markdown.yaml" ~/.railhand/config.yaml
# Edit user.name, user.githubLogin, user.email, codeHosts and repositories.roots.
export RAILHAND_GITHUB_TOKEN=<your GitHub token>
railhand config show     # prints each value and where it comes from
railhand doctor          # checks plugins, modules, git and gitleaks
railhand serve           # polls ~/railhand
```

On Windows (PowerShell):

```powershell
New-Item -ItemType Directory -Force "$HOME\.railhand"
Copy-Item "$(npm root --global)\@railhand\cli\examples\config\local-markdown.yaml" "$HOME\.railhand\config.yaml"
# Edit user.name, user.githubLogin, user.email, codeHosts and repositories.roots.
$env:RAILHAND_GITHUB_TOKEN = "<your GitHub token>"
railhand config show     # prints each value and where it comes from
railhand doctor          # checks plugins, modules, git and gitleaks
railhand serve           # polls $HOME\railhand
```

**3. (Optional) Turn on the Web UI in local mode:**

The Web UI is off by default. Add an empty `web` block to the config file from step 2 (`~/.railhand/config.yaml`, or `$HOME\.railhand\config.yaml` in PowerShell):

```yaml
web: {}
```

Restart `railhand serve` and open the address that the process prints, for example `http://127.0.0.1:8787`. The page listens only on `127.0.0.1` and needs no login in local mode. To use another port, set `web.port`. See [Web UI configuration](packages/modules/web-ui/docs/configuration.md) for all options and service mode.

For container deployments, pull the base image from GitHub Container Registry. The image is public, so you do not need to log in. It is built only for `linux/amd64`, so keep `--platform` in the command. Without it, the pull fails on an `arm64` computer, for example a Mac with Apple Silicon:

```bash
docker pull --platform linux/amd64 ghcr.io/railhand/railhand:0.2.0
```

On an `arm64` computer, add `--platform linux/amd64` to `docker run` too. Docker then shows no warning about the platform.

<details>
<summary>Or run from a local repository clone</summary>

A clone has no global package folder, so copy the example config from the clone. Then edit it as in step 2.

On macOS and Linux:

```bash
npm ci --ignore-scripts
npm run build
npm run install-gitleaks -- --dest ~/.local/bin   # keep this folder on your PATH
alias railhand="node $PWD/packages/cli/dist/bin.js"
mkdir -p ~/.railhand
cp packages/cli/examples/config/local-markdown.yaml ~/.railhand/config.yaml
railhand --help
```

On Windows (PowerShell):

```powershell
npm ci --ignore-scripts
npm run build
npm run install-gitleaks -- --dest "$HOME\.local\bin"   # keep this folder on your PATH
$railhandCli = "$PWD\packages\cli\dist\bin.js"
function railhand { node $railhandCli @args }
New-Item -ItemType Directory -Force "$HOME\.railhand"
Copy-Item "packages\cli\examples\config\local-markdown.yaml" "$HOME\.railhand\config.yaml"
railhand --help
```

</details>

Put a story file in `~/railhand/inbox/`, or run `railhand start <file>`. Follow the full walkthrough in [Getting started in local mode](packages/core-engine/docs/guide/getting-started-local.md). For Jira, Docker and GitHub Actions, see [Run modes](packages/core-engine/docs/guide/run-modes.md) and the [CLI package README](packages/cli/README.md).

On Windows, the default story folder is `%USERPROFILE%\railhand\inbox\`.

## Packages

All 20 packages use the `@railhand` npm scope and the Apache License 2.0. Each package includes a `README.md`, `AGENTS.md`, `LICENSE` and `docs/`.

| Group | Package | Description |
|---|---|---|
| Core | [`@railhand/cli`](packages/cli/README.md) | The `railhand` command, bundled open source modules, example configs, GitHub Actions workflow and Docker image |
| Core | [`@railhand/core-engine`](packages/core-engine/README.md) | Orchestrator core: config, plugin loader, state machines, quality gates, agent runs, Team Lead and CLI commands |
| Core | [`@railhand/core-api`](packages/core-api/README.md) | Stable contract: domain types, ports, schemas, error kinds and control API |
| Core | [`@railhand/core-testkit`](packages/core-testkit/README.md) | Test library: contract tests per port, in-memory fakes and a fake HTTP server |
| Modules | [`@railhand/markdown`](packages/modules/markdown/README.md) | Local Markdown tracker: stories, inbox, question rounds and spec review |
| Modules | [`@railhand/atlassian`](packages/modules/atlassian/README.md) | Jira and Confluence tracker setup, Jira mention notifier and auth methods |
| Modules | [`@railhand/github`](packages/modules/github/README.md) | GitHub code host: clone, branch, draft PR, checks, review threads and code search |
| Modules | [`@railhand/claude-code`](packages/modules/claude-code/README.md) | Agent module for the Claude Code CLI |
| Modules | [`@railhand/cursor-cli`](packages/modules/cursor-cli/README.md) | Agent module for the Cursor CLI |
| Modules | [`@railhand/copilot-cli`](packages/modules/copilot-cli/README.md) | Agent module for the GitHub Copilot CLI |
| Modules | [`@railhand/pi`](packages/modules/pi/README.md) | Agent module for the `pi` CLI, with cloud providers, local models and mixed `localModel.roles` |
| Modules | [`@railhand/best-practices-library`](packages/modules/best-practices-library/README.md) | Provider of best-practices rules |
| Modules | [`@railhand/coverage-jacoco`](packages/modules/coverage-jacoco/README.md) | JaCoCo XML coverage reader |
| Modules | [`@railhand/desktop`](packages/modules/desktop/README.md) | Desktop notifier for local runs |
| Modules | [`@railhand/slack-webhook`](packages/modules/slack-webhook/README.md) | Notifier for a Slack incoming webhook |
| Modules | [`@railhand/web-ui`](packages/modules/web-ui/README.md) | Optional web page with story list, kill switch and failure view |
| Modules | [`@railhand/auth-oidc`](packages/modules/auth-oidc/README.md) | Login plugin for OpenID Connect providers (installed separately) |
| Modules | [`@railhand/auth-ldap`](packages/modules/auth-ldap/README.md) | Login plugin for LDAP over TLS (installed separately). Version `0.1.0` cannot be installed with `railhand plugin add` |
| Packs | [`@railhand/prompts`](packages/packs/prompts/README.md) | Content pack: 21 prompts, 4 roles and 6 skills as Markdown files, no code |
| Packs | [`@railhand/best-practices`](packages/packs/best-practices/README.md) | Content pack: best-practices rules for 19 technologies, no code |

**Repository folders:** [`scripts/`](scripts/README.md) (repository checks and helpers) · [`e2e/`](e2e/README.md) (end-to-end tests and manual smoke lists) · [`fixtures/`](fixtures/README.md) (fixture repos and scenarios) · [`docs/spec/`](docs/spec/README.md) (approved specification) · [`docs/identities.md`](docs/identities.md) (git author and tracker accounts).

## Development

You need Node.js 24.12 or newer (26 LTS target) and npm 11.10 or newer. On a Mac with an older default Node.js, run `export PATH=/opt/homebrew/bin:$PATH` first.

```bash
npm ci --ignore-scripts      # exact versions from package-lock.json, no install scripts
npm run typecheck            # G-01
npm run lint                 # G-02
npm test                     # G-03, all packages
npm run test:scripts         # G-03, repository scripts
npm run check:repo           # G-04
npm run build                # G-05
```

Do not run `npm install` and do not add a dependency. Development uses `--conditions=source`, so tests read TypeScript files directly without a build step. Run one package with `npm test -w @railhand/core-api`, or one file with `node --test --conditions=source packages/core-api/test/<file>.test.ts`.

See [AGENTS.md](AGENTS.md) for the full coding standards and agent rules.

<details>
<summary>All repository scripts (G-01 to G-11)</summary>

| Script | Gate | What it does |
|---|---|---|
| `npm run typecheck` | G-01 | `tsc -p tsconfig.json --noEmit` in each package, `scripts/` and `e2e/` |
| `npm run lint` | G-02 | `eslint .` with 0 errors and 0 warnings |
| `npm test` | G-03 | `node --test` per package with at least 90 % lines and 80 % branches coverage (packs and `cli` run without coverage) |
| `npm run test:scripts` | G-03 | Tests of root `scripts/` with the same coverage thresholds |
| `npm run check:repo` | G-04 | `blocked-words`, `package-docs`, `allowed-deps`, `long-strings`, `check-tc-ids`, `docs` and `check-spec-refs` |
| `npm run build` | G-05 | `tsc -p tsconfig.build.json` in each package, in dependency order |
| `npm run e2e:fast` | G-06 | End-to-end tests in `e2e/fast/` through the real CLI with fake agent and fake GitHub plugins |
| `npm run e2e:jvm` | G-07 | End-to-end tests in `e2e/jvm/` with real Maven and Gradle builds (needs JDK, Maven and Gradle) |
| `npm run pack:smoke` | G-10 | Packs packages, installs `railhand` from tarballs in a temp folder and runs `railhand doctor` |
| `npm run docker:context -- --out <folder>` | | Builds the Docker image context (run `npm run build` first) |
| `npm run docker:smoke` | G-11 | Builds and checks the Docker image (needs Docker) |
| `npm run scrub-fixture -- <file>` | | Removes tokens, emails and home folders from recorded fixtures |
| `npm run install-gitleaks` | | Installs the pinned `gitleaks` release with a SHA-256 check |
| `npm run tc-index` | | Regenerates `docs/spec/tc-index.json` from the spec |
| `npm run check:agent-flags` | | Asks the installed `claude`, `agent` and `copilot` CLIs about the flags of the agent modules (run `npm run build` first) |
| `npm run rewrite-doc-links` | | Changes Markdown links that leave a repository into absolute URLs, in place. With `-- --check` it only reports |

Details of the scripts: [scripts/README.md](scripts/README.md).

</details>

## Specification and plan

The approved specification lives in [docs/spec](docs/spec/README.md). Start with the [spec README](docs/spec/README.md), then [requirements](docs/spec/requirements.md), [architecture](docs/spec/architecture.md), [plan](docs/spec/plan.md) and [test strategy](docs/spec/test-strategy.md). Completed tasks are listed in `docs/tasks-done.json`.

## License

Apache License 2.0, see [LICENSE](LICENSE). Third-party libraries are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
