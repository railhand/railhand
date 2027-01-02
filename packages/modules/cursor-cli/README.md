# @railhand/cursor-cli

Agent module for `railhand` that runs tasks with the Cursor command line program (`agent`, or the older name `cursor-agent`).

## Why this package exists

`railhand` lets AI coding agents do small, bounded tasks, but the code of the orchestrator controls the flow. Each agent needs an adapter that starts the program, reads its output and reports the result. This module is that adapter for the Cursor CLI. It is a separate module, so a team that uses Cursor can choose it and the core does not depend on one vendor.

## What it does

- Starts the Cursor CLI as a subprocess for each task. It uses no SDK.
- Finds the program: it tries `agent` first and then `cursor-agent`.
- Reads the event stream and reports an outcome to the engine: completed, failed, crashed, timeout or stalled.
- Supports a model choice. Each run starts a new session.
- Keeps your own CLI settings away from a run. With an API key the run has a private home folder. With your stored login, your skills, plugins and MCP servers still load. See [Isolation of a run](docs/how-it-works.md#isolation-of-a-run).
- Does not start a review request whose checkout has hooks. See [Review requests and hooks](#review-requests-and-hooks).
- Checks the setup with `railhand doctor`: it starts the program with `--version`. It never warns about a version.
- Works in `local` mode only. It cannot limit the tools of the agent, because the CLI runs with `--force`. The engine guards read-only runs instead.

## Install

This module is part of the `railhand` command. The package `@railhand/cli` lists it in its `dependencies`, so you need no extra step. To install the command, follow the [README of the cli package](../../cli/README.md).

You also need the Cursor CLI on your `PATH` (the program `agent` or `cursor-agent`), and you must log in once with `agent login`. The Cursor CLI is not part of this repository.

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
  agent: cursor-cli
cursorCli:
  command: agent     # optional. Program name on PATH, or an absolute path
  # authEnv: CURSOR_API_KEY   # optional. The variable with an API key, each run then has a private home
```

The module needs no secret by default. It uses your login in the Cursor CLI. You can omit the `cursorCli` block. Then the module uses `agent` and falls back to `cursor-agent`.

Three more keys are optional and have no value by default: `cursorCli.extraArgs`, `cursorCli.authPatterns` and `cursorCli.transientPatterns`. They let you follow a change of the CLI without a new version of the module. See [Settings that follow the CLI](#settings-that-follow-the-cli). For the details and the limits, see [Configuration reference](#configuration-reference) and [Limits per system](#limits-per-system).

## Make changes

Code is in `src/`. The main files:

- `index.ts` (provider and exports), `runner.ts` (process and outcome), `config.ts`
- `args.ts` (builds the argument list, pure), `stream.ts` (reads the event lines, pure), `outcome.ts` (outcome rules, pure)
- `command.ts` (finds `agent` or `cursor-agent`), `check.ts` (`doctor`), `flags.ts` (the free flag check of `doctor`)
- `untrusted.ts` (refuses a review request whose checkout has hooks)
- `shell.ts` (the variables that keep your shell startup files away from the commands of the agent)
- `isolation.ts` (the folders and variables that keep your settings away from a run)
- `test/helpers/` (a fake CLI program), `test/fixtures/<cli version>/` (event streams)

Write the test first. Start the test name with its test case ID, see the root [AGENTS.md](../../../AGENTS.md). Tests never start the real Cursor CLI. The rules for this package are in [AGENTS.md](AGENTS.md).

A typical change is support for a new CLI version or a changed flag. Change `args.ts` or `stream.ts` with a test first. The module has no list of supported versions. See [Recording the fixtures](#recording-the-fixtures-human-gate).

## Check and build

Run these from the repository root:

```bash
npm run typecheck -w @railhand/cursor-cli
npx eslint packages/modules/cursor-cli
npm test -w @railhand/cursor-cli
npm run build -w @railhand/cursor-cli
```

Run one test file:

```bash
node --test --conditions=source packages/modules/cursor-cli/test/<file>.test.ts
```

## Documentation

The user pages of this module are in `docs/`. Read them in this order.

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the module does, its port and modes, where it fits and what you need |
| [docs/configuration.md](docs/configuration.md) | The `cursorCli` block, the core keys that the module reads, the variables and examples |
| [docs/how-it-works.md](docs/how-it-works.md) | The main flow, the CLI call, the outcome rules, the files and the limits and safety rules |
| [docs/troubleshooting.md](docs/troubleshooting.md) | What `railhand doctor` prints and the causes and fixes of common problems |

## Package facts

| Field | Value |
|---|---|
| Kind | Module (plugin). Module ID `cursor-cli`, port `AgentRunner`. |
| Modes | `local` |
| Milestone | M4 |
| License | Apache 2.0 |
| Spec | [agent-modules.md](../../../docs/spec/packages/agent-modules.md) |

The module starts `agent` (or `cursor-agent`) as a subprocess (no SDK) and follows the run contract and the sandbox of the engine.

Capabilities: `model`. No `effortLevels`: the CLI has no effort flag, and Cursor takes the effort and the context size in the text of the model, for example `claude-opus-4-8[context=1m,effort=high]`. Write them in `model`. A role with `effort` is refused at the start (D-63). No `webSearch`, no `skills` (D-13) and no `costReport` (D-12). Mode: `local` only (requirements section 4).

Each run calls `agent -p --output-format stream-json --force`, with `--model <m>` when set. It runs in `cwd` (the checkout) and the prompt is the content of `prompt.md` on stdin. When `agent` is not found, the module uses `cursor-agent` (AC-1303.1).

## Configuration reference

```yaml
modules: { agent: cursor-cli }
cursorCli:
  command: agent     # program name on PATH, or an absolute path. Default "agent", with "cursor-agent" as fallback
  # The next keys have no value by default. Each one is optional.
  # extraArgs: []                          # added at the end of every call
  # authPatterns: ["please sign in"]       # error texts that give a permanent error
  # transientPatterns: ["service is busy"] # error texts that give a transient error
  # authEnv: CURSOR_API_KEY                # the variable with an API key, see "Credentials"
```

The block is strict, an unknown key stops the start. The limits of a run (`agent.timeoutMinutes`, `agent.stallMinutes`) are core keys. The keys `agent.maxTurns` and `agent.maxCostUsd` have no effect, because the CLI has no flag for them.

### Settings that follow the CLI

Decision D-86 adds these optional keys. They have no value until the config sets them.

- `cursorCli.extraArgs` is a list of text. The module adds it at the end of every call. The key is new for this module. It has no check, so a wrong argument can weaken the call. The CLI refuses an unknown option with exit code 1.
- `cursorCli.authPatterns` and `cursorCli.transientPatterns` are lists of regular expressions as text. Each has at most 200 characters, is checked at the start and is matched without regard to case. A text of an error that matches `authPatterns` gives a `permanent` error. A match with `transientPatterns` gives `transient`. The patterns are added to the built-in rules and never remove one. A good use is a wrapper that prints a new login text of a new CLI version.

This module has no tool lists, because `--force` allows all tools. Each key has an environment form, see [the configuration page](docs/configuration.md#environment-variables-and-secrets).

## Credentials

- `local`: the login of the developer in the Cursor CLI (`agent login`). Nothing is stored by this module and the config has no secret. The module never links, copies or reads the keychain.
- Optional: `cursorCli.authEnv` names a variable with a Cursor API key. Each run then has a private home folder and does not use the stored login (AC-1303.23). The config holds the name and never the key.
- The module reads no `process.env`. It starts the CLI with the environment that the engine gives (`AgentRunInput.env`).

## `doctor`

`check()` runs `agent --version` (then `cursor-agent --version` when `agent` cannot start and the command is the default) and:

- fails when no program starts or `--version` ends with a non-zero code,
- reports the version and never warns about it,
- warns while `cursorCli.authEnv` is not set, because a run with the stored login still loads your skills, plugins and MCP servers, and fails when its variable is empty,
- warns for each flag of `buildArgs` and `cursorCli.extraArgs` that `agent --help` does not list (AC-1307.6). The module reads the help text and does not start the flag, because `agent --resume` opens a full-screen session. The call costs nothing. The result stays `ok`.

It does not check the login, because that needs a real model call.

## Limits per system

- `--force` allows all tools and commands without a question. The tool profile cannot limit the agent. Runs with the profile `read-only` or `web-research` rely on the read-only guard of the engine (AC-606.6, D-31). The guard reverts a changed checkout and fails the run.
- The commands of the agent do not get your shell startup files (AC-1303.6). The module sets `ZDOTDIR=/dev/null` (with an API key the private home of the run) and `CURSOR_LOGIN_SHELL=0`. A build that needs a variable of such a file gets it from the `env` of the repository profile or from `agent.buildCredentials`. When `zsh` is not installed, the CLI uses `bash`, which reads `~/.bashrc` (with an API key the one of the private home). This comes from the code of the CLI 2026.12.14 and was not checked with a real run.
- The CLI has no flag for turns or budget, so `maxTurns` and `maxCostUsd` are not passed. The module passes the time limit `timeoutMs` and the stall limit `stallMs` to `ctx.exec`, which stops the process when one of them is reached. The stall time does not count while a tool runs (between the `started` and `completed` events of a `tool_call`).
- No cost and no turn count are reported. `limits.maxStoryCostUsd` is `NOT_VERIFIED` with this module (D-12).
- No skills folder. The engine lists the skills in `prompt.md` (D-13), the module sends the file unchanged.
- The module never answers a question of the CLI. With `--force` the CLI asks no permission in headless mode.
- An agent can call the real `git`. The engine guards against this (D-29).
- Windows: a `.cmd` file works, because the engine `exec` helper runs it through `cmd.exe`.

## Review requests and hooks

A review request works in the checkout of a pull request of another person. The Cursor CLI runs the hooks of that checkout as shell commands on your computer, without a question. So the module stops such a run with an error of kind `permanent`, before any process starts, when the checkout has hooks:

- `.cursor/hooks.json` exists, also as a link, or
- `.claude/settings.json` or `.claude/settings.local.json` has the key `hooks`, is a link, or cannot be read or parsed.

A repository that only has permissions or other keys in these settings files is reviewed as before. The rule also applies when the hooks were in the repository before the pull request. Where the file system ignores the case of names (the default on macOS and Windows), a name such as `.Cursor/Hooks.json` counts too.

To review such a pull request, use another agent module: set `modules.agent` to `pi` or `claude-code` and run `railhand resume <key>`. You can also review it by hand.

The list of hook files comes from reading the code of the CLI 2026.12.10 and 2026.12.14. No real run with a hook was made. The module does not check the rules, the MCP servers or the plugin settings of the checkout. An MCP server of the checkout has no approval in the data folder of the run, so it does not start. With your stored login, your own MCP servers, plugins and hooks also run in a review request.

## Troubleshooting

- Error kind `permanent` with `The checkout of the review request has hooks in ...`: see [Review requests and hooks](#review-requests-and-hooks).
- `cannot start the Cursor CLI`: install the CLI so that `agent` or `cursor-agent` is on `PATH`, or set `cursorCli.command` to an absolute path.
- Error kind `permanent` with a login text: run `agent login` once. A wrong API key gives the text `The provided API key is invalid.`
- Error kind `permanent` with `Cursor CLI model problem: Cannot use this model: <name>. Available models: ...`: the model of `agent.model` or of a role is not known to the CLI. Use a name from the list in the message, or `auto`.
- Error kind `transient`: the service answered with a status 429 or 5xx, the text names a rate limit or a network problem, or the `--version` call did not answer in time. The engine retries by its rules.
- Outcome `crashed`: the CLI ended with a non-zero code and no result event. Read `agent.log` in the run directory.
- Outcome `failed` with "ended without a result event": the stream stopped early. Read `agent.log`.

## Use the runner from code

```ts
import { createCursorCliRunner } from '@railhand/cursor-cli';

// `ctx` is the ModuleContext of the calling module.
const runner = createCursorCliRunner({ ctx, command: 'agent' });
const outcome = await runner.run(input, signal);
```

## Chosen details

The spec leaves these details open. Each one was chosen as the simplest solution that changes no contract, test or gate.

- **Runner options.** `createCursorCliRunner({ ctx, command?, extraEnv?, extraArgs?, authPatterns?, transientPatterns? })`. The runner needs the `exec` helper (FR-1307.1), so it takes the module context `ctx`. It uses `ctx.exec`, `ctx.clock` and `ctx.error` only. The config block sets `command`, `extraArgs`, `authPatterns` and `transientPatterns`. `extraEnv` is only for code that wraps the runner.
- **Finding the program.** Before the first run, the runner calls `<command> --version`. WHEN the command is the default `agent` and it cannot start, the runner tries `cursor-agent`. The found name is kept for the next runs. A command set in the config has no fallback. A call that does not answer within 20 seconds gives an error of kind `transient`, because a new try can work.
- **Prompt on stdin.** `agent -p` without a prompt argument reads the prompt from stdin. The recorded runs show the prompt text in the `user` event, but the files do not store how it was given. If the CLI does not read stdin, the call must change to pass the prompt as the last argument.
- **Stream events used.** `system` with subtype `init` (`session_id`, `model`), `tool_call` with subtype `started` (counted) and `result` (`subtype`, `is_error`, `result` text, `session_id`). Other events are ignored. The session ID of `init` wins over the one of `result`.
- **No waiting outcome.** `--force` runs in headless mode without permission questions, so the module has no `waiting-for-input` outcome. The stall limit stops a hanging CLI (outcome `stalled`).
- **Errors.** A result with `is_error` or a non-zero exit gives kind `permanent` for a login text (`Not logged in`, `Authentication required`, `agent login`, `The provided API key is invalid`, status 401 or 403), kind `permanent` for the text `Cannot use this model`, kind `transient` for a rate limit text, a network text (for example `ECONNREFUSED`, `ENOTFOUND` or `fetch failed`, as in `claude-code` and `pi`) or a status 429 or 5xx, and else outcome `failed` (result) or `crashed` (no result). A number counts as a status only when the text names it as one, for example `status code 429`, `HTTP 503` or `API Error: 502`. The texts of `cursorCli.authPatterns` and `cursorCli.transientPatterns` are added. The model text is checked first, then the login text, then the transient text. Exit code 0 without a result event gives `failed`.
- **Last stderr lines (AC-1303.3).** On a non-zero exit without a result, the module keeps the last three lines of stderr, without color codes, and checks them for these texts. The CLI writes its message over two lines. A wrong `--api-key` gave exit code 1, nothing on stdout and two lines on stderr: a yellow warning `The provided API key is invalid.` and `Please check you have the right key, create a new one, or authenticate without it.` A wrong `--model` gave exit code 1 and `Cannot use this model: <name>. Available models: ...`. Both were recorded with the CLI 2026.12.10 and both give a `permanent` error.
- **`agent.log`** is opened in the run directory when the run starts. The module appends each stdout and stderr line at once, so a run that is killed keeps its log.
- **`version()` and `check()`** pass no `env` to `exec`, because they have no run input. The `exec` helper must find the program on `PATH` with its own default environment. A run passes the run environment to the probe.
- **Fixture folders.** `test/fixtures/2026.12.10-878bda3/` and `2026.11.22-e9042b2/` are real recordings. `2025.10.02-handwritten/` is hand written from the public docs, its version name is a placeholder, and it stays for the error cases that were not recorded (D-26).
- **Review requests.** `AgentRunInput.untrustedCheckout` is used for one thing: a checkout with hooks is refused (see [Review requests and hooks](#review-requests-and-hooks)). The module knows no documented option of the Cursor CLI that ignores the rules or settings of the workspace. So a review request of a checkout without hooks still loads rules from the checkout of the pull request.
- **Fake CLI for tests.** `test/helpers/fake-cli.mjs` prints fixture lines. The helper `fake-cursor.ts` installs it as `agent`, `cursor-agent` (POSIX, with a shebang) or a `.cmd` file (Windows). The tests use the `exec` of `testModuleContext` from `core-testkit`, which supports `signal`, `onLine` and `stallMs`.

## Recording the fixtures (human gate)

This step needs a person (plan section 4). The folder `test/fixtures/2026.11.22-e9042b2/` holds the real output of `agent` 2026.11.22-e9042b2: a read-only run and an edit run in a scratch repository (the read-only run changed no file, the edit run made one). The flags and the event names of this module match that output.

The folder `test/fixtures/2026.12.10-878bda3/` was recorded on 2026-12-12 with `agent` 2026.12.10. It holds one small good run (`success.jsonl`) with the cheapest model. The `init` event details were cut and the paths were scrubbed. The two real stderr texts of a wrong key and a wrong model are in the test `test/real-runs.test.ts`, because a failed run writes nothing to stdout.

These facts were checked with the real CLI:

- All flags of `buildArgs` are accepted. An unknown option gives exit code 1.
- A good run ends with exit code 0 and a final `result` event with `is_error` false.
- A wrong `--api-key` and a wrong `--model` give exit code 1, as described in the chosen details above.
- The program starts with an empty environment, so `check()` works without `env`.

These facts are not checked: a real 429 or 5xx answer and a real network error were not seen, and an edit run with real tools in 2026.12.10 was not recorded. The program updates itself often, so the versions change.

The hand-written folder `2025.10.02-handwritten` stays for the error cases that were not recorded. For a new CLI version, a person must:

1. Log in with their own Cursor account and note `agent --version`.
2. Record one read-only run and one edit run of a small task (two runs, at most 1 USD, D-26) with `agent -p --output-format stream-json --force` and save the stdout lines into `test/fixtures/<cli version>/` as `success.jsonl` and `edit-run.jsonl`. Record or keep the error fixtures for the login and API cases.
3. Run `npm run scrub-fixture -- <folder>` before any commit.
4. Compare the flags and event names with this module (`-p`, `--output-format stream-json`, `--force`, `--model`, prompt on stdin, `result` event fields, the version text) and update `expected.json` and `docs/spec/packages/agent-modules.md` when they differ (AC-1305.1: stop and ask).
5. Check that a read-only run really changes nothing through the read-only guard (D-31), because `--force` allows all tools.
