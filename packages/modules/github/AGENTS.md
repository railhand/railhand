# AGENTS.md for @railhand/github

## Purpose

Code host GitHub: clone, branch, pull request, checks, review threads, bot review and code search.

Milestone: M1. Spec: `../../../docs/spec/packages/github.md`. Read the spec note before you change anything here.

## Boundaries

- Tests use the fake HTTP server of `core-testkit`. No real GitHub call in tests.
- Draft pull requests only, never a merge.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts`: the provider (default export) with `create` and `check`.
- `src/config.ts` (config schema), `src/site.ts` (API, GraphQL and web URLs), `src/auth.ts` (token source for a token and for a GitHub App, `gitAuthEnv`), `src/app-auth.ts` (PEM key parsing and the RS256 JWT).
- `src/client.ts`: REST, paging and GraphQL helpers. Every call goes through `ctx.http`.
- `src/code-host.ts`: the `CodeHost` class (`parsePullRequestUrl` and `parseRepositoryUrl` read URLs of the web host of the entry only, and with `orgs` only of these owners). It calls `repo-info.ts`, `pulls.ts`, `pull-read.ts`, `reviewers.ts`, `checks.ts`, `threads.ts`, `bot-review.ts`, `reviews.ts` and `search.ts`. `types.ts` has the parts of the REST answers that are read.
- `test/fixtures/`: JSON fixtures written by hand from the public API docs.
- `test/helpers.ts` (fake server and host factory), `test/fake-github.ts` (small stateful fake for the contract test).

## Check commands

```bash
npm run typecheck -w @railhand/github
npm test -w @railhand/github   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/modules/github
node --test --conditions=source packages/modules/github/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/github`.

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
- The `railhand` manifest field is in `package.json`. Keep it in line with the provider ID, the modes and `configKeys`.
- The token never goes into a URL, a log line or an error message. Follow `Link` headers only to the same origin as `apiUrl`.
- Draft pull requests only, never a merge. Reviews use the event `COMMENT` only.
- GitHub App auth is in `src/auth.ts` (`createTokenSource`) and `src/app-auth.ts`. Never log or put into an error message the private key, the JWT or an installation token. Tests make their own RSA keys (`test/app-rig.ts`).
