# AGENTS.md for @railhand/web-ui

## Purpose

Optional web page with a control API client, kill switch and failure list.

Milestone: M2, settings M5.1. Spec: `../../../docs/spec/packages/web-ui.md`. Read the spec note before you change anything here.

## Boundaries

- The only package that may use `node:http`.
- `static/` is not counted in coverage.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts` (module provider), `src/web-ui.ts` (the `WebUi`), `src/server.ts` (request flow), `src/routes.ts` (API route table), `src/api.ts` (API handlers), `src/settings-api.ts` (settings routes, role `admin`), `src/login.ts` and `src/login-page.ts` (login routes), `src/session.ts` (signed cookies, CSRF token), `src/client-address.ts` (client address and `X-Forwarded-For` from listed proxies), `src/csrf.ts` (Host and Origin checks), `src/headers.ts`, `src/body.ts`, `src/static.ts` (fixed file list), `src/config.ts`, `src/auth-none.ts`, `src/notifier.ts`
- `static/` plain HTML, CSS, JS and SVG (no library, no build step). The scripts share one object `window.AO`. The page "Settings" is `js/settings-model.js` (no DOM, tested with `node:vm`), `js/settings-fields.js` and `js/settings.js`. Its sections come from selected modules; the empty state shows how to enable Atlassian Jira workflow settings.
- `test/fake-page.ts` (a very small fake browser) and `test/app-server.ts` run the scripts of `static/js/` with `node:vm`, see the `*-script.test.ts` files.
- `test/` real `node:http` tests on random ports with `FakeControlApi`. `test/demo.ts`, `test/demo-control.ts` and `test/settings-demo.ts` are for `npm run demo` (sample data, port 8787, `DEMO_SETUP=1` for the setup mode)

## Security rules for this package

- A person must review every change of `csrf.ts`, `session.ts`, `server.ts`, `login.ts`, `api.ts` and `settings-api.ts`.
- Every `POST` needs the `Origin` check and the CSRF token. Every request needs an accepted `Host` header. Do not add a route that skips them.
- Only the fixed file list of `src/static.ts` is served. Never build a file path from a request.
- Local mode listens on `127.0.0.1` only. `web.auth: none` is for local mode only. Service mode needs a login plugin, an `https` `publicUrl` and a session secret.
- The page JavaScript uses `textContent` and DOM methods. Never `innerHTML`. No external URL, no inline script, no inline style, no font file.
- Every settings route needs the role `admin`. An audit line of a settings call never holds a value of the draft.
- Secrets and tokens never go into a page, a log line or an error text.

## Check commands

```bash
npm run typecheck -w @railhand/web-ui
npm test -w @railhand/web-ui   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/modules/web-ui
node --test --conditions=source packages/modules/web-ui/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/web-ui`.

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
- The `railhand` manifest field in `package.json` must stay in line with the provider (`id`, `modes`, `configKeys`, `provides.adapters`). See `core-api` section 3.3.
