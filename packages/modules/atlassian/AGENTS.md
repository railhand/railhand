# AGENTS.md for @railhand/atlassian

## Purpose

Jira and Confluence tracker setup, Jira mention notifier and auth methods.

Milestone: M3. Spec: `../../../docs/spec/packages/atlassian.md`. Read the spec note before you change anything here.

## Boundaries

- Tests use the fake HTTP server of `core-testkit`. No real Atlassian call in tests.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts`, `src/client.ts`, `src/auth/*.ts`
- `src/jira/**`, `src/confluence/**`, `src/mention.ts`, `src/commands/*.ts`
- `src/jira/` has one file for each part of the `IssueTracker` (`polling`, `read`, `status`, `messages`, `subtasks`, `links`, `attachments`) and the `JiraStateStore`. `tracker.ts` only delegates. All files share one `JiraSession` (client, config and small caches).
- `src/text-escape.ts` has `unescapeMarkdown`, which both converters use for normal text and escapes, never for code. `src/jira/types.ts` also has `issuePath`, `src/jira/search.ts` has `labelJql`, `src/jira/labels.ts` changes the labels (also the label of a finished story), and `src/jira/properties.ts` has `assertPropertySize` (the one size check of a property).
- `src/jira/adf.ts` (Markdown to ADF with `marked`) and `src/jira/adf-read.ts` (ADF to Markdown). `src/jira/safe-href.ts` decides which links an ADF text may keep (only `http`, `https` and `mailto`). `src/jira/properties.ts` reads the issue properties and checks their `schemaVersion` with a zod schema. `src/confluence/storage.ts` (Markdown to the Confluence storage format) uses the same lexer, and `src/confluence/storage-read.ts` turns a storage body into plain text for comments.
- `src/confluence/` has `docs-store.ts` (the `DocsStore`), `pages.ts` (list, create, update and property of pages), `states.ts` (page status and the status name check), `comments.ts`, `storage.ts` and `storage-read.ts`. `src/mention.ts` is the notifier `jira-mention`.
- `src/auth/` has one file for each auth method (`api-token.ts`, `oauth2-3lo.ts`, `client-credentials.ts`) and `index.ts` with `createAuth`. `src/commands/login.ts` is `railhand atlassian login` (local callback server on 127.0.0.1, seams `openBrowser` and `start`). On Linux it starts `xdg-open` detached and never stops it (D-133).
- `src/settings/` is the settings section `atlassian.jira-workflow` (FR-1811): `section.ts` is the `SettingsProvider`, `view.ts` and `mapping.ts` build the form, `draft.ts` is the typed draft, `choices.ts` the choice values and status lists, `layers.ts` the inherit labels and sources, `validate.ts` the rules of spec section 3.5, `changes.ts` the YAML block and `knowledge.ts` what was read from Jira. The section sends only `GET` requests with the signal of the core. `src/jira/projects.ts` has the project, status and permission reads. `src/settings/states.ts` repeats the story and part states, because a module imports `core-api` for types only.
- `test/settings-rig.ts` is a fake of the Jira calls of the section, and `test/settings-*.test.ts` are the tests of TC-1822 to TC-1830.
- `test/fake-jira.ts` is a stateful fake Jira, `test/fake-confluence.ts` a stateful fake Confluence, `test/oauth-rig.ts` a fake token endpoint for the OAuth tests. `test/fixtures/` has JSON fixtures written from the public API docs.

## Check commands

```bash
npm run typecheck -w @railhand/atlassian
npm test -w @railhand/atlassian   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/modules/atlassian
node --test --conditions=source packages/modules/atlassian/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/atlassian`.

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
- Never write a token, a client secret or a refresh token to a log, to `railhand` output or to YAML. `oauth.json` has the file mode 600.
- The two fixtures `test/fixtures/convert.md` and `convert.storage.xml` are reviewed by a person. Do not change an expected value without asking.
- Update `README.md` (config block, credentials, doctor, limits, troubleshooting, example, chosen details) and this file when you change the package.
- The `railhand` manifest field in `package.json` must stay in line with the provider (`id`, `modes`, `configKeys`, `provides.adapters`). See `core-api` section 3.3.
