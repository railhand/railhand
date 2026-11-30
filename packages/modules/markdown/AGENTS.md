# AGENTS.md for @railhand/markdown

## Purpose

Tracker setup in local Markdown files: story folders, inbox, questions, spec review and attention files.

Milestone: M1. Spec: `../../../docs/spec/packages/markdown.md`. Read the spec note before you change anything here.

## Boundaries

- Imports only types of `core-api` (`import type`).
- Runtime helpers come from `ModuleContext`.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts` (provider, `create`, `check`), `src/runtime.ts` (builds the adapters), `src/config.ts` (config schema)
- Adapters: `src/tracker*.ts` (`IssueTracker`: starts, poll, read, write), `src/state-store.ts`, `src/docs-store.ts`, `src/attention.ts` (notifier `markdown-attention`)
- Files: `src/front-matter.ts`, `src/story-file.ts`, `src/questions.ts`, `src/spec-review.ts`, `src/subtasks.ts`, `src/messages.ts`, `src/status.ts`, `src/overview*.ts` (BOARD.md and ATTENTION.md), `src/templates/*.md`
- `scripts/copy-templates.mjs` copies the templates to `dist/` in the build
- `test/` with temp folders, `fixedClock` and the contract tests of `core-testkit` (`test/helpers.ts` makes a fixture, `parseCalls` counts parsed files)

Rules of this package:

- Only the files of people are read as input (`story.md`, `spec-review.md`, `questions/round-NN.md`, inbox files). Bad YAML in them never throws out of a poll. Write the reason to `ATTENTION.md` and the log.
- The module writes a person file only in the cases that the README lists. Everything else it writes is generated, UTF-8 with LF, and written with `ctx.fs.writeFileAtomic` (a temp file and a rename).
- A key from outside must pass `parseKey` before it is used in a path.

## Check commands

```bash
npm run typecheck -w @railhand/markdown
npm test -w @railhand/markdown   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/modules/markdown
node --test --conditions=source packages/modules/markdown/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/markdown`.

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
- The `railhand` manifest field in `package.json` must stay in line with the provider (`id`, `modes`, `configKeys`, `provides.adapters`). See `core-api` section 3.3.
