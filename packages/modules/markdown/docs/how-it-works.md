# markdown: how it works

Read this page to learn what the module `markdown` does with your files and in which order. After it, you know which file it writes, which file it only reads, and which rule protects your text.

## Main flow

The module never watches the folder by itself. The engine calls it at each poll, after each step and when a command runs. A story goes through the folder in these steps.

Figure: the path of one story through the folder, from the inbox to the archive.

```mermaid
flowchart TB
  A[you put a story file in inbox]:::person --> B[findStarts reads it]:::module
  B -->|front matter not valid| X[next poll writes the reason to ATTENTION.md]:::blocked
  B -->|status ready| C[acceptStart moves it to the stories folder]:::module
  C --> D[engine saves state.json and status.md]:::core
  D --> E[engine posts questions or the spec]:::core
  E --> F[module writes round and spec files]:::module
  F --> G[you answer or review]:::person
  G --> H[next poll compares hash and reads signals]:::module
  H --> D
  D --> I[BOARD.md and ATTENTION.md are written again]:::data
  D -->|DONE or CANCELLED for archiveAfterDays| Z[folder moves to archive]:::done
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: green is the module, blue is the engine, purple is you, yellow is a generated file, red is a file with a problem and teal is the archive.

1. You write a file in `inbox/` with `status: ready`. A file with `status: draft` is ignored.
2. At the next poll, the module takes the next key and moves the file to `stories/<KEY>/story.md`. It adds the line `key: <KEY>` to the front matter.
3. The engine saves the state. The module writes `state.json` and `status.md`.
4. When the engine needs an answer, the module writes `questions/round-NN.md`. You write your answers and set `status: answered`.
5. When the spec is ready, the module writes `spec/` and `spec-review.md`. You write comments and set the decision.
6. After each step, the module writes `BOARD.md` and `ATTENTION.md` again.

## Functions

The engine calls the adapters of the module. This section groups the methods of each port in plain words.

### Start a story

The method `findStarts` reads each `.md` file of `inbox/`. It returns a start request for each valid file with `status: ready`. It writes nothing, so `run-once --list-due` and `run-once --dry-run` change no file. A file with a wrong front matter stays in `inbox/`, and the poll `listChanged` adds a line for it to `ATTENTION.md`.

The method `acceptStart` takes one start request. It chooses the key (one more than the highest key in `stories/` and `archive/`), moves the file to `stories/<KEY>/story.md` and adds the key. When a request already has a key and the folder has a `story.md`, it returns the key and changes nothing. This helps after a crash. The engine then reads the story with `readIssue`, which gives its `repository` and `pullRequest`, so the first record keeps both.

When the move of the file fails, the module removes the new folder again. A story folder without `story.md` and `state.json` can stay when the process stops at this moment. The poll and `BOARD.md` ignore such a folder.

For a story of the type `pr-fix`, the pull request URL is the value of `pullRequest`. When it is empty, the module takes the first URL of the form `http(s)://<host>/<owner>/<name>/pull/<n>` from the text. Without a URL, the file stays in `inbox/`.

### Commands

The command `start <file>` copies a story file to `inbox/` with `status: ready`. A file without front matter gets one, with the title from the first `#` heading or from the file name. The new file gets a free name, so an older inbox file is never replaced. Its name always ends with `.md`, for example `story.md` for the file `story.txt`. The module checks the result first. When it is not valid, nothing is written.

The command `review <pull-request-url>` writes `inbox/review-<slug>.md` for the URL. It starts from your `templates/review.md` when it exists. It sets `type: review`, `status: ready` and the `pullRequest`. A second call for the same URL returns the same file. Another pull request with the same file name gets a new file, for example `review-<slug>-2.md`. Both commands print `Written: <path>` and exit with 0. A wrong argument or a failure gives a message and the exit code 2. The core commands `railhand start` and `railhand review` call the same code.

### Read and poll

The method `listChanged` is the poll. It looks at the person files of each story and returns the keys that changed. It also moves old finished stories to `archive/` and notes the inbox files that cannot be used. It never throws for the content of a person file.

The method `readIssue` reads a story or a sub-task. The text is the body of `story.md`. The priority is a number from 1 (`highest`) to 5 (`lowest`). The comments are the files of `messages/`, and the attachments are the files of `files/`.

The method `readSignals` turns your edits into signals. These are the values and their signals:

- `request: resume`, `request: cancel` and `request: refine` give `resume`, `cancel` and `needs-refinement`.
- A newest round file with `status: answered` gives `answered`.
- A `spec-review.md` with the decision `approved` or `changes-requested` gives the same signal. The decision `pending` gives none.

The method `clearRequest` removes only the line `request` from `story.md`. The methods `currentUser` and `findUserByEmail` are small. The first returns the owner of the config as ID and name. The second always finds nobody, because a folder has no user list.

### Questions

The method `postQuestions` writes `questions/round-NN.md` with `status: open`. Each question has context, lettered options and an empty `Answer:` line. The last option is always "other, please describe". The title, the context and each option are written on one line each, so a heading inside them cannot end a question. An existing round file is never changed.

The method `readAnswers` returns the answers when the round has `status: answered`. The answer of a question is the text after `Answer:` up to the next heading. The question IDs come from the list `questions` in the front matter of the file.

### Status, messages and sub-tasks

The method `setStatus` writes the internal state name into `status.md`. For a sub-task, it writes it into the sub-task file. The method `postMessage` writes `messages/<id>.md`. The same marker gives the same file, so a retry adds nothing.

The method `upsertSubTask` writes `subtasks/<KEY>-NN.md` for one part of a story. The key is the story key and the part number, so a retry finds the same file. The methods `closeSubTask` and `setBlockedBy` change the state and the list `dependsOn` of that file. Closing sets `state: CANCELLED` and keeps the file. The method `attach` stores files in `files/` for a story or in `subtasks/<KEY>/` for a sub-task. A file with the same name replaces the old one.

### State

The method `save` of the state store writes `state.json` and then `status.md`. It raises the revision by one and keeps the file hashes that the tracker wrote. The method `load` reads `state.json` and checks it with the schema of the engine. A sub-task has no record of its own, so `load` gives nothing for a key such as `TASK-0001-01`. The method `listActive` lists the stories that are not `DONE` or `CANCELLED`. It skips a story whose `state.json` cannot be read and writes a warning to the log.

### Spec and review

The method `publishSpec` writes `spec/index.md` and one `spec/NN-<slug>.md` for each part. It deletes old part files that the new spec does not have. It writes `files/decisions.md` when the engine gives a clarifications log. It creates `spec-review.md` only when the file does not exist.

The method `readReview` returns the decision and the comments. The comments are the lines under `## Comments`. A line that starts with a file name such as `01-api.md:` is a comment on that file. The method `startNewReview` renames `spec-review.md` to `spec-review-NN.md` and creates a new file with `decision: pending`.

### Notifications

The notifier `markdown-attention` adds a notification to `ATTENTION.md`. It accepts the kinds `questions`, `spec-review`, `blocked`, `pr-ready`, `story-ready`, `best-practices-missing` and `reminder`. It ignores all other kinds, such as `breaker` and `process-crash`. A new item for the same story, part and kind replaces the old one, so each part of a story has its own item. The heading of such an item names the part, for example `(part 2)`.

An item ends when its story is `DONE` or `CANCELLED`, or after 14 days. It also ends when the story and its parts leave the state of the item. An item of a part ends when that part leaves the state, also when another part is still in it. For example, the item of a blocked part ends after `resume`, and the item of a pull request ends after the merge.

The state of an item is:

| Kind | State |
|---|---|
| `questions` | The story is in `NEEDS_REFINEMENT`. |
| `spec-review` | The story is in `SPEC_REVIEW`. |
| `blocked` | The story or a part is `BLOCKED`. |
| `pr-ready`, `story-ready` | The story is in `HUMAN_REVIEW` or `REVIEWED`, or a part is in `PR_REVIEW` or `HUMAN_REVIEW`, or in a rebase from one of them. |
| other kinds | The story waits for a person. |

A notification comes before the state change. So the module marks an item as `confirmed` when it sees the state. An item that it never saw in its state ends when the story state changes after the item was made. When a story has no open item, `ATTENTION.md` shows one item that the state gives, for the states `NEEDS_REFINEMENT`, `SPEC_REVIEW`, `BLOCKED`, `HUMAN_REVIEW` and `REVIEWED`.

## Files and data

The folder is `markdown.dir`. The default is `~/railhand`. The table shows each path below it, who writes it and what the module does with it.

| Path | Written by | What it is |
|---|---|---|
| `README.md` | Module, once | How to start a story and how to answer. Written when it is missing, at the first poll of `serve` or `run-once`, or by `start` or `review`. |
| `templates/story.md`, `bug.md`, `review.md` | Module, once | Start files for you to copy. Written with `README.md`. A change by you stays. |
| `inbox/` | You | New story files with any file name. `railhand review` writes `review-<slug>.md` here. |
| `stories/` | Module | One folder for each active story. |
| `archive/` | Module | Folders of finished stories. |
| `BOARD.md` | Module | One row for each story in `stories/`: key, title, state, who acts next and pull request links. |
| `ATTENTION.md` | Module | Each waiting item with the file to open, and the files that the module cannot read. |

Each story folder `stories/<KEY>/` has these paths:

| Path | Written by | What it is |
|---|---|---|
| `story.md` | You | The story text and your requests. The module only adds `key` once and removes `request`. |
| `status.md` | Module | The state, who acts next and a table of the state changes. |
| `state.json` | Module | The saved record of the story. Do not edit it by hand. |
| `questions/round-NN.md` | Module, then you | One file for each round. You write the answers. |
| `spec/index.md`, `spec/NN-<slug>.md` | Module | The spec. It is read only for people. |
| `spec-review.md` | Module, then you | Your comments and decision. |
| `spec-review-NN.md` | Module | Old review files, after a new review started. |
| `files/decisions.md` | Module | The log of your answers, when the engine gives one. |
| `files/` | Module | The attachments of the story. The method `readIssue` lists them. |
| `subtasks/<KEY>-NN.md` | Module | The record of part NN of the story. |
| `subtasks/<KEY>-NN/` | Module | The spec part, the plan and the tasks of the part, for example `plan-01-api-v1.md`. |
| `messages/<id>.md` | Module | One file for each message of the engine. |

The module also keeps one file in the private data folder `dataDir`. For this module it is `<workDir>/modules/markdown/`, and the default `workDir` is `~/.railhand/work`. The file `attention.json` holds the open notifications and the list of person files with a problem. It has `schemaVersion: 1`.

While a file is written, a temp file with the ending `.tmp` can exist for a short time.

## Limits and safety

- **One writer.** One `railhand` process works on a folder. The lock of the work folder makes sure of this. Two people must not share one `markdown.dir`.
- **Your files stay yours.** The module writes a person file in three cases only. It moves an inbox file and adds `key`. It removes the line `request`. The command `start` writes a copy into `inbox/`.
- **Nothing is replaced by mistake.** An existing `README.md`, template, round file or `spec-review.md` is never overwritten. The module creates such a file complete with a hard link, so two writers at the same time cannot replace it.
- **Atomic writes.** Each file is written to a temp file and renamed. On Windows, the engine tries a failed rename again up to 5 times. The files use UTF-8 and LF. The module reads LF and CRLF.
- **Bad files do not stop a poll.** A file with invalid YAML or a wrong value is listed in `ATTENTION.md` and in the log. The story waits until you fix the file.
- **Changed files only.** The module compares the modification time and the SHA-256 of each person file with the values in `state.json`. It parses only files that changed.
- **No path from outside.** A key must look like `TASK-0001` or `TASK-0001-01`. A spec part name must match lower case letters, digits and hyphens. An attachment name must be a plain file name of at most 200 characters. A start request must be a file in `inbox/`. Each other value gives a `permanent` error.
- **Archive.** A story moves to `archive/` when it is `DONE` or `CANCELLED` for more than `markdown.archiveAfterDays` days. The move is one rename. When it fails, for example because an editor holds a file on Windows, the module writes a warning and tries again at the next poll. When `archive/<KEY>` exists, it writes a warning and does not move the story.
- **Generated files.** `BOARD.md` and `ATTENTION.md` are written again after each step. A change by hand is lost. The module reads no secret and calls no outside system.

## Next steps

- [Troubleshooting](troubleshooting.md)
- [Configuration](configuration.md)
- [The processing workflow](../../../core-engine/docs/guide/processing-workflow.md)
