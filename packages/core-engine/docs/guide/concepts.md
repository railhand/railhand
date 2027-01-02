# Concepts

Read this page to learn the few ideas that the other pages use. After it, you can tell what a story, a part, a port, a module and a pack are.

## Story, part and review request

A story is one piece of work that you give to `railhand`. In the `markdown` tracker it is a story file. In the `atlassian` tracker it is a Jira issue. The story has a kind:

| Kind | What `railhand` does |
|---|---|
| `feature` | Builds a new feature and opens draft pull requests. |
| `bug` | Finds the cause of a bug and fixes it. The spec has the sections of a bug. |
| `review` | Reviews a pull request of another developer. It posts comments and changes no code. This is the review request. |
| `pr-fix` | Takes an existing pull request, answers its open review threads and pushes fixes to its branch. |

A `feature` or `bug` story moves through these steps:

1. `railhand` reads the story and the repository. It asks questions when something is not clear.
2. It writes a specification. A person approves it in `SPEC_REVIEW`.
3. It splits the work into parts and makes one sub-task for each part.
4. For each part, an agent writes a plan and then the code. The orchestrator runs the quality gates and an AI review.
5. It opens a draft pull request for the part. People review and merge it.

A part is one slice of the story that can be built, tested and merged alone. One part has one sub-task in the tracker, one plan, one branch and one pull request. A story with three parts gives three pull requests.

Figure: one story has a specification and several parts, and each part ends in one draft pull request.

```mermaid
flowchart LR
  S[story]:::external --> Q[questions and answers]:::person
  Q --> SP[specification]:::data
  SP --> AP[person approves]:::person
  AP --> P1[part 1: sub-task, plan, branch]:::core
  AP --> P2[part 2: sub-task, plan, branch]:::core
  P1 --> PR1[draft pull request 1]:::external
  P2 --> PR2[draft pull request 2]:::external
  PR1 --> M[person reviews and merges]:::person
  PR2 --> M
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: purple is a step of a person, blue is a part that `railhand` handles, yellow is a document and gray is the tracker or the code host.

The story and each part have a state. The state says where the work is.

- The states of a story are `ANALYZING`, `NEEDS_REFINEMENT`, `SPEC_DRAFTING`, `SPEC_REVIEW`, `PLANNING`, `IMPLEMENTING`, `HUMAN_REVIEW`, `REVIEWING`, `REVIEWED`, `BLOCKED`, `CANCELLED` and `DONE`.
- The states of a part are `PLANNING`, `PLAN_REVIEW`, `PLANNED`, `CODING`, `GATES`, `AI_REVIEW`, `FIXING`, `PR_REVIEW`, `REBASING`, `HUMAN_REVIEW`, `DONE`, `BLOCKED` and `CANCELLED`.

A state machine in the code decides the next step. An AI agent never decides it. Any state can go to `BLOCKED` when a limit is reached or an error stays. `BLOCKED` means that the story or the part stops and waits for a person. You answer, fix the cause and run `railhand resume <key>`.

A review request is a story of the kind `review`. It has only three states: `ANALYZING`, `REVIEWING` and `REVIEWED`. Its only result is a review with comments on the pull request.

## Ports and adapters

A port is a TypeScript interface for one kind of outside work, for example "read and write issues". An adapter is a class that implements one port for one product, for example Jira. The engine calls only the ports. It does not know which adapter is behind a port.

Figure: the engine calls ports, a module implements each port, and the module talks to the outside system.

```mermaid
flowchart LR
  E[core-engine]:::core --> P1[IssueTracker, StateStore, DocsStore]:::core
  E --> P2[CodeHost]:::core
  E --> P3[AgentRunner]:::core
  E --> P4[Notifier]:::core
  P1 --> M1[markdown or atlassian]:::module
  P2 --> M2[github]:::module
  P3 --> M3[claude-code, cursor-cli, copilot-cli or pi]:::module
  P4 --> M4[desktop, slack-webhook and more]:::module
  M1 --> X1[story files or Jira]:::external
  M2 --> X2[GitHub]:::external
  M3 --> X3[agent CLI]:::external
  M4 --> X4[desktop or Slack]:::external
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
```

Legend: blue is the core and a port, green is a module and gray is an outside system.

This is why you can replace Jira with Markdown files and change nothing else. The ports and the adapters that come with `railhand` are:

| Port | What it does | Adapters that come with `railhand` |
|---|---|---|
| `IssueTracker`, `StateStore`, `DocsStore` | Stories, saved state and documents. One module gives all three. | `markdown`, `atlassian` |
| `CodeHost` | Repositories, branches and pull requests. | `github` |
| `RepoLocator` | Finds and clones repositories. | built into `core-engine` |
| `AgentRunner` | Runs one AI coding agent for one task. | `claude-code`, `cursor-cli`, `copilot-cli`, `pi` |
| `Notifier` | Tells a person that they must act. | `console` (built in), `markdown-attention`, `desktop`, `slack-webhook`, `jira-mention` |
| `WebUi`, `AuthProvider` | The web page and the login. | `web-ui`, `auth-oidc`, `auth-ldap` |
| `PromptStore` | Prompts, roles and skills. | built into `core-engine` |
| `BestPracticesProvider` | Rules for a technology. | `best-practices-library`, `none` (built in) |
| `CoverageReader` | Reads the coverage report of a build. | `coverage-jacoco` |
| `LeadAdvisor` | Helps the Team Lead after a failure. | `agent` and `none` (built in) |

## Modules, packs and plugins

A plugin is a package that `railhand` loads at start. A package is a plugin when its `package.json` has the field `railhand`. This field is the manifest. It names the kind of the plugin, the modes that it works in and what it provides.

| Kind | Has code | What it holds |
|---|---|---|
| `module` | yes | One or more adapters and a module ID, such as `markdown` or `claude-code`. |
| `prompt-pack` | no | The prompts, the roles and the skills. |
| `best-practices-pack` | no | The best practices files for technologies. |
| `content-pack` | no | Prompts, roles, skills, review checks and presets of a company. |

A module is a plugin with code. A pack is a plugin with files only. The loader finds plugins in two places:

- the packages that the `railhand` distribution lists in its `dependencies`
- the sub-folders of `plugins.dir`, where `railhand plugin add` installs a package

The config chooses which module serves a port, for example `modules.tracker: atlassian`. The engine starts only the modules that the config selects. The key `modules.allowed` can limit the modules that may run.

A module imports only the types of `core-api`. It never imports another module or `core-engine`. The engine gives it a `ModuleContext` with a logger, a folder for its data, an HTTP client and a reader for secrets. The README of `core-engine` lists the rules of a module.

## Where files and repositories live

| Setting | What it is | What it is not |
|---|---|---|
| `workDir` | The private orchestrator state: lock, stories, logs, run history, knowledge and module data | The folder where people edit stories |
| `repositories.roots` | A list of local clone folders | The story folder or `workDir` |
| `markdown.dir` | The human-readable story files, boards and question rounds | `workDir` or `repositories.roots` |
| `repositories.catalog` | An optional map from a short name to `<code-host-id>:<owner>/<repo>` | A required field or a folder list |
| `codeHosts[].orgs` | An optional list with default `[]` of owners. It limits code search and the URLs that the code host reads | A permission grant |
| story `repository` field | The target repository in the YAML front matter | Body text or a folder or file URL |

`workDir` is private orchestrator state. It holds the lock file `.lock`, stories, logs, run history, knowledge and module data. `repositories.roots` is a list of local clone folders. The first root holds short-lived agent checkouts at `<first-root>/railhand-checkouts/<sub-task-key>/`. With no roots, these checkouts are under `<workDir>/checkouts/`.

`markdown.dir` is separate from `workDir`. It holds the human-readable story files, `BOARD.md`, `ATTENTION.md` and question rounds. See [Files and data of the markdown module](../../../modules/markdown/docs/how-it-works.md#files-and-data) for the file list.

The target repository is always cloned from its remote. `railhand` does not edit the user's existing checkout and does not take uncommitted changes from that checkout.

`repositories.catalog` is optional. It maps a short name to `<code-host-id>:<owner>/<repo>`.

```yaml
# example-config
user: { name: jdoe }
modules: { tracker: markdown, agent: claude-code }
repositories:
  roots: [~/projects]
  catalog: { demo: public:yourcompany-oss/demo-service }
markdown: { dir: ~/railhand }
```

The story `repository` front matter field accepts a catalog short name such as `demo`. It also accepts `<code-host-id>:<owner>/<repo>` such as `public:railhand/railhand`. A repository-root URL such as `https://github.com/railhand/railhand` works without a catalog entry, when the code host reads this owner.

```markdown
---
status: ready
type: feature
title: Add a discount endpoint
repository: https://github.com/railhand/railhand
---
```

The URL must be the URL of the repository root, not a folder or file inside the repository. A URL written only in the body text is not the `repository` field.

`codeHosts[].orgs` is optional and defaults to `[]`. With names, the code host reads repository and pull request URLs of these owners only, and code search is limited to these organizations. It does not grant or remove token permissions. The form `<code-host-id>:<owner>/<repo>` can name any owner. With empty `orgs`, the code host reads the URL of every owner, and `railhand` skips code search and logs the warning `searchCode needs codeHosts[].orgs. No search was made.`. For GitHub App authentication, the first name in `orgs` finds the installation. See [Owners and URLs](../../../modules/github/docs/configuration.md#owners-and-urls).

## Related repositories

A related repository is a repository that a story needs to read, for example a library that the target repository uses. The agents that write the spec and the plan, and the agents that implement the parts, get its folder. They also get its README and its list of files. The review agents do not get these. A related repository is context only. The agents are told not to change it.

There are three ways to name related repositories.

- **In the config.** Put the folders with your clones into `repositories.roots`. `railhand` finds a repository there by its folder name or by the URL of `origin`, when the requirements of a story name it. It does not search the parent folder of the target repository.
- **A link in the story.** Write the web address of the repository into the description of the story, for example `https://github.yourcompany.example/yourcompany/lib`. The host must be one of `codeHosts`. When its `orgs` has names, the owner must be one of them. `railhand` makes a shallow clone for this story in `<clone root>/.related/<story key>/` and deletes it when the story is done or cancelled. A link to an issue, a pull request or a file is not a repository link.
- **A local folder in the story.** Write a line `Related repositories:` with folders, or a list under a heading `Related repositories`. This works only in the `local` mode. A folder can be one repository or a folder that holds repositories.

```text
Add the field `color` to the order. The change needs the new version of our client library.

Related repositories: ~/projects/client-library, ~/projects/shared
```

A local repository that is not on the default branch (`main` or `master`) is used as it is. `railhand` does not fetch, pull or switch it. So you can change a library on a branch, publish a local `SNAPSHOT` version and then run a story of a service that uses it. A repository that the story names by its folder is always used as it is.

Only the description of a story counts. Comments and attachments name no repository. A story can name at most 5 folders and 5 links.

### Safety

- A folder of a story must be an absolute path that holds a git repository. A network path is not opened.
- The file system root, the home folder, a folder above the home folder and a folder inside `workDir` are not opened.
- The agent can read every file of a related repository, also the files that git ignores, such as `.env` files. Name only folders whose content may go into a spec.
- With the `atlassian` tracker, other people can write the description of a story, also in the `local` mode. Read the description before you start such a story.
- A repository link is read with the token of the code host. In `service` and `github-actions` mode, everybody who can write a story can make `railhand` read each repository that this token can read. Give the token only the access that you need.
- An agent that implements a part has full file access on your computer. `railhand` cannot stop it from writing into your related folder. It blocks `git commit` and `git push`, and it writes a warning and the event `related-repository-changed` to the run log when the folder is different after a run.

## Words used in these docs

| Term | Meaning |
|---|---|
| Orchestrator | The program `railhand`. |
| Owner | The person who started the work on a story. |
| Tracker | The place of the stories, for example Jira or a folder of Markdown files. |
| Tracker setup | The module that gives `IssueTracker`, `StateStore` and `DocsStore` together. |
| Code host | The service of the repositories and pull requests, for example GitHub. |
| Target repository | The repository where the story is built. A story has one. |
| Related repository | A repository that `railhand` only reads. |
| Specification | The document of what to build. A person approves it. |
| Sub-task | The tracker record of one part. |
| Plan | The coding tasks of one part. |
| Question round | One message with all open questions and the answers to them. |
| Quality gate | A check that work must pass before the next step. The gates have the numbers 0 to 6. |
| Finding | One problem that a review found, with a severity of `CRITICAL`, `HIGH`, `MEDIUM` or `LOW`. |
| Fix round | One try of a fix agent to repair failed gates or findings. |
| Agent run | One start of a coding agent with one prompt. |
| Role | The setup of one agent run, for example Developer or Quality Engineer. |
| Skill | A folder with a `SKILL.md` file. It teaches the agent one task. |
| Team Lead | The part of the core that orders the work and handles failures. Only it starts, stops and retries work. |
| Tick | One round of the Team Lead: read the state, decide and run the actions. |
| Work unit | One step of a story or a part that needs an agent run or a long command. |
| Breaker | A switch for one outside system that stops new work after many failures in a row. |
| Kill switch | The key `killSwitch` or a button of the web page. It stops all agent runs. |
| Mode | How `railhand` runs: `local`, `github-actions` or `service`. |
| Work folder | The private folder `workDir` with the lock, the stories, the logs and the knowledge. |
| Checkout | A full clone of the target repository for one part. |
| Repository knowledge | Markdown files about one repository, such as its profile, standards and limits. |
| Preset | A YAML file that another config file extends. |

## Next steps

- [Configuration](configuration.md)
- [The CLI reference](cli-reference.md)
- [The README of core-engine](../../README.md)
