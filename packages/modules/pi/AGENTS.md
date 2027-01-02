# AGENTS.md for @railhand/pi

## Purpose

Agent module for the `pi` coding agent, with cloud providers and local models.

Milestone: M7. Spec: `../../../docs/spec/packages/agent-modules.md` (FR-1310 to FR-1315). Read the spec note before you change anything here.

## Boundaries

- The module never starts `splash` and never reads or writes `~/.pi/agent/models.json`. It writes only below `<runDir>`.
- `check()` reads `~/.pi/agent/settings.json` only for the presence of `shellPath` and `shellCommandPrefix` (AC-1311.5, AC-1311.6). It never prints a value, and the module never opens `auth.json`.
- The isolation flags of `buildArgs` (`--no-extensions`, `--no-mcp`, `--no-skills`, `--no-context-files`, `--no-approve`, `--no-session`) stay. Do not remove one without a decision of Kiryl. `pi.extraArgs` must not change them (AC-1310.3).
- The file `models.json` never holds a key value and never an `apiKey` that starts with `!`.
- The module reads no `process.env`. It uses the environment of the engine (`AgentRunInput.env`). `process.platform` is read only to choose the tools.
- Never run the real `pi` or `splash` in a test. Tests use the fake binary of `test/helpers/`. The files `success-local.jsonl`, `error-local.jsonl` and `success-cloud.jsonl` are scrubbed recordings of `pi` 1.10.0. The cloud file was recorded on 2026-12-15 with the provider `github-copilot` and the own login of `pi`. The files `error-connection-*.jsonl` and `error-503-local.jsonl` are recordings of 2026-12-15 against a closed port and throwaway servers on `127.0.0.1` (AC-1313.4).
- Import other packages only by package name, never by a relative path outside this folder. This module imports `core-api` for types only.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts` (provider and exports), `src/runner.ts` (process, limits and outcome), `src/args.ts` (pure argument builder), `src/models-json.ts` (pure), `src/stream.ts` (pure line parser), `src/outcome.ts` (pure outcome rules), `src/config.ts`, `src/check.ts` (`doctor`), `src/user-settings.ts` (the two shell keys of the user for `doctor`), `src/flags.ts` (free flag check of `doctor`)
- `test/fixtures/<pi version>/` (event streams), `test/helpers/` (fake `pi` binary, real `exec`)

## Check commands

```bash
npm run typecheck -w @railhand/pi
npm test -w @railhand/pi   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/modules/pi
node --test --conditions=source packages/modules/pi/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/pi`.

## Rules

- Write the test first. A test name starts with its test case ID, for example `test('TC-1323 ...', ...)`.
- Tests use `node:test` and `node:assert/strict`. Use doubles only at port seams. File system and `git` are real, in temp folders.
- Never weaken, skip or delete a failing test. Never lower a coverage threshold. Never turn off a lint rule.
- A new fact about `pi` needs a recorded run or a `pi --help` check first. Say in the docs what is checked and what is not.
