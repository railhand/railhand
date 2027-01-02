# web-ui: configuration

Use this page to turn on the web page, to set the keys of the block `web` and to give the session secret to the module. Without a `web` block no server starts.

## Minimal example

Put the block in your config file, which is `~/.railhand/config.yaml` by default (`$HOME\.railhand\config.yaml` on Windows). In `local` mode an empty block is enough. It listens on `127.0.0.1` port 8787 and needs no login.

```yaml
# example-config
mode: local
user: { name: jdoe }
web: {}
```

Start `railhand serve` and open the address that the log line `The web page runs at ...` shows. The page shows the name `Local user`. The key `user.name` does not change that name.

To fill the list "Recent notifications" of the Problems view, also name the notifier `web-ui`:

```yaml
# example-config
mode: local
user: { name: jdoe }
modules: { notifiers: [web-ui] }
web: {}
```

In `local` mode with the login `none` the list shows every notification, also one for another person, because only you use the page. In `service` mode and with a login method it shows only the notifications for you (same user ID or e-mail address) and the notifications for nobody in particular.

For `service` mode the block needs a login plugin, an `https` address and a secret. This block is not marked as a full config, because a service config also needs the tracker `atlassian`:

```yaml
mode: service
web:
  host: 0.0.0.0
  auth: ldap
  sessionSecretEnv: RAILHAND_WEB_SECRET
  publicUrl: https://orch.yourcompany.example
```

Warning: `host: 0.0.0.0` opens the page to every network that reaches the machine. Use it only with a login plugin, a TLS proxy and a firewall. The module refuses `host: 0.0.0.0` in `local` mode.

The block is strict. An unknown key stops the start with a message such as `web: Unrecognized key: "foo"`.

## All keys

The module reads only the block `web`. The table has the key, the type, the default, the meaning and if the key is required.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `web` | object | not set | The block of the module. Without it the module makes no adapter and no server starts. | no |
| `web.host` | text, not empty | `127.0.0.1` | The address to listen on. `local` mode allows only `127.0.0.1`, not even `localhost`. | no |
| `web.port` | whole number, 0 to 65535 | `8787` | The port. The value `0` lets the system choose a free port, and the log line shows it. | no |
| `web.auth` | `none`, `oidc` or `ldap` | `none` | The login method. `none` is allowed only in `local` mode. The other two need a plugin. | yes in `service` mode, and it must not be `none` |
| `web.sessionSecretEnv` | variable name | not set | The name of the variable that holds the key for the session cookie. | yes in `service` mode |
| `web.sessionHours` | number above 0, up to 720 | `12` | How long a login stays valid, in hours. | no |
| `web.publicUrl` | URL | not set | The address that users type. In `service` mode it must start with `https://`. | yes in `service` mode |
| `web.roles` | object | not set | Groups of the login method for the roles. Without it every logged-in user is an `admin`. | no |
| `web.roles.admin` | list of text | `[]` | Group names that give the role `admin`. | no |
| `web.roles.operator` | list of text | `[]` | Group names that give the role `operator`. | no |
| `web.trustedProxies` | list of IP addresses | not set | The addresses of your reverse proxies. No names and no ranges. | no |

The block `web.roles` is strict. It has only `admin` and `operator`. Each group name must not be empty.

### `web.host`, `web.port` and `web.publicUrl`

In `local` mode the module accepts only the `Host` header `127.0.0.1:<port>` and `localhost:<port>`. The key `web.publicUrl` is ignored.

In `service` mode the module listens on `web.host`, and the default is still `127.0.0.1`. Set `0.0.0.0` when the proxy runs in another container. The module accepts only the host of `web.publicUrl` in the `Host` header and only its origin in the `Origin` header. Your proxy must pass the `Host` header unchanged.

### `web.auth`

The value must name a login method that is running. The module `web-ui` itself gives only `none`. For `oidc` or `ldap`, install the plugin with `railhand plugin add`. Without it the start stops with `web.auth is "ldap", but its plugin is not installed`. See [auth-oidc](../../auth-oidc/docs/overview.md) and [auth-ldap](../../auth-ldap/docs/overview.md).

### `web.roles`

The groups come from the login method. The method `none` gives a user with no group, so with `web.roles` set and `auth: none` the user is a `viewer`. Do not set `roles` in `local` mode with `none`.

| Role | Can read | Can add, check, cancel and resume stories | Can use the kill switch and the page "Settings" |
|---|---|---|---|
| `viewer` | yes | no | no |
| `operator` | yes | yes | no |
| `admin` | yes | yes | yes |

A user who is in a group of both lists gets `admin`. A user in no listed group is a `viewer`. A refused change gives the answer 403 and an audit line.

### `web.trustedProxies`

Without this key the module ignores the header `X-Forwarded-For`. The audit line and the login plugin then see the address of the proxy. With the key, a request from a listed address may give the client address in that header. The module reads the header from the right and takes the first address that is not in your list. The proxy must set or append the header and must never pass the header of a client unchanged.

## Environment variables and secrets

A variable `RAILHAND__<PATH>` sets a config key. Use two underscores between levels and one underscore between the words of a name. The names are compared without case. Every key of the block has a variable form, and `railhand config show` accepts each one.

| Key | Variable |
|---|---|
| `web` | `RAILHAND__WEB` holds the whole block as YAML, for example `{port: 9001}` |
| `web.host` | `RAILHAND__WEB__HOST` |
| `web.port` | `RAILHAND__WEB__PORT` |
| `web.auth` | `RAILHAND__WEB__AUTH` |
| `web.sessionSecretEnv` | `RAILHAND__WEB__SESSION_SECRET_ENV` holds the name of the secret variable |
| `web.sessionHours` | `RAILHAND__WEB__SESSION_HOURS` |
| `web.publicUrl` | `RAILHAND__WEB__PUBLIC_URL` |
| `web.roles` | `RAILHAND__WEB__ROLES` holds YAML, for example `{admin: [orch-admins], operator: [orch-ops]}` |
| `web.roles.admin` | `RAILHAND__WEB__ROLES__ADMIN` holds a YAML list, for example `[orch-admins]` |
| `web.roles.operator` | `RAILHAND__WEB__ROLES__OPERATOR` holds a YAML list |
| `web.trustedProxies` | `RAILHAND__WEB__TRUSTED_PROXIES` holds a YAML list and replaces the list of the file |

An environment variable wins over the config file. A variable for any key of `web` also makes the block, so it turns the page on even when the file has no `web` block. Run `railhand config show` to see each value and its source, for example `web.port: 9000  # env:RAILHAND__WEB__PORT`.

### The session secret

The session secret is a different kind of variable. The config only names it with `web.sessionSecretEnv`, and you choose the name. This page uses `RAILHAND_WEB_SECRET`, with one underscore, so it sets no config key.

| Variable | Holds |
|---|---|
| `RAILHAND_WEB_SECRET` | A random text of at least 32 characters. The module signs the session cookie with it. |

The rules are these:

- In `service` mode the variable is required. A missing or short value stops the start.
- In `local` mode the variable is optional. Without it the module makes a random key for each process, so a restart ends all sessions.
- In `local` mode a value shorter than 32 characters also stops the start.
- The module never writes the secret to a page, a log or a cookie. The login plugins keep their own secrets.
- Use the same secret in every process that serves the same users. A logout is remembered in the memory of one process only.

Steps to set the secret for one terminal:

1. Make a random text of 48 bytes. The result has 64 characters.

   macOS and Linux:

   ```bash
   export RAILHAND_WEB_SECRET="$(openssl rand -base64 48)"
   ```

   Windows (PowerShell):

   ```powershell
   $bytes = New-Object byte[] 48
   [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   $env:RAILHAND_WEB_SECRET = [Convert]::ToBase64String($bytes)
   ```

2. Name the variable in the config with `web.sessionSecretEnv: RAILHAND_WEB_SECRET`.
3. Check the setup:

   ```bash
   railhand doctor
   ```

For a service, give the variable from a secret store, for example a Kubernetes secret. The PowerShell steps were not tested on Windows.

To set a key from the environment, use the same way:

```bash
export RAILHAND__WEB__PORT=9000
railhand config show
```

On Windows (PowerShell), write `$env:RAILHAND__WEB__PORT = "9000"`.

## Full example

This config sets every key that `local` mode uses. It works with the login `none` on your computer only. The keys `roles`, `trustedProxies` and `publicUrl` are for `service` mode and are in the second block.

```yaml
# example-config
mode: local
user: { name: jdoe }
modules: { notifiers: [web-ui] }
web:
  host: 127.0.0.1
  port: 8787
  auth: none
  sessionSecretEnv: RAILHAND_WEB_SECRET
  sessionHours: 12
```

This is the `web` block of a `service` config with every key. The plugin `auth-oidc` has its own block, and the mode needs the tracker `atlassian`. See [service.yaml](../../../cli/examples/config/service.yaml) for a full service config.

```yaml
web:
  host: 0.0.0.0
  port: 8787
  auth: oidc
  sessionSecretEnv: RAILHAND_WEB_SECRET
  sessionHours: 8
  publicUrl: https://orch.yourcompany.example
  roles:
    admin: [orch-admins]
    operator: [orch-ops]
  trustedProxies: [10.0.0.1]
```

## Next steps

- [How it works](how-it-works.md)
- [Troubleshooting](troubleshooting.md)
- [Configuration of the whole system](../../../core-engine/docs/guide/configuration.md)
