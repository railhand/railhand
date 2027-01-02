# AGENTS.md for @railhand/cursor-cli

## Purpose

Agent module for the Cursor CLI.

Milestone: M4. Spec: `../../../docs/spec/packages/agent-modules.md`. Read the spec note before you change anything here.

## Boundaries

- No `skills` capability. Skills are listed in `prompt.md` (D-13). No `costReport` capability (D-12).
- `--force` allows all tools. Read-only runs rely on the read-only guard of the engine (D-31). Do not remove `--force` without a decision of Kiryl.
- Never run the real `agent` or `cursor-agent`. Tests use the fake binary of `test/helpers/`. The folders `2026.11.22-e9042b2` and `2026.12.10-878bda3` are real recordings (the second one of 2026-12-12). `2025.10.02-handwritten` is hand written and stays for error cases that were not recorded (D-26).
- Local mode only. The module reads no `process.env`.
- Never link, copy or read the keychain, its folder or a login file of the user, and never call `security` (`src/isolation.ts`). Security software can stop the process for this. Tests use a temp folder as the home of the user.
- A review request (`untrustedCheckout`) of a checkout with hooks is refused before any process starts (`src/untrusted.ts`), because the CLI runs hooks as shell commands. Do not remove this check.
- The keys `cursorCli.extraArgs`, `cursorCli.authPatterns` and `cursorCli.transientPatterns` only add arguments or error texts (D-86). The built-in rules stay in the code.
- A new fact about the CLI needs a recorded run or a `--help` check first. Say in the docs what is checked and what is not. Not checked: a real 429 or 5xx, and an edit run with real tools in 2026.12.10.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts` (provider and exports), `src/runner.ts` (process and outcome), `src/args.ts` (pure argument builder), `src/stream.ts` (pure line parser), `src/outcome.ts` (pure outcome rules), `src/command.ts` (`agent` or `cursor-agent`), `src/check.ts` (`doctor`), `src/flags.ts` (free flag check of `doctor`), `src/untrusted.ts` (hook check of a review request), `src/shell.ts` (variables against the shell startup files of the user, AC-1303.6), `src/isolation.ts` (folders and variables of a run, AC-1303.23), `src/config.ts`
- `test/fixtures/<cli version>/` (real recordings and one hand-written folder, D-26), `test/helpers/` (fake CLI binary, real `exec`), `test/real-runs.test.ts` (the real stderr texts of 2026-12-12)

## Check commands

```bash
npm run typecheck -w @railhand/cursor-cli
npm test -w @railhand/cursor-cli   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/modules/cursor-cli
node --test --conditions=source packages/modules/cursor-cli/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/cursor-cli`.

## Rules

- Write the test first. A test name starts with its test case ID, for example `test('TC-301 decide is pure', ...)`.
- Tests use `node:test` and `node:assert/strict`. Use doubles only at port seams. File system and `git` are real, in temp folders.
- Never weaken, skip or delete a failing test. Never lower a coverage threshold. Never turn off a lint rule.
- Use `spawn` with an argument list. Never `child_process.exec` and never a shell.
- Allowed runtime libraries: `zod`, `yaml`, `marked`, `ldapts`. Do not add a dependency. Ask first.
- No prompt text in TypeScript. No string literal over 400 characters in non-test code.
- Limits are lint errors: 400 lines per file (tests excluded), 80 lines per function, complexity 15.
- Lint style is `stylisticTypeChecked`: use `interface` for object types, `import type` for types, and `.ts` extensions in relative imports.
- Docs and comments use plain English at B1 level. No long dash, no semicolons in prose.
- Update `README.md` (config block, credentials, doctor, limits, troubleshooting, example, chosen details) and this file when you change the package.
- The `railhand` manifest field in `package.json` must stay equal to the provider (ID `cursor-cli`, modes: `local` only).
