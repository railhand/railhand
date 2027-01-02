# AGENTS.md for @railhand/best-practices-library

## Purpose

Best-practices provider over the best-practices pack, a local checkout or an override folder.

Milestone: M1. Spec: `../../../docs/spec/packages/best-practices-library.md`. Read the spec note before you change anything here.

## Boundaries

- Implements the `BestPracticesProvider` port with the adapter id `library`.
- It lists, reads and writes files only. It never merges and never starts an agent run (the core does, FR-509 and FR-510).
- Only `local` mode with `dir` set is writable. A reference never leaves the library folder (see `isSafeRef`).
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts` (module provider, default export), `src/provider.ts` (`LibraryProvider`), `src/rules.ts` (split and replace rule blocks by `### <RULE-ID>`), `src/config.ts` (the `bestPracticesLibrary` schema), `src/files.ts` (list, front matter, read). Writes go through `ctx.fs.writeFileAtomic`.
- `test/library.test.ts` (TC-1401 to TC-1405), `test/rules.test.ts` (TC-1403), `test/plugin-pack.test.ts` (TC-1414, TC-1415), `test/helpers.ts` (fixture pack builder)

## Check commands

```bash
npm run typecheck -w @railhand/best-practices-library
npm test -w @railhand/best-practices-library   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/modules/best-practices-library
node --test --conditions=source packages/modules/best-practices-library/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/best-practices-library`.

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
- The `railhand` manifest field in `package.json` must stay in line with the provider (`id`, `modes`, `configKeys`, `provides.adapters`). The `ModuleProvider` contract test checks it.
- A module imports `core-api` with `import type` only. Errors are made with `ctx.error(kind, message, details)`.
