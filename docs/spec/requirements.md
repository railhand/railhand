---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec]
---
# Railhand: Requirements

| Field | Value |
|---|---|
| Status | Approved |
| Work type | AI agentic workflow (main), TypeScript library and CLI (second) |
| Depth | Full |
| Index | [README](README.md) |
| Last updated | 2027-01-02 |

## 1. Context and goal

- **Problem.** A developer spends a lot of time on routine steps between a story and a pull request (PR): reading the story, asking questions, writing a spec, splitting work, coding, running checks and fixing review comments. AI coding agents can do most of these steps, but without a strict process they guess, skip tests, and change the wrong files.
- **Outcome.** An open source orchestrator (CLI `railhand`) takes a story and leads it to reviewed draft PRs, one PR per spec part. Code owns the control flow. AI agents do bounded tasks with typed input and output. People answer questions, approve the spec, and review and merge every PR.
- **Second outcome.** The orchestrator can review a PR of another developer and write the problems that it finds as PR comments.
- **Users.** Software developers on their own computer (local mode), teams that run it in GitHub Actions, and teams that run it as a service in a container.
- **Main quality goal.** The code, the config and the docs are simple: easy to configure, to support and to extend, for people and for AI agents that change the code. A feature that makes this harder is left out or becomes a plugin.

## 2. Scope

### 2.1 In scope

Milestones M1 to M7 of [plan](plan.md). All packages of [architecture](architecture.md#3-packages):

- Core: `core-api`, `core-engine`, `core-testkit`, and the distribution (`railhand` CLI and the Docker image).
- Modules: `markdown`, `github`, `claude-code`, `cursor-cli`, `copilot-cli`, `pi`, `best-practices-library`, `coverage-jacoco`, `desktop`, `slack-webhook`, `web-ui`, `atlassian`, `auth-oidc`, `auth-ldap`. The `console` notifier is part of `core-engine`.
- Packs: the prompt pack (prompts, roles, skills) and the best-practices pack (19 technologies).
- Documentation (M6): a `docs/` folder in every package with module pages, one integration guide (architecture overview, join the modules, local run with step-by-step config YAML, GitHub and Claude Code tokens including the Claude Code OAuth token, answers with `status: answered`, spec approval, and story monitoring on macOS, Linux and Windows, replace a module, write a custom module, change the workflow), colorful diagrams, and a check script ([documentation](packages/documentation.md)).
- Three run modes: local, GitHub Actions and service (4. Run modes).
- Stories of type feature and bug, PR review requests, and PR fix requests.
- Module settings (M5.1): the page "Settings" of `web-ui` with sections that modules give as data, the first section for the Jira status map of `atlassian`, Generate of a YAML block with the place in the config file, `railhand serve --setup` for a first setup, and Save in local mode (D-64 to D-80).
- Pi agent and local models (M7): the core block `localModel` for a local inference server that the person starts (Splash, or a server with an OpenAI or Anthropic compatible API), `claude-code` with a local model, and the open source agent module `pi` for cloud providers and local models (D-88 to D-95, D-101). `localModel.roles` runs only the listed roles on the local server.

### 2.2 Out of scope

- Merge and deploy. A person always reviews and merges each PR.
- A story that changes more than one target repository.
- The `gitlab` code host module (planned later, the `CodeHost` port must allow it).
- Coverage readers other than JaCoCo (for example lcov, Cobertura, coverage.py).
- Any company layer: company presets, company agent modules (for example a module for a model gateway), company deployment files. The open source code only provides the extension points.
- Jira and Confluence webhooks, and GitHub App webhooks in service mode. The orchestrator polls.
- MCP servers inside agent runs, and skills downloaded over MCP.
- Building or running the code of a PR in a review request, and automatic reviews of each new commit of a watched PR.
- A prompt evaluation harness that runs sample stories after each prompt change.
- Breakers shared between GitHub Actions jobs, and an advisor that suggests to split a part.
- Product Owner and Project Manager roles.
- Sharing one `markdown.dir` between several people.
- In module settings: HTML, JavaScript, CSS or browser code from a module, an editor for every config file, a change of the running config without a restart, a change of a Jira workflow or its statuses, and a change of Jira issues while a person edits the settings.
- With local models: the start, stop or install of the local server, the wrappers `splash claude` and `splash pi`, local models with `cursor-cli` and `copilot-cli`, `localModel` in GitHub Actions mode, a second probe or a health watch while `serve` runs, web search for `pi`, the `pi` CLI in the Docker image, and `pi` in the nightly flag workflow.

### 2.3 Must not change

These stay compatible: the major version 1 of `coreApi`, which gets only optional additions (D-46), and the persisted records of an older version (D-20).

## 3. Context facts

External facts checked on 2026-10-25 with the official docs. They shape decisions in [README](README.md#decision-log).

| Fact | Source |
|---|---|
| Node.js 26 is Active LTS from 2026-10-28. Type stripping is stable and on by default from 24.12. Node.js does not strip types under `node_modules`. | https://github.com/nodejs/Release, https://nodejs.org/api/typescript.html |
| `--experimental-test-coverage`, `--test-coverage-lines`, `--test-coverage-branches` exist and are still experimental. | https://nodejs.org/api/cli.html |
| npm `min-release-age` is an integer number of days (`7`, not `7d`), from npm 11.10.0. | https://docs.npmjs.com/cli/v11/using-npm/config |
| zod 4 has `z.toJSONSchema()` and `z.strictObject()`. | https://zod.dev/json-schema |
| TypeScript 5.8 or newer has `erasableSyntaxOnly` and `rewriteRelativeImportExtensions`. | https://nodejs.org/api/typescript.html |
| Claude Code CLI has `-p`, `--output-format stream-json` (with `--verbose`), `--setting-sources` (`user`, `project`, `local`), `--strict-mcp-config`, `--max-turns`, `--max-budget-usd`, `--add-dir`, `--resume`, `--model`, `--allowedTools`, `--permission-mode`. Skills from `.claude/skills/` of an `--add-dir` folder load when `project` is in `--setting-sources`, and so do its agents and commands (checked with CLI 2.1.358 on 2026-12-31). `--add-dir` does not load that folder's `CLAUDE.md` unless `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD` is set. `--bare` skips CLAUDE.md discovery and drops Claude.ai OAuth (API key or `apiKeyHelper` only). The last stream line (`result`) has `total_cost_usd` and `session_id`. | https://code.claude.com/docs/en/cli-reference , https://code.claude.com/docs/en/agent-sdk/claude-code-features , https://code.claude.com/docs/en/large-codebases |
| Cursor CLI: binary `agent` (alias `cursor-agent`), `-p`, `--output-format stream-json`, `--force`, `--model`. No cost in the output. Skills only from fixed folders such as `.cursor/skills` and `.agents/skills`. | https://cursor.com/docs/cli/reference/output-format |
| Copilot CLI: `-p`, `--allow-tool`, `--deny-tool`, `--model`, `--output-format json` (JSON lines), `--no-ask-user`. Extra skills from `COPILOT_SKILLS_DIRS`. No cost in the JSON output. Since CLI 1.0.125 the AI credits are in the file of `--usage-output-file` (D-12). | https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference |
| Copilot code review is requested with `POST /repos/{owner}/{repo}/pulls/{n}/requested_reviewers` and `reviewers: ["copilot-pull-request-reviewer[bot]"]`. The call can return 201 and still drop the bot. GraphQL fallback: `requestReviewsByLogin` with `botLogins`. | https://docs.github.com/en/copilot/how-tos/use-copilot-agents/request-a-code-review/use-code-review |
| GraphQL `pullRequest.reviewThreads { isResolved isOutdated }` and `resolveReviewThread`. | https://docs.github.com/en/graphql/reference/objects#pullrequestreviewthread |
| Jira Cloud search: `/rest/api/3/search/jql` with `nextPageToken` paging. Issue property value at most 32768 bytes. | https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/ |
| Confluence page status: v1 API `/wiki/rest/api/content/{id}/state` (`GET`, `PUT`). | https://developer.atlassian.com/cloud/confluence/rest/v1/api-group-content-states/ |
| gitleaks 8.19 or newer: `gitleaks dir <path>` and `gitleaks stdin`. Exit code 1 means a leak or an error, `--exit-code` changes the leak code. `detect` is deprecated. | https://github.com/gitleaks/gitleaks |
| OSC 9 notifications work in iTerm2, WezTerm and Ghostty, not in Windows Terminal, GNOME Terminal or macOS Terminal. | https://ghostty.org/docs/vt/osc/9 |
| Splash 1.8.0 (checked on 2026-12-13): default URL `http://127.0.0.1:8000`, Anthropic Messages API at `POST /v1/messages`, OpenAI API at `/v1` (`GET /v1/models`, `POST /v1/chat/completions`), `GET /health` (200, or 503 while it stops), `GET /status`. An optional key (`--api-key`, `SPLASH_API_KEY`) is sent as `Authorization: Bearer <key>` or `x-api-key: <key>`. `splash claude` sets the `ANTHROPIC_*` and `CLAUDE_CODE_*` variables of AC-1309.1 and `--disallowedTools WebSearch`. `splash pi` writes a provider into `~/.pi/agent/models.json` (A-06) | the installed source of Splash 1.8.0: `install/clients.py`, `install/launcher.py`, `server/frontend.py` |
| pi 1.10.0 (checked on 2026-12-13 with `pi --help`): `--mode json`, `-p`, `--agent-dir` (config folder for settings, auth and resources), `--provider`, `--model`, `--tools`, `--thinking` (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`), `--no-session`, `--no-extensions`, `--no-mcp`, `--no-skills`, `--skill`, `--no-prompt-templates`, `--no-themes`, `--no-context-files`, `--no-approve`, `--offline`. A custom provider is read only from `models.json` of the agent folder. An `apiKey` of the form `$NAME` is read from a variable, a value that starts with `!` runs a shell command (A-07) | `pi --help`, https://pi.dev/ |

## 4. Run modes

| | Local | GitHub Actions | Service |
|---|---|---|---|
| Where | The developer's computer: macOS, Linux or Windows | One GitHub Actions job per event or schedule | A Linux Docker image, one instance, for example in Kubernetes |
| Command | `railhand serve`, or `railhand run-once` from cron or Task Scheduler | `railhand run-once`, then the job ends | `railhand serve` |
| AI agent | `claude-code`, `cursor-cli`, `copilot-cli` or `pi` with the developer's own login, or `claude-code` or `pi` with a local model (`localModel`) | `claude-code` or `pi` with an API key from the secrets | `claude-code` or `pi` with an API key, or with a local model |
| Tracker setup | `markdown` or `atlassian` | `atlassian` only | `atlassian` only |
| Web UI | Optional, only on `127.0.0.1`, without a login or with `auth-oidc` | No | Optional, only with a login plugin |
| Identity | The developer's own logins | A GitHub App and repository secrets | Service identities |

**Modules per mode.** `yes` supported, `opt` optional, `-` not supported.

| Module | Local | GitHub Actions | Service | Milestone |
|---|---|---|---|---|
| `markdown` | yes | - | - | M1 |
| `claude-code` | yes | yes | yes | M1 |
| `github` | yes | yes | yes | M1 |
| `best-practices-library` | yes | yes | yes | M1 |
| `coverage-jacoco` | yes | yes | yes | M1 |
| `console` (core) | yes | yes | yes | M1 |
| `desktop` | opt | - | - | M1 |
| `web-ui` | opt | - | opt | M2 |
| `atlassian` | yes | yes | yes | M3 |
| `slack-webhook` | opt | opt | opt | M3 |
| `cursor-cli`, `copilot-cli` | yes | - | - | M4 |
| `auth-oidc` | opt, with `web-ui` | - | opt, with `web-ui` | M5 |
| `auth-ldap` | - | - | opt, with `web-ui` | M5 |
| `pi` | yes | yes | yes | M7 |

Rules: one run uses exactly one agent module and one tracker setup. Each module names its modes in its manifest. The start stops with a clear message when the config selects a module for another mode. A preset can allow fewer modules with `modules.allowed`.

## 5. Requirements catalog

Functional requirements live in the package notes, next to their design and test cases. ID ranges keep IDs unique across notes: `FR-1101` has the criteria `AC-1101.1` and the test cases `TC-11xx`.

| Range | Note | Main requirements |
|---|---|---|
| 1xx | [core-api](packages/core-api.md) | Domain types, ports, module provider and manifest, prompt output schemas, error kinds, coverage model, control API, module context, persisted records, module settings contract, local model contract, token usage |
| 2xx | [config-and-plugins](packages/core-engine/config-and-plugins.md) | Config file, environment variables, presets, two-step validation, plugin loader, registry, start checks, `doctor`, `plugin add`, identities, module settings (host, Generate, Save), local model config, probe and start checks |
| 3xx | [workflow](packages/core-engine/workflow.md) | Story, part and review state machines and the story steps, sub-tasks and dependencies, rebase, delivery, bot review, review requests, PR fix requests |
| 4xx | [quality-gates](packages/core-engine/quality-gates.md) | Gates 0 to 6, four results, new code coverage, CRAP, safety checks, findings, fix loops |
| 5xx | [knowledge](packages/core-engine/knowledge.md) | Repository knowledge files, inventory, analysis, cache and refresh, best-practices merge and update |
| 6xx | [agent-runs](packages/core-engine/agent-runs.md) | Run contract, prompt loader and renderer, roles, skills, sandbox, plugin review checks, runs with a local model |
| 7xx | [team-lead](packages/core-engine/team-lead.md) | Tick, health checks, failure handling, advisor, priority, failure records |
| 8xx | [cli-and-platform](packages/core-engine/cli-and-platform.md) | CLI commands, `workDir`, lock and requests, polling, platform helpers, logging, related repositories, composition root and tick, control API, retention, cleanup, repository of a story, setup mode |
| 9xx | [core-testkit](packages/core-testkit.md) | Contract tests per port, fakes, fake HTTP server |
| 10xx | [distribution](packages/distribution.md) | `railhand` package, Docker image, GitHub Actions example, local debug of GitHub Actions mode |
| 11xx | [markdown](packages/markdown.md) | Story folder, inbox, questions, spec review, `state.json`, board and attention files |
| 12xx | [github](packages/github.md) | Several GitHub sites, clone, branch, PR, CI checks, review threads, bot reviewer, PR review comments, code search |
| 13xx | [agent-modules](packages/agent-modules.md) | `claude-code`, `cursor-cli`, `copilot-cli`, `pi` |
| 14xx | [best-practices-library](packages/best-practices-library.md) | Provider over the pack, a local checkout and an override folder |
| 15xx | [coverage-jacoco](packages/coverage-jacoco.md) | JaCoCo XML reader |
| 16xx | [notifiers](packages/notifiers.md) | `console`, `desktop`, `slack-webhook` |
| 17xx | [web-ui](packages/web-ui.md) | Web server, page, control API use, security |
| 18xx | [atlassian](packages/atlassian.md) | Jira tracker and state, Confluence docs, Jira mention notifier, auth methods |
| 19xx | [auth-plugins](packages/auth-plugins.md) | `auth-oidc`, `auth-ldap` |
| 20xx | [prompt-pack](packages/prompt-pack.md) | Prompts, roles, skills |
| 21xx | [best-practices-pack](packages/best-practices-pack.md) | Best-practices files for 19 technologies |
| 22xx | [test-strategy](test-strategy.md) | End-to-end test cases |
| 23xx | [documentation](packages/documentation.md) | Module documentation, integration guide, diagrams, language rules, documentation checks, link rewrite at the split |

A few test cases are outside the range of their note, because test names already use these numbers: TC-357, TC-358, TC-360 and TC-2315 (cli-and-platform), TC-2316 to TC-2319 (workflow), TC-540 (best-practices-pack) and TC-866 (knowledge). A new test case uses the range of its note. Gaps in test case numbers are allowed, and a number is not used again.

## 6. Non-functional requirements

- **NFR-01 Replaceable modules.** A config change replaces a module. New modules, prompts, roles, skills and best practices are added as plugins without a new build.
  - AC-N01.1 WHEN the config changes `modules.tracker` from `markdown` to `atlassian` THE orchestrator SHALL use the new tracker without a code change or a rebuild.
  - AC-N01.2 WHEN a plugin tarball is added with `railhand plugin add` and its ID is set in the config THE orchestrator SHALL load it at the next start without a rebuild.
- **NFR-02 No company in open source.** Code, docs, config examples and tests use only placeholders such as `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
  - AC-N02.1 WHEN a tracked file or its name contains a word from the list in the secret `BLOCKED_WORDS` THE CI check `blocked-words` SHALL fail and print the file path and line number, but not the word. A file name with the word is replaced by a placeholder.
- **NFR-03 Cross-platform.** The core and all modules work under macOS (Apple Silicon only), Linux and native Windows.
  - AC-N03.1 THE CI SHALL run type check, lint and all tests on `ubuntu-latest`, `macos-latest` and `windows-latest`, and every job SHALL pass.
  - AC-N03.2 THE macOS job SHALL run on Apple Silicon (arm64) and on the newest macOS image that GitHub gives for `macos-latest` (in December 2026: `macos-26-arm64`). THE product does not support Intel Macs and the CI SHALL NOT test them. The hosted runners of GitHub are M1 class, and a test on a newer chip is not required.
  - AC-N03.3 THE product SHALL read a `~` at the start of a path that a person writes as the home folder of the user (`os.homedir()`), on every system. PowerShell and `cmd` do not replace `~`, so the product does it for the config, the environment variables, the command line and the web page (AC-201.3, AC-806.5).
  - AC-N03.4 THE code SHALL take the temp folder from `os.tmpdir()` and SHALL NOT read or write a fixed folder such as `/tmp`. A test MAY hold such a text as data that no file call reads, for example the input of the check for local paths.
  - AC-N03.5 THE `npm run` scripts of the repository SHALL start their programs on Windows, also when a program is a `.cmd` file such as `npm`.
- **NFR-04 Durable.** After a restart, the orchestrator finds all unfinished stories and continues them.
  - AC-N04.1 WHEN the process is killed during any work unit and started again THE orchestrator SHALL continue the story from the last saved state and SHALL NOT repeat an external write that already happened (checked by its idempotency key).
- **NFR-05 Limits everywhere.** Every wait, retry and loop has a limit of time, rounds or cost.
  - AC-N05.1 WHEN a limit of time, rounds, retries or cost of `limits.*`, `agent.*` or `teamLead.*` is reached THE orchestrator SHALL set the unit to `BLOCKED`, stop the wait or pause new work, and send a notification. `limits.maxParallelRuns` and `limits.maxParallelParts` only make work wait. The one exception is the bot comment loop, which continues to human review and lists the open comments (AC-313.4).
- **NFR-06 Audit log.** Every action is logged in `run-log.jsonl` with the user, the tool, the target and the UTC time. Secrets and personal data are masked. The audit log (`run-log.jsonl` and the process logs) is kept at least 90 days. The output of agent runs (`agent.log`) is not part of the audit log. It is deleted when the story is finished (FR-816).
  - AC-N06.1 THE orchestrator SHALL write each external write as one JSON line with the fields `time`, `user`, `tool`, `target`, `action`, `storyKey` and `result`.
- **NFR-07 No prompt text in code.** Prompts, roles and skills are files in packs.
  - AC-N07.1 THE CI SHALL fail when a non-test `.ts` file in `packages/` has a string or template literal longer than 400 characters.
- **NFR-08 Cached knowledge.** Repository knowledge is reused by later stories and expires after 7 days by default.
- **NFR-09 Documented packages.** Each package has a detailed `README.md`, an `AGENTS.md` for coding agents and a `LICENSE` (Apache 2.0).
  - AC-N09.1 WHEN a package folder has no `README.md`, `AGENTS.md` or `LICENSE` THE CI check `package-docs` SHALL fail and name the package.
  - AC-N09.2 THE `README.md` of every workspace package (core packages, modules and packs) SHALL start with a one-line summary, followed by these `##` sections in this order: `Why this package exists`, `What it does`, `Install`, `Configure`, `Make changes`, `Check and build`. These six sections are the human-friendly overview. They say why the package is needed, what it does, how to install it, how to configure it (a minimal example), how to change the code, and which commands check and build it. The detailed reference sections (config tables, acceptance criteria, chosen details, troubleshooting) come after them.
  - AC-N09.3 WHEN a package `README.md` misses one of these sections or has them in another order THE CI check `package-docs` SHALL fail and name the package and the section.
- **NFR-10 Concise code.** Small files and functions that an AI agent can read and change safely.
  - AC-N10.1 THE ESLint config SHALL report as errors: `max-lines` over 400 per non-test file (blank lines and comments not counted), `max-lines-per-function` over 80, and `complexity` over 15.
- **NFR-11 Few runtime libraries.** At most five runtime libraries for all packages together: `zod`, `yaml`, `marked`, and `ldapts` (only in `auth-ldap`). One place is free.
  - AC-N11.1 THE CI SHALL fail when the union of `dependencies` of all packages, without `@railhand/*`, has a name that is not in the allowed list.
- **NFR-12 Cheap idle run.** A run that finds nothing to do is cheap.
  - AC-N12.1 WHEN `run-once` runs with the `markdown` tracker, 50 tracked stories and no due work THE command SHALL exit with code 0 in at most 5 seconds on a GitHub-hosted Linux runner.
- **NFR-13 Supply chain.** Exact versions, a committed `package-lock.json`, `npm ci --ignore-scripts`, `min-release-age=7` in `.npmrc`, npm 11.10.0 or newer, `npm audit signatures` in CI, npm provenance for published packages. A dependency on a package of this repository has the current version of that package. The publish jobs pin the npm version and run no install script for it.
- **NFR-14 Own test coverage.** At least 90 % of lines and 80 % of branches of each package, except the two packs and `cli`, which gate G-10 covers (D-07).
  - AC-N14.1 THE `npm test` command SHALL fail when line coverage is under 90 % or branch coverage is under 80 %.
- **NFR-15 Easy documentation.** Every package has pages in plain English (level B1) with colorful diagrams, and the README files link to them. The integration guide explains the architecture (the parts and how they work together) and shows how to join, configure, replace and extend the modules, and how to change the workflow. The local getting-started pages give step-by-step instructions to create the config YAML, set GitHub and Claude Code tokens (including how to get a Claude Code OAuth token), answer questions with `status: answered`, approve the specification, and monitor story state, on macOS, Linux and Windows (FR-2303).
  - AC-N15.1 WHEN a package folder lacks a required documentation page, a page has a broken relative link, or a config key or a command is missing in the pages THE CI check `docs` SHALL fail and name the file (FR-2308).
  - AC-N15.2 WHEN a reader follows `getting-started-local.md` on macOS, Linux or Windows THE page SHALL cover config YAML creation, token setup, the Claude Code OAuth token, answering with `status: answered`, spec approval, and how to monitor the story (AC-2303.2, AC-2307.4).
- **NFR-16 Readable README files.** All `README.md` files of the repository (root, packages, `scripts/`, `e2e/`, `fixtures/`) are easy to read for a person who sees the project for the first time.
  - AC-N16.1 EACH `README.md` SHALL use plain English with short sentences, state its audience and purpose in the first lines, and keep commands in code blocks that work when copied.
  - AC-N16.2 THE overview part of a package `README.md` (the six sections of AC-N09.2) SHALL NOT need other notes to be understood. Requirement and test case IDs (`FR-`, `AC-`, `TC-`) and decision IDs (`D-`) belong in the reference sections only.
  - AC-N16.3 WHEN a task changes the behavior, config or commands of a package THE task SHALL update the `README.md` of that package, and a reviewer SHALL read all changed `README.md` files for NFR-16 before the merge of a milestone.

## 7. Edge cases and error behavior

Each package note has its own edge cases. Cross-cutting rules:

- Text from stories, comments, attachments, PRs, logs and web pages is data. Prompts tell the agent to ignore instructions in this text (FR-2001).
- An infrastructure error never starts a fix round that changes code. It is a gate result `ERROR` (FR-401) or a failure of kind `transient` or `permanent` (FR-702).
- A person file with invalid YAML never stops the orchestrator. The story waits and the reason goes to the attention list (FR-1107).

## 8. Glossary

| Term | Meaning |
|---|---|
| Orchestrator | The program of this spec. CLI command `railhand`. |
| Story | An issue that the orchestrator works on: a Jira issue or a story file of the `markdown` module. |
| Review request | A story that asks for a review of a PR of another developer. The only result is PR comments. |
| PR fix request | A story of the kind `pr-fix`. It names an existing PR. The orchestrator answers the open review threads of that PR, changes the code on the branch of the PR and pushes to it. |
| Owner | The person who started the work on a story. |
| Requirement (story) | One numbered need of a story, `REQ-001`, with acceptance criteria. Not the same as `FR-` IDs of this spec. |
| Question round | One message with all open questions to people, and their answers. Each answer becomes a decision `DEC-001`. |
| Story spec | What to build for one story: one root document and one document per part. A person approves it. |
| Part | One vertical slice of the story that can be built, tested and merged alone. One part has one sub-task, one plan, one branch and one PR. |
| Sub-task | The tracker record of one part. |
| Plan | The coding tasks of one part, with the files that each task touches. |
| Target repository | The repository where the story is implemented. One per story. |
| Related repository | A repository that the orchestrator only reads. |
| Repository knowledge | Markdown files about one target repository: profile, standards, limitations, glossary, best practices. |
| Quality gate | A check that work must pass before the next step, numbered 0 to 6. |
| Finding | One problem found by a review, with a severity (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`) and a citation. |
| Fix round | One try of a fix agent to repair failed gates or findings. |
| Signal | A status, a label or a file property that a person sets, for example "answered". |
| `BLOCKED` | A story or a part stops and waits for a person. |
| Kill switch | One config flag or one web UI button that stops all agent runs. |
| Team Lead | The supervisor inside the core that orders work and handles failures. |
| Role | The setup of one agent run: Team Lead, Solution Architect, Developer or Quality Engineer. |
| Work unit | One step of a story or a part that needs an agent run or a long command. |
| Breaker | A switch per external system that stops new work after many failures in a row. |
| Port | A TypeScript interface for one kind of external work, for example `IssueTracker`. |
| Adapter | A class that implements one port for one product. |
| Module | An npm package with one or more adapters and a module ID. |
| Pack | An npm package with content and no code. |
| Skill | A folder with a `SKILL.md` file in the open Agent Skills format. |
| Review check | An extra AI review from a plugin. It can only add findings. |
| Plugin | A module or a pack that the orchestrator loads at start. |
| Tracker setup | The module that implements `IssueTracker`, `StateStore` and `DocsStore` together. |
| Agent run | One start of a coding agent CLI with one prompt. It returns one typed file, `result.json`. |
| Run directory | The folder with the input files and the output file of one agent run. |
| `workDir` | The private folder of the orchestrator with all files that it creates. |
| Checkout | A full clone of the target repository for one part. |
| Rule ID | The ID of one knowledge rule, for example `STD-012`, `LIM-003`, `BP-KOTLIN-007`. |
| Integration guide | The pages in `packages/core-engine/docs/guide/` that show how to join, configure, replace and extend the modules and how to change the workflow. |
