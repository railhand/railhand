# Platform

This page explains the base services of the engine: the work folder, the lock, the request files, the logs, the serve loop, the search for related repositories and the `console` notifier. After it, you know where the engine keeps its files and how a command reaches a running process.

The folders are `src/platform/`, `src/work/`, `src/log/`, `src/serve/`, `src/cli/`, `src/repos/` and `src/notify/`. The code runs on macOS, Linux and Windows.

## The work folder

All state of a process lives in `workDir`. The default is `~/.railhand/work`. `workPaths(workDir)` in `work/layout.ts` is the one place that builds its paths.

```text
<workDir>/
  .lock  heartbeat
  requests/  requests/done/  requests/failed/
  git-state/                       saved git settings while code runs in a checkout
  push/<SUB-TASK KEY>.git          bare repository of one push, removed after it
  logs/process.jsonl  logs/railhand.log
  skills/  modules/<module id>/
  repos/<repository>/repository.md  knowledge/
  stories/<KEY>/story.md  requirements.md  decisions.md  spec/  outcomes/  logs/run-log.jsonl
  stories/<KEY>/<SUB-TASK KEY>/subtask.md  plan.md  tasks.json  delivery.json
  checkouts/<SUB-TASK KEY>/        or <first root>/railhand-checkouts/<SUB-TASK KEY>/
  checkouts/.clones/<cloneKey>/    shallow related-repository cache
  checkouts/.related/<KEY>/        clones of the repository links of one story
  checkouts/.knowledge/<cloneKey>/    full clone for the knowledge step
```

Short names keep Windows paths short. A name that becomes a folder name (story key, sub-task key, module ID, repository name) must pass `safeSegment`. It refuses a separator, `..`, a leading dot and a space, so a name can never leave the work folder.

A checkout is always a new full clone from the clone URL of the code host. All orchestrator clones live in one managed root. With `repositories.roots` set it is `railhand-checkouts/` inside the first root. Otherwise it is `<workDir>/checkouts/`. The root holds the part and review checkouts, the related cache in `.clones/` and the knowledge source clone in `.knowledge/`. A checkout is removed only when its work is clean and pushed. A part keeps its checkout through comment fixes, check fixes and rebases. The `remove-checkout` action comes before the state action that ends the part, so a retry cannot leave it behind.

## Processes and files

- `exec` (`platform/exec.ts`) starts a program with `spawn`, an argument list, `shell: false` and an explicit `env`. It never copies `process.env`. It finds the program on `PATH` and uses `PATHEXT` on Windows. A `.cmd` file runs through `cmd.exe` with escaped arguments.
- `killTree` (`platform/kill-tree.ts`) stops a process group on macOS and Linux and runs `taskkill /T /F` on Windows. It refuses a process ID below 2.
- `exec` supports a time limit, an `AbortSignal` and a stall time. Each of them calls `killTree`.
- `atomicWrite` (`platform/files.ts`) writes a temp file in the same folder, flushes it and renames it. On Windows it retries the rename on `EPERM` and `EBUSY`.
- `runGit` and `safeGit` run `git`. Use `safeGit` for any checkout that an agent could write. See [Agent runs](agent-runs.md).

Logic never calls the system clock. It gets a `Clock`, and tests use a fixed clock.

## Lock and requests

Only one process may run `serve` or `run-once` for a work folder. The file `<workDir>/.lock` holds the process ID, the start time and the heartbeat time. The engine creates it complete with a hard link, so only one start wins and no reader sees an empty file. A lock of a process that no longer runs is replaced, and the engine records a process crash. This is also true for a lock with the PID of the new process that an earlier process left, as after a crash in a container.

While a process holds the lock, other commands cannot change files. A command that changes state writes a request file instead.

Figure: how a command reaches a running process.

```mermaid
flowchart TB
  C[a CLI command]:::person --> K{which class}:::core
  K -->|read only| R[run at once without the lock]:::done
  K -->|serve or run-once| L[take the lock itself]:::core
  K -->|queued| H{does a live process hold the lock}:::core
  H -->|yes| Q[write a file in requests/ and exit 0]:::data
  H -->|no| T[take the lock, act, release]:::core
  Q --> S[serve reads the file at the next tick]:::core
  S --> D[move it to requests/done or requests/failed]:::data
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: purple is a person, blue is the core, yellow is a file and teal is a command that needs no lock.

`dispatchCommand` in `work/requests.ts` holds these rules for the CLI. `classifyCommand` sorts the commands:

- Queued commands are `check`, `start`, `review`, `resume`, `cancel`, `cleanup`, `knowledge refresh` and `knowledge clear`.
- Read-only commands never take the lock. They are `lead status`, `knowledge show`, `config show`, `config schema`, `best-practices status`, `plugin list`, `doctor` and `health`.

A request file is named `<UTC time>-<8 hex>.json` without colons, so it is valid on Windows. `serve` wakes a tick on a change in `requests/` and also reads the folder at each tick. A file event can be lost, so the watch also reads the folder every second for a new file. It handles each file once, in name order. A file that is already in `done/` is only removed, so a crash never runs a request twice.

A pass with `--issue` handles one story only. It leaves a `start <key>`, `resume`, `cancel` or `cleanup <key>` request of another story in `requests/`. A signal and a start request live only in memory, so this pass would lose them.

## Logs and masking

The logger (`log/logger.ts`) writes JSON lines with `time`, `level`, `msg` and context fields. It appends each file line synchronously, so a crash cannot lose a line.

The `Masker` (`log/mask.ts`) replaces secrets with `***`. It knows the values that were read through `secrets.get`, the common token formats and e-mail addresses. A value shorter than 4 characters is not masked. Every log line, failure text, notification and control API answer passes through it. The same is true for each text that goes to the code host: the title and the body of a pull request, replies, comments and reviews. A reply keeps an e-mail address that a person wrote in the same thread.

The run log (`log/run-log.ts`) is one JSON line for each event of a story, in `stories/<KEY>/logs/run-log.jsonl`. Each external write is one event with the user, the tool, the target, the action and the result. Failures that belong to no story go to `logs/process.jsonl`.

## The module context

`createModuleContext` (`platform/module-context.ts`) gives each module its `ModuleContext`:

- a logger that masks, with the field `module`
- a `dataDir` at `<workDir>/modules/<id>/`
- `ctx.http`, which uses `fetch` with a 30 second limit and retries a `transient` error up to 3 times. A wait of more than 60 seconds is not waited for in the call. The error goes up at once with the full `retryAfterMs`, so the Team Lead can wait
- `ctx.secrets.get`, which reads an environment variable, or the keychain for a `keychain:` name on macOS and Linux
- `isOrchError`, `error` and `fs.writeFileAtomic`
- `mask`, so a module can hide secrets in a text before it cuts it

## Serve, run-once and polling

`runServe` in `serve/loop.ts` is the loop of the command `serve`. After each poll it runs a tick, writes the heartbeat to the lock and to `<workDir>/heartbeat`, and once a day runs the retention job. The tracker interval is `markdown.pollSeconds` (60 by default) or the Jira interval. The code host is read only for open pull requests, and the spec review only for stories in `SPEC_REVIEW`.

The command `health` exits with 0 when the heartbeat is younger than three poll intervals, with at least 5 minutes. On `SIGTERM` or `SIGINT`, `serve` stops the running units, saves the state, releases the lock and exits within 25 seconds.

`runOnce` in `serve/run-once.ts` runs ticks until no work is due. With `--list-due` it only prints the keys that have due work and never takes the lock. With `--fresh-work-dir` it uses a new temp folder as `workDir` and deletes it at the end. `serve --setup` starts only the web page, with no tick (`serve/setup.ts`).

## Related repositories

`RepositoryLocator` (`repos/locator.ts`) finds repositories that a story only reads. The target repository is always cloned, so the locator is for related repositories. The target folder in `repositories.md` is the knowledge source clone. The locator is never used for the target repository.

1. In the mode `local`, it looks in each folder of `repositories.roots`. It matches by folder name and by the URL of `origin`. A folder inside the managed clone root is not searched, and the parent folder of the target repository is not searched.
2. A local repository that is not on the default branch is used as it is: no fetch, no pull, no switch. On a clean default branch it gets `git pull --ff-only` when `repositories.pullDefaultBranch` is true. In all other cases on the default branch the engine runs `git fetch` and reads files with `git show origin/<default>:<path>`.
3. When the repository is not found, or the mode is `github-actions` or `service`, it uses `repositories.catalog` and the code search of the code hosts. Then it makes a shallow clone in `<clone root>/.clones/`.
4. `SearchLimiter` allows at most 10 code search calls per minute for each code host. `Clones` keeps at most `repositories.cacheMaxMb` and deletes the least recently used clone first.
5. `RepoNames` gives each repository a folder name. When two repositories have the same name, the second gets the owner as prefix, for example `team-b--common-lib`.

`readFile` of the locator refuses a link, a special file and a path outside the repository.

### Repositories that a story names

`StoryRepositories` (`repos/story-repositories.ts`) handles the description of a story. `repos/story-text.ts` finds the repository links and the values of `Related repositories:`. `repos/local-folders.ts` checks each local folder with its real path. A link is cloned into `.related/<story key>/`. The clone URL and the token come from its code host. The clone has `core.symlinks=false` and a push URL that names no repository. `set-state` deletes this folder when the story gets `DONE` or `CANCELLED`.

`actions/related-repositories.ts` builds `repositories.md` and the `related/<name>/` files. The spec, plan and implementation units get them. The units of the story save the declarations in `story-repositories.json`, and the units of the parts read this file. The file `actions/related-watch.ts` reports a folder of the user that is different after an agent run.

The folders are never the working folder of an agent and never a folder of `--add-dir`, so no settings, hooks or skills of them are loaded.

## The `console` notifier

`console` is always on and is not listed in `modules.notifiers`. `createConsoleNotifier` (`notify/console.ts`) behaves by mode:

- `local` writes a three-line block to stdout. On a terminal it also sends a bell, and an OSC 9 message for iTerm, WezTerm and Ghostty. The key `notify.console.terminalSignals` turns the signals off.
- `github-actions` writes one `::notice` line that is escaped for the workflow command syntax.
- `service` writes no text and no signal.

In every mode it writes one `info` log line `ACTION NEEDED` with the kind, the story, the title, the action and the place. Control characters in the text become spaces, so a notification cannot send its own terminal sequences.

`createNotifyDispatcher` (`notify/dispatch.ts`) calls `console` first, then the other notifiers in config order, one after the other. A notifier that fails gives a warning, and the others still run.

## Where to change

- To add a file or folder to the work folder, add it to `workPaths` and to `ensureWorkDir`.
- To add a command, add one line to `COMMANDS` in `cli/commands.ts` and put the command in a class in `classifyCommand`.
- A new program call must use `exec` with an argument list. Never use a shell.
- A new write of a file must use `atomicWrite`.

## Next steps

- [Overview of the engine](overview.md)
- [CLI reference](../guide/cli-reference.md)
- [Run modes](../guide/run-modes.md)
