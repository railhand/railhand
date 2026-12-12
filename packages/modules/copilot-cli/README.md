# @railhand/copilot-cli

Agent module for `railhand` that runs tasks with the GitHub Copilot command line program (`copilot`).

## Why this package exists

`railhand` lets AI coding agents do small, bounded tasks, but the code of the orchestrator controls the flow. Each agent needs an adapter that starts the program, limits its tools, reads its output and reports the result. This module is that adapter for the GitHub Copilot CLI. It is a separate module, so a team with a Copilot license can choose it and the core does not depend on one vendor.

## What it does

- Starts `copilot` as a subprocess for each task. It uses no SDK.
- Limits the tools by the task: read only and web research runs deny the shell, edit and build runs allow all tools.
- Passes a short prompt that points to `prompt.md` in the run folder, and makes the skills of the run visible to the CLI.
- Reads the event stream and reports an outcome to the engine: completed, failed, crashed, timeout, stalled or waiting for input.
- Supports a model choice.
- Checks the setup with `railhand doctor`: it starts `copilot --version` and warns about versions that are not tested.
- Works in `local` mode only. It cannot enforce a turn limit or a cost limit, because the CLI has no flag for them.

## Install

This module is part of the `railhand` command. The package `@railhand/cli` lists it in its `dependencies`, so you need no extra step. To install the command, follow the [README of the cli package](../../cli/README.md).

You also need the `copilot` program on your `PATH` and a Copilot license, and you must log in once with `copilot login`. The Copilot CLI is not part of this repository.

To work on the code, use Node.js 24.12 or newer and run this in the repository root:

```bash
npm ci --ignore-scripts
```

On a Mac with an older default Node.js, run `export PATH=/opt/homebrew/bin:$PATH` first.

## Configure

Select the module in your config file (`~/.railhand/config.yaml`):

```yaml
mode: local
modules:
  agent: copilot-cli
copilotCli:
  command: copilot   # optional. Program name on PATH, or an absolute path
  extraArgs: []      # optional. Added at the end of every call
```

The module needs no secret. It uses your Copilot login. You can omit the `copilotCli` block, because all keys have defaults. For the details and the limits, see [Configuration reference](#configuration-reference) and [Limits per system](#limits-per-system).

## Make changes

Code is in `src/`. The main files:

- `index.ts` (provider and exports), `config.ts` (config schema), `runner.ts` (`createCopilotRunner`)
- `args.ts` (builds the argument list, pure), `stream.ts` (reads the event lines, pure), `outcome.ts` (outcome rules, pure)
- `check.ts` (`doctor`)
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

Capabilities: `model`, `effortLevels` (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`), `skills: { dir: "skills" }` (the engine puts the skills into `<runDir>/skills`, the module sets `COPILOT_SKILLS_DIRS`, D-13). No `costReport` (D-12), no `sessionResume`, no `webSearch`. Mode: `local` only.

Each run calls `copilot -p "Read <runDir>/prompt.md and follow the instructions in it." --add-dir <runDir> --output-format json --no-ask-user`, with `--model` and `--reasoning-effort` (the effort of the role, D-63) when set, `copilotCli.extraArgs` at the end, and the environment variable `COPILOT_SKILLS_DIRS=<runDir>/skills`. The prompt is short because the Windows command line has a length limit. Nothing goes to stdin.

| Tool profile | Extra flags |
|---|---|
| `read-only` | `--deny-tool shell --allow-tool write` |
| `web-research` | `--deny-tool shell --allow-tool write --allow-tool url` |
| `edit-build` | `--allow-all-tools` |

## Configuration reference

```yaml
modules: { agent: copilot-cli }
copilotCli:
  command: copilot   # default "copilot". Program name on PATH, or an absolute path
  extraArgs: []      # default []. Added at the end of every call
```

All keys are optional. The block is strict, an unknown key stops the start. The core keys `agent.timeoutMinutes` and `agent.stallMinutes` apply. `agent.maxTurns` and `agent.maxCostUsd` do not (see limits).

## Credentials

The module has no secret. It uses the Copilot login of the developer (`copilot login`, or the GitHub token that the CLI reads itself). The module runs in `local` mode only.

## `doctor`

`check()` runs `copilot --version` and:

- fails when the program cannot start,
- reports the version and never warns about it.

It does not call the network, so it cannot tell whether the developer is logged in. A missing login shows at the first run as an error of kind `permanent`.

## Limits per system

- Needs the `copilot` CLI on `PATH` (or `copilotCli.command`) and a Copilot license.
- The CLI has no flag for a turn limit or a cost limit. `AgentRunInput.maxTurns` and `maxCostUsd` are not enforced. `timeoutMs` and `stallMs` are. The module passes both to `ctx.exec`, which stops the process.
- The CLI reports no cost in USD. The outcome has no `costUsd`, so `limits.maxStoryCostUsd` is `NOT_VERIFIED` (D-12).
- The CLI has no reliable read-only flag. `read-only` and `web-research` runs deny `shell`, but the `write` tool is allowed so the agent can write `result.json`. The read-only guard of the engine (D-31) reverts any other change.
- An `edit-build` run uses `--allow-all-tools`. The agent can call the real `git` (D-29), and the engine guards against this.
- No session resume. A session ID in the output is not given back to the engine.

## Troubleshooting

- Error kind `permanent` with a login text: run `copilot login` once.
- Error kind `transient`: the API answered 429 or 5xx. The engine retries by its rules.
- Outcome `waiting-for-input`: the agent asked a question, or a tool needed a permission that no flag allows. Read `agent.log` in the run directory and change the prompt or `copilotCli.extraArgs` (for example `--allow-tool 'shell(git status)'`).
- Outcome `crashed`: the CLI ended with a non-zero code and no error event. Read `agent.log`.

## Chosen details

The spec leaves these details open. Each one was chosen as the simplest solution that changes no contract, test or gate.

- **Config shape.** `configSchema` is `{ copilotCli: { command, extraArgs } }` with defaults, so `{}` is valid. `extraArgs` is an addition to the spec block, as in `claude-code`.
- **`--allow-tool write` for `read-only` and `web-research`.** The spec only lists `--deny-tool shell`. In `-p` mode a tool without permission is denied, so the agent could not write `result.json`. The write rule is not limited to one path, because the path syntax of the CLI is not verified. The guard of the engine is the real protection (D-31). `web-research` also gets `--allow-tool url` for web fetch. Both are unverified until the fixtures are recorded.
- **Event names.** The public docs list the events of the Copilot SDK (`assistant.message`, `assistant.turn_start`, `session.error`, `permission.requested`, `permission.completed`, `user_input.requested`) and a final `result` event. The parser reads those names and the `result` fields `sessionId`, `exitCode` and `usage.premiumRequests`. The `result` fields come from third party reports, not from the docs, so they are unverified.
- **Turns** are the number of `assistant.turn_start` events, else of `assistant.message` events.
- **Waiting for input.** A `user_input.requested` event stops the process at once. A `permission.requested` event without a `permission.completed` answer gives `waiting-for-input` when the CLI ends or stalls. A denied permission does not stop the run. The denied kinds go into the `message` of a completed outcome.
- **Errors.** A `session.error` with status 429 or 5xx (or a rate limit type) throws kind `transient`. Status 401 or 403, or a login text, gives `permanent`. A login text on stderr without an error event is `permanent` too. Other errors give `failed`. A non-zero exit code without an error is `crashed`. Exit code 0 without a `result` event is `failed`.
- **`agent.log`** is opened in the run directory when the run starts. The module appends each stdout and stderr line at once, so a run that is killed keeps its log.
- **Skills are not checked.** The CLI output has no list of loaded skills, so the module cannot check them as `claude-code` does.
- **`version()` and `check()`** pass no `env` to `exec`. The text `GitHub Copilot CLI 1.1.3.` gives the version `1.1.3`.
- **Fixture version.** The folder `test/fixtures/1.1.3/` is hand written from the public docs. `1.1.3` is the version that the docs name, and it is an assumption. It becomes the real version when a person records the fixtures (D-26).
- **Review requests.** `AgentRunInput.untrustedCheckout` is not used, because the module knows no documented option of the Copilot CLI that ignores the instructions or settings of the workspace. A review request with this module still loads rules from the checkout of the pull request.
- **Fake CLI for tests.** `test/helpers/fake-cli.mjs` prints fixture lines. The helper installs it as `copilot` (POSIX) or `copilot.cmd` (Windows). The tests use the `exec` of `testModuleContext` from `core-testkit`, which supports `signal`, `onLine` and `stallMs`.

## Recording the fixtures (human gate)

This step needs a person (plan section 4). The folder `test/fixtures/1.0.115/` holds the real output of `copilot` 1.0.115 (Copilot Free): a read-only run, an edit run and a run where the model gave an empty final answer (the CLI exits with 1 then, see AC-1301.7). The flags and the event names of this module match. The hand-written folder `1.1.3` stays for the error cases. For a new CLI version, a person must:

1. Install the Copilot CLI and log in with their own license.
2. Record one read-only run and one edit run (short, within the budget of D-26) with `--output-format json` into `test/fixtures/<cli version>/`, and save the output of `copilot --version` as `version.txt`.
3. Run `npm run scrub-fixture -- <folder>`.
4. Compare the flags and the event names with this module: `--deny-tool`, `--allow-tool write`, `--allow-tool url`, `--allow-all-tools`, `--no-ask-user`, `COPILOT_SKILLS_DIRS` (a skill must load), the `result` event fields, the permission events and the error events.
5. Update the spec note if a flag or event differs (AC-1305.1).
