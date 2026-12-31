# AGENTS.md for @railhand/claude-code

## Purpose

Agent module for the Claude Code CLI.

Milestone: M1. Spec: `../../../docs/spec/packages/agent-modules.md`. Read the spec note before you change anything here.

## Boundaries

- Never uses `--bare`. Always passes `--permission-mode dontAsk` and an explicit `--allowedTools` list (D-11). The config refuses `--bare` in `claudeCode.extraArgs` at the start.
- The keys `claudeCode.allowedTools`, `claudeCode.authPatterns` and `claudeCode.transientPatterns` only replace a tool list or add error texts (D-86). The built-in rules stay in the code, and a replaced list of a profile other than `edit-build` keeps the rule for `result.json`.
- A new fact about the CLI (a flag, an exit code, an error text) needs a recorded run or a `--help` check first. Say in the docs what is checked and what is not. `--max-turns` is a hidden flag of the CLI and it can go away.
- Fixtures are scrubbed with `npm run scrub-fixture` before a commit.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts` (provider and public exports), `src/runner.ts` (`createClaudeCodeRunner`), `src/args.ts` (pure argument builder), `src/stream.ts` (pure line parser), `src/outcome.ts` (pure outcome mapping), `src/check.ts` (`doctor`), `src/shell.ts` and `shell-setup.sh` (keep the shell startup files of the user away from the Bash tool, AC-1301.10), `src/flags.ts` (free flag check of `doctor`), `src/config.ts`, `src/skills.ts`
- `test/helpers/` fake CLI (`fake-cli.mjs`), an `exec` with abort support and run setup
- `test/fixtures/<cli version>/` CLI streams. `2.1.322`, `2.1.331` and `2.1.358` are real recordings (`2.1.331` of 2026-12-12, `2.1.358` of 2026-12-31), `2.1.346` holds real error runs against a stopped or failing local server (2026-12-15, AC-1301.8) and a success run (2026-12-31), `2.1.0` is hand written and stays for error cases (D-26). Each version folder needs a `success.jsonl`, because the contract test runs it

## Check commands

```bash
npm run typecheck -w @railhand/claude-code
npm test -w @railhand/claude-code   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/modules/claude-code
node --test --conditions=source packages/modules/claude-code/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/claude-code`.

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
- The manifest field is in `package.json`. Keep it equal to the provider.
- Never read `process.env` in `src/`. Spawn only through `ctx.exec` with the env of `AgentRunInput`.
