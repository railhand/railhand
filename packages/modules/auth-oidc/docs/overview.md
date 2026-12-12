# auth-oidc: overview

The module `auth-oidc` lets people log in to the `railhand` web page with an OpenID Connect provider. After this page you know what it does, which modes it supports and what you need before you use it.

## What it does

The module `auth-oidc` is a login plugin for the web page of `railhand`. It sends the browser to your identity provider, for example Keycloak, Okta or Microsoft Entra ID. It checks the answer, reads the name, the e-mail address and the groups of the person, and gives them to the `web-ui` module. It can allow only people who are in one of the groups that you list. It never calls a tracker, and it is not bundled in the `railhand` command, so you add it with `railhand plugin add`.

## Ports and modes

The module has one config block, `oidc`. It makes one adapter for the port `AuthProvider`. The adapter ID is `oidc`, and `web.auth: oidc` selects it. The adapter kind is `redirect`, which means the browser leaves your page and goes to the provider.

| Item | Value |
|---|---|
| Package | `@railhand/auth-oidc` |
| Module ID | `oidc` |
| Port | `AuthProvider` |
| Adapter ID | `oidc` |
| Config key | `oidc` |
| Core API | 1 |
| Needs | the `web-ui` module, which is bundled |

| Run mode | Works | Note |
|---|---|---|
| `local` | yes | Needs `web.auth: oidc`. The default `web.auth` is `none`. |
| `github-actions` | no | The start stops with the message `Module oidc does not support the mode github-actions`. |
| `service` | yes | The normal use. The web page needs a login here. |

The `local` mode needs a note. The manifest of the module lists `local` and `service`, and the code has no check that refuses `local`. The engine only compares the mode with the list of the manifest, and `web-ui` allows any login method in `local`. So the module works in `local`, for example to try the login on your own computer. The differences to `service` are small:

- The issuer and the endpoints of the provider may use plain `http` when the host is `127.0.0.1`, `localhost` or `[::1]`.
- `web.publicUrl` is not needed, and `web.host` must stay `127.0.0.1`.
- The session secret is optional. Without it the page makes a random key at each start, so a restart ends all sessions.
- The cookies have no `Secure` flag and no `__Host-` prefix, because the page uses plain `http`.

## Where it fits

The browser talks only to `web-ui`. The module `web-ui` owns the routes `/login` and `/login/callback`, the session and the logout. It calls the module at two points: to start a login and to finish it. The module talks to the provider and gives back a user. The ID token never leaves the module.

Figure: the module `auth-oidc` between the browser, the web page and the identity provider.

```mermaid
flowchart LR
  P[person with a browser]:::person -->|GET /login| W[web-ui]:::module
  W -->|begin and complete| O[auth-oidc]:::module
  CFG[config block oidc]:::data --> O
  ENV[variable of the client secret]:::data --> O
  O -->|discovery, token and keys| IDP[identity provider]:::external
  P -->|signs in| IDP
  IDP -->|redirect with code| P
  W -->|session and control API| E[core-engine]:::core
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: blue is the engine, green is a module, purple is a person, gray is the identity provider and yellow is config or a variable.

## What you need

Before you start, you need these things:

- An identity provider that follows OpenID Connect and supports the Authorization Code flow. It must publish the discovery document at `<issuer>/.well-known/openid-configuration`.
- A web application (a confidential client) at the provider, with a client ID and a client secret. The provider must send the browser back to your redirect URL, for example `https://railhand.yourcompany.example/login/callback`.
- An ID token that is signed with RS256 (an RSA key of 2048 bits or more) or ES256 (an EC key on the curve P-256). Other algorithms are refused.
- For the group check, an ID token with a `groups` claim. The module reads the groups from the ID token and never calls the userinfo endpoint.
- The `web-ui` module with a `web` block. In `service` mode it needs `web.publicUrl` with `https` and `web.sessionSecretEnv` with a secret of 32 or more characters.
- Node.js 24.12 or newer, and `npm` and `tar` on the `PATH` for `railhand plugin add`.
- An `https` issuer in `service` mode. Plain `http` is for tests on your own computer only.

Install the plugin once. The command writes the package into the folder `plugins.dir`, which is `~/.railhand/plugins` by default:

```bash
railhand plugin add @railhand/auth-oidc@0.1.0
```

Warning: a package name makes `npm` contact the npm registry. To install from a tarball instead, build the package in a clone of the repository, run `npm pack --workspace @railhand/auth-oidc`, and give the `.tgz` file to `plugin add`. The package has no runtime dependency, so it needs no `npm-shrinkwrap.json`. See the [install page of the CLI](../../../cli/docs/install.md#add-the-login-modules).

After the install, check the plugin:

```bash
railhand plugin list
```

The list shows `@railhand/auth-oidc` with the line `adapters: AuthProvider:oidc`. The page [Configuration](configuration.md) shows the config block.

## Next steps

- [Replace modules](../../../core-engine/docs/guide/replace-modules.md)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
- [Configuration of the module](configuration.md)
