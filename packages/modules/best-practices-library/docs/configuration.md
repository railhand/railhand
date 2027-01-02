# best-practices-library: configuration

Use this page to set the keys of the block `bestPracticesLibrary`. The module needs no secret, and you can leave the whole block out.

## Minimal example

Without the block, the module reads the pack `@railhand/best-practices` and nothing can be written. This is the default. To read and change your own folder, add the block to your config file, which is `~/.railhand/config.yaml` by default.

```yaml
# example-config
mode: local
user: { name: jdoe }
modules: { tracker: markdown, agent: claude-code }
repositories: { roots: [~/projects] }
bestPracticesLibrary:
  dir: ~/work/best-practices
markdown: { dir: ~/railhand }
```

The folder `dir` must exist. The check of `railhand doctor` fails when it does not. The folder `overrideDir` must also exist when you set it. `railhand` does not start without it. Write a path with `~` and `/` on every system. `railhand` turns the path into the form of your system, so the same file works on Windows.

## All keys

All keys are optional. The block is strict, so an unknown key stops the start. For example `bestPracticesLibrary.foo` gives `unknown key bestPracticesLibrary.foo`. A text key that is empty is refused, with the message `Too small: expected string to have >=1 characters`.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `bestPracticesLibrary` | block | `pack` with its default | The block of the module. | no |
| `bestPracticesLibrary.pack` | text | `@railhand/best-practices` | The name of the package that holds the library files. See [How the pack is found](#how-the-pack-is-found). It is not used when `dir` is in use. | no |
| `bestPracticesLibrary.dir` | path | not set | A folder with the library files. Only in `local` mode, the module reads this folder instead of the pack, and it can write into it. In the other modes the key is ignored. | no |
| `bestPracticesLibrary.overrideDir` | path | not set | A folder with the same layout as the library. A rule in a file of this folder replaces the rule with the same ID in the library file of the same name. | no |

A key of the core also changes what happens with the files. These keys are not in the block of the module:

| Key | Default | Meaning |
|---|---|---|
| `modules.bestPractices` | `library` | The adapter for the best practices. `library` selects this module. `none` gives no files. |
| `bestPractices.maxAge` | `90d` | The age after which the knowledge step warns about an old file and `best-practices status` prints `OLD`. |
| `bestPractices.maxTechnologies` | `6` | The number of technologies of a repository that get a merged file. |

### How the pack is found

The module looks for the name in this order. The library files are in the folder of the package that it finds.

1. A plugin of the kind `best-practices-pack` with this name. This is a pack that `railhand` loaded at the start, from its own dependencies or from `plugins.dir`. A company pack that you added with `railhand plugin add` is found here.
2. An installed package that Node.js finds from the folder of the module. The module resolves `<pack>/package.json`. So a package with an `exports` field must list `./package.json` there.

A plugin wins over an installed package with the same name. Two plugins cannot have the same name: the start stops. So a pack in `plugins.dir` cannot replace `@railhand/best-practices`. Give your pack its own name and set it in `pack`:

```yaml
bestPracticesLibrary:
  pack: "@yourcompany/best-practices"
```

## Environment variables and secrets

The module needs no secret and reads no variable by itself. The engine can set each key of the block with a variable `RAILHAND__<PATH>`. Use two underscores between levels and one underscore between words.

| Key | Variable |
|---|---|
| `bestPracticesLibrary` | `RAILHAND__BEST_PRACTICES_LIBRARY`, a whole block as YAML, for example `{dir: ~/work/best-practices}` |
| `bestPracticesLibrary.pack` | `RAILHAND__BEST_PRACTICES_LIBRARY__PACK` |
| `bestPracticesLibrary.dir` | `RAILHAND__BEST_PRACTICES_LIBRARY__DIR` |
| `bestPracticesLibrary.overrideDir` | `RAILHAND__BEST_PRACTICES_LIBRARY__OVERRIDE_DIR` |

Every key has a variable, because the block has no list. A variable wins over the config file. The engine expands `~` in `dir` and `overrideDir` after it has merged all sources.

Set a variable in the terminal where you run `railhand`.

macOS:

```bash
export RAILHAND__BEST_PRACTICES_LIBRARY__DIR="~/work/best-practices"
```

Linux:

```bash
export RAILHAND__BEST_PRACTICES_LIBRARY__DIR="~/work/best-practices"
```

Windows (PowerShell):

```powershell
$env:RAILHAND__BEST_PRACTICES_LIBRARY__DIR = "~/work/best-practices"
```

To see the value and its source, run `railhand config show`. The line looks like this:

```text
bestPracticesLibrary.dir: /Users/jdoe/work/best-practices  # env:RAILHAND__BEST_PRACTICES_LIBRARY__DIR
```

The module has no credential. The folders hold only rules, and the module reads and writes local files only. Do not put a token or a password into a rule file.

## Full example

This config uses all three keys. The module reads and writes the folder `dir`. Rules from `overrideDir` replace rules of the same ID when a file is read. The command `best-practices update` reads without them, so they are not written into `dir`. The core keys make the age limit shorter and allow eight technologies for each repository.

```yaml
# example-config
mode: local
user: { name: jdoe }
modules: { tracker: markdown, agent: claude-code, bestPractices: library }
repositories: { roots: [~/projects] }
bestPractices:
  maxAge: 60d
  maxTechnologies: 8
bestPracticesLibrary:
  pack: "@railhand/best-practices"
  dir: ~/work/best-practices
  overrideDir: ~/work/bp-overrides
markdown: { dir: ~/railhand }
```

Create the folder `~/work/bp-overrides` before you start `railhand`. The override folder has the same layout as the library. For the rule `BP-KOTLIN-003` in `kotlin/common.md`, the file `~/work/bp-overrides/kotlin/common.md` holds the block of that rule. See [How it works](how-it-works.md#files-and-data) for the rules of the replacement.

## Next steps

- [How it works](how-it-works.md)
- [Troubleshooting](troubleshooting.md)
- [Configuration of the whole system](../../../core-engine/docs/guide/configuration.md)
