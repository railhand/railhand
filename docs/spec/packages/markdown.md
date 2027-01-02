---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# markdown module: Specification

| Field | Value |
|---|---|
| Package | `@railhand/markdown`, folder `packages/modules/markdown`, module ID `markdown` |
| Ports | `IssueTracker`, `StateStore`, `DocsStore`, `Notifier` (`markdown-attention`) |
| Modes | `local` only |
| Milestone | M1 (task T-12) |
| Index | [README](../README.md) |

## 1. Purpose

The first tracker setup. Stories, questions, spec review, sub-tasks and state live in local Markdown and JSON files. No external system. People work in a visible folder (`markdown.dir`, default `~/railhand`) that is separate from the private `workDir`, and they can open it in any editor or as an Obsidian vault.

```
~/railhand/
  README.md          how to start a story and how to answer (written at the first start)
  ATTENTION.md       generated: everything that waits for a person now
  BOARD.md           generated: all stories with state, who acts next, links
  templates/         story.md, bug.md, review.md
  inbox/             people put new story files here, any file name
  stories/TASK-0001/
    story.md         person: story text and requests
    status.md        generated: state, who acts next, history
    state.json       orchestrator only: source of truth of the state
    questions/round-01.md
    spec/index.md  spec/01-<slug>.md      generated, read only for people
    spec-review.md   person: comments and decision
    files/           generated: decisions.md (the clarifications log) and the files that `attach` writes
    messages/        generated: one file for each message that `postMessage` wrote (`<id>.md`)
    subtasks/TASK-0001-01.md               generated record of part 1
    subtasks/TASK-0001-01/                 generated: spec part, plan and tasks versions
  archive/           finished stories
```

## 2. Requirements

#### FR-1101 First start
- AC-1101.1 WHEN `markdown.dir` has no `README.md` THE module SHALL create `README.md`, `templates/story.md`, `templates/bug.md` and `templates/review.md` before its first write, and SHALL NOT overwrite an existing file. The folders `inbox/`, `stories/` and `archive/` SHALL also be made then when they are missing, also when `README.md` exists. The first write is the first poll of `listChanged` (each tick of `serve` and `run-once` that polls), `acceptStart`, `start <file>` or `review <pr-url>`. THE module SHALL also write `BOARD.md` and `ATTENTION.md` then.
- AC-1101.2 `create()` and `check()` of the module SHALL write no file and make no folder, because `railhand doctor` and other commands that only read call them (AC-802.4). `create()` SHALL fail with kind `permanent` WHEN `markdown.dir`, or the first folder above it that exists, is not a folder that the module can use, and WHEN `markdown.dir` or a folder above it is a link to a place that does not exist. `check()` SHALL report a folder that does not exist yet as `ok` and say which commands make it.
- AC-1101.3 THE `check()` of the module SHALL fail WHEN `create()` would fail (AC-1101.2), for example for a folder without the read or write right. It SHALL warn with `<path>: <reason>` for each inbox file and person file that cannot be used.

#### FR-1102 Start a story
- AC-1102.1 WHEN a `*.md` file in `inbox/` has `status: ready` and valid front matter (section 3.1) `findStarts` SHALL return a start request, and `acceptStart` SHALL take the next key (`<keyPrefix>-NNNN`, one more than the highest key in `stories/` and `archive/`), move the file to `stories/<KEY>/story.md` and add `key: <KEY>`. The letter case of the prefix does not count for the next number. A story folder without `story.md` and `state.json` holds no story.
- AC-1102.2 THE module SHALL ignore files with `status: draft`.
- AC-1102.3 IF the front matter is invalid THEN THE file SHALL stay in `inbox/`, and the next poll of `listChanged` SHALL write the reason to `ATTENTION.md` and the log. `findStarts` SHALL write no file and no log line, also with such a file, because `run-once --list-due` and `run-once --dry-run` call it. An inbox entry that cannot be read SHALL NOT stop `listChanged`. For a wrong field the reason starts with the name of the field, for example `type: type must be feature, bug, review or pr-fix`.
- AC-1102.4 `railhand start <file>` and `railhand markdown start <file>` SHALL copy the file to `inbox/` with `status: ready`. A file without front matter gets `type: feature` and the first `# ` heading, else the file name, as title. The copy ends with `.md` and gets `-2`, `-3` and so on when the name exists. A file that is not valid is not copied. `railhand review <pr-url>` and `railhand markdown review <pr-url>` SHALL create an inbox file from `templates/review.md` of the folder, else the shipped one, with `type: review` and `pullRequest: <url>`. A second request for the same pull request gives the first file while it is in `inbox/`. Only an `http` or `https` URL is accepted.
- AC-1102.5 A story of type `pr-fix` SHALL have the pull request URL in `pullRequest`. WHEN that is empty THE module SHALL take the first URL of the form `http(s)://<host>/<path>/pull/<n>` of the text. WITHOUT a URL the file SHALL stay in `inbox/` with a reason (AC-1102.3).
- AC-1102.49 `readIssue` of a story SHALL give the `repository` of `story.md` in `Issue.repository`, and its `pullRequest` as a link with the relation `pull request`. So a story whose record is made again after a stop between `acceptStart` and the first save keeps both (AC-302.49).

#### FR-1103 Questions
- AC-1103.1 `postQuestions` SHALL create `questions/round-NN.md` (section 3.2) with `status: open`, one `## Q<n>. <title>` per question with context, options and an empty `Answer:` line, and SHALL NOT change older round files. The file SHALL tell the person to write the letter of the chosen option after `Answer:` (for example `B`), and the letter of "other" with an own text (for example `D: my own answer`).
- AC-1103.2 `readAnswers` SHALL return the answers WHEN the file has `status: answered`, reading the text after each `Answer:` up to the next heading.

#### FR-1104 Spec review
- AC-1104.1 `publishSpec` SHALL write `spec/index.md` and `spec/NN-<slug>.md`, SHALL delete a part file of an older spec that the new one does not have, SHALL write the clarifications log to `files/decisions.md` when it gets one, and SHALL create `spec-review.md` with `decision: pending` and a short "How to review" text WHEN the file does not exist. A slug that does not match `^[a-z0-9][a-z0-9-]{0,62}$` SHALL fail with kind `permanent` before any write.
- AC-1104.2 `readReview` SHALL return the decision (`pending`, `approved`, `changes-requested`) and the comments. A comment is a line below the heading `## Comments`, up to the next heading. A line that starts with a spec file name (`01-api.md: <text>`) is a comment on that file. A missing or invalid file gives `pending`, and an invalid file is listed in `ATTENTION.md`.
- AC-1104.3 `startNewReview` SHALL rename `spec-review.md` to `spec-review-NN.md` (next number) and create a new one with `decision: pending`.

#### FR-1105 State
- AC-1105.1 `StateStore.save` SHALL write `state.json` atomically (every file of the module is written with `ctx.fs.writeFileAtomic`, and a file that must not change when it exists is created complete with a hard link, so racing writers never change an existing file), and `load` SHALL validate it with `ctx.records.parseStoryRecord`. `load` of a sub-task key SHALL give no record.
- AC-1105.2 AFTER each save THE module SHALL write `status.md` with front matter `state`, `waitingFor`, `updated`, a plain-words line "who acts next" (for example "jdoe: answer the questions in questions/round-02.md"), and a table of all state changes with time and reason.
- AC-1105.36 `StateStore.listActive` SHALL also give the key of a story folder whose `state.json` cannot be read, and write a `warn` log line, so the tick reports the story (AC-809.1, D-156).

#### FR-1106 Sub-tasks and attachments
- AC-1106.1 `upsertSubTask` SHALL write `subtasks/<KEY>-NN.md` with front matter `key`, `part`, `title`, `state`, `dependsOn`, `branch`, `pr`, and a body with the goal, the requirement IDs and relative links to the spec part, the plan and the tasks. The key SHALL be `<story key>-NN`, so a retry finds the same file. Two calls at the same time for one key SHALL create the file once (one lock per key, the same as `updateSubTask`). The links point to the highest version `-v<n>` of the plan and of the tasks.
- AC-1106.2 `attach` SHALL write files to `files/` (story) or `subtasks/<KEY>-NN/` (sub-task), and a file with the same name SHALL replace the old one. An empty name, `.`, `..`, a name with `/`, `\` or a NUL character, and a name over 200 characters SHALL fail with kind `permanent`.
- AC-1106.3 `closeSubTask` SHALL set `state: CANCELLED` and SHALL NOT delete the file.
- AC-1106.4 `setBlockedBy` SHALL write the keys of the blocking sub-tasks to `dependsOn`, sorted and each once.

#### FR-1107 Requests and change detection
- AC-1107.1 WHEN `story.md` has `request: resume`, `request: cancel` or `request: refine` THE module SHALL report the signal `resume`, `cancel` or `needs-refinement`, and `clearRequest` SHALL remove only the `request` property. Apart from the `key` that `acceptStart` adds (AC-1102.1), this is the only write into a person file.
- AC-1107.2 THE module SHALL compare the modification time and the SHA-256 of each person file with the values in `state.json`, and SHALL parse only changed files.
- AC-1107.3 IF a person file has invalid YAML THEN THE module SHALL NOT throw out of the poll. The story SHALL wait, and the reason SHALL go to `ATTENTION.md` and the log.
- AC-1107.4 `readSignals` SHALL also report `answered` WHEN the newest question round has `status: answered`, and `approved` or `changes-requested` WHEN `spec-review.md` has this `decision`. A sub-task has no signals.

#### FR-1108 Board and attention
- AC-1108.1 AFTER each step THE module SHALL write `BOARD.md` (one table row per story: key with link, title, state, who acts next, PR links) and `ATTENTION.md` (each waiting item with the exact file to open and what to do). A story that waits for a person and has no item of a notification SHALL get one from its state. `ATTENTION.md` also lists each person file that cannot be read, with the reason. `BOARD.md` shows the stories of `stories/`, not of `archive/`.
- AC-1108.2 THE notifier `markdown-attention` SHALL add each notification of kind `questions`, `spec-review`, `blocked`, `pr-ready`, `story-ready`, `best-practices-missing` and `reminder` to `ATTENTION.md` until its item is done. A new item of the same story, part and kind replaces the old one. It SHALL be on whenever `modules.tracker` is `markdown`. An item SHALL be done WHEN its story is `DONE` or `CANCELLED`, WHEN the story is no longer in `stories/`, or after 14 days. Before that an item of a story SHALL stay while the story or a part is in the state of the item. Otherwise it SHALL be done WHEN a refresh saw that state before, or WHEN the state of the story changed after the item was made, because a notification comes before the state change. The state is `NEEDS_REFINEMENT` for `questions` and `SPEC_REVIEW` for `spec-review`. A `blocked` item is in its state while the story or a part is `BLOCKED`. A `pr-ready` or `story-ready` item is in its state while the story or a part waits for a review, also during a rebase of such a part. For `reminder` and `best-practices-missing` it is any state that waits for a person.
- AC-1108.49 A notification with `part` SHALL make an item of that part, so the items of two parts of one story do not replace each other. Such an item is in its state only WHILE this part is in the state (AC-1108.2), also when the story or another part is. Its heading in `ATTENTION.md` SHALL name the part as `(part <n>)`.
- AC-1108.3 THE saved state of the notifier (`attention.json` in the `dataDir`) SHALL have `schemaVersion: 1` (D-20). A newer version SHALL stop with an error of kind `permanent`. A broken file or items of the wrong shape SHALL give an empty list.

#### FR-1109 Archive
- AC-1109.1 WHEN a story is `DONE` or `CANCELLED` for more than `markdown.archiveAfterDays` (default 30) days THE module SHALL move its folder to `archive/`.

#### FR-1110 Mapping
- AC-1110.1 THE module SHALL map `priority` (`highest`, `high`, `medium`, `low`, `lowest`, default `medium`) to 1 to 5, `type` (`feature`, `bug`, `review`, `pr-fix`) to the story kind, and `owner` (default `user.name`). The loader copies `user.name` into `markdown.owner` (D-40). This copy is made by `prepareEngineConfig` when the engine starts, so `railhand config show` does not print `markdown.owner`. The module commands (`railhand markdown start`) do not call it and use the login name of the system.
- AC-1110.2 `setStatus` SHALL write the internal state names into `status.md` and the sub-task file, and SHALL return the expected status for principle 10.
- AC-1110.3 THE module SHALL write UTF-8 with LF, read LF and CRLF, and use relative Markdown links.
- AC-1110.4 `currentUser` SHALL return the account of the configured person: the `owner` of the config (AC-1110.1) as ID and as name. A story without `owner` has the same account as reporter and assignee, so the filters "My issues" and "Needs my attention" of the web page find the stories of the person. `findUserByEmail` SHALL give no account, because a folder has no user list.

## 3. Design

### 3.1 Story file

```markdown
---
status: ready                 # draft | ready
type: feature                 # feature | bug | review | pr-fix
title: Add discount endpoint
repository: https://github.com/yourcompany/demo-service   # optional: URL, host:owner/name or catalog key (FR-814)
owner: jdoe                   # optional
priority: medium              # optional
pullRequest:                  # type: review needs it. type: pr-fix needs it or a pull request URL in the text
request:                      # optional: resume | cancel | refine
---
## Goal
...
## Acceptance criteria
...
```

### 3.2 Question round file

```markdown
---
key: TASK-0001
round: 2
status: open                  # open | answered
created: 2026-10-25T10:00:00Z
marker: railhand:TASK-0001:round-2
questions: [currency]        # the question IDs in order
---
# TASK-0001: questions, round 2

How to answer: after each "Answer:" write the letter of the option that you choose, for example "B". If you choose "other", write its letter and your own text, for example "D: my own answer". You can add a short note after a colon, for example "B: because of the contract". Then set status: answered.

## Q1. Currency of the discount
Context: the story does not say which currency the endpoint returns.
- A (recommended): the currency of the order
- B: always EUR
- C: other, please describe

Answer:
```

The title, the context and each option are written on one line each.

### 3.3 Config block `markdown`

`dir` (default `~/railhand`), `keyPrefix` (`TASK`, letters and digits, starts with a letter), `pollSeconds` (60, at least 1), `archiveAfterDays` (30, 0 or more), `owner` (optional, the owner of a story file without `owner`, filled as in AC-1110.1).

### 3.4 File layout and test seams

`src/index.ts` (provider), `src/tracker.ts`, `src/state-store.ts`, `src/docs-store.ts`, `src/attention.ts`, `src/overview.ts` and `src/overview-render.ts` (`BOARD.md` and `ATTENTION.md`), `src/front-matter.ts`, `src/templates/*.md`. Tests use a temp folder and `fixedClock`. The adapters pass the `core-testkit` contracts.

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-1101 | AC-1101.1 | empty dir, then a dir with an edited `README.md` | first start | all files created. Second: `README.md` unchanged |
| TC-1102 | AC-1102.1 | `stories/TASK-0007`, `archive/TASK-0009`, an inbox file `ready`, a folder with a prefix in lower case and an empty story folder | poll | new key `TASK-0010`, file moved with `key`. The lower case folder counts and the empty folder is no story |
| TC-1103 | AC-1102.2, AC-1102.3, AC-1102.5 | a `draft` file, a draft with a missing title or pull request URL, a file with `type: epic`, a `type: pr-fix` file with no pull request URL and a folder `inbox/folder.md` | `findStarts` and `listChanged` as in a poll, `check()` | the drafts are ignored and not listed, the other two files stay with a reason in `ATTENTION.md`, and with the folder `listChanged` still returns the changed stories |
| TC-1104 | AC-1102.4 | `railhand review https://github.com/o/r/pull/42` | command | inbox file with `type: review`, `pullRequest` set, `status: ready` |
| TC-1105 | AC-1103.1, AC-1103.2 | round 1 answered, round 2 posted and answered with multi-line answers | read | round 1 file unchanged, answers of round 2 with full text |
| TC-1106 | AC-1104.1 to AC-1104.3 | publish with a clarifications log, a bad slug, a changed spec, then review with `01-api.md: rename field` and a later heading, `decision: changes-requested`, then new review | DocsStore | `files/decisions.md` is written, the bad slug is `permanent`, the old part file is gone, the comment is bound to `01-api.md`, the comments end at the heading, the old file is renamed `spec-review-01.md` and the new one is `pending` |
| TC-1107 | AC-1105.1, AC-1105.2 | save a record, then a hand-broken `state.json` | load | equal record. Broken file: error kind `permanent`. `status.md` has the history table |
| TC-1108 | AC-1106.1 to AC-1106.4 | upsert part 1 twice, attach `plan-01-x-v1.md` then `-v1` again, bad attachment names, `setBlockedBy` with a key twice, close | tracker | one file `TASK-0001-01.md` with links to the newest versions, one attachment, bad names are `permanent`, `dependsOn` has each key once, state `CANCELLED` |
| TC-1109 | AC-1107.1 | `request: resume` | poll, then `clearRequest` | signal `resume`, only `request` removed, rest of the file byte-equal |
| TC-1110 | AC-1107.2 | unchanged files, second poll | poll | no file parsed (parser spy count 0) |
| TC-1111 | AC-1107.3 | `story.md` with broken YAML | poll | no exception, attention item with the reason |
| TC-1112 | AC-1108.1, AC-1108.2 | two stories, one waits for answers | after a step | `BOARD.md` has 2 rows, `ATTENTION.md` has the round file path |
| TC-1113 | AC-1109.1, AC-1108.1 | story `DONE` 31 days ago | poll | folder in `archive/` and no row in `BOARD.md` |
| TC-1114 | AC-1102.5, AC-1110.1 to AC-1110.3 | `priority: high`, CRLF story file, and a `type: pr-fix` file with the URL only in the text | read | priority 2, text parsed, written files use LF. The `pr-fix` file has kind `pr-fix` and `pullRequestUrl` from the text |
| TC-1115 | AC-1105.1, AC-1106.1 | the adapters | `core-testkit` contracts | pass |
| TC-1116 | AC-1110.4 | config `owner: jdoe`, a story file without `owner` | `currentUser`, `readIssue`, `findUserByEmail` | `currentUser` is `{ id: jdoe, name: jdoe }`, and it is the reporter and the assignee of the story. No email gives an account |
| TC-1117 | AC-1108.2 | a story with two parts whose history does not change, a `blocked` and a `pr-ready` notification that come before the state change | block and resume the part, and for the other item a review, a rebase and a merge of the part | each item stays while the part is in its state and is gone after the resume or the merge |
| TC-1118 | AC-1101.1 to AC-1101.3 | a `markdown.dir` that does not exist, then one that is a file or lies below a file or in a folder without the write right, or is or lies below a link without a target, and broken inbox and story files | `create()`, `check()`, `findStarts`, `listChanged`, `start`, `review`, `acceptStart` | `create()`, `check()` and `findStarts` write nothing, also with a broken inbox file, whose reason the next `listChanged` writes, the first write of the others makes all first files, a folder that cannot be used fails, and `check()` warns about each broken file |
| TC-1119 | AC-1107.4 | a question round and a spec review of a story | the person sets `status: answered` and a `decision`, `readSignals` | `answered` with `approved` or `changes-requested`, and no signal for a sub-task |
| TC-1120 | AC-1108.3 | `attention.json` that is valid, of a newer version, broken or with items of a wrong shape | load | the items, `permanent`, and an empty list |
| TC-382 | AC-1105.36 | a broken `state.json` and a finished story | `listActive` | only the key of the broken story |
| TC-2011 | AC-1108.49 | a story with two parts, `blocked` notifications of both, two of them for part 1 | block both parts, then resume part 1 | `ATTENTION.md` has one item for each part with its number. After the resume only the item of part 2 stays |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-1101 | TC-1101, TC-1118 | T-12 |
| FR-1102 | TC-1102 to TC-1104, TC-1114, TC-2010 | T-12 |
| FR-1103 | TC-1105 | T-12 |
| FR-1104 | TC-1106 | T-12 |
| FR-1105 | TC-382, TC-1107, TC-1115 | T-12 |
| FR-1106 | TC-1108, TC-1115 | T-12 |
| FR-1107 | TC-1109 to TC-1111, TC-1119 | T-12 |
| FR-1108 | TC-1112 (T-12), TC-1117 (T-83), TC-1120 (T-12), TC-2011 (T-12) | T-12, T-83 |
| FR-1109 | TC-1113 | T-12 |
| FR-1110 | TC-1114, TC-1116 | T-12 |
