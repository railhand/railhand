# markdown: overview

Read this page to learn what the module `markdown` does and what you need to use it. After it, you can decide if this tracker setup fits your first trial of `railhand`.

## What it does

The module `markdown` is a tracker setup that keeps everything in a local folder of Markdown and JSON files. You write a story as a file and drop it in the folder `inbox/`. The module turns it into a story folder with a key such as `TASK-0001`. It writes the questions, the spec review and the state of each story as files, and you answer by editing them. It calls no outside system and needs no secret.

## Ports and modes

The module gives four adapters. The three tracker ports always come together, so one value of `modules.tracker` replaces all of them.

| Port | Adapter ID | What it does here |
|---|---|---|
| `IssueTracker` | `markdown` | Finds story files, reads your answers and requests, writes statuses, questions, messages and sub-tasks |
| `StateStore` | `markdown` | Saves the record of each story in `state.json` |
| `DocsStore` | `markdown` | Writes the spec to `spec/` and reads your decision in `spec-review.md` |
| `Notifier` | `markdown-attention` | Adds each notification to `ATTENTION.md` |

The module also adds two commands: `railhand markdown start <file>` and `railhand markdown review <pull-request-url>`. You normally use the short core commands `railhand start` and `railhand review`. The notifier is on when `modules.tracker` is `markdown`, so you do not list it in `modules.notifiers`.

| Run mode | Works | Reason |
|---|---|---|
| `local` | Yes | The folder is on your computer |
| `github-actions` | No | The start stops with the error `Module markdown does not support the mode github-actions (it supports local)` |
| `service` | No | The same error, with the mode `service` |

## Where it fits

The engine calls the four adapters. You and the module share the folder `markdown.dir`. The module keeps its own small state file in the private data folder of the engine.

Figure: the module `markdown` with the engine, the other modules, you and the files that it writes.

```mermaid
flowchart LR
  YOU[you]:::person -->|write and answer| DIR[markdown.dir folder]:::data
  MOD[markdown module]:::module -->|writes stories and overview files| DIR
  DIR -->|story files and answers| MOD
  ENG[core-engine]:::core -->|calls four adapters| MOD
  MOD -->|attention.json| DD[dataDir]:::data
  ENG -->|pull requests| GH[github module]:::module
  GH --> GHX[GitHub]:::external
  ENG -->|runs the agent| AG[claude-code module]:::module
  AG --> RUN[agent run]:::agent
  ENG -->|tells you| NT[desktop module]:::module
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: blue is the core, green is a module, purple is you, pink is an agent run, gray is GitHub and yellow is a file or folder.

The modules `github`, `claude-code` and `desktop` are the usual neighbours in a local setup. They do not depend on `markdown`. Another tracker, for example `atlassian`, can replace it. See [Replace modules](../../../core-engine/docs/guide/replace-modules.md).

## What you need

| Need | Detail |
|---|---|
| Account | None. The module calls no outside system. |
| Secret | None. The module reads no environment variable for a secret. |
| Node.js | 24.12 or newer, the same as the `railhand` command |
| A folder | A writable folder on a local disk. The default is `~/railhand`. |
| An editor | Any text editor. You can also open the folder as an Obsidian vault. |
| One process | One `railhand` process for each folder. Two people must not share one folder. |

The full flow with an agent and a pull request needs more modules, and they have their own needs. The example `local-markdown.yaml` of the package `@railhand/cli` shows the whole setup.

## Next steps

- [Replace modules](../../../core-engine/docs/guide/replace-modules.md)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
- [Configuration of the module](configuration.md)
