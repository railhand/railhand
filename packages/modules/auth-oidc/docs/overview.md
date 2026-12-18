# auth-oidc: overview

The module `auth-oidc` lets people sign in to the `railhand` web page with an OpenID Connect identity provider. After this page you know what OpenID Connect is, how `auth-oidc` fits into `railhand`, which modes it supports and what you need before setup.

## What it does

The module `auth-oidc` is an external login plugin for `web-ui`. It delegates sign-in to your company identity provider, such as Keycloak, Okta, Microsoft Entra ID or Google Workspace. It verifies the signed identity token, extracts the user name, verified e-mail and groups, and hands the user profile to `web-ui`.

You can restrict access to specific groups with `oidc.groups`. The module never calls a tracker and never stores passwords. Because it is not bundled inside `@railhand/cli`, you install it once with `railhand plugin add`.

### What OpenID Connect (OIDC) is

OpenID Connect (OIDC) is an identity layer built on top of OAuth 2.0. It lets an application confirm who a person is without handling their password.

When a person opens the `railhand` web page, `web-ui` redirects their browser to your Identity Provider (IdP). The person signs in there using your normal SSO policy and multi-factor authentication (MFA). The IdP then sends the browser back with a short-lived one-time code. The `auth-oidc` module exchanges that code server-to-server for a signed ID token (JWT). It verifies the signature locally and passes the user to `web-ui`.

### Core OIDC terms used by this module

| Term | Plain meaning | How `auth-oidc` uses it |
|---|---|---|
| **Identity Provider (IdP) / Issuer** | Your SSO server, identified by its base `issuer` URL. | Configured in `oidc.issuer`. Must use `https` in `service` mode. |
| **Discovery document** | JSON metadata at `<issuer>/.well-known/openid-configuration`. | Fetched automatically and cached for 1 hour to find endpoints and keys. |
| **Confidential client** | App registration in your IdP with a Client ID and Client Secret. | `oidc.clientId` and `oidc.clientSecretEnv` authenticate the token exchange. |
| **Authorization Code + PKCE (`S256`)** | Two-step browser flow bound to a random secret `code_verifier`. | Always enabled. Stops stolen redirect codes from being exchanged. |
| **ID Token (JWT) and JWKS** | Signed token with user claims, verified with public keys from `jwks_uri`. | Verified with `node:crypto` using `RS256` or `ES256` only. |
| **`state` and `nonce`** | Random 32-byte per-login values stored in the signed `aio_login` cookie. | Prevent cross-site login forgery (CSRF) and token replay attacks. |
| **Groups claim** | List of group names inside the ID token (`groups`). | Checked against `oidc.groups` and mapped to roles by `web.roles`. |

### When to choose `auth-oidc` vs `auth-ldap`

- **Use `auth-oidc`** when your organization runs a modern SSO provider (Keycloak, Okta, Entra ID, Auth0, Google Workspace) with browser login and MFA.
- **Use [`auth-ldap`](../../auth-ldap/docs/overview.md)** when your company uses an internal LDAP or Active Directory server without an OIDC layer.

## Ports and modes

The module owns one config block, `oidc`, and provides one adapter for the port `AuthProvider`. The adapter ID is `oidc`, selected with `web.auth: oidc`. Its kind is `redirect`, so the browser leaves `railhand` for the IdP and returns to `/login/callback`.

| Item | Value |
|---|---|
| Package | `@railhand/auth-oidc` |
| Module ID | `oidc` |
| Port | `AuthProvider` |
| Adapter ID | `oidc` |
| Config key | `oidc` |
| Core API | 1 |
| Requires | The bundled `web-ui` module |

| Run mode | Works | Note |
|---|---|---|
| `local` | yes | Needs `web.auth: oidc` (the default in `local` is `none`). Useful for testing OIDC locally. |
| `github-actions` | no | Start stops with `Module oidc does not support the mode github-actions`. |
| `service` | yes | Primary production mode, where `web-ui` requires authentication. |

In `local` mode, `auth-oidc` relaxes four transport rules so you can test with a local provider:

- The issuer and endpoints may use plain `http` on `127.0.0.1`, `localhost` or `[::1]`.
- `web.publicUrl` is optional, and `web.host` stays bound to `127.0.0.1`.
- `web.sessionSecretEnv` is optional. Without it, `web-ui` generates a random key on every start and ends old sessions on restart.
- Cookies omit the `Secure` flag and `__Host-` prefix because local mode uses plain `http`.

## Where it fits

The browser talks only to `web-ui` and the Identity Provider. The `web-ui` module owns `/login`, `/login/callback`, cookies and sessions, and calls `auth-oidc` through `begin()` and `complete()`. The `auth-oidc` module handles discovery, PKCE, token exchange and JWT verification. It never exposes the raw ID token outside the module.

Figure: how the browser, `web-ui`, `auth-oidc`, `core-engine` and the Identity Provider interact during one OIDC login.

```mermaid
flowchart TB
  USER["Person + Browser<br/>password stays at IdP"]:::person

  subgraph RH["railhand server"]
    WEB["web-ui<br/>/login, /login/callback<br/>cookies: aio_login, aio_session"]:::module
    OIDC["auth-oidc (AuthProvider)<br/>begin() / complete()<br/>PKCE S256, state, nonce, JWT verify"]:::module
    CFG["Config + Secret<br/>oidc block + clientSecretEnv"]:::data
    ENG["core-engine<br/>Control API"]:::core
    WEB <-->|begin / complete| OIDC
    CFG --> OIDC
    WEB -->|authenticated actions| ENG
  end

  subgraph IDP["Identity Provider (Keycloak, Okta, Entra ID)"]
    AUTH["Authorization endpoint<br/>SSO login + MFA"]:::external
    TOK["Token endpoint<br/>code + PKCE + secret -> ID token"]:::external
    JWKS["Discovery + JWKS<br/>/.well-known + public keys"]:::external
  end

  USER -->|1. GET /login and 4. /login/callback?code| WEB
  USER <-->|2. redirect + 3. SSO sign-in| AUTH
  OIDC -->|5. server-to-server code exchange| TOK
  OIDC -->|6. fetch metadata and verify RS256/ES256| JWKS

  style RH fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style IDP fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: purple is the person and browser, green is `web-ui` or `auth-oidc`, yellow is config and secrets, blue is `core-engine` and gray is the Identity Provider.

See [How it works](how-it-works.md) for every validation step, claim check and security limit.

## What you need

Before you configure `auth-oidc`, prepare these items:

- **An OIDC Identity Provider** that supports the Authorization Code flow with PKCE (`S256`) and publishes `<issuer>/.well-known/openid-configuration`.
- **A confidential web client** registered in the IdP with a Client ID, a Client Secret and your callback URL (for example `https://railhand.yourcompany.example/login/callback`).
- **A supported signing algorithm:** `RS256` (RSA 2048 bits or larger) or `ES256` (EC P-256). Other algorithms, including `HS256` and `none`, are refused.
- **A `groups` claim in the ID token** if you plan to restrict access with `oidc.groups` or assign roles with `web.roles`. `auth-oidc` never calls the userinfo endpoint.
- **`web-ui` configuration:** in `service` mode, set `web.publicUrl` with `https` and `web.sessionSecretEnv` with a secret of at least 32 characters.
- **Local tools for install:** Node.js 24.12 or newer, plus `npm` and `tar` on your `PATH`.
- **HTTPS issuer in `service` mode:** plain `http` is allowed only on loopback hosts in `local` mode.

Install the plugin once into `plugins.dir` (`~/.railhand/plugins` by default):

```bash
railhand plugin add @railhand/auth-oidc@0.1.0
```

> [!WARNING]
> Passing a package name makes `npm` contact the npm registry. To install offline from a local build, run `npm pack --workspace @railhand/auth-oidc` in a clone and pass the `.tgz` path to `railhand plugin add`. The package has zero runtime dependencies, so it needs no `npm-shrinkwrap.json`. See [Install](../../../cli/docs/install.md#add-the-login-modules).

Verify that the plugin loaded cleanly:

```bash
railhand plugin list
```

The output should list `@railhand/auth-oidc` with `adapters: AuthProvider:oidc`. Next, follow [Configuration](configuration.md) to write the `oidc` block.

## Next steps

- [Replace modules](../../../core-engine/docs/guide/replace-modules.md)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
- [Configuration of the module](configuration.md)
