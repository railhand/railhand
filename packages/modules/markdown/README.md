# @railhand/markdown

Tracker module for `railhand` that keeps stories, questions, spec reviews and state in plain Markdown files in a local folder.

## Why this package exists

`railhand` needs a place where stories and questions live and where people answer them. Not every team has Jira, and a first trial should work without any external system. This module uses a folder of Markdown files for that, so a developer can write stories in any editor. It is a separate module because the core must not depend on one tracker.

## What it does

- Reads story files that you drop into `inbox/` and turns each one into a story folder with the keys `TASK-0001`, `TASK-0002`, and so on.
- Writes the questions of the orchestrator into round files, reads your answers, and reads your decision in `spec-review.md`.
- Keeps sub-tasks, messages and the state of each story as files in the story folder.
- Writes `ATTENTION.md` (what needs you now) and `BOARD.md` (all stories) so you see the status at a glance.
- Makes the commands `railhand start <file>` and `railhand review <pull-request-url>` work with story files. You use the short core commands. The same two helpers also exist as `railhand markdown start` and `railhand markdown review`, which you normally do not need.
- Needs no secret and calls no external system. It works in `local` mode only.

## Install

This module is part of the `railhand` command. The package `@railhand/cli` lists it in its `dependencies`, so you need no extra step. To install the command, follow the [README of the cli package](../../cli/README.md).

To work on the code, use Node.js 24.12 or newer and run this in the repository root:

```bash
npm ci --ignore-scripts
```

On a Mac with an older default Node.js, run `export PATH=/opt/homebrew/bin:$PATH` first.

## Configure

Put this in your config file (`~/.railhand/config.yaml`, or the file that `--config` or `RAILHAND_CONFIG` names). The tracker `markdown` is the default, so the first line only makes it explicit.

```yaml
modules:
  tracker: markdown
markdown:
  dir: ~/railhand    # the folder that people and the orchestrator share
  keyPrefix: TASK           # story keys look like TASK-0001
```

All keys are optional. The module needs no credential. For all keys, defaults and checks see [Configuration reference](#configuration-reference). A full example file is [local-markdown.yaml](../../cli/examples/config/local-markdown.yaml).

## Make changes

Code is in `src/`. The main files:

- `index.ts` (provider with `create` and `check`), `runtime.ts` (builds the adapters), `config.ts` (config schema)
- `tracker*.ts` (`IssueTracker`), `state-store.ts`, `docs-store.ts`, `attention.ts` (notifier)
- `front-matter.ts`, `story-file.ts`, `questions.ts`, `spec-review.ts`, `subtasks.ts`, `messages.ts`, `status.ts`, `overview*.ts` (the files that people read and write)
- `templates/*.md` (Markdown templates) and, outside `src/`, `scripts/copy-templates.mjs` (copies the templates to `dist/` at build time)

Write the test first. Start the test name with its test case ID, see the root [AGENTS.md](../../../AGENTS.md). Tests use temp folders and the helpers in `test/helpers.ts`. The rules for this package are in [AGENTS.md](AGENTS.md).

A typical change is a new or changed template: edit the file in `src/templates/` (`story.md`, `bug.md`, `review.md` or `dir-readme.md`), add a test for the new text, then run the build to check that the copy step still works.

## Check and build

Run these from the repository root:

```bash
npm run typecheck -w @railhand/markdown
npx eslint packages/modules/markdown
npm test -w @railhand/markdown
npm run build -w @railhand/markdown
```

Run one test file:

```bash
node --test --conditions=source packages/modules/markdown/test/<file>.test.ts
```

## Documentation

The pages of `docs/` explain the module for people who use `railhand`. Start with the overview.

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the module does, its ports and modes, and what you need |
| [docs/configuration.md](docs/configuration.md) | All keys of the block `markdown`, the environment form and examples |
| [docs/how-it-works.md](docs/how-it-works.md) | The main flow, the functions, the files and the safety rules |
| [docs/troubleshooting.md](docs/troubleshooting.md) | The module check, the messages and the common problems |

## Package facts

| Field | Value |
|---|---|
| Kind | Module (plugin). Module ID `markdown`. |
| Modes | `local` |
| Milestone | M1 |
| License | Apache 2.0 |
| Spec | [markdown.md](../../../docs/spec/packages/markdown.md) |

The module makes the first tracker setup. Stories, questions, spec review, sub-tasks and state live in local Markdown and JSON files. People work in a visible folder (`markdown.dir`) that is separate from the private `workDir`.

It provides four adapters: `IssueTracker`, `StateStore` and `DocsStore` (all with ID `markdown`) and the `Notifier` `markdown-attention`. The notifier is always on when `modules.tracker` is `markdown`, so you do not list it in `modules.notifiers`.

## Configuration reference

```yaml
modules: { tracker: markdown }
markdown:
  dir: ~/railhand    # default. The folder that people and the orchestrator share
  keyPrefix: TASK           # default. Story keys look like TASK-0001
  pollSeconds: 60           # default. Used by `serve` for the poll interval (at least 1)
  archiveAfterDays: 30      # default. A DONE or CANCELLED story moves to archive/ after this time (0 or more)
  owner: jdoe               # optional, see "Chosen details"
```

All keys are optional and the block is strict (an unknown key stops the start). `keyPrefix` has letters and digits only and starts with a letter. The config schema of the module has one entry for each key of `configKeys`, so it is an object `{ markdown: { ... } }`.

The folder looks like this (see the spec for the full list):

```
README.md  ATTENTION.md  BOARD.md  templates/  inbox/  stories/<KEY>/  archive/
stories/<KEY>/ story.md  status.md  state.json  questions/round-NN.md  spec/  spec-review.md  files/  subtasks/  messages/
```

## Credentials

None. The module reads no secret and calls no external system.

## `doctor`

`railhand doctor` writes nothing. A folder that does not exist yet is `ok`, and the line says that the first `railhand serve`, `run-once` or `start` makes it. These commands also make the subfolders, the first files, `BOARD.md` and `ATTENTION.md` before they write their first story file, and they never overwrite a person file. The check fails when the folder is not readable and writable, or when it cannot be made, for example below a link to a place that does not exist (a drive that is not mounted). It prints the number of stories and inbox files, and it lists every person file that the module cannot read as a warning.

## Limits per system

- One process at a time works on a folder (the lock of `workDir` makes sure of this). Two people must not share one `markdown.dir` (out of scope).
- Files are written as UTF-8 with LF. Files with CRLF are read. The module never rewrites a person file except in three cases: the move of an inbox file into `stories/` (it adds `key` and uses LF), `clearRequest` (it removes only the `request` line) and `railhand markdown start` (it copies the file with `status: ready`).
- The change check uses the modification time and the SHA-256 of each person file. A change that keeps the same size and the same modification time is not seen by the parse cache.
- The folder must be on a local disk. The module renames files and expects the rename to be atomic. Each write goes through `ctx.fs.writeFileAtomic` of the core (`atomicWrite`): a temp file that is flushed to the disk (fsync) and then renamed. On Windows a rename that fails with `EPERM` or `EBUSY` (an editor, Obsidian or a virus scanner holds the file) is tried again up to 5 times.
- A story folder is moved to `archive/` with one rename. On Windows the move fails while an editor holds a file of the folder open. The module logs a warning and tries again at the next poll.

## Troubleshooting

- A file stays in `inbox/`: open `ATTENTION.md`. It names the file and says why the front matter is not valid (for example `type: type must be feature, bug, review or pr-fix`, the reason starts with the name of the field). Fix the file. The orchestrator reads it again at the next poll.
- A story does not move on after you answered: check that `status: answered` is set in the round file, and that the front matter of `story.md` is valid YAML. A broken file is listed in `ATTENTION.md`.
- `state.json` is broken: the module reports a `permanent` error for this story. Restore the file from a backup. Do not edit it by hand.
- `ATTENTION.md` and `BOARD.md` are written by the orchestrator. A change by hand is overwritten.

## Minimal example

```bash
railhand start my-story.md                 # copies the file to inbox/ with status: ready
railhand review https://github.com/yourcompany/demo-service/pull/42
railhand serve
```

A story file (`inbox/add-discount.md`):

```markdown
---
status: ready
type: feature
title: Add discount endpoint
---
## Goal
The shop can ask for the discount of an order.
```

A story that asks the orchestrator to answer the comments of an existing pull request (`type: pr-fix`). The URL of the pull request can be in `pullRequest:` or in the text:

```markdown
---
status: ready
type: pr-fix
title: Answer the comments of the discount pull request
---
Look at all comments of the pull request https://github.com/yourcompany/demo-service/pull/42 and make the needed changes.
```

## Chosen details

The spec leaves these details open. Each one was chosen as the simplest solution that changes no contract, test or gate.

- **Config shape.** `configSchema` is `{ markdown: { dir, keyPrefix, pollSeconds, archiveAfterDays, owner? } }` because a module can have several config blocks (for example `atlassian` and `jira`). `owner` is an optional addition. The spec says that a story without `owner` gets `user.name`, but a module does not see the `user` block. `prepareEngineConfig` of core-engine copies `user.name` into `markdown.owner` (see the next entry). Without it the module uses the name of the system user. `railhand config show` does not print `markdown.owner`, because the copy is made after the merge of the config.
- **Owner default.** `prepareEngineConfig` of core-engine makes the block `markdown: { owner: user.name }` when the config has no `markdown` block. The module commands do not call it, so `railhand markdown start` uses the OS login for a file without `owner`.
- **`currentUser`.** The tracker returns `{ id: owner, name: owner }` with the `owner` of the config (AC-1110.4). A story without `owner` has this account as reporter and assignee, so the web page filters "My issues" and "Needs my attention" find the stories of the person. `findUserByEmail` still gives `undefined`, because a folder has no user list.
- **Slug check.** `publishSpec` refuses a part slug that does not match `^[a-z0-9][a-z0-9-]{0,62}$` with a `permanent` error before it writes any file, so a slug like `x/../../y` cannot write outside `spec/`.
- **`acceptStart` with a key.** When `req.key` names a story whose folder has `story.md`, `acceptStart` returns the key and changes nothing. The engine uses this to give a record to a story that the tracker took just before a crash (the folder has no `state.json`, so `listChanged` returns the key). It reads the story with `readIssue`, which gives the `repository` of `story.md` and the `pullRequest` as a link, so the record keeps both.
- **Commands.** `railhand start <file>` and `railhand review <pr-url>` need to write into the inbox, and the `IssueTracker` port has no method for this. The module offers the commands `start` and `review` (so `railhand markdown start <file>`). The tracker object also has the methods `startFromFile(file)` and `startReview(url)`, so the core command can call them when `modules.tracker` is `markdown`. Both return the path of the new inbox file.
- **A file without front matter.** `start <file>` accepts a plain Markdown file and makes the front matter from the first `#` heading (or the file name).
- **`ExpectedStatus`.** `setStatus` returns `{ status: <internal state name> }` and writes the same name into `status.md` (a story) or into the sub-task file.
- **Change detection.** `listChanged` ignores its `since` value. It compares each person file (`story.md`, `spec-review.md`, `questions/round-NN.md`) with `handled.fileMtimes` and `handled.fileHashes` of `state.json`, writes the new values, and returns the keys that changed. A story without `state.json` always counts as changed. A story folder without `story.md` and `state.json` holds no story and is ignored. `readSignals` and `readAnswers` always read the current file (through a cache that keeps a parsed file while its modification time and size stay the same), so a signal is not lost when a poll was missed. `StateStore.save` keeps the file hashes that the tracker wrote, so an older copy of the record never undoes them.
- **Signals.** `request: resume`, `cancel` and `refine` give `resume`, `cancel` and `needs-refinement`. A latest round file with `status: answered` gives `answered`. `spec-review.md` with `approved` or `changes-requested` gives the same signal.
- **Question IDs.** The round file front matter has `questions: [<id>, ...]` with the IDs of the engine, so `readAnswers` returns the same IDs. Each question gets a last option "other, please describe". Without the list the IDs are `Q1`, `Q2`.
- **Spec review comments.** Comments are the lines below the heading `## Comments` of `spec-review.md`. A leading `- ` is removed. A line that starts with `NN-<slug>.md:` is bound to that file. `publishSpec` creates `spec-review.md` only when it does not exist, and removes spec part files that the new spec does not have. The clarifications log is written to `files/decisions.md`. An invalid decision value is read as `pending` and shown in `ATTENTION.md`.
- **Sub-task files.** `dependsOn` has sub-task keys (`TASK-0001-01`). `setBlockedBy` replaces that list. The body ends with a `## Links` section with relative links to the spec part and to the newest `plan*` and `tasks*` file of `subtasks/<KEY>/`. The newest file is the one with the highest version, so `-v10` is newer than `-v9`. It is written again after each `attach`.
- **Sub-task URL.** `readIssue` of a sub-task key gives the file `subtasks/<KEY>.md` as `url` (so each local record points to its own file instead of `story.md`).
- **Local links.** `Issue.url` and `SpecLinks` hold files of the local story folder for the web page, notifications and local files. They are not the source of links in a public pull request description. `open-or-update-pr` prints a safe key or part label when the value is not a browser URL.
- **Messages.** `postMessage` writes `messages/<id>.md` (the id is a hash of the marker, so the same marker gives the same file). `readIssue` returns them as comments.
- **Attention items.** `ATTENTION.md` shows, for each story, the open notifications of `markdown-attention`, or else one item that the story state gives (questions, spec review, blocked, ready for review). A story has one item for each part and kind, so two parts do not replace the items of each other, and the heading names the part as `(part 2)`. A notification item stays while the story or a part is in the state of the item. The item of a part looks at that part only. After that it ends when a refresh saw that state before (the field `confirmed`), or when the story state changed after the item was made. It also ends when the story is `DONE` or `CANCELLED`, or after 14 days. The items and the file problems are kept in `<dataDir>/attention.json`. The notifier accepts only seven kinds (`questions`, `spec-review`, `blocked`, `pr-ready`, `story-ready`, `best-practices-missing` and `reminder`) and ignores all others, for example `breaker` and `process-crash`.
- **Archive.** The end time of a story is the time of its last history entry that reached the final state.
- **Board.** `BOARD.md` lists the stories in `stories/` only, not the archive.
- **Templates.** The Markdown templates are files in `src/templates/`. The build script copies them to `dist/templates/` (`scripts/copy-templates.mjs`), because `tsc` copies only `.ts` files.
- **Keys.** A key must look like `TASK-0001` or `TASK-0001-01`. Any other text is refused with a `permanent` error, so a key never holds a path. Attachment names cannot contain a path.
