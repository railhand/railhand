# AGENTS.md for @railhand/best-practices

## Purpose

Best-practices rules for 19 technologies as Markdown files, with no code.

Milestone: M1. Spec: `../../../docs/spec/packages/best-practices-pack.md`. Read the spec note before you change anything here.

## Boundaries

- A pack has no code. `src/index.ts` is an empty export only so that the type check has an input.
- Content comes only from public official sources. A person reviews it (see "Review steps" in the README).
- The content folders are listed in `files` of `package.json`. Add a new technology folder to that list and to `TECHNOLOGIES` in `test/helpers.ts`.
- Keep the export `./package.json`. The module `best-practices-library` needs it to find the pack.
- Never write a link (`http://` or `https://`), a secret or a long dash in a content file. Write rules in your own words.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `<technology>/index.md`, `common.md`, `<line>.md`, `history/` (older files, ignored by the library module)
- Technologies: `kotlin`, `java`, `spring-boot`, `grpc`, `webflux`, `python`, `javascript`, `typescript`, `junit`, `android`, `angular`, `gradle`, `ktor`, `maven`, `micronaut`, `nodejs`, `quarkus`, `react` and `vue`. The prompt `analyze-repository` of the prompt pack names each of them.
- Rule IDs: `BP-<TECH>-NNN` (common) and `BP-<TECH>-<LINE>-NNN` (line file). Each rule has a `Good:` and a `Bad:` line.
- `test/structure.test.ts` (TC-2101), `test/checks.test.ts` and `test/provider.test.ts` (TC-2103), `test/helpers.ts`

## Check commands

```bash
npm run typecheck -w @railhand/best-practices
npm test -w @railhand/best-practices   # no coverage gate for this package (G-03)
npx eslint packages/packs/best-practices
node --test --conditions=source packages/packs/best-practices/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/best-practices`.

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
- A content change needs a person to review it (TC-2104). See the review steps in `README.md`.
- One file is at most 20 KB. Keep `common.md` at most about 12 KB and a line file at most about 8 KB.
- Never reuse the ID of a removed rule, and never change the topic of a rule ID.
