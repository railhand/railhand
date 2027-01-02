---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-11-08
tags: [railhand, spec, package]
---
# Documentation: Specification

| Field | Value |
|---|---|
| Package | All packages, folders `docs/`. Check script `scripts/check-docs.ts` |
| Milestone | M6 (tasks T-39 to T-45), before the release task T-37 |
| Depends on | All modules and packs of M1 to M5, and M7 |
| Index | [README](../README.md) |

## 1. Purpose

When the code of M1 to M5 is done, write the documentation for people who use the orchestrator. There are two kinds of pages:

- **Module documentation.** One `docs/` folder in every package, with pages about what the module does, how to configure it, how it works and how to fix problems.
- **Integration documentation.** One guide that explains the architecture (the parts and how they work together) and shows how to join the modules, how to run locally (create the config YAML, set GitHub and Claude Code tokens, get a Claude Code OAuth token, answer questions, approve the specification, and monitor story state on macOS, Linux and Windows), how to replace a module, how to write a custom module and how to change the processing workflow.

The pages are easy to read: plain English (level B1), short steps, and colorful diagrams that show how the modules connect, what each module does and how a story moves through the workflow. A script checks the parts that can drift from the code: links, config keys, commands and example configs.

## 2. Requirements

#### FR-2301 Folders and pages
- AC-2301.1 EACH workspace package SHALL have a `docs/` folder with the pages of sections 3.2 to 3.4. The pages of a package are required from the moment the task of its group (table in section 3.3) is in `docs/tasks-done.json`.
- AC-2301.2 THE integration guide SHALL be in `packages/core-engine/docs/guide/` (the core module). The pages about the engine parts SHALL be in `packages/core-engine/docs/internals/`. The pages of a module SHALL be in `packages/modules/<id>/docs/`.
- AC-2301.3 THE `files` list of each `package.json` SHALL contain `docs`, so the pages are published with the package. `pack:smoke` SHALL check that `docs/` is in each tarball.
- AC-2301.4 A page SHALL have at most 400 lines. A package may have more pages than the required ones.

#### FR-2302 References from the README files
- AC-2302.1 EACH package `README.md` SHALL have the section `## Documentation` with a table. It has one row for each Markdown file in the `docs/` folder of the package, with a relative link and a one-line summary. The section is a reference section, so it comes after the six overview sections of AC-N09.2, and the README follows NFR-16.
- AC-2302.2 THE root `README.md` SHALL have the section `## Documentation` with a link to the guide index and a table "I want to ..." that links to the guide pages and to the `overview.md` of each module.
- AC-2302.3 THE `README.md` of `core-engine` SHALL link to the guide index and to each page of `internals/`.
- AC-2302.4 THE section "Next steps" of each module `overview.md` SHALL link to `replace-modules.md` and `write-a-custom-module.md` of the guide. THE guide page `replace-modules.md` SHALL link to the `overview.md` of each module, and `configuration.md` of the guide SHALL link to the `configuration.md` of each module.
- AC-2302.5 EVERY relative link in a Markdown file under `docs/` and in the `README.md` files SHALL point to an existing file. Links with `http` are not fetched.

#### FR-2303 Integration guide
The guide has the pages of section 3.2. Content rules of each page:
- AC-2303.1 EACH page SHALL have the H2 headings that section 3.2 lists for it, in that order, and the number of diagrams that the table names.
- AC-2303.2 `getting-started-local.md` SHALL lead a reader from a clean computer to a story that waits for a person to review the first draft pull request. It SHALL give numbered step-by-step instructions, with the real folder and file names that the `markdown` module creates, for each of these:
  1. create a minimal configuration YAML with the `markdown` tracker, the `claude-code` agent and the `github` code host
  2. create a GitHub token and a Claude Code credential, set the environment variables, and set `claudeCode.authEnv` when the agent run needs an OAuth or API token through the sandbox
  3. get a Claude Code OAuth token (the documented `claude setup-token` flow, or the documented store on that OS) on macOS, on Linux and on Windows
  4. run `railhand doctor`, create a story file, and start the story (`railhand serve` with `railhand start`, or `railhand run-once` where that is enough)
  5. answer a question round: write the text after each `Answer:`, then set `status: answered` in the round file
  6. review the specification in `spec/` and set `decision: approved` (or `changes-requested`) in `spec-review.md`
  7. monitor the state of the story and its parts with `BOARD.md`, `ATTENTION.md`, `stories/<KEY>/status.md` and `railhand lead status`
  It SHALL give the full steps for macOS, Linux and Windows. Where a command, a path or a credential store differs by OS, each OS SHALL have its own fenced command block. A short Windows-only note is not enough.
- AC-2303.3 `configuration.md` SHALL explain the order of the sources (FR-201), the environment variable names (FR-204), presets (FR-205), the rule for secrets (FR-203), `config show` and `config schema`. It SHALL list every core key of [config-and-plugins](core-engine/config-and-plugins.md) section 3.1 with the default and a one-line meaning. It SHALL give numbered steps that copy an example YAML from `packages/cli/examples/`, change the required fields, set `RAILHAND_CONFIG`, and check the result with `railhand config show`. It SHALL name the GitHub token variable and the Claude Code credential variables, and SHALL show how `authEnv` selects which of them the sandbox keeps for the agent.
- AC-2303.4 `run-modes.md` SHALL show the three modes with the table of requirements section 4, link the example files of `packages/cli/examples/`, and have the section "Debug GitHub Actions mode locally" of AC-1002.5.
- AC-2303.5 `processing-workflow.md` SHALL describe the story states, the part states, the review request, gates 0 to 6, the Team Lead and the limits. It SHALL show where a person acts (answers, spec approval, PR review, merge) and what a person can do when a unit is `BLOCKED`. It SHALL give step-by-step instructions to monitor a running story: which files to open (`BOARD.md`, `ATTENTION.md`, `stories/<KEY>/status.md`, the question and spec-review files), which CLI command to run (`railhand lead status`), and how to see that a part waits for a pull request review or is `DONE`.
- AC-2303.6 `replace-modules.md` SHALL have, for each slot that can be replaced (tracker setup, agent, code host, notifiers, coverage, best practices, web login, prompts, roles and skills), the config key, the allowed values, the modes that work, and a "before and after" YAML example. It SHALL explain `modules.allowed`, how to replace a bundled module by a custom module with the same port, and how `replaces` and the override folders replace content.
- AC-2303.7 `write-a-custom-module.md` SHALL lead step by step from an empty folder to a module that `railhand doctor` lists as loaded. It SHALL use the example `docs/examples/custom-notifier/` (AC-2308.5) and cover: the port to choose (table of all ports with the contract test of `core-testkit` for each), `package.json` with the `railhand` manifest, `ModuleProvider` with `configSchema`, `create` and `check`, the use of `ModuleContext`, the module rules of [architecture](../architecture.md) section 4, tests, install with `plugin add` and with `plugins.dir`, and the other plugin kinds (agent module, tracker setup, content pack with prompts, roles, skills and review checks).
- AC-2303.8 `customize-workflow.md` SHALL give six levels of change from the simplest to the most work: 1 settings (`limits`, `gates`, `review`, `notify`, `teamLead`, `knowledge`), 2 `extraContext`, 3 override folders for prompts, roles and skills, 4 plugins (`replaces` and review checks), 5 a team preset with `extends`, 6 a change of the code. It SHALL say plainly that the state machines are code and cannot be changed by config, and SHALL name the files to change and the tests to run for level 6. It SHALL have a table "I want to ..." where each row names an existing config key, prompt ID, role ID or file, and no row promises a feature that does not exist.
- AC-2303.9 `cli-reference.md` SHALL list every command with its options, one example and the exit codes. `troubleshooting.md` SHALL list each start error of AC-209.1 and each exit code with a cause and a fix, and explain `BLOCKED`, the lock file, the kill switch and the log files.
- AC-2303.10 `architecture.md` SHALL help a reader who meets the orchestrator for the first time to understand what it is, which parts it has, how the parts are connected and how they work together. It SHALL have this content:
  1. A short block for each main part: the engine, the ports, the modules by role (tracker setup, agent, code host, notifiers, coverage, best practices, web UI and login), the packs, the `cli` and the external systems. Each block says what the part does and what it does not do. The modules are in one table with the role, one line of purpose and a relative link to the `overview.md` of the module.
  2. One work step from start to end: which part reads the state, which part decides the next action, which part runs the agent, which parts write to the tracker, the documents and the code host, and where a person acts.
  3. How a module is added: the package with the `railhand` manifest, the two places where the plugin loader finds it (installed packages and `plugins.dir`), the registry, and the choice by name in the `modules` block of the config. It says that the engine never imports a module and calls only ports.
  4. Why a module can be replaced by another: the engine knows only the ports, the config chooses the module, and two modules with the same ports look the same to the engine. It says what stays the same (state machines, gates, prompts, the other modules) and what changes (config, credentials, the place where the data lives, the modes that work). It says that a tracker setup gives the three ports `IssueTracker`, `StateStore` and `DocsStore` together, and that only one tracker setup and one agent module can be active (AC-209.1).
  5. One worked example: the `markdown` tracker setup replaced by `atlassian`. It shows where stories, state, questions and specifications live before and after (local files or Jira issues and Confluence pages), the one config value that changes (`modules.tracker`), and that the agent, the code host and the workflow stay the same.
  6. A plain statement of what config cannot replace: the state machines, the gates and the Team Lead are code.
  The page SHALL NOT repeat other pages. It has no table of config keys, no list of states or gates, no steps to write a module and no details of `internals/`. Where another page has the details, `architecture.md` gives one or two sentences and one link: `concepts.md` (words), `configuration.md`, `processing-workflow.md`, `replace-modules.md` (steps and YAML), `write-a-custom-module.md`, `customize-workflow.md` and `internals/overview.md`. `architecture.md` gives the reasons and the connections, and the other pages give the steps and the facts.

#### FR-2304 Module documentation
EACH module has four pages in `packages/modules/<id>/docs/`:
- AC-2304.1 `overview.md`: what the module does in at most five sentences, the ports and run modes (table), what the reader needs (accounts, tools, versions), and one diagram "where it fits" with its neighbours.
- AC-2304.2 `configuration.md`: a minimal example, a table of all keys of the `configSchema` (key, type, default, meaning, required), the environment variable form of each key, the secrets that the module needs (names of variables only), and a full example.
- AC-2304.3 `how-it-works.md`: the main flow as a diagram, the functions of the module in plain words (one short block for each port method group or command), the files and data that it writes (including `dataDir`), and its limits, retries and safety rules.
- AC-2304.4 `troubleshooting.md`: what `check()` and `railhand doctor` print for this module, and a table of common problems with cause and fix.

#### FR-2305 Documentation of libraries, packs and the distribution
- AC-2305.1 `core-api`, `core-testkit`, `core-engine` (`internals/`), `cli` and the two packs SHALL have the pages of section 3.3, each with the diagrams that the table names.
- AC-2305.2 THE pages of `core-api` SHALL list every port and every output schema with its purpose and who implements it. THE pages of `core-testkit` SHALL show how to run a contract test and use a fake in a module test. THE pages of the prompt pack SHALL show the prompt catalog with roles, the roles and skills, and how to override each.

#### FR-2306 Diagrams
- AC-2306.1 DIAGRAMS SHALL be Mermaid blocks (` ```mermaid `) in the Markdown files, because GitHub and Obsidian draw them. No image files and no new dependency.
- AC-2306.2 EACH Mermaid block SHALL use at least two `classDef` lines with `fill`, `stroke` and `color`, and SHALL apply them to its nodes, with the palette of section 3.5. The line before a block SHALL start with `Figure:` and say what the diagram shows. WHEN a diagram uses colors THE text after it SHALL have a one-line legend.
- AC-2306.3 A diagram SHALL have at most 15 nodes. A bigger flow is split into several figures.
- AC-2306.4 A page that the tables of section 3 mark with a number of diagrams SHALL have at least that number.

#### FR-2307 Language and layout
- AC-2307.1 PAGES SHALL use plain English at level B1: short sentences, no idioms, no phrasal verbs where a simple verb exists, and every term from the glossary of the requirements is explained at its first use or linked to `concepts.md`.
- AC-2307.2 OUTSIDE code blocks, tables and headings, no sentence SHALL have more than 30 words, the average per page SHALL be at most 20 words, and a page SHALL have no long dash and no semicolon in prose.
- AC-2307.3 EACH page that is not an index SHALL start with the H1, then one or two sentences that say what the reader can do after the page, and SHALL end with the section `## Next steps` with one to three links.
- AC-2307.4 STEPS SHALL be numbered lists, and each command SHALL be in a fenced block. WHEN a command, a path or a credential store differs by OS, the page SHALL show three variants: macOS, Linux and Windows (PowerShell or `cmd` as the page chooses), not only macOS with a short Windows note.
- AC-2307.5 EXAMPLES SHALL use only placeholders (NFR-02) and the names of environment variables, never a value of a secret.

#### FR-2308 Checks that keep the pages true
- AC-2308.1 `scripts/check-docs.ts` SHALL be part of `npm run check:repo` (G-04) as the check `docs`, with a test file in `scripts/test/`. It uses no library outside the allowed list and no Mermaid parser. Each finding names the file and the line.
- AC-2308.2 THE check SHALL find: a missing required page or heading, a page over 400 lines, a README without the section or a row for a file of `docs/`, a broken relative link, a page without enough diagrams, a diagram without `classDef` colors or without a `Figure:` line, a long sentence, a long dash, a semicolon in prose, a page without `## Next steps`, and a `package.json` without `docs` in `files`. The link check covers the root README, the package README files and the package `docs/`. It does not check anchors.
- AC-2308.3 FOR EACH module, every key path of `z.toJSONSchema(configSchema)` (blocks and keys) SHALL appear in code format in its `configuration.md`. EVERY core key of the core schema SHALL appear in `guide/configuration.md`. EVERY command that `railhand --help` lists SHALL appear in `guide/cli-reference.md`. EVERY module folder in `packages/modules/` SHALL be named in `guide/architecture.md` with a relative link to its `overview.md`.
- AC-2308.4 EACH YAML block in the docs whose first line is `# example-config` SHALL pass `railhand config show --config <file>` with all bundled modules (not the login plugins) loaded and dummy values in the environment variables that the block names, the same way as TC-1002. The check SHALL make each folder below `~` that a key `overrideDir` of the block names, because a missing folder stops the start (AC-210.54). A block of a module page that sets `mode` SHALL also pass the start checks.
- AC-2308.5 THE folder `packages/core-engine/docs/examples/custom-notifier/` SHALL hold a small real module (a `Notifier` that writes one JSON line per notification to its `dataDir`). It is not a workspace package and has no dependency of its own. It SHALL pass `ModuleProviderSchema` and `ManifestSchema`, the notifier contract test of `core-testkit`, load through the real plugin loader from `plugins.dir`, and pass G-01 and G-02. The guide page copies its code from the files, and the check SHALL fail when a code block marked `<!-- from: <path> -->` differs from the file.
- AC-2308.6 THE rules about the pages of a package apply only to packages that exist in the repository, so each repository after the split (FR-2310) checks its own packages.

#### FR-2309 Docs stay current
- AC-2309.1 A task that adds, renames or removes a config key, a command, a module, a prompt, a role or a skill SHALL update the docs of that part in the same change. `check-docs` fails when a config key or a command is not in the pages (AC-2308.3).

#### FR-2310 Split into four repositories
- AC-2310.1 THE task T-37 SHALL run `scripts/rewrite-doc-links.ts`, which changes each relative Markdown link that leaves the new repository into an absolute URL of the public repository on the default branch, and leaves links inside the repository and links to the shared files (`docs/spec`, `scripts`, the root files) as they are. The script gets the folder mapping of [architecture](../architecture.md) section 2.

#### FR-2311 References to the spec
- AC-2311.1 `scripts/check-spec-refs.ts` SHALL be part of `npm run check:repo` (G-04) as the check `check-spec-refs`. It SHALL fail WHEN a file of the repository names an ID that the spec does not define, and each finding SHALL name the file, the line and the ID. The kinds are `FR-`, `AC-`, `TC-`, `NFR-`, `D-`, `OD-`, `T-` and `A-`. It does not read `docs/validation/`, because the reports of the first review number their findings in their own way.
- AC-2311.2 THE spec defines an `FR-` by its heading, an `AC-` by a list item that starts with it, an `NFR-` by its item in the requirements, a `TC-` by the first column of a table, a `D-`, `OD-` or `A-` by the first column of a table in the index `README.md`, and a `T-` by the task table of the plan.
- AC-2311.3 THE check SHALL read each ID of a list, both ends of a range, and the short forms `AC-101.1 to .3`, `AC-101.1, 102.1` and `TC-101 to 104`. The numbers between the ends of a range need no definition. `AC-101` without a number after a dot names all criteria of one requirement, so it needs at least one of them.
- AC-2311.4 THE check SHALL ignore an `FR-`, `AC-` or `TC-` ID with a number below 100, because it is an ID of a story (D-33), and the IDs in the sentence of the index that says which numbers are not used.

## 3. Design

### 3.1 Folder layout

```
README.md                                    root: section "Documentation"
packages/core-engine/docs/
  STYLE.md                                   rules for authors: language, palette, page template
  guide/                                     integration documentation (section 3.2)
  internals/                                 engine parts (section 3.3)
  examples/custom-notifier/                  tested example module (AC-2308.5)
packages/<package>/docs/                     pages of one package (sections 3.3 and 3.4)
packages/modules/<id>/docs/                  module pages (section 3.4)
scripts/check-docs.ts, scripts/check-spec-refs.ts, scripts/rewrite-doc-links.ts
```

### 3.2 Pages of the integration guide

`D` is the least number of diagrams. Headings are H2 and in this order. Every page except `README.md` also ends with `## Next steps`.

| Page | Required headings | D | Diagram subjects |
|---|---|---|---|
| `README.md` (index) | What is railhand, Which page do I read, The big picture | 1 | all packages in layers: core, modules, packs, distribution, external systems |
| `architecture.md` | What railhand is made of, The core, Modules and packs, How the parts work together, How a module is connected, Why a module can be replaced, Example: from Markdown files to Jira and Confluence | 3 | the parts and who calls whom, one work step from the saved state to the result with the places where a person acts, the same engine with the `markdown` setup and with the `atlassian` setup |
| `concepts.md` | Story, part and review request, Ports and adapters, Modules, packs and plugins, Words used in these docs | 2 | which module implements which port, and a story with its parts and PRs |
| `getting-started-local.md` | Before you start, Install, Create the configuration YAML, Provide the GitHub and Claude Code tokens, Get a Claude Code OAuth token, Check the setup, Run your first story, Answer questions, Approve the specification, Monitor the story, What happened, macOS Linux and Windows | 1 | the first story: person, orchestrator, agent and code host in order |
| `configuration.md` | Where values come from, Create a configuration YAML, Environment variables, Provide GitHub and Claude Code tokens, Presets with extends, Secrets, Core keys, Module keys, Check your config | 2 | order of the sources, and the start in two steps (config, plugins, registry, full check) |
| `run-modes.md` | The three modes, Which modules work in which mode, Local, GitHub Actions, Service, Debug GitHub Actions mode locally | 1 | the three modes with their parts (computer, job, container) |
| `processing-workflow.md` | The big flow, Story states, Part states, Review requests, Quality gates, Team Lead, Where people take part, How to monitor a story, Limits and BLOCKED | 5 | story states, part states, review request, gates 0 to 6 with the fix loop, a sequence of one story |
| `local-model.md` | What it is for, Requirements, How railhand talks to the server, Configure, Check the setup, How the probe works, Cost and budgets, Slow runs, Parallel runs, Limits, What was checked, Troubleshooting | 1 | the config, the probe, the target and the two agent modules |
| `replace-modules.md` | How a module is chosen, What you can replace, Replace the tracker setup, Replace the agent, Replace the code host, Notifiers, Coverage and best practices, Web login, Replace prompts, roles and skills, Check the result | 2 | config to registry to port, and a before and after of a tracker swap |
| `write-a-custom-module.md` | What a module is, Choose the port, Create the package, Write the manifest, Write the provider, Use ModuleContext, Test the module, Install the module, Other plugin kinds, Rules to follow | 3 | the path from idea to loaded module, the inside of a module (provider, instance, ports), where `ModuleContext` fits |
| `customize-workflow.md` | Choose the right level, Change settings, Add context to every prompt, Change prompts roles and skills, Add review checks, Share a team preset, Change the code, What config cannot change | 2 | the six levels as layers, and a decision flow "which level do I need" |
| `cli-reference.md` | Global options, Commands, Exit codes | 0 | none |
| `troubleshooting.md` | First steps, Start errors, Stories that wait, Agent runs fail, Where are the logs | 1 | a decision flow "which check do I run first" |

### 3.3 Pages of the other packages

The task column is the group of AC-2301.1. All pages end with `## Next steps`. A page has its diagram count in the last column.

| Task | Package | Pages (all in `docs/`) | D |
|---|---|---|---|
| T-39 | `core-engine` guide | section 3.2 and `STYLE.md` | see 3.2 |
| T-40 | `core-engine` | `internals/overview.md` (layers, composition root, tick) 2, `internals/config-and-plugins.md` 1, `internals/workflow.md` 2, `internals/quality-gates.md` 1, `internals/knowledge.md` 1, `internals/agent-runs.md` 2, `internals/team-lead.md` 1, `internals/platform.md` (`workDir`, lock, logs, requests, polling, related repositories, the `console` notifier) 1 | per page |
| T-41 | `core-api` | `overview.md` 1, `ports.md` 1, `manifest-and-provider.md` 1, `module-context.md` 1, `errors-and-schemas.md` 1 | per page |
| T-41 | `core-testkit` | `overview.md` 1, `contract-tests.md` 1, `fakes.md` 1, `fake-http.md` 1 | per page |
| T-41 | `cli` | `overview.md` 1, `install.md` 0, `examples.md` 0, `github-actions.md` 1, `docker.md` 1 | per page |
| T-41 | `packs/prompts` | `overview.md` 1, `prompt-catalog.md` 1 (prompts grouped and colored by role), `roles-and-skills.md` 1, `override-prompts.md` 1 | per page |
| T-41 | `packs/best-practices` | `overview.md` 1, `file-format.md` 0, `add-a-technology.md` 1 | per page |
| T-42 | `markdown`, `github`, `atlassian` | the four pages of section 3.4 | 3.4 |
| T-43 | `claude-code`, `cursor-cli`, `copilot-cli`, `best-practices-library`, `coverage-jacoco` | the four pages of section 3.4 | 3.4 |
| T-44 | `desktop`, `slack-webhook`, `web-ui`, `auth-oidc`, `auth-ldap` | the four pages of section 3.4 | 3.4 |
| T-57 (M7) | `pi` | the four pages of section 3.4 | 3.4 |

### 3.4 Pages of each module

| Page | Required headings | D |
|---|---|---|
| `overview.md` | What it does, Ports and modes, Where it fits, What you need | 1 |
| `configuration.md` | Minimal example, All keys, Environment variables and secrets, Full example | 0 |
| `how-it-works.md` | Main flow, Functions, Files and data, Limits and safety | 1 |
| `troubleshooting.md` | Check the module, Common problems | 0 |

Source of the facts: the package note of the module in this spec, the code, and the `README.md` of the package. The pages explain for users. They do not copy the acceptance criteria.

### 3.5 Diagram palette

One color means one kind of thing in every diagram. Fills are light and the text is dark, so the diagrams are readable in light and dark themes.

| Class | Meaning | Fill | Stroke |
|---|---|---|---|
| `core` | `core-api`, `core-engine`, `core-testkit`, state machine, Team Lead | `#DCE9FF` | `#3366CC` |
| `module` | a module or an adapter | `#D9F2D9` | `#2E8B2E` |
| `pack` | a pack, prompts, roles, skills | `#FFE8CC` | `#E07B00` |
| `person` | a person acts (answer, approve, review, merge) | `#EBDDFB` | `#7B3FC4` |
| `agent` | an AI agent run | `#FFD9E6` | `#D6336C` |
| `external` | Jira, GitHub, Slack, a login provider | `#E6E6E6` | `#666666` |
| `data` | a file, a config, a store | `#FFF6B3` | `#B39B00` |
| `blocked` | `BLOCKED`, an error, a stop | `#FFD6D6` | `#CC2222` |
| `done` | success, `DONE`, a passed gate | `#D4F5F0` | `#0F9D8A` |

Text color of every class is `#1A1A1A`. Example for `STYLE.md`:

```mermaid
flowchart LR
  A[core-engine]:::core --> B[github]:::module --> C[GitHub]:::external
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
```

State diagrams use the same `classDef` lines and `class A,B core`. `STYLE.md` has one block of all nine `classDef` lines to copy.

### 3.6 Writing rules (also in `STYLE.md`)

1. One page, one goal. Say the goal in the first sentence.
2. Short sentences, active voice, one idea per sentence. Explain a term when it first appears.
3. Steps are numbered. Each step has one action and, when useful, the expected result.
4. Show a minimal example first and the full example second.
5. Tables for facts that are compared (keys, modes, errors). Text for the reasons.
6. Name real files, keys and commands. Never write a feature that the code does not have.
7. Warn before a step that changes something outside the computer (a real PR, a real Jira issue, a cost).

### 3.7 Test seams

| Unit | Signature | Test doubles |
|---|---|---|
| Docs check | `checkDocs(root: string, options: { tasksDone: readonly string[]; facts?: DocsFacts }): Promise<string[]>` | A temp folder with a small fake repository |
| Link rewrite | `rewriteDocLinks(files: Map<string, string>, mapping: RepoMapping): Map<string, string>` | none |
| Spec references | `checkSpecRefs(root: string, env: NodeJS.ProcessEnv): Promise<CheckResult>` | A temp folder with a small spec |

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-2301 | AC-2301.1, AC-2301.4, AC-2305.1, AC-2308.2 | a fake repository where one module has no `troubleshooting.md`, one page has 401 lines, and one `package.json` has no `docs` in `files` | `checkDocs` | three findings with file and package names. A package whose task is not in `tasksDone` gets no finding |
| TC-2302 | AC-2302.1 to AC-2302.4 | a README without `## Documentation`, one with a missing row for a file, a module `overview.md` without the links to the guide pages | `checkDocs` | one finding for each |
| TC-2303 | AC-2302.5 | a page with a relative link to a missing file and one to an existing file, and an `http` link | `checkDocs` | one finding with file and line. The `http` link is ignored |
| TC-2304 | AC-2306.1 to AC-2306.4 | a page with no diagram where one is required, a block without `classDef` colors, a block without a `Figure:` line, a block with 16 nodes by the rule of the check | `checkDocs` | a finding for each case. A correct block passes |
| TC-2305 | AC-2307.2 | a page with a sentence of 31 words, a long dash, a semicolon in prose, and the same marks inside a code block and a table | `checkDocs` | findings only for the prose |
| TC-2306 | AC-2307.3, AC-2303.1, AC-2304.1 to AC-2304.4 | a guide or module page without `## Next steps`, and one with the headings in the wrong order or missing | `checkDocs` | one finding for each |
| TC-2307 | AC-2303.3, AC-2303.9, AC-2308.3, AC-2309.1 | a module whose `configSchema` has the key `retry.max` that is not in `configuration.md`, a command that is not in `cli-reference.md`, and a module folder that `architecture.md` does not name | `checkDocs` | a finding that names the key path, one that names the command and one that names the module |
| TC-2308 | AC-2308.4 | a block `# example-config` with a wrong key and one with a correct config | the example check | the first fails with the key path of the config error, the second passes |
| TC-2309 | AC-2308.5 | the folder `custom-notifier/` and a code block of the guide with `<!-- from: -->` | `ModuleProviderSchema`, the notifier contract test, the real plugin loader with `plugins.dir`, `checkDocs` | all pass. After a change of one file, `checkDocs` reports the block that differs |
| TC-2310 | AC-2308.1, AC-2301.2, AC-2302.2, AC-2302.3 | the real repository after each task of M6 | `npm run check:repo` | no finding of the check `docs` for the packages whose task is done |
| TC-2311 | AC-2308.6, AC-2310.1 | files of a package that moves to another repository, with a link inside the repository and one that leaves it | `rewriteDocLinks` with the mapping | the second link is an absolute URL of the public repository, the first is not changed |
| TC-2312 | AC-2303.2, AC-2307.4 | a person who did not write the docs, a clean macOS computer, a clean Linux computer and a clean Windows computer | follows `getting-started-local.md` step by step on each OS | the person creates the config YAML, sets the GitHub and Claude Code tokens (including how to get the Claude Code OAuth token on that OS), answers a round with `status: answered`, approves the spec in `spec-review.md`, and uses `BOARD.md` or `ATTENTION.md` or `railhand lead status` to see the story state. `railhand doctor` passes and the first question round appears. Every step works as written, or the person lists the unclear steps |
| TC-2313 | AC-2303.7 | the same person | follows `write-a-custom-module.md` from an empty folder | their own notifier is listed as loaded by `railhand doctor` and receives a notification in a test run |
| TC-2314 | AC-2303.10, AC-2306.2, AC-2306.3, AC-2307.1 | a person who does not know the orchestrator, and five pages chosen by the person, among them `architecture.md`, `processing-workflow.md` and `replace-modules.md` | reads `architecture.md` first, then opens the pages on GitHub and in Obsidian, in a light and a dark theme | every diagram is drawn and readable, has at most 15 nodes, and the pages are easy to read (B1). After `architecture.md` alone, the person names the main parts, says how they are connected and explains how `markdown` is replaced by `atlassian`. The person lists each fact that `architecture.md` repeats from another page |
| TC-2320 | AC-2311.1 to AC-2311.4 | a small spec, and files that name defined IDs, story IDs below 100, the unused numbers, and IDs that are not defined: alone, in a range, in a list and in short forms. A file of `docs/validation/` and a binary file | `checkSpecRefs` | one finding with file, line and ID for each ID that is not defined, and no other finding |

AC-2303.4 to AC-2303.6, AC-2303.8, AC-2305.2 and AC-2307.5 are content rules. The review of T-45 checks them.

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-2301 to FR-2309 (the check script) | TC-2301 to TC-2309 | T-39 |
| FR-2301, FR-2302, FR-2304, FR-2305 (the pages in the real repository) | TC-2310 | T-39, T-40, T-41, T-42, T-43, T-44, T-45, T-57 |
| FR-2303, FR-2306, FR-2307 (read by a person) | TC-2312 (T-45), TC-2313 (T-45), TC-2314 (T-45) | T-45 |
| FR-2310 | TC-2311 | T-37 |
| FR-2311 | TC-2320 | T-00 |

TC-2310 grows with the tasks: each task makes the check of its own packages real. TC-2312 to TC-2314 are manual and listed in the test strategy.
