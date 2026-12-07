# AGENTS.md

Rules for coding agents that work in this repository. Read this file, then the spec in `docs/spec/` (start with `docs/spec/README.md` and `docs/spec/plan.md`), then the package note of your task.

## What this repository is

A monorepo (npm workspaces) of Railhand `railhand`. TypeScript, ES modules only, Node.js 26 (minimum 24.12). Packages are in `packages/`. The checks of the repository are in `scripts/`. The spec is a copy in `docs/spec/` and must not change without the owner (plan section 7).

## Set up

```bash
export PATH=/opt/homebrew/bin:$PATH   # only on a Mac whose default Node.js is older than 24.12
npm ci --ignore-scripts
```

Do not run `npm install`, do not change `package-lock.json` and do not add a dependency. Install only with `npm ci`. When you need a new dependency, stop and ask.

## Check commands

Run these after each task. While other agents work in the same tree, run them scoped to your own package.

| Gate | Whole repository | Scoped to one package |
|---|---|---|
| G-01 type check | `npm run typecheck` | `npm run typecheck -w @railhand/<name>` |
| G-02 lint | `npm run lint` | `npx eslint packages/<path>` |
| G-03 tests and coverage | `npm test` and `npm run test:scripts` | `npm test -w @railhand/<name>` |
| G-04 repository checks | `npm run check:repo` | same (only your own findings count) |
| G-05 build | `npm run build` | `npm run build -w @railhand/<name>` |

One test file: `node --test --conditions=source packages/<path>/test/<file>.test.ts`.
`e2e:fast` and `e2e:jvm` run the real end-to-end tests (see `e2e/README.md`). `e2e:fast` takes some minutes, because TC-2203 and TC-2204 are long. `e2e:jvm` needs a JDK, Maven and Gradle. `pack:smoke` and `docker:smoke` need `npm run build` first. `docker:smoke` also needs Docker.

When your task is done, add its ID to the end of `docs/tasks-done.json`.

CI cost: the repository is private, so GitHub counts a minute on Windows 2 times and a minute on macOS 10 times. A pull request and a push to `main` run only Linux with Node.js 26. All legs run every Sunday, by hand (`workflow_dispatch`), in a release, and in a pull request with the label `full-ci`. Run the gates locally before you push, and put several small tasks in one pull request.

## Rules

- **Test first.** Write the test cases of the task as failing tests with the test case ID at the start of the test name, for example `test('TC-301 decide is pure', ...)`. See them fail for the expected reason, then write the code. `scripts/check-tc-ids.ts` checks the IDs against `docs/spec/tc-index.json`.
- Tests use `node:test` and `node:assert/strict`. Use doubles only at port seams (fakes of `core-testkit`, a fake HTTP server on `127.0.0.1`). File system and `git` are real, in temp folders.
- Never weaken, skip or delete a failing test. Never lower a coverage threshold. Never turn off a lint rule. Never change an expected value in a test without asking.
- Change only the files of your task. Shared files get added lines only: `package.json`, `README.md`, `AGENTS.md` and `src/index.ts` of a package, `core-engine/src/cli/commands.ts`, one line in each of the two action tables `HANDLERS` (`core-engine/src/actions/executor.ts`) and `META` (`core-engine/src/actions/action-meta.ts`), `packages/cli/package.json`, `docs/tasks-done.json`. Read such a file again right before you edit it and make a small targeted edit.
- Use `spawn` with an argument list. Never `child_process.exec`, never a shell.
- Allowed runtime libraries: `zod` 4, `yaml` 2, `marked`, `ldapts`. No agent SDKs and no web frameworks. A module imports `core-api` with `import type` only and never imports another module or `core-engine`. At run time it uses `ctx.error` and `ctx.isOrchError`. Packages import each other by package name, never by a relative path outside the package folder.
- No prompt text in TypeScript. Prompts, roles and skills are files in the prompt pack. No string literal over 400 characters in non-test `.ts` files.
- Do not run a real AI agent, do not call a real external system (GitHub, Jira, Confluence, Slack, OIDC, LDAP) and do not publish anything. Steps that need a person are not done. Write the code and the tests with fakes, and list the skipped step in your report.
- Use only placeholders: `yourcompany`, `github.yourcompany.example`, `yourcompany.atlassian.net`. No real company name or internal URL.
- Never commit secrets, tokens or recorded data that is not scrubbed (`npm run scrub-fixture -- <file>`).

## Code style

- Limits are lint errors: 400 lines per file (tests excluded), 80 lines per function, complexity 15. Write small files and functions.
- Lint uses `strictTypeChecked` and `stylisticTypeChecked`. In practice this means: `interface` for object types, `import type` for type imports, no floating promises, no non-exhaustive `switch` over a union (end with `assertNever`), and no unsafe `any`.
- TypeScript flags: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `erasableSyntaxOnly` (no `enum`, no parameter properties, no namespaces), `verbatimModuleSyntax`, and `rewriteRelativeImportExtensions`. Write relative imports with the `.ts` extension.
- All times are UTC ISO strings. Logic gets a `Clock`, never `Date.now()` or `setTimeout` (D-21).
- Docs and comments use plain English at B1 level. No long dash. No semicolons in prose. Avoid idioms and phrasal verbs.

## Layout

```
package.json  tsconfig.base.json  eslint.config.mjs  .npmrc  .editorconfig  .gitattributes
packages/     core-api, core-engine, core-testkit, cli, modules/<id>, packs/prompts, packs/best-practices
scripts/      repository checks and helpers, with tests in scripts/test (see scripts/README.md)
e2e/          end-to-end tests (fast/, jvm/), test-only plugins (plugins/) and the harness (harness/), see e2e/README.md
fixtures/     repos/ (fixture repositories) and scenarios/ (stories, fake agent steps, patches)
docs/spec/    copy of the spec, tc-index.json (generated)
docs/tasks-done.json
.github/workflows/  ci.yml, e2e-jvm.yml, release.yml
```

Each package has `package.json`, `tsconfig.json` (type check of `src/` and `test/`), `tsconfig.build.json` (writes `dist/` from `src/`), `src/`, `test/`, `README.md`, `AGENTS.md` and `LICENSE`.

## Gotchas

- An empty `test/` folder passes `npm test` (Node.js runs 0 tests and the coverage is 100 %). A package needs no placeholder test.
- Every module and both packs have the `railhand` manifest field in `package.json`. `core-api`, `core-engine`, `core-testkit` and `cli` do not have it, so the plugin loader never treats them as plugins. Do not add it to them.
- `tsconfig.build.json` clears `customConditions`, so a package builds against the `dist/*.d.ts` of the packages it uses. `npm run build` follows the order of the `workspaces` list in the root `package.json`. Keep that order when you add a package.
- `docs/spec/` is the reference for the gates. When the spec is unclear or wrong, stop and ask. Do not guess.
