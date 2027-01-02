# CLI reference

Use this page to find a `railhand` command, its options, one example and the exit code that it gives.

Run `railhand --help` to print the same list from the installed version. If a command here does not match the output of `--help`, the output is right. Please report the page.

## Global options

You can put these options before or after the command. An unknown option stops the command with exit code 2.

| Option | Meaning |
|---|---|
| `--config <file>` | The config file. The default is the variable `RAILHAND_CONFIG`, then `~/.railhand/config.yaml`. |
| `--mode <mode>` | The run mode: `local`, `github-actions` or `service`. It replaces the `mode` of the config. |
| `--help`, `-h` | Print the help text and exit with code 0. |
| `--version`, `-v` | Print the version of `railhand` and exit with code 0. Use it alone, as in `railhand --version`. |

Some options belong to one command. `railhand` stops with exit code 2 when you give such an option to another command.

| Option | Command | Meaning |
|---|---|---|
| `--dry-run` | `run-once` | Print each action as a JSON line and write nothing. |
| `--issue <key>` | `run-once`, `resume`, `cancel` | Handle only this story. |
| `--fresh-work-dir` | `run-once` | Use a new temporary folder as `workDir` and delete it after the run. |
| `--list-due` | `run-once` | Print the keys of new starts and of due stories and write nothing. |
| `--json` | `run-once --list-due` | Print the keys as one JSON array. |
| `--setup` | `serve` | Run only the web page, so you can fix the config in Settings. |
| `--version <line>` | `best-practices update` | Update one version line of a technology. |
| `--all` | `best-practices update` | Update every technology. |

A variable such as `RAILHAND__LIMITS__MAX_FIX_ROUNDS=2` can also set a config key. The prefix is `RAILHAND__` and the rest is the key path in upper case. A key below a list of objects, a map with free keys or a choice between forms has no variable. Use the variable of the whole value. See [Configuration](configuration.md#environment-variables).

## Commands

A command with a fixed number of words stops with exit code 2 and prints its usage line when you give another number. The commands `knowledge show`, `best-practices update` and `cleanup` accept a different number.

| Command | What it does | Takes the lock |
|---|---|---|
| `serve` | Polls the tracker and runs the Team Lead until you stop it. | yes |
| `run-once` | Does one pass and exits. | yes |
| `check` | Polls the tracker and the code hosts at once. | when no `serve` runs |
| `start` | Starts a story. | when no `serve` runs |
| `review` | Starts a review request for a pull request. | when no `serve` runs |
| `resume` | Resumes a blocked story or part. | when no `serve` runs |
| `cancel` | Cancels a story. | when no `serve` runs |
| `cleanup` | Deletes the agent logs and compresses the files of finished stories. | when no `serve` runs |
| `cleanup unpack` | Writes the archived files of a story to a folder. | no |
| `knowledge refresh` | Builds the knowledge of a repository again. | when no `serve` runs |
| `knowledge show` | Shows the knowledge files and their age. | no |
| `knowledge clear` | Moves the knowledge files of a repository to history. | when no `serve` runs |
| `best-practices status` | Shows the age of the best practices files. | no |
| `best-practices update` | Updates the best practices library with the agent. | no |
| `lead status` | Shows running units, the queue, breakers and blocked units. | no |
| `config show` | Prints the merged config with the source of each value. | no |
| `config schema` | Prints the JSON Schema of the config. | no |
| `plugin add` | Installs a plugin into `plugins.dir`. | no |
| `plugin list` | Lists the plugins. | no |
| `doctor` | Checks the setup. | no |
| `health` | Tells if `serve` is alive. | no |

The lock is the file `<workDir>/.lock`. Only one process can hold it. When `serve` holds the lock, a command from the column "when no `serve` runs" does not act by itself. It saves a request file in `<workDir>/requests/`, prints `Request saved, serve handles it at the next tick` and exits with code 0. The running `serve` handles the file at its next tick.

### Run the orchestrator

`serve` runs until you stop it with `Ctrl+C` (`SIGINT`) or `SIGTERM`. It polls the tracker, runs the Team Lead and starts the web page when the web module is installed. It writes a heartbeat after each tick.

```bash
railhand serve --config ~/.railhand/config.yaml
railhand serve --setup
```

`run-once` accepts new starts, runs all due units until none is due, saves the state and exits. Use it for GitHub Actions mode and for tests.

```bash
railhand run-once
railhand run-once --issue PAY-123
railhand run-once --dry-run
railhand run-once --list-due --json
railhand run-once --fresh-work-dir --mode github-actions
```

`run-once` exits with code 1 when it cannot read the saved state of a story, for example because `state.json` is broken. It still handles the other stories. The error output names each such story. A failed action and an error that can pass later do not change the exit code. `--list-due` does not check this. It leaves such a story out of the list and exits with code 0.

Other broken files of a story are different. `run-once` [blocks such a story](troubleshooting.md#a-broken-file-of-a-story) and does not change the exit code for it.

When another process already holds the lock, `serve` and `run-once` print the process ID and exit with code 1.

### Start and control a story

These commands change state and can cause real writes to your tracker, your code host and your documents. `start`, `review`, `resume` and `check` can also start AI agent runs, which cost money. Run `railhand run-once --dry-run` first when you are not sure.

`check` polls at once, so you do not wait for the next poll interval.

```bash
railhand check
```

`start <file | key>` starts a story. A file path goes to the inbox of the `markdown` tracker. A key (for example a Jira issue) must exist in the tracker and must not be tracked yet. In `local` mode you are the owner of a story that you start with a key, whoever reported it or is assigned to it. You can start a tracked story again only when it is your own story and it is no longer in your list. This happens when another person becomes the assignee in Jira. `review <pr-url>` starts a review request. Only the `markdown` tracker can make it from the command line. With another tracker, create an issue with the pull request URL and the label `railhand`.

```bash
railhand start my-story.md
railhand start PAY-123
railhand review https://github.com/yourcompany/demo-service/pull/42
```

`resume <key>` sends a signal to a story or to a part, and `cancel <key>` sends a signal to a story. The key of `resume` is a story key or a sub-task key that the orchestrator already tracks. The signal is handled at the next tick.

Only a whole story can be cancelled. `cancel` with a sub-task key changes nothing, says so and stops with exit code 2. When `serve` runs, the command only saves the request and exits with code 0. `serve` then moves the request to `requests/failed/` with the reason.

When no `serve` process runs, the command then runs one pass for all stories that are due. With `--issue <key>` the pass handles only that story. Use it on a runner that has the folder of one story only, for example `railhand resume PAY-123 --issue PAY-123`. The value of `--issue` must be the story of the key, else the command stops with exit code 2. When `serve` runs, the command saves a request and `--issue` has no effect. A pass with `--issue` leaves the `start`, `resume`, `cancel` and `cleanup` requests of other stories in `requests/`. A later tick handles them.

```bash
railhand resume PAY-123
railhand cancel PAY-123
```

### Clean finished stories

`cleanup [<key>]` cleans one or all `DONE` and `CANCELLED` stories at once. It deletes their agent logs, and **this cannot be undone**. All other files go into one compressed archive in the story folder. `story.md` and the run log stay. It ignores the keys `cleanup.enabled` and `cleanup.afterDays`. A story in another state gives exit code 2.

```bash
railhand cleanup
railhand cleanup PAY-123
```

`cleanup unpack <key>` writes the archived files to `<workDir>/unpacked/<key>/`. It does not take the lock. It stops with exit code 2 when the folder exists already.

```bash
railhand cleanup unpack PAY-123
```

`serve` and `run-once` also clean on their own. See [Where are the logs](troubleshooting.md#where-are-the-logs).

### Knowledge and best practices

In these commands `<repo>` is the name of the repository folder. It is the name from the git remote, for example `demo-service`.

`knowledge refresh <repo>` runs an AI agent that reads the repository, so it costs money. `knowledge show [<repo>]` only reads files. `knowledge clear <repo>` moves the files to the history folder.

```bash
railhand knowledge refresh demo-service
railhand knowledge show
railhand knowledge clear demo-service
```

`best-practices status` shows how old the library files are. `best-practices update <tech> [--version <line>] | --all` runs an agent to write new files. It does not take the lock. It reads the library without the rules of `bestPracticesLibrary.overrideDir`, so these rules are not written into the library. Without `--version` it updates the newest version line of the technology. `--all` takes no `--version`, because a version line belongs to one technology.

```bash
railhand best-practices status
railhand best-practices update java --version 21
railhand best-practices update --all
```

### Look at the state

`lead status` reads the saved state and the snapshot that a running `serve` writes after each tick. It shows running units, the queue, breakers, blocked units and failures. When an active story has agent runs, it also shows `Agent tokens:` (for example `TASK-0001  12,345 input, 678 output`) and `Agent runs:` with total, repair and failed counts (for example `TASK-0001  12 runs, 2 repairs, 3 failed`). It changes nothing.

```bash
railhand lead status
```

### Config and plugins

`config show` prints one line for each value as `path: value  # source`. The source says if the value comes from an argument, a variable, a file or a default. A secret is shown only as the name of its variable. `config schema` prints the JSON Schema of the config, including the keys of the installed modules.

```bash
railhand config show --config ./my-config.yaml
railhand config schema > railhand.schema.json
```

`plugin add <tarball | name@version>` installs a plugin package into `plugins.dir`. It uses `npm` and `tar`, and it needs only `plugins.dir` from the config. `plugin list` shows each plugin with its version, its hash and what it contributes.

```bash
railhand plugin add ./yourcompany-custom-notifier-0.1.0.tgz
railhand plugin list
```

For a name and a version, `plugin add` downloads the package with `npm`. It uses the `.npmrc` of your user and the `NPM_CONFIG_*` variables. It does not read the `.npmrc` of the project in the current folder. A relative path, for example `./my-plugin`, starts at the current folder.

The plugin is first made in a folder of `plugins.dir` whose name starts with `.add-`. It gets its real name only when all steps passed. A run that you stop can leave this folder. `railhand` does not load it, and you can delete it.

### Check the setup

`doctor` checks the plugins, runs the `check()` of each selected module and looks for `git` and `gitleaks`. It exits with code 1 when a check fails, a tool is missing, `gitleaks` is older than 8.19, or `web.auth` names a login method that no module offers.

`health` reads the file `<workDir>/heartbeat`. It exits with code 0 when the heartbeat is younger than three poll intervals (at least five minutes). Otherwise it exits with code 1. Docker uses it as a health check.

```bash
railhand doctor
railhand health
```

### Commands of modules

An installed module can add commands. They appear in `--help` under the module ID. A module command runs the start checks, so `modules.allowed` is honored, but it does not run `check()`. It exits with code 2 when the config does not select the module. A module command does not accept `--dry-run`.

| Command | What it does |
|---|---|
| `railhand markdown start <file>` | The helper behind `railhand start <file>` for the `markdown` tracker. |
| `railhand markdown review <pr-url>` | The helper behind `railhand review <pr-url>` for the `markdown` tracker. |
| `railhand atlassian check-workflow <project>` | Checks that a Jira project fits the status map. It changes nothing. |
| `railhand atlassian login` | Logs in to Atlassian with OAuth 2.0 in your browser. |

Normally you use the short core commands `start` and `review` and not the two `markdown` commands.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Success. |
| `1` | A check or the command failed. Also used when another process holds the lock, and when `SIGTERM` stops a command other than a running `serve`. |
| `2` | Usage error or config error, for example an unknown option, a wrong number of words, a skill that does not exist or a module that the config does not select. |
| `130` | You stopped the command with `SIGINT` (`Ctrl+C`). |

Commands that run long work stop their tools and agent runs on `SIGINT` or `SIGTERM`, also while they still start. A running `serve` saves its state, releases the lock and exits within 25 seconds. It exits with code 0 after `SIGTERM`.

## Next steps

- [The README of core-engine](../../README.md)
- [The README of the cli package](../../../cli/README.md)
- [The README of the markdown module](../../../modules/markdown/README.md)
