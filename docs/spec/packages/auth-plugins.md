---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# Login plugins: Specification

| Field | Value |
|---|---|
| Packages | `@railhand/auth-oidc` (module ID `oidc`, task T-34), `@railhand/auth-ldap` (module ID `ldap`, task T-35) |
| Port | `AuthProvider` |
| Modes | `auth-oidc`: `local` and `service`. `auth-ldap`: `service`. Unit tests run on all three systems |
| Milestone | M5 |
| Index | [README](../README.md) |

## 1. Purpose

Two optional login plugins for the web UI, installed with `railhand plugin add`. `web.auth` selects one. Both return the same `AuthUser` (ID, name, email, groups). The `web-ui` module keeps the session, CSRF tokens and logout. A login plugin never calls a tracker: the tracker maps the email to its own user.

## 2. Requirements

#### FR-1901 `auth-oidc`
- AC-1901.1 THE plugin SHALL read the discovery document of `oidc.issuer` (`/.well-known/openid-configuration`) and run the Authorization Code flow with PKCE (S256), `state` and `nonce`, and the client secret from `oidc.clientSecretEnv`.
- AC-1901.2 THE plugin SHALL check the ID token: issuer, audience (`oidc.clientId`), RS256 or ES256 signature (the algorithm follows the key type of the JWK: `RSA` gives RS256, `EC` gives ES256) with the JWKS key of its `kid` (with `node:crypto` `createPublicKey` from the JWK and `verify`), `exp` with 60 s clock skew, and `nonce`.
- AC-1901.3 THE plugin SHALL cache the JWKS keys and load them again once for an unknown `kid`.
- AC-1901.4 WHERE `oidc.groups` is set THE plugin SHALL allow only users whose `groups` claim has at least one of them, else return kind `permanent` "Access denied".
- AC-1901.5 THE plugin SHALL have no JWT library and SHALL be tested with a local fake OIDC server (any provider that follows OIDC Core 1.0 works).

#### FR-1902 `auth-ldap`
- AC-1902.1 THE plugin SHALL show a login form, bind with the service account (`ldap.bindDn`, `ldap.bindPasswordEnv`), search the user with `ldap.userFilter` (with `{username}` escaped by RFC 4515 rules) and `ldap.groupFilter`, then bind with the user's DN and password.
- AC-1902.2 THE plugin SHALL allow only `ldaps://` URLs.
- AC-1902.3 THE plugin SHALL never store or log the password.
- AC-1902.4 WHEN a user has 5 failed logins in 15 minutes from one source (AC-1902.9) THE plugin SHALL refuse new tries for that user name from that source for 15 minutes. A request without `remoteAddress` counts as one shared source.
- AC-1902.5 THE only library SHALL be `ldapts`.
- AC-1902.6 WHERE `ldap.groupFilter` has no `{username}` and no `{dn}` placeholder THE plugin SHALL search the user with `(&<userFilter><groupFilter>)`, with `{username}` escaped by RFC 4515 rules, so that only a user who matches both filters can log in. A user who matches `userFilter` but not `groupFilter` SHALL get the same error as a wrong password, and the plugin SHALL NOT bind with the DN of that user.
- AC-1902.7 WHERE `ldap.groupFilter` has a `{username}` or `{dn}` placeholder THE plugin SHALL search the groups of the user after the login, with the placeholders filled and escaped, and SHALL check `ldap.allowedGroups` against the result.
- AC-1902.8 WHEN one source (`AuthRequest.remoteAddress`) has 20 failed logins in 15 minutes, across all user names, THE plugin SHALL refuse new tries from that source for 15 minutes, with the error of a wrong password and without a call to the directory. A good login SHALL NOT clear the failures of that source. The plugin SHALL treat an IPv4 address mapped into IPv6 as the IPv4 address, and SHALL group an IPv6 address by its first 64 bits, so that all addresses of one /64 are one source.
- AC-1902.9 THE plugin SHALL count failed logins for the lock of AC-1902.4 for each pair of user name and source, so that failed logins from one source do not lock the user name for a login from another source.
- AC-1902.10 WHEN a user name has 50 failed logins in 15 minutes from all sources together THE plugin SHALL refuse new tries for that user name from every source for 15 minutes.
- AC-1902.11 THE plugin SHALL keep the source table, the pair table and the user name table apart, each with a fixed maximum size, and SHALL remove the oldest entry first. An entry that is locked SHALL be removed only when no entry without a lock is left in that table.
- AC-1902.12 THE plugin SHALL log a refused login with a reason and a keyed hash of the user name only, and SHALL NOT log a password or an address.
- AC-1902.13 THE package SHALL bring its runtime dependencies inside its archive (`bundleDependencies`), so `plugin add` installs it without `npm ci` (AC-211.7).
- AC-1902.14 THE archive of the package SHALL hold a license text for each package that it bundles: the license file of that package, or a section for it in `THIRD_PARTY_LICENSES.md` of this package, which is listed in `files` (D-133).

## 3. Design

Config blocks: `oidc` (`issuer`, `clientId`, `clientSecretEnv`, `redirectUrl`, `scopes` default `[openid, profile, email, groups]`, `groups[]`), `ldap` (`url`, `bindDn`, `bindPasswordEnv`, `baseDn`, `userFilter`, `groupFilter`, `caFile` optional). Files: `src/index.ts`, `src/provider.ts`, plus `src/jwt.ts`, `src/jwks.ts`, `src/pkce.ts` (oidc) or `src/escape.ts`, `src/login-limiter.ts` (ldap).

**The two forms of `ldap.groupFilter`.** The form depends on the placeholders in the text. `userFilter` always needs `{username}`.

| Form | `groupFilter` | What the plugin does | `allowedGroups` | `AuthUser.groups` |
|---|---|---|---|---|
| AND form | No placeholder, for example `(memberOf=CN=railhand-users,OU=Groups,DC=corp,DC=example,DC=com)` or a nested match `(memberOf:1.2.840.113556.1.4.1941:=CN=railhand-users,...)` | One user search with `(&<userFilter><groupFilter>)`. A user outside the group is not found. The login is refused with the error of a wrong password and no user bind is made. The failure counts for the lockout like any wrong password | Not allowed together with this form (config error) | Empty |
| Group search form | `{dn}` or `{username}`, for example `(&(objectClass=groupOfNames)(member={dn}))` | The user search uses `userFilter` only. After a good bind the plugin searches the groups with the filled filter. With `allowedGroups` a user in none of them gets "Access denied" | Allowed | The names of the groups found |

Without `groupFilter` there is no group check and `AuthUser.groups` is empty. In the AND form the config check also requires that `groupFilter` and `userFilter` are each one filter with balanced parentheses, so that the join cannot change the meaning of either part. The `groupFilter` text is set by the owner of the config. Only the user name and the DN, which come from the login, are escaped.

**Limits of failed logins (AC-1902.4, AC-1902.8 to AC-1902.11).** The plugin has three tables in memory, one for each kind of key. Each table counts a failure from the start of a try and takes it back when the password was right (for the source and user name tables) or when the directory was down. A refused try is not counted.

| Table | Key | Limit in 15 minutes | Lock | What it stops |
|---|---|---|---|---|
| Source | `remoteAddress` (only when the request has one) | 20 failures | 15 minutes for that source | Password spraying over many user names from one place |
| Pair | user name and source | 5 failures | 15 minutes for that pair | Guessing one password. A stranger cannot lock the user out of other sources |
| User name | user name | 50 failures from all sources | 15 minutes for every source | Guessing from many sources |

A try is refused when one of the tables has a lock for its key. A refusal by the source table has the text of a wrong password and gives no hint. A good login clears the failures of its pair. It does not clear the source table, so a person with one good account cannot reset the counter of a spray. Each table keeps at most 10000 keys and removes the oldest key first, but a locked key stays while a key without a lock is left. Because the tables are apart, a flood of one kind of key cannot remove the locks of the others. The limits are constants of the plugin, because the `ldap` block has no similar keys. The tables are lost at a restart. The limit of 50 is the price of the pair lock: a stranger needs failures from about 10 sources to lock a user name for everyone, and each source can add only 5 in 15 minutes.

**Notes from the review of the code (module checks and edge cases).**

- `auth-oidc` accepts a plain `http` URL for a loopback host (`127.0.0.1`, `localhost` or `[::1]`) in the config check, for `oidc.issuer` and for `oidc.redirectUrl`, in any mode. In `service` mode the plugin refuses a plain `http` issuer and plain `http` endpoints of the discovery document when it starts a login and in `check()`. It does not refuse a loopback `http` `redirectUrl` in `service` mode.
- `auth-oidc` and `auth-ldap` give no adapter when their block is missing, and their `check()` returns `ok` (with a note) in that case, because a module cannot see `web.auth`. The engine sees it: with `web.auth: oidc` or `web.auth: ldap` and no block, `railhand doctor` prints a `Web page problem:` line and exits with code 1 (AC-212.3). `serve` starts without the web page and logs `The login method "<id>" is not running. Check that its plugin is installed and that the config has the block of the plugin, or change web.auth`.
- `ctx.http` retries a `transient` error up to 3 times (`ModuleContext.http`), also the POST to the token endpoint of `auth-oidc`.
- `web-ui` says nothing about the login plugin in `check()`, because it cannot see the other modules (AC-1701.4).
- `auth-ldap` `check()` text for an unreachable directory is `The directory at <host> is not reachable: <reason>`. For an `AggregateError` (a host with an IPv4 and an IPv6 address, where all fail) the reason joins the messages of the inner errors, or their error codes when a message is empty. It is never empty. The text for a missing password variable at `doctor` comes from `create()`: `The environment variable X (ldap.bindPasswordEnv) is not set`.
- `auth-ldap` behind a reverse proxy: the source of a login is the address that `web-ui` gives. Without `web.trustedProxies` of `web-ui` it is the address of the proxy, so all users share one source limit (AC-1902.8).
- `auth-ldap` in the AND form gives the user no groups. With `web.roles` set, every such user is a `viewer` (AC-1705.3).
- `auth-ldap` brings `ldapts` inside its package (AC-1902.13). It needs a `railhand` of the same release or a newer one, because an older `plugin add` asks for `npm-shrinkwrap.json`. Version `0.1.0` has neither the file nor the bundled dependency and cannot be installed. `auth-oidc` has no runtime dependency.

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-1901 | AC-1901.1, AC-1901.5 | fake OIDC server | `begin` | redirect URL has `code_challenge_method=S256`, `state`, `nonce` |
| TC-1902 | AC-1901.2 | tokens with a wrong audience, an expired `exp`, a wrong `nonce`, a bad signature, and a good one | `complete` | four failures, one user |
| TC-1903 | AC-1901.3 | token with a new `kid` after key rotation | `complete` | one JWKS reload, success |
| TC-1904 | AC-1901.4 | `groups: [orch-users]`, user groups `[other]` | `complete` | "Access denied" |
| TC-1905 | AC-1902.1 | user name `a*)(uid=*` | search filter | escaped as `a\2a\29\28uid=\2a` |
| TC-1906 | AC-1902.2, AC-1902.5 | `url: ldap://x` | start | fails |
| TC-1907 | AC-1902.3 | a failed login | logs | no password text |
| TC-1908 | AC-1902.4 | 5 failed logins, fixed clock | sixth try at +10 minutes, then at +16 minutes | refused, then allowed |
| TC-1909 | AC-1901.1, AC-1902.1, AC-1902.7 | both plugins | provider contract | pass |
| TC-1910 | AC-1902.6 | `groupFilter` without placeholder, a member and a non-member of the group with good passwords | `complete` | search filter is `(&<userFilter><groupFilter>)`, the member logs in, the non-member gets "Wrong user name or password", no user bind |
| TC-1911 | AC-1902.6 | AND form, user name `bob)(memberOf=*` | search filter | the name is escaped inside the user part, nobody is found |
| TC-1912 | AC-1902.6, AC-1902.7 | config blocks with a `groupFilter` with and without placeholder, an unknown placeholder, an unbalanced filter, `allowedGroups` | config check | accepted or refused by the rules of this section |
| TC-1913 | AC-1902.8 | 20 failed logins with 20 different user names from one address, then a good login, other address, +16 minutes | `complete` | the next try from that address is refused with "Wrong user name or password" and no directory call, another address works, the address works after 16 minutes, a good login does not clear the count |
| TC-1914 | AC-1902.4, AC-1902.9 | 5 failed logins for one user name from address A | `complete` for the same user name from A and from B | A is refused with the lock message, B logs in with the good password |
| TC-1915 | AC-1902.10 | 50 failed logins for one user name, 5 from each of 10 addresses | `complete` from a new address | the user name is refused for the new address, other user names are not |
| TC-1916 | AC-1902.11 | tables with a small maximum size, a lock in each table, then a flood of other keys | `begin` | the size stays at the maximum, quiet keys go first, a flood of one table does not remove a lock of another |
| TC-1917 | AC-1902.12 | a refusal by the source limit, with a typed password and an address | logs and error | no password text, no address, no clear user name |
| TC-1918 | AC-1902.8 | IPv6 addresses of one /64 in short and long form, another /64, a zone id, and an IPv4 address mapped into IPv6 in dotted and hex form | `sourceKey` | one key for the same /64, another key for the other /64, no zone id in the key, the IPv4 key for the mapped address |
| TC-1919 | AC-1902.13 | `package.json` of `auth-ldap` | read it | `bundleDependencies` names every entry of `dependencies`, which is `ldapts` |
| TC-1920 | AC-1902.14 | the bundled packages of `auth-ldap` and what they need, as installed | read `package.json` and `THIRD_PARTY_LICENSES.md` | the file is in `files`, and each package without its own license file has a section with its name, version and license text |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-1901 | TC-1901 to TC-1904, TC-1909 | T-34 |
| FR-1902 | TC-1905 to TC-1918 | T-35 |
| FR-1902 | TC-1919, TC-1920 | T-87 |
