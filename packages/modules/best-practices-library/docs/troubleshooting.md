# best-practices-library: troubleshooting

Use this page to check that the module `best-practices-library` finds its files and to fix a common problem. For problems of the whole system, see the [troubleshooting page of the guide](../../../core-engine/docs/guide/troubleshooting.md).

## Check the module

The module runs a check when you run `railhand doctor` and when `railhand serve` starts. The command `run-once` does not run it. The module is not started when `modules.bestPractices` is `none`, so then it has no line. The check only reads. It writes nothing.

1. Run the check:

   ```bash
   railhand doctor
   ```

2. Find the line that starts with `best-practices-library:` under `Module checks:`.

The check finds the source folder and tests that it is a folder. When `overrideDir` is set, it also tests that this is a folder. It does not read a library file. These are the results:

| Line | Meaning |
|---|---|
| `best-practices-library: ok (Best practices are read from /Users/jdoe/work/best-practices)` | The folder `dir` is in use and it exists. |
| `best-practices-library: ok (Best practices are read from /Users/jdoe/project/node_modules/@railhand/best-practices)` | The pack is in use. On Windows the path has backslashes. |
| `best-practices-library: ok (Best practices are read from /Users/jdoe/work/best-practices. Override rules are read from /Users/jdoe/work/bp-overrides)` | `overrideDir` is set and it is a folder. |
| `[step 9] bestPracticesLibrary.overrideDir: The folder /Users/jdoe/work/bp-overides does not exist or is not a folder. Create it or remove the key (file:...)` | The path of `overrideDir` is wrong or names a file. `railhand` stops with exit code 2 before the check. |
| `best-practices-library: FAILED (ENOENT: no such file or directory, stat '/Users/jdoe/work/missing')` | The folder `dir` does not exist. The text is the message of the system. |
| `best-practices-library: FAILED (The best-practices folder is not a folder: /Users/jdoe/work/notes.md)` | The path of `dir` is a file. |
| `best-practices-library: FAILED (Cannot resolve the best-practices pack "@yourcompany/no-pack": Cannot find package ...)` | The pack package is not installed, or its name in `pack` is wrong. |

When the check fails, `railhand doctor` ends with exit code 1, and `railhand serve` does not start. Look at the path in the message. It shows which source the module used. In `github-actions` and `service` mode, the module always shows the pack, also when `dir` is set.

## Common problems

The module has no network call, so each problem is about a folder, a file name or a rule heading. To see how old the files are, run `railhand best-practices status`. It reads only.

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| Pack not found | `Cannot resolve the best-practices pack "<name>": Cannot find package ...` | No plugin of the kind `best-practices-pack` has the name in `bestPracticesLibrary.pack`, and no package with this name is installed next to the module. The name can be wrong, or the manifest of your pack has another `kind`. | Add the pack with `railhand plugin add`, check the name and the kind with `railhand plugin list`, or set `dir` in `local` mode. |
| Pack installed twice | `Start problem: <name> is installed twice (<folder>)` | A pack in `plugins.dir` has the name of a bundled pack or of another folder. | Give your pack its own name, set it in `pack`, and remove the extra folder. |
| Folder missing | `ENOENT: no such file or directory, stat '<path>'` in the check | The folder `dir` does not exist. | Create the folder or fix the path. |
| Not a folder | `The best-practices folder is not a folder: <path>` | `dir` names a file. | Name the folder that holds the technology folders. |
| Folder cannot be listed | `Cannot list the best-practices folder <path>: ...` | The source folder is gone or not readable after the start. | Fix the rights or the path. |
| `dir` has no effect | The check shows the path of the pack | The mode is `github-actions` or `service`. The module ignores `dir` there. | Use `mode: local`, or accept the pack. |
| Not writable | `best-practices source is read only` | A write was called with no `dir`. The pack is never written. | Set `bestPracticesLibrary.dir` in `local` mode. See the next problem. |
| `update` stops at once | `The best-practices source is read only, so it cannot be updated. Set bestPracticesLibrary.dir to a folder that can be written`, exit code 2 | `railhand best-practices update` has no `dir`, so the provider is read only. The core asks the provider before it starts the agent run, so no run starts and no money is spent. | Set `dir` before you run `update`. Copy the technology folders of the pack into a Git repository and name it in `dir`. |
| `update` needs the mode | `best-practices update works only in local mode` | The mode is not `local`. | Run the command with `mode: local`. |
| `update` needs web search | `best-practices update needs an agent module with web search` | The agent module has no web search. | Choose an agent module that has it, or edit the files by hand. |
| Technology not in the library | `<technology> is not in the library yet. Give the version line with --version` | The folder or its `index.md` has no `lines`. | Run `railhand best-practices update <technology> --version <line>`. |
| `git diff` not shown | `git diff is not available: ...` after `Written:` lines | `dir` is not a Git repository, or `git` is missing. | No fix is needed. The files are written. Use `git init` in `dir` if you want the diff. |
| A technology is not found | `MISSING <technology>: no library files` in `best-practices status` | The folder is not in the source, or `index.md` has no valid `technology` and `versionModel`. The module lists the file, but the core skips the technology. | Check the folder name and the front matter of `index.md`. |
| A folder is not listed | The technology is missing in `status` | The folder is `history`, `docs`, `node_modules` or starts with a dot. The files may not end with `.md`, or they are in a deeper folder, or they are links. | Rename the folder and put the files directly in `<technology>/`. |
| Line file missing | `MISSING <technology>/<line>.md (<older line>.md is used)` | The version line of the repository has no file. | Run `railhand best-practices update <technology> --version <line>`, or add the file. |
| File has no date | `updated unknown` and `age unknown` in `status` | The file has no front matter or the YAML is wrong. | Start the file with a block that has `updated: YYYY-MM-DD`. |
| File is old | `OLD <technology>/<file> (updated ..., N days, the limit is 90d)` | The `updated` date is older than `bestPractices.maxAge`. | Review the file, then set a new `updated` date and a line in `## Change log`. |
| Bad file reference | `Not a valid best-practices file: <path>` | A name has a character that is not allowed, a `..`, or no `.md` ending. | Use letters, digits, `.`, `_` and `-`, and end with `.md`. |
| Override does not apply | The text of the rule is the old one | The folder in `overrideDir` was removed while `railhand` runs. Or the rule ID in the override file is not the same as in the library file, or the file is not in the same `<technology>/<file>.md` place. | Fix the path. Copy the ID from the `### <RULE-ID>` heading. Use the same folder and file name. |
| Override rule is not added | A new rule of the override file is missing | The module only replaces rules that exist in the library file. | Add the new rule to the library in `dir`. |
| Override change is not seen | A repository that has knowledge keeps the old rule | The knowledge step merges again only when the `updated` date of a library file changes. It does not watch `overrideDir`. | Set a new `updated` date in the library file in `dir`, or run `railhand knowledge clear <repository>`. The command `clear` also resets the approval of the profile. |
| Windows write error | `EPERM` or `EBUSY` after five tries | A virus scanner or an editor holds the file. | Close the program that uses the file and run the command again. |
| Unknown key | `unknown key bestPracticesLibrary.<name>` | The block has a key that the module does not know. | Use only `pack`, `dir` and `overrideDir`. |

## Next steps

- [Configuration](configuration.md)
- [How it works](how-it-works.md)
- [Troubleshooting of the whole system](../../../core-engine/docs/guide/troubleshooting.md)
