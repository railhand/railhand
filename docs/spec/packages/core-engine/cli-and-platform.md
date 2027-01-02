---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# core-engine: CLI, working directory and platform

| Field | Value |
|---|---|
| Package | `@railhand/core-engine`, folders `src/cli/`, `src/platform/`, `src/work/`, `src/repos/` |
| Milestone | M1 (tasks T-04, T-11), GitHub Actions mode M5 (task T-32), setup mode M5.1 (task T-48) |
| Index | [README](../../README.md) |

## 1. Purpose

The CLI, the private working directory, the process lock, the request queue for commands while `serve` runs, polling, health, logging and masking, the platform helpers that make the code work on macOS, Linux and Windows, and the search for related repositories.

## 2. Requirements

#### FR-801 CLI
- AC-801.1 THE CLI SHALL parse arguments with `node:util` `parseArgs` and support the commands of section 3.1, with the global options `--config`, `--mode` and `--help` (`-h`), and the command options `--dry-run`, `--list-due`, `--json` and `--fresh-work-dir` (`run-once`), `--issue` (`run-once`, `resume`, `cancel`), `--version <line>` and `--all` (`best-practices update`) and `--setup` (`serve`). A command with a fixed number of words (all commands of section 3.1 except `knowledge show`, `best-practices update` and `cleanup`) SHALL stop with exit code 2 and the usage line WHEN it gets another number of words. THE option `--dry-run` SHALL be accepted only by `run-once`. Every other command with `--dry-run`, also a module command, SHALL stop with exit code 2 and a message, because it would write for real (AC-301.3).
- AC-801.2 THE CLI SHALL use the exit codes: 0 success, 1 a check or the command failed, 2 usage or config error, 130 stopped by `SIGINT`. A wrong prompt, skill or effort (FR-603 to FR-605) is a config error. A command that runs long work (`serve`, `run-once`, `plugin add`, `doctor` and the commands that use the runtime) stops its tools and units on `SIGINT` or `SIGTERM`. `SIGINT` gives exit code 130 and `SIGTERM` gives exit code 1, also WHEN a call that the signal stopped fails. A running `serve` or `serve --setup` is the exception: after `SIGTERM` it stops normally with exit code 0. THE signal handlers SHALL be in place before the modules start, so a signal during the start stops the command and releases its lock. A `doctor` that is stopped before its report starts prints no report.
- AC-801.3 Commands added by plugins (`provides.commands`) SHALL appear in `--help` under the module ID, for example `railhand atlassian check-workflow`. WHEN a module command runs THE CLI SHALL first run the start checks of AC-209.1, so `modules.allowed` is honored, and SHALL NOT run `check()` (AC-209.2). A module that the config does not select gives exit code 2.
- AC-801.4 WHEN the only argument is `--version` or `-v` THE CLI SHALL print the `version` of the `package.json` of the distribution (without one, of `core-engine`) and exit with 0. It SHALL read no config and load no plugin. With other words `--version <line>` stays the option of `best-practices update` (FR-510).

#### FR-802 Lock and requests
- AC-802.1 AT the start of `serve`, `serve --setup` and `run-once` (not with `--dry-run` or `--list-due`) THE orchestrator SHALL create `<workDir>/.lock` with the process ID, the start time and the heartbeat time, with exclusive create. The file SHALL be created complete: the content goes to a temp file in the same folder, and a hard link gives it the lock name. The link fails when the name exists, so only one start wins and no reader sees an empty lock file. WHEN a running process holds it THE start SHALL stop with exit code 1 and a message with the PID.
- AC-802.2 A lock is stale WHEN its process no longer runs (`process.kill(pid, 0)` fails, and `EPERM` counts as running), WHEN it has the PID of the new process and this process did not take it (a container often gives the new process the same PID, for example 1), or WHEN the file cannot be read as a lock. THE orchestrator SHALL replace a stale lock. Only one start at a time removes it, guarded by `<workDir>/.lock.takeover`. WHEN the stale lock can be read THE orchestrator SHALL report a process crash (FR-706), except in setup mode. Two processes with the same PID, for example in two containers, SHALL NOT share one work folder.
- AC-802.3 WHEN a process holds the lock THE commands `check`, `start`, `review`, `resume`, `cancel`, `cleanup`, `knowledge refresh` and `knowledge clear` SHALL write `<workDir>/requests/<UTC time>-<random>.json` (command, arguments, user, time) atomically, print "Request saved, serve handles it at the next tick" and exit 0. WHEN no process holds the lock THEY SHALL take it, act, and release it. WHEN `resume` or `cancel` acts in its own process with `--issue <key>` THE pass and the cleanup SHALL handle only that story, because a runner can have the folder of one story only (AC-1002.3). WHEN the story of the signal is not the `--issue` story THE command SHALL stop with exit code 2 and save no signal, because a pass that does not read the signal would lose it without a message.
- AC-802.4 THE commands `lead status`, `knowledge show`, `config show`, `config schema`, `best-practices status`, `plugin list`, `doctor` and `health` SHALL NOT change the state of a story, SHALL NOT write to a tracker or a code host and SHALL NOT take the lock. They MAY create empty folders of the work folder (AC-803.1, AC-812.1) and write log lines (AC-804.1). THE command `cleanup unpack` SHALL NOT take the lock either, and it SHALL only write below `<workDir>/unpacked/`.
- AC-802.5 `serve` SHALL wake a tick on `fs.watch` of `requests/` and SHALL also read the folder every second, because a file event can get lost. Each tick SHALL read the folder, handle each valid file once in name order, and move it to `requests/done/` with the result or to `requests/failed/` with the reason. A `knowledge clear` request stays in `requests/` while a knowledge step of the repository runs. A `knowledge refresh` request moves to `requests/failed/` WHILE the kill switch is on or the process stops. A tick that is limited to one story (`--issue`) SHALL leave a `start <key>`, `resume`, `cancel` or `cleanup <key>` request of another story in `requests/` for a later tick, because a signal and a start request are kept in memory only.
- AC-802.6 INSIDE the process a lock per repository SHALL protect the knowledge refresh.

#### FR-803 Working directory and checkouts
- AC-803.1 `workDir` SHALL have the layout of section 3.2.
- AC-803.2 WHEN a part starts coding THE orchestrator SHALL make a full clone (not a worktree) into its own folder (AC-803.7). THE source SHALL be the clone URL of the code host in every mode and never a local copy of the repository, so the new branch always starts from the current default branch of the remote. THE helper `createCheckout` accepts any source and sets `origin` to the real URL without credentials (AC-606.4).
- AC-803.3 WHEN a part reaches `HUMAN_REVIEW` or the story is cancelled THE orchestrator SHALL delete the checkout only IF `git status` is clean and the branch has no commit that is not on the remote, ELSE it SHALL keep it and log a warning.
- AC-803.4 WHEN a story directory is missing THE orchestrator SHALL build it again from the tracker setup and start a new run log with a `rebuilt` event.
- AC-803.5 THE repository directory name SHALL be the name from the git remote. WHEN that name is already used by a repository with another remote THE new one SHALL get the owner as prefix (`team-b--common-lib`), then the host too, then a number. Names are compared without letter case. The name SHALL be saved in `repository.md` and SHALL never change.
- AC-803.6 `repository.md`, `story.md` and `subtask.md` SHALL link to the other files with Obsidian `[[links]]`.
- AC-803.7 THE managed clone root SHALL be `<first root>/railhand-checkouts/` WHILE `repositories.roots` is not empty, ELSE `<workDir>/checkouts/`. THE orchestrator SHALL create the root when it is missing. ALL clones that the orchestrator makes SHALL be inside this root: each part or review checkout in `<root>/<sub-task key>/` (`<root>/<story key>-pr/` for a review request), the shallow related-repository cache in `<root>/.clones/<cloneKey>/`, the clones of the repository links of a story in `<root>/.related/<story key>/` (AC-808.15), and the knowledge source clone in `<root>/.knowledge/<cloneKey>/` (D-115). Two orchestrator processes with one `repositories.roots` are not supported, because the process lock covers only one working directory. Each checkout SHALL be a new folder named by the sub-task key, so two stories or two parts that change the same repository at the same time never share a folder. A folder without `.git` under the name of a checkout is removed and cloned again. A checkout that exists SHALL be used again only WHEN its `origin` and its branch (also the branch of an open rebase) are the expected ones. A review checkout has no branch to check. Another checkout SHALL NOT be deleted or changed: the action fails with a `permanent` error that names the folder, and a remove keeps a checkout that is on another branch than the part. The `.clones/` and `.knowledge/` names start with a dot, so they can never equal a safe sub-task key. A copy of the target repository in a root is not needed. The locator reads only the direct children of a root (AC-808.1), so it never takes a clone of the orchestrator for a repository of the user. A change of `repositories.roots` moves the expected root, so a person SHALL finish or cancel the running stories first.
- AC-803.8 WHILE `repositories.roots` is not empty AND the tracker is `markdown` AND the checkout of a part is made THE orchestrator SHALL post one tracker message for each sub-task with the marker `railhand:<sub-task key>:checkout`. The message names the sub-task, the repository, the branch and the absolute folder. THE orchestrator SHALL save the marker in the story record after the post, so a repeat of the action makes no call. A tracker that fails SHALL give a warning in the log and SHALL NOT fail the checkout. Other trackers get no message, because the path is private to the computer. The message is a file in `stories/<KEY>/messages/`, so the story folder links to the code.
- AC-803.9 WHEN a part reaches `HUMAN_REVIEW` or `DONE`, or the story is cancelled, THE checkout of the part SHALL be removed by the rule of AC-803.3. THE `remove-checkout` action SHALL come before the action that saves `HUMAN_REVIEW`, `DONE` or `CANCELLED`, so a retry or a crash cannot leave a checkout that nobody uses. The checkout SHALL stay in `CODING`, `GATES`, `AI_REVIEW`, `FIXING`, `PR_REVIEW` and `REBASING`, so every comment fix, check fix and rebase has the code. It SHALL be removed only after the required checks pass and the bot review loop has no pending fix, as part of the move to `HUMAN_REVIEW` (AC-314.1). The checkout of the part whose gates found the conflict SHALL also be removed WHEN it goes back to `PLANNED` because an earlier part changes the same files. A later step that needs the code, such as a rebase or the fix of a failed check, SHALL make a new clone of the pushed branch. A checkout that is kept by AC-803.3 stays until a person removes it.
- AC-803.10 WHEN a review request has posted its review (or posted nothing) THE checkout `<story key>-pr` SHALL be removed by the rule of AC-803.3. A review after `resume` SHALL clone again. A cancelled review request keeps its checkout until a person removes it.
- AC-803.11 EVERY clone that an agent reads or changes (a part or review checkout, and the knowledge source clone) SHALL have `core.autocrlf=false` and `core.longpaths=true` in its own config. Git for Windows sets `core.autocrlf=true` in the system config. `safeGit` does not read that config (D-37), but the `git` of an agent does, so an agent could write CRLF into a file that the orchestrator then commits. Without long paths Windows stops at 260 characters.

#### FR-804 Logs and masking
- AC-804.1 THE logger SHALL write JSON lines with `time`, `level` (`debug`, `info`, `warn`, `error`), `msg`, and context fields to `<workDir>/logs/railhand.log`. `serve` and `run-once` (not with `--list-due`) also write them to stdout. `doctor` and module commands write no log lines. Lines below `info` are not written.
- AC-804.2 THE masking helper SHALL replace with `***` the values of every secret read through `secrets.get`, strings that match known token formats (`ghp_`, `github_pat_`, `gho_`, `ghs_`, `ghu_`, `ghr_`, `xox`, `sk-ant-`, JWT `eyJ...`, `Bearer <value>`, `Basic <value>`), and email addresses (kept as `j***@example.com`). A secret value shorter than 4 characters is not masked.
- AC-804.3 EVERY log line, failure record, notification text (`title`, `action`, `where` and `report`, for every notifier including `console`), control API answer and line of CLI output SHALL pass through the masking helper. The `recipients` of a notification are not masked, because a module needs the email address for a mention.
- AC-804.4 THE run log SHALL have one event per external write with `time`, `user`, `tool`, `target`, `action`, `storyKey`, `result`, and one `agent-run` event for each agent run with the prompt ID, prompt version, prompt hash, role, skill hashes, tool profile, model and config hash, and an `agent-run-end` event with the status, the session ID and, when the agent module reports them, the token numbers (AC-608.8) (NFR-06, TC-610).
- AC-804.5 WHEN a text that can hold a secret is cut, for example the output of a command, a CI log or an error text, THE code SHALL mask the whole text before the cut. A cut can divide a secret, and a part of a secret is not found by the mask. A module uses `ctx.mask` for this.
- AC-804.6 AT its start the engine SHALL register the value of each variable of `agent.buildCredentials` in the masking helper, so AC-804.2 covers these values. On `win32` the name is matched without regard to case.
- AC-804.8 BEFORE the orchestrator sends a text to the code host THE text SHALL pass through the masking helper: the title and the body of a pull request, a reply to a review thread, a pull request comment, and the body and the inline comments of a review (AC-320.5). THE hidden keys of the orchestrator and the commit link of a reply SHALL be added after the mask, so the mask never changes them. A link in a text stays as it is when it holds no value of AC-804.2. The check of AC-312.8 reads the text before the mask. For a reply to a thread see AC-313.6.

#### FR-805 Process helpers
- AC-805.1 THE helper `exec(command, args, options)` SHALL use `spawn` with an argument list, `shell: false` and an explicit `env`, and SHALL find the executable on `PATH` (with `PATHEXT` on Windows). WHEN `env` has no `PATH`, the `PATH` of the orchestrator is searched.
- AC-805.2 WHEN the executable is a `.cmd` or `.bat` file THE helper SHALL run it through `cmd.exe /d /s /c` with each argument escaped for `cmd.exe`.
- AC-805.3 THE helper `killTree(pid)` SHALL stop the process group on macOS and Linux (`spawn` with `detached: true`, then `process.kill(-pid)`), and SHALL run `taskkill /T /F /PID <pid>` on Windows. The process group gets `SIGTERM`, and `SIGKILL` after 2 seconds.
- AC-805.4 THE helper SHALL support a timeout and an `AbortSignal`, and on either SHALL call `killTree`. WHEN the signal is already aborted before the program starts, the program SHALL NOT run, and the exit code SHALL be -1.
- AC-805.5 WHERE `options.stallMs` is set AND the program writes nothing to stdout or stderr for `stallMs` milliseconds, THE helper SHALL stop the program with `killTree` as for a timeout, and SHALL set `stalled: true` in the result. Each output chunk starts the wait again. WHEN `options.stallPaused` returns true at the end of the wait, the helper SHALL NOT stop the program and SHALL start the wait again. (Test: `core-engine/test/platform/exec.test.ts`.)
- AC-805.6 THE helper SHALL stop a program that writes more than 100 MB to stdout or to stderr and SHALL throw a `permanent` error. WHEN the program ends on macOS or Linux, THE helper SHALL stop what is left in its process group.
- AC-805.7 THE `git` calls of the orchestrator SHALL have a default time limit of 10 minutes for `clone`, `fetch`, `pull`, `push`, `ls-remote`, `remote` and `submodule`, and of 1 minute for the other commands (NFR-05). A limit that the caller gives wins.

#### FR-806 File helpers
- AC-806.1 `atomicWrite(path, content, options)` SHALL write a temporary file in the same folder and `rename` it, and on Windows SHALL retry `rename` up to 5 times with 50 ms, 100 ms, 200 ms, 400 ms, 800 ms waits on `EPERM` or `EBUSY`. Text is written as UTF-8 with LF. A `Uint8Array` is written as it is. `options.mode` sets the file mode of the new file. After a flush (`fsync`) of the temp file the helper renames it.
- AC-806.2 THE file helpers SHALL write UTF-8 with LF, SHALL read LF and CRLF and SHALL remove a BOM.
- AC-806.3 `expandPath` SHALL turn a leading `~`, `~/` or `~\` into `os.homedir()` and `/` into the separator of the system. `~user` SHALL NOT change.
- AC-806.4 THE `ModuleContext` SHALL give modules `fs.writeFileAtomic(path, data, { mode? })`, which is `atomicWrite`. (Test: `core-engine/test/platform/module-context.test.ts`.)
- AC-806.5 EACH argument that can be a path SHALL take a leading `~`: `--config`, `RAILHAND_CONFIG`, `start <file>`, `markdown start <file>`, `plugin add <tarball>` and the story file path of the web page. Another text, for example a key or `@scope/name`, SHALL NOT change. A request file (AC-802.3) SHALL hold the full path of a story file.

#### FR-807 Serve loop, polling, health and stop
- AC-807.1 `serve` SHALL poll the tracker and the code hosts in one tick at the interval of the tracker (`markdown.pollSeconds` default 60, `jira.pollIntervalMinutes` default 10), poll the spec review only for stories in `SPEC_REVIEW` and the code host only for open PRs, and `railhand check` SHALL poll at once.
- AC-807.2 `serve` SHALL write the heartbeat time to the lock and to `<workDir>/heartbeat` after each tick, and `railhand health` SHALL exit 0 WHEN the heartbeat is younger than 3 poll intervals (at least 5 minutes), ELSE exit 1.
- AC-807.3 WHEN `SIGTERM` or `SIGINT` comes THE `serve` command SHALL stop the running agent runs with `killTree`, save the state, release the lock and exit within 25 seconds. WHEN the stop takes more than 20 seconds, it releases the lock and ends the process anyway.

#### FR-808 Related repositories
- AC-808.1 WHILE the mode is `local` THE locator SHALL search (for related repositories only, because the target repository is always cloned, AC-803.2) each folder of `repositories.roots`, matching by folder name and by `git remote get-url origin`. It SHALL NOT search the parent folder of the target repository, because that folder is a folder of the orchestrator, and it SHALL NOT search a folder inside the managed clone root (AC-803.7), which holds clones of the orchestrator.
- AC-808.2 WHEN a local repository is not on the default branch (another branch, a detached `HEAD`, or no known default branch of `origin`) THE locator SHALL use it as it is: it SHALL NOT fetch, pull, switch or reset, and it SHALL read the working tree, with changes that are not committed. The default branch is `origin/HEAD`, else `origin/main`, else `origin/master`. WHEN a local repository is on the default branch with a clean tree and `pullDefaultBranch` is true THE locator SHALL run `git pull --ff-only`. In all other cases on the default branch it SHALL NOT change the user's checkout, SHALL run `git fetch`, read files of `origin/<default>` with `git show`, and log a warning. WHEN `git pull` or `git fetch` fails, the files are read from `origin/<default>` as last fetched, with a warning.
- AC-808.3 WHEN a related repository is not found locally, or the mode is `github-actions` or `service`, THE locator SHALL use `repositories.catalog` and `searchCode` of all code hosts, and SHALL make a shallow clone (`--depth 1`) into `<clone root>/.clones/<cloneKey>/` (AC-803.7), fetched again before each new use. Two uses of the same clone at the same time SHALL run one after the other. A cached clone that cannot be updated for a `permanent` reason is cloned again.
- AC-808.4 THE `<clone root>/.clones/` folder SHALL keep at most `repositories.cacheMaxMb` (default 5000) MB, deleting the least recently used clone first. The clone in use is never deleted.
- AC-808.5 THE locator SHALL make at most 10 code search calls per minute per code host.
- AC-808.6 THE locator SHALL implement `readFile(located, path)`: it refuses a link, a special file and a path outside the repository (D-37), and for a repository with `readFromRemote` it reads `origin/<default>:<path>` with `git show`. The code that reads related repositories (their README and context files) SHALL only use `readFile`. (Test: `core-engine/test/repos/locator.test.ts`.)
- AC-808.7 WHEN a story-level prompt needs the target repository folder in `repositories.md` THE orchestrator SHALL name the knowledge source clone of AC-501.3. WHEN a story-level or plan prompt needs the clone and it is missing (for example after an update or a change of `repositories.roots`), THE orchestrator SHALL sync it first, and a failed sync fails the unit. It SHALL NOT call the repository locator for the target repository and SHALL NOT make a second shallow clone of it. The locator serves related repositories only.
- AC-808.8 WHEN a unit of the story (`analyze-requirements`, `write-spec`, `fix-spec`) is built THE orchestrator SHALL read the related repositories that the description of the story names, and never those of comments or attachments: every URL that `parseRepositoryUrl` of a configured code host reads as a repository, and each value after `Related repositories:` (or of the list under that label or heading). A value is a local folder (a text that starts with `/`, `\`, `~`, `.` or a drive letter), a repository URL, `host:owner/name` or a key of `repositories.catalog`. The target repository is not a related one. (Code: `repos/story-text.ts`.)
- AC-808.9 THE orchestrator SHALL open a local folder of a story only WHILE the mode is `local`. In the modes `service` and `github-actions` it SHALL open none and `repositories.md` SHALL say so.
- AC-808.10 THE orchestrator SHALL NOT open a folder of a story that is a network path (it starts with two slashes or backslashes), is not an absolute path (after `~`), does not exist, or whose real path is a file system root, the home folder or a folder above it, or a folder inside `workDir` or the managed clone root. `repositories.md` SHALL name the value and the reason.
- AC-808.11 WHEN a folder of a story is a git repository it SHALL be one related repository. Else the git repositories directly inside it (links are not followed, at most 50) SHALL be listed in `repositories.md`. A folder with none SHALL NOT be opened.
- AC-808.12 THE orchestrator SHALL use a repository of the user that a story names by its folder, also one inside such a folder, as it is: it SHALL run no `git` command that fetches, pulls, switches or resets it, and it SHALL read the working tree.
- AC-808.13 WHEN the requirements result names a related repository THE orchestrator SHALL look for it in the folders of the story, by folder name and by `origin`, before the locator.
- AC-808.14 THE orchestrator SHALL use at most 5 folders and at most 5 repository links of one story. `repositories.md` SHALL name each value that is skipped.
- AC-808.15 WHEN a story names a repository by a link (or `host:owner/name` or a catalog key) THE orchestrator SHALL make a shallow clone in `<clone root>/.related/<story key>/`, in every mode. The clone URL and the token SHALL come from the configured code host of the link (`repoInfo`, `gitAuthEnv`), never from the text. The clone SHALL write links of the repository as plain text files and SHALL have a push URL that names no repository. BEFORE each new use it SHALL be fetched, reset and cleaned. A link that no code host reads, or a clone that fails, SHALL give a line in `repositories.md` and a warning, and SHALL NOT fail the unit.
- AC-808.16 WHEN a story gets the state `DONE` or `CANCELLED` THE orchestrator SHALL delete `<clone root>/.related/<story key>/`. A failed delete SHALL give a warning and SHALL NOT fail the step. Folders of the user are never deleted.
- AC-808.17 THE units `analyze-requirements`, `write-spec`, `fix-spec`, `write-plan`, `fix-plan`, `implement-part`, `fix-gate`, `fix-findings`, `resolve-conflicts` and `handle-pr-comment` SHALL get the related repositories that the story or the requirements name: a line with the folder of each in `repositories.md`, and `related/<name>/README.md` and `related/<name>/files.txt`. The review units and `write-pr-description` SHALL get none. The units of a part SHALL use the declarations that the units of the story saved in `<story folder>/story-repositories.json`.
- AC-808.18 A related repository is context only and untrusted. THE orchestrator SHALL NOT make it the working folder of an agent or an added folder of its command line, SHALL mark the copies of its files as untrusted data, SHALL run its own `git` calls in it with `safeGit`, and the prompts of AC-808.17 SHALL tell the agent not to change, build or commit it.
- AC-808.19 WHEN `HEAD` or `git status --porcelain` of a related repository of the user differs after an agent run THE orchestrator SHALL log a warning and write the event `related-repository-changed` to the run log. It SHALL NOT revert the change, because the user can work in that folder at the same time.

#### FR-809 `run-once` and GitHub Actions mode (M5)
- AC-809.1 `railhand run-once [--issue KEY]` SHALL call `findStarts` and accept new starts, load the state, run all due units (a unit is due when it is ready by `decide`, its due time is not after `now`, or a signal, answer or PR change waits for it) of each tracked story (or of one story) in Team Lead order until none is due, save the state and exit. At most 30 follow-up ticks run. A failed action of a story does not change the exit code. The last line names the story. WHEN the first tick cannot load the saved state of one or more stories with an error that is not `transient` (for example a broken `state.json`), THE command SHALL still handle the other stories, name each such story in the error output after the `run-once done` line, and exit with code 1 (130 after `SIGINT` stays 130). A `transient` error, and a later read of a story that fails, SHALL NOT change the exit code (D-156).
- AC-809.2 WHILE the mode is `github-actions` THE orchestrator SHALL use the `atlassian` tracker only, write `console` messages as `::notice::` annotations, and find related repositories as in AC-808.3.
- AC-809.3 WHEN `--fresh-work-dir` is set (local debug of this mode) THE orchestrator SHALL use a new empty folder under `os.tmpdir()` as `workDir` and delete it after the run.
- AC-809.4 `run-once --list-due [--json]` SHALL print the keys of tracked stories with a due unit in Team Lead order, then the keys of new starts (from the read-only `findStarts`), and SHALL make no write to the tracker, the code host or the story state. With `--json` it prints one JSON array, else one key on each line or `No story is due.`. It exits with 1 WHEN the tracker cannot be read. `--json` without `--list-due` gives exit code 2. Code: `src/serve/list-due.ts`.
- AC-809.5 WHEN `findStarts` fails in the tick of `run-once` (AC-811.4) THE command SHALL still run the due units of the active stories, print `run-once: the poll of the tracker failed: <message>` to the error output after the `run-once done` line, and exit with code 1 (130 after `SIGINT` stays 130).

#### FR-810 Retention
- AC-810.1 ONCE per day `serve` (and each `run-once`, not a dry run) SHALL delete the folders of stories that ended more than `logs.retentionDays` (default 90) days ago, request files in `requests/done/` and `requests/failed/` older than that, and lines of `logs/process.jsonl` and `logs/railhand.log` older than that. A deleted story folder also takes `<workDir>/unpacked/<KEY>/` with it.

#### FR-811 Composition root and tick
- AC-811.1 `createOrchestrator(options: { config; registry; clock; mode })` SHALL build every service with constructor injection from the config, the registry, the adapters of the started modules and the clock, with no global state.
- AC-811.2 EACH tick SHALL: read the kill switch, drain the requests, handle new starts, in a polling tick also create the record of a changed story that has none, call `observe` for each active story and each finished story with an open status write, call `decide` for each story, pass the ready units and new failures to `decideLead`, and run the actions of both through the executor. A dry run reads no request and writes nothing (AC-301.3).
- AC-811.3 `observe(record, ports, now): Promise<Observation>` SHALL be the only code that reads ports to observe a story (the tick itself calls `findStarts` and `listChanged`), and it SHALL read the code host only for parts with an open PR, and the bot review only WHERE the code host asks the bot (`botReviewer: copilot`).
- AC-811.4 WHEN `findStarts` fails in a tick THE orchestrator SHALL log a warning, SHALL still handle the start requests of the request files (`start <key>`), SHALL run the rest of the tick for the active stories, SHALL put the message in `TickReport.pollError`, and SHALL set the last poll of the control API to `ok: false`. The next tick calls `findStarts` again.

#### FR-812 Module context
- AC-812.1 `createModuleContext(moduleId, deps)` SHALL give each module its `ModuleContext` (FR-108) with a logger that masks (FR-804), a `dataDir` that it creates at `<workDir>/modules/<id>/`, `records.parseStoryRecord`, `isOrchError`, `fs.writeFileAtomic` and `mask` (AC-804.5).
- AC-812.2 `ctx.http.json`, `ctx.http.text` and `ctx.http.request` SHALL use `fetch` with a 30 s timeout (or `init.timeoutMs`), map errors with `errorFromHttp`, retry `transient` errors at most 3 times with waits of `retryAfterMs` or 1 s, 2 s, 4 s, and then throw the `OrchError`. WHEN `retryAfterMs` is more than 60 s THE call SHALL NOT wait and retry, it SHALL throw the `OrchError` at once with the full `retryAfterMs`, so a rate limit does not hold a tick and the Team Lead waits (AC-702.1). WHERE `init.retries` is set THE number of retries SHALL be `init.retries`, and `0` SHALL send the request once. The body of a good answer is read inside the call, so a broken body is `transient`. An answer of `json` that is not JSON is `permanent`.
- AC-812.49 WHEN the answer has the status 403, THE `OrchError` of `ctx.http` SHALL have the first 500 characters of the answer text in `details.responseText`, with secrets masked before the cut. A module reads there a rate limit that only the text names. Other statuses give no answer text.
- AC-812.3 `ctx.secrets.get('NAME')` SHALL read the environment variable, and `ctx.secrets.get('keychain:<entry>')` SHALL run `security find-generic-password -w -s <entry>` on macOS and `secret-tool lookup service <entry>` on Linux. On Windows a `*Keychain` key SHALL fail the start with "keychain not supported on Windows, use an environment variable".
- AC-812.4 WHEN a module calls `ctx.exec` without `options.env`, THE context SHALL give the program only the variables of the sandbox allowlist (AC-606.1, for example `PATH` and `HOME`) that the orchestrator has, so a program that starts with `#!/usr/bin/env node` can run and no secret reaches it. WHEN the module gives `options.env`, THE context SHALL use it as it is and add nothing.

#### FR-813 Control API (M2)
- AC-813.1 core-engine SHALL implement `ControlApi` in `src/engine/control.ts` on top of the state store, the Team Lead records and the request queue. `act`, and `addIssue` with an issue key, SHALL write a request file. `addIssue` with a story file or a pull request URL acts at once. `setKillSwitch` applies at once and is saved. All of them SHALL be written to the audit log with the user. The owner rule and the kill switch persistence are in D-40.
- AC-813.2 WHEN the `web-ui` module is loaded and the `web` block is set THE `serve` command SHALL call `WebUi.start(control, auth)` with the `AuthProvider` that `web.auth` selects from the registry (`none` from `web-ui`, `oidc` or `ldap` from their plugins), after the start checks, and `stop()` on shutdown. WHEN the page cannot start, `serve` logs an error and goes on without it.
- AC-813.3 THE control API SHALL count a failure record as open by these rules. A record of a story that is `DONE` or `CANCELLED` SHALL never be open. Else a record SHALL be open WHEN its status is `retrying` or `waiting`. It SHALL also be open WHEN its status is `blocked`, its scope is blocked now and it was blocked after the last `resume` of that scope. The scope of a record with a part is that part. The scope of a record without a part is the story, which counts as blocked WHEN it is `BLOCKED` or has a part that is `BLOCKED`. These rules are used by `listFailures` with `open: true` and by the count `openFailures` of a story. A record that is not open SHALL stay in the list without `open`. The rules do not change the rules of the Team Lead.

#### FR-814 Repository of a story
- AC-814.1 THE value `repository` of a story SHALL have one of three forms: the web URL of a repository (`https://github.com/<owner>/<name>`, an optional `.git` and an optional last `/` are allowed), the text `<code host id>:<owner>/<name>`, or a key of `repositories.catalog`. A person writes it in the story file (`markdown`) or in the issue text. AC-814.2 also accepts the short form `<owner>/<name>` when the catalog makes it unique.
- AC-814.2 WHEN a start is accepted (AC-302.1) THE orchestrator SHALL turn the value into `<code host id>:<owner>/<name>` and SHALL save only this form in the story record. A key of `repositories.catalog` becomes its value only WHEN that value itself is a valid `<code host id>:<owner>/<name>`. A URL becomes the repository of the first `codeHosts[]` entry, in list order, whose `parseRepositoryUrl` reads it. For a story of the kind `pr-fix` the repository is the one of the pull request URL (AC-321.1). THE value SHALL be trimmed first. THE same conversion SHALL apply to the `targetRepository` of the analysis result and to the value of the answer to `Q-REPOSITORY`. The short form `<owner>/<name>` SHALL be accepted only WHEN exactly one entry of `repositories.catalog` has that owner and name in a valid value. Zero matches and more than one match SHALL NOT be accepted. The short form SHALL NOT use the order of `codeHosts[]`, a code search or a pull request URL to choose a host. Every result, also a value that is already `<code host id>:<owner>/<name>`, SHALL name the ID of a configured code host, and the owner and the name SHALL have only the characters `A-Z a-z 0-9 . _ -`. Any other value is one that no form fits.
- AC-814.3 WHEN no form fits THE orchestrator SHALL keep the value as it is. THE workflow SHALL NOT start the knowledge step with such a value, also when an older version saved it: in `ANALYZING` the analysis runs without knowledge and Gate 0 asks `Q-REPOSITORY`, and in `SPEC_DRAFTING` the question is asked at once. The error text of the knowledge step SHALL still name a value that it cannot read and the three forms.
- AC-814.4 WHEN an answered questions round has an answer to `Q-REPOSITORY` and its value converts to `<code host id>:<owner>/<name>` by AC-814.2 THE `set-state` action that returns the story to `ANALYZING` SHALL save that value as `repository` of the story record. The exact answer text SHALL stay in the `DEC` entry. An empty, ambiguous or unrecognized answer SHALL NOT change `repository`. The optional `Q<n>:` label, an option letter and the word `other` with its separator are not part of the value.

#### FR-815 Setup mode (M5.1)
A wrong Jira status map makes `check()` of `atlassian` fail, and then `serve` stops before the web page starts (AC-209.2). Setup mode lets a person open the page "Settings" and fix the config (D-65, D-80).
- AC-815.1 `railhand serve --setup` SHALL run the steps of `serve` up to the module checks: the config, the start checks (AC-209.1), the lock (AC-802.1), `create` and `check()` of each module. WHEN a `check()` returns `ok: false` or throws THE command SHALL print `warning: Module <id>: <message>` and go on. An invalid config, a start error, a module block that its `configSchema` refuses, and a module whose `create` throws SHALL still stop the start with exit code 2.
- AC-815.2 WHEN the config has no `web` block, or the `web-ui` module or the login method of `web.auth` does not run, `serve --setup` SHALL stop with exit code 2 and the text "serve --setup needs the web page. Add a web block and the web-ui module". A `web-ui` module or a login plugin that is not installed stops it earlier with the messages of AC-209.1. The flag `--setup` with another command than `serve` SHALL give exit code 2 and the usage line (AC-801.1).
- AC-815.3 WHILE in setup mode THE process SHALL start the web page (AC-813.2) and SHALL NOT run a tick, a poll, a request file, retention, cleanup, an agent run, a gate or a notification. It SHALL print "Setup mode: only the web page runs. No story is handled." at the start. On `SIGINT` or `SIGTERM` it SHALL stop the web page, release the lock and exit with the same exit code as `serve` (AC-801.2). Setup mode writes no heartbeat (AC-807.2), so `railhand health` fails in it once no recent heartbeat is left. It takes over a stale lock without a crash record. WHEN the web page does not start, the exit code is 1.
- AC-815.4 WHILE in setup mode THE control API SHALL refuse `addIssue`, `act` and `setKillSwitch` with an `OrchError` of kind `permanent` and the text "The orchestrator runs in setup mode. Restart it with railhand serve to work on stories", and SHALL write the refusal to the audit log. `status()` SHALL have `setupMode: true` and the failed module checks. The reads (`listStories`, `queue`, `listFailures`, `getFailure`, `currentTrackerUser`) and `settings` SHALL work.

#### FR-816 Cleanup of finished stories
- AC-816.1 WHILE `cleanup.enabled` is true THE orchestrator SHALL clean `<workDir>/stories/<KEY>/` WHEN the story is `DONE` or `CANCELLED` for at least `cleanup.afterDays` days and no unit of the story runs. The end time is the one of AC-810.1. A story without a record, with a record that cannot be read, or in another state SHALL NOT change.
- AC-816.2 THE cleanup SHALL delete each `agent.log` and each `pi-agent/` folder of a run folder (`logs/agents/<unit id>/` of the story or of a part), and SHALL NOT put them into an archive.
- AC-816.3 THE cleanup SHALL keep `story.md`, `logs/run-log.jsonl` and `story-archive*.tar.br` of the story folder, and SHALL put every other regular file into a tar archive (ustar, with PAX records for a long or non-ASCII path) with Brotli compression (quality 11, window 24 bits). The paths are relative to the story folder and use `/`. A file whose path has a `\` or a `:` SHALL stay where it is, because not every system can write it.
- AC-816.4 THE cleanup SHALL delete an archived file only AFTER the archive was written to a temp file, flushed, decompressed with the same SHA-256 and renamed. WHEN one of these steps fails THE files of the archive SHALL stay and the temp file SHALL be removed. A file that changed after it was read SHALL stay.
- AC-816.5 THE cleanup SHALL NOT overwrite an archive. The first name is `story-archive.tar.br`, then `story-archive-2.tar.br`. A file that an archive already holds with the same content SHALL only be deleted. A temp file of an archive that a stopped cleanup left SHALL be deleted.
- AC-816.6 THE cleanup SHALL NOT follow a link and SHALL NOT read a special file. It deletes the link or the special file itself. A story folder that is a link SHALL NOT change.
- AC-816.7 THE cleanup SHALL append one `cleanup` event to `logs/run-log.jsonl` with the user, the story key, the number of deleted logs, the number of archived files and the bytes before and after. A folder with nothing to clean SHALL NOT change.
- AC-816.8 THE automatic cleanup SHALL run after each tick of `serve`, and at the end of a pass of `run-once` (with `--issue` only for that story) or of a command that runs one pass (AC-802.3), and not in a dry run, in setup mode or with `--fresh-work-dir`. It SHALL NOT run at the same time as a tick. One run SHALL clean at most 5 stories. A story whose cleanup failed SHALL NOT be tried again for 24 hours. A stop signal SHALL stop the cleanup and keep the files of the archive (AC-807.3).
- AC-816.9 A folder `stories/knowledge-<repository>/` (AC-510.5) SHALL be cleaned by the same rules. It has no record. Its end time is the newest modification time of its files.
- AC-816.10 `railhand cleanup [<key>]` SHALL clean one or all finished stories without the limit of AC-816.8, and SHALL ignore `cleanup.afterDays` and `cleanup.enabled`. A key of a story that is not `DONE` or `CANCELLED`, and a key without a story folder, SHALL give exit code 2. A story with a running unit gives exit code 2. WHEN one story of `cleanup` without a key fails, the other stories are still cleaned and the exit code is 1.
- AC-816.11 `railhand cleanup unpack <key>` SHALL write the files of all archives, in number order, to `<workDir>/unpacked/<KEY>/`. It SHALL refuse an existing target folder, and an archive with an entry with an absolute path, a `..` segment, a backslash or a `:`. A refused or failed call SHALL NOT leave a target folder. A story without an archive and an existing target folder give exit code 2, a refused entry path gives exit code 1.

## 3. Design

### 3.1 Commands

| Command | Purpose |
|---|---|
| `serve` | Poller, Team Lead ticks, web UI when installed. `serve --setup`: only the web page, for the page "Settings" (FR-815) |
| `run-once [--issue KEY] [--dry-run] [--list-due [--json]] [--fresh-work-dir]` | One pass, then exit |
| `check` | Poll at once |
| `start <file \| key>`, `review <pr-url>` | Start a story or a review request |
| `resume <key> [--issue KEY]`, `cancel <key> [--issue KEY]` | Person actions |
| `cleanup [<key>]`, `cleanup unpack <key>` | FR-816 |
| `knowledge refresh <repo>`, `knowledge show [<repo>]`, `knowledge clear <repo>` | FR-510 |
| `best-practices status`, `best-practices update <tech> [--version <line>] \| --all` | FR-510 |
| `lead status` | AC-707.3 |
| `config show`, `config schema` | FR-206 |
| `plugin add <tarball \| name@version>`, `plugin list` | FR-211, FR-212 |
| `doctor`, `health` | FR-212, AC-807.2 |
| `<module id> <command>` | A command of a module (AC-801.3) |

### 3.2 Working directory layout

```
<workDir>/
  .lock  .lock.takeover  heartbeat
  kill-switch.json  breakers.json  lead-status.json
  requests/  requests/done/  requests/failed/
  git-state/                           saved git settings while code runs in a checkout (AC-606.10)
  push/<SUB-TASK KEY>.git              bare repository of one push, removed after it (AC-606.9)
  logs/process.jsonl  logs/railhand.log
  skills/skills.json  skills/<name>/SKILL.md
  modules/<module id>/                 private data of a module (ModuleContext.dataDir)
  repos/<repository>/repository.md
  repos/<repository>/knowledge/...     see knowledge
  stories/<KEY>/story.md  requirements.md  decisions.md  spec/index.md  spec/NN-<slug>.md
  stories/<KEY>/logs/run-log.jsonl  logs/agents/<unit id>/
  stories/<KEY>/<SUB-TASK KEY>/subtask.md  plan.md  tasks.json  logs/agents/
  stories/<KEY>/story-archive[-N].tar.br  files of a finished story (FR-816)
  unpacked/<KEY>/                      written by cleanup unpack (AC-816.11)
  checkouts/<SUB-TASK KEY>/            only when repositories.roots is empty, else <first root>/railhand-checkouts/<SUB-TASK KEY>/ (AC-803.7)
  checkouts/<STORY KEY>-pr/            review request, in the same clone root (AC-803.7)
  checkouts/.clones/<cloneKey>/        shallow related-repository cache (AC-808.3)
  checkouts/.related/<KEY>/            clones of the repository links of one story (AC-808.15)
  checkouts/.knowledge/<cloneKey>/     full clone of the default branch for the knowledge step (AC-501.3)
```

Short names keep Windows paths short. Default `workDir` is `~/.railhand/work`.

### 3.3 File layout

| File | Content |
|---|---|
| `src/cli/main.ts`, `src/cli/commands.ts` | FR-801 |
| `src/work/lock.ts`, `src/work/requests.ts`, `src/work/layout.ts`, `src/work/retention.ts` | FR-802, FR-803, FR-810 |
| `src/work/checkouts.ts` | AC-803.2, AC-803.3, AC-803.7 |
| `src/engine/repo-resolve.ts` | FR-814 |
| `src/platform/exec.ts`, `src/platform/kill-tree.ts`, `src/platform/files.ts`, `src/platform/paths.ts` | FR-805, FR-806 |
| `src/log/logger.ts`, `src/log/mask.ts`, `src/log/run-log.ts` | FR-804 |
| `src/serve/loop.ts`, `src/serve/health.ts`, `src/serve/run-once.ts` | FR-807, FR-809 |
| `src/repos/locator.ts`, `src/repos/clones.ts` | FR-808 |
| `src/engine/orchestrator.ts`, `src/engine/observe.ts`, `src/engine/tick.ts` | FR-811 |
| `src/platform/module-context.ts` | FR-812 |
| `src/engine/control.ts` | FR-813 |
| `src/serve/setup.ts` (new, T-48), `src/cli/run-commands.ts` and `src/cli/options.ts` (added lines) | FR-815. `runSetup(deps: SetupDeps): Promise<number>` waits for a stop signal and has no tick. `ControlOptions.setupMode` turns on the refusals of AC-815.4 |
| `src/work/tar.ts`, `src/work/story-scan.ts`, `src/work/story-archive.ts`, `src/work/story-unpack.ts`, `src/work/cleanup.ts`, `src/cli/cleanup-command.ts` (new, T-84) | FR-816 |

### 3.4 Test seams

| Unit | Signature | Test doubles |
|---|---|---|
| Lock | `acquireLock(workDir, pid, clock, isAlive?, hooks?): Promise<Lock \| { heldBy: number }>` | temp folder, fake `isAlive` |
| Requests | `writeRequest(workDir, req)`, `drainRequests(workDir, handle, clock, masker?)` | temp folder |
| Exec | `exec(cmd, args, opts): Promise<ExecResult>` | real processes: `node -e` scripts in temp folders |
| Mask | `mask(text: string, secrets: string[]): string` | none |
| Locator | `new RepositoryLocator(options: LocatorOptions)` | temp git repositories, fake code host |
| Cleanup | `cleanStoryFolder(dir, options)`, `createStoryCleanup(deps)` | temp folders, fixed clock |

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-357 | AC-501.3, AC-803.7, AC-808.3 | `repositories.roots` set and then empty | path helpers, the knowledge step and the locator | with a root, the part checkout, the shallow related clone and the knowledge source clone are all under `<first root>/railhand-checkouts/`, with no clone in `<workDir>/clones/` or `<workDir>/repos/<repository>/source/`. With empty roots the same three are under `<workDir>/checkouts/` |
| TC-358 | AC-808.7 | a story with a knowledge source clone and a locator that rejects all calls | `buildUnitInput` for `write-spec` | `repositories.md` names the knowledge source clone as the target folder and the locator is not called |
| TC-360 | AC-803.9 | a bot thread that needs a fix, then the checks pass and the bot review is done. A merged pull request and a cancelled story | decide | the checkout stays during the comment fix and goes before the action that saves `HUMAN_REVIEW`, `DONE` or `CANCELLED` |
| TC-801 | AC-801.1, AC-801.2 | unknown command `railhand foo`, `--help`, `--dry-run` on a command other than `run-once` (also a module command), a command with the wrong number of words, and SIGINT during `plugin add`, `doctor` (a tool call and a module `check()`) and a runtime command | CLI | exit 2 with usage, help lists all commands of 3.1. Exit 2 and a message for `--dry-run` and for the wrong number of words. SIGINT gives exit 130, stops the running tool and removes the handlers |
| TC-802 | AC-801.3 | a module with command `check-workflow`, and a config where `modules.allowed` does not list it | `--help`, then the command | line `atlassian check-workflow`. The command does not run when `modules.allowed` excludes the module |
| TC-803 | AC-802.1 | a lock held by the live test process | second start | exit 1, message with the PID |
| TC-804 | AC-802.2 | a lock with a dead PID, and a lock with the own PID that this process did not take | start | the lock is replaced, process crash recorded |
| TC-805 | AC-802.3 | lock held | `railhand resume TASK-0001` | request file written, exit 0, no state change |
| TC-806 | AC-802.4 | lock held | `lead status` | runs, lock untouched |
| TC-807 | AC-802.5 | two request files, one invalid | tick | valid file in `done/` with result, invalid in `failed/` with reason, name order kept |
| TC-808 | AC-802.6 | two parallel refreshes of one repository | knowledge service | second waits for the first |
| TC-809 | AC-803.2 | a local source folder with remote URL `R` | `createCheckout` | full clone, `origin` is `R` |
| TC-810 | AC-803.3 | checkout with an unpushed commit | part reaches `HUMAN_REVIEW` | folder kept, warning logged |
| TC-811 | AC-803.4 | story folder deleted, tracker has the record | tick | folder rebuilt, run log starts with `rebuilt` |
| TC-812 | AC-803.5, AC-803.1, AC-803.6 | `team-a/common-lib` is located first, then `team-b/common-lib` | locator | folders `common-lib` and `team-b--common-lib`, `repository.md` has `[[` links. A restart keeps both names |
| TC-813 | AC-804.1, AC-804.3, AC-804.4 | an external write of the executor, and a log line with a secret | run log | one JSON line with `time`, `user`, `tool`, `target`, `action`, `storyKey` and `result`, secrets masked, lines in call order |
| TC-814 | AC-804.2, AC-804.3 | text with a secret value, `ghp_abc123`, `Bearer xyz`, `jdoe@example.com` | `mask` | `***`, `***`, `Bearer ***`, `j***@example.com` |
| TC-815 | AC-805.1, AC-805.2 | on Windows CI: `npm.cmd --version` and an argument with `&` and spaces | `exec` | runs, argument reaches the script unchanged |
| TC-816 | AC-805.3, AC-805.4 | a parent script that starts a child that sleeps, timeout 1 s (all three systems) | `exec` | both processes stopped within 5 s |
| TC-817 | AC-806.1 | fake `rename` fails twice with `EBUSY` on `win32` | `atomicWrite` | success on the third try |
| TC-818 | AC-806.2, AC-806.3 | CRLF input with a BOM, `~/x/y` on `win32` | `readText`, `expandPath` | text with LF and no BOM, `C:\Users\j\x\y` |
| TC-819 | AC-807.1 | `SPEC_REVIEW` story and a `PLANNING` story | poll | only the first gets a review poll |
| TC-820 | AC-807.2 | heartbeat 4 minutes old, poll 60 s | `health` | exit 0. At 6 minutes: exit 1 |
| TC-821 | AC-807.3 | `SIGTERM` during a fake agent run | serve | run stopped, state saved, lock removed, exit within 25 s |
| TC-822 | AC-808.1, AC-808.2 | related repository in `roots`, on a feature branch with a change that is not committed. Also a clone of the related repository in the managed clone root, and a pull or fetch that fails on the default branch | locator | on the feature branch no fetch and no change, the working tree is read. The managed clone is never used as the repository of the user. A failed pull reads the last fetched `origin` with a warning |
| TC-823 | AC-808.3 | not found locally, catalog has `public:org/lib` | locator | shallow clone in `<clone root>/.clones/public--org--lib` |
| TC-824 | AC-808.4 | clones of 3000, 2500 and 100 MB (fake sizes), limit 5000 | cleanup | the least recently used is deleted first until under 5000 |
| TC-825 | AC-808.5 | 12 search requests in one minute | locator | the 11th waits until the minute ends (fake clock) |
| TC-389 | AC-808.8 | a description with repository links, a link to an issue, a `Related repositories:` line and a list under that heading | `storyDeclarations` | the folders and repositories of the line, the list and the links. A link to an issue and a path outside the label are not taken |
| TC-390 | AC-808.12 | a story names the folder of a repository on a feature branch with a change that is not committed | resolve | the repository is used, no branch, ref, file or `FETCH_HEAD` changes |
| TC-391 | AC-808.9 | modes `service` and `github-actions`, a story names a folder | resolve | no folder is opened and a note says why |
| TC-392 | AC-808.10, AC-808.11 | the file system root, the home folder, a folder above it, a relative path, a network path, a missing folder, a folder in `workDir` (also by a link), a folder without a repository, a linked sub folder | resolve | none is opened and each note names the reason. The linked sub folder is not listed |
| TC-393 | AC-808.11, AC-808.13, AC-808.17 | a story names a folder with repositories, the requirements name one of them | resolve and `relatedContext` | the named one is found by folder name or `origin` and gets its README and file list, the others are listed |
| TC-394 | AC-808.15 | a story has the link of a repository that has a symbolic link, and the link of the target repository | resolve | a shallow clone in `.related/<KEY>/`, the link is a text file, a push fails, the target is not cloned |
| TC-395 | AC-808.15 | a clone of a story with a changed file and a new file | resolve again | both changes are gone |
| TC-396 | AC-808.16 | a story with clones gets `BLOCKED`, `CANCELLED` or `DONE` | `set-state` | the clones stay for `BLOCKED` and are deleted for the other two. The clones of another story stay |
| TC-476 | AC-808.17, AC-808.18 | a story names a local repository and a link | `relatedContext` for each prompt | the units of AC-808.17 get the lines and files, the review units and `write-pr-description` get none |
| TC-477 | AC-808.15 | a link of an unknown host and a link of a repository that does not exist | resolve | two notes, no error, and no token is asked for |
| TC-478 | AC-808.19 | an agent run writes a file in a related repository of the user | `run-unit` | one event `related-repository-changed`, the file stays. A run without a change gives no event |
| TC-555 | AC-808.2 | a repository in `roots` without a remote, and one with a detached `HEAD` | locator | the working tree is read with no fetch |
| TC-556 | AC-808.1 | empty `roots`, the related repository is next to the target repository | locator | not found |
| TC-557 | AC-808.14 | six folders and six links | resolve | five of each are used and the sixth is named in a note |
| TC-558 | AC-808.17 | the description has no repository any more after the spec | `write-plan` | the unit still gets the saved repositories |
| TC-826 | AC-809.1 | an inbox file and two stories with due units | `run-once` | the start accepted, both stories run, state saved, exit 0 |
| TC-827 | AC-809.2, AC-809.3 | mode `github-actions`, `--fresh-work-dir` | `run-once` | `::notice::` lines, temp folder deleted at the end |
| TC-828 | AC-810.1 | a story ended 91 days ago | retention | its folder deleted, a story ended 89 days ago kept |
| TC-829 | AC-811.1 to AC-811.3 | `createOrchestrator` with core-testkit fakes, a story with an open PR and one without, one request file | one tick | request handled, `observe` called once per story, code host read only for the open PR, actions of `decide` and `decideLead` executed in one pass |
| TC-831 | AC-809.4 | two tracked stories with due units, `TASK-0002` of priority 1 | `run-once --list-due --json` | prints `["TASK-0002","TASK-0001"]`, no file changed |
| TC-832 | AC-812.1, AC-812.2 | fake HTTP server answers 503, 503, 200, a second route answers 429 with `Retry-After: 2` four times, and a third route answers 403 with `x-ratelimit-remaining: 0` and `Retry-After: 600` | `ctx.http.json` | first call succeeds after 2 retries (waits 1 s and 2 s on the fixed clock), second throws `transient` after 3 retries of 2 s, third throws `transient` after one request without a wait, with `retryAfterMs` 600000. `dataDir` exists |
| TC-833 | AC-812.3 | `tokenEnv: X` with `X=abc`, and a `*Keychain` key on `win32` | `secrets.get`, start | `abc`. Start fails with the message of AC-812.3 |
| TC-834 | AC-813.1, AC-813.2 | `serve` with a fake `WebUi`, then `act('TASK-0001', 'cancel', user)` | control API | `start` called once with the control API, the cancel handled at the next tick, audit event with the user |
| TC-835 | AC-814.1 to AC-814.3 | catalog `{api: github:yourcompany/api}`, one code host `github` with the web URL `https://github.yourcompany.example`, and start requests with `repository` set to `https://github.yourcompany.example/yourcompany/api.git`, `github:yourcompany/api`, `api` and `https://other.example/yourcompany/api` | accept start, then the knowledge step for the last one | the first three records have `github:yourcompany/api`. The fourth keeps its text, and the knowledge error names it and the three forms |
| TC-836 | AC-803.2, AC-803.7 | `repositories.roots` with one folder, and two stories (`TASK-0001`, `TASK-0002`) that change the same repository at the same time | `create-checkout` for both parts | folders `<root>/railhand-checkouts/TASK-0001-01` and `<root>/railhand-checkouts/TASK-0002-01`, each a full clone on its own branch with the real `origin`. Removing one leaves the other. With empty `roots` the folder is `<workDir>/checkouts/TASK-0001-01` |
| TC-837 | AC-803.8 | `repositories.roots` set with the tracker `markdown`, then another tracker, then empty `roots`, and a tracker that is down | `create-checkout` twice for one part | one message with the marker `railhand:TASK-0001-01:checkout` that holds the folder, the branch and the repository, and no second call. With another tracker or empty `roots` no message. A tracker that is down does not fail the checkout, and the next call posts the message |
| TC-838 | AC-803.2 | `repositories.roots` holds a copy of the target repository that is one commit behind `origin` | the knowledge step and `create-checkout` | both use the clone URL of the code host, and the checkout has the newest commit |
| TC-839 | AC-803.10 | a review request with a clean checkout, then `resume` | `create-review`, then a second review | the checkout `<KEY>-pr` is gone after the first review, and the second review clones again |
| TC-840 | AC-813.3 | three stories with a record `blocked` each: one `BLOCKED`, one with a `BLOCKED` part, one `IMPLEMENTING` | `listFailures` with `open: true`, `listStories` | the first two records are open and count in `openFailures`, the third is not open |
| TC-841 | AC-815.1 | a test module whose `check()` returns `ok: false` with "status Code Review not found", then a test module whose block fails its `configSchema`, then one whose `create` throws | `serve --setup` with a fake `WebUi` | the first starts, prints `warning: Module <id>: status Code Review not found`, and `status()` has the failed check. The second and the third exit with code 2 |
| TC-842 | AC-815.2 | a config without a `web` block, and `run-once --setup` | the command | exit code 2 with the text of AC-815.2, and exit code 2 with the usage line |
| TC-843 | AC-815.3 | `serve --setup` with a fake tracker that counts calls, a request file in `requests/`, and a `fixedClock` | advance the clock by 3 poll intervals, then send `SIGTERM` | 0 tracker calls, the request file is still in `requests/`, no file in `logs/agents/`, the start line of AC-815.3, the fake `WebUi` is started and stopped, the exit code is the one that `serve` gives after `SIGTERM`, and the lock file is gone |
| TC-844 | AC-815.4 | the control API with `setupMode: true` and one story | `addIssue`, `act`, `setKillSwitch`, `listStories`, `status` | the three changes are refused with the text of AC-815.4 and 3 audit events with `failed`, `listStories` gives the story, `status().setupMode` is true |
| TC-845 | AC-811.4, AC-809.5 | `findStarts` rejects, a story with a due unit, a start request of `start <key>`, then a second tick with a good `findStarts`, and `run-once` | tick and `run-once` | the story is observed, the start request is handled, `TickReport.pollError` has the message and the last poll is `ok: false`, the next tick has no error and `ok: true`, `run-once` runs the unit, prints the error and exits with 1 |
| TC-381 | AC-809.1 | a story whose state cannot be loaded and one with a due unit, a `transient` error, an issue that cannot be read, `--issue` of another story, and a broken `state.json` with the `markdown` tracker | `run-once` | the other story runs, the error output names the story, exit 1. The `transient` error, the issue that cannot be read and `--issue` of the other story give exit 0 |
| TC-846 | AC-812.4 | a context with `PATH`, `HOME`, `GITHUB_TOKEN`, `ANTHROPIC_API_KEY` and `OTHER` in its environment, a program that prints its variable names, and a script with the first line `#!/usr/bin/env node` | `ctx.exec` without `env`, and with `env: { ONLY_THIS }` | without `env` the program sees `PATH` and `HOME` and none of the secret or other names, and the script runs. With `env` it sees `ONLY_THIS` and no `HOME` |
| TC-847 | AC-813.3 | a `DONE` story and a `CANCELLED` story with records `retrying`, `waiting` and `blocked`, and an active story with one record | `listFailures` with and without `open: true`, `listStories` | only the record of the active story is open and counted, and all records are in the list without `open` |
| TC-848 | AC-813.3 | a story and two parts that were blocked, then resumed, then the story and one part blocked again, with a fake clock that moves between the steps | `listFailures` with `open: true`, `listStories` | after the resume no record is open. After the second block only the records of the second block are open and counted |
| TC-849 | AC-816.3 | a path longer than 100 bytes, a non-ASCII name, an empty file, a 1 MB file | write and read the archive | equal paths and bytes, equal times to the second |
| TC-850 | AC-816.1 to AC-816.3, AC-816.7 | a `DONE` story with run folders of the story and of a part | cleanup | no `agent.log` and no `pi-agent/`, `story.md` and the run log unchanged except one `cleanup` event, one archive with all other files |
| TC-851 | AC-816.1 | stories `IMPLEMENTING` and `BLOCKED`, `DONE` 1 day ago with `afterDays: 7`, `DONE` with a running unit, a folder without a record, `enabled: false` | automatic cleanup | no file changes |
| TC-852 | AC-816.4 | a file that cannot be read, a wrong SHA-256 after decompression, an aborted signal | cleanup | files of the archive stay, no temp file |
| TC-853 | AC-816.5 | a second run, files left after a crash that came after the rename, one new file | cleanup | no duplicate, equal files deleted, `story-archive-2.tar.br` holds only the new file |
| TC-854 | AC-816.6 | a link (a junction on Windows) in a run folder to a folder outside | cleanup | the link is gone, the target is unchanged |
| TC-855 | AC-816.8 | 7 finished stories where the first one fails, a fixed clock, `serve`, `run-once`, a dry run | runs | the first run tries 5, the second run tries the other 2, the failed one is tried again only after 24 hours, the dry run changes nothing |
| TC-856 | AC-816.9 | a folder `knowledge-demo` | cleanup | log deleted, other files archived |
| TC-857 | AC-816.10, AC-802.3 | `cleanup`, `cleanup TASK-0001`, `cleanup` of an `IMPLEMENTING` story, a held lock | command | cleaned, exit 2, request file |
| TC-858 | AC-816.11 | the archive of TC-850, an archive with `../x`, an existing target | `cleanup unpack` | equal bytes, refused, refused |
| TC-859 | AC-810.1 | a story ended 91 days ago with an unpacked folder | retention | both deleted |
| TC-860 | AC-806.5 | a file `story.md` in the home folder, a running `serve` | `start ~/story.md` | the request holds the full path of the file |
| TC-861 | AC-806.5, AC-813.1 | a file `story.md` in the home folder | `addIssue("~/story.md")` | the story file is saved |
| TC-862 | AC-N03.4 | the source files of the packages, the scripts and the e2e harness | search for a text that starts `/tmp` | no file has one |
| TC-863 | AC-806.5, AC-1102.4 | a story file in the home folder | `markdown start ~/home-story.md` | the file is copied to the inbox |
| TC-864 | AC-803.11 | a developer with `core.autocrlf=true` | a part checkout and a knowledge source clone | the files keep LF, and both settings are in the config of the clone |
| TC-865 | AC-808.7 | a story that passed the knowledge step and has no source clone | a plan unit and a story unit, then a second unit | the clone is synced first, the plan unit runs in it and `repositories.md` names it. A clone that exists is not synced |
| TC-867 | AC-803.7 | a folder of a sub-task with a checkout of another repository, of another branch or with a detached head, a checkout in an open rebase, and a detached review checkout | `createCheckout` and `releaseCheckout` | the wrong checkouts give a `permanent` error with the folder and stay as they are. The open rebase and the review checkout are used again. A checkout on another branch is not removed |
| TC-868 | AC-804.5 | a failed command of Gates 2 to 4 and of `commands.install` that prints a secret, a failed CI check whose log has one, and a module that cuts an error text with one | gate run, observe, module outcome | no part of the secret in the log excerpt or the message, `***` in its place |
| TC-883 | AC-804.8 | a token, a registered secret and an email address in the title, the description, a warning, an open bot comment and a pull request comment, and a registered value that is also a part of a hidden key | `open-or-update-pr` for a new and an existing pull request, `post-pr-comment` | the code host gets only masked values, the links and the hidden key stay |
| TC-1233 | AC-804.8 | a registered secret with an `@` in the rule, the text and the fix of two findings | a review request runs to `REVIEWED` | the inline comment and the review body show `***` for the secret, and the hidden keys of the findings stay |
| TC-1234 | AC-804.2, AC-313.6 | a list of email addresses to keep that also holds a registered secret | `mask`, and the reader of the addresses of a text | only a listed address that is not a secret stays, and the addresses are read in lower case |
| TC-1235 | AC-804.8 | the composed engine, a registered secret, and a thread where a person wrote an email address | `reply-thread` with both values | the secret is `***` and the address stays |
| TC-1229 | AC-812.49 | a 403 with a long text that has a secret, and a 404 | `ctx.http.text` of the core and of `testModuleContext` | the error of the 403 has 500 masked characters of the text, and the error of the 404 has no details |
| TC-875 | AC-802.3 | a `BLOCKED` story and a second story with a ready unit, then a sub-task key as `--issue` | `resume <key> --issue <key>` and `cancel <key> --issue <key>` | only the named story changes, and the sub-task key gives exit 2, names the story and changes nothing |
| TC-876 | AC-801.4 | a distribution folder with its own `version`, no distribution folder, a config file that does not exist, and `--version` or `-v` after a command | `main`, `bin.js`, `--help` | the version of the distribution, else the one of `core-engine`, exit 0 and no config error. After a command the word is refused with exit 2. `--help` names `--version` |
| TC-877 | AC-801.2 | work that fails after `SIGINT` or `SIGTERM`, work that fails without a signal, and `doctor` with a local model server that never answers | the signal during the work and during the probe | exit code 130 or 1 and no error line, without a signal the error stays an error |
| TC-878 | AC-801.2 | `check` with a local model server that never answers | `SIGINT` or `SIGTERM` during the probe | exit code 130 or 1, the lock file is gone, no tick ran and the handlers are removed |
| TC-879 | AC-801.2 | `roles.developer.skills` with a skill that does not exist | `run-once` | exit code 2 and the message names the skill |
| TC-880 | AC-802.5 | `BLOCKED` stories and the requests `cancel`, `cleanup` and `start <key>` of other stories and `resume` of `TASK-0001` | `run-once --issue TASK-0001`, then `run-once` | the first handles only `resume TASK-0001` and keeps the other files in `requests/`, the second handles them: `cancel` cancels and `start` creates the story |
| TC-881 | AC-805.6 | a program that writes more than the output limit, and a program that leaves a child in its process group | `exec` | a `permanent` error, and the child is stopped when the program ends |
| TC-882 | AC-805.7 | the arguments of the network commands of `git` and of other commands, also after `-C` and `-c` | the default time limit | 10 minutes and 1 minute |
| TC-2315 | AC-814.2 | catalog `{railhand: "public:railhand/railhand"}`, one code host `public` with the web URL `https://github.com`, and the values `public:railhand/railhand`, `railhand`, `https://github.com/railhand/railhand`, `railhand/railhand`, an unknown value, an ambiguous short form, a catalog value that is not `host:owner/name` and `github:../x`, and SSH URLs, unknown host IDs and unsafe owner or name characters | `repositoryNormalizer` and `repositoryResolver` | the four valid values give `public:railhand/railhand`. The unknown, ambiguous and invalid values give `undefined`, and the start keeps the original text for AC-814.3 |
| TC-473 | AC-804.6 | `agent.buildCredentials` with an npm style and a Gradle style name and one name without a value | engine start, then mask a text | both values are `***`, other text stays |
| TC-474 | AC-804.6 | `win32` and a variable whose name has another case | engine start | the value is masked |
| TC-475 | AC-804.6, AC-804.3 | a run log event that holds the value of a build credential | append | the file has `***` |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-801 | TC-801, TC-802, TC-876 to TC-879 | T-11 |
| FR-802 | TC-803, TC-805 to TC-807, TC-880 (T-04), TC-804 (T-10), TC-808 (T-09), TC-875 | T-04, T-09, T-10 |
| FR-803 | TC-809 to TC-811 (T-04), TC-812, TC-836 to TC-839 (T-11), TC-867 (T-04, T-11), TC-864 (T-86), TC-357, TC-360 (T-78) | T-04, T-11, T-78, T-86 |
| FR-804 | TC-473 to TC-475, TC-610, TC-813, TC-814, TC-868, TC-883, TC-1233 to TC-1235 | T-04 |
| FR-805 | TC-815, TC-816, TC-881, TC-882 | T-04 |
| FR-806 | TC-817, TC-818 (T-04), TC-860 to TC-863 (T-86) | T-04, T-86 |
| FR-807 | TC-819 to TC-821 | T-11 |
| FR-808 | TC-822 to TC-825, TC-865 (T-11), TC-358 (T-78) | T-11, T-78 |
| FR-809 | TC-381 (T-11), TC-826 (T-11), TC-827, TC-831 (T-32), TC-845 | T-11, T-32 |
| FR-810 | TC-828 | T-11 |
| FR-811 | TC-829, TC-845 | T-11 |
| FR-812 | TC-832, TC-833, TC-846, TC-1229 | T-04 |
| FR-813 | TC-834, TC-840 (T-38), TC-847, TC-848 (T-83) | T-38, T-83 |
| FR-814 | TC-835 (T-11), TC-2315 (T-79) | T-11, T-79 |
| FR-815 | TC-841 to TC-844 | T-48 |
| FR-816 | TC-849 to TC-859 | T-84 |
