# Best practices pack: overview

This page explains what the package `@railhand/best-practices` holds and how `railhand` uses it. After it, you know where the rules are, which technologies exist and how a rule reaches an agent.

## What the pack is

The pack is a set of Markdown files with rules for one technology and one version line. A rule says what to do and shows one good and one bad example. The pack has no code. Its `src/index.ts` is an empty export, so the package builds like the other packages.

An AI agent writes better code when it knows the good practices of the language and the framework version of a repository. Many repositories have no written rules. The pack gives `railhand` a default set for this case. A rule of the repository always wins over a rule of the pack.

The content comes only from public official sources. The text of each rule is written in plain words and has no link.

## Technologies and versions

The pack has one folder for each technology in the root of the package. Each folder has an `index.md`, a `common.md` and one file for each version line. A version line is the part of a version number that selects a file. For Kotlin 2.4.21 the line is `2.4`. For Java 25.0.1 the line is `25`.

| Folder | Version model | Lines | Latest checked |
|---|---|---|---|
| `kotlin` | minor | 2.3, 2.4, 2.5 | 2.5.0 |
| `java` | major | 17, 21, 25 | 25 |
| `spring-boot` | minor | 3.5, 4.0, 4.1, 4.2 | 4.2.1 |
| `grpc` | minor | 1.85, 1.86 | 1.86.0 |
| `webflux` | minor | 6.2, 7.0, 7.1 (Spring Framework) | 7.1.1 |
| `python` | minor | 3.11, 3.12, 3.13, 3.14, 3.15 | 3.15.3 |
| `javascript` | major | 2024, 2025, 2026 (ECMAScript editions) | 2026 |
| `typescript` | minor | 5.9, 6.0, 7.0, 7.1 | 7.1.2 |
| `junit` | major | 5, 6 | 6.1.3 |
| `android` | major | 36, 37 (`targetSdk` API level) | 37.2 |
| `angular` | major | 21, 22 | 22.3.4 |
| `gradle` | major | 8, 9 | 9.9.4 |
| `ktor` | major | 3 | 3.6.3 |
| `maven` | major | 3 | 3.10.3 |
| `micronaut` | major | 4, 5 (Micronaut platform) | 5.2.11 |
| `nodejs` | major | 22, 24, 26 | 26.15.1 |
| `quarkus` | major | 3, 4 (Quarkus platform) | 4.0.2.1 |
| `react` | major | 18, 19 | 19.3.1 |
| `vue` | major | 3 | 3.5.48 |

The pack has about 900 rules in total. A common file is at most about 12 KB and a line file at most about 8 KB, so that the prompts stay small. The model `minor` takes two numbers of a version, such as `4.1` from 4.1.3. The model `major` takes the first number. The file `common.md` holds the rules that are true for all lines. A file of a line holds what is new, deprecated, removed or changed in that line.

## How the rules reach an agent

The module `best-practices-library` reads the files. The knowledge step of the engine merges them into the knowledge of a repository. The merge never changes the pack. Read [Knowledge](../../../core-engine/docs/internals/knowledge.md) for the full step.

Figure: how a rule of the pack becomes a file in the knowledge of a repository.

```mermaid
flowchart LR
  A[pack folders per technology]:::pack --> B[best-practices-library]:::module
  O[overrideDir of your team]:::data --> B
  B --> C[knowledge step]:::core
  P[technologies in profile.md]:::data --> C
  C --> D[best-practices/technology.md]:::data
  D --> E[agent run reads the rules]:::agent
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
```

Legend: orange is the pack, green is a module, blue is the core, yellow is a file or folder and pink is an agent run.

These facts come from the code of the module and of the engine:

1. The module lists each file `<technology>/<file>.md` with its `updated` date. It ignores the folders `history` and `docs`.
2. By default, the module reads the installed package named in `bestPracticesLibrary.pack`. The default is `@railhand/best-practices`. In `local` mode, the key `bestPracticesLibrary.dir` can name a folder instead. Only then can the module write files.
3. When `bestPracticesLibrary.overrideDir` is set, a rule in that folder replaces the rule with the same ID in the pack. A rule that exists only in your folder is not added.
4. The knowledge step reads the technologies and versions from `profile.md` of the repository. A technology gets rules only when its name in the profile is exactly the folder name. The step uses at most `bestPractices.maxTechnologies` of them, from the start of the list. The default is 6.
5. For each technology, it picks the line from `index.md`. A line counts only when it is in `lines` and has its file. It joins the rules of `common.md` and the rules of that line into `best-practices/<technology>.md` of the repository.
6. When the line has no file, the step uses the newest older line. When no older line exists, it uses only `common.md`. In both cases it sends a notice with the command `railhand best-practices update <technology> --version <line>`.
7. The step merges again when the list of source files, their `updated` dates or the merged rules change. So a changed rule in `overrideDir` reaches a repository also without a new date. In the pack, give a changed file a new `updated` date, because `bestPractices.maxAge` reads it.
8. A source file that is older than `bestPractices.maxAge` (default 90 days) gives a warning in the report of the pull request.

The config key `modules.bestPractices` has the default `library`. The value `none` gives no files, and the agent uses only the knowledge of its model.

## Status of the content

Agents wrote the content from public official documentation. A person must review it before the rules are trusted. This manual review is test case TC-2104. The content of 2027-01-02 has no review by a person yet. Until a person approves it in a pull request, treat the rules as a draft.

The automatic tests check the structure, the IDs, the size, links and secrets. They cannot check that a rule is correct. The steps of the review are in the section "Review steps" of the [README](../README.md).

## Next steps

- [The format of a library file](file-format.md)
- [Add a technology or a version line](add-a-technology.md)
- [Knowledge in the engine](../../../core-engine/docs/internals/knowledge.md)
