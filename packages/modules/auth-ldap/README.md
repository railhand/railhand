# @railhand/auth-ldap

Lets people log in to the `railhand` web page with their user name and password from an LDAP directory such as Active Directory or OpenLDAP.

## Why this package exists

In service mode the web page can start actions and turn on the kill switch, so only known people may open it. Many companies keep their users in an LDAP directory. This plugin shows a login form and checks the user name and password against that directory over TLS. It is a separate plugin, not bundled with the `railhand` command, because only some teams use LDAP and the login code is security code that is easier to review alone.

## What it does

- Adds the login method `ldap` for the `web-ui` module.
- Finds the user with a search filter and checks the password with a bind on its own connection.
- Returns the user ID, name, e-mail address and groups from the directory.
- Can limit access to members of a group, with one of two filter forms.
- Limits failed logins by source address, by user name and source, by user name, and by the DN of the found entry (see [Limits of failed logins](#limits-of-failed-logins)).
- Accepts `ldaps://` only. The certificate check cannot be switched off.
- Works in the mode `service` only.

## Install

This plugin is not bundled in the `railhand` distribution. Install it by name and check it with `railhand doctor`:

```bash
railhand plugin add @railhand/auth-ldap@<version>
railhand doctor
```

The package brings its library `ldapts` inside the archive, so `plugin add` needs no registry for it. Use a version of the plugin that is newer than `0.1.0`, and a `railhand` of the same release or newer. Version `0.1.0` is on the npm registry, but it cannot be installed with `railhand plugin add`. The command ends with exit code 2.

To make a tarball from a clone, run these commands in the root of the clone. Without the second command the tarball has no `ldapts`, and `plugin add` refuses it.

```bash
npm run build
node scripts/bundle-deps.ts
npm pack --workspace @railhand/auth-ldap
```

To work on the code of this repository, install the workspace from the repository root:

```bash
npm ci --ignore-scripts
```

## Configure

> **Security.** This plugin decides who may open an admin page.
> - Keep the password of the service account in an environment variable and never in the config file. The config holds only the name of the variable.
> - Use `ldaps://` only. The plugin refuses `ldap://` and has no setting to switch off the certificate check.
> - Only `allowedGroups` (with a `groupFilter` that has `{dn}` or `{username}`) or a `groupFilter` without a placeholder limits the access. In every other case, each user that `userFilter` finds can log in. Without `web.roles` of `web-ui`, each of them is an `admin`.
> - The limits of failed logins are kept in memory and use the address of the client from the web server. Behind a reverse proxy that address is the address of the proxy unless the web server sees the real one. List the proxy in `web.trustedProxies` of the `web-ui` module, or all users share one source limit. See [Limits of failed logins](#limits-of-failed-logins).
> - The tests use a fake directory only. A person must run the [manual check](#manual-check-a-person-with-a-real-directory) with a real directory, and must review the security code before each merge: `src/provider.ts`, `src/login-limiter.ts`, `src/login-guard.ts`, `src/escape.ts`, `src/input.ts` and `src/ldapts-client.ts`.

Add this to your config file (by default `~/.railhand/config.yaml`). These lines are a part of a config. A `service` config also needs the tracker `atlassian`.

```yaml
mode: service

web:
  host: 0.0.0.0
  auth: ldap
  publicUrl: https://orch.yourcompany.example
  sessionSecretEnv: RAILHAND_WEB_SECRET

ldap:
  url: ldaps://ldap.yourcompany.example
  bindDn: cn=svc-orch,ou=services,dc=yourcompany,dc=example
  bindPasswordEnv: RAILHAND_LDAP_PASSWORD
  baseDn: dc=yourcompany,dc=example
  userFilter: (uid={username})
```

Set the secrets before you start `railhand serve`:

```bash
export RAILHAND_LDAP_PASSWORD=<password of the service account>
export RAILHAND_WEB_SECRET="$(openssl rand -base64 48)"
```

The service account only needs read rights. The page settings are in the README of [web-ui](../web-ui/README.md). All `ldap` keys and the two group filter forms are in [Configuration reference](#configuration-reference).

## Make changes

Code is in `src/`:

- `src/index.ts`: the module provider. `makeProvider(connectorFor)` lets tests use a fake directory.
- `src/provider.ts`: `LdapAuthProvider` (form login, search, user bind, groups, `checkService` for `doctor`). Security code.
- `src/config.ts`: the strict `ldap` config block.
- `src/escape.ts`: RFC 4515 escaping and filter helpers. Security code.
- `src/login-limiter.ts`: `LoginLimiter`, one table of failures. Security code.
- `src/login-guard.ts`: `LoginGuard`, the limit tables together. Security code.
- `src/input.ts`: form checks, the user name key and the source key.
- `src/directory.ts`: attribute, group and user mapping.
- `src/connection.ts` and `src/ldapts-client.ts`: the small directory interface and the only file that imports `ldapts`.
- `test/`: `fake-ldap.ts` (an in-memory directory) and one test file for each source file.

Write the test first, and see it fail, then write the code. The full rules are in [AGENTS.md](AGENTS.md). A person must review every change of the files that are marked as security code.

The most typical change is a new attribute mapping, for example a different attribute for the display name:

1. Write a failing test in `test/provider.test.ts` that uses the fake directory.
2. Add the optional key to the `ldap` block in `src/config.ts` and use it in `src/directory.ts`.
3. Add the key to [Configuration reference](#configuration-reference) and run the commands in the next section.

## Check and build

Run these from the repository root:

```bash
npm run typecheck -w @railhand/auth-ldap
npx eslint packages/modules/auth-ldap
npm test -w @railhand/auth-ldap
npm run build -w @railhand/auth-ldap
```

Run one test file:

```bash
node --test --conditions=source packages/modules/auth-ldap/test/provider.test.ts
```

On a Mac whose default Node.js is older than 24.12, run `export PATH=/opt/homebrew/bin:$PATH` first.

## Documentation

The user pages of this module are in `docs/`. Read them in this order.

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the module does, its port and mode, where it fits and what you need |
| [docs/configuration.md](docs/configuration.md) | The `ldap` keys, the two forms of `groupFilter`, the variables and examples |
| [docs/how-it-works.md](docs/how-it-works.md) | The main flow of a login, the filter escaping, the groups and roles, the files and the limits and safety rules |
| [docs/troubleshooting.md](docs/troubleshooting.md) | What `railhand doctor` prints, the causes and fixes of common problems and the exit code 2 of `plugin add` |

## Package facts

| Field | Value |
|---|---|
| Kind | Module (plugin), not bundled. |
| Module id | `ldap` |
| Ports | `AuthProvider` (`ldap`) |
| Modes | `service` |
| Milestone | M5 |
| License | Apache 2.0 |
| Spec | [auth-plugins.md](../../../docs/spec/packages/auth-plugins.md) |

The plugin adds the login method `ldap` to the web page (`web.auth: ldap`). It shows a login form and checks the user against an LDAP directory over TLS. It returns the user ID, name, email and groups. The `web-ui` module keeps the session, the CSRF tokens and the logout. This plugin never calls a tracker.

**Security review.** This package is authentication code. A person must review `src/provider.ts`, `src/login-limiter.ts`, `src/login-guard.ts`, `src/escape.ts`, `src/input.ts` and `src/ldapts-client.ts` before a merge (plan section 7). The tests use a fake directory only. No real LDAP server was used, so a person must also run the manual check at the end of this file.

## How a login works

1. `GET /login` shows a form with the fields `username` and `password` (`web-ui` serves the form).
2. `POST /login` calls `complete`. The plugin refuses an empty user name, an empty password or text with control characters. Then it asks the limit tables of the source and of the typed name whether this try is allowed.
3. It binds with the service account (`ldap.bindDn` and the password in `ldap.bindPasswordEnv`) and searches the user with `ldap.userFilter`. The user name is escaped by RFC 4515 rules. The search must find exactly one entry. When `ldap.groupFilter` has no placeholder, the search uses `(&<userFilter><groupFilter>)` (see "Two forms of `groupFilter`").
4. It asks the limit tables of the DN of the found entry. With a lock it answers like a wrong password. Else it opens a second connection and binds with that DN and the typed password. The DN comes from the directory, never from the form.
5. When `ldap.groupFilter` has a placeholder, the service account searches the groups with it. `{dn}` is the DN of the entry and `{username}` is the name in the entry (`ldap.idAttribute`). Both are escaped. If `ldap.allowedGroups` is set, the user must be in one of them.
6. It returns `{ id, name, email?, groups }`.

## Configuration reference

```yaml
ldap:
  url: ldaps://ldap.yourcompany.example          # ldaps:// only
  bindDn: cn=svc-orch,ou=services,dc=yourcompany,dc=example
  bindPasswordEnv: RAILHAND_LDAP_PASSWORD         # name of an environment variable
  baseDn: dc=yourcompany,dc=example
  userFilter: (uid={username})                   # must contain {username}
  groupFilter: (&(objectClass=groupOfNames)(member={dn}))   # optional, with {dn} or {username}, or without a placeholder (AND form)
  caFile: ~/.railhand/ldap-ca.pem                 # optional, extra trusted CA certificate
  idAttribute: uid                               # optional
  nameAttribute: cn                              # optional
  mailAttribute: mail                            # optional
  groupNameAttribute: cn                         # optional
  allowedGroups: []                              # optional, for example [orch-users]
  timeoutSeconds: 10                             # optional, 1 to 120
```

| Key | Default | Meaning |
|---|---|---|
| `url` | required | An `ldaps://host[:port]` URL. `ldap://` is refused by the config check, by `create` and by the connector. |
| `bindDn` | required | The DN of the service account that searches users and groups. |
| `bindPasswordEnv` | required | The name of the environment variable with the password of the service account. |
| `baseDn` | required | The base of the subtree search for users and groups. |
| `userFilter` | required | The filter that finds one user. It must start with `(`, end with `)` and contain `{username}`. |
| `groupFilter` | not set | With `{dn}` or `{username}`: the filter that finds the groups of the user. Without a placeholder: a filter that is joined to `userFilter` by AND, so only members can log in. Without `groupFilter` the user has no groups. |
| `caFile` | not set | A PEM file with one more trusted CA. The built-in CA list stays in use. |
| `idAttribute` | `uid` | The attribute for `AuthUser.id`. Without a value the DN is the ID. |
| `nameAttribute` | `cn` | The attribute for the name. Without a value the ID is the name. |
| `mailAttribute` | `mail` | The attribute for the email. Without a value the user has no email. |
| `groupNameAttribute` | `cn` | The attribute that names a group. Without a value the DN of the group is the name. |
| `allowedGroups` | empty | When not empty, only users in one of these groups (name or DN, any letter case) may log in. Else the answer is "Access denied". Needs a `groupFilter` with `{dn}` or `{username}`. |
| `timeoutSeconds` | `10` | Connect timeout and operation timeout. |

The config key list of the module is `ldap`. A config without the `ldap` block makes no adapter. The config is strict: an unknown key is an error. There is no setting to switch off the certificate check.

## Two forms of `groupFilter`

| | AND form | Group search form |
|---|---|---|
| `groupFilter` | No `{dn}` and no `{username}` | Has `{dn}` or `{username}` |
| User search | `(&<userFilter><groupFilter>)` | `userFilter` only |
| Group check | Done by the directory in the user search. A user outside the group is not found | After the login. `allowedGroups` can refuse with "Access denied" |
| Error for a user outside the group | "Wrong user name or password", the same as for a wrong password. No user bind is made. It counts for the lockout | "Access denied" (only with `allowedGroups`) |
| `allowedGroups` | Refused by the config check | Allowed |
| `AuthUser.groups` | Empty | Names of the groups found |

Example of the AND form for a company directory, with a nested group match:

```yaml
ldap:
  userFilter: (&(objectClass=user)(sAMAccountName={username}))
  groupFilter: (memberOf:1.2.840.113556.1.4.1941:=CN=railhand-users,OU=Groups,DC=corp,DC=example,DC=com)
```

In the AND form `userFilter` and `groupFilter` must each be one filter with balanced parentheses. The user name is escaped inside the user part. The text of `groupFilter` comes from the config and is used as written.

In the AND form the user has no groups. The key `web.roles` of the `web-ui` module maps groups to roles, so when `web.roles` is set, every user of the AND form is a `viewer` and nobody is an `admin` or an `operator`. Use the group search form when you need these roles.

## Credentials

| Secret | Where | Used for |
|---|---|---|
| Password of the service account | environment variable named by `ldap.bindPasswordEnv` | search of users and groups |

The service account needs read rights on user and group entries below `baseDn`. It needs no write right. The password of a user is never stored and never logged. It is only passed to the bind call.

## `doctor`

`railhand doctor` calls `check`. It reads the secret, opens one TLS connection and binds the service account. It does not search and does not write. It reports one of these lines:

- `ldap: ok (The service account can bind to <host>)`.
- `ldap: FAILED (The environment variable X (ldap.bindPasswordEnv) is not set)`. The module checks the variable when it starts, so `doctor` shows this text and not a shorter one.
- `ldap: FAILED (The directory at <host> refused the service account)`.
- `ldap: FAILED (The directory at <host> is not reachable: <reason>)`. The reason is the text of the TLS or network layer. A host name that has an IPv4 and an IPv6 address gives one reason for each address, joined with a comma, or the error code when the text is empty.

Without an `ldap` block the check returns `ok` with the note that the login method `ldap` is not available. The module cannot see `web.auth`. The engine sees it: with `web.auth: ldap` and no block, `railhand doctor` prints `Web page problem: web.auth is "ldap", but the config has no block "ldap", ...` and ends with exit code 1. `serve` starts without the web page and logs `The login method "ldap" is not running. Check that its plugin is installed and that the config has the block of the plugin, or change web.auth`.

## Limits per system

- Directory: one connection for the service account and one for the user bind in each login. Both are closed at the end. The user search asks for at most 2 entries. The group search asks for at most 1000 entries. More is a transient error.
- Limits of failed logins: see the next section. The tables are in memory, so a restart clears them. Each table holds at most 10000 keys.
- Input: a user name has at most 256 characters, a password at most 1024.
- Mode: `service` only (spec). The `web-ui` login routes need `publicUrl` over https.

## Limits of failed logins

The login has limits for the source, for the typed user name and for the found entry. Each has its own table in memory, so a flood of one kind of key cannot remove the locks of the other tables. The numbers are constants of the plugin, because the `ldap` block has no similar keys. Each window and each lock lasts 15 minutes.

| Table | Key | Limit | What it stops |
|---|---|---|---|
| Source | the address of the client (`remoteAddress`), only when the request has one. An IPv6 address counts by its first 64 bits (one /64 is one source) | 20 failures, for all user names together | Password spraying: one password tried on many user names from one place |
| Pair | user name and source | 5 failures | Guessing the password of one user |
| User name | user name | 50 failures from all sources together | Guessing from many sources |
| DN and source | DN of the found entry and source | 5 failures | Guessing one password under several names of one entry |
| DN | DN of the found entry | 50 failures from all sources together | Guessing from many sources under several names |

How it works:

- A try counts as a failure from its start. It is taken back when the password was right or when the directory was down.
- A try is refused when one table has a lock for its key. A refused try is not counted, so it does not make a lock longer.
- The user is not locked out by a stranger. Failures from address A lock only the pair of the user name and A. The same user can log in from address B. A stranger can lock the user name for everyone only with 50 failures, and each source adds at most 5 in 15 minutes, so the stranger needs about 10 sources.
- The directory can find one person by several names, for example `uid` and `mail`. The two DN tables count all these names together. The plugin checks them after the search and before the user bind.
- A refusal by a DN table shows the text "Wrong user name or password", because a lock text would show that two names are one user. No user bind is made. The try still counts for the typed name and the source.
- A refusal by the source limit shows the text "Wrong user name or password" and no wait time, and no directory call is made. A refusal by the pair or user name limit shows "Too many failed logins for this user" with the wait time. Neither text says whether the user name exists.
- A good login clears the failures of its pairs (user name and source, DN and source). It does not clear the source table or the user name table, it only takes back its own try. So a person with one good account cannot reset the counter of a spray.
- A request without an address is not counted in the source table. It shares one pair for each user name.
- Behind a reverse proxy the address is the address of the proxy. Set `web.trustedProxies` (the key of the `web-ui` module, a list of IP addresses of your proxies). Then the web server reads `X-Forwarded-For` from the right and takes the first address that is not a listed proxy, and the limit tables use the real address of the client. Without the key the header is ignored. The proxy must set or append the header and must not pass a header of the client unchanged.
- Each table keeps at most 10000 keys. When a table is full, the oldest key goes first. A key with a lock goes last: it is removed only when every key of the table has a lock.

The logs hold the reason (`locked`, `account-locked` or `source-limit`) and a keyed hash of the user name. They hold no password and no address.

Known limits: an attacker with many addresses (for example a whole IPv6 block) can get around the source limit, and the tables are lost at a restart. Put a rate limit in front of the web page when this matters.

## Troubleshooting

| Message or symptom | Cause and fix |
|---|---|
| "The login service is not set up correctly" | The service account was refused or its variable is not set. Run `railhand doctor`. The log has the reason. |
| "The directory is not reachable, try again later" | Network, DNS or TLS problem. The log line `ldap directory problem` has the error name. For an unknown CA set `caFile`. These errors do not count as failed logins. |
| "Wrong user name or password" for a good user | The `userFilter` finds no entry or more than one. The log line `ldap user filter is not unique` shows the second case. |
| "Too many failed logins for this user" | The pair or user name limit is active. Wait for the time in the message, or log in from another address. A restart of the service also clears it. |
| "Wrong user name or password" for a good user and a good password | The source limit may be active for the address of the client (20 failures in 15 minutes from it). Wait 15 minutes. The log has the reason `source-limit`. Behind a proxy check which address the web server sees. |
| "Wrong user name or password" for a good password under one name only | The limit of the DN may be active after failed logins under another name of the same entry. Wait 15 minutes. The log has the reason `account-locked`. |
| "Access denied" | The password is right but the user is in no group of `allowedGroups`. Check `groupFilter` and the group names. |
| "Wrong user name or password" for a good user and `groupFilter` without placeholder | The user may not be in the group of `groupFilter`. The AND form gives the same error as a wrong password on purpose. Test the filter `(&<userFilter><groupFilter>)` with `ldapsearch`. |
| The config check fails with "ldaps" | The URL starts with `ldap://`. Use `ldaps://`. |

## Chosen details

Details that the spec does not fix. Each entry says what was chosen and why.

- **Extra config keys.** The spec lists `url`, `bindDn`, `bindPasswordEnv`, `baseDn`, `userFilter`, `groupFilter` and `caFile`. The module adds `idAttribute`, `nameAttribute`, `mailAttribute`, `groupNameAttribute`, `allowedGroups` and `timeoutSeconds`, all optional with defaults, because real directories differ and the brief asks for a group check. `groupFilter` is optional, because a directory without groups must still work.
- **Placeholders.** `{username}` is allowed in both filters, `{dn}` only in `groupFilter`. A `groupFilter` without a placeholder is the AND form. A `userFilter` still needs `{username}`. `{username}` of `userFilter` is the typed name. `{username}` of `groupFilter` is the first value of `idAttribute` of the found entry, or the typed name when the entry has no value. So a login with an email or with other letter case finds a group that lists its members by `memberUid`. Both values are escaped with RFC 4515 rules in one pass, so a value cannot add a placeholder. Any other `{...}` text stops the config check.
- **No anonymous bind.** An empty password is refused before any call. The connector also refuses an empty DN or password. Many servers treat a simple bind with an empty password as an anonymous bind that succeeds.
- **One message for two causes.** An unknown user and a wrong password give the same text, and both count as failed logins. A user name that matches more than one entry is a refusal too. The response time still differs a little, because an unknown user needs no second bind. A person who needs to hide this must add a delay.
- **What counts as a failed login.** A try is counted when it starts and is removed again when the password was right or when the directory was down, the service account was refused or a search was refused. This way tries that run at the same time cannot get around the limit. A good login also forgets the earlier failures of that name. A refused try is not counted, so it does not make the lock longer. The key is the user name after trim, NFKC and lower case, and a run of spaces counts as one space.
- **Limits by source, pair and user name.** The first version locked by user name only. A stranger could lock any known user out with 5 bad logins, one source could spray many user names, and 10000 user names could push out the locks. Now the lock counts failures for each pair of user name and source, a higher ceiling of 50 locks the user name for everyone, and a source that fails 20 times is refused for all names. The IPv4 form `::ffff:a.b.c.d` is the same source as `a.b.c.d`. An IPv6 address counts by its first 64 bits, so one /64 block is one source (AC-1902.8).
- **Logs.** A failed login logs the reason and a short code of the user name (an HMAC with a random key made at process start). The typed user name is not logged, because people sometimes type the password in that field.
- **Two connections.** The user bind runs on its own connection, so the service identity of the first connection never changes. The group search runs on the service connection after the user bind succeeded.
- **TLS.** `rejectUnauthorized` is always true, the oldest TLS version is 1.2 and the host name is checked by Node.js. `caFile` adds one CA to the built-in list.
- **Error kinds.** Wrong credentials, lockout, "Access denied" and a bad setup are `permanent`. A directory that cannot be reached is `transient`. Messages go to the login page, so they never contain the password, the DN or a filter.
- **Mode.** The manifest lists only `service`, as the spec table says.
- **Seam.** `src/connection.ts` is the small interface to the directory. Only `src/ldapts-client.ts` imports `ldapts` (AC-1902.5). `makeProvider(connectorFor)` in `src/index.ts` lets tests use a fake directory.

## The bundled library

`package.json` names `ldapts` in `bundleDependencies` (AC-1902.13), so the package holds the library. `railhand plugin add` installs such a package without `npm ci` and without a lock file (AC-211.7).

The workspace install puts `ldapts` into the `node_modules` folder of the repository root. `npm pack` and `npm publish` take a bundled library only from the folder of the package. When it is not there, npm makes the package without it and gives no error. The script `scripts/bundle-deps.ts` copies the library and what it needs into the package folder. The release job runs it before the publish, and `npm run pack:smoke` runs it too. The next `npm ci` removes the copies.

A new version of `ldapts` reaches users only with a new release of this package.

## Manual check (a person, with a real directory)

1. Set `RAILHAND_LDAP_PASSWORD`, add the `ldap` block and run `railhand doctor`. It must report that the service account can bind.
2. Start the web page in service mode with `web.auth: ldap`. Log in with a good user. The page must show the groups.
3. Log in with a wrong password 5 times from one computer. The sixth try from it must be refused for 15 minutes, also with the right password. The same user must still log in from another computer.
4. Try the user name `a*)(uid=*`. The login must fail with the normal message.
5. Point `url` to a server with an unknown CA. The login must fail with the "not reachable" message until `caFile` is set.
6. Search the logs for the test password. It must not be there.
