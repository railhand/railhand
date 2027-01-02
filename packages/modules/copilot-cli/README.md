# @railhand/copilot-cli

Agent module for `railhand` that runs tasks with the GitHub Copilot command line program (`copilot`).

## Why this package exists

`railhand` lets AI coding agents do small, bounded tasks, but the code of the orchestrator controls the flow. Each agent needs an adapter that starts the program, limits its tools, reads its output and reports the result. This module is that adapter for the GitHub Copilot CLI. It is a separate module, so a team with a Copilot license can choose it and the core does not depend on one vendor.

## What it does

- Starts `copilot` as a subprocess for each task. It uses no SDK.
- Limits the tools by the task: read only and web research runs deny the shell, edit and build runs allow all tools.
- Keeps a run away from your own settings of the Copilot CLI and from programs that a checkout can name, see [Isolation of a run](#isolation-of-a-run).
- Passes a short prompt that points to `prompt.md` in the run folder, and makes the skills of the run visible to the CLI.
- Reads the event stream and reports an outcome to the engine: completed, failed, crashed, timeout, stalled or waiting for input.
- Supports a model choice.
- Checks the setup with `railhand doctor`: it starts `copilot --version`. It never warns about a version.
- Works in `local` mode only. It cannot enforce a turn limit, because the CLI has no flag for it. It limits the cost with `--max-ai-credits` and reports the cost of each run in USD.

## Install

This module is part of the `railhand` command. The package `@railhand/cli` lists it in its `dependencies`, so you need no extra step. To install the command, follow the [README of the cli package](../../cli/README.md).

You also need the `copilot` program on your `PATH` and a Copilot license, and you must log in once with `copilot login`. The Copilot CLI is not part of this repository.

To work on the code, use Node.js 24.12 or newer and run this in the repository root:

```bash
npm ci --ignore-scripts
```

On a Mac with an older default Node.js, run `export PATH=/opt/homebrew/bin:$PATH` first.

## Configure

Select the module in your config file (`~/.railhand/config.yaml`). These lines are a part of a config. A `local` config also needs `user.name`.

```yaml
mode: local
modules:
  agent: copilot-cli
copilotCli:
  command: copilot   # optional. Program name on PATH, or an absolute path
  extraArgs: []      # optional. Added at the end of every call
```

The module needs no secret. It uses your Copilot login (see [Isolation of a run](#isolation-of-a-run)). You can omit the `copilotCli` block, because all keys have defaults.

Three more keys are optional and have no value by default: `copilotCli.toolFlags`, `copilotCli.authPatterns` and `copilotCli.transientPatterns`. They let you follow a change of the `copilot` program without a new version of the module. See [Settings that follow the CLI](#settings-that-follow-the-cli). For the details and the limits, see [Configuration reference](#configuration-reference) and [Limits per system](#limits-per-system).

## Make changes

Code is in `src/`. The main files:

- `index.ts` (provider and exports), `config.ts` (config schema), `runner.ts` (`createCopilotRunner`)
- `args.ts` (builds the argument list, pure), `stream.ts` (reads the event lines, pure), `outcome.ts` (outcome rules, pure)
- `isolation.ts` (the config folder, the working folder and the environment of a run), `check.ts` (`doctor`), `flags.ts` (the free flag check of `doctor`), `usage.ts` (the cost from the usage file of the CLI)
- `test/helpers/` (a fake `copilot` program), `test/fixtures/<cli version>/` (event streams)

Write the test first. Start the test name with its test case ID, see the root [AGENTS.md](../../../AGENTS.md). Tests never start the real `copilot`. The rules for this package are in [AGENTS.md](AGENTS.md). This module does not import another module, so its runner code is a copy of the pattern of `claude-code` on purpose.

A typical change is support for a new CLI version or a changed flag. Change `args.ts` or `stream.ts` with a test first. The module has no list of supported versions. See [Recording the fixtures](#recording-the-fixtures-human-gate).

## Check and build

Run these from the repository root:

```bash
npm run typecheck -w @railhand/copilot-cli
npx eslint packages/modules/copilot-cli
npm test -w @railhand/copilot-cli
npm run build -w @railhand/copilot-cli
```

Run one test file:

```bash
node --test --conditions=source packages/modules/copilot-cli/test/<file>.test.ts
```

## Documentation

The user pages of this module are in `docs/`. Read them in this order.

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the module does, its port and modes, where it fits and what you need |
| [docs/configuration.md](docs/configuration.md) | The `copilotCli` keys, the core keys that the module uses, the environment variables and the login |
| [docs/how-it-works.md](docs/how-it-works.md) | The main flow of a run, the arguments, the outcomes, the files and the limits and safety rules |
| [docs/troubleshooting.md](docs/troubleshooting.md) | What `railhand doctor` prints and the causes and fixes of common problems |

## Package facts

| Field | Value |
|---|---|
| Kind | Module (plugin). Module ID `copilot-cli`, port `AgentRunner`. |
| Modes | `local` |
| Milestone | M4 |
| License | Apache 2.0 |
| Spec | [agent-modules.md](../../../docs/spec/packages/agent-modules.md) |

The module starts `copilot` as a subprocess (no SDK) and follows the run contract and the sandbox of the engine.

Capabilities: `model`, `effortLevels` (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`), `skills: { dir: "skills" }` (the engine puts the skills into `<runDir>/skills`, the module sets `COPILOT_SKILLS_DIRS`, D-13). `costReport` (D-12, the cost comes from the usage file of the CLI), no `webSearch`. Mode: `local` only.

The CLI refuses an unknown option with exit code 1. The flags of all three profiles were checked against `copilot` 1.0.122, and the flags of the isolation against 1.0.129 (see [Recording the fixtures](#recording-the-fixtures-human-gate)).

Each run calls `copilot -p "Read <runDir>/prompt.md and follow the instructions in it." --add-dir <runDir> --output-format json --no-ask-user`, with the flags of the [isolation](#isolation-of-a-run), with `--model` and `--reasoning-effort` (the effort of the role, D-63) when set, `copilotCli.extraArgs` at the end, and the environment variable `COPILOT_SKILLS_DIRS=<runDir>/skills`. The prompt is short because the Windows command line has a length limit. Nothing goes to stdin.

| Tool profile | Extra flags |
|---|---|
| `read-only` | `--deny-tool shell --allow-tool write` |
| `web-research` | `--deny-tool shell --allow-tool write --allow-tool url` |
| `edit-build` | `--allow-all-tools` |

The permission rule kinds of the CLI are `shell`, `write`, `read`, `url`, `memory` and the names of MCP servers (`copilot help permissions`). The config key `copilotCli.toolFlags` replaces the flags of one profile. It does not replace the flags of the isolation.

## Isolation of a run

A run must not load your own settings, skills, plugins and MCP servers (AC-606.5), and a checkout must not start programs that the tool profile does not allow. The CLI loads many things by itself, so each run gets this setup (AC-1304.8 to AC-1304.10, D-127).

With [`agent.loadUserSettings`](../../core-engine/docs/guide/agent-settings.md) the run uses your own config folder and its normal working folder (AC-1304.23). The flags and the other variables of the table stay. The CLI then also uses your trusted folders and saved permissions, and in a trusted folder it runs the hooks and MCP servers of the checkout. A review request stays isolated. Not checked with a real run of the CLI.

| What | How |
|---|---|
| Your own MCP servers, hooks, skills, agents, instructions, plugins, trusted folders, saved permissions and past sessions | `COPILOT_HOME` is a new folder of the run below `<workDir>/modules/copilot-cli/runs/`. It is removed after the run |
| The connectors of your GitHub account (services that you connected to it) | The `settings.json` of the run has `connectors: false` |
| The built-in GitHub MCP server | `--disable-builtin-mcps` |
| The copy of the session history to your GitHub account (on by default) | `--sync-session=off` |
| Tools that can start a program of the checkout, reach GitHub or read your past sessions in the cloud | `--excluded-tools=lsp,task,run_dynamic_workflow,dynamic_workflows_manage,lexical_code_search,semantic_code_search,session_store_sql` |
| Hooks, MCP servers, plugins and settings of the checkout | The folder is not trusted. `COPILOT_ALLOW_ALL=false`, because the value `true` trusts it |
| Extensions of the checkout | `GITHUB_COPILOT_PROMPT_MODE_EXTENSIONS=false` |
| The login shell of your profile | `COPILOT_DISABLE_LOGIN_SHELL_ENV=1` |
| Skills and agents of the folders above the run folder (for example `~/.agents/skills`) | A run without a checkout starts in an empty git repository of the run |
| A review request (the checkout of another person) | The run starts in an empty git repository too, with `--no-custom-instructions`. It reads the checkout through a saved directory permission, so nothing of the checkout is loaded |

A run in the checkout of a story still loads the instructions (`AGENTS.md`, `.github/copilot-instructions.md` and the other files that the CLI knows) and the skills of this repository. They are files of your team, as for `claude-code`.

What the module copies from your own folder (`COPILOT_HOME` of the run environment, else `~/.copilot`), and nothing else:

- from `config.json`: `loggedInUsers`, `lastLoggedInUser`, `authTokens` and `copilotTokens`. The token is in the system keychain. `authTokens`, or `copilotTokens` of an older sign-in, holds it only on a computer without a keychain.
- from `settings.json`: `proxyUrl`, `proxyKerberosServicePrincipal`, `deniedUrls` and `autoUpdate`.

The module adds `connectors: false` to the `settings.json` of the run.

So your own `model`, `effortLevel`, `fusionTier`, sandbox and other settings do not apply to a run. Set the model with `agent.model`. To keep the shell sandbox of the CLI in code runs, add `--sandbox` to `copilotCli.extraArgs` (not checked). Models that you added with `/model` (`providers.json`) are not used. The files are written with mode 0600 and removed after the run. When the orchestrator is killed, the folder of that run stays until the same unit runs again.

Checked with the CLI 1.0.129 on 2026-12-31:

- Without these settings, a run started the personal MCP servers and hooks, loaded personal skills, agents, instructions and plugins, and connected the built-in GitHub MCP server.
- In a folder that is not trusted, the CLI skips hooks and MCP servers of the checkout. It still started the command of `.github/lsp.json` when the agent used the `lsp` tool, also with `--deny-tool shell`. It started the `mcp-servers` of a custom agent of the checkout when the agent used the `task` tool.
- When a parent folder of the checkout was trusted by the user, the hooks, the MCP servers and a plugin of the checkout ran.
- The shell tool read the login shell. A variable of `~/.bash_profile` reached the agent, and the `PATH` of the profile came before the `git` wrapper.
- `--add-dir <checkout>` loads the skills and agents of the checkout, so the module does not use it for a review request. `permissions-config.json` with `allowed_directories` gives file access only. This file format is not documented. When a newer CLI changes it, the CLI refuses the reads of a review, and nothing of the checkout is loaded.
- A sign-in of `copilot login` is found in the new folder only with the keys of `config.json`. Without them the CLI asks `gh`, and the engine blocks `gh`.
- The tool `session_store_sql` sends the query of the model to the cloud session history of your account. It needs no permission, also in a read-only run. It was found with a fake model and a fake GitHub API. With the tool excluded, the CLI answers that the tool does not exist and sends no request.
- The CLI can ask the connectors service of your account at the start of a run, when GitHub turns this feature on. With `connectors: false` it does not ask. This was checked with the feature flags of the CLI turned on and a fake GitHub API.
- Memory of your account is off in a run without questions, unless `copilotCli.extraArgs` has `--enable-memory`.

Not checked: Linux and Windows.

## Configuration reference

```yaml
modules: { agent: copilot-cli }
copilotCli:
  command: copilot   # default "copilot". Program name on PATH, or an absolute path
  extraArgs: []      # default []. Added at the end of every call
  # The next keys have no value by default. Each one is optional.
  # toolFlags:                             # replaces the flags of a profile (keys read-only, edit-build, web-research)
  #   read-only: [--deny-tool, shell, --allow-tool, write]
  # authPatterns: ["please sign in"]       # error texts that give a permanent error
  # transientPatterns: ["service is busy"] # error texts that give a transient error
```

All keys are optional. The block is strict, an unknown key stops the start. The core keys `agent.timeoutMinutes` and `agent.stallMinutes` apply. `agent.maxTurns` does not apply. `agent.maxCostUsd` becomes `--max-ai-credits` (see limits). The CLI also has the flag `--log-level`, which the module does not use.

### Settings that follow the CLI

Decision D-86 adds these optional keys. They have no value until the config sets them.

- `copilotCli.toolFlags` is an object with the keys `read-only`, `edit-build` and `web-research`. Each key is a list of CLI flags that replaces the flags of that profile. For example, a user can replace `--allow-all-tools` with `--allow-tool 'shell(npm:*)' --allow-tool write` in code runs. Keep `--allow-tool write`, because without it the agent cannot edit files or write `result.json`.
- `copilotCli.authPatterns` and `copilotCli.transientPatterns` are lists of regular expressions as text. Each has at most 200 characters, is checked at the start and is matched without regard to case. A text of an error that matches `authPatterns` gives a `permanent` error. A match with `transientPatterns` gives `transient`. The patterns are added to the built-in rules and never remove one. A good use is a wrapper that prints a new login text of a new CLI version.

A config that replaces flags can make a run weaker or stronger. The read-only guard of the engine still applies. `extraArgs` and `toolFlags` can also weaken the [isolation](#isolation-of-a-run), for example with `--trust-folder` or `--add-dir`. Each key has an environment form, see [the configuration page](docs/configuration.md#environment-variables-and-secrets).

## Credentials

The module has no secret. It uses the Copilot login of the developer (`copilot login`). The module runs in `local` mode only.

Each run has its own config folder, and the module copies the sign-in into it (see [Isolation of a run](#isolation-of-a-run)). The sandbox of the engine passes only a short list of variables, so a variable such as `COPILOT_HOME` or `COPILOT_SYSTEM_PROXY` of your shell reaches the CLI only when `agent.buildCredentials` names it.

The CLI can also read a token from an environment variable. The order of precedence is `COPILOT_GITHUB_TOKEN`, then `GH_TOKEN`, then `GITHUB_TOKEN`. The engine passes such a variable to the CLI only when the config lists its name in `agent.buildCredentials`. Without that, the sandbox of the engine hides it. A test with a wrong `COPILOT_GITHUB_TOKEN` did not fail, because the CLI kept its stored login. So a login by variable alone was not tested.

## `doctor`

`check()` runs `copilot --version` and:

- fails when the program cannot start,
- reports the version and never warns about it,
- warns for each flag that this CLI does not know (AC-1307.6). For each flag of `buildArgs`, `copilotCli.extraArgs` and `copilotCli.toolFlags` it runs `copilot <flag> --help`. A known flag gives the help text or an error about its value, an unknown flag gives "unexpected argument". The call starts no model run and costs nothing. The result stays `ok`.

It does not call the network, so it cannot tell whether the developer is logged in. A missing login shows at the first run as an error of kind `permanent`.

## Limits per system

- Needs the `copilot` CLI on `PATH` (or `copilotCli.command`) and a Copilot license.
- The CLI has no flag for a turn limit, so `AgentRunInput.maxTurns` is not enforced. `timeoutMs` and `stallMs` are. The module passes both to `ctx.exec`, which stops the process. The stall time does not count while a tool runs (between `tool.execution_start` and `tool.execution_complete`), except while a permission request has no answer.
- **Cost limit (AC-1304.7).** The module passes `--max-ai-credits <n>` with `n = max(30, ceil(maxCostUsd * 100))`, because the CLI accepts at least 30 credits (0.30 USD) and 1 credit is 0.01 USD. A lower `agent.maxCostUsd` still gives 30. The CLI refuses a value below 30 with "Use at least 30 AI credits" (checked with 1.0.125).
- **At the limit (AC-1304.11).** The limit is soft. In a run of 1.0.129 the CLI turned the tools off near 30 credits, the last answer went up to 33.2 credits, and the CLI ended with exit code 0. Only the event `session.warning` with `session_limits` says it. When `result.json` is missing, the module reports an error of kind `permanent` that names the limit, so the Team Lead blocks the story and does not try again. When the file exists, the run is `completed` and the engine checks the file.
- **Cost report (AC-1304.6, D-12).** The module passes `--usage-output-file <runDir>/copilot-usage.json`. The CLI writes this file at the end of a run, also when the run ends with an error. The module reads `totalNanoAiu` and sets `costUsd = totalNanoAiu / 1e11` (1 credit is 0.01 USD, so 1 USD is 1e11 nano credits). An error that the module throws has the same number in `details.costUsd`. The file has `aiCreditsStatus` (`complete` in all recordings with a model call). A run without a model call has the value 0 and no status. A status other than `complete`, a missing file or a file with no number gives one warning line in `agent.log`, and the module still reports the number when there is one. The module reads the file only when it is a regular file, so a link or a pipe of the agent is never opened. The module removes the file before the start, so a file of an earlier try is never counted. It removes the file again after the run, because the read-only guard of the engine refuses a new file in the run folder. The cost of a killed run is usually missing, because the CLI writes the file only at a normal end. Plans on the old billing (premium requests) may give no credits, and then the cost stays unknown.
- A newer CLI can add a tool or a kind of file that runs a program. The module excludes the tools that it knows, see [Isolation of a run](#isolation-of-a-run).
- The CLI has no reliable read-only flag. `read-only` and `web-research` runs deny `shell`, but the `write` tool is allowed so the agent can write `result.json`. The read-only guard of the engine (D-31) reverts any other change.
- An `edit-build` run uses `--allow-all-tools`. The agent can call the real `git` (D-29), and the engine guards against this.
- A session ID in the output goes to the outcome, for the log only. No run continues a session.

## Troubleshooting

- Error kind `permanent` with a login text: run `copilot login` once. When you use your own config folder through `COPILOT_HOME`, name the variable in `agent.buildCredentials`.
- Error kind `permanent` with `Copilot reached the AI credit limit of the run`: raise `agent.maxCostUsd`, or make the task smaller. Then resume the story.
- Error kind `permanent` with `Access denied by policy settings`: the CLI may not use your account. Check that the account has a Copilot license and that your organization allows the CLI. When `copilot` works in your terminal, your shell may turn off the system proxy with `COPILOT_SYSTEM_PROXY=0`. Then name this variable in `agent.buildCredentials`.
- A review says that it cannot read a file of the checkout: a newer CLI may have changed the permission file, see [Isolation of a run](#isolation-of-a-run). Use `claude-code` or `pi` for reviews until it is fixed.
- Error kind `transient`: the API answered 429 or 5xx, or the text names a rate limit or a network problem. The engine retries by its rules.
- Error kind `permanent` with `Copilot model problem: Execution failed: Model "<name>" is not available.`: the model of `agent.model` or of a role is not available for your account. The CLI ended with exit code 1. Use another model, or `auto`, which lets the CLI choose.
- Outcome `completed` with `tools denied by the CLI: shell`: the CLI refused a tool because of a rule such as `--deny-tool shell`. The run goes on. Check `result.json`.
- Outcome `waiting-for-input`: the agent asked a question, or a tool needed a permission that no flag allows. Read `agent.log` in the run directory and change the prompt or `copilotCli.extraArgs` (for example `--allow-tool 'shell(git status)'`).
- Outcome `crashed`: the CLI ended with a non-zero code and no error event. Read `agent.log`.

## Chosen details

The spec leaves these details open. Each one was chosen as the simplest solution that changes no contract, test or gate.

- **Config shape.** `configSchema` is `{ copilotCli: { command, extraArgs, toolFlags?, authPatterns?, transientPatterns? } }`. `command` and `extraArgs` have defaults, the other keys have none, so `{}` is valid. `extraArgs` is an addition to the spec block, as in `claude-code`.
- **`--allow-tool write` for `read-only` and `web-research`.** In `-p` mode a tool without permission is denied, so the agent could not write `result.json`. The write rule is not limited to one path, because the path syntax of the CLI is not verified. The guard of the engine is the real protection (D-31). `web-research` also gets `--allow-tool url` for web fetch. The CLI 1.0.122 accepts both flags (checked on 2026-12-12). The kinds `write` and `url` are in `copilot help permissions`. A run that used them to change files or fetch pages was not recorded.
- **Event names.** The public docs list the events of the Copilot SDK (`assistant.message`, `assistant.turn_start`, `session.error`, `permission.requested`, `permission.completed`, `user_input.requested`) and a final `result` event. The parser reads those names and the `result` fields `sessionId`, `exitCode` and `usage.premiumRequests`. The recorded runs of 1.0.115 and 1.0.122 hold the `result` event and the event `session.error`. The events `permission.requested` and `user_input.requested` were not seen in a real run. They come from the public docs.
- **Turns** are the number of `assistant.turn_start` events, else of `assistant.message` events.
- **Waiting for input.** A `user_input.requested` event stops the process at once. A `permission.requested` event without a `permission.completed` answer gives `waiting-for-input` when the CLI ends or stalls. A denied permission does not stop the run. The denied kinds go into the `message` of a completed outcome. A tool that a rule of the CLI denied in a run without questions has no permission event. The CLI 1.0.122 sends a `tool.execution_complete` event with `success: false` and the text ``Permission to run this tool was denied due to the following rules: `shell` ``. The module reads the rule from that text (AC-1304.4). A run with `--deny-tool shell` ended with exit code 0.
- **Errors.** A `session.error` with status 429 or 5xx, or with a rate limit or network text, throws kind `transient`. The network texts are the same as in `claude-code` and `pi`, for example `ECONNRESET`, `ENOTFOUND` or `fetch failed`, and they also count on stderr. Status 401 or 403, or a login text, gives `permanent`. A text that says that the model itself is not available, not found, unknown or does not exist gives `permanent` too (AC-1304.5). The words "unknown error" near the word "model" do not count. The CLI 1.0.122 sent `session.error` with `Execution failed: Model "gpt-5-mini" is not available.` and ended with exit code 1. The texts of `copilotCli.authPatterns` and `copilotCli.transientPatterns` are added to the built-in texts. A text of the transient rules is checked before the login rules and the model rule. A login text in the last three lines of stderr, without an error event, is `permanent` too. Other errors give `failed`. A non-zero exit code without an error is `crashed`, and the message has the last three lines of stderr. Exit code 0 without a `result` event is `failed`.
- **`agent.log`** is opened in the run directory when the run starts. The module appends each stdout and stderr line at once, so a run that is killed keeps its log.
- **Skills are not checked.** The CLI output has no list of loaded skills, so the module cannot check them as `claude-code` does.
- **`version()` and `check()`** pass no `env` to `exec`. The text `GitHub Copilot CLI 1.1.3.` gives the version `1.1.3`.
- **Fixture folders.** `test/fixtures/1.0.115/`, `1.0.122/`, `1.0.125/` and `1.0.129/` are real recordings. `1.0.122` was recorded on 2026-12-12, `1.0.125` on 2026-12-13 (a good run and a run with an unknown model, each with its usage file `*.usage.json`) and `1.0.129` on 2026-12-31 (a good run and a run that reached the credit limit, both trimmed, with their usage files). `test/fixtures/1.1.3/` is hand written from the public docs. `1.1.3` is the version that the docs name, and it is an assumption. The folder stays for the error cases that were not recorded (D-26).
- **Review requests.** WHEN `AgentRunInput.untrustedCheckout` is true, the run starts outside of the checkout (see [Isolation of a run](#isolation-of-a-run)). The module does not refuse a checkout, because nothing of it is loaded.
- **The excluded tools** also turn off the built-in subagents of the CLI (`task`), as `claude-code` has no tool for them either. The agent does the work itself.
- **Fake CLI for tests.** `test/helpers/fake-cli.mjs` prints fixture lines. The helper installs it as `copilot` (POSIX) or `copilot.cmd` (Windows). The tests use the `exec` of `testModuleContext` from `core-testkit`, which supports `signal`, `onLine` and `stallMs`.

## Recording the fixtures (human gate)

This step needs a person (plan section 4). The folder `test/fixtures/1.0.115/` holds the real output of `copilot` 1.0.115 (Copilot Free): a read-only run, an edit run and a run where the model gave an empty final answer (the CLI exits with 1 then, see AC-1304.3).

The folder `test/fixtures/1.0.122/` was recorded on 2026-12-12 with `copilot` 1.0.122. The runs were small. The files hold a good run (`success.jsonl`), a run with `--deny-tool shell` (`permission-denied.jsonl`) and a run with a model that is not available (`model-unavailable.jsonl`). The long start events were cut and the paths were scrubbed. The test `test/real-runs.test.ts` uses them.

These facts were checked with the real CLI:

- All flags of `buildArgs` are accepted, including `--allow-tool write` and `--allow-tool url`. An unknown option gives exit code 1.
- `--reasoning-effort` takes `none`, `minimal`, `low`, `medium`, `high`, `xhigh` and `max`. The CLI refuses another value with exit code 1.
- A run with `--deny-tool shell` ends with exit code 0. The shell tool is refused and shows up as `tool.execution_complete` with `success: false`. There are no permission events in this mode.
- A model that is not available (`gpt-5-mini` on the account of the recording) gives `session.error` and exit code 1. The value `--model auto` lets the CLI choose a model.
- The program starts with an empty environment, so `check()` works without `env`.
- `--usage-output-file` is accepted in `-p` mode (CLI 1.0.125). The file has `totalNanoAiu` and `aiCreditsStatus`. A good run of 19k tokens cost 103068000 nano credits (0.001 USD). A run that wrote 400 small files in 9 model calls cost 2.05 credits (0.02 USD) with `--max-ai-credits 30` and ended normally. A run with an unknown model wrote the file with `totalNanoAiu` 0 and no `aiCreditsStatus`.
- `--max-ai-credits 5` is refused: "Use at least 30 AI credits".
- What 1.0.129 loads and what it does at the credit limit, see [Isolation of a run](#isolation-of-a-run) and [Limits per system](#limits-per-system).

These facts are not checked: a login by a token variable alone (a wrong `COPILOT_GITHUB_TOKEN` did not fail, because the CLI kept its stored login), a real 429 or 5xx answer, and an edit run with real tools in 1.0.122. The program updates itself often, so the versions change.

The hand-written folder `1.1.3` stays for the error cases that were not recorded. For a new CLI version, a person must:

1. Install the Copilot CLI and log in with their own license.
2. Record one read-only run and one edit run (short, within the budget of D-26) with `--output-format json` into `test/fixtures/<cli version>/`, and save the output of `copilot --version` as `version.txt`.
3. Run `npm run scrub-fixture -- <folder>`.
4. Compare the flags and the event names with this module: `--deny-tool`, `--allow-tool write`, `--allow-tool url`, `--allow-all-tools`, `--no-ask-user`, `--disable-builtin-mcps`, `--excluded-tools`, `--no-custom-instructions`, `COPILOT_SKILLS_DIRS` (a skill must load), the `result` event fields, the permission events, the error events and the `session.warning` of the credit limit.
   Also check the list of tools of the new version for a tool that starts a program, and do the last smoke item of TC-2214 in `e2e/SMOKE.md`.
5. Update the spec note if a flag or event differs (AC-1305.1).
