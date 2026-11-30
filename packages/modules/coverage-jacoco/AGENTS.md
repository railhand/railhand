# AGENTS.md for @railhand/coverage-jacoco

## Purpose

JaCoCo XML coverage reader.

Milestone: M1. Spec: `../../../docs/spec/packages/coverage-jacoco.md`. Read the spec note before you change anything here.

## Boundaries

- No runtime dependency. The XML reader is hand-written and small. `zod` is only a peer dependency, for the config schema.
- Never load an entity, a DTD or a file that the report names. Only the five XML entities and numeric references are decoded.
- The module only parses. Coverage math, git diff and thresholds belong to `core-engine`.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts` (module provider, default export), `src/reader.ts` (`JacocoReader`, the model builder), `src/xml.ts` (a small tokenizer, no XML library)
- `test/reader.test.ts` (TC-1501 to TC-1505), `test/module.test.ts` (provider contract), `test/helpers.ts` (report writers, the 20 MB generator)
- `test/fixtures/sample.xml` with `expected.json`. Another report `<name>.xml` needs `<name>.expected.json` next to it, and TC-1501 picks the pair up (`gradle-java.xml` and `maven-kotlin.xml` are real reports)

## Check commands

```bash
npm run typecheck -w @railhand/coverage-jacoco
npm test -w @railhand/coverage-jacoco   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/modules/coverage-jacoco
node --test --conditions=source packages/modules/coverage-jacoco/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/coverage-jacoco`.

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
- The `railhand` manifest field in `package.json` must stay in line with the provider (`id`, `modes`, `provides.adapters`). The `ModuleProvider` contract test checks it.
- A module imports `core-api` with `import type` only. Errors are made with `ctx.error(kind, message, details)`.
