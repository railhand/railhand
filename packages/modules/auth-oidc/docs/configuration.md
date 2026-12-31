# auth-oidc: configuration

Use this page to add the `oidc` block to your config, to name the secret and to set the keys. The module `auth-oidc` has one block, `oidc`, and the web page needs a few keys in the block `web`.

## Minimal example

Add the block `oidc` to your config file, which is `~/.railhand/config.yaml` by default. Then set `web.auth` to `oidc`. The block below is for `service` mode. It shows only the keys that this module needs, so it is not a full config. A `service` config also needs the tracker `atlassian`.

```yaml
mode: service
web:
  host: 0.0.0.0
  auth: oidc
  publicUrl: https://railhand.yourcompany.example
  sessionSecretEnv: RAILHAND_WEB_SECRET
oidc:
  issuer: https://login.yourcompany.example
  clientId: railhand
  clientSecretEnv: OIDC_CLIENT_SECRET
  redirectUrl: https://railhand.yourcompany.example/login/callback
```

The four keys of `oidc` are required. Register the same `redirectUrl` at your identity provider.

For a test in `local` mode, the page listens on `127.0.0.1` and the redirect URL may use plain `http`:

```yaml
mode: local
web:
  auth: oidc
oidc:
  issuer: https://login.yourcompany.example
  clientId: railhand
  clientSecretEnv: OIDC_CLIENT_SECRET
  redirectUrl: http://127.0.0.1:8787/login/callback
```

This block needs the plugin, so `railhand config show` accepts it only after `railhand plugin add`. Without the plugin the start stops with `[step 9] oidc: unknown key oidc`.

## All keys

The block `oidc` is strict. A key that is not in the table stops the start with a message such as `oidc.foo: unknown key oidc.foo`. The block itself is optional. Without it the module makes no adapter, and `web.auth: oidc` then finds no login method. `railhand doctor` reports this as a web page problem.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `oidc` | block | none | The block of this module. Without it the login method `oidc` is not available. | no |
| `oidc.issuer` | URL | none | The issuer of your provider. The module reads `<issuer>/.well-known/openid-configuration`. It must be `https`, with no query and no fragment. The `issuer` of that document must be exactly the same text. | yes |
| `oidc.clientId` | text | none | The client ID of this application at the provider. It must be the audience (`aud`) of the ID token. | yes |
| `oidc.clientSecretEnv` | variable name | none | The name of the variable that holds the client secret. It has capital letters, digits and `_`, and it starts with a letter. The config never holds the secret. | yes |
| `oidc.redirectUrl` | URL | none | The address that the provider sends the browser back to. It must be `<web.publicUrl>/login/callback`, or `http://127.0.0.1:<web.port>/login/callback` in `local` mode. It has no query and no fragment. | yes |
| `oidc.scopes` | list of text | `openid`, `profile`, `email`, `groups` | The scopes of the login request. The list must have at least one entry and must include `openid`. A scope has no space, quote or backslash. | no |
| `oidc.groups` | list of text | `[]` | The allowed groups. With a list, a person needs at least one of them in the `groups` claim. With `[]`, every person who can log in at the provider may enter. | no |

Some rules are not visible in the table:

- Plain `http` is accepted in the config only for `127.0.0.1`, `localhost` and `[::1]`. In `service` mode the module still refuses an `http` issuer when it starts a login or when you run `railhand doctor`.
- A trailing slash of `oidc.issuer` counts. The discovery document must name the issuer with the same slash, or the login stops.
- The module does not compare `oidc.redirectUrl` with `web.publicUrl`. Keep them in line yourself.
- `railhand doctor` warns when the path of `oidc.redirectUrl` is not `/login/callback`, because the web page answers only that path.

The login also depends on keys of the block `web`. The module `web-ui` owns them. See the [README of web-ui](../../web-ui/README.md) for all of them.

| Key | What it does for the login |
|---|---|
| `web.auth` | Chooses the login method. Set it to `oidc`. The default is `none`, and `none` is allowed only in `local` mode. |
| `web.publicUrl` | The public `https` address of the page. Required in `service` mode. |
| `web.sessionSecretEnv` | The name of the variable with the secret that signs the cookies. Required in `service` mode. It needs 32 or more characters. |
| `web.sessionHours` | How long a session lasts after the login. The default is 12 hours. |
| `web.roles` | Maps the groups of the person to the roles `admin` and `operator`. Without it, every person who logs in is an admin. |

## Environment variables and secrets

A variable `RAILHAND__<PATH>` sets a config key. Use two underscores between levels and one underscore between words. The engine compares names without case, `_` and `-`. The variables below work only when the plugin is installed. Without the plugin the start stops with `No config key matches this variable`.

| Key | Variable | Value |
|---|---|---|
| `oidc` | `RAILHAND__OIDC` | The whole block as YAML. |
| `oidc.issuer` | `RAILHAND__OIDC__ISSUER` | A URL. |
| `oidc.clientId` | `RAILHAND__OIDC__CLIENT_ID` | A text. |
| `oidc.clientSecretEnv` | `RAILHAND__OIDC__CLIENT_SECRET_ENV` | The name of a variable, not the secret. |
| `oidc.redirectUrl` | `RAILHAND__OIDC__REDIRECT_URL` | A URL. |
| `oidc.scopes` | `RAILHAND__OIDC__SCOPES` | A YAML list, for example `[openid, email]`. |
| `oidc.groups` | `RAILHAND__OIDC__GROUPS` | A YAML list, for example `[railhand-users]`. One group without brackets is an error. |

Every key can be set by a variable. A variable wins over the config file. These names work with `railhand config show` when the plugin is loaded. The output then shows the source of each value, for example `env:RAILHAND__OIDC__ISSUER`.

The secrets are different. The config names the variables, and you choose the names. The module reads only these two secrets:

| Variable | Used by | Holds |
|---|---|---|
| `OIDC_CLIENT_SECRET` | `oidc.clientSecretEnv` | The client secret from your identity provider. |
| `RAILHAND_WEB_SECRET` | `web.sessionSecretEnv` | A random text of 32 or more characters. The page signs its cookies with it. |

A running process keeps the variables that it had at its start, so restart `railhand serve` after you change the client secret. It sends the secret only to the token endpoint of your provider. It never writes the secret to a log or into an error message. The name must be an environment variable. A keychain entry is not possible, because the name pattern allows only capital letters, digits and `_`.

Warning: the client secret and the session secret protect an admin page. Keep them out of the config file and out of Git. Registering the client at your provider changes a real system, so use a test client first.

1. Create the client at your provider. Use the authorization code flow and the redirect URL of `oidc.redirectUrl`.
2. Set the variables in the terminal or the service that starts `railhand`. Replace the placeholders.

   macOS and Linux:

   ```bash
   export OIDC_CLIENT_SECRET=<client secret from your provider>
   export RAILHAND_WEB_SECRET="$(openssl rand -base64 48)"
   ```

   Windows (PowerShell 7):

   ```powershell
   $env:OIDC_CLIENT_SECRET = "<client secret from your provider>"
   $env:RAILHAND_WEB_SECRET = [Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
   ```

3. Check the module:

   ```bash
   railhand doctor
   ```

## Full example

This block sets up a login by OIDC for the page in `service` mode. Two groups of the provider get the role `admin` and the role `operator`. Everyone else who is in `oidc.groups` can only read. The block shows the keys that matter for the login.

It is not a full config, because a `service` config also needs the tracker `atlassian`. Start from [service.yaml](../../../cli/examples/config/service.yaml) and add these keys after you install the plugin.

```yaml
mode: service
plugins:
  dir: ~/.railhand/plugins
web:
  host: 0.0.0.0
  port: 8787
  auth: oidc
  publicUrl: https://railhand.yourcompany.example
  sessionSecretEnv: RAILHAND_WEB_SECRET
  sessionHours: 8
  roles:
    admin: [railhand-admins]
    operator: [railhand-operators]
oidc:
  issuer: https://login.yourcompany.example
  clientId: railhand
  clientSecretEnv: OIDC_CLIENT_SECRET
  redirectUrl: https://railhand.yourcompany.example/login/callback
  scopes: [openid, profile, email, groups]
  groups: [railhand-users, railhand-operators, railhand-admins]
```

The keys `oidc.groups` and `web.roles` do different jobs. The key `oidc.groups` decides who may log in. The key `web.roles` decides what a logged-in person may do, by the same groups. A person in none of the groups of `web.roles` is a viewer. Your provider must put the groups into the ID token, so check its claim mapping.

## Next steps

- [How it works](how-it-works.md)
- [Troubleshooting](troubleshooting.md)
- [Configuration of the whole system](../../../core-engine/docs/guide/configuration.md)
