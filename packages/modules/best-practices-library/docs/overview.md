# best-practices-library: overview

Read this page to learn what the module `best-practices-library` does and what you need to use it. After it, you can decide if the pack is enough for you or if you need your own folder.

## What it does

The module is the library of best-practice rules of `railhand`. It lists, reads and writes Markdown files, with one folder for each technology, for example `kotlin/common.md`. It reads the installed pack `@railhand/best-practices`, a company pack that you added with `railhand plugin add`, or a folder that you choose. Only your own folder can change. Rules from an override folder replace single rules of the library by rule ID. The module never merges files, never starts an agent and needs no secret.

## Ports and modes

The module gives one adapter. The engine selects it with the key `modules.bestPractices`, and the default value is `library`. The value `none` gives no files, and the agent then uses only the knowledge of its model.

| Item | Value |
|---|---|
| Package | `@railhand/best-practices-library` |
| Module ID | `best-practices-library` |
| Port | `BestPracticesProvider` |
| Adapter ID | `library` |
| Config key | `bestPracticesLibrary` |
| Core API | 1 |

The module adds no command, no notifier and no prompt. The commands `railhand best-practices status` and `railhand best-practices update` belong to the core. They call this module.

| Run mode | Works | Note |
|---|---|---|
| `local` | yes | Reads the pack, or the folder `dir`. Writes only when `dir` is set. |
| `github-actions` | yes | Always reads the pack. The key `dir` is ignored and nothing can be written. |
| `service` | yes | The same as `github-actions`. |

The module needs no other module. The pack is a separate package, and it comes with the `railhand` command. A company can [make its own pack](../../../core-engine/docs/guide/write-a-custom-module.md#make-a-best-practices-pack).

## Where it fits

The engine calls the port `BestPracticesProvider` and does not know where the files are. The knowledge step reads the rules of each technology of a repository and merges them into the knowledge of that repository. The module only gives the files.

Figure: the module `best-practices-library` between its sources, the engine and the agent.

```mermaid
flowchart LR
  PACK["pack @railhand/best-practices"]:::pack --> LIB[best-practices-library]:::module
  DIR[folder dir, local mode]:::data <-->|read and write| LIB
  OVR[folder overrideDir]:::data -->|replace rules by ID| LIB
  CFG[config bestPracticesLibrary]:::data --> LIB
  LIB -->|list and read| KN[knowledge step]:::core
  LIB -->|list, read and write| CMD[best-practices commands]:::core
  KN --> BP[knowledge file for each technology]:::data
  BP --> RUN[agent run reads the rules]:::agent
  CMD -->|asks for new texts| AG[agent module with web search]:::agent
  AG -->|new file texts| CMD
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: blue is the engine, green is the module, orange is the pack, yellow is a folder or config and pink is an agent run.

## What you need

The module has no account, no token and no network call. You need these things:

- Node.js 24.12 or newer for the `railhand` command.
- The pack `@railhand/best-practices`. The package `@railhand/cli` lists it as a dependency, so a normal install has it.
- For your own rules, a folder in the same layout as the pack. Put one folder for each technology in it, with `index.md`, `common.md` and the files of the version lines. See the [format of a library file](../../../packs/best-practices/docs/file-format.md).
- To change files, `mode: local` and the key `bestPracticesLibrary.dir`. A pack in `node_modules` is never written.
- For `railhand best-practices update`, an agent module that has web search. That command starts a real agent run, so it can cost money. See [How it works](how-it-works.md#functions).
- For the `git diff` that `best-practices update` prints, a `dir` that is a Git repository. Without it, the files are still written.

The rules of the pack and the way to add a technology are on the pages of the [best practices pack](../../../packs/best-practices/docs/overview.md).

## Next steps

- [Replace modules](../../../core-engine/docs/guide/replace-modules.md)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
- [Configuration of the module](configuration.md)
