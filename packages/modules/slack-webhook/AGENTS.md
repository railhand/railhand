# AGENTS.md for @railhand/slack-webhook

## Purpose

Notifier that posts to a Slack incoming webhook.

Milestone: M3. Spec: `../../../docs/spec/packages/notifiers.md`. Read the spec note before you change anything here.

## Boundaries

- The webhook URL is a secret. It is read with `ctx.secrets` by variable name, never from YAML, and never shown in a log or an error message.
- Import `@railhand/core-api` with `import type` only.
- A message has no recipients, no report and no mention (AC-1603.2).
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts`: the `ModuleProvider` (default export) with `check()`
- `src/config.ts`: the strict `slackWebhook` config schema
- `src/notifier.ts`: `SlackWebhookNotifier` (project lookup, secret read, POST, `checkWebhooks()`)
- `src/message.ts`: the text of the message, the escaping, the project key rule
- `test/`: tests with `startFakeHttp` and `testModuleContext`. No test calls Slack. `test/hardening.test.ts` has the retry, timeout, URL rule, project lookup and message limit tests. `withCoreRetries` in `test/helpers.ts` acts like the retry rule of the core `ctx.http` without sleeping.

## Check commands

```bash
npm run typecheck -w @railhand/slack-webhook
npm test -w @railhand/slack-webhook   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/modules/slack-webhook
node --test --conditions=source packages/modules/slack-webhook/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/slack-webhook`.

## Rules

- Write the test first. A test name starts with its test case ID, for example `test('TC-301 decide is pure', ...)`.
- Tests use `node:test` and `node:assert/strict`. Use doubles only at port seams. File system and `git` are real, in temp folders.
- Never weaken, skip or delete a failing test. Never lower a coverage threshold. Never turn off a lint rule.
- This module starts no process. HTTP goes through `ctx.http`.
- Allowed runtime libraries: `zod`, `yaml`, `marked`, `ldapts`. Do not add a dependency. Ask first.
- No prompt text in TypeScript. No string literal over 400 characters in non-test code.
- Limits are lint errors: 400 lines per file (tests excluded), 80 lines per function, complexity 15.
- Lint style is `stylisticTypeChecked`: use `interface` for object types, `import type` for types, and `.ts` extensions in relative imports.
- Docs and comments use plain English at B1 level. No long dash, no semicolons in prose.
- Update `README.md` (config block, credentials, doctor, limits, troubleshooting, example, chosen details) and this file when you change the package.
- The `railhand` manifest field in `package.json` must stay in line with the provider (`id`, `modes`, `configKeys`, `provides.adapters`). See `core-api` section 3.3.
