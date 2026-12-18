# Architecture

Read this page first. After it, you know what `railhand` is made of, how the parts connect and why you can replace a module without a change in the rest.

## What railhand is made of

`railhand` is a small core with many modules around it. The core decides what happens next. A module talks to one outside system. A pack gives files such as prompts. The command `railhand` bundles them.

Figure: the parts and who calls whom.

```mermaid
flowchart TB
  P["Person<br/>starts, answers, approves, merges"]:::person

  subgraph CORE["Core (owns control flow)"]
    CLI["@railhand/cli<br/>railhand command + Docker"]:::core
    ENG["@railhand/core-engine<br/>state machines, gates, Team Lead"]:::core
    API["@railhand/core-api<br/>13 typed ports, schemas, errors"]:::core
  end

  subgraph PLUGINS["Plugins (swappable via config)"]
    MOD["Modules (14 adapters)<br/>trackers, agents, host, notifiers, auth"]:::module
    PACK["Content packs (no code)<br/>prompts, roles, skills, best practices"]:::pack
  end

  subgraph ENV["Outside systems and local storage"]
    EXT["Outside systems<br/>Jira, Confluence, GitHub, Slack, CLIs"]:::external
    WORK["Work folder (workDir)<br/>state, logs, checkouts, kill switch"]:::data
  end

  P --> CLI
  CLI --> ENG
  ENG -->|calls ports only| API
  MOD -->|implements| API
  ENG -.->|loads via manifest| MOD
  ENG -.->|reads Markdown| PACK
  ENG -->|persists state| WORK
  MOD -->|HTTP, CLI or files| EXT

  style CORE fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style PLUGINS fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style ENV fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: blue is the core, green is a module, orange is a pack, purple is a person, gray is an outside system and yellow is a store of files.

## The core

The engine in `core-engine` is the only part that controls the work. It reads the config, loads the plugins and runs the state machines of the stories, the quality gates, the agent runs and the Team Lead. It does not know Jira, GitHub or any AI product. It does not write a prompt. It never merges a pull request.

The ports are the interfaces in `core-api`. A port describes one kind of outside work, such as "read an issue" or "open a draft pull request". `core-api` has the ports and the types and no logic. See [Concepts](concepts.md) for the words.

The `cli` package is the distribution. It has the command `railhand`, the example files and the Docker image. It has no logic of its own. It only bundles the core, the packs and most modules.

## Modules and packs

A module is a package with code that gives adapters for one or more ports. A pack is a package with files and no code. This table lists the modules by role. The role is the job that one run needs exactly once or more:

| Role | Module | What it does | Page |
|---|---|---|---|
| Tracker setup | `markdown` | Stories, questions, spec review and state in local Markdown files | [overview](../../../modules/markdown/docs/overview.md) |
| Tracker setup | `atlassian` | Stories, state and specs in Jira and Confluence | [overview](../../../modules/atlassian/docs/overview.md) |
| Agent | `claude-code` | Runs tasks with the Claude Code program | [overview](../../../modules/claude-code/docs/overview.md) |
| Agent | `cursor-cli` | Runs tasks with the Cursor program | [overview](../../../modules/cursor-cli/docs/overview.md) |
| Agent | `copilot-cli` | Runs tasks with the GitHub Copilot program | [overview](../../../modules/copilot-cli/docs/overview.md) |
| Agent | `pi` | Runs tasks with the `pi` agent, with a cloud provider or a local model | [overview](../../../modules/pi/docs/overview.md) |
| Code host | `github` | Clones, branches, draft pull requests, checks and reviews on GitHub | [overview](../../../modules/github/docs/overview.md) |
| Notifier | `desktop` | A pop-up on your computer when you must act | [overview](../../../modules/desktop/docs/overview.md) |
| Notifier | `slack-webhook` | A message in a Slack channel | [overview](../../../modules/slack-webhook/docs/overview.md) |
| Best practices | `best-practices-library` | Reads and writes the best practices library | [overview](../../../modules/best-practices-library/docs/overview.md) |
| Coverage | `coverage-jacoco` | Reads a JaCoCo coverage report | [overview](../../../modules/coverage-jacoco/docs/overview.md) |
| Web UI | `web-ui` | An optional web page with the list of stories and the kill switch | [overview](../../../modules/web-ui/docs/overview.md) |
| Web login | `auth-oidc` | Login with OpenID Connect | [overview](../../../modules/auth-oidc/docs/overview.md) |
| Web login | `auth-ldap` | Login with an LDAP directory | [overview](../../../modules/auth-ldap/docs/overview.md) |

The core also has a notifier `console`, which is always on, and the choices `none` for best practices and for the Team Lead advisor. The packs are `@railhand/prompts` (prompts, roles and skills) and `@railhand/best-practices` (rules for technologies). The external systems are the tracker, the code host, the agent program and the notification services. `railhand` calls them only through a module.

What each part does not do is as important as what it does. A module does not decide the next step of a story. It does not start another module. The engine does not call an outside system by itself. A pack does not run any code.

## How the parts work together

One work step of a story follows the same path every time. A person acts at the points in purple.

Figure: one work step from the saved state to the result.

```mermaid
flowchart TB
  subgraph LOOP1["1. Observe, Decide and Schedule (pure core logic)"]
    direction LR
    STATE["Saved state<br/>state.json or Jira props"]:::data --> OBS["Observe<br/>read tracker + code host"]:::core
    OBS --> DEC["Pure state machine<br/>decide next actions"]:::core
    DEC --> LEAD["Team Lead tick<br/>priority, slots, breakers, budget"]:::core
  end

  subgraph LOOP2["2. Execute, Verify and Persist (side effects)"]
    direction LR
    RUN["Agent run (sandbox)<br/>1 bounded prompt -> 1 JSON"]:::agent --> GATE["Quality gates (code)<br/>lint, tests, coverage, gitleaks"]:::core
    GATE --> WRITE["Module adapters<br/>write tracker, docs, PR, notices"]:::module
    WRITE --> SAVE["Persist state + logs<br/>safe restart point"]:::data
  end

  HUMAN["Person acts<br/>answers, approves spec, reviews PR"]:::person

  LOOP1 -->|ready work unit| LOOP2
  LOOP2 -->|needs input or review| HUMAN
  HUMAN -->|next poll| LOOP1

  style LOOP1 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style LOOP2 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
```

Legend: yellow is a file, blue is the core, pink is an agent run, green is a module and purple is a person.

1. The engine reads the saved state of each story and asks the ports for what changed. This step has no side effect.
2. A state machine, which is a pure function of code, decides the actions. An AI agent never decides the next step.
3. The Team Lead picks which ready work starts now and handles failures.
4. For work that needs an agent, the engine starts the agent module with one prompt and one task.
5. The engine runs the quality gates itself. It does not trust what an agent says.
6. The modules write the result to the tracker, the documents and the code host. The engine saves the state before and after each outside write, so a restart is safe.
7. A person answers questions, approves a specification or reviews a pull request. The next step starts from the new state.

[Processing workflow](processing-workflow.md) shows the states and the gates in detail.

## How a module is connected

A module needs no change in the engine. It only needs to be found and chosen.

1. The package has a manifest in the field `railhand` of its `package.json`. The manifest names the module ID, the run modes, the config blocks and the adapters.
2. The plugin loader finds the package in two places: the packages that the distribution lists as dependencies, and the sub-folders of `plugins.dir`.
3. The loader builds one registry of all adapters, prompts, roles and skills. The registry does not change while the process runs.
4. The config chooses a module by its name in the block `modules`, for example `modules.tracker: atlassian`.

The engine never imports a module. It calls only ports. This is the rule that keeps the core free of any product. [Write a custom module](write-a-custom-module.md) shows the steps.

## Why a module can be replaced

Two modules that implement the same ports look the same to the engine. The engine knows only the port, and the config chooses the module. So a swap needs a change of the config and the credentials, and no change of code.

When you replace a module:

- These stay the same: the state machines, the gates, the prompts, the Team Lead and all other modules.
- These change: the config values, the credentials, the place where the data lives and the run modes that work.

Two rules limit the choice. A tracker setup gives the three ports `IssueTracker`, `StateStore` and `DocsStore` together, so you replace all three at once. And one run has exactly one tracker setup and one agent module. The start stops when the config selects two.

The config cannot replace the state machines, the gates and the Team Lead. They are code. See [Customize the workflow](customize-workflow.md) for what config can change.

## Example: from Markdown files to Jira and Confluence

The `markdown` tracker setup keeps everything in files that you read and write. The `atlassian` tracker setup keeps it in Jira and Confluence. The engine does not see the difference.

Figure: the same engine with the `markdown` setup and with the `atlassian` setup.

```mermaid
flowchart LR
  subgraph UNCHANGED["Unchanged across swap"]
    E["core-engine<br/>state machines, gates,<br/>Team Lead, prompts"]:::core
    P["3 Tracker Ports (core-api)<br/>IssueTracker<br/>StateStore<br/>DocsStore"]:::core
    E -->|calls ports| P
  end

  CFG{"modules.tracker<br/>in config.yaml"}:::core
  P --> CFG

  subgraph MD["Option A: markdown (local mode)"]
    M["@railhand/markdown"]:::module --> F["Local files in markdown.dir<br/>inbox/, stories/, round-NN.md,<br/>spec-review.md, state.json"]:::data
  end

  subgraph ATL["Option B: atlassian (all 3 modes)"]
    A["@railhand/atlassian"]:::module --> J["Jira<br/>issues, comments, sub-tasks,<br/>issue properties"]:::external
    A --> C["Confluence<br/>spec pages + page status"]:::external
  end

  CFG -->|markdown| M
  CFG -->|atlassian| A

  style UNCHANGED fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style MD fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style ATL fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
```

Legend: blue is the unchanged core, green is the module that you choose, yellow is a folder of files and gray is an outside system.

| | `markdown` | `atlassian` |
|---|---|---|
| Stories | A file in `inbox/`, then `stories/<KEY>/` | A Jira issue |
| State | `state.json` in the story folder | Properties of the Jira issue |
| Questions | A file `questions/round-NN.md` | A Jira comment |
| Specification | Files in `spec/` and a decision in `spec-review.md` | Confluence pages and a page status |
| Modes | `local` | `local`, `github-actions` and `service` |

The one config value that changes is `modules.tracker`. The block of the new module, for example `atlassian`, is added and the old block is removed. The agent, the code host and the workflow stay the same. [Replace modules](replace-modules.md) has the YAML before and after.

## Next steps

- [Concepts](concepts.md)
- [Replace modules](replace-modules.md)
- [Write a custom module](write-a-custom-module.md)
