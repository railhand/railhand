---
type: spec
status: Approved
updated: 2026-10-31
approved: 2026-10-25
tags: [railhand, spec, package]
---
# best-practices-library module: Specification

| Field | Value |
|---|---|
| Package | `@railhand/best-practices-library`, folder `packages/modules/best-practices-library`, module ID `best-practices-library`, adapter `library` |
| Port | `BestPracticesProvider` |
| Modes | `local`, `github-actions`, `service` |
| Milestone | M1 (task T-15) |
| Index | [README](../README.md) |

## 1. Purpose

Lists, reads and writes best-practices library files. It never merges and never starts an agent run: the core owns the merge, the checks and the commands (FR-509, FR-510). The core adapter `none` gives no files, only the model's own knowledge.

## 2. Requirements

#### FR-1401 Sources
- AC-1401.1 WHEN `bestPracticesLibrary.dir` is not set, and always in `github-actions` and `service` mode, THE provider SHALL read the files of the installed pack package `bestPracticesLibrary.pack` (default `@railhand/best-practices`), resolved with `import.meta.resolve`.
- AC-1401.2 WHERE `bestPracticesLibrary.dir` is set in local mode THE provider SHALL read that folder instead of the pack and SHALL be writable.
- AC-1401.3 WHERE `bestPracticesLibrary.overrideDir` is set THE provider SHALL return, for a rule ID that exists in the override file and in the library file, the override rule (matched by the `### <RULE-ID>` heading).

#### FR-1402 Operations
- AC-1402.1 `list()` SHALL return one entry per `<technology>/<file>.md` with the `updated` date of its front matter.
- AC-1402.2 `write()` SHALL write atomically (with `ctx.fs.writeFileAtomic`, so the text has LF) into `dir`, and IF the provider is not writable THEN it SHALL throw kind `permanent` with "best-practices source is read only".
- AC-1402.3 `check()` SHALL fail WHEN the pack cannot be resolved or `dir` does not exist.
- AC-1402.4 THE provider SHALL have a getter `writable` that is true only in `local` mode with `dir` set. `railhand best-practices update` SHALL read it before it starts an agent run, and WHEN it is `false` THE command SHALL stop with exit code 2 and the text "The best-practices source is read only", without a run (the test is in core-engine). A provider without the getter counts as writable.

## 3. Design

Config block `bestPracticesLibrary`: `pack`, `dir` (optional), `overrideDir` (optional). The engine expands `~` in `dir` and `overrideDir` (every module key named `dir` or ending with `Dir`, `Path`, `File`, `Files` or `Roots`). `list()` ignores the folders `history`, `docs` and `node_modules`, folders whose name does not start with a letter or a digit, and links. `list()` of a missing source throws `permanent`, but `read()` of a file in a missing `dir` gives `undefined`. A change of `overrideDir` alone does not rebuild an existing `best-practices/<technology>.md` of a repository, because the knowledge step looks only at the `updated` dates of the library files. Files: `src/index.ts`, `src/provider.ts`, `src/rules.ts` (split and replace rule blocks by heading). The pack layout is in [best-practices-pack](best-practices-pack.md).

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-1401 | AC-1401.1, AC-1402.1 | a fixture pack with `kotlin/index.md`, `common.md`, `2.2.md` | `list()` | 3 entries with dates |
| TC-1402 | AC-1401.2, AC-1402.2 | `dir` set, then mode `service` with `dir` set | `write()` | file written. In service: the pack is used and `write()` throws `permanent` |
| TC-1403 | AC-1401.3 | override file with `### BP-KOTLIN-003` changed text | `read(kotlin/common.md)` | rule 003 has the override text, other rules unchanged |
| TC-1404 | AC-1402.3 | `dir: /missing` | `check()` | fails with the path |
| TC-1405 | AC-1402.1, AC-1402.2 | the provider | `describeBestPracticesProviderContract` | pass |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-1401 | TC-1401 to TC-1403 | T-15 |
| FR-1402 | TC-1401, TC-1402, TC-1404, TC-1405 | T-15 |
