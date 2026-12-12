# web-ui: overview

The module `web-ui` gives `railhand` an optional web page. After this page you know what the page does, which ports and modes the module has and what you need before you turn it on.

## What it does

The module `web-ui` is an optional web page that `railhand serve` starts when the config has a `web` block. It shows stories, their parts and the failure list, and it lets you add an issue, check, cancel or resume a story and use the kill switch. An admin can also use the page "Settings" to edit the settings of other modules and to get the YAML for the config file. The module gives the notifier `web-ui` and the login method `none` too. It talks to the engine only through the control API and uses no library.

## Ports and modes

The module has one config block, `web`. Without this block it makes no adapter, so no server starts. With the block it makes three adapters.

| Item | Value |
|---|---|
| Package | `@railhand/web-ui` |
| Module ID | `web-ui` |
| Config key | `web` |
| Core API | 1 |

| Port | Adapter ID | What it is |
|---|---|---|
| `WebUi` | `web-ui` | The `node:http` server with one HTML page and a JSON API. |
| `Notifier` | `web-ui` | Keeps the last 100 notifications for the page. It works only when `modules.notifiers` lists `web-ui`. |
| `AuthProvider` | `none` | The login method with no login. Only `local` mode allows it. |

| Run mode | Works | Note |
|---|---|---|
| `local` | yes | No login is needed, and the server listens on `127.0.0.1` only. |
| `github-actions` | no | The manifest names only `local` and `service`. `run-once` starts no page. |
| `service` | yes | It needs a login plugin, an `https` address and a session secret. |

The command `railhand serve --setup` starts only this page and no story work. It is for fixing the config in the page "Settings". See [How it works](how-it-works.md#functions).

## Where it fits

The engine knows only the ports. At start, `serve` gives the `WebUi` the control API and the login method that `web.auth` names. The page never reads files or other modules. It asks the control API, which masks every answer.

Figure: the module `web-ui` between the browser, the login method and the control API of the engine.

```mermaid
flowchart LR
  P[browser of a person]:::person -->|HTTP, cookie, CSRF token| W[WebUi web-ui]:::module
  W -->|who is this| A[AuthProvider none, oidc or ldap]:::module
  A -.->|login| X[login provider]:::external
  W -->|ControlApi calls| C[control API of core-engine]:::core
  C --> S[stories, failures, request files, kill switch]:::data
  C -->|settings sections| M[settings of other modules]:::module
  C -->|Save, local mode only| F[config file]:::data
  E[notifications of the engine]:::core --> N[Notifier web-ui]:::module
  N -->|last 100 in memory| W
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: blue is the engine, green is a module, purple is a person, gray is a login provider and yellow is a file or a store.

The login methods `oidc` and `ldap` come from the plugins [auth-oidc](../../auth-oidc/docs/overview.md) and [auth-ldap](../../auth-ldap/docs/overview.md). They are not bundled.

## What you need

Before you start, you need these things:

- `railhand` on Node.js 24.12 or newer. The module is part of the distribution, so you install nothing more for `local` mode.
- A current browser with JavaScript and cookies on. The page loads no outside file, no font and no library.
- For `service` mode, a login plugin that you add with `railhand plugin add`, and the identity system that the plugin asks, for example a directory or an OpenID Connect provider.
- For `service` mode, a TLS proxy that gives the page an `https` address, and a session secret of at least 32 characters in an environment variable.

Warning: the page can start work and stop all agent runs. In `local` mode with the login `none`, every program on your computer that can reach the port is a user. Never bind the page to a network address without a login plugin. The module refuses that setup and stops the start.

Run `railhand doctor` to check the setup. The page [Troubleshooting](troubleshooting.md) shows what the check prints.

## Next steps

- [Replace modules](../../../core-engine/docs/guide/replace-modules.md)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
- [Configuration of the module](configuration.md)
