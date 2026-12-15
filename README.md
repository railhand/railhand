# Railhand (`railhand`)

`railhand` is a free, open source tool that leads a story to reviewed draft pull requests with the help of AI coding agents. A story is a local Markdown file or a Jira issue. Agents such as Claude Code, Cursor CLI and Copilot CLI are good at small tasks, but without a strict process they guess, skip tests and change the wrong files. So in `railhand` the code owns the flow, and the agents only do bounded tasks. The orchestrator runs every quality gate itself. People answer questions, approve the spec and review and merge every pull request. `railhand` can also review a pull request of another developer and write comments only.

**Who it is for.** Developers who run it on their own computer, teams that run it in GitHub Actions, and teams that run it as a container service. Every external system (tracker, code host, agent, notifier) is a plugin.

**Status.** Version 0.1.0. The packages are not on the npm registry yet. The automated checks pass, but the manual runs with a real model, real GitHub and real Jira are not done. The details are in [docs/IMPLEMENTATION-STATUS.md](docs/IMPLEMENTATION-STATUS.md).

## How it works

```mermaid
flowchart LR
  A[Story: Markdown file or Jira issue] --> B[Questions to people]
  B --> C[Story spec]
  C --> D{A person approves the spec}
  D --> E[Split into parts]
  E --> F[An agent works on one part]
  F --> G[Quality gates run by railhand]
  G -- a gate fails --> F
  G -- all gates pass --> H[AI review]
  H --> I[Draft pull request]
  I --> J[A person reviews and merges]
```

1. `railhand` reads the story and asks the people the open questions.
2. An agent writes a story spec. A person approves it.
3. The work is split into parts. Each part becomes one pull request.
4. For each part, an agent writes the code and the tests. `railhand` runs the quality gates itself: lint, build and tests, coverage of new code, architecture rules, a safety check with a secret scan, and an AI code review. It sends the agent back to fix a failure. The number of fix rounds is limited.
5. The draft pull request is opened. A person reviews and merges it. `railhand` never merges.

## Quick start: try it from this repository

The packages are not published yet, so you build the command from this repository.

You need:

- Node.js 24.12 or newer (Node.js 26 LTS is the target) and npm 11.10 or newer
- `git`
- `gitleaks` 8.19 or newer (the next block installs it)
- an agent CLI that is installed and logged in, for example `claude` for Claude Code
- a GitHub token for the repositories that the agents change

Run the commands in the root folder of this repository.

```bash
npm ci --ignore-scripts
npm run build
npm run install-gitleaks -- --dest ~/.local/bin   # the folder must be on your PATH
alias railhand="node $PWD/packages/cli/dist/bin.js"
railhand --help
```

Set up the local mode with Markdown stories:

```bash
mkdir -p ~/.railhand
cp packages/cli/examples/config/local-markdown.yaml ~/.railhand/config.yaml
# Edit user.name, codeHosts and repositories.roots in that file.
export RAILHAND_GITHUB_TOKEN=<your GitHub token>
railhand config show     # prints each value and where it comes from
railhand doctor          # checks the plugins, the modules, git and gitleaks
railhand serve           # polls the folder ~/railhand
```

Write a story file in `~/railhand/inbox/`, or run `railhand start <file>`. The format of a story file is in the [README of the `markdown` module](packages/modules/markdown/README.md). For Jira, Docker and GitHub Actions, see the [README of the `cli` package](packages/cli/README.md).

## Packages

All packages use the npm scope `@railhand` and the license Apache 2.0. Each one has a `README.md`, an `AGENTS.md` and a `LICENSE`. The milestones (M1 to M5) are in [the plan](docs/spec/plan.md).

| Package | What it is | Milestone |
|---|---|---|
| [`cli`](packages/cli/README.md) | The `railhand` command with all open source modules, example configs, a GitHub Actions example and the Docker image | M1 |
| [`core-engine`](packages/core-engine/README.md) | The orchestrator core: config, plugin loader, state machines, quality gates, agent runs, Team Lead and CLI commands | M1 |
| [`core-api`](packages/core-api/README.md) | The stable contract: domain types, ports, schemas, error kinds and the control API | M1 |
| [`core-testkit`](packages/core-testkit/README.md) | Test library: contract tests per port, in-memory fakes, a fake HTTP server | M1 |
| [`markdown`](packages/modules/markdown/README.md) | Tracker in local Markdown files: stories, inbox, questions, spec review | M1 |
| [`github`](packages/modules/github/README.md) | Code host GitHub: clone, branch, pull request, checks, review threads, code search | M1 |
| [`claude-code`](packages/modules/claude-code/README.md) | Agent module for the Claude Code CLI | M1 |
| [`best-practices-library`](packages/modules/best-practices-library/README.md) | Provider of best-practices rules | M1 |
| [`coverage-jacoco`](packages/modules/coverage-jacoco/README.md) | JaCoCo XML coverage reader | M1 |
| [`desktop`](packages/modules/desktop/README.md) | Desktop notifier for local runs | M1 |
| [`web-ui`](packages/modules/web-ui/README.md) | Optional web page with a kill switch and a failure list | M2 |
| [`atlassian`](packages/modules/atlassian/README.md) | Jira and Confluence tracker setup, Jira mention notifier, auth methods | M3 |
| [`slack-webhook`](packages/modules/slack-webhook/README.md) | Notifier for a Slack incoming webhook | M3 |
| [`cursor-cli`](packages/modules/cursor-cli/README.md) | Agent module for the Cursor CLI | M4 |
| [`copilot-cli`](packages/modules/copilot-cli/README.md) | Agent module for the GitHub Copilot CLI | M4 |
| [`auth-oidc`](packages/modules/auth-oidc/README.md) | Login plugin for any OpenID Connect provider (not bundled in `cli`) | M5 |
| [`auth-ldap`](packages/modules/auth-ldap/README.md) | Login plugin for LDAP over TLS (not bundled in `cli`) | M5 |
| [`prompts`](packages/packs/prompts/README.md) | Content pack: prompts, roles and skills as Markdown files, no code | M1 |
| [`best-practices`](packages/packs/best-practices/README.md) | Content pack: best-practices rules for 9 technologies, no code | M1 |

Other folders:

| Folder | Content |
|---|---|
| [`scripts/`](scripts/README.md) | Repository checks and helpers |
| [`e2e/`](e2e/README.md) | End-to-end tests and the manual smoke test lists |
| [`fixtures/`](fixtures/README.md) | Fixture repositories and scenarios for the end-to-end tests |
| [`docs/spec/`](docs/spec/README.md) | The approved specification |
| [`docs/identities.md`](docs/identities.md) | User guide: git author and tracker account, and all ways to set them (also as secrets) |

## Documentation

Start with the [guide index](packages/core-engine/docs/guide/README.md). It explains the parts of `railhand` and shows which page to read next.

| I want to | Page |
|---|---|
| Understand the parts of `railhand` and how they connect | [Architecture](packages/core-engine/docs/guide/architecture.md) |
| Learn what a story, a part, a port and a module are | [Concepts](packages/core-engine/docs/guide/concepts.md) |
| Go from a clean computer to a first story | [Getting started in local mode](packages/core-engine/docs/guide/getting-started-local.md) |
| Write the config, set the tokens and see every key | [Configuration](packages/core-engine/docs/guide/configuration.md) |
| Choose between local, GitHub Actions and service mode | [Run modes](packages/core-engine/docs/guide/run-modes.md) |
| Follow a story, see the states and the gates | [Processing workflow](packages/core-engine/docs/guide/processing-workflow.md) |
| Change how `railhand` works for my team | [Customize the workflow](packages/core-engine/docs/guide/customize-workflow.md) |
| Replace the tracker, the agent, the notifiers or the login | [Replace modules](packages/core-engine/docs/guide/replace-modules.md) |
| Run with a local model to save cloud tokens | [Run railhand with a local model](packages/core-engine/docs/guide/local-model.md) |
| Write my own module and load it | [Write a custom module](packages/core-engine/docs/guide/write-a-custom-module.md) |
| Find a command, an option or an exit code | [CLI reference](packages/core-engine/docs/guide/cli-reference.md) |
| Find the cause of an error or a waiting story | [Troubleshooting](packages/core-engine/docs/guide/troubleshooting.md) |
| Use Markdown files as the tracker | [`markdown` module](packages/modules/markdown/docs/overview.md) |
| Use GitHub as the code host | [`github` module](packages/modules/github/docs/overview.md) |
| Use Jira and Confluence | [`atlassian` module](packages/modules/atlassian/docs/overview.md) |
| Run the agent with Claude Code | [`claude-code` module](packages/modules/claude-code/docs/overview.md) |
| Run the agent with the Cursor CLI | [`cursor-cli` module](packages/modules/cursor-cli/docs/overview.md) |
| Run the agent with the GitHub Copilot CLI | [`copilot-cli` module](packages/modules/copilot-cli/docs/overview.md) |
| Run the agent with `pi`, with a cloud provider or a local model | [`pi` module](packages/modules/pi/docs/overview.md) |
| Give the agent best-practices rules | [`best-practices-library` module](packages/modules/best-practices-library/docs/overview.md) |
| Read JaCoCo coverage reports | [`coverage-jacoco` module](packages/modules/coverage-jacoco/docs/overview.md) |
| Get desktop notices | [`desktop` module](packages/modules/desktop/docs/overview.md) |
| Send notices to Slack | [`slack-webhook` module](packages/modules/slack-webhook/docs/overview.md) |
| Open the web page with the kill switch | [`web-ui` module](packages/modules/web-ui/docs/overview.md) |
| Sign in with OpenID Connect | [`auth-oidc` module](packages/modules/auth-oidc/docs/overview.md) |
| Sign in with LDAP | [`auth-ldap` module](packages/modules/auth-ldap/docs/overview.md) |

Some module pages are still short placeholders. The full pages come with the tasks T-42 to T-44 of [the plan](docs/spec/plan.md).

## Development quick start

You need the same Node.js and npm versions as above. On a Mac with an older default Node.js, run `export PATH=/opt/homebrew/bin:$PATH` first.

```bash
npm ci --ignore-scripts      # exact versions from package-lock.json, no install scripts
npm run typecheck            # G-01
npm run lint                 # G-02
npm test                     # G-03, all packages
npm run test:scripts         # G-03, the checks in scripts/
npm run check:repo           # G-04
npm run build                # G-05
```

Do not run `npm install` and do not add a dependency. Install only with `npm ci`.

Run the tests of one package: `npm test -w @railhand/core-api`.
Run one test file: `node --test --conditions=source packages/core-api/test/<file>.test.ts`.

Development uses `--conditions=source`. A package `exports` field has the conditions `source` (`./src/index.ts`), `types` (`./dist/index.d.ts`) and `default` (`./dist/index.js`). Node.js and TypeScript read the `.ts` files directly, so tests need no build step. `npm run build` writes `dist/` for publishing.

### Rules in short

- Test first. A test name starts with its test case ID, for example `test('TC-301 decide is pure', ...)`.
- Exact dependency versions, a committed `package-lock.json`, and only these runtime libraries: `zod`, `yaml`, `marked`, `ldapts`.
- Limits as lint errors: 400 lines per file, 80 lines per function, complexity 15.
- Placeholders only (`yourcompany`, `github.yourcompany.example`, `yourcompany.atlassian.net`).

See [AGENTS.md](AGENTS.md) for the full rules for coding agents.

### All scripts

| Script | Gate | What it does |
|---|---|---|
| `npm run typecheck` | G-01 | `tsc -p tsconfig.json --noEmit` in each package, in `scripts/` and in `e2e/` |
| `npm run lint` | G-02 | `eslint .` with 0 errors and 0 warnings |
| `npm test` | G-03 | In each package: `node --test` with coverage of at least 90 % lines and 80 % branches (not for the two packs and `cli`, they run without coverage). An empty `test/` folder passes |
| `npm run test:scripts` | G-03 | Tests of the root `scripts/` with the same coverage thresholds |
| `npm run check:repo` | G-04 | `blocked-words`, `package-docs`, `allowed-deps`, `long-strings`, `check-tc-ids` |
| `npm run build` | G-05 | `tsc -p tsconfig.build.json` in each package, in dependency order |
| `npm run e2e:fast` | G-06 | End-to-end tests in `e2e/fast/` through the real CLI, with fake agent and fake GitHub plugins. It takes some minutes. See [e2e/README.md](e2e/README.md) |
| `npm run e2e:jvm` | G-07 | End-to-end test in `e2e/jvm/` with real Maven and Gradle builds. It needs a JDK, Maven and Gradle |
| `npm run pack:smoke` | G-10 | Packs the packages, installs `railhand` from the tarballs into a temp project and runs `railhand doctor`. Run `npm run build` first |
| `npm run docker:context -- --out <folder>` | | Makes the build context of the Docker image. Run `npm run build` first |
| `npm run docker:smoke` | G-11 | Builds the Docker image and checks it. Needs Docker |
| `npm run scrub-fixture -- <file>` | | Removes tokens, emails and home folders from recorded fixtures |
| `npm run install-gitleaks` | | Installs the pinned gitleaks release with a SHA-256 check |
| `npm run tc-index` | | Regenerates `docs/spec/tc-index.json` from the spec |

Details of the scripts: [scripts/README.md](scripts/README.md).

## Specification and plan

The approved spec lives only in [docs/spec](docs/spec/README.md). Start with the [README of the spec](docs/spec/README.md), then [requirements](docs/spec/requirements.md), [architecture](docs/spec/architecture.md), [plan](docs/spec/plan.md) and [test strategy](docs/spec/test-strategy.md). Each package has a note in `docs/spec/packages/`. `docs/tasks-done.json` lists the finished tasks of the plan.

## License

Apache License 2.0, see [LICENSE](LICENSE). Libraries that the packages use are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
