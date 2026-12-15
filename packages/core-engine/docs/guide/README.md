# Guide to railhand

This is the index of the integration guide. Use it to find the page that you need to set up, run, replace or extend `railhand`.

## What is railhand

`railhand` is an orchestrator for AI coding agents. You give it a story. It reads the story and the code, asks you questions and writes a specification. You approve the specification. Then it splits the work into parts and runs an AI agent for each part. The orchestrator itself runs the quality gates and opens a draft pull request for each part. People review and merge the pull requests. `railhand` never merges.

Code decides each step. An AI agent only does one small task at a time, and the orchestrator checks the result. You can run `railhand` on your own computer, in GitHub Actions or as a service in a container.

The program is the command `railhand`. It has a small core and many modules. A module connects the core to one outside system, such as Jira, GitHub or Claude Code. You can replace a module or write your own.

## Which page do I read

| I want to | Page |
|---|---|
| Understand the parts of `railhand` and how they connect (read this first) | [Architecture](architecture.md) |
| Learn what a story, a part, a port and a module are | [Concepts](concepts.md) |
| Go from a clean computer to a first story on your computer | [Getting started in local mode](getting-started-local.md) |
| Write the config, set the tokens and see every key | [Configuration](configuration.md) |
| Choose between local, GitHub Actions and service mode | [Run modes](run-modes.md) |
| Replace the tracker, the agent, the notifiers or the login | [Replace modules](replace-modules.md) |
| Run with a local model to save cloud tokens | [Run railhand with a local model](local-model.md) |
| Follow a story, see the states and the gates, and know where to act | [Processing workflow](processing-workflow.md) |
| Change how `railhand` works for your team, from a setting to the code | [Customize the workflow](customize-workflow.md) |
| Write your own module and load it | [Write a custom module](write-a-custom-module.md) |
| Find a command, an option or an exit code | [CLI reference](cli-reference.md) |
| Find the cause of an error, a waiting story or a failed agent run | [Troubleshooting](troubleshooting.md) |

For the details of the engine, see the [README of core-engine](../../README.md). For the command `railhand` and its examples, see the [README of the cli package](../../../cli/README.md).

## The big picture

Figure: the packages of `railhand` in layers. A lower layer never depends on a higher one.

```mermaid
flowchart TB
  U[person]:::person --> CLI[cli: the command railhand]:::core
  CLI --> ENG[core-engine]:::core
  CLI --> MOD[modules]:::module
  CLI --> PACK[packs: prompts and best practices]:::pack
  ENG --> API[core-api: ports and types]:::core
  MOD --> API
  ENG -.->|loads as plugins| MOD
  ENG -.->|reads| PACK
  MOD --> EXT[Jira, GitHub, Slack, agent CLIs]:::external
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
```

Legend: blue is the core, green is a module, orange is a pack, purple is a person and gray is an outside system.

- `core-api` holds the ports (interfaces) and the types. It has no logic.
- `core-engine` holds the state machines, the quality gates, the Team Lead and the CLI commands. It calls only ports and never imports a module.
- A module implements one or more ports for one product. It imports only the types of `core-api`.
- A pack has files and no code. It holds prompts, roles, skills and best practices.
- `cli` is the distribution. It bundles the core, the packs and most modules into the command `railhand`. The login modules `auth-oidc` and `auth-ldap` are installed on their own.
