# best-practices-library: how it works

Use this page to learn how the module `best-practices-library` finds, reads and writes library files. You also see which files it touches and which safety rules it keeps.

## Main flow

The engine owns the work. The module only answers the calls of the port `BestPracticesProvider`: `list`, `read`, `readWithoutOverrides` and `write`. The module also has a check for `railhand doctor`.

Figure: the path of a `read` call. A `readWithoutOverrides` call stops before the override step. A `write` call uses only the folder `dir` and has no override step.

```mermaid
flowchart TB
  A[engine calls read]:::core --> B[check the file reference]:::module
  B -->|not safe| X[permanent error]:::blocked
  B -->|safe| C{local mode and dir set?}:::module
  C -->|yes| D[folder dir]:::data
  C -->|no| E[folder of the pack, from a plugin or an installed package]:::pack
  D --> F[read the library file]:::module
  E --> F
  F --> G{same file in overrideDir?}:::module
  G -->|yes| H[replace rules with the same ID]:::module
  G -->|no| I[return the text]:::done
  H --> I
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: blue is the engine, green is the module, orange is the pack, yellow is a folder, red is an error and teal is the result.

The module picks the source folder at each call. It uses `dir` only when the mode is `local` and `dir` is set. In every other case it uses the folder of the pack package. The engine gives this folder when the pack is a loaded plugin, for example a company pack in `plugins.dir`. Else Node.js finds the installed package, see [How the pack is found](configuration.md#how-the-pack-is-found). A file that is missing is not an error. The call `read` gives `undefined`.

## Functions

The module implements the port `BestPracticesProvider`. The adapter ID is `library`.

### List the files

`list` returns one entry for each file `<technology>/<file>.md` below the source folder. An entry has the technology, the file name and the `updated` date of the front matter. The result is sorted by technology and then by file name. The module ignores these things:

- A folder named `history`, `docs` or `node_modules`, and a folder whose name does not start with a letter or a digit, such as `.git`.
- A file that is not directly in a technology folder, and a file that does not end with `.md`.
- A link to a file or to a folder. Only real files and folders are listed.
- A name that breaks the [reference rules](#reference-rules), for example a name with `..`, because `read` refuses it.

A file without a front matter, or with a YAML error, is still listed. It has no `updated` date. A failure of the folder gives a `permanent` error with the path.

### Read a file

`read` returns the text of one file, or `undefined` when the file is missing. When `overrideDir` is set and has the same file, the module replaces rules in the text. The replaced rules are in the returned text. The file on the disk does not change. The override file is used only when the library file exists.

`readWithoutOverrides` returns the file of the source folder as it is on the disk. It never looks at `overrideDir`. The command `best-practices update` uses it.

### Write a file

`write` saves the text into `<dir>/<technology>/<file>.md`. It works only in `local` mode with `dir` set. In every other case it throws a `permanent` error with the text `best-practices source is read only`. The pack is never written, also when the folder of the pack allows it.

### Check the source

The check of `railhand doctor` finds the source folder and tests that it is a folder. An `overrideDir` that is not a folder stops the start of `railhand` before the check. The check gives a warning only when the folder is removed while `railhand` runs. It does not read a file. See [Troubleshooting](troubleshooting.md#check-the-module) for the messages.

### Commands of the core that use the module

The core commands call these functions. The module does not know about them.

| Command | What it calls | What it does |
|---|---|---|
| `railhand best-practices status` | `list`, `read` | Prints the age of the files of each technology of your repositories. It writes nothing. |
| `railhand best-practices update <technology>` | `list`, `readWithoutOverrides`, `write` | Starts an agent run with web search for one technology. It writes the new files into `dir`. |
| The knowledge step | `list`, `read` | Merges `common.md` and the file of the version line into the knowledge of a repository. |

Warning: `railhand best-practices update` starts a real agent run, so it can cost money. Before it starts the run, the core asks the provider if it can write (`writable`). With no `dir`, or in a mode other than `local`, the command stops at once with exit code 2 and the text `The best-practices source is read only, so it cannot be updated. Set bestPracticesLibrary.dir to a folder that can be written`. No run starts. See [Troubleshooting](troubleshooting.md#common-problems).

What `update` does, step by step:

1. The command stops with exit code 2 when the mode is not `local`, the agent has no web search, no provider is set or the source is read only.
2. It reads `index.md`, `common.md` and the file of the version line with `readWithoutOverrides`. So the agent does not see your override rules, and they are not written into the library.
3. The agent returns new file texts. The command checks each file, and it writes nothing when one file fails.
4. It writes each file with `write`.
5. It prints `Written: <technology>/<file>.md` for each file. When `dir` is a Git repository, it also prints `git diff -- .` of the folder. A new file that Git does not track is not in that diff.

## Files and data

The module has no state. It writes nothing into its `dataDir` and keeps nothing in memory between calls. It reads and writes only the files of the library.

### Layout of a library folder

The pack and your folders use one layout. Each technology has its own folder.

```text
<root>/
  kotlin/
    index.md
    common.md
    2.4.md
  java/
    index.md
    common.md
    25.md
```

The root is the folder of the pack package, or `dir`. A file path is always `<technology>/<file>.md`. The module does not read deeper folders.

### Older files

The module reads no older files. A folder `history` is ignored in the root of the library. A folder `<technology>/history/` is not read either, because the module reads only the files that are directly in a technology folder. The spec shows `history/` in the root. The pack README writes `<technology>/history/`. Both work, and the module reads neither of them.

### How a write is saved

The module calls `ctx.fs.writeFileAtomic` of the engine. The engine makes the folder when it is missing, so a new technology needs no extra step. It writes a temp file in the same folder, with a name like `.common.md.<random>.tmp`. It flushes the file to the disk and renames it. A reader sees the old or the new text, never a part. The text is saved as UTF-8 with LF line breaks. A failed write removes the temp file.

### How an override works

The module reads the override file only for the file that is read. The same technology and file name must exist in both folders. The rules are these:

1. A rule block starts at a line `### <RULE-ID> <title>`. The rule ID is the first word after the three hash marks.
2. A block ends before the next heading of level 1 to 3. So the section `## Change log` is never part of a rule.
3. A heading inside a code fence is text and not a rule.
4. A block of the override file replaces the block of the library file with the same ID. The title and the text come from the override.
5. A rule that exists only in the override file is not added. A rule that exists only in the library stays as it is.
6. The front matter and the other sections of the override file are ignored.
7. The blank lines at the end of a replaced block stay as in the library file.

Example. The library file has the rule `BP-KOTLIN-003`. The override file has only this block:

```markdown
### BP-KOTLIN-003 Prefer data classes
Use a data class when the type only holds values, and add a test for it.
```

The module returns the library file, and only the text of `BP-KOTLIN-003` is yours.

## Limits and safety

### Reference rules

- A technology name and a file name use letters, digits, `.`, `_` and `-`, and they start with a letter or a digit.
- A file name ends with `.md`. A name with `..` is refused.
- A path separator is not allowed, so a reference cannot leave the library folder.
- A bad reference gives a `permanent` error with the text `Not a valid best-practices file: <path>`. This is true for `read` and for `write`.

### Errors and retries

- The errors of the module for a bad reference, a read only source and a folder or file that cannot be read have the kind `permanent`. A failed write gives the error of the system as it is. The module does not retry, because it makes no network call.
- A rename on Windows is tried again up to 5 times, after 50, 100, 200, 400 and 800 milliseconds, when the system answers `EPERM` or `EBUSY`. This is a function of the engine.
- The module sets no time limit and no size limit. The command `best-practices update` checks each new file against a fixed limit of 20 KB (AC-2102.1). The key `knowledge.maxFileKb` does not change this limit. The command also scans the text for secrets before it writes.

### Safety rules

- Only `local` mode with `dir` set can write. The pack is read only.
- The module never merges files and never starts an agent. The core does both.
- The module needs no credential and makes no call to an outside system.
- The module reads a library file with the rights of your user. Keep the folders `dir` and `overrideDir` in places that only you and your team can change, because agents read these rules in the knowledge of a repository.
- A folder `dir` in `github-actions` and `service` mode is ignored without a message. Check the line of `railhand doctor` to see which folder is in use.

## Next steps

- [Troubleshooting](troubleshooting.md)
- [Configuration](configuration.md)
- [Knowledge in the engine](../../../core-engine/docs/internals/knowledge.md)
