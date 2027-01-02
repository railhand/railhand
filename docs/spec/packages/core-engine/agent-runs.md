---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# core-engine: Agent runs, prompts, roles and skills

| Field | Value |
|---|---|
| Package | `@railhand/core-engine`, folders `src/runs/`, `src/prompts/` |
| Milestone | M1 (task T-05), plugin review checks M2 (task T-23), local models M7 (task T-55) |
| Index | [README](../../README.md) |

## 1. Purpose

One run contract for every agent module: input is files, output is one typed file, the sandbox is enforced by code. The prompt store finds prompts, roles and skills. A role is the setup of one run (duties, skills, model), never a separate process.

```mermaid
flowchart LR
  U[Work unit] --> P[Render prompt: role charter, prompt, variables]
  P --> D[Run directory: prompt.md, context/, skills, schema]
  D --> S[Sandbox env and PATH wrappers]
  S --> A[AgentRunner.run]
  A --> R{result.json valid?}
  R -- yes --> OK[Typed result]
  R -- invalid, with text --> F[One repair-result run] --> R2{valid?}
  R -- missing or empty --> X[Unit failure]
  R2 -- yes --> OK
  R2 -- no --> X
```

## 2. Requirements

#### FR-601 Run directory and result
- AC-601.1 BEFORE a run THE orchestrator SHALL create `<story dir>/logs/agents/<unit id>/` (or under the sub-task directory) outside the checkout, with `prompt.md`, `context/` (issue text, comments, attachments, published spec, files of related repositories read through `locator.readFile` (AC-808.6), all already downloaded), `output-schema.json`, and the skills of the run. The folder name is the unit ID with `:` replaced by `-`. A `repair-result` run has its own folder, named after its unit ID plus `-after-<prompt id>`. A `result.json` and a `result.invalid.json` of an earlier try SHALL be removed before the run.
- AC-601.2 THE run SHALL be successful only WHEN `result.json` in the run directory exists and passes the `zod` schema of the prompt's `outputSchema`. Stdout and stderr SHALL only be saved as `agent.log`. The run directory stays until the story is finished (FR-816). THE orchestrator SHALL read `result.json` only WHEN it is a regular file inside the run directory (the agent can write there). A link or a special file counts as missing. A file over 5 MB is invalid and is not read (D-37).
- AC-601.3 WHEN `result.json` is invalid, OR WHEN a valid result has problems that the extra check of the caller lists (`UnitInput.checkResult`, for example the checks of a knowledge file in AC-503.3), THE orchestrator SHALL make one `repair-result` run with the validation errors or the listed problems, and only a second failure SHALL count as a failed round (failure kind `agent`). THE extra check SHALL run only on a result that passed the schema, and it SHALL run again on the result of the repair run. THE repair run SHALL get the whole invalid `result.json`, not a part of it, because it writes the whole result again. WHEN there is no text to repair (the file is missing, is empty or has only spaces, or is bigger than 5 MB and is not read), THE orchestrator SHALL make no repair run, and the unit SHALL fail with the kind `agent`. WHEN the agent module threw an `OrchError` (for example HTTP 429 or a login problem), the failure SHALL keep the kind of that error (AC-702.1, AC-702.7). WHEN the git settings of the checkout are not safe, the kind SHALL be `permanent` (D-37).

#### FR-602 Run limits and no session reuse
- AC-602.1 EACH run SHALL get `agent.maxTurns`, `agent.maxCostUsd` and `agent.timeoutMinutes`. A run of `lead-triage` gets `teamLead.maxTurns` and `teamLead.maxCostUsd` instead (AC-704.1). WHEN a run is longer than `agent.timeoutMinutes` THE orchestrator SHALL stop the process tree (FR-805) and report outcome `timeout`. WHEN no output line arrives for `agent.stallMinutes` THE orchestrator SHALL stop the process tree, save the log, and report outcome `stalled`. WHILE a tool of the agent runs, the stall time SHALL NOT count, because a command can print nothing for a long time, and `agent.timeoutMinutes` still limits the run. An agent module tells this with `AgentRunInput.onToolState` and `options.stallPaused` of `ctx.exec`. `claude-code`, `cursor-cli`, `copilot-cli` and `pi` do this (AC-1307.4).
- AC-602.2 NO run SHALL continue a session (D-87). Each run, also a fix round and a retry, SHALL start a new session. THE session ID of a run MAY go to the outcome and the run log, for a person who opens the session in the CLI.
- AC-602.3 A review run SHALL use the tool profile `read-only`.
- AC-602.4 WHEN a unit of `implement-part`, `fix-gate` or `fix-findings` runs again and the last outcome of the same prompt and part is a failure with the status `stalled`, `timeout` or `crashed`, THE engine SHALL give the new run the variable `previousRun`. It SHALL name the status and list the changed files of the checkout (`git status --short --untracked-files=all`) and the size of the changes (`git diff --stat HEAD`), each cut at 40 lines, without a prompt text and without the log of the earlier run. The renderer SHALL put it in the section "Earlier run of this unit" of `prompt.md`, and the three prompts SHALL say what to do with it (AC-2002.5). WHEN the last outcome is a good run or another failure, `previousRun` SHALL be empty (D-87).

#### FR-603 Prompt store and renderer
- AC-603.1 THE store SHALL find a prompt by `id` (the file name) in any sub-folder, with the lookup order of FR-210, and the start SHALL fail on a duplicate ID.
- AC-603.2 THE renderer SHALL replace `{{name}}` with the variable value, and the start check SHALL fail WHEN a prompt uses a variable that is not in its `variables` list or that the code does not provide.
- AC-603.3 THE start check SHALL fail WHEN a prompt of the core or of a plugin review check is missing, a prompt or role file is not valid, an `outputSchema` or a `role` is unknown, a prompt, a role or `roles.<id>.skills` names a skill that does not exist, `roles.<id>` names a role that does not exist, or the `coreApi` major of a pack differs. The prompt of a plugin review check SHALL have the output schema `findings` and SHALL use only the variables `specPart`, `diff`, `gateResults`, `reviewTarget`, `repoKnowledge`, `leadHint` and `extraContext`.
- AC-603.4 THE rendered `prompt.md` SHALL have, in this order: the role charter, the prompt body, the untrusted-input notice (FR-2001), `extraContext`, the section "Earlier run of this unit" when `previousRun` is not empty (AC-602.4), `leadHint` when set, the files of the run (run directory, result file, output schema and context files), and the skill lines (AC-605.3, AC-605.4). `extraContext` and `leadHint` get no own section when the prompt body uses them as variables. WHEN a variable value has the closing form of a tag that the prompt body uses (for example `</story>`), THE renderer SHALL write it as `<\/story>`, so untrusted text cannot end its own block. WHEN the run has `untrustedCheckout`, the files of the run SHALL also have the line `Checkout: <absolute path>`, because an agent module may keep this checkout out of the folders of the agent (D-56).
- AC-603.5 EACH run SHALL log the prompt ID, prompt version, pack name and version, content SHA-256, role, and the name and hash of each skill.

#### FR-604 Roles
- AC-604.1 THE store SHALL load `roles/<id>.md` with `id`, `title`, `description`, `skills[]`, `model` and `effort`, and `roles.<id>.model`, `roles.<id>.effort` and `roles.<id>.skills` in the config SHALL win or add.
- AC-604.2 THE start check SHALL fail WHEN a review prompt has the same role as the prompt it reviews. Fixed pairs: `write-spec`/`review-spec`, `write-plan`/`review-plan`, `implement-part`/`review-code-spec`, `implement-part`/`review-code-standards`. A plugin review check SHALL NOT have the role `developer`.
- AC-604.45 THE start check SHALL fail (exit code 2, AC-801.2) WHEN the `role` of a plugin review check in the manifest is not the `role` of its prompt. The prompt is the file that wins by FR-210, also a file of `prompts.overrideDir` or of a plugin with `replaces`. The error SHALL name the plugin, the check and both roles (D-165).
- AC-604.3 THE tool profile and the limits of a run SHALL come from the prompt kind in the core (table 3.2), never from the role file.
- AC-604.4 WHERE the agent module has the `model` capability THE run SHALL use the model of its role, ELSE the default model of the module. The model of a role is the first value that is not empty of `roles.<id>.model`, the `model` of the role file and `agent.model`. The word `default` ends the search and passes no model, so the module uses its own (D-63).
- AC-604.5 WHERE the agent module has `effortLevels` THE run SHALL pass the effort of its role, ELSE no effort. The effort of a role is the first value that is not empty of `roles.<id>.effort`, the `effort` of the role file and `agent.effort`. The word `default` ends the search and passes no effort. The value is a text that only the agent module knows. The core never lists levels. The `agent-run` event of the run log SHALL have the `effort` that was passed (D-63).
- AC-604.6 THE start check SHALL fail WHEN the effective effort of a role is not one of the `effortLevels` of the agent module, WHEN a role sets an effort and the agent module has no `effortLevels`, and WHEN `agent.effort` is not one of the levels while the module has levels. An agent module without levels ignores `agent.effort`. The word `default` and an empty effort are always valid (D-63).

#### FR-605 Skills
- AC-605.1 AT start THE orchestrator SHALL copy to `<workDir>/skills/` the skills that the roles, the prompts and the config need, and the skill `bug-fix-test-first` (AC-319.1), and SHALL check each: `name` and `description` exist, the name equals the folder name, starts with a letter or a digit and has only letters, digits, `.`, `_` and `-`, the folder has no symbolic link, `SKILL.md` has at most 500 lines, and `gitleaks dir` with `--ignore-gitleaks-allow` finds nothing. `skills.json` SHALL keep the source, version and SHA-256 of each skill, and a skill SHALL be copied again only when its hash or its copy changed. A command that only reads does not check or copy skills (AC-802.4).
- AC-605.2 A run SHALL get only the skills of its role (role file plus config), of its prompt front matter, and the skill `bug-fix-test-first` for a Developer run of a bug story (AC-319.1), copied into the folder that the agent module names in `capabilities.skills.dir`.
- AC-605.3 WHERE the agent module has no `skills` capability THE `prompt.md` SHALL have a list with the name, description and path of each `SKILL.md` and the text "Read this file when the task matches."
- AC-605.4 A skill with `scripts/` SHALL be runnable only in runs with the tool profile `edit-build`. In other runs the `scripts/` folder SHALL NOT be copied, and `prompt.md` SHALL say that the scripts cannot run.

#### FR-606 Sandbox
- AC-606.1 THE `spawn` of an agent SHALL get an explicit `env` object built from an allowlist (`PATH`, `HOME`, `USER` (`claude` on macOS does not find its claude.ai login without it), `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `TEMP`, `TMP`, `SystemRoot`, `ComSpec`, `PATHEXT`, `LANG`, `TERM`, the Windows variables `SystemDrive`, `windir`, `ProgramData`, `ProgramFiles`, `ProgramFiles(x86)` and `CLAUDE_CODE_GIT_BASH_PATH`, the profile `env`, the build credentials named in the config, and the model credential variable of the agent module), never `process.env`. Tools look for Git Bash and other programs with the Windows variables, and none of them holds a secret.
- AC-606.2 THE `env` SHALL NOT have a variable whose name, split at `_`, has a part equal to `TOKEN`, `SECRET`, `KEY`, `APIKEY`, `PASSWORD`, `PAT` or `CREDENTIALS` (without case), except the model credential and the build credentials, and SHALL NOT have any variable that starts with `RAILHAND_`. The fixed names of AC-606.1 (for example `PATH`, `PATHEXT`) are always kept, and the `env` of the profile SHALL NOT replace one of them.
- AC-606.3 THE `PATH` of a run SHALL start with a folder that has a `git` and a `gh` wrapper (a shell script on macOS and Linux, a `.cmd` file on Windows) that exits with code 1 and the message "blocked by railhand" for `git commit`, `git push` and every `gh` call, and passes every other `git` command to the real `git`. On Windows the folder SHALL also have shell scripts `git` and `gh` without an extension, because Git Bash does not start a `.cmd` file by its name. The run env SHALL then set `BASH_ENV` to a file of the folder that puts the folder first on `PATH` again, because the launcher of Git Bash puts the folders of Git first.
- AC-606.4 THE remote URL of a checkout SHALL have no credentials.
- AC-606.5 Local runs SHALL NOT load the user's own settings, skills, plugins and MCP servers (each agent module says how, FR-1301), except with `agent.loadUserSettings` (AC-606.15). One more exception: a `pi` run without `pi.authEnv` and without a local model reads the `settings.json` of the user (AC-1311.2, D-144).
- AC-606.6 BEFORE a `read-only` or `web-research` run with a checkout THE orchestrator SHALL refuse a checkout with uncommitted changes with a `permanent` error. AFTER each such run it SHALL check that HEAD, the branch and `git status --porcelain` of the checkout did not change and that the run directory has no new file or folder except `result.json`, `claude-settings.json`, `pi-agent/` and `*.log` or `*.jsonl` files at its top. WHEN not, it SHALL revert the checkout (`git checkout -f <branch>` when the branch changed, `git reset --hard <commit>`, `git clean -ffd`), delete the new files without following links, and fail the run with kind `agent` (D-31). A folder of the run directory that cannot be read also fails the run.
- AC-606.7 THE orchestrator SHALL give the variables with the push token (`GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_n`, `GIT_CONFIG_VALUE_n`) only to `git clone`, `git fetch` and `git push`, and never to a local call such as `add`, `commit` or `rebase`. BEFORE `git rebase --continue` THE orchestrator SHALL refuse a todo list (`rebase-merge/git-rebase-todo`) that has a line other than a comment, an empty line, `noop` or a plain `pick`, because an `exec` line runs a program. The `safeGit` helper SHALL also set `http.sslVerify=true`, so that a proxy or a changed global config cannot read the token header (security review of 2026-11-22).
- AC-606.8 THE `safeGit` helper SHALL keep the keys `http.sslBackend` and `http.sslCAInfo` of the system config, although it sets `GIT_CONFIG_NOSYSTEM=1`. The installer of Git for Windows writes them there, and a company network can need them. A value of the global config wins over them. No other key of the system config SHALL be kept. `safeGit` SHALL also set `core.longpaths=true`.
- AC-606.9 THE orchestrator SHALL push from a bare repository that it makes outside the checkout for that one push and removes after it. That repository SHALL have no config, hook or ref of the checkout. It reads the objects of the checkout through `objects/info/alternates`, and it pushes the one commit ID that the branch of the checkout has. The remote URL comes from the code host and not from `origin` of the checkout. AFTER the push the orchestrator SHALL set `refs/remotes/origin/<branch>` and the upstream of the branch in the checkout (D-141).
- AC-606.10 THE git state of a checkout (the files and refs of the guard below) SHALL be saved in `<workDir>/git-state/` before code of an agent or of a repository runs in it, and the file SHALL be removed after the check. WHEN a file of an ended process is left, the orchestrator SHALL apply it at the first tick and before the next run in that checkout. A saved file that cannot be read, or a change that cannot be undone, gives a `permanent` error that names the file, and the file stays. The saved state of a checkout that no longer exists is removed.
- AC-606.11 THE orchestrator SHALL do the same save and check around each command of the profile in a checkout of a part (the commands of Gates 2 to 5 and `commands.install`) and in the profile check. A change there SHALL be put back and logged as a warning, and it does not fail the gate or the check, because build tools such as a hook installer make such changes. A change that cannot be undone gives a `permanent` error.
- AC-606.12 AT its start the engine SHALL take a copy of the global git keys `http.*`, `url.*`, `protocol.*`, `filter.*`, `safe.directory` and `remote.<name>.proxy`, and of the two TLS keys of the system config (AC-606.8). Every `git` call with the push token SHALL use this copy and SHALL NOT read the live global or system config. The copy SHALL reach `git` in environment variables, not in arguments or a file. WHEN the global config has an `includeIf`, the engine SHALL log that its settings are not in the copy. The copy replaces the live file with `GIT_CONFIG_GLOBAL`, which needs git 2.32 or newer.
- AC-606.15 (D-143) THE core key `agent.loadUserSettings` SHALL be a boolean with the default `false`. WHEN it is `true`, THE orchestrator SHALL set `loadUserSettings: true` in the input of every agent run, and each agent module SHALL then let its CLI load the settings of the user (AC-1301.23, AC-1303.23, AC-1304.23, AC-1311.23). Else the input has no such key.
- AC-606.16 (D-143) THE orchestrator SHALL NOT set `loadUserSettings` for a run with `untrustedCheckout`, whatever the config says, because a review request holds code and text of another person.
- AC-606.17 (D-143) `agent.loadUserSettings` SHALL change only what the CLI loads from the settings of the user. The environment allowlist (AC-606.1), the `git` and `gh` wrappers (AC-606.3), the read-only guard (AC-606.6), the tool profile flags of the module and the rules for the shell startup files (AC-1301.10, AC-1303.6, AC-1304.8) stay.
- AC-606.18 (D-143) THE command `doctor` SHALL print one line that says that `agent.loadUserSettings` is `false`, or, WHEN it is `true`, one warning line that names the key and the risk. An agent module that cannot keep some settings of the user away SHALL say so with a warning of its `check()` (AC-1303.23, AC-1311.5).

Additional rules (D-37 and D-138, they extend D-29):
- Every `git` call of the orchestrator in a checkout or a clone that an agent could write SHALL go through one helper `safeGit`. It turns off hooks (`core.hooksPath` is the null device, and each `hook.<name>` of any config is disabled), `core.fsmonitor`, `core.sshCommand`, credential helpers, filters, diff drivers, merge drivers, pager, editor, signing and trailer programs, the auto maintenance of git, submodule recursion, the `git://` and `ext::` transports, replace refs and the upload and receive pack settings of `.git/config`. It sets `http.sslVerify=true`, also for each URL key, and sets `GIT_CONFIG_NOSYSTEM=1`, `GIT_ATTR_NOSYSTEM=1` and `GIT_TERMINAL_PROMPT=0`. A proxy or CA key of the repository config gets the value of the global config or of a kept system key, else an empty value. A call with the push token takes these values from the copy of AC-606.12. The caller cannot weaken these settings. The global config of the developer is kept, except its hooks and its URL keys that turn off the TLS check. The two TLS keys of the system config are kept (AC-606.8).
- `safeGit` runs no command that looks into a nested repository of the index (for example a submodule) WHEN the local or worktree config of that repository can run a program. It also runs no command in a partial clone whose config names its own upload-pack program. Both give a `permanent` error.
- The `git` wrapper of AC-606.3 also refuses `-c`, `--config-env`, `--exec-path` and every global option that it does not know, removes `GIT_CONFIG_COUNT` and `GIT_CONFIG_PARAMETERS` from the environment, and runs the real `git` so that an alias cannot replace a command (for example `git -c alias.ci=commit ci`).
- Before and after each run with a checkout, and around each command of AC-606.11, the engine compares `.git/config`, `.git/config.worktree`, `.git/commondir`, `.git/hooks`, `.git/info`, `.git/modules`, `.git/worktrees`, `.git/rebase-merge`, `.git/rebase-apply`, `.git/sequencer` and `.git/origin` with a saved copy. Below `modules` and `worktrees` only `config`, `config.worktree`, `commondir`, `hooks/`, `info/` and links count. A changed, added or removed file is put back from the copy. The engine also restores the remote refs (`refs/remotes`, `refs/origin`, `refs/tags/origin`, `refs/heads/origin`) and removes new `skip-worktree` and `assume-unchanged` marks. In the shared knowledge source clone `refs/remotes` is not watched. A run with such a change fails with kind `agent`, also for a legal change (for example `git fetch`). WHEN `.git` is not a real folder, a watched file cannot be read, or a change cannot be undone (for example a changed file over 256 KB), the run fails with a `permanent` error and the engine does not use the checkout.
- Symlinks and special files of a repository are never followed. The engine uses `lstat` and reads only regular files inside the clone.
- The same rule holds for the run directory. WHEN `agent.log` is not a regular file inside the run directory (for example a link that the agent made), the engine removes it without following the link and writes a new `agent.log` with the outcome message.
- WHEN a `git` config key of the repository can run a program and its name has an `=`, `safeGit` cannot neutralize it, because git splits a `-c` value at the first `=`. The call stops with a `permanent` error that names the key (fail closed).
- `git diff`, `log` and `show` get `--no-ext-diff` and `--no-textconv`. `fetch`, `pull`, `ls-remote` and `clone` get `--upload-pack=git-upload-pack`, and `push` gets `--receive-pack=git-receive-pack`, because the settings `remote.<name>.uploadpack` and `receivepack` in `.git/config` win over a `-c` value.
- Residual risk stays (D-29, D-141): the agent keeps the real `HOME`, and it can call the real `git` by its absolute path. `railhand` does not isolate processes: a process of an agent or of a command runs as the same user and can go on after the run. It can change the global git config, which the next start of the engine copies, and the saved git state. `git fetch` with the token still runs in the checkout. Strict process isolation needs a container.

#### FR-607 Plugin review checks (M2)
- AC-607.1 THE Quality Engineer (or the role of the check) SHALL run each review check of the registry whose `appliesTo` matches a changed file, as a read-only run of the prompt of the check with output schema `findings`. Two checks with the same prompt run once.
- AC-607.2 A review check SHALL only add findings and SHALL NOT change a gate result or the next state. So the no-progress rule of the Team Lead (AC-703.3) does not count its findings. WHEN its run fails, the review gets one `MEDIUM` finding `REVIEW-CHECK-NOT-RUN` and goes on.

#### FR-608 Runs with a local model (M7, task T-55)
- AC-608.1 WHILE `localModel` is set, EVERY call of `AgentRunner.run` for a local role (every role without `localModel.roles`, AC-608.11) SHALL get `AgentRunInput.localModel` (the target) and `AgentRunInput.model` (AC-219.2 of [config-and-plugins](config-and-plugins.md) for its role). This holds for workflow units, gates, the knowledge step, the Team Lead advisor, review checks and repair runs. Only the module context of the module named in `modules.agent` SHALL have `localModel` (`provider`, `baseUrl`).
- AC-608.2 WHILE `localModel` is set, THE model credentials of the sandbox (AC-606.1) SHALL be only the variable of `localModel.apiKeyEnv`. THE engine SHALL remove the cloud agent credentials from the environment of every run: the variable named in `authEnv` of the agent module block, `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN`. This holds also WHEN such a name is listed in `agent.buildCredentials`. Only the variable of `localModel.apiKeyEnv` itself is kept. On `win32` THE engine SHALL match the names without regard to case, because variable names are not case sensitive there.
- AC-608.3 WHEN the run environment has a non-empty `http_proxy`, `https_proxy` or `all_proxy` (any case), THE engine SHALL build the no-proxy value in these steps:
  1. Start from `NO_PROXY`, or from `no_proxy` WHEN `NO_PROXY` is not set.
  2. Split it at `,`, trim each entry, drop empty entries, and drop a repeated entry, keeping the first one.
  3. WHEN an entry is `*`, keep the value as it is and add nothing.
  4. Otherwise add each missing host at the end. For a loopback host of `baseUrl` (`127.0.0.1`, `localhost` or `::1`) these are `127.0.0.1`, `localhost` and `::1`. For another host it is the host name of `baseUrl`, without the brackets of an IPv6 address.
  5. Write the result, joined with `,`, to both `NO_PROXY` and `no_proxy`.

  Without such a proxy variable, `NO_PROXY` and `no_proxy` stay as they are.
- AC-608.4 WHILE `localModel` is set, THE cost check before a unit (AC-703.5) SHALL give `ok` for every value of `limits.maxStoryCostUsd` and `agent.maxCostUsd`, and SHALL write no `budget-not-verified` note. THE engine SHALL add 0 to the story cost for each run, whatever `costUsd` the module reports.
- AC-608.5 WHILE `localModel` is set, THE engine SHALL treat `capabilities.webSearch` as false. `railhand best-practices update` SHALL exit with code 2 and the text "best-practices update needs web search. A local model has no web search. Run it with a config without localModel".
- AC-608.6 THE `agent-run` event SHALL have `model`. WHILE `localModel` is set, it SHALL also have `localModel` with `provider` and `baseUrl`, and no key.
- AC-608.7 THE read-only guard (AC-606.6) SHALL accept new files below `<runDir>/pi-agent/`, in the same way as it accepts `claude-settings.json`.
- AC-608.8 THE `agent-run-end` event SHALL have `inputTokens` and `outputTokens`, and `cacheReadTokens` and `cacheWriteTokens` when they are set, WHEN `AgentRunOutcome.usage` is set, and none of these keys otherwise. The engine SHALL copy only these four keys and only values that are whole numbers of 0 or more. WHEN `inputTokens` or `outputTokens` is not such a number, it SHALL copy no token key. This holds also for a failed run, for the `repair-result` run (one event for each run) and WHILE `localModel` is set (the cost stays 0, AC-608.4, and the tokens are written anyway).
- AC-608.9 THE tokens of a story SHALL be the sum of the token fields of the `agent-run-end` events of its run log. The sum is not known (no value) WHEN no event has tokens or the sum is 0. `railhand lead status` (AC-707.4) and the pull request report (AC-412.2) SHALL use this sum, and the story record (`StoryRecord`) SHALL NOT change. A token number SHALL be written as plain text with the words `input`, `output`, `cache read` and `cache write`, with groups of three digits and without a money sign.
- AC-608.10 THE run counts of a story SHALL be computed from the `agent-run-end` events of its run log: `total` is the number of `agent-run-end` events, `repairs` is the number whose unit prompt ID is `repair-result` (the second `:`-separated part of `unit`, or `promptId` when `unit` has no `:`), and `failed` is the number whose `status` is not `completed` or whose `resultValid` is `false`. WHEN the run log has no `agent-run-end` event, the counts SHALL be not known (no value). `railhand lead status` (AC-707.5) and the pull request report (AC-412.3) SHALL use these counts, and the story record (`StoryRecord`) SHALL NOT change. The counts SHALL be formatted as plain text with grouped numbers: `<total> run` or `<total> runs`, followed by `, <repairs> repair` or `, <repairs> repairs` when `repairs` is over 0, and `, <failed> failed` when `failed` is over 0.
- AC-608.11 WHEN `localModel.roles` is set (mixed mode, D-101), AC-608.1 to AC-608.6 SHALL apply per run based on the role of the unit:
  - A role listed in `localModel.roles` runs locally: gets `input.localModel`, local model resolution, only `localModel.apiKeyEnv` (cloud credentials dropped even when in `agent.buildCredentials`), `NO_PROXY`, `localModel` in `agent-run`, cost 0, and skips the pre-unit budget check.
  - A role not listed in `localModel.roles` runs in the cloud: gets no `input.localModel`, cloud model resolution, cloud `authEnv` (and not `localModel.apiKeyEnv`, unless the cloud module uses the same variable name), no local `NO_PROXY`, no `localModel` in `agent-run`, real `costUsd`, and normal budget enforcement.
  - `railhand best-practices update` SHALL be refused under AC-608.5 only when `architect` is a local role.
  - The Team Lead advisor SHALL get no cost check (AC-703.5) WHEN the role of `lead-triage` is local.
  - `ModuleContext.localModel` SHALL carry `roles` to the selected agent module.

## 3. Design

### 3.1 Units and the run service

`UnitRunner.run(unit: UnitInput): Promise<UnitResult>` is the one entry for the workflow, the gates, the knowledge service and the Team Lead advisor. `UnitInput`: story key, part number (optional), prompt ID, round, variables, context files, base folder, checkout (optional), untrusted checkout flag, profile env, limits, extra skills, stop signal and an extra result check (AC-601.3). The unit ID is `<story key>[-<NN>]:<prompt id>:<round>`. `UnitResult`: the typed result with its cost, or a failure with an outcome, an `OrchError` (kind as in AC-601.3) and the result that only the extra check refused (AC-503.3). `run` rejects for an unknown prompt, a missing variable and an unsafe checkout.

### 3.2 Tool profiles per prompt kind

| Profile | Prompts | Allowed |
|---|---|---|
| `read-only` | analyze, review, write and fix of spec and plan, `write-pr-description`, `lead-triage`, `analyze-repository`, `refresh-knowledge`, `fix-profile` | Read, search, write only `result.json` in the run directory |
| `edit-build` | `implement-part`, `fix-gate`, `fix-findings`, `resolve-conflicts`, `handle-pr-comment` | Read, edit and write in the checkout, run commands (build, tests), write `result.json` |
| `web-research` | `update-best-practices` | Read, web search, web fetch, write `result.json` |

A prompt that is not in this table, for example the prompt of a plugin review check, gets `read-only`. `repair-result` runs with the profile of the failed run. Write and fix prompts of the spec and plan write their documents into `result.json` (fields `content`, `plan`), so they need no file writes.

### 3.3 Prompt file front matter

```markdown
---
id: analyze-requirements
version: 3
description: Checks a story against the Definition of Ready
role: architect
skills: []
outputSchema: requirements-review
variables: [issueKey, issueText, comments, repoKnowledge]
---
```

Known variables: `issueKey`, `issueText`, `comments`, `repoKnowledge`, `glossary`, `spec`, `specPart`, `plan`, `tasks`, `findings`, `gateResults`, `failedCommand`, `logExcerpt`, `diff`, `conflictedFiles`, `newCommits`, `reviewTarget` (`part` or `pull-request`), `pullRequest`, `incident`, `currentFile`, `gitLog`, `technology`, `versionLine`, `maxFileKb`, `leadHint`, `extraContext`, `result`, `validationErrors`. `result` and `validationErrors` are for `repair-result` only. `previousRun` is not a prompt variable, the renderer writes it as its own section.

### 3.4 File layout

| File | Content |
|---|---|
| `src/runs/unit-runner.ts`, `launch.ts`, `prepare.ts`, `evaluate.ts`, `result.ts`, `watchdog.ts`, `profiles.ts`, `unit-id.ts`, `types.ts`, `run-types.ts` | FR-601, FR-602 |
| `src/runs/run-dir.ts` | Run directory, context files |
| `src/prompts/store.ts`, `files.ts`, `front-matter.ts`, `sources.ts`, `render.ts`, `variables.ts`, `checks.ts`, `effort.ts` | FR-603, FR-604 |
| `src/prompts/roles.ts`, `skills.ts`, `run-skills.ts`, `src/engine/boot.ts` | FR-604, FR-605 |
| `src/runs/sandbox.ts`, `wrappers.ts`, `wrapper-dir.ts`, `guard.ts`, `git-state.ts`, `git-state-file.ts`, `git-guard.ts`, `remote-refs.ts`, `index-marks.ts`, `src/platform/safe-git.ts`, `git-config.ts`, `push-repository.ts`, `nested-repositories.ts`, `src/engine/token-hosts.ts` | FR-606 |
| `src/runs/review-checks.ts` | FR-607 |
| `src/runs/local-env.ts`, `src/local-model/` | FR-608 |
| `e2e/harness/fake-local-model-server.ts`, `e2e/fast/local-model.test.ts`, `e2e/plugins/fake-agent/src/index.ts` (added lines) | T-55. TC-2222 |

### 3.5 Test seams

| Unit | Signature | Test doubles |
|---|---|---|
| Unit runner | `new UnitRunner(agent: AgentRunner, store: PromptStore, deps: UnitRunnerDeps)` | `FakeAgentRunner` of core-testkit |
| Renderer | `render(template: string, vars: Record<string, string>): string` | none |
| Prompt checks | `checkPrompts(store, needs: PromptNeeds, schemas): StartError[]` | fixture pack in `test/fixtures/pack/` |
| Sandbox env | `buildAgentEnv(base: Record<string, string>, allow: EnvAllow): Record<string, string>` | none |
| Wrappers | `writeWrappers(dir: string, platform: NodeJS.Platform, realGit: string): Promise<void>` | temp folder |
| No proxy | `withLocalNoProxy(env: Record<string, string>, baseUrl: string): Record<string, string>` | none |
| Budget | `budgetCheck(story, unit, cfg, others?)` with `unit.local` and `cfg.localModel` | none |

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-601 | AC-601.1 | a unit with 2 context files and 2 skills | run | run directory has `prompt.md`, `context/` with 2 files, `output-schema.json`, skills folder |
| TC-602 | AC-601.2 | fake agent writes valid JSON to stdout but no `result.json` | run | failure kind `agent` |
| TC-603 | AC-601.3 | first result invalid, repair valid. Second case: both invalid. Third case: an empty file, a file of spaces and a file over 5 MB | run | first: success after one repair run. Second: failure after exactly 2 runs. Third: failure after exactly 1 run |
| TC-604 | AC-602.1 | fake agent silent for 11 minutes, `stallMinutes: 10`, fake clock. Also a silent agent while a tool of it runs, then after the tool ended | run | `killTree` called, outcome `stalled`, log saved. No stall while the tool runs, `stalled` after it ended |
| TC-605 | AC-602.2, AC-602.3 | fix round after a stalled run, and a review run | run | the input of the agent has no resume field in both, the session ID of the good run is returned for the log, review uses `read-only` |
| TC-606 | AC-603.1 | two prompt files with id `write-spec` in different folders | start check | error names both paths |
| TC-607 | AC-603.2 | prompt uses `{{foo}}` not in `variables` | start check | error names `foo` and the prompt |
| TC-608 | AC-603.3 | pack with `coreApi: 2`, core is 1 | start check | error |
| TC-609 | AC-603.4 | role charter, `extraContext` and `leadHint` set | render | the parts appear in the order of AC-603.4 |
| TC-610 | AC-603.5 | a run | run log | one event with prompt ID, version, pack, hash, role, skill hashes |
| TC-611 | AC-604.1, AC-604.4 | role file `model: a`, config `roles.quality-engineer.model: b`, agent with `model` capability | run | model `b` |
| TC-612 | AC-604.2 | override sets `review-spec` role to `architect` | start check | error names the pair |
| TC-613 | AC-604.3 | role file of `developer` with the extra key `tools: [web]` | start | start fails with "unknown key tools" (role files are strict). Without the key, `implement-part` runs with `edit-build` and no web tool |
| TC-614 | AC-605.1 | skill with name `x` in folder `y`, and one with 501 lines | start | two errors. A valid skill copied once, second start copies nothing |
| TC-615 | AC-605.2, AC-605.3 | agent with `skills.dir: .claude/skills`, and one without the capability | run | skills in `<run dir>/.claude/skills/`. Second: list in `prompt.md` |
| TC-616 | AC-605.4 | skill with `scripts/` in a review run | run | `prompt.md` says scripts cannot run, tool profile `read-only` |
| TC-617 | AC-606.1, AC-606.2 | `process.env` with `PATH`, `PATHEXT`, `GITHUB_TOKEN`, `GH_PAT`, `MY_API_KEY`, `KEYBOARD_LAYOUT`, `RAILHAND__X`, `ANTHROPIC_API_KEY` (agent credential) | `buildAgentEnv` | kept: `PATH`, `PATHEXT`, `ANTHROPIC_API_KEY`. `KEYBOARD_LAYOUT` is not on the allowlist, so it is dropped too |
| TC-618 | AC-606.3 | wrappers on the current system (run in CI on all three) | `git commit -m x`, `git status`, `gh pr list` through the wrapper | exit 1, exit 0, exit 1 |
| TC-619 | AC-606.4 | checkout created from a URL with a token | checkout | `git remote get-url origin` has no `@` user part |
| TC-620 | AC-607.1, AC-607.2 | a review check returning one `HIGH` finding | Gate 6 | finding added, no other result changed |
| TC-621 | AC-606.6 | a fake read-only run that edits `src/A.kt` and writes `notes.txt` in the run directory | run | `src/A.kt` restored, `notes.txt` deleted, failure kind `agent` |
| TC-622 | AC-606.7 | the environment of a checkout with the token variables | a local git call, `fetch` and `push` | the local call has no `GIT_CONFIG_*` token variable, `fetch` and `push` keep them |
| TC-623 | AC-606.7 | a rebase stopped by a conflict, an agent adds an `exec` line to the todo list | `continueRebase`, and the git state guard | the call is refused and the command does not run, a plain todo list goes on, the guard restores the todo list |
| TC-624 | AC-606.7 | a global git config with `http.sslVerify = false` | `safeGit config --get http.sslVerify` | `true` |
| TC-625 | AC-604.1, AC-604.4, AC-604.5 | role file `effort: low`, config `roles.developer.effort: high`, `agent.effort: medium`, then the word `default` in the config of one role, `agent.model: m` and a role without model | resolve the role | `high` for the developer, `low` for the role with the file value, `medium` for a role with none, no effort for `default`, the model of `agent.model` only for the role without model, and the word `default` gives none |
| TC-626 | AC-604.4, AC-604.5 | agent with `effortLevels`, and one without, a role with an effort | run, then the run log | the input has `effort` only for the agent with levels, and the `agent-run` event has the same `effort` |
| TC-627 | AC-604.6 | levels `low`, `medium`, `high` and `roles.developer.effort: extreme`, an unknown `agent.effort`, a role file with an unknown effort, an agent without levels | start check | an error for each, with the key and the known levels. The word `default` and an empty effort pass. An agent without levels ignores `agent.effort` and refuses the effort of a role |
| TC-468 | AC-604.45 | a plugin review check with the role `architect` in the manifest and a prompt with the role `quality-engineer`, and one with the same role in both | start | first: exit code 2, and the error names the plugin, the check, the prompt file and both roles. Second: no error of the check |
| TC-469 | AC-604.45 | a plugin review check with the same role in both, and a file in `prompts.overrideDir` that replaces its prompt with another role, then one that keeps the role | start | first: exit code 2, and the error names the override file and both roles. Second: no error of the check |
| TC-628 | AC-602.4 | a part with a checkout that has an uncommitted file, and the last outcome of `implement-part` is `stalled`, then `crashed` for `fix-gate`, then `failed`, then a good run, and a prompt that is not one of the three | the unit input of the next run | `previousRun` names the status and the file for the first two, and is empty for `failed`, for the good run and for the other prompt. `prompt.md` has the section "Earlier run of this unit" only when `previousRun` is not empty |
| TC-629 | AC-608.1 | `FakeAgentRunner` with `localModelApis: [anthropic-messages]`, a `splash` target with `local-model-1`, a unit with a repair run, and an advisor run | run | 3 inputs, each with the target and `model: local-model-1`. Only the context of the agent module has `localModel` |
| TC-630 | AC-608.2 | `claudeCode.authEnv: ANTHROPIC_API_KEY`, `localModel.apiKeyEnv: SPLASH_API_KEY`, `agent.buildCredentials: [ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN, NPM_TOKEN]`, and all four variables in `process.env`. Then platform `win32` with the names `anthropic_api_key` and `Claude_Code_OAuth_Token` | build the run environment | `SPLASH_API_KEY` and `NPM_TOKEN` are kept, `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN` are dropped. On `win32` both names in other case are dropped too |
| TC-631 | AC-608.3 | `HTTPS_PROXY=http://proxy.yourcompany.example:3128` and `NO_PROXY=internal.yourcompany.example` with `http://127.0.0.1:8000`, then `https://llm.yourcompany.example`, then `NO_PROXY=*`, then `no_proxy=" a.yourcompany.example , a.yourcompany.example,,localhost"` and no `NO_PROXY`, then `http://[fd00::5]:8000`, then no proxy variable | `withLocalNoProxy` | `internal.yourcompany.example,127.0.0.1,localhost,::1` in `NO_PROXY` and `no_proxy`, then `llm.yourcompany.example` added, then `*` unchanged, then `a.yourcompany.example,localhost,127.0.0.1,::1` in both, then `fd00::5` added, then nothing changed |
| TC-632 | AC-608.4 | `limits.maxStoryCostUsd: 0.01`, `agent.maxCostUsd: 10`, and the module reports `costUsd` 0.5. The same story without `localModel` | tick | the unit starts, the story cost stays 0 and there is no note. Without the block: a `LEAD-BUDGET` block |
| TC-633 | AC-608.5 | `claude-code` with `localModel` | `railhand best-practices update java` | exit code 2 with the text of AC-608.5 |
| TC-634 | AC-608.6 | a run with a local model and `apiKeyEnv: SPLASH_API_KEY` | read the run log | the `agent-run` event has `model`, and `localModel` with `provider` `splash` and `baseUrl`, and holds no key |
| TC-635 | AC-608.7 | a fake read-only run that leaves `pi-agent/models.json` and `notes.txt` in the run directory | the read-only guard | `pi-agent/models.json` is accepted, and the run fails for `notes.txt` with kind `agent` |
| TC-636 | AC-601.3 | an extra check that lists a problem for the first valid result and none for the repaired one. Second case: a problem after the repair too. Third case: a first result with an error of the schema | run | first: success after one repair run, and the problem is in the repair prompt. Second: failure after exactly 2 runs with kind `agent` and the problem in the message. Third: the extra check is not called for the invalid result |
| TC-637 | AC-608.8 | a run with `usage` (four numbers), one with only input and output, one without `usage`, a first run with an invalid result and a `repair-result` run with their own usage, a local run, and a module that gives a usage with a negative cache number and an extra key | run, then the run log | the first event has the four keys, the second only two, the third none, the two events of the repair case have each its own numbers, the local run has the tokens, and the last event has only the valid keys |
| TC-638 | AC-608.9 | `agent-run-end` events with tokens (with and without cache fields) and other events with token fields, then no event with tokens, a sum of 0, and values that are not counts | `usageOfEvents`, `formatUsage` | the sum of the first (a cache sum only when an event has the field) and none for the others. The text is `12,345 input, 678 output`, a cache number of 0 is left out, and the text has no money sign |
| TC-639 | AC-608.10 | `agent-run-end` events with completed valid runs, a `repair-result` run (story and part unit IDs), an invalid first result (`resultValid: false`), a crashed run, a stalled run and non-end events, then an empty log | `runStatsOfEvents`, `formatRunStats` | `total`, `repairs` and `failed` match the `agent-run-end` events only, empty log gives `undefined`, and the text formats singular and plural with zero repairs or failed left out |
| TC-640 | AC-608.11 | mixed mode (`localModel.roles: [developer]`) with `agent.model: claude-sonnet-5.5`, cloud `CLOUD_KEY`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN` and local `SPLASH_API_KEY` | run a `developer` unit and a `quality-engineer` unit, and run `budgetCheck` for a local and a cloud ready unit | `developer` runs locally (target, local model, `SPLASH_API_KEY`, cloud keys dropped, `NO_PROXY`, `localModel` logged, cost 0, budget `ok`), `quality-engineer` runs in cloud (no target, cloud model, `CLOUD_KEY`, no `SPLASH_API_KEY`, no `NO_PROXY`, no `localModel` logged, real cost, budget enforced) |
| TC-641 | AC-606.3 | a wrapper folder for `win32`, and a run env on `win32` and `linux` | write the wrappers, build the env | `git.cmd`, `gh.cmd`, `git`, `gh` and `bash-env.sh`. Only `win32` gets `BASH_ENV` |
| TC-642 | AC-606.3 | wrappers on the current system (run in CI on all three) | `git commit`, `gh pr list` and `git status` from `bash -c`, `bash -lc`, `cmd` and PowerShell on Windows, and from `sh` elsewhere | commit and `gh` fail with the block message, status passes |
| TC-643 | AC-606.8 | a system config with `http.sslBackend`, `http.sslCAInfo` and `core.autocrlf`, then a global `http.sslBackend` | `safeGit config --get` | the two TLS keys are seen, `core.autocrlf` is not, the global value wins |
| TC-644 | AC-606.1 | an environment with the Windows variables, `GITHUB_TOKEN` and `OTHER` on `win32` | `buildAgentEnv` | only the Windows variables are kept |
| TC-645 | AC-603.4, D-56 | a unit with `untrustedCheckout` and one without, both with a checkout | run | only the first `prompt.md` has `Checkout: <path>`, also in its `repair-result` run |
| TC-646 | AC-607.2, AC-703.3 | a Gate 6 with a core `HIGH` and a plugin `HIGH` finding, then a round that passes with only the plugin finding. Also two failed rounds with other core findings and the same plugin finding | the fix loops of the story | the passed round ends the loop. The plugin finding is not counted and does not come back as a finding of the loop |
| TC-647 | AC-608.11, AC-703.5 | `limits.maxStoryCostUsd: 0.01`, `agent.maxCostUsd: 10` and a failure for the advisor, with a local advisor role. Also `localModel.roles: [team-lead]` and `[developer]` | the Team Lead asks the advisor, and the engine starts | the advisor runs and the story is not blocked. The advisor counts as local only for `[team-lead]` |
| TC-648 | D-37, D-138 | runs that add `.git/commondir` and `.git/config.worktree`, replace `.git` with a file, make a watched folder unreadable, change the config of a submodule, move or add a remote ref, or mark a file with `skip-worktree` or `assume-unchanged`. Also the shared knowledge source clone | the git state guard | each change is undone or the run fails (`permanent` when the state cannot be checked or restored). A mark that was there before stays, and the remote refs of the knowledge source clone are not watched |
| TC-649 | AC-606.7, D-37, D-138 | checkouts with hooks in the config, a `gc.recentObjectsHook`, a partial clone with its own upload-pack program, a `git replace` ref, and proxy and CA keys in the repository config | `safeGit`, `commitAll`, `pushBranch` and the diff of the gates | no program of the repository runs, the partial clone gives a `permanent` error, the diff shows the real content, and only the proxy and CA of the developer are used |
| TC-650 | D-37, D-138 | a checkout with nested repositories and submodules, with and without a program in their config | `safeGit` | no command that looks into such a repository runs (`permanent`), and harmless submodules work |
| TC-651 | AC-606.1 | an input env with `USER` and `LOGNAME` on `darwin` | `buildAgentEnv` | only `USER` is kept |
| TC-660 | AC-606.9 | a checkout with hooks, and config that sends a push to another server (`pushurl`, `insteadOf`, `pushInsteadOf`) | `pushBranch` | the branch reaches the remote of the code host, no program of the checkout runs, the other server gets nothing, the repository of the push is removed, and the checkout has `origin/<branch>` and the upstream |
| TC-661 | AC-606.9, AC-316.3 | a remote branch with a commit of another person, then a folder of an earlier push with its own config | push without and with a lease | the stale push is found, the push with the right lease succeeds, and the old folder has no effect |
| TC-662 | AC-606.10 | a saved git state of an ended process, then a changed config and a new hook | recovery | both are put back, the saved file is removed, a warning is logged |
| TC-663 | AC-606.10 | the same, without a recovery before | the next run in the checkout | the settings are put back before the new state is taken |
| TC-664 | AC-606.10 | a change that cannot be undone, a removed checkout, a check that is still open in this process, a damaged saved file, and a saved path outside `.git` | recovery and the next run | a `permanent` error with the file name and the file stays, the file of the removed checkout is removed, the open check is not touched, and the damaged file and the path outside give "cannot be read" |
| TC-665 | AC-606.10 | a saved state and a changed config | the first tick of a new engine | the config is put back and the saved file is removed |
| TC-666 | AC-606.10 | an agent run, and a read-only run on a checkout with changes | run | the state is on disk during the run, and no file stays after either run |
| TC-667 | AC-606.11 | gate commands that write `.git/config` and a hook | the code gates | each change is put back right after its command, a warning is logged, the gate passes |
| TC-668 | AC-606.11 | `commands.install` that writes the same | the install before an agent run | the change is put back |
| TC-669 | AC-606.11 | profile commands that write the same | the profile check | the change is put back |
| TC-670 | AC-606.12 | a global config with a proxy, a CA file and a URL rewrite, a copy of it, then the file changed to another proxy | `safeGit` with the token variables, and a local call | the call with the token uses the values of the copy, also for a proxy key of the repository, and the local call reads the live file |
| TC-671 | AC-606.12, AC-606.7 | a copy with an empty value and a key without a value | the variables of a call, then `localGitEnv` | the copy comes before the token entries, `git` reads both, and a local call drops all of them |
| TC-672 | AC-606.12 | a running engine, then a changed global config | `gitAuthEnv` of a code host | the values of the engine start |
| TC-673 | AC-606.12 | a global config with and without `includeIf` | take the copy | the copy says whether there is one |
| TC-676 | AC-606.15, D-143 | a unit with and without `agent.loadUserSettings`, one with a repair run | the unit runs | every input of the agent module has `loadUserSettings: true`, or no such key |
| TC-677 | AC-606.16, D-143 | `agent.loadUserSettings: true` and a unit with `untrustedCheckout`, with a repair run | the unit runs | no input has `loadUserSettings` |
| TC-684 | AC-602.1 | fake agent that tells that a tool runs and stays silent, `stallMinutes: 10`, `timeoutMinutes: 30`, fake clock | run | outcome `timeout`, not `stalled` |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-601 | TC-601 to TC-603, TC-636 | T-05, T-59 |
| FR-602 | TC-604, TC-605, TC-628 | T-05 |
| FR-603 | TC-606 to TC-610, TC-645 | T-05 |
| FR-604 | TC-611 to TC-613, TC-625 to TC-627, TC-468, TC-469 | T-05 |
| FR-605 | TC-614 to TC-616 | T-05 |
| FR-606 | TC-617 to TC-619, TC-621 to TC-624 (T-05), TC-641 to TC-644, TC-651 (T-86), TC-648 to TC-650 (T-05), TC-660 to TC-673 (D-141), TC-1310 (AC-606.5), TC-289, TC-290, TC-676, TC-677, TC-1360 to TC-1366, TC-1738, TC-1739 (D-143) | T-05, T-14, T-86 |
| FR-607 | TC-620, TC-646 | T-23 |
| FR-608 | TC-629 to TC-635, TC-2222 (T-55), TC-637, TC-638 (T-63), TC-639 (T-67), TC-640, TC-647 (T-74) | T-55, T-63, T-67, T-74 |
