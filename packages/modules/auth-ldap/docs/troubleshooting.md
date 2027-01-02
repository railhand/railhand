# auth-ldap: troubleshooting

Use this page to check that the module `auth-ldap` can reach your directory and to find the cause of a common problem. For problems of the whole system, see the [troubleshooting page of the guide](../../../core-engine/docs/guide/troubleshooting.md).

## Check the module

The module runs its check when you run `railhand doctor` and when `railhand serve` starts. The command `run-once` does not run it. The engine selects the module only when `web.auth` is `ldap`. With another value the check does not run.

The check reads the variable of `ldap.bindPasswordEnv`. It opens one TLS connection and sends one simple bind with `ldap.bindDn` and the password. Then it closes the connection. It sends no search and writes nothing. Each run of the check is one bind in the log of your directory. Your directory may lock a service account after several wrong binds, so fix the password before you run the check again.

1. Install the plugin and set the variables. See [Configuration](configuration.md#environment-variables-and-secrets).
2. Run the check:

   ```bash
   railhand doctor
   ```

3. Find the package under `Plugins:`. It must look like this line:

   ```text
   @railhand/auth-ldap 0.1.0 (module ldap, plugins-dir)
     adapters: AuthProvider:ldap
   ```

4. Find the line that starts with `ldap:` under `Module checks:`.

These are the results:

| Line | Meaning |
|---|---|
| `ldap: ok (The service account can bind to ldap.yourcompany.example)` | The TLS connection and the bind of the service account work. The text shows the host and the port, if you set one. |
| `ldap: ok (The ldap block is not set, so the login method ldap is not available)` | The config has no block `ldap`. The check is `ok`, but the web page cannot start. Add the block. |
| `ldap: FAILED (The directory at ldap.yourcompany.example refused the service account)` | The DN or the password of the service account is wrong. |
| `ldap: FAILED (The directory at ldap.yourcompany.example is not reachable: <text>)` | The network, the TLS check or the time limit failed. The text after the colon is the error of the connection. |
| `ldap: FAILED (The environment variable RAILHAND_LDAP_PASSWORD (ldap.bindPasswordEnv) is not set)` | The variable has no value in the terminal that runs `railhand`. |
| `ldap: FAILED (The CA file <path> cannot be read)` | The path of `ldap.caFile` is wrong or the file is not readable. |
| `ldap: FAILED (The CA file <path> has no PEM certificate)` | The file of `ldap.caFile` is not in PEM format. |

When a check fails, `railhand doctor` ends with exit code 1. `railhand serve` does not start and ends with exit code 2. Some start problems come before the check. They show as `Start problem:` lines, or as an error with `[step 9]` in front.

The check does not test a user login, the filter or the groups. It tests only the service account. The lines above come from the tests with a fake directory and from local test sockets on `127.0.0.1`. They were not run against a real directory.

## Common problems

The log lines of the module are in `<workDir>/logs/railhand.log`. They have the field `module` with the value `ldap`. Read them first when a login fails. The login page shows only a short text on purpose.

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| Install stops | `plugin add` names a missing runtime dependency or `npm-shrinkwrap.json`, exit code 2 | The package or your `railhand` is too old, or the tarball has no `ldapts`. | See [the last section of this page](#plugin-add-stops-with-exit-code-2). |
| Plugin not installed | `web.auth is "ldap", but its plugin is not installed. Install the package @railhand/auth-ldap with railhand plugin add` | The plugin is not in `plugins.dir`. | Install it and run `railhand plugin list`. |
| Block unknown | `[step 9] ldap: unknown key ldap` | The config has the block `ldap` but the plugin is not loaded. | Install the plugin, or check `plugins.dir`. |
| Key unknown | `[step 9] ldap.startTls: unknown key ldap.startTls` | The block is strict. There is no key for StartTLS or for anything else that is not in the table of keys. | Remove the key. Use `ldaps://`. |
| Plain URL | `ldap.url: url must be an ldaps:// URL with a host and no path` | The URL starts with `ldap://`, or it has a path. | Use `ldaps://host` or `ldaps://host:port`. |
| Filter without name | `ldap.userFilter: The filter must use {username}` | The filter has no `{username}`. | Add it, for example `(uid={username})`. |
| Unknown placeholder | `The filter has the unknown placeholder {user}` | Only `{username}` and `{dn}` are allowed. `{dn}` is allowed in `ldap.groupFilter` only. | Fix the name. |
| Filter cannot be read | `ldap.userFilter is not a valid LDAP filter` or `ldap.groupFilter is not a valid LDAP filter`, in `doctor` and at the start. | A missing parenthesis, or a space or a line break between two parts, for example `(&(objectClass=person) (uid={username}))`. A folded YAML value (`>-`) over two lines makes such a space. | Write the filter on one line without spaces between the parts. |
| Groups without filter | `allowedGroups needs a groupFilter` | `ldap.allowedGroups` is set and `ldap.groupFilter` is not. | Add a `ldap.groupFilter` with `{dn}` or `{username}`. |
| Wrong mode | `Module ldap does not support the mode local (it supports service)` | The config has `mode: local` or `mode: github-actions` and `web.auth: ldap`. | Use `mode: service`. |
| Login method off | `Web page problem: web.auth is "ldap", but the config has no block "ldap", ...` in `doctor`, or `The login method "ldap" is not running. ...` in the log of `serve` | The plugin is installed, but the config has no block `ldap`. The web page does not start, and `serve` goes on without it. | Add the block `ldap`. |
| Web page start | `The web page cannot start: ...` | The block `web` is not complete. It needs `web.publicUrl` with `https` and `web.sessionSecretEnv`. | See the [README of web-ui](../../web-ui/README.md). |
| Setup text | The page shows `The login service is not set up correctly`. The log has `ldap service account problem`. | The directory refused the service account, the password variable lost its value, or the directory refused a search. The field `reason` of the log line says which. | Run `railhand doctor`. Fix the DN or the password. For a refused search, check `ldap.baseDn` and the read rights of the service account. `doctor` does not test a search. |
| Directory down | The page shows `The directory is not reachable, try again later`. The log has `ldap directory problem`. | Network, DNS, firewall, TLS or time limit. See the next table. | Read `error` and `message` in the log line. |
| Wrong user or password | The page shows `Wrong user name or password` for a user with the right password. | See the list after this table. | Test the filter with the steps below. |
| Locked | `Too many failed logins for this user. Try again in 15 minutes.` | The pair limit (5 failures) or the user name limit (50) has a lock. | Wait. A restart of `railhand serve` also clears it. |
| Locked, no message | `Wrong user name or password` for every user from one place. The log has the reason `source-limit`. | The source has 20 failures in 15 minutes. | Wait 15 minutes. Behind a proxy, set `web.trustedProxies`. |
| Locked under another name | `Wrong user name or password` for the right password under one name of the user. The log has the reason `account-locked`. | The directory finds the same entry under several names, and the entry has 5 failures from this source or 50 from all sources in 15 minutes. | Wait 15 minutes. A restart of `railhand serve` also clears it. |
| Access denied | `Access denied` | The password is right, but no group of the user is in `ldap.allowedGroups`. | Check the group names in the log line `ldap login` and in the config. |
| Bad input | `Enter your user name and password`, `The user name is not valid` or `The password is not valid` | A field is empty, too long or has a control character. | Fix the input. |
| Only a viewer | The user can log in but cannot change anything. | `web.roles` has no group of the user, or the AND form gives no groups. | See [Groups and roles](how-it-works.md#groups-and-roles). |
| Too many groups | The page shows `The directory is not reachable, try again later`. The log has `ldap directory problem` with `TooManyEntriesError`. | The group search found more than 1000 groups, or the server stopped it at its size limit. A short list is never used, because it could miss a group. | Use a narrower `ldap.groupFilter`, or raise the size limit of the server for the service account. |
| Login expired | The page `Login expired` shows after the submit. | The login cookie of `web-ui` is missing or old. | Open `/login` again. |
| CA change | A new file of `ldap.caFile` has no effect. | The module reads the file once at the start. | Restart `railhand serve`. |

### The user is refused with a right password

The page shows the same text for an unknown user and a wrong password. Check these causes in this order:

1. The service account cannot see the user. A search without a result looks like an unknown user. Give the account read rights below `ldap.baseDn`.
2. `ldap.baseDn` is above or beside the place of the user.
3. `ldap.userFilter` uses an attribute that your directory does not have. Try `(sAMAccountName={username})` for Active Directory.
4. The filter finds more than one entry. The log has `ldap user filter is not unique`.
5. The AND form is on, and the user is not in the group of `ldap.groupFilter`. The page gives the text of a wrong password on purpose, and the module makes no bind for the user.
6. The source limit is active.
7. The limit of the DN is active after failed logins under another name of the same entry. The log has the reason `account-locked`.

Test the filter outside `railhand` with the same DN, base and filter. On macOS and Linux, use `ldapsearch`. The tool asks for the password.

macOS:

```bash
ldapsearch -H ldaps://ldap.yourcompany.example -D "cn=svc-railhand,ou=services,dc=yourcompany,dc=example" -W -b "dc=yourcompany,dc=example" "(uid=alice)"
```

Linux:

```bash
ldapsearch -H ldaps://ldap.yourcompany.example -D "cn=svc-railhand,ou=services,dc=yourcompany,dc=example" -W -b "dc=yourcompany,dc=example" "(uid=alice)"
```

Windows has no `ldapsearch` by default. Use `ldp.exe` of the Windows administration tools, or run the command in WSL.

### The directory is not reachable

The text after `is not reachable:` is the error of the connection. These are the texts that were seen with local test sockets:

| Text | Cause | Fix |
|---|---|---|
| `connect ECONNREFUSED <host>:<port>` | Nothing listens on that port, or a firewall blocks it. | Check the host and the port. LDAP over TLS usually uses port 636. |
| `self-signed certificate` or another certificate text | Node.js does not trust the CA of the directory. | Set `ldap.caFile` to the PEM file of the CA. |
| `Hostname/IP does not match certificate's altnames` | The host in `ldap.url` is not in the certificate. | Use the host name of the certificate. The check cannot be switched off. |
| `BindRequest: Operation timed out` | The server accepts TLS but does not answer as an LDAP server, or it is too slow. | Check the port. Raise `ldap.timeoutSeconds` only when the server is slow. |
| Several texts joined with a comma, for example `connect ECONNREFUSED 10.0.0.5:636, ENETUNREACH` | The host name has several addresses, such as IPv4 and IPv6. Node.js tried each one and all failed. The module shows the text of each failed try, or its error code when the text is empty. | Test each address of the name with the commands below. |

Check the TLS connection from your computer with the same host and port.

macOS:

```bash
openssl s_client -connect ldap.yourcompany.example:636 -servername ldap.yourcompany.example </dev/null
```

Linux:

```bash
openssl s_client -connect ldap.yourcompany.example:636 -servername ldap.yourcompany.example </dev/null
```

Windows (PowerShell):

```powershell
Test-NetConnection -ComputerName ldap.yourcompany.example -Port 636
```

### `plugin add` stops with exit code 2

Version `0.1.0` of `auth-ldap` cannot be installed with `railhand plugin add`, because it does not contain `ldapts`.

The command writes nothing in `plugins.dir` in this case. It does not even make the folder. Read the message in the error output.

| Message | Cause | Fix |
|---|---|---|
| `@railhand/auth-ldap does not contain the runtime dependency ldapts and has no npm-shrinkwrap.json. Nothing was installed` | The package is version `0.1.0`, or a tarball that was made without the bundle step. | Use a newer version. For your own tarball, run `node scripts/bundle-deps.ts` before `npm pack`. |
| `@railhand/auth-ldap has runtime dependencies and no npm-shrinkwrap.json. Nothing was installed` | Your `railhand` is version `0.1.0`. It does not know bundled libraries. | Update `railhand`. |

With a name, the command first downloads the package with `npm pack`. A version that is not on the registry ends with exit code 1 and `npm pack failed for <source>: <text of npm>`.

After a good install, `railhand plugin list` must show `@railhand/auth-ldap`.

## Next steps

- [Configuration](configuration.md)
- [How it works](how-it-works.md)
- [Troubleshooting of the whole system](../../../core-engine/docs/guide/troubleshooting.md)
