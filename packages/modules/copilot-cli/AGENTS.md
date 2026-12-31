# AGENTS.md for @railhand/copilot-cli

## Purpose

Agent module for the GitHub Copilot CLI.

Milestone: M4. Spec: `../../../docs/spec/packages/agent-modules.md`. Read the spec note before you change anything here.

## Boundaries

- Skills come from `COPILOT_SKILLS_DIRS` (D-13). The module has the `costReport` capability (D-12): the cost comes from the usage file of the CLI (`--usage-output-file`, `src/usage.ts`).
- Every run is isolated (`src/isolation.ts`, D-127): its own `COPILOT_HOME`, the excluded tools, the fixed settings and the fixed variables. Never remove one of them without a real run that proves the CLI no longer needs it. A review request never starts in its checkout.
- Read-only runs rely on `--deny-tool shell` and on the read-only guard of the engine (D-31). Never remove the guard assumption. The config key `copilotCli.toolFlags` can replace the flags of a profile (D-86), and the guard still applies.
- The keys `copilotCli.authPatterns` and `copilotCli.transientPatterns` only add error texts. The built-in rules stay in the code.
- A new fact about the CLI needs a recorded run or a `--help` check first. Say in the docs what is checked and what is not. Not checked: a login by token variable alone, a real 429 or 5xx, and an edit run with real tools in 1.0.122.
- The module never reads `process.env` and never runs the real `copilot` in tests. Tests use the fake binary.
- Do not import another module. The runner code is a copy of the pattern of `claude-code` on purpose.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts` (provider and exports), `src/config.ts` (zod config block), `src/args.ts` (pure argument builder), `src/isolation.ts` (folders and environment of a run), `src/stream.ts` (pure line parser), `src/outcome.ts` (pure outcome rules), `src/runner.ts` (`createCopilotRunner`), `src/check.ts` (`doctor`), `src/flags.ts` (free flag check of `doctor`), `src/usage.ts` (cost from the usage file)
- `test/fixtures/<cli version>/` (`1.0.115`, `1.0.122`, `1.0.125` and `1.0.129` are real recordings, `1.0.122` of 2026-12-12, `1.1.3` is hand written and stays for error cases, D-26), `test/helpers/` (fake `copilot` binary, real `exec`, setup), `test/real-runs.test.ts`

## Check commands

```bash
npm run typecheck -w @railhand/copilot-cli
npm test -w @railhand/copilot-cli   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/modules/copilot-cli
node --test --conditions=source packages/modules/copilot-cli/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/copilot-cli`.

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
- The `railhand` manifest field of `package.json` (ID `copilot-cli`, mode `local` only, config key `copilotCli`) must stay equal to the provider in `src/index.ts`. A contract test checks this.
