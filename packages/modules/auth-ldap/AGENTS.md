# AGENTS.md for @railhand/auth-ldap

## Purpose

Login plugin for LDAP over TLS (module id `ldap`).

Milestone: M5. Spec: `../../../docs/spec/packages/auth-plugins.md`. Read the spec note before you change anything here.

## Boundaries

- Plugin, not bundled in `cli`. Installed with `railhand plugin add`.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts`: the module provider (default export), `makeProvider(connectorFor)` for tests, creates the adapter `AuthProvider:ldap`.
- `src/provider.ts`: `LdapAuthProvider` (form login, search, user bind, groups, `checkService` for `doctor`). Security code.
- `src/config.ts`: the strict `ldap` config block, `isLdapsUrl`.
- `src/escape.ts`: RFC 4515 escaping, `fillFilter`, `andFilters`, `hasPlaceholder`, `isSingleFilter`. Security code.
- `src/login-limiter.ts`: `LoginLimiter`, one bounded table of failures. Security code.
- `src/login-guard.ts`: `LoginGuard`, five separate tables (source 20, pair 5, user name 50, DN and source 5, DN 50 failures in 15 minutes). Security code.
- `src/input.ts`: form checks, the empty password refusal, the user name key and the source key.
- `src/directory.ts`: attribute, group and `AuthUser` mapping.
- `src/connection.ts`: the small interface to a directory (`LdapConnection`). Tests use a fake of it.
- `src/ldapts-client.ts`: the only file that imports `ldapts`. TLS settings are fixed here.
- `test/`: `fake-ldap.ts` (in-memory directory), `helpers.ts`, one test file for each source file.
- `package.json`: `bundleDependencies` must name every entry of `dependencies` (AC-1902.13). `scripts/bundle-deps.ts` copies them into the package folder before a pack or a publish.

## Security rules for this package

- `ldaps://` only. No setting may turn off the certificate or host name check.
- Never log, store or return the password. Never put a password, DN or filter in an error message.
- Every value in a filter goes through `escapeFilterValue` (use `fillFilter`).
- `groupFilter` has two forms (spec `auth-plugins` section 3). With `{dn}` or `{username}` it is a group search after the login. Without a placeholder it is joined to `userFilter` as `(&<userFilter><groupFilter>)` in the user search, and a user outside the group gets the error of a wrong password. Keep both forms and their tests (TC-1910 to TC-1912).
- A good login must not clear the source table or the user name table. A refusal by the source limit has the text of a wrong password. Never log an address. Keep the tables apart (TC-1913 to TC-1918, TC-1934).
- A lock of a DN table has the text of a wrong password, makes no user bind and keeps the try counted for the typed name and the source (TC-1930 to TC-1933).
- Never send an empty password or an empty DN to a bind.
- Bind the user with the DN that the search returned, on its own connection.
- A person must review changes to the files marked as security code.

## Check commands

```bash
npm run typecheck -w @railhand/auth-ldap
npm test -w @railhand/auth-ldap   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/modules/auth-ldap
node --test --conditions=source packages/modules/auth-ldap/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/auth-ldap`.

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
