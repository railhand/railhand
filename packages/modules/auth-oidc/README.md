# @railhand/auth-oidc

Lets people log in to the `railhand` web page with any OpenID Connect identity provider, for example Okta, Keycloak or Microsoft Entra ID.

## Why this package exists

In service mode the web page can start actions and turn on the kill switch, so only known people may open it. Most companies already have an identity provider that speaks OpenID Connect (OIDC). This plugin connects the web page to it, so people use their normal company login. It is a separate plugin, not bundled with the `railhand` command, because many teams do not need it and the login code is security code that is easier to review alone.

## What it does

- Adds the login method `oidc` for the `web-ui` module. It uses the Authorization Code flow with PKCE.
- Sends the browser to the identity provider and checks the answer: the token signature, the issuer, the audience, the expiry and a one-time `nonce`.
- Reads the name, the verified e-mail address and the groups of the user from the ID token.
- Can limit access to the people who are in at least one of the groups that you list.
- Has no extra library. The signature check uses `node:crypto`.
- Works in the modes `service` and `local`.

## Install

This plugin is not bundled in the `railhand` distribution. Install it with `railhand plugin add`. It needs the `web-ui` module, which is bundled:

```bash
railhand plugin add @railhand/auth-oidc@0.1.0
railhand doctor
```

`railhand plugin add` also accepts a tarball that `npm pack` made. The plugin goes into the folder `plugins.dir` (by default `~/.railhand/plugins`).

To work on the code of this repository, install the workspace from the repository root:

```bash
npm ci --ignore-scripts
```

## Configure

> **Security.** This plugin decides who may open an admin page.
> - Keep the client secret in an environment variable and never in the config file. The config holds only the name of the variable.
> - With `groups: []` (the default) every person who can log in at your identity provider can use the page. List the allowed groups in `oidc.groups`.
> - Use `https` for the issuer, the redirect URL and the `publicUrl` of the web page. Plain `http` is allowed only for a loopback host (`127.0.0.1`, `localhost` or `[::1]`). In service mode the plugin refuses a plain `http` issuer and plain `http` endpoints of the discovery document, but the config check accepts a loopback `http` `redirectUrl` in any mode, so do not use one in service mode.
> - A person must review the security code before each merge: `src/jwt.ts`, `src/claims.ts`, `src/jwks.ts` and `src/provider.ts`.

Register the orchestrator as a web application at your identity provider. Use the authorization code flow and the redirect URL `https://orch.yourcompany.example/login/callback`. Then add this to your config file (by default `~/.railhand/config.yaml`). These lines are a part of a config. A `service` config also needs the tracker `atlassian`.

```yaml
mode: service

web:
  host: 0.0.0.0
  auth: oidc
  publicUrl: https://orch.yourcompany.example
  sessionSecretEnv: RAILHAND_WEB_SECRET

oidc:
  issuer: https://idp.yourcompany.example
  clientId: railhand
  clientSecretEnv: OIDC_CLIENT_SECRET
  redirectUrl: https://orch.yourcompany.example/login/callback
  groups: [orch-users]
```

Set the two secrets before you start `railhand serve`:

```bash
export OIDC_CLIENT_SECRET=<client secret from your identity provider>
export RAILHAND_WEB_SECRET="$(openssl rand -base64 48)"
```

The page settings are in the README of [web-ui](../web-ui/README.md). All `oidc` keys are in [Configuration reference](#configuration-reference).

## Make changes

Code is in `src/`:

- `src/index.ts`: the module provider (id `oidc`).
- `src/config.ts`: the schema of the `oidc` block.
- `src/provider.ts`: `OidcAuthProvider` with `begin`, `complete` and `check`.
- `src/discovery.ts` and `src/jwks.ts`: the provider discovery document and the key cache.
- `src/jwt.ts` and `src/id-token.ts`: the token form, the algorithm list and the signature check.
- `src/claims.ts`: the claim checks and the user data.
- `src/token.ts`, `src/remote.ts`, `src/saved.ts`, `src/pkce.ts`, `src/url.ts`: token request, HTTP helper, saved login data, random values and the https check.
- `test/`: a fake OIDC provider (`fake-oidc.ts`, `keys.ts`) on `127.0.0.1` and one test file for each topic.

Write the test first, and see it fail, then write the code. The full rules are in [AGENTS.md](AGENTS.md). This is high risk code, so a person must review every change.

The most typical change is a new claim rule, for example to read the groups from a different claim:

1. Write a failing test in `test/user.test.ts` with a token from the fake provider.
2. Change `src/claims.ts`. Never read a claim before the signature is checked.
3. Update [Chosen details](#chosen-details) and run the commands in the next section.

## Check and build

Run these from the repository root:

```bash
npm run typecheck -w @railhand/auth-oidc
npx eslint packages/modules/auth-oidc
npm test -w @railhand/auth-oidc
npm run build -w @railhand/auth-oidc
```

Run one test file:

```bash
node --test --conditions=source packages/modules/auth-oidc/test/user.test.ts
```

On a Mac whose default Node.js is older than 24.12, run `export PATH=/opt/homebrew/bin:$PATH` first.

## Documentation

The user pages of this module are in `docs/`. Read them in this order.

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the module does, its port and modes, where it fits and what you need |
| [docs/configuration.md](docs/configuration.md) | The `oidc` keys, the secret variables, the environment form of each key and examples |
| [docs/how-it-works.md](docs/how-it-works.md) | The login flow, the token checks, the user mapping, the session and the limits and safety rules |
| [docs/troubleshooting.md](docs/troubleshooting.md) | What `railhand doctor` prints and the causes and fixes of common problems |

## Package facts

| Field | Value |
|---|---|
| Kind | Module (plugin), not bundled. |
| Module id | `oidc` (adapter `AuthProvider` with ID `oidc`, kind `redirect`) |
| Modes | `service`, `local` |
| Milestone | M5 |
| License | Apache 2.0 |
| Spec | [auth-plugins.md](../../../docs/spec/packages/auth-plugins.md) |

**Security review.** The plugin covers FR-1901 (TC-1901 to TC-1904 and the oidc part of TC-1909). **A person must review the security code before it is merged** (plan section 7): `src/jwt.ts`, `src/claims.ts`, `src/jwks.ts`, `src/provider.ts`.

The plugin lets users log in to the web page with any OpenID Connect provider (OIDC Core 1.0) that supports the Authorization Code flow. It has the adapter `AuthProvider` with ID `oidc` and kind `redirect`. The `web-ui` module sends the browser to `GET /login`, the provider sends it back to `GET /login/callback`, and the web server keeps the session. This plugin never calls a tracker. It has no runtime dependency and no JWT library: the signature check uses `node:crypto`.

## Configuration reference

The config key of the plugin is `oidc`. Modes: `service` and `local`. Set `web.auth: oidc` and add the `oidc` block.

```yaml
web:
  auth: oidc
  publicUrl: https://orch.yourcompany.example

oidc:
  issuer: https://idp.yourcompany.example          # required, https
  clientId: railhand                        # required
  clientSecretEnv: OIDC_CLIENT_SECRET              # required, the NAME of an environment variable
  redirectUrl: https://orch.yourcompany.example/login/callback   # required, <web.publicUrl>/login/callback
  scopes: [openid, profile, email, groups]         # default, must include openid
  groups: [orch-users]                             # default [] (every authenticated user may enter)
```

| Key | Default | Meaning |
|---|---|---|
| `issuer` | none | The issuer URL. The plugin reads `<issuer>/.well-known/openid-configuration`. It must be `https`. Plain `http` is accepted by the config only for `127.0.0.1`, `localhost` or `[::1]`, and in service mode the plugin refuses it when it starts a login and in `doctor`. No query, no fragment. |
| `clientId` | none | The client ID of this application at the provider. It must be the audience (`aud`) of the ID token. |
| `clientSecretEnv` | none | The NAME of the environment variable that holds the client secret. It must match `^[A-Z][A-Z0-9_]*$` (capital letters, digits and `_`). The config never holds the secret. |
| `redirectUrl` | none | The address that the provider sends the browser back to. Register the same URL at the provider. The web page answers only the path `/login/callback`. The config check accepts `https`, and `http` for a loopback host in any mode (also in service mode, where it makes no sense). No query, no fragment. |
| `scopes` | `[openid, profile, email, groups]` | The scopes of the login request. |
| `groups` | `[]` | Allowed groups. When it is set, a user needs at least one of them in the `groups` claim, else the login ends with "Access denied". |

The `oidc` block is optional for the schema, so an installed but unused plugin does not stop the start. Without the block the plugin gives no adapter and its check is `ok` with the note "not configured". With `web.auth: oidc` and no block, no `AuthProvider` named `oidc` exists: `railhand doctor` prints `Web page problem: web.auth is "oidc", but the config has no block "oidc", ...` and ends with exit code 1, and `serve` starts without the web page and logs `The login method "oidc" is not running. Check that its plugin is installed and that the config has the block of the plugin, or change web.auth`.

## Credentials

- The client secret: the environment variable named by `oidc.clientSecretEnv`. It is read with `ctx.secrets` at each login, sent only to the token endpoint of the provider, and never logged. The plugin uses a confidential client (a secret is required).
- Register the application at the provider as a web application with the authorization code flow, the redirect URL from `oidc.redirectUrl`, and the scopes above. Client authentication is `client_secret_basic` (default) or `client_secret_post`, taken from the discovery document.
- Make the provider put a `groups` claim (a list of texts) into the ID token when you use `oidc.groups`. The plugin reads the claim from the ID token only. It does not call the userinfo endpoint.

## `doctor`

`railhand doctor` runs `check`. It checks that the environment variable of the secret is set, reads the discovery document, checks it (issuer, https endpoints, code flow, S256, a signing algorithm that the plugin accepts, a client authentication method that the plugin supports), and loads the keys. It fails when no usable signing key is published. It adds warnings when `oidc.redirectUrl` does not end with `/login/callback` or when the provider does not list a configured scope. It writes nothing and sends no secret. Without an `oidc` block it passes with the note "not configured".

## Limits per system

- Signature algorithms: `RS256` (RSA keys of 2048 bits or more) and `ES256` (EC P-256). `none`, `HS*` and every other algorithm are refused. The header must fit the key type, and a `crit` header is refused.
- The ID token must not be longer than 32768 characters. A login may take 10 minutes from the redirect to the callback.
- The discovery document and the keys are cached for one hour. An unknown `kid` loads the keys once more, but at most once in 30 seconds (this stops a request storm from forged tokens).
- Clock skew for `exp`, `nbf` and `iat` is 60 seconds.
- Each call to the provider has the core timeout of 30 s. The plugin does not follow redirects of the provider. `ctx.http` retries a `transient` error (HTTP 408, 429, 5xx or a network error) up to 3 times, also the POST to the token endpoint. The waits alone add up to 7 seconds, and the browser waits.

## Troubleshooting

| Message | What to do |
|---|---|
| `The environment variable ... (oidc.clientSecretEnv) is not set` | Export the variable in the environment of the orchestrator. |
| `The issuer in the discovery document does not match oidc.issuer` | Copy `issuer` exactly from the discovery document (a trailing slash counts). |
| `The discovery document has an endpoint that is not an https URL` | The provider must use https. |
| `The identity provider refused the token request (HTTP 400)` | The code is used or old, the redirect URL differs from the registered one, or the secret is wrong. |
| `The token audience does not match this client` | `oidc.clientId` differs from the client that the provider put in `aud`. |
| `The token has expired` | The clock of the server is wrong by more than 60 seconds. Check NTP. |
| `No signing key of the provider fits the token` | The provider signs with an algorithm or key type that the plugin does not accept, or the keys changed twice in 30 seconds. Try again later. |
| `Access denied` | The user has none of the groups in `oidc.groups`, or the provider sends no `groups` claim (check the `groups` scope and the claim mapping). |
| The provider rejects the scope `groups` | Some providers do not know that scope. Remove it from `oidc.scopes` and map the claim at the provider. |
| `The login has expired. Start again.` | The login took more than 10 minutes, or the login cookie is gone. |

## Chosen details

- **Flow and checks.** `begin` reads the discovery document, makes `state`, `nonce` and a code verifier (32 random bytes each), and redirects with `code_challenge_method=S256`. The web server keeps `{ state, nonce, codeVerifier, createdAt }` in its signed login cookie (10 minutes) and gives it back to `complete`. `complete` checks the saved data and its age, compares `state` in constant time, sends the code with the verifier to the token endpoint, and checks the ID token. The order is fixed: form and header (algorithm allowlist), signature, and only then the claims (`iss`, `aud`, `azp`, `exp`, `nbf`, `iat`, `nonce`, `sub`). No claim of an unsigned or wrongly signed token is read.
- **Keys.** A key is used only when its `kty` fits the algorithm, `use` is `sig` or missing, `alg` is missing or equal, and `key_ops` (when set) has `verify`. A token with no `kid` is accepted only when the provider has exactly one fitting key.
- **Audience.** A list in `aud` must contain `oidc.clientId`. A list with more than one entry also needs `azp` equal to it. An `azp` claim must always equal the client ID.
- **Discovery checks.** The document must name the same `issuer`, https endpoints, and (when it lists them) the code flow, `S256` and an accepted signing algorithm. The plugin uses `client_secret_basic` unless the provider lists only `client_secret_post`. The plugin does not accept a provider that supports neither.
- **E-mail.** The `email` claim is given to the core only when `email_verified` is missing or the boolean `true`, because the tracker maps the e-mail to a person. A text such as `"true"` counts as not verified. The user name is `name`, then `preferred_username`, then a verified e-mail, then `sub`. The user ID is `sub`.
- **Groups.** The `groups` claim may be a list or one text. Anything else gives no groups.
- **Errors.** Every failed login is an `OrchError` of kind `permanent` with a short fixed message (the `web-ui` page shows it). The text of a provider answer, tokens, codes and secrets are never in a message or a log line. A log line has only a reason such as "The token audience does not match this client" and the HTTP status. Errors of the provider network are `transient` or `permanent` as `ctx.http` classifies them.
- **Plain http.** `http` is accepted for a loopback issuer only outside service mode. It exists for local tests with a fake provider.
- **The `oidc` block is optional** in the schema (see Configuration).
- **Not done.** No userinfo call, no refresh token, no logout at the provider (the web page keeps its own session), no `max_age`, no `at_hash` check (the access token is not used), no encrypted ID tokens (JWE), no private key client authentication.
- **Tests.** A fake OIDC provider on `127.0.0.1` (`test/fake-oidc.ts`, with `startFakeHttp`) checks PKCE for real: its token endpoint refuses a code verifier that does not match the challenge. The tests make their own RSA and EC keys.
