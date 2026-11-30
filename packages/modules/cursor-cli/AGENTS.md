# AGENTS.md for @railhand/cursor-cli

## Purpose

Agent module for the Cursor CLI.

Milestone: M4. Spec: `../../../docs/spec/packages/agent-modules.md`. Read the spec note before you change anything here.

## Boundaries

- No `skills` capability. Skills are listed in `prompt.md` (D-13). No `costReport` capability (D-12).
- `--force` allows all tools. Read-only runs rely on the read-only guard of the engine (D-31). Do not remove `--force` without a decision of the owner.
- Never run the real `agent` or `cursor-agent`. Tests use the fake binary of `test/helpers/`. Fixtures are hand written until a person records real ones (D-26).
- Local mode only. The module reads no `process.env`.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts` (provider and exports), `src/runner.ts` (process and outcome), `src/args.ts` (pure argument builder), `src/stream.ts` (pure line parser), `src/outcome.ts` (pure outcome rules), `src/command.ts` (`agent` or `cursor-agent`), `src/check.ts` (`doctor`), `src/config.ts`
- `test/fixtures/<cli version>/` (hand written until a person records real ones, D-26), `test/helpers/` (fake CLI binary, real `exec`)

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
