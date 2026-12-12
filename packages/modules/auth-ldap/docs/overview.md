# auth-ldap: overview

The module `auth-ldap` lets people log in to the web page of `railhand` with the user name and password of an LDAP directory. After this page you know what the module does, where it fits and what you need before you install it.

## What it does

The module `auth-ldap` is a login method for the web page. It shows a login form and checks the user name and the password against an LDAP directory such as Active Directory or OpenLDAP. It returns the ID, the name, the email address and the groups of the user to the module `web-ui`, which keeps the session. It works in `service` mode only, accepts `ldaps://` only and limits failed logins. It is not part of the `railhand` command, so you install it with `railhand plugin add`.

## Ports and modes

The module has one config block, `ldap`. It makes one adapter for the `AuthProvider` port.

| Item | Value |
|---|---|
| Package | `@railhand/auth-ldap` |
| Module ID | `ldap` |
| Kind | module, not bundled in the `railhand` command |
| Port | `AuthProvider` |
| Adapter ID | `ldap` |
| Login kind | `form` (a user name field and a password field) |
| Config key | `ldap` |
| Library | `ldapts` 9.2.0 |
| Core API | 1 |

| Run mode | Works | Note |
|---|---|---|
| `local` | no | The start stops with `Module ldap does not support the mode local (it supports service)`. Use `web.auth: none` in `local` mode. |
| `github-actions` | no | The same start error. |
| `service` | yes | The web page needs a login plugin in this mode. |

The engine selects the module only when `web.auth` is `ldap`. The other values are `none` and `oidc`. The module needs the module `web-ui`, because `web-ui` serves the form, keeps the session and checks the roles.

## Where it fits

The engine loads the plugin from `plugins.dir` and gives it to `web-ui` as the `AuthProvider` named by `web.auth`. The browser talks only to `web-ui`. For each login, `web-ui` calls `begin` to get the form and `complete` to check the typed values. The module `auth-ldap` talks to the directory over TLS and never calls a tracker, a code host or an agent.

Figure: the module `auth-ldap` between the browser, `web-ui` and the LDAP directory.

```mermaid
flowchart LR
  P[person in a browser]:::person -->|form login| W[web-ui]:::module
  W -->|begin and complete| L[auth-ldap]:::module
  L -->|ldaps bind and search| D[LDAP directory]:::external
  L -->|id, name, email, groups| W
  W -->|session cookie| P
  CFG[config block ldap]:::data --> L
  ENV[variable of bindPasswordEnv]:::data --> L
  PD[plugins.dir]:::data -->|plugin is loaded from| E[core-engine]:::core
  E -->|gives the AuthProvider named by web.auth| W
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: blue is the engine, green is a module, purple is a person, gray is the directory and yellow is a config block, a variable or a folder.

Two LDAP words help with the other pages:

- A DN (distinguished name) is the full name of an entry, for example `uid=alice,ou=people,dc=yourcompany,dc=example`.
- A bind is a login on a connection. The module binds twice for each login: first with the service account and then with the user.

## What you need

Before you start, you need these things:

- Node.js 24.12 or newer, and the `railhand` command in `service` mode.
- A directory that you reach with `ldaps://`. Its certificate must come from a CA that Node.js trusts, or you need the PEM file of the CA for `ldap.caFile`. The module has no `ldap://` and no StartTLS, and it cannot switch off the certificate check.
- A service account in the directory with read rights on user and group entries below `ldap.baseDn`. It needs no write right. You need its DN and its password.
- A place for the password of the service account. It is an environment variable that `ldap.bindPasswordEnv` names. The config never holds the value.
- The `web` block with `web.auth: ldap`, an `https` `web.publicUrl` and a session secret of at least 32 characters in the variable that `web.sessionSecretEnv` names. See the [README of web-ui](../../web-ui/README.md).
- The package installed with `railhand plugin add`. The command needs `npm` and `tar`. At the time of writing, the command stops with exit code 2, because the package has no `npm-shrinkwrap.json`. See [Troubleshooting](troubleshooting.md#plugin-add-stops-with-exit-code-2).

Warning: this module decides who may open an admin page. Without `ldap.groupFilter`, every user that `ldap.userFilter` finds can log in. The tests use a fake directory only. Run the manual check of the [README](../README.md#manual-check-a-person-with-a-real-directory) with your real directory before you trust the login.

Run `railhand doctor` to check the setup. The page [Troubleshooting](troubleshooting.md) shows what the check prints.

## Next steps

- [Replace modules](../../../core-engine/docs/guide/replace-modules.md)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
- [Configuration of the module](configuration.md)
