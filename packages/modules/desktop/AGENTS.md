# AGENTS.md for @railhand/desktop

## Purpose

Desktop notifier for local runs.

Milestone: M1. Spec: `../../../docs/spec/packages/notifiers.md`. Read the spec note before you change anything here.

## Boundaries

- No runtime dependency. Platform commands run with `spawn` and an argument list.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts`: the `ModuleProvider` (default export) with `check()`
- `src/notifier.ts`: `DesktopNotifier`, the title and text rules, the probe
- `src/commands.ts`: the argument lists for macOS, Linux and Windows, and the fixed `TOAST_SCRIPT`
- `test/`: tests with a fake `exec` (`test/helpers.ts`). No test starts a real program.

## Check commands

```bash
npm run typecheck -w @railhand/desktop
npm test -w @railhand/desktop   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/modules/desktop
node --test --conditions=source packages/modules/desktop/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/desktop`.

## Rules

- Write the test first. A test name starts with its test case ID, for example `test('TC-301 decide is pure', ...)`.
- Tests use `node:test` and `node:assert/strict`. Use doubles only at port seams. File system and `git` are real, in temp folders.
- Never weaken, skip or delete a failing test. Never lower a coverage threshold. Never turn off a lint rule.
- Use `spawn` with an argument list. Never `child_process.exec` and never a shell.
- The title and the text of a notification are never part of a script text. They are arguments (macOS `argv`, Linux) or environment values (Windows `RAILHAND_NOTIFY_*`).
- `check()` warns and passes when the tool of the system is missing. It never shows a notification.
- Never show a real notification in a test. Give the module a context with a fake `exec`.
- Allowed runtime libraries: `zod`, `yaml`, `marked`, `ldapts`. Do not add a dependency. Ask first.
- No prompt text in TypeScript. No string literal over 400 characters in non-test code.
- Limits are lint errors: 400 lines per file (tests excluded), 80 lines per function, complexity 15.
- Lint style is `stylisticTypeChecked`: use `interface` for object types, `import type` for types, and `.ts` extensions in relative imports.
- Docs and comments use plain English at B1 level. No long dash, no semicolons in prose.
- Update `README.md` (config block, credentials, doctor, limits, troubleshooting, example, chosen details) and this file when you change the package.
- The `railhand` manifest field in `package.json` must stay in line with the provider (`id`, `modes`, `configKeys`, `provides.adapters`). See `core-api` section 3.3.
