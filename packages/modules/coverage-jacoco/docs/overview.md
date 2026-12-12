# coverage-jacoco: overview

Read this page to learn what the module `coverage-jacoco` does and what you need to use it. After it, you can decide if your Java or Kotlin project works with the coverage check of `railhand`.

## What it does

The module reads a JaCoCo XML report and turns it into a simple list of covered and missed lines for each source file. JaCoCo is a Java tool that records which lines ran during the tests, and the XML report is its result file. The engine uses the list to find out how much of the new code of an agent the tests cover. The module only reads the report. It does no math, reads no git diff and knows no limits. It needs no setup and no secret.

## Ports and modes

The module gives one adapter.

| Port | Adapter ID | What it does here |
|---|---|---|
| `CoverageReader` | `jacoco` | Reads one JaCoCo XML report file and returns the covered lines, the missed lines and the methods of each source file |

The module has no config block and no command. The engine selects it with the key `modules.coverage`, and the default is `[coverage-jacoco]`. The engine picks this reader when the profile of the repository has `coverageFormat: jacoco`.

| Run mode | Works | Reason |
|---|---|---|
| `local` | Yes | The module only reads a local file |
| `github-actions` | Yes | The report is a file in the checkout of the runner |
| `service` | Yes | The report is a file in the checkout of the service |

## Where it fits

The report comes from the build of the target repository, not from `railhand`. Gate 3 of the engine runs the test command of the profile and then asks this module to read the report. The engine compares the result with the added lines of the diff.

Figure: how the report of the build reaches the coverage check of the engine.

```mermaid
flowchart LR
  PROF[profile.md of the repository]:::data -->|coverageReport and coverageFormat| ENG[core-engine Gate 3]:::core
  ENG -->|runs the test command| BUILD[Gradle or Maven build]:::external
  BUILD -->|writes| REP[JaCoCo XML report]:::data
  ENG -->|reader.read path| MOD[coverage-jacoco module]:::module
  REP --> MOD
  MOD -->|CoverageModel| ENG
  ENG -->|new code coverage and CRAP| RES[gate result]:::done
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: blue is the engine, green is the module, gray is the build of the target repository, yellow is a file and teal is the gate result.

The module has no neighbour module. Another reader, for example for lcov, can be added as a new module and named in `modules.coverage`. See [Replace modules](../../../core-engine/docs/guide/replace-modules.md).

## What you need

| Need | Detail |
|---|---|
| Account | None. The module calls no outside system. |
| Secret | None. The module reads no environment variable. |
| Node.js | 24.12 or newer, the same as the `railhand` command |
| Install | Nothing extra. The package `@railhand/cli` lists the module in its `dependencies`. |
| A JaCoCo report | A build of the target repository that writes the XML report. Gradle and Maven can do it. |
| Profile keys | `coverageReport` and `coverageFormat: jacoco` in the front matter of `profile.md` of the repository |

The module cannot create the report. Your build must write it when the tests run. The page [How it works](how-it-works.md#files-and-data) shows the example commands. Without the two profile keys, the coverage check has the status `NOT_VERIFIED` and does not block.

## Next steps

- [Replace modules](../../../core-engine/docs/guide/replace-modules.md)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
- [Configuration of the module](configuration.md)
