# AGENTS.md for @railhand/auth-oidc

## Purpose

Login plugin for any OpenID Connect provider (module id `oidc`).

Milestone: M5. Spec: `../../../docs/spec/packages/auth-plugins.md`. Read the spec note before you change anything here.

## Boundaries

- Plugin, not bundled in `cli`. Installed with `railhand plugin add`.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/index.ts`: default `ModuleProvider` (id `oidc`) and exports.
- `src/config.ts`: the zod schema of the `oidc` block.
- `src/provider.ts`: `OidcAuthProvider` (`begin`, `complete`, `check`). It has no `process.env` access: secrets come from `ctx.secrets`.
- `src/discovery.ts`, `src/jwks.ts`: the discovery document and the key cache (one hour, one reload for an unknown `kid`, at most one in 30 s).
- `src/jwt.ts`: token form, header and algorithm allowlist, signature check with `node:crypto`.
- `src/claims.ts`: claim checks and the `AuthUser`. `src/id-token.ts` calls them in the fixed order.
- `src/token.ts`, `src/remote.ts`, `src/saved.ts`, `src/pkce.ts`, `src/url.ts`: token request, HTTP helper, saved login data, random values and constant time compare, https check.
- `test/`: a fake OIDC provider (`fake-oidc.ts`, `keys.ts`) and one test file per topic.

## Security rules (HIGH risk, a person must review every change)

- Never read a claim before the signature is checked. Never allow an algorithm outside `ALLOWED_ALGS`. Never accept `none`.
- Compare `state`, `nonce`, issuer and audience in constant time (`safeEqual`).
- Never log or return a token, a code, a code verifier or the client secret. Error messages are fixed short texts.
- Never add a JWT library or any dependency. Use `ctx.http` and `ctx.secrets`, never `fetch` and `process.env`.
- A change here needs a new test for the case that it changes, and the test must fail first.

## Check commands

```bash
npm run typecheck -w @railhand/auth-oidc
npm test -w @railhand/auth-oidc   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/modules/auth-oidc
node --test --conditions=source packages/modules/auth-oidc/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/auth-oidc`.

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
