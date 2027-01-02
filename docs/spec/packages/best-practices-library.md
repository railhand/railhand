---
type: spec
status: Approved
updated: 2027-01-02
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
- AC-1401.1 WHEN `bestPracticesLibrary.dir` is not set, and always in `github-actions` and `service` mode, THE provider SHALL read the files of the installed pack package `bestPracticesLibrary.pack` (default `@railhand/best-practices`), found as AC-1401.7 says.
- AC-1401.2 WHERE `bestPracticesLibrary.dir` is set in local mode THE provider SHALL read that folder instead of the pack and SHALL be writable.
- AC-1401.3 WHERE `bestPracticesLibrary.overrideDir` is set THE provider SHALL return, for a rule ID that exists in the override file and in the library file, the override rule (matched by the `### <RULE-ID>` heading). A rule block ends before the next heading of level 1 to 3 outside a code fence. A byte order mark at the start of the override file is ignored. A rule that exists only in the override file SHALL NOT be added.
- AC-1401.4 THE provider SHALL have the port method `readWithoutOverrides(ref)`. It SHALL give the file of the used source (`dir` or the pack) as it is stored, with no rule of `overrideDir`, `undefined` for a missing file, and it SHALL refuse the names of AC-1402.5. The port method is optional, so `coreApi` stays 1. A provider whose `read` changes the stored text SHALL have it.
- AC-1401.5 `railhand best-practices update` SHALL read each library file (`index.md`, `common.md` and the file of the version line) with `readWithoutOverrides`, and with `read` for a provider without it. So the agent does not get the override rules and they are not written into the library. The knowledge step and `best-practices status` SHALL keep to `read`.
- AC-1401.6 WHERE a provider has `readWithoutOverrides`, THE `BestPracticesProvider` contract tests SHALL check that it gives `undefined` for an unknown file and, for a writable provider, the last written text.
- AC-1401.7 THE provider SHALL find the folder of the pack first with `ctx.bestPracticesPackDir(pack)` (AC-1401.8). WHEN that gives `undefined`, or the context has no such member, THE provider SHALL use `import.meta.resolve`. So a pack that `railhand plugin add` put into `plugins.dir` is found (D-161).
- AC-1401.8 THE engine SHALL give each module `ctx.bestPracticesPackDir(packageName)`. It SHALL give the folder of the loaded plugin of kind `best-practices-pack` with this package name, from the distribution or from `plugins.dir`, and `undefined` for every other name and kind. The member is optional, so `coreApi` stays 1.
- AC-1401.9 WHEN one package name is loaded twice THE start SHALL stop (AC-207.4), so a pack in `plugins.dir` cannot replace the bundled pack. A company pack has its own package name, which `bestPracticesLibrary.pack` names. WHEN a loaded plugin and a package that only `import.meta.resolve` finds have the same name, THE provider SHALL read the loaded plugin.

#### FR-1402 Operations
- AC-1402.1 `list()` SHALL return one entry per `<technology>/<file>.md` with the `updated` date of its front matter.
- AC-1402.2 `write()` SHALL write atomically (with `ctx.fs.writeFileAtomic`, so the text has LF) into `dir`, and IF the provider is not writable THEN it SHALL throw kind `permanent` with "best-practices source is read only".
- AC-1402.3 `check()` SHALL fail WHEN the pack cannot be resolved, or the used folder (`dir` in local mode) does not exist or is not a folder. WHERE `overrideDir` is set and is not a folder THE check SHALL pass with a warning that no rule is replaced. The start already stops for such a folder (AC-210.54), so the warning is seen only WHEN the folder is removed while the process runs.
- AC-1402.4 THE provider SHALL have a getter `writable` that is true only in `local` mode with `dir` set. `railhand best-practices update` SHALL read it before it starts an agent run, and WHEN it is `false` THE command SHALL stop with exit code 2 and the text "The best-practices source is read only", without a run (TC-521 in core-engine). A provider without the getter counts as writable.
- AC-1402.5 `read()` and `write()` SHALL refuse with kind `permanent` a technology or file name that does not start with a letter or a digit, has a character other than a letter, a digit, `.`, `_` or `-`, or has `..`, and a file name that does not end with `.md`. `list()` SHALL leave such names out.

## 3. Design

Config block `bestPracticesLibrary`: `pack`, `dir` (optional), `overrideDir` (optional). A module cannot look at the loaded plugins, so the engine answers with `ctx.bestPracticesPackDir` (AC-1401.8). The engine expands `~` in `dir` and `overrideDir` (every module key named `dir` or ending with `Dir`, `Path`, `File`, `Files` or `Roots`). `list()` ignores the folders `history`, `docs` and `node_modules`, folders whose name does not start with a letter or a digit, and links. `list()` of a missing source throws `permanent`, but `read()` of a file in a missing `dir` gives `undefined`. A change of `overrideDir` alone does not rebuild an existing `best-practices/<technology>.md` of a repository, because the knowledge step looks only at the `updated` dates of the library files. Files: `src/index.ts`, `src/config.ts`, `src/provider.ts`, `src/files.ts` (names, front matter, list and read), `src/rules.ts` (split and replace rule blocks by heading). The pack layout is in [best-practices-pack](best-practices-pack.md).

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-1401 | AC-1401.1, AC-1402.1 | a fixture pack with `kotlin/index.md`, `common.md`, `2.2.md` | `list()` | 3 entries with dates |
| TC-1402 | AC-1401.2, AC-1402.2, AC-1402.5 | `dir` set, then mode `service` with `dir` set, and references and folder entries with names that are not allowed | `write()`, `read()`, `list()` | file written. In service: the pack is used and `write()` throws `permanent`. A bad reference is refused and `list()` leaves it out |
| TC-1403 | AC-1401.3 | override file with `### BP-KOTLIN-003` changed text, a heading in a code fence, a byte order mark | `read(kotlin/common.md)` | rule 003 has the override text, other rules unchanged |
| TC-1404 | AC-1402.3 | `dir: /missing`, a `dir` that is a file, a pack that cannot be resolved, and an `overrideDir` that is not a folder | `check()` | fails with the path or the pack name. The override folder gives a warning |
| TC-1405 | AC-1402.1, AC-1402.2 | the provider | `describeBestPracticesProviderContract` | pass |
| TC-1410 | AC-1401.4 | `dir` and an override file for `kotlin/common.md`, a missing file, a bad reference | `readWithoutOverrides()`, `read()` | the stored text without the override, while `read` has it. `undefined`, and kind `permanent` |
| TC-1411 | AC-1401.5 | a provider whose `read` adds override rules to `index.md`, `common.md` and the line file | `best-practices update` (in core-engine) | no text that the agent gets has an override rule |
| TC-1412 | AC-1401.5 | a provider without `readWithoutOverrides` | `best-practices update` (in core-engine) | the agent gets the text of `read` |
| TC-1413 | AC-1401.6 | a provider whose `readWithoutOverrides` gives a wrong text | the contract cases (in core-testkit) | they fail |
| TC-1414 | AC-1401.7 | a context that gives a folder for the pack name | `list()`, `read()`, `check()` | they use this folder |
| TC-1415 | AC-1401.7, AC-1401.9 | a loaded plugin, an installed package, both or neither, a context without the member, and `dir` in local mode | `read()`, `check()` | the loaded plugin wins over the installed package, else the installed package. `dir` wins over both. With neither, `check` fails with the pack name |
| TC-1416 | AC-1401.7, AC-1401.8 | a tarball of a company pack and `bestPracticesLibrary.pack` with its name | `plugin add`, then `best-practices status` (in cli) | the files of the company pack are reported |
| TC-1417 | AC-1401.7 | a fake `npm` and a fake `railhand` | `scripts/pack-smoke.ts` | a company pack is added with `plugin add`, and the gate fails when it is refused or `doctor` does not read it |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-1401 | TC-1401 to TC-1403, TC-1410 to TC-1417, TC-292 and TC-293 (in core-engine) | T-15 |
| FR-1402 | TC-1401, TC-1402, TC-1404, TC-1405 (T-15), TC-521 (T-09, T-60, in core-engine) | T-15 |
