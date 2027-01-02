# @railhand/best-practices-library

Module for `railhand` that lists, reads and writes the best-practices library files, from the best-practices pack, a local checkout or an override folder.

## Why this package exists

`railhand` gives its agents the best-practice rules of your technologies, for example Kotlin or Spring Boot. These rules are Markdown files in a library. Someone must find these files, read them and, in local mode, save changes. This module does that work. It is a separate module, so a company can replace the source of the rules without a change in the core.

## What it does

- Lists the library files by technology and file name, with the `updated` date from the front matter.
- Reads a file and writes it back (writing works only in `local` mode with `dir` set).
- Reads the files from the installed `@railhand/best-practices` pack, or from a folder that you choose.
- Reads a company pack of the kind `best-practices-pack` that `railhand plugin add` installed into `plugins.dir`.
- Replaces single rules of the library with your own rules from an override folder, matched by rule ID. `best-practices update` reads the library without these rules, so they are not written into it.
- Refuses any file name that could leave the library folder.
- Never merges files and never starts an agent. The core does that.

## Install

This module is part of the `railhand` command. The package `@railhand/cli` lists it in its `dependencies`, together with the pack `@railhand/best-practices`, so you need no extra step. To install the command, follow the [README of the cli package](../../cli/README.md). The pack is described in the [README of the best-practices pack](../../packs/best-practices/README.md).

To work on the code, use Node.js 24.12 or newer and run this in the repository root:

```bash
npm ci --ignore-scripts
```

On a Mac with an older default Node.js, run `export PATH=/opt/homebrew/bin:$PATH` first.

## Configure

This module is the default (`modules.bestPractices: library`). You can omit the whole block. To read and change your own checkout and to add override rules, use this in your config file (`~/.railhand/config.yaml`):

```yaml
modules:
  bestPractices: library
bestPracticesLibrary:
  dir: ~/work/best-practices          # local mode only: read and write this folder instead of the pack
  overrideDir: ~/work/bp-overrides    # optional: rules that replace rules of the library by rule ID
```

The module needs no credential. For all keys and defaults, see [Configuration reference](#configuration-reference).

## Make changes

Code is in `src/`:

- `index.ts` (provider, default export), `config.ts` (the `bestPracticesLibrary` schema)
- `provider.ts` (`LibraryProvider`: list, read, write, check)
- `files.ts` (list, front matter, safe references, read), `rules.ts` (split a file into rule blocks and replace blocks by `### <RULE-ID>`)
- `test/helpers.ts` (builds a fixture pack), `test/library.test.ts`, `test/rules.test.ts`

Write the test first. Start the test name with its test case ID, see the root [AGENTS.md](../../../AGENTS.md). Tests use temp folders and a fixture pack. The rules for this package are in [AGENTS.md](AGENTS.md).

A typical change is a new rule for the override logic. Add the failing case to `test/rules.test.ts`, then change `src/rules.ts`.

## Check and build

Run these from the repository root:

```bash
npm run typecheck -w @railhand/best-practices-library
npx eslint packages/modules/best-practices-library
npm test -w @railhand/best-practices-library
npm run build -w @railhand/best-practices-library
```

Run one test file:

```bash
node --test --conditions=source packages/modules/best-practices-library/test/<file>.test.ts
```

## Documentation

The user pages of this module are in `docs/`. Read them in this order.

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the module does, its port and modes, where it fits and what you need |
| [docs/configuration.md](docs/configuration.md) | The keys `pack`, `dir` and `overrideDir`, the environment variables and examples |
| [docs/how-it-works.md](docs/how-it-works.md) | The main flow, the functions, the files and the override rules, and the limits and safety rules |
| [docs/troubleshooting.md](docs/troubleshooting.md) | What `railhand doctor` prints and the causes and fixes of common problems |

## Package facts

| Field | Value |
|---|---|
| Kind | Module (plugin). |
| Module ID | `best-practices-library` (adapter `library`, port `BestPracticesProvider`) |
| Modes | `local`, `github-actions`, `service` |
| Milestone | M1 |
| License | Apache 2.0 |
| Spec | [best-practices-library.md](../../../docs/spec/packages/best-practices-library.md) |

The module lists, reads and writes library files. It never merges them and never starts an agent run. The core owns the merge, the checks and the commands (FR-509, FR-510). It is selected with `modules.bestPractices: library` (the default). The adapter `none` of the core gives no files.

## Configuration reference

Config block `bestPracticesLibrary`. All keys are optional, and unknown keys are refused.

```yaml
bestPracticesLibrary:
  pack: "@railhand/best-practices"   # pack package that is read when dir is not used
  # dir: ~/work/best-practices               # local mode only: read and write this folder instead of the pack
  # overrideDir: ~/work/bp-overrides         # rules that replace rules of the library by rule ID
```

| Key | Default | Meaning |
|---|---|---|
| `pack` | `@railhand/best-practices` | The package that holds the library files. First a loaded `best-practices-pack` plugin with this name is used, also one in `plugins.dir`. Else the installed package is found with `import.meta.resolve`. |
| `dir` | not set | In `local` mode, this folder is read instead of the pack, and it is the only writable source. In `github-actions` and `service` mode the key is ignored and the pack is always used. |
| `overrideDir` | not set | A folder with the same layout (`<technology>/<file>.md`). A rule of an override file replaces the rule of the library file with the same ID. |

`~` in `dir` and `overrideDir` is expanded by the engine, not by the module only: the engine expands the value of every key of a module block that is named `dir` or ends with `Dir`, `Path`, `File`, `Files` or `Roots`. A variable `RAILHAND__BEST_PRACTICES_LIBRARY__DIR` is expanded too, because the engine does it after it merged all sources.

## Credentials

None. The module reads and writes local files only.

## `doctor`

`railhand doctor` runs `check()`. It fails with the path when `dir` does not exist or is not a folder, and it fails with the pack name when the pack package cannot be resolved. An `overrideDir` that is not a folder stops the start of `railhand` with a config error before this check. The check gives a warning only when the folder is removed while `railhand` runs, because no rule is replaced then. It writes nothing.

## Limits per system

- The source folder has one level: `<technology>/<file>.md`. `list()` ignores the folders `history`, `docs` and `node_modules`, every folder whose name does not start with a letter or a digit (for example `.git`), links (a link to a folder or a file is not listed), names that `read()` refuses (the next point), and files in other places.
- A file name and a technology name may use letters, digits, `.`, `_` and `-`. A reference with a path separator or `..` is refused with a `permanent` error, so a reference never leaves the library folder.
- `write()` calls `ctx.fs.writeFileAtomic` of the core (`atomicWrite`). The core writes a temp file in the same folder, flushes it to the disk (fsync) and renames it. On Windows a rename that fails with `EPERM` or `EBUSY` is tried again up to 5 times (50, 100, 200, 400 and 800 ms). When it still fails, the call fails and no temp file stays.
- The override rules are matched by the line `### <RULE-ID>`. A heading inside a code fence is not a rule.

## Troubleshooting

- `Cannot resolve the best-practices pack "<name>"`: no loaded `best-practices-pack` plugin has this name, and no installed package has it. Install the pack with `railhand plugin add`, or set `bestPracticesLibrary.pack` to the right name, or set `dir` in local mode.
- `best-practices source is read only`: `write()` was called in `github-actions` or `service` mode, or without `dir`. Set `dir` in local mode to a checkout of the library to change it. The command `railhand best-practices update` checks this before it starts the agent run (the provider has the getter `writable`). Without `dir` it stops at once with exit code 2 and the text `The best-practices source is read only, so it cannot be updated. Set bestPracticesLibrary.dir to a folder that can be written`, so no money is spent.
- A change of `overrideDir` alone does not rebuild an existing `best-practices/<technology>.md` of a repository. The knowledge step looks only at the `updated` dates of the library files (`bp-sync.ts`). Change the `updated` date of a library file to make the step run again.
- `check()` names a path that does not exist: the folder in `dir` is wrong. Create it or fix the path.
- An override does not apply: the rule ID in the override file must match the `### <RULE-ID>` heading exactly, and the override file must be in the same `<technology>/<file>.md` place. A rule that is only in the override file is not added.

## Use the provider from code

```ts
import library from '@railhand/best-practices-library';

// `ctx` is the ModuleContext that the engine gives to a module.
const config = library.configSchema.parse({ bestPracticesLibrary: { dir: '~/work/best-practices' } });
const instance = await library.create(config, ctx);
const provider = instance.adapters[0]?.adapter; // BestPracticesProvider, id "library"

const files = await provider.list(); // [{ technology: 'kotlin', file: 'common.md', updated: '2026-10-02' }, ...]
const text = await provider.read({ technology: 'kotlin', file: 'common.md' });
// The file as it is stored, without the rules of overrideDir:
const stored = await provider.readWithoutOverrides?.({ technology: 'kotlin', file: 'common.md' });
await provider.write({ technology: 'kotlin', file: 'common.md' }, newText); // only with dir in local mode
```

## Chosen details

The spec leaves these details open. Each one was chosen as the simplest solution that changes no contract, test or gate.

- **Config shape.** `configSchema` is the object of the config keys: `{ bestPracticesLibrary: { pack, dir?, overrideDir? } }`, strict, and `{}` is valid (the block gets its defaults). `create()` gets this object. The engine merges the schema with the core schema, so the key is a top level key. If the loader hands over the block alone, only `index.ts` changes.
- **Pack layout.** The library root is the folder of the pack package (the folder of its `package.json`). The technology folders are directly in it, as in the layout of the pack note. The pack puts the `<technology>/` folders there and lists them in `files` of its `package.json`.
- **Resolution.** The engine gives the folder of a loaded `best-practices-pack` plugin (`ctx.bestPracticesPackDir`). Only for another name the module calls `import.meta.resolve("<pack>/package.json")`, which needs the pack to export `./package.json`. The default pack does.
- **`updated` date.** It is read from the YAML front matter. A file without a front matter, or with broken YAML, is still listed, without `updated`.
- **Order.** `list()` sorts by technology, then by file name.
- **`check()` result.** A failed check returns `{ ok: false, message }` and does not throw. `list()` on a missing source throws a `permanent` error. `read()` of a file in a missing `dir` gives `undefined`, because a missing file is not an error.
- **`read()` of a missing file** gives `undefined`. The override file is only used when the library file exists.
- **Override blocks.** A rule block ends at the next heading of level 1 to 3 (for example `## Change log`), so the change log is never replaced. The blank lines at the end of a replaced block stay as in the library file.
- **Extra files.** The spec names `src/index.ts`, `src/provider.ts` and `src/rules.ts`. `src/config.ts` (the schema) and `src/files.ts` (list, front matter, read) were added to keep each file small. `LibraryProvider` takes an optional `resolvePack` function, so a test can use a fixture pack.
