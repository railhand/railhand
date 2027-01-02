# Troubleshooting

Use this page when `railhand` does not start, a story does not move or an agent run fails. Start with the checks of the first section. They tell you where the problem is.

## First steps

Run these checks in this order. Stop at the first one that fails.

Figure: which check to run first.

```mermaid
flowchart TD
  S[something is wrong]:::blocked --> D{railhand doctor passes}:::core
  D -->|no| F1[fix the start error, see Start errors]:::core
  D -->|yes| L{railhand lead status shows the story}:::core
  L -->|blocked| F2[read the block report, then resume or cancel]:::person
  L -->|queued or running| F3[read the reason of the queue place, see Stories that wait]:::core
  L -->|not listed| F4[check the tracker and railhand config show]:::core
  F2 --> LOG[read the logs, see Where are the logs]:::data
  F3 --> LOG
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: red is the problem, blue is a check, purple is an action of a person and yellow is a file.

1. Run the doctor. It checks the plugins, the `check()` of each selected module, `git` and `gitleaks`:

   ```bash
   railhand doctor
   ```

2. Print the merged config and look at the sources of the values:

   ```bash
   railhand config show
   ```

3. Show what the orchestrator does now:

   ```bash
   railhand lead status
   ```

The exit codes of every command are these:

| Code | Cause | Fix |
|---|---|---|
| `0` | Success. | None. |
| `1` | A check or the command failed. Also: another process holds the lock, `run-once` could not read the state of a story, or `SIGTERM` stopped a command other than a running `serve`. | Read the message. For the lock, see [The lock file](#the-lock-file). |
| `2` | Usage error or config error. | Run `railhand --help`. Fix the key that the message names. |
| `130` | You stopped the command with `Ctrl+C`. | None. |

## Start errors

A start error stops `serve` and `run-once` with exit code 2 and prints the line `Start problem: <message>`. `railhand doctor` lists the same problems and exits with code 1. The message names the key, the module or the file.

| Message | Cause | Fix |
|---|---|---|
| `[step 4] limits.maxFixRound: unknown key` | A typo in a key. The text names the file or the variable. | Fix the key. See [Configuration](configuration.md). |
| `... overrideDir: The folder <path> does not exist or is not a folder` | `prompts.overrideDir`, `skills.overrideDir` or `bestPracticesLibrary.overrideDir` names a folder that is not there, often because of a typing mistake. | Fix the path, create the folder or remove the key. |
| `The review check x of the plugin y has the role a in its manifest, but its prompt z (<file>) has the role b` | The two roles differ. The file can be a replacement of the prompt, for example from `prompts.overrideDir`. | Set the same `role` in the prompt file, or ask the owner of the plugin to change the manifest. |
| `[step 9] markdown: unknown key markdown` | The module of the block is not installed or not selected. | Install the module with `railhand plugin add`, or select it in `modules`. |
| `[step 3] RAILHAND__LIMITS__NOPE: No config key matches this variable` | A variable with the prefix `RAILHAND__` names no key. | Fix the name or delete the variable. A key below a list of objects, a map with free keys or a choice between forms has no variable of its own. Set the whole value, for example `RAILHAND__ATLASSIAN__AUTH` or `RAILHAND__CODE_HOSTS`, as YAML. See [Environment variables](configuration.md#environment-variables). |
| `... names "x", but no installed module or adapter has this ID` | A module ID in `modules` is unknown. | Fix the ID or install the plugin. |
| `Module x does not support the mode y` | The module does not work in the run mode. | Choose a module of [this mode](run-modes.md) or change `mode`. |
| `Module x is not in modules.allowed` | `modules.allowed` is set and does not list the module. | Add the module to the list, or select another one. |
| `Module x needs the config block "y", which has required keys` | A selected module has no block, and its block has required keys. | Add the block to the config. |
| `A run uses exactly one agent module, but the config selects 2` | Two agent modules or two tracker setups are selected. | Select one. |
| `user.name is required in the mode local` | The key `user.name` is missing. | Set `user.name`. |
| `The config has a web block, but the web-ui module is not installed` | A `web` block without the module. | Install `web-ui` or delete the block. |
| `web.auth is "x", but its plugin is not installed` | The login plugin is missing. | Install `auth-oidc` or `auth-ldap` with `railhand plugin add`. |
| `Web page problem: web.auth is "x", but the config has no block "x"` | Only `doctor` prints this line, and it exits with code 1. `serve` starts without the web page. | Add the block of the login plugin, or change `web.auth`. |
| `uses zod 3.x, but core-api uses zod 4.x` | A plugin was built with another `zod` major version. | Build the plugin again with the same major version. |
| `... is listed in .../package.json but is not installed` | The install of `railhand` is not complete. | Install again, without options that remove dependencies. |
| `Config file not found` | The file of `--config` or `RAILHAND_CONFIG` does not exist. | Fix the path. |

A key that ends with `Env` must name a variable in upper case. A pasted token stops the start with the message `value must be a variable name`. The message never prints the token.

### Start from a source checkout

`railhand doctor` needs `git` and `gitleaks` 8.19 or newer on `PATH`. See [Install railhand](../../../cli/docs/install.md#what-you-need) for the tools and `PATH` commands.

A source checkout needs Node.js 24.12 or newer. Run `npm ci --ignore-scripts`, then `npm run build`. Use `npm ci`, not `npm install`. Start each command as `node packages/cli/dist/bin.js <command>` in a shell with the needed environment variables.

If `dist/bin.js` cannot find `@railhand/core-engine`, dependencies or workspace links are missing or broken. Run `npm ci --ignore-scripts` to reinstall them, then `npm run build` to rebuild changed source packages.

## Stories that wait

A waiting story is not always a problem. Check the cause in this order:

1. **A person must act.** Open `ATTENTION.md` (with the `markdown` tracker) or the Jira issue. Waiting states are `NEEDS_REFINEMENT` (answer the questions), `SPEC_REVIEW` (decide on the spec) and `HUMAN_REVIEW` (review and merge the pull request).
2. **The story is `BLOCKED`.** A limit was reached or an error stayed. Read the block report and run `railhand resume <key>` or `railhand cancel <key>`. See [Limits and BLOCKED](processing-workflow.md#limits-and-blocked).
3. **Nobody runs `serve`.** A command that you ran while `serve` was not running does its work at once. With `serve` running, it saves a request in `<workDir>/requests/` and `serve` handles it at the next tick. Files in `requests/failed/` have the reason.
4. **The unit waits in the queue.** `railhand lead status` shows each place with its reason. With `limits.maxParallelRuns: 1` only one agent run works at a time.
5. **A breaker is open.** After many failures in a row for one outside system, no new unit needs it for `teamLead.breaker.cooldownMinutes`. `railhand lead status` lists the open breakers. Check the system, for example the GitHub status.
6. **The kill switch is on.** See [The kill switch](#the-kill-switch).
7. **A required CI check did not start.** The orchestrator waits `ci.waitMinutes`, writes the missing check in the pull request report and goes on.
8. **A markdown file is not valid.** The story stays in `inbox/` or does not move after an answer. `ATTENTION.md` names the file and the reason. Check that the round file has `status: answered`.

Follow [Getting started in local mode](getting-started-local.md#run-your-first-story) for the full local story flow and [Monitor the story](getting-started-local.md#monitor-the-story) for the locations of `BOARD.md` and `ATTENTION.md`. See [Answer questions](getting-started-local.md#answer-questions) and [Approve the specification](getting-started-local.md#approve-the-specification) for those steps.

### A broken file of a story

The story is `BLOCKED` and the report says that a file of the story cannot be read. The file is damaged, for example after a full disk or an edit by hand. The report names the file inside `<workDir>/stories/<key>/`.

1. Repair the file, for example from a backup.
2. Run `railhand resume <key>`.

To stop the story, run `railhand cancel <key>`. It works without a repair.

### The lock file

Only one process can use a work folder. The file `<workDir>/.lock` holds the process ID. A second `serve` or `run-once` stops with exit code 1 and the message that names the process. Stop that process, or use another `workDir`. When the process is gone, the next start removes the lock by itself and records a process crash.

### The kill switch

`killSwitch: true` in the config starts no unit and stops all running agent runs. The web page can set the same switch. That value is saved in `<workDir>/kill-switch.json`. The value of the config always wins, so a saved value cannot turn it off. A file that cannot be read turns the switch on, because a safety stop must fail closed. To turn it off, set `killSwitch: false` and turn it off on the web page.

## Agent runs fail

1. **The login is missing.** The error says to run `claude` (or `pi`) once and log in, or to set `claudeCode.authEnv` (or `pi.authEnv`). In `github-actions` and `service` mode, `authEnv` is required for cloud runs and its variable must not be empty. See [Configuration](configuration.md).
2. **The program is not found.** `Cannot start <program>: not found on PATH`. Install the agent CLI, or set `claudeCode.command` (or `pi.command`). The Docker image has no agent CLI. Build your own image.
3. **A limit stopped the run.** A run stops at `agent.maxTurns`, `agent.maxCostUsd` or `agent.timeoutMinutes`. A run that writes no output for `agent.stallMinutes` while no tool runs is stopped as stalled. A story stops at `limits.maxStoryCostUsd`. Raise the limit only after you read the log.
4. **A credential is missing in the run.** The agent gets only a short list of variables. A build token must be named in `agent.buildCredentials`. A name that starts with `RAILHAND_` never reaches the agent. See [Secrets](configuration.md#secrets).
5. **The gates fail again and again.** After `limits.maxFixRounds` rounds the part is `BLOCKED`. Read the gate report in the pull request or in the tracker message. A gate with the status `NOT_VERIFIED` means that the repository profile has no command for it.
6. **Gate 5 names files that are not in the touches of the part.** Your build or tests write files that git does not ignore. See [Files outside the plan](processing-workflow.md#files-outside-the-plan).
7. **A temporary error.** HTTP 429, a 5xx error or a network error. The Team Lead waits and retries, up to `teamLead.maxTransientRetries` times. Then it blocks the story.
8. **`Author identity unknown`.** In `service` and `github-actions` mode the machine has no git identity. Set `user.name` and `user.email`.
9. **A local model.** The start problem `No local model server answers at ...`, the line `error: local model: ...` of `doctor` and slow runs have their own section. See [Run railhand with a local model](local-model.md#troubleshooting).

## Git problems

`railhand` reads the proxy and certificate settings of your global git config once, when it starts. Each `git` call with the token uses this copy. A change of `~/.gitconfig` by an agent has no effect on these calls until the next start. Each `run-once` is a new start. Proxy variables such as `HTTPS_PROXY` do not reach `git`. Use the git keys `http.proxy` and `http.sslCAInfo`. The copy needs git 2.32 or newer.

| Problem | Cause | What to do |
|---|---|---|
| A push or a fetch cannot reach the server after you changed the proxy | `railhand` uses the settings of its start | Restart `serve` |
| The same, and your proxy is in an `includeIf` file | The copy has no settings of an `includeIf` | Move `http.proxy` and `http.sslCAInfo` to the global config |
| A hook or a git setting that a build tool wrote is gone from a checkout | `railhand` puts the git settings back after each command and agent run | Nothing. The log has a warning with the changed files |
| An error names a file in `<workDir>/git-state/` | A git setting was changed and cannot be put back | Look at the folder in the message. Fix or remove it, delete the file, and then resume |

## Where are the logs

Story files that people read are in `markdown.dir`. The logs are private and are in the work folder `workDir`. The default is `~/.railhand/work`.

| Log | Where |
|---|---|
| The text log of every command, with the warnings and errors of modules (for example `Notifier failed`) | `<workDir>/logs/railhand.log` |
| The process event log, one JSON line for each process event, for example a crash | `<workDir>/logs/process.jsonl` |
| The run log of a story, one event for each outside write and each agent run | `<workDir>/stories/<KEY>/logs/run-log.jsonl` |
| The output of the agent runs of a story. The folder is the unit ID with `:` replaced by `-` | `<workDir>/stories/<KEY>/logs/agents/<unit id>/` |
| The output of the agent runs of a part | `<workDir>/stories/<KEY>/<SUB-TASK KEY>/logs/agents/` |
| Requests that `serve` handled or refused | `<workDir>/requests/done/` and `<workDir>/requests/failed/` |
| The Team Lead view | `railhand lead status` |

Every line is masked before it is written, so tokens and e-mail addresses are hidden. Old stories and log lines are removed after `logs.retentionDays` days. In GitHub Actions mode, the workflow uploads the run log as an artifact of the job, also when the job fails.

### Logs of finished stories

When a story is `DONE` or `CANCELLED`, `railhand` cleans its folder. This also happens to stories that finished before you installed this version, 5 stories in each pass.

- The agent logs (`agent.log`) and the `pi-agent/` folders are deleted. You cannot restore them.
- `story.md` and the run log stay, so the history and the failure records stay complete.
- All other files go into `story-archive.tar.br` in the story folder. The `[[links]]` of `story.md` do not open until you unpack it.

To keep the agent logs for some days, set `cleanup.afterDays`. To keep them until `logs.retentionDays`, set `cleanup.enabled: false`.

```yaml
# example-config
user:
  name: jdoe
cleanup:
  afterDays: 7
```

To read the archived files, run `railhand cleanup unpack <key>`. Without `railhand` you need Node.js and `tar`. Run these commands in the story folder:

```bash
node -e "const f=require('fs'),z=require('zlib');f.writeFileSync('story.tar',z.brotliDecompressSync(f.readFileSync('story-archive.tar.br')))"
tar -xf story.tar
```

## Next steps

- [Processing workflow](processing-workflow.md)
- [Configuration](configuration.md)
- [The CLI reference](cli-reference.md)
