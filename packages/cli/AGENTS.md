# AGENTS.md for @railhand/cli

## Purpose

The installable `railhand` command with all open source modules and packs, example configs and the Docker image.

Milestone: M1. Spec: `../../docs/spec/packages/distribution.md`. Read the spec note before you change anything here.

## Boundaries

- `bin.ts` only calls `runMain(process.argv.slice(2), { distributionDir })` of `core-engine`. No logic goes into it.
- All bundled packages are in `dependencies`. A test (TC-1001) checks the list against the modules folder. A new open source module must be added to the list and to that test.
- This package has no `railhand` field. It is not a plugin.
- `auth-oidc` and `auth-ldap` are plugins and are not bundled.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/bin.ts` calls `runMain` of `core-engine` with `distributionDirOf(import.meta.url)`
- `src/dist-dir.ts` finds the package folder, `src/index.ts` exports it
- `examples/config/{local-markdown,local-atlassian,github-actions,service}.yaml` (placeholders only)
- `examples/github-actions/railhand.yml`
- `Dockerfile` and `.dockerignore`. The build context is made by `scripts/docker-context.ts`, the check is `scripts/docker-smoke.ts` (`npm run docker:smoke`, gate G-11)
- `test/bin.test.ts` (TC-1001) and `test/examples.test.ts` (TC-1002)
- `test/docker-files.test.ts` (TC-1004 and TC-1005: Dockerfile, `.dockerignore`, `release.yml`, `ci.yml` job `docker`, README sections)
- `test/module-docs-examples.test.ts` (TC-2308): each `# example-config` block of a module `docs/configuration.md` that sets `mode` must pass the start checks

## Check commands

```bash
npm run typecheck -w @railhand/cli
npm test -w @railhand/cli   # no coverage gate for this package (G-03)
npx eslint packages/cli
node --test --conditions=source packages/cli/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo`, `npm run build` and `npm run pack:smoke` (gate G-10, it needs the build). `npm run docker:smoke` (gate G-11) needs Docker, the build and the pinned gitleaks SHA-256.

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
- Example configs hold placeholders only and must pass `railhand config show` and the start checks (TC-1002). Run the examples test after each change of a module config schema.
