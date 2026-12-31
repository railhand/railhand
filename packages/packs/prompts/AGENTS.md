# AGENTS.md for @railhand/prompts

## Purpose

Prompts, roles and skills of Railhand as Markdown files, with no code.

Milestone: M1. Spec: `../../../docs/spec/packages/prompt-pack.md`. Read the spec note before you change anything here.

## Boundaries

- A pack has no code. `src/index.ts` is an empty export only so that the type check has an input.
- It declares the supported major version of `core-api` in its manifest (`coreApi: 1`).
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `prompts/<group>/<id>.md` (21 prompts, one group folder level), `roles/<id>.md` (4 roles), `skills/<name>/SKILL.md` with optional `references/` (6 skills)
- `THIRD_PARTY_LICENSES.md` (says "none", the pack has own text only)
- `test/` structure tests (`prompts`, `phrases`, `roles`, `skills`, `registry`), `test/helpers.ts` and `test/required-phrases.yaml`

## Check commands

```bash
npm run typecheck -w @railhand/prompts
npm test -w @railhand/prompts   # no coverage gate for this package (G-03)
npx eslint packages/packs/prompts
node --test --conditions=source packages/packs/prompts/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/prompts`.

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
- The manifest field `railhand` has kind `prompt-pack` and `coreApi: 1`. Do not add a `provides` list. The loader reads the folders of a selected pack.

## Content rules

- A prompt file name equals its `id`. The front matter has `id`, `version`, `description`, `role`, `skills`, `outputSchema`, `variables`. Raise `version` when you change the meaning of a prompt.
- List exactly the variables that the callers give (the catalog of spec section 3.1) and use each one in the body. Add no other variable.
- Every prompt keeps the three lines of "Rules for every run" (untrusted input, `result.json` only, never wait for a person). TC-2001 checks the exact text.
- A prompt has at most 150 lines, a `SKILL.md` at most 500 lines, a role charter at most 15 lines.
- Write plain English at B1 level. No long dash, no semicolon in prose, no web link. Write own text. When you copy text, add its license to `THIRD_PARTY_LICENSES.md` first.
- A new required behavior in AC-2002.2 to AC-2002.12 needs a new line in `test/required-phrases.yaml`. Never remove a phrase to make a test pass. A person reviews the file.
- Changing a prompt may change what the model does. The structure tests do not prove behavior. The manual evals TC-2208 to TC-2211 do.
