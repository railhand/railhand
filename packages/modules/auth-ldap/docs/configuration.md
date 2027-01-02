# auth-ldap: configuration

Use this page to set the block `ldap`, to name the password of the service account and to set each key from the environment. The module needs five keys and works in `service` mode only.

## Minimal example

Put this in your config file, which is `~/.railhand/config.yaml` by default. The block `web` chooses the login method `ldap`. The block `ldap` has the five keys that you must set. These lines are a part of a config. A `service` config also needs the tracker `atlassian`.

```yaml
mode: service

web:
  host: 0.0.0.0
  auth: ldap
  publicUrl: https://orch.yourcompany.example
  sessionSecretEnv: RAILHAND_WEB_SECRET

ldap:
  url: ldaps://ldap.yourcompany.example
  bindDn: cn=svc-railhand,ou=services,dc=yourcompany,dc=example
  bindPasswordEnv: RAILHAND_LDAP_PASSWORD
  baseDn: dc=yourcompany,dc=example
  userFilter: (uid={username})
```

This block has no `# example-config` line. The command `railhand config show` of the distribution does not know the key `ldap` until the plugin is installed. A config with the key `ldap` and no plugin stops with `[step 9] ldap: unknown key ldap`.

With this block, every user that the filter finds can log in. To limit access to a group, add `ldap.groupFilter` and `ldap.allowedGroups`:

```yaml
ldap:
  groupFilter: (&(objectClass=groupOfNames)(member={dn}))
  allowedGroups: [railhand-users]
```

The other pages of the guide cover the rest of the config. See [Configuration of the whole system](../../../core-engine/docs/guide/configuration.md).

## All keys

The module reads the block `ldap`. The schema is strict, so an unknown key stops the start. The table has the key, the type, the default, the meaning and if the key is required.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `ldap` | object | none | The block of the module. Without it the module makes no login method, and `web.auth: ldap` has nothing to use. | yes, for the login |
| `ldap.url` | text | none | The directory as `ldaps://host` or `ldaps://host:port`. The default port is 636. | yes |
| `ldap.bindDn` | text | none | The DN of the service account. It searches users and groups. | yes |
| `ldap.bindPasswordEnv` | variable name | none | The name of the variable that holds the password of the service account. | yes |
| `ldap.baseDn` | text | none | The base of the subtree search for users and groups. | yes |
| `ldap.userFilter` | text | none | The filter that finds one user. It must contain `{username}`. | yes |
| `ldap.groupFilter` | text | not set | A filter for groups. It has two forms, see below. | no |
| `ldap.caFile` | path | not set | A PEM file with one more trusted CA. The built-in list of CAs stays in use. | no |
| `ldap.idAttribute` | text | `uid` | The attribute for the user ID, and for `{username}` in `ldap.groupFilter`. | no |
| `ldap.nameAttribute` | text | `cn` | The attribute for the display name. | no |
| `ldap.mailAttribute` | text | `mail` | The attribute for the email address. | no |
| `ldap.groupNameAttribute` | text | `cn` | The attribute that names a group. | no |
| `ldap.allowedGroups` | list of text | `[]` | Only members of one of these groups can log in. | no |
| `ldap.timeoutSeconds` | whole number, 1 to 120 | `10` | The time limit for the connect and for each directory call. | no |

### `ldap.url`

The URL must start with `ldaps://` and have a host. It must have no user name, no password, no path (a single `/` is allowed), no query and no fragment. The module has no `ldap://` and no StartTLS. A wrong URL stops the start with `ldap.url: url must be an ldaps:// URL with a host and no path`.

### `ldap.bindPasswordEnv`

The value is the name of a variable. It starts with a letter or `_` and has letters, digits and `_`. Any other value stops the start with `Use the name of an environment variable`. The key takes no `keychain:` entry.

### `ldap.userFilter`

The filter must start with `(`, end with `)` and contain `{username}`. The module puts the typed name in place of `{username}` and escapes it first. Any other text in braces, such as `{user}`, stops the start with `The filter has the unknown placeholder {user}`. Use the attribute of your directory:

| Directory | Filter |
|---|---|
| OpenLDAP | `(uid={username})` |
| Active Directory | `(&(objectClass=user)(sAMAccountName={username}))` |

For Active Directory, also set `ldap.idAttribute` to `sAMAccountName`. When the entry has no `uid`, the module uses the DN as the ID. This table is a hint and is not tested against a real directory.

### `ldap.groupFilter`

The key has two forms. The form depends on the text.

| Form | The filter has | What the module does | `ldap.allowedGroups` |
|---|---|---|---|
| Group search | `{dn}` or `{username}` | After a good login it searches the groups with the filled filter. The user gets the names of these groups. | allowed |
| AND form | no placeholder | It joins the filter to `ldap.userFilter` as `(&<userFilter><groupFilter>)`. A user outside the group is not found. | refused |

In the group search form, `{dn}` is the DN of the found entry. `{username}` is the first value of `ldap.idAttribute` in that entry, as the directory writes it. When the entry has no value, it is the typed name. So a person who signs in with an email or with other letter case is found in a group such as `(memberUid={username})`. Set `ldap.idAttribute` to the attribute that your groups list.

Without `ldap.groupFilter` there is no group check and the user has no groups. In the AND form, `ldap.userFilter` and `ldap.groupFilter` must each be one filter with balanced parentheses. The text of `ldap.groupFilter` comes from your config and is used as written.

### `ldap.caFile`

Use the key when the directory has a certificate from your own CA. The file must hold at least one `-----BEGIN CERTIFICATE-----` block. The module adds it to the CA list of Node.js. It reads the file once at the start, so a new file needs a restart. The form `~/` works on macOS, Linux and Windows.

| Message at start | Cause |
|---|---|
| `The CA file <path> cannot be read` | The path is wrong or the file is not readable. |
| `The CA file <path> has no PEM certificate` | The file is not in PEM format. |

### `ldap.allowedGroups`

Each entry is a group name or a group DN. The module ignores the letter case. The key needs a `ldap.groupFilter`. A key without a filter stops the start with `allowedGroups needs a groupFilter`. With the AND form it stops with `allowedGroups needs a groupFilter with {dn} or {username}`.

### Keys of the block `web` that the login uses

The block `web` belongs to the module `web-ui`. These keys matter for the login. See the [README of web-ui](../../web-ui/README.md) for the others.

| Key | Meaning |
|---|---|
| `web.auth` | Set it to `ldap`. The engine then selects this module. |
| `web.publicUrl` | The `https` address of the page. It is required in `service` mode. |
| `web.sessionSecretEnv` | The name of the variable with the session secret. It needs at least 32 characters. |
| `web.roles.admin` and `web.roles.operator` | Lists of group names. See [How it works](how-it-works.md#groups-and-roles). |
| `web.trustedProxies` | IP addresses of your reverse proxies. See [How it works](how-it-works.md#limits-of-failed-logins). |

## Environment variables and secrets

A variable `RAILHAND__<PATH>` sets a config key. Use two underscores between levels and one underscore between the words of a name. The module needs the plugin to be installed first, because the loader reads the keys of the plugin. A variable wins over the config file. Every key of the block has a variable form. No key is without one.

| Key | Variable |
|---|---|
| `ldap` | `RAILHAND__LDAP` holds the whole block as YAML |
| `ldap.url` | `RAILHAND__LDAP__URL` |
| `ldap.bindDn` | `RAILHAND__LDAP__BIND_DN` |
| `ldap.bindPasswordEnv` | `RAILHAND__LDAP__BIND_PASSWORD_ENV` |
| `ldap.baseDn` | `RAILHAND__LDAP__BASE_DN` |
| `ldap.userFilter` | `RAILHAND__LDAP__USER_FILTER` |
| `ldap.groupFilter` | `RAILHAND__LDAP__GROUP_FILTER` |
| `ldap.caFile` | `RAILHAND__LDAP__CA_FILE` |
| `ldap.idAttribute` | `RAILHAND__LDAP__ID_ATTRIBUTE` |
| `ldap.nameAttribute` | `RAILHAND__LDAP__NAME_ATTRIBUTE` |
| `ldap.mailAttribute` | `RAILHAND__LDAP__MAIL_ATTRIBUTE` |
| `ldap.groupNameAttribute` | `RAILHAND__LDAP__GROUP_NAME_ATTRIBUTE` |
| `ldap.allowedGroups` | `RAILHAND__LDAP__ALLOWED_GROUPS` holds a YAML list and replaces the list of the file |
| `ldap.timeoutSeconds` | `RAILHAND__LDAP__TIMEOUT_SECONDS` |

The engine reads each value as YAML. A value with `: ` or ` #` needs quotes. A filter such as `(uid={username})` works without quotes. Run `railhand config show` to see each value and its source, for example `ldap.timeoutSeconds: 30  # env:RAILHAND__LDAP__TIMEOUT_SECONDS`.

The secrets are different variables. The config only names them, and you choose the names. The names below are the ones that this documentation uses.

| Variable | Used by | Holds |
|---|---|---|
| `RAILHAND_LDAP_PASSWORD` | `ldap.bindPasswordEnv` | The password of the service account. |
| `RAILHAND_WEB_SECRET` | `web.sessionSecretEnv` | The secret that signs the session cookies. It needs at least 32 characters. |

The password that a person types in the form is never a variable. The module passes it to the directory and never stores or logs it. A running process keeps the variables that it had at its start, so restart `railhand serve` after you change the service password. The engine hides the value in its logs.

1. Make a long random text for the session secret. Run the command that fits your system.

   macOS:

   ```bash
   openssl rand -base64 48
   ```

   Linux:

   ```bash
   openssl rand -base64 48
   ```

   Windows (PowerShell):

   ```powershell
   $bytes = New-Object byte[] 48
   [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   [Convert]::ToBase64String($bytes)
   ```

2. Set both variables in the terminal or the service that runs `railhand serve`. Replace the placeholders with your values.

   macOS:

   ```bash
   export RAILHAND_LDAP_PASSWORD=<password of the service account>
   export RAILHAND_WEB_SECRET=<the random text from step 1>
   ```

   Linux:

   ```bash
   export RAILHAND_LDAP_PASSWORD=<password of the service account>
   export RAILHAND_WEB_SECRET=<the random text from step 1>
   ```

   Windows (PowerShell):

   ```powershell
   $env:RAILHAND_LDAP_PASSWORD = "<password of the service account>"
   $env:RAILHAND_WEB_SECRET = "<the random text from step 1>"
   ```

3. Check the setup:

   ```bash
   railhand doctor
   ```

To set a key from the environment, use the same way. This example sets the time limit for one terminal:

macOS and Linux:

```bash
export RAILHAND__LDAP__TIMEOUT_SECONDS=30
railhand config show
```

Windows (PowerShell):

```powershell
$env:RAILHAND__LDAP__TIMEOUT_SECONDS = "30"
railhand config show
```

## Full example

This block sets every key of the block `ldap`. It uses the group search form, so the user gets the groups and `web.roles` can give roles. The check of these docs runs `railhand config show` without the plugin, so the block has no `# example-config` line. The block was tested with the plugin loaded from `plugins.dir`.

```yaml
mode: service

web:
  host: 0.0.0.0
  port: 8787
  auth: ldap
  publicUrl: https://orch.yourcompany.example
  sessionSecretEnv: RAILHAND_WEB_SECRET
  sessionHours: 12
  roles:
    admin: [railhand-admins]
    operator: [railhand-users]
  trustedProxies: [10.0.0.1]

ldap:
  url: ldaps://ldap.yourcompany.example
  bindDn: cn=svc-railhand,ou=services,dc=yourcompany,dc=example
  bindPasswordEnv: RAILHAND_LDAP_PASSWORD
  baseDn: dc=yourcompany,dc=example
  userFilter: (uid={username})
  groupFilter: (&(objectClass=groupOfNames)(member={dn}))
  caFile: ~/.railhand/ldap-ca.pem
  idAttribute: uid
  nameAttribute: cn
  mailAttribute: mail
  groupNameAttribute: cn
  allowedGroups: [railhand-users, railhand-admins]
  timeoutSeconds: 10
```

In this example, a user must be in the group `railhand-users` or `railhand-admins`. A member of `railhand-admins` gets the role `admin` and a member of `railhand-users` gets the role `operator`.

This is a second example in the style of Active Directory. It uses the AND form, so only members of one group can log in. The user has no groups, so `web.roles` cannot give roles. The filter and the group DN are only a pattern and are not tested against a real directory.

```yaml
ldap:
  url: ldaps://ldap.yourcompany.example
  bindDn: cn=svc-railhand,ou=services,dc=yourcompany,dc=example
  bindPasswordEnv: RAILHAND_LDAP_PASSWORD
  baseDn: dc=yourcompany,dc=example
  userFilter: (&(objectClass=user)(sAMAccountName={username}))
  groupFilter: (memberOf:1.2.840.113556.1.4.1941:=cn=railhand-users,ou=groups,dc=yourcompany,dc=example)
  idAttribute: sAMAccountName
```

The package `@railhand/cli` has a full config for `service` mode. See [service.yaml](../../../cli/examples/config/service.yaml). Its block `web` is a comment. Remove the `#` signs and add the block `ldap` after you install the plugin.

## Next steps

- [How it works](how-it-works.md)
- [Troubleshooting](troubleshooting.md)
- [Configuration of the whole system](../../../core-engine/docs/guide/configuration.md)
