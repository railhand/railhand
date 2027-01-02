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
- AC-1901.1 THE plugin SHALL read the discovery document of `oidc.issuer` (`/.well-known/openid-configuration`) and run the Authorization Code flow with PKCE (S256), `state` and `nonce`, and the client secret from `oidc.clientSecretEnv`. The issuer of the discovery document SHALL equal `oidc.issuer`. THE plugin SHALL refuse a provider whose discovery document lists response types without `code`, signature algorithms without RS256 and ES256, PKCE methods without S256, or client authentication methods without `client_secret_basic` and `client_secret_post`. A login SHALL end within 10 minutes. THE plugin SHALL follow no redirect of the provider. It sends the secret with `client_secret_basic`, or with `client_secret_post` WHEN the provider offers only that.
- AC-1901.2 THE plugin SHALL check the ID token: issuer, audience (`oidc.clientId`), RS256 or ES256 signature (the algorithm follows the key type of the JWK: `RSA` gives RS256, `EC` gives ES256) with the JWKS key of its `kid` (with `node:crypto` `createPublicKey` from the JWK and `verify`), `exp` with 60 s clock skew, and `nonce`.
- AC-1901.3 THE plugin SHALL cache the JWKS keys and the discovery document for one hour. For an unknown `kid` it SHALL load the keys again, at most once in 30 seconds. A login that comes while the keys load waits for that load.
- AC-1901.4 WHERE `oidc.groups` is set THE plugin SHALL allow only users whose `groups` claim has at least one of them, else return kind `permanent` "Access denied".
- AC-1901.5 THE plugin SHALL have no JWT library and SHALL be tested with a local fake OIDC server (any provider that follows OIDC Core 1.0 works).
- AC-1901.6 THE plugin SHALL also refuse an ID token with an `azp` that is not `oidc.clientId`, without `azp` WHEN `aud` has more than one value, with `nbf` or `iat` more than 60 s in the future, without `sub` or with a `sub` over 255 characters, with a `crit` header, or with more than 32,768 characters. It SHALL use only RSA keys of 2048 bit or more and EC P-256 keys.
- AC-1901.7 THE user ID is `sub`. The name is the first of `name`, `preferred_username`, the verified email and `sub`. `name`, `preferred_username` and `email` are trimmed and cut at 200 characters. THE plugin SHALL leave out the email WHEN `email_verified` is present and is not the boolean `true`, because the tracker maps the email to a person. The groups are the `groups` claim, a list or one text.
- AC-1901.8 `check()` SHALL read the discovery document and the keys. It SHALL fail WHEN the secret variable is not set or there is no usable key. It SHALL warn WHEN the path of `oidc.redirectUrl` is not `/login/callback`, and WHEN the provider lists its scopes and one of `oidc.scopes` is not in the list.

#### FR-1902 `auth-ldap`
- AC-1902.1 THE plugin SHALL show a login form, bind with the service account (`ldap.bindDn`, `ldap.bindPasswordEnv`), search the user with `ldap.userFilter` (with `{username}` escaped by RFC 4515 rules, and joined with the `groupFilter` of the AND form, AC-1902.6), bind with the DN of the user and the password, and then search the groups (group search form, AC-1902.7).
- AC-1902.2 THE plugin SHALL allow only `ldaps://` URLs.
- AC-1902.3 THE plugin SHALL never store or log the password.
- AC-1902.4 WHEN a user has 5 failed logins in 15 minutes from one source (AC-1902.9) THE plugin SHALL refuse new tries for that user name from that source for 15 minutes. A request without `remoteAddress` counts as one shared source.
- AC-1902.5 THE only library SHALL be `ldapts`.
- AC-1902.6 WHERE `ldap.groupFilter` has no `{username}` and no `{dn}` placeholder THE plugin SHALL search the user with `(&<userFilter><groupFilter>)`, with `{username}` escaped by RFC 4515 rules, so that only a user who matches both filters can log in. A user who matches `userFilter` but not `groupFilter` SHALL get the same error as a wrong password, and the plugin SHALL NOT bind with the DN of that user.
- AC-1902.7 WHERE `ldap.groupFilter` has a `{username}` or `{dn}` placeholder THE plugin SHALL search the groups of the user after the login, with the placeholders filled (AC-1902.22) and escaped, and SHALL check `ldap.allowedGroups` against the result.
- AC-1902.8 WHEN one source (`AuthRequest.remoteAddress`) has 20 failed logins in 15 minutes, across all user names, THE plugin SHALL refuse new tries from that source for 15 minutes, with the error of a wrong password and without a call to the directory. A good login SHALL NOT clear the failures of that source. The plugin SHALL treat an IPv4 address mapped into IPv6 as the IPv4 address, and SHALL group an IPv6 address by its first 64 bits, so that all addresses of one /64 are one source.
- AC-1902.9 THE plugin SHALL count failed logins for the lock of AC-1902.4 for each pair of user name and source, so that failed logins from one source do not lock the user name for a login from another source.
- AC-1902.10 WHEN a user name has 50 failed logins in 15 minutes from all sources together THE plugin SHALL refuse new tries for that user name from every source for 15 minutes.
- AC-1902.11 THE plugin SHALL keep the source table, the pair table and the user name table apart, each with a fixed maximum size, and SHALL remove the oldest entry first. An entry that is locked SHALL be removed only when no entry without a lock is left in that table.
- AC-1902.12 THE plugin SHALL log a refused login with a reason and a keyed hash of the user name only, and SHALL NOT log a password or an address.
- AC-1902.13 THE package SHALL bring its runtime dependencies inside its archive (`bundleDependencies`), so `plugin add` installs it without `npm ci` (AC-211.7).
- AC-1902.14 THE archive of the package SHALL hold a license text for each package that it bundles: the license file of that package, or a section for it in `THIRD_PARTY_LICENSES.md` of this package, which is listed in `files` (D-132).
- AC-1902.15 THE plugin SHALL refuse, before any call to the directory, an empty user name or password (an empty password is an anonymous bind on many servers), a user name over 256 characters or with a control character, and a password over 1024 characters or with NUL. It trims the user name. For the limits of failed logins, names that differ only in letter case, Unicode form (NFKC) or number of spaces are one name.
- AC-1902.16 A bind that the directory refuses with result code 19, 48, 49 or 53 SHALL count as a failed login. A refused service account or a refused search (wrong `baseDn`, no read right) SHALL give "The login service is not set up correctly". Another directory problem SHALL give kind `transient`. A setup problem and a directory problem SHALL NOT count as a failed login.
- AC-1902.17 WHEN `userFilter` finds more than one entry THE login SHALL be refused like a wrong password. The group search SHALL read all pages. More than 1000 groups SHALL fail the login as a directory problem.
- AC-1902.18 THE start SHALL fail WHEN a filter cannot be read as an LDAP filter, WHEN `caFile` cannot be read or has no PEM certificate, or WHEN the bind password variable is not set. THE plugin SHALL always check the certificate and the host name with TLS 1.2 or newer. `caFile` adds to the built-in roots of Node.js.
- AC-1902.19 WHEN `userFilter` finds one entry THE plugin SHALL also count the try for the DN of that entry, before it binds with that DN: for the pair of DN and source with the limit of AC-1902.4, and for the DN across all sources with the limit of AC-1902.10. So all names of one entry share these limits. The limits of the typed name stay.
- AC-1902.20 WHEN a limit of the DN has a lock THE plugin SHALL NOT bind with that DN and SHALL give the error of a wrong password, without a lock text and without a wait time. The try SHALL stay a failed login for the typed name and the source, so that the answers do not show whether a name belongs to a user.
- AC-1902.21 THE plugin SHALL keep the two tables of the DN apart from the other tables, with the maximum size and the order of removal of AC-1902.11. A good login SHALL clear the failures of its pair of DN and source. A directory problem SHALL NOT count as a failed login for the DN.
- AC-1902.22 WHERE `ldap.groupFilter` has a `{username}` placeholder THE plugin SHALL fill it with the first value of `ldap.idAttribute` of the found entry, or with the typed name WHEN the entry has no value. `userFilter` always gets the typed name.

## 3. Design

Config blocks: `oidc` (`issuer`, `clientId`, `clientSecretEnv`, `redirectUrl`, `scopes` default `[openid, profile, email, groups]`, `groups[]`), `ldap` (`url`, `bindDn`, `bindPasswordEnv`, `baseDn`, `userFilter`, `groupFilter` optional, `caFile` optional, `idAttribute` default `uid`, `nameAttribute` default `cn`, `mailAttribute` default `mail`, `groupNameAttribute` default `cn`, `allowedGroups` default `[]`, `timeoutSeconds` default 10, from 1 to 120).

The user ID of `ldap` is `idAttribute`, else the DN. The name is `nameAttribute`, else the ID. The email is `mailAttribute`. A group is shown by `groupNameAttribute`, else its DN. `allowedGroups` matches a name or a DN without regard to case.

Files of `auth-oidc`: `src/index.ts`, `config.ts`, `provider.ts`, `discovery.ts`, `remote.ts`, `token.ts`, `saved.ts`, `id-token.ts`, `claims.ts`, `jwt.ts`, `jwks.ts`, `pkce.ts` and `url.ts`. Files of `auth-ldap`: `src/index.ts`, `config.ts`, `provider.ts`, `connection.ts`, `ldapts-client.ts`, `directory.ts`, `input.ts`, `login-guard.ts`, `login-limiter.ts`, `escape.ts` and `error-text.ts`.

**The two forms of `ldap.groupFilter`.** The form depends on the placeholders in the text. `userFilter` always needs `{username}`.

| Form | `groupFilter` | What the plugin does | `allowedGroups` | `AuthUser.groups` |
|---|---|---|---|---|
| AND form | No placeholder, for example `(memberOf=CN=railhand-users,OU=Groups,DC=corp,DC=example,DC=com)` or a nested match `(memberOf:1.2.840.113556.1.4.1941:=CN=railhand-users,...)` | One user search with `(&<userFilter><groupFilter>)`. A user outside the group is not found. The login is refused with the error of a wrong password and no user bind is made. The failure counts for the lockout like any wrong password | Not allowed together with this form (config error) | Empty |
| Group search form | `{dn}` or `{username}`, for example `(&(objectClass=groupOfNames)(member={dn}))` | The user search uses `userFilter` only. After a good bind the plugin searches the groups with the filled filter. With `allowedGroups` a user in none of them gets "Access denied" | Allowed | The names of the groups found |

Without `groupFilter` there is no group check and `AuthUser.groups` is empty. In the AND form the config check also requires that `groupFilter` and `userFilter` are each one filter with balanced parentheses, so that the join cannot change the meaning of either part. The `groupFilter` text is set by the owner of the config. Only the values of `{username}` and `{dn}` are escaped. `{username}` of `groupFilter` comes from the found entry (AC-1902.22).

**Limits of failed logins (AC-1902.4, AC-1902.8 to AC-1902.11, AC-1902.19 to AC-1902.21).** The plugin has five tables in memory, one for each kind of key. Each table counts a failure from the start of a try and takes it back when the password was right (for the source, user name and DN tables) or when the directory was down. A refused try is not counted.

| Table | Key | Limit in 15 minutes | Lock | What it stops |
|---|---|---|---|---|
| Source | `remoteAddress` (only when the request has one) | 20 failures | 15 minutes for that source | Password spraying over many user names from one place |
| Pair | user name and source | 5 failures | 15 minutes for that pair | Guessing one password. A stranger cannot lock the user out of other sources |
| User name | user name | 50 failures from all sources | 15 minutes for every source | Guessing from many sources |
| DN and source | DN of the found entry and source | 5 failures | 15 minutes for that pair | Guessing one password under several names of one entry |
| DN | DN of the found entry | 50 failures from all sources | 15 minutes for every source | Guessing from many sources under several names |

A try is refused when one of the tables has a lock for its key. A refusal by the source table has the text of a wrong password and gives no hint. A good login clears the failures of its pairs (user name and source, DN and source). It does not clear the source table, so a person with one good account cannot reset the counter of a spray. Each table keeps at most 10000 keys and removes the oldest key first, but a locked key stays while a key without a lock is left. Because the tables are apart, a flood of one kind of key cannot remove the locks of the others. The limits are constants of the plugin, because the `ldap` block has no similar keys. The plugin knows the DN only after the search, so it checks the two DN tables after the search and before the user bind. They stop the use of several names of one entry (for example `uid` and `mail`) to get more tries. A refusal by a DN table has the text of a wrong password, because a lock text would show that two names are one user. The price is that a person whose entry is locked by tries under another name gets no hint. The tables are lost at a restart. The limit of 50 is the price of the pair lock: a stranger needs failures from about 10 sources to lock a user name for everyone, and each source can add only 5 in 15 minutes.

**Notes from the review of the code (module checks and edge cases).**

- `auth-oidc` accepts a plain `http` URL for a loopback host (`127.0.0.1`, `localhost` or `[::1]`) in the config check, for `oidc.issuer` and for `oidc.redirectUrl`, in any mode. In `service` mode the plugin refuses a plain `http` issuer and plain `http` endpoints of the discovery document when it starts a login and in `check()`. It does not refuse a loopback `http` `redirectUrl` in `service` mode.
- `auth-oidc` and `auth-ldap` give no adapter when their block is missing, and their `check()` returns `ok` (with a note) in that case, because a module cannot see `web.auth`. The engine sees it: with `web.auth: oidc` or `web.auth: ldap` and no block, `railhand doctor` prints a `Web page problem:` line and exits with code 1 (AC-212.3). `serve` starts without the web page and logs `The login method "<id>" is not running. Check that its plugin is installed and that the config has the block of the plugin, or change web.auth`.
- `ctx.http` retries a `transient` error up to 3 times (`ModuleContext.http`), also the POST to the token endpoint of `auth-oidc`.
- `web-ui` says nothing about the login plugin in `check()`, because it cannot see the other modules (AC-1701.4).
- `auth-ldap` `check()` text for an unreachable directory is `The directory at <host> is not reachable: <reason>`. For an `AggregateError` (a host with an IPv4 and an IPv6 address, where all fail) the reason joins the messages of the inner errors, or their error codes when a message is empty. It is never empty. The text for a missing password variable at `doctor` comes from `create()`: `The environment variable X (ldap.bindPasswordEnv) is not set`.
- `auth-ldap` behind a reverse proxy: the source of a login is the address that `web-ui` gives. Without `web.trustedProxies` of `web-ui` it is the address of the proxy, so all users share one source limit (AC-1902.8).
- `auth-ldap` in the AND form gives the user no groups. With `web.roles` set, every such user is a `viewer` (AC-1705.3).
- `auth-ldap` brings `ldapts` inside its package (AC-1902.13). It needs a `railhand` of the same release or a newer one, because an older `plugin add` asks for `npm-shrinkwrap.json`. The version `0.1.0` that is published on npm has neither the file nor the bundled dependency and cannot be installed. `auth-oidc` has no runtime dependency.

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-1901 | AC-1901.1, AC-1901.5 | fake OIDC server, also with another issuer, a redirect, no S256, only `client_secret_post` and saved login data over 10 minutes old | `begin`, `complete` | redirect URL has `code_challenge_method=S256`, `state`, `nonce`. The wrong documents, the redirect and the old data are refused, and the secret goes in the body |
| TC-1902 | AC-1901.2, AC-1901.6 | tokens with a wrong audience, an expired `exp`, a wrong `nonce`, a bad signature, each case of AC-1901.6, and a good one | `complete` | a failure for each bad token, one user |
| TC-1903 | AC-1901.3 | token with a new `kid` after key rotation, repeated unknown `kid`s, and a fixed clock over one hour | `complete` | one JWKS reload, success. No reload storm, and both documents are read again after one hour |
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
| TC-1921 | AC-1901.7 | claims without `name`, with `email_verified` `false` or a text, and groups as one text | `complete` | the name, email and groups of AC-1901.7 |
| TC-1922 | AC-1901.8 | a good provider, an empty secret variable, a provider that does not answer or has no usable key, and a redirect URL and scopes that do not fit | `check()` | ok, three failures, then warnings |
| TC-1923 | AC-1902.15 | an empty, too long or control character user name, an empty or bad password, and names that differ in case and spaces | `complete`, `limiterKey` | refused with no connection, and one key for the same name |
| TC-1924 | AC-1902.16 | binds refused with the codes 19, 48, 49 and 53, a refused service account, a refused search and an unreachable directory | `complete` | a failed login for the codes, else the setup text or `transient`, which do not count |
| TC-1925 | AC-1902.17 | two entries for one name, a group list of several pages, and more entries than the limit | `complete`, search | refused like a wrong password, all groups read, and an error for too many |
| TC-1926 | AC-1902.18 | a filter that cannot be read, a missing `caFile`, a good one and a missing password variable | `create`, connect | the start fails for the first, second and last. The CA is added to the built-in roots, and TLS 1.2 is the oldest version |
| TC-1930 | AC-1902.19, AC-1902.20 | a directory that finds one entry by `uid` or `mail`, 5 failed logins under both names from one address | right password from that address and from another | the first is refused like a wrong password with no user bind, the other user and the other address work |
| TC-1931 | AC-1902.19, AC-1902.20 | 50 failed logins for one entry under two names, from 10 addresses | right password under each name from a new address | refused like a wrong password, another user logs in |
| TC-1932 | AC-1902.20 | an entry that is locked under one name | failed logins under its other name and under an unknown name | the same answers, the tries count for the source, and the log has no name, DN or address |
| TC-1933 | AC-1902.21 | failed logins and a good login, a user bind that fails with a directory problem, a fixed clock | `complete` under both names | a good login clears the pair of the entry, a directory problem does not count, and the lock ends after 15 minutes |
| TC-1934 | AC-1902.21 | a typed name with the text of a DN, a flood of typed names and of entries | `begin`, `beginEntry` | the entry tables are apart, a lock of an entry stays, and the source table counts no entry |
| TC-1935 | AC-1902.22 | `groupFilter` `(memberUid={username})`, a login with the email or other letter case, a `uid` with special characters | `complete` | the group search has the escaped `uid` of the entry, and `userFilter` has the typed name |
| TC-1936 | AC-1902.22 | `idAttribute` that the entry does not have | `complete` | the group search has the typed name |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-1901 | TC-1901 to TC-1904, TC-1909, TC-1921, TC-1922 | T-34 |
| FR-1902 | TC-1905 to TC-1918, TC-1923 to TC-1926, TC-1930 to TC-1936 (T-35), TC-1919, TC-1920 (T-87) | T-35, T-87 |
