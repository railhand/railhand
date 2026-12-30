# auth-ldap: overview

The module `auth-ldap` lets people sign in to the `railhand` web page with an LDAP directory account. After this page you know what LDAP and LDAPS are, how `auth-ldap` fits into `railhand`, which modes it supports and what you need before setup.

## What it does

The module `auth-ldap` is an external login plugin for `web-ui`. It shows a sign-in form and checks the user name and password against an LDAP directory such as Active Directory or OpenLDAP. It returns the user ID, display name, e-mail address and groups to `web-ui`, which manages the session cookie and role checks.

The module works in `service` mode only, enforces encrypted `ldaps://` connections and rate-limits failed login attempts. It is not bundled inside `@railhand/cli`, so you install it with `railhand plugin add`.

### What LDAP and LDAPS are

LDAP (Lightweight Directory Access Protocol) is a standard protocol for reading company user and group directories, such as Microsoft Active Directory or OpenLDAP. LDAPS (`ldaps://`) runs LDAP over TLS so passwords and user data stay encrypted in transit.

When a person submits the `railhand` login form, `auth-ldap` checks their credentials with a two-bind flow. First, it connects with a read-only service account to locate the exact user entry. Next, it opens a second connection and binds with that user's Distinguished Name (DN) and typed password. If the directory accepts the bind, the module checks group membership and returns the verified user to `web-ui`.

### Core LDAP terms used by this module

| Term | Plain meaning | How `auth-ldap` uses it |
|---|---|---|
| **LDAPS (`ldaps://`)** | LDAP over TLS (typically port 636). | Required. Plain `ldap://` and StartTLS are refused. |
| **Distinguished Name (DN)** | Unique path of an entry, for example `uid=alice,ou=people,dc=yourcompany,dc=example`. | Used for `ldap.bindDn`, `ldap.baseDn` and the user bind. |
| **Bind** | Authenticating an LDAP connection with a DN and password. | Two binds per login: service account first, then the user. |
| **Search filter** | Query expression such as `(uid={username})` or `(sAMAccountName={username})`. | Typed input is escaped by RFC 4515 before search. |
| **Groups and roles** | Directory groups returned for the user. | Checked against `ldap.allowedGroups` and mapped by `web.roles`. |

### When to choose `auth-ldap` vs `auth-oidc`

- **Use `auth-ldap`** when your organization authenticates internal tools directly against Active Directory or OpenLDAP without an OIDC server.
- **Use [`auth-oidc`](../../auth-oidc/docs/overview.md)** when your company has an OpenID Connect SSO provider (Keycloak, Okta, Entra ID) with browser redirect and MFA.

## Ports and modes

The module owns one config block, `ldap`, and provides one adapter for the `AuthProvider` port.

| Item | Value |
|---|---|
| Package | `@railhand/auth-ldap` |
| Module ID | `ldap` |
| Kind | External module, not bundled in `@railhand/cli` |
| Port | `AuthProvider` |
| Adapter ID | `ldap` |
| Login kind | `form` (user name and password fields) |
| Config key | `ldap` |
| Library | `ldapts` 9.2.0 |
| Core API | 1 |

| Run mode | Works | Note |
|---|---|---|
| `local` | no | Start stops with `Module ldap does not support the mode local (it supports service)`. Use `web.auth: none` in `local` mode. |
| `github-actions` | no | Same start error. |
| `service` | yes | Required mode, because `web-ui` needs a login plugin in `service` mode. |

The engine activates this module only when `web.auth` is `ldap`. The module depends on `web-ui`, which serves the login form, signs session cookies and enforces `web.roles`.

## Where it fits

The engine loads `auth-ldap` from `plugins.dir` and passes it to `web-ui` as the `AuthProvider`. The browser talks only to `web-ui`. For each login, `web-ui` calls `begin()` to render the form and `complete()` to verify the credentials. The `auth-ldap` module talks only to the LDAP directory over TLS and never calls a tracker, code host or agent.

Figure: how the browser, `web-ui`, `auth-ldap`, `core-engine` and the LDAP directory interact during one login.

```mermaid
flowchart TB
  USER["Person + Browser<br/>submits username + password"]:::person

  subgraph RH["railhand server (service mode)"]
    WEB["web-ui<br/>GET/POST /login<br/>session cookie + web.roles"]:::module
    LDAP["auth-ldap (AuthProvider)<br/>begin() / complete()<br/>rate limits + RFC 4515 escape"]:::module
    CFG["Config + Secret<br/>ldap block + bindPasswordEnv<br/>plugins.dir"]:::data
    ENG["core-engine<br/>plugin loader + Control API"]:::core
    WEB <-->|begin / complete| LDAP
    CFG --> LDAP
    ENG -.->|loads plugin| LDAP
    WEB -->|authenticated actions| ENG
  end

  DIR["LDAP Directory (Active Directory / OpenLDAP)<br/>ldaps:// TLS only<br/>1. service bind + search, 2. user bind"]:::external

  USER <-->|1. form + 4. session cookie| WEB
  LDAP <-->|2. service bind, search, 3. user bind| DIR

  style RH fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: purple is the person and browser, green is `web-ui` or `auth-ldap`, yellow is config and secrets, blue is `core-engine` and gray is the LDAP directory.

See [How it works](how-it-works.md) for the full login steps, filter escaping, rate limits and error messages.

## What you need

Before you configure `auth-ldap`, prepare these items:

- **Node.js 24.12 or newer** and `railhand` running in `service` mode.
- **An `ldaps://` directory endpoint** with a valid TLS certificate trusted by Node.js, or a PEM CA file set in `ldap.caFile`. Plain `ldap://`, StartTLS and disabled certificate checks are not supported.
- **A read-only service account** in the directory that can read users and groups under `ldap.baseDn`. No write permission is needed.
- **An environment variable for the bind password** named by `ldap.bindPasswordEnv`. Never place passwords in YAML.
- **`web-ui` service configuration:** `web.auth: ldap`, an `https` `web.publicUrl` and a secret of at least 32 characters in `web.sessionSecretEnv`. See the [README of web-ui](../../web-ui/README.md).
- **Plugin installation:** use `railhand plugin add` with a version of `auth-ldap` that is newer than `0.1.0`, and a `railhand` of the same release or newer. Version `0.1.0` cannot be installed with `railhand plugin add`. See [Troubleshooting](troubleshooting.md#plugin-add-stops-with-exit-code-2).

> [!WARNING]
> This module controls access to an admin web interface. Only `ldap.allowedGroups` (with a `groupFilter` that has `{dn}` or `{username}`) or a `ldap.groupFilter` without a placeholder limits the access. In every other case, each user matched by `ldap.userFilter` can sign in. Without `web.roles` of `web-ui`, each of them is an `admin`. Automated tests use a fake directory only, so run the manual check in the [README](../README.md#manual-check-a-person-with-a-real-directory) against your real directory before production use.

Run `railhand doctor` to verify the service account bind. See [Troubleshooting](troubleshooting.md) for expected output.

## Next steps

- [Replace modules](../../../core-engine/docs/guide/replace-modules.md)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
- [Configuration of the module](configuration.md)
