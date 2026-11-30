# AGENTS.md for @railhand/core-api

## Purpose

Stable contract of Railhand: domain types, ports, schemas, error kinds and the control API.

Milestone: M1. Spec: `../../docs/spec/packages/core-api.md`. Read the spec note before you change anything here.

## Boundaries

- Depends only on `zod`.
- Has no logic except schemas, type guards and tiny pure helpers.
- A breaking change of a port, of the plugin interface or of an output schema needs a new major version (ask first).
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts` re-exports only
- `src/domain.ts`, `src/ports/*.ts` (one file per port group), `src/manifest.ts`, `src/module.ts`, `src/context.ts`, `src/strict.ts`
- `src/schemas/*.ts` one file per output schema (`common.ts` has the shared question schema), `index.ts` has `outputSchemas`
- `src/errors.ts`, `src/coverage.ts`, `src/control.ts`, `src/records.ts`
- `src/settings.ts` module settings: types, `parseSettingsView`, `SettingsDraftSchema`, `ConfigChangeSchema` (FR-110)
- `scripts/write-schemas.ts` writes `schemas/*.schema.json` (generated, committed), `scripts/schema-files.ts` renders them and finds drift
- `test/*.test.ts`, `test/builders.ts` (valid records), `test/temp.ts` (temp folders)

## Check commands

```bash
npm run typecheck -w @railhand/core-api
npm test -w @railhand/core-api   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/core-api
node --test --conditions=source packages/core-api/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/core-api`.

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
- This package is a library, so its `package.json` has no `railhand` manifest field. Do not add one.
- After you change an output schema, run `npm run build -w @railhand/core-api` and commit the changed files in `schemas/`. The test `schemas-drift` fails otherwise.
- Add an optional field instead of a new required one, and write each addition in the README section "Chosen details". Other packages are built against these names.
- Use `import type` for types and `export type *` for files that have only types, so the entry point has no runtime cost.
