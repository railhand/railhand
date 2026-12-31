# AGENTS.md for @railhand/core-testkit

## Purpose

Contract tests per port, in-memory fakes, a fake HTTP server and test helpers for Railhand.

Milestone: M1. Spec: `../../docs/spec/packages/core-testkit.md`. Read the spec note before you change anything here.

## Boundaries

- Depends on `core-api` and `zod` only.
- It is a dev dependency of every module.
- The fake HTTP server listens on `127.0.0.1` only.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/contracts/` one `describe<Port>Contract` function per port (`shared.ts` has the helpers, some small ports share a file)
- `src/fakes/` in-memory fakes of the ports (`agent-runner.ts` with `agent-scenario.ts`, `code-host.ts` with `code-host-state.ts` and `bare-repo.ts`)
- `src/http/fake-server.ts` and `src/http/routes.ts` fake HTTP server (`startFakeHttp`)
- `src/util/` `clock.ts` (`fixedClock`), `temp.ts` (`tempDir`), `no-network.ts` (`blockExternalFetch`), `module-context.ts` (`testModuleContext`), `git.ts`, `call-log.ts`
- `src/builders.ts` valid test data
- `test/` tests of the test kit (TC-901 to TC-908). Other packages rely on the exported names and signatures, so do not rename them. Add optional parameters only.

## Check commands

```bash
npm run typecheck -w @railhand/core-testkit
npm test -w @railhand/core-testkit   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/core-testkit
node --test --conditions=source packages/core-testkit/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/core-testkit`.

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
- This package is a library, so its `package.json` has no `railhand` manifest field. Do not add one, or the plugin loader would treat the package as a plugin.
