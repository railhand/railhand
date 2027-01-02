# Knowledge

This page explains how the engine learns about a target repository before it writes a spec or code. After it, you know which files the knowledge step writes, when they expire and how a person approves the commands that the gates run.

The folder is `src/knowledge/`, with the commands in `src/commands/knowledge.ts` and `src/commands/best-practices.ts`. The main class is `KnowledgeService`.

## What the knowledge step makes

For each repository the step keeps a folder `<workDir>/repos/<repository>/knowledge/`. It also keeps a full clone of the default branch in `<clone root>/.knowledge/<host>--<owner>--<name>/`. `<clone root>` is the managed root of AC-803.7.

| File | Who writes it | Content |
|---|---|---|
| `profile.md` | The agent, then the engine | The commands for format, lint, tests and more. Tools, coverage settings and paths |
| `standards.md` | The agent | The coding rules that the repository states |
| `limitations.md` | The agent | What an agent must know about the build and the tools |
| `glossary.md` | The agent | The words of the project |
| `best-practices/<technology>.md` | The engine, from the library | Rules for each technology of the repository |
| `overrides.md` | People only | Facts that correct the other files. The engine never writes it |
| `inventory.json`, `approvals.json`, `profile-check.json`, `history/` | The engine | The input files, the approval, the fix rounds and older versions |

The engine always sets the front matter keys `type`, `kind`, `repository`, `created`, `updated`, `validated`, `sourceCommit` and `inputsHash`, whatever the agent wrote. A new or changed profile has `verified: false` until `fullCheck` passes.

In the front matter of a knowledge file a number with a dot is read as text, so `version: 3.10` stays `3.10`. Only `timeouts` are numbers.

## The steps of `prepare`

`KnowledgeService.prepare(repo, story)` is the one entry point of the workflow. It takes a lock for the repository, so two refreshes of one repository run one after the other.

Figure: what `prepare` does and how it ends.

```mermaid
flowchart TB
  A[sync the source clone and build the inventory]:::core --> B[analyze-repository writes the missing files]:::agent
  A --> C[refresh the expired files]:::core
  B --> D[merge the best practices]:::core
  C --> D
  D --> E[profile gate: grammar, approval, tools, install, fullCheck]:::core
  E -->|new or changed commands| F[needs-approval]:::person
  E -->|failed after two fix rounds| G[blocked]:::blocked
  E -->|ok| H[ready: the versions of the files]:::done
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: blue is the core, pink is an agent run, purple is a person, red is a stop and teal is a good end.

The result is one of three values:

- `ready` has the `updated` time of each file. The workflow saves it in the story record.
- `needs-approval` has a question round. The workflow posts it and calls `answer` after the reply. Then it calls `prepare` again.
- `blocked` has a reason. Only a missing `profile.md` blocks at the file step.

## Freshness

Each file expires for one of two reasons. Its age is over `knowledge.ttl` (7 days by default), or an input file of its own kind changed.

The inventory (`inventory.ts`) lists the input files of the repository by category, such as build, dependency, lock, wrapper, tool, CI, Markdown and AI instruction files. The table `KIND_CATEGORIES` in `kinds.ts` says which categories matter for which file. For example `glossary.md` depends only on Markdown and AI files. The value `inputsHash` is the SHA-256 over the sorted paths and hashes of these inputs.

The known file names come from `known-files.yaml`. A repository can add more with `knowledge.knownFiles`. The postbuild script copies the file to `dist/`.

## Safe saving

An agent writes the text of a knowledge file, so the engine checks it before it saves it.

1. `checkKnowledgeFile` checks the front matter, the required sections, the rule IDs, the size against `knowledge.maxFileKb` and links. It has no I/O.
2. `checkBeforeSave` adds a scan for secrets with `gitleaks dir` on a temp folder.
3. A file that fails the checks is not saved. The old file stays, and the log tells the reason.

A `profile.md` of an agent is also checked as the engine reads it. Its front matter must be valid YAML with values of the right type, for example a text in `env` and in each command. Else it is not saved.
4. A copy of the old version goes to `history/` so that a running story can read the version it started with. The new text then replaces the file in one step, so the file is never missing. A best-practices file of a technology that left the profile moves to `history/`.

## The profile gate and the approval

The profile has the commands that the gates run. The commands come from an agent, so a person must approve them (decision D-27).

`gateProfile` in `profile-check.ts` does these steps in a loop:

1. It checks the grammar of each command. The parser is `parseCommand` in `profile.ts`, and it is the only parser.
2. It asks for approval when the hash of the commands, the `env` and the `tools` is new. This returns `needs-approval`.
3. It runs the tool checks. For a profile that is not verified yet, it then runs `commands.install` (when the profile has it) and `fullCheck` once. Then the profile gets `verified: true`.
4. A grammar problem, or a failed `install` or `fullCheck`, starts the agent run `fix-profile`, at most two rounds. A program that cannot start, for example a wrong name, counts as a failed command. A new profile needs a new approval. A timeout or a stop of a command blocks without a fix round.

The question ID of the approval holds the first 16 characters of the hash. `answer` accepts "approve" only when the ID names the hash of the profile now. The word `approve` must be the whole line, or be followed by one of `.,!:`. A text such as "approve?" or "approve the lint only" is not an approval. The letter `A` approves only when the end of the text, a line break or one of `:.,)-` follows it, so "A looks good" is not an approval. Markdown marks around the letter (`**A**`, `- A`) are accepted. A note after `A` that starts with a word such as "no", "not" or "wait" is not an approval. The answer "change" with lines like `fullCheck: mvn -B verify` writes the commands into `profile.md`, and asks again.

`readApprovedProfile` in `approved-profile.ts` is the one way to read the commands for a run. It gives the profile whose hash equals the approved hash. When the file changed after the approval, it uses the newest copy in `history/` with the approved hash. So a running story keeps its approved commands until a person approves the new profile. Then the running story uses the new one. A change of keys that are not part of the approval, such as `protectedPaths`, is used at once.

## Versions of the knowledge

The knowledge step saves `knowledgeVersions` in the story record once. Later units and gates read the text of the files through `readPinnedKnowledge`, at the recorded versions, from the current file or from `history/`. The commands, the gate values and the settings do not come from these versions. They come from the newest approved `profile.md` (see above). In the mode `github-actions` a story reads the current files. Each file that changed is logged as `knowledge-changed`.

## The source clone

`createSourceGit` in `source-git.ts` clones the default branch once. Later it runs `git fetch --prune`, `git checkout -f -B`, `git reset --hard` and `git clean -ffd`. The profile commands run in this clone and can change files, so it gets the same reset after them. All calls use `safeGit`. It lists only regular files. A symlink or a submodule is never an input, and a file is read only after an `lstat` check.

The clone is only a cache. When a `git` call fails because of a lock file that a killed process left, the clone is deleted and made again. A new clone also removes the temporary folders of this clone that a killed process left.

The source clone is separate from the part checkouts. The plan prompts read it, and `repositories.md` names it as the target repository folder. The engine never calls the locator for the target repository, so no second shallow clone of it is made.

## Best practices

`syncBestPractices` in `bp-sync.ts` takes the technologies of `profile.md` (at most `bestPractices.maxTechnologies`). It reads the matching files from the `BestPracticesProvider` and merges them into `best-practices/<technology>.md`. A file older than `bestPractices.maxAge` and a missing file of a version line give a warning for the PR report. The command `best-practices update` refreshes the library with an agent that can search the web. It reads the files without the override rules of the provider (`readWithoutOverrides`). It runs only in the mode `local`, outside any story.

## The commands

| Command | Notes |
|---|---|
| `knowledge refresh <repo>` | Marks all files as expired and runs `prepare`. Changes files, so it takes the lock or writes a request |
| `knowledge show [<repo>]` | Prints the freshness from `inventory.json`. Reads only |
| `knowledge clear <repo>` | Moves the knowledge files and the approval to `history/`, but keeps `overrides.md` |
| `best-practices status`, `best-practices update` | See [Replace modules](../guide/replace-modules.md) for the module that holds the library |

## Where to change

- To add a kind of input file, edit `known-files.yaml`.
- To change when a file expires, edit `KIND_CATEGORIES` and add a test.
- To change what is checked before a save, edit `checks.ts`.
- A new place that runs a profile command must read it through `readApprovedProfile`. Never read `profile.md` directly.

## Next steps

- [Agent runs](agent-runs.md)
- [Quality gates](quality-gates.md)
- [Processing workflow](../guide/processing-workflow.md)
