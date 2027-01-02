# auth-ldap: how it works

Use this page to learn how the module `auth-ldap` checks a login, what it sends to the directory, what it keeps and which limits and safety rules it follows.

## Main flow

The module `web-ui` owns the web page and the session. The module `auth-ldap` answers two calls of the `AuthProvider` port: `begin` and `complete`. This is the path of one login.

Figure: the steps of one login with the module, from the form to the user or to a refusal.

```mermaid
flowchart TB
  subgraph S1["1. Input Validation and Rate Limits"]
    direction LR
    IN["Browser submits form<br/>web-ui calls complete()"]:::person --> LIM["Check input format +<br/>limits of source and name"]:::module
    LIM -->|bad input or locked| FAIL1["Refused immediately<br/>no directory call"]:::blocked
  end

  subgraph S2["2. Service Bind and User Lookup (conn 1)"]
    direction LR
    SBIND["Service account bind<br/>ldaps:// TLS"]:::module --> SEARCH["Search user (RFC 4515)<br/>require exactly 1 DN"]:::module
    SBIND -->|bind refused| FAIL2["Setup error"]:::blocked
    SEARCH -->|0 or >1 entries| NOUSER["Wrong user name<br/>or password"]:::blocked
  end

  subgraph S3["3. User Bind and Group Check (conn 2)"]
    direction LR
    UBIND["Limits of the DN, then<br/>user bind on conn 2"]:::module --> GRP["Search groups +<br/>check allowedGroups"]:::module
    GRP -->|allowed| OK(["Return id, name,<br/>email and groups"]):::done
    UBIND -->|wrong password or locked DN| FAIL3["Wrong credentials or<br/>Access denied"]:::blocked
    GRP -->|not in group| FAIL3
  end

  S1 -->|allowed| S2
  S2 -->|unique DN found| S3

  style S1 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S2 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S3 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: purple is a person, green is a step of the module, red is a refusal and teal is a good login.

The module has no retry of its own. A problem of the network gives the user a message, and the user can try again.

## Functions

The module implements the `AuthProvider` port. It also has a start function and a check.

### Start

The start runs when the engine creates the module, in this order:

1. Without the block `ldap`, the module makes no login method. The check still reports `ok`, because the module cannot see `web.auth`. With `web.auth: ldap`, `railhand doctor` then reports a web page problem and ends with exit code 1.
2. The URL must be `ldaps://`. Else the start stops.
3. The variable that `ldap.bindPasswordEnv` names must have a value. Else the start stops with `The environment variable <NAME> (ldap.bindPasswordEnv) is not set`.
4. The module reads `ldap.caFile` when it is set, and adds the CA to the CA list of Node.js.
5. The module builds the connection maker with the URL, the time limit and the CAs. It makes the adapter `AuthProvider:ldap` with its limit tables.

No connection to the directory is made at the start. The first connection is made by `check` or by a login.

### Check

The function `check()` is behind `railhand doctor` and the start of `railhand serve`. It reads the password variable, opens one TLS connection and sends one simple bind with `ldap.bindDn` and the password. Then it closes the connection. It sends no search and writes nothing to the directory. See [Troubleshooting](troubleshooting.md#check-the-module) for the results.

### Show the form

The function `begin` returns a form with the fields `username` (text) and `password` (password). It has no state and makes no directory call.

### Log in

The function `complete` checks the typed values. These are the steps:

1. It trims the user name. It refuses an empty user name or password, a user name over 256 characters or with a control character, and a password over 1024 characters or with a NUL character.
2. It asks the limit tables of the source and of the typed name if this try is allowed. See [Limits of failed logins](#limits-of-failed-logins).
3. It opens connection 1 and binds with the service account.
4. It searches the user below `ldap.baseDn` with `ldap.userFilter`. The search asks for at most two entries. The module needs exactly one.
5. It asks the two limit tables of the DN of the found entry. With a lock it stops here and answers like a wrong password.
6. It opens connection 2 and binds with the DN of the found entry and the typed password. The DN comes from the directory and never from the form.
7. With a group search filter, it searches the groups on connection 1 and checks `ldap.allowedGroups`. Here `{username}` is the first value of `ldap.idAttribute` in the found entry. Without a value it is the typed name.
8. It closes both connections and returns the user.

The user has the fields `id`, `name`, `email` and `groups`. The ID comes from `ldap.idAttribute`, with the DN as fallback. The name comes from `ldap.nameAttribute`, with the ID as fallback. The email comes from `ldap.mailAttribute` and is left out when the entry has none.

The module never says which part of the login was wrong. An unknown user and a wrong password give the same text. These are all the results:

| What the user sees | Kind | When |
|---|---|---|
| `Enter your user name and password` | permanent | The user name or the password is empty. |
| `The user name is not valid` | permanent | The name is too long or has a control character. |
| `The password is not valid` | permanent | The password is too long or has a NUL character. |
| `Wrong user name or password` | permanent | No user, more than one user, a wrong password, a user outside the group of the AND form, or a refusal by the source limit or by a limit of the DN. A directory can also refuse the bind of an inactive or locked account with the result code 19, 48 or 53. This is a failed login too. |
| `Too many failed logins for this user. Try again in N minutes.` | permanent | The pair limit or the user name limit has a lock. |
| `Access denied` | permanent | The password is right, but the user is in no group of `ldap.allowedGroups`. |
| `The login service is not set up correctly` | permanent | The service account is refused, its variable has no value, or the directory refuses a search: `ldap.baseDn` does not exist or the account may not read it. |
| `The directory is not reachable, try again later` | transient | Any other problem: network, TLS, time limit, or more than 1000 groups. |

The module `web-ui` shows the text on the login page. For the same error it writes a line `login failed` with the reason to the log.

### Filters and escaping

The typed user name goes into the filter of `ldap.userFilter`. A user name can hold characters that change a filter, so the module escapes it by the rules of RFC 4515. It writes each special character as a backslash and two hex digits.

| Character | Becomes |
|---|---|
| `*` | `\2a` |
| `(` | `\28` |
| `)` | `\29` |
| `\` | `\5c` |
| NUL | `\00` |

The name `a*)(uid=*` becomes `(uid=a\2a\29\28uid=\2a)`. The directory then looks for a user with that exact name and finds nobody. The module reads the template once from left to right, so a placeholder inside a value stays text. `{username}` of `ldap.groupFilter` is not the typed text. It is the value of `ldap.idAttribute` in the found entry, with the typed name as fallback. The DN in `{dn}` is escaped in the same way. The text of the filter in your config is not changed. The search uses the scope `sub` and never follows aliases.

### Groups and roles

The module maps groups in three steps.

1. In the group search form, each found group gets a name. The name is the first value of `ldap.groupNameAttribute`, or the DN of the group when the attribute is empty. A name appears once.
2. With `ldap.allowedGroups`, the user must be in one of these groups. The module compares the name and the DN, and it ignores the letter case. Else the answer is `Access denied`.
3. The names go to `web-ui` as the field `groups` of the user. With `web.roles`, `web-ui` keeps in the session only the groups that give the role, with their full names. Without it, it keeps at most 20 groups and cuts each name to 100 characters.

The module `auth-ldap` has no roles. The roles come from `web.roles` of `web-ui`. A user is `admin` when one group name equals an entry of `web.roles.admin`. Else the user is `operator` when a name equals an entry of `web.roles.operator`. Else the user is `viewer`. The comparison is exact, so the letter case counts. Without the key `web.roles`, every logged-in user is `admin`. A viewer reads the page, an operator changes stories and an admin also uses the kill switch and the settings. In the AND form of `ldap.groupFilter` the user has no groups, so with `web.roles` set every user is a `viewer`. Use the group search form when you need `admin` or `operator`.

## Files and data

The module writes no file and uses no `dataDir`. The engine makes the folder `<workDir>/modules/ldap/` for each module, and the module does not use it. It reads two things:

| Item | Meaning |
|---|---|
| The file of `ldap.caFile` | Read once at the start. A new file needs a restart. |
| The variable of `ldap.bindPasswordEnv` | Read at each login and at each check. |

The module keeps this data in memory only. A restart clears it.

| Data | Meaning |
|---|---|
| Five limit tables | The failed logins of each source, each pair of user name and source, each user name, each pair of DN and source, and each DN. |
| A random key | It makes the short codes of user names for the log. It is new at each start. |

The log of `railhand serve` has the lines of the module. The file is `<workDir>/logs/railhand.log`, and each line has the field `module`. The engine hides secrets in it. See [Where are the logs](../../../core-engine/docs/guide/troubleshooting.md#where-are-the-logs).

| Line | Level | Fields |
|---|---|---|
| `ldap login` | info | `user` (a code), `groups` (how many) |
| `ldap login refused` | warn | `reason` (`bad-credentials`, `not-in-group`, `source-limit`, `locked` or `account-locked`), `user` (a code) |
| `ldap service account problem` | error | `reason` |
| `ldap directory problem` | warn | `error` (the error name), `message` |
| `ldap user filter is not unique` | warn | `user` (a code) |

The code of a user name is 12 hex characters of an HMAC with the random key. The log never holds the typed user name, a password or an address.

## Limits and safety

### Limits of failed logins

The module has limits for the source, for the typed user name and for the found entry. Each has its own table. A flood of one kind of key cannot remove the locks of the other tables. The numbers are fixed in the code and the block `ldap` has no key for them. Each window and each lock lasts 15 minutes.

| Table | Key | Failures for a lock | What it stops |
|---|---|---|---|
| Source | The address of the client. An IPv6 address counts by its first 64 bits. | 20, for all user names together | One password tried on many user names from one place. |
| Pair | The user name and the source. | 5 | Guessing the password of one user. |
| User name | The user name from all sources. | 50 | Guessing from many sources. |
| DN and source | The DN of the found entry and the source. | 5 | Guessing one password under several names of one entry. |
| DN | The DN of the found entry from all sources. | 50 | Guessing from many sources under several names. |

- A try counts as a failure from its start. It is taken back when the password was right or when the directory was down.
- A refused try is not counted, so it does not make a lock longer.
- A refusal by the source limit shows `Wrong user name or password` and makes no directory call.
- The directory can find one person by several names, for example `uid` and `mail`. The two DN tables count all these names together. The module knows the DN only after the search, so it checks them after the search and before the user bind.
- A refusal by a DN table shows `Wrong user name or password` and makes no user bind. A lock text would show that two names are one user. The try still counts for the typed name and the source, so the answers to a known and an unknown name are the same.
- A good login clears only the failures of its pairs (user name and source, DN and source). It cannot reset the source table.
- Each table keeps at most 10000 keys. The oldest key without a lock goes first.
- The key of a user name is the name after trim, NFKC and lower case, and a run of spaces counts as one space. So `Alice` and `alice` are one user, and `John  Smith` with two spaces is `John Smith`.
- A request without an address is not counted in the source table.

The address comes from `web-ui`. Behind a reverse proxy it is the address of the proxy, unless you list the proxy in `web.trustedProxies`. Then `web-ui` reads `X-Forwarded-For`. Without the list, all users share one source limit. A restart clears the tables.

### Time and size limits

| Limit | Value |
|---|---|
| Connect time and time of each call | `ldap.timeoutSeconds`, 10 seconds by default |
| Time limit of a search on the server | `ldap.timeoutSeconds` |
| Entries of a user search | 2 |
| Entries of a group search | 1000. More is a transient error. |
| User name | 256 characters |
| Password | 1024 characters |

### Safety rules

- Only `ldaps://` works. TLS 1.2 is the oldest version. The certificate and the host name are always checked. No key switches that off.
- `ldap.caFile` adds one CA. It does not replace the built-in list.
- The password of the user is only given to the bind call. It is never stored, logged or put in a message.
- A message never holds a password, a DN or a filter.
- The module never sends an empty password or an empty DN to a bind. Many servers treat such a bind as anonymous and accept it.
- Every value in a filter is escaped.
- The user is bound with the DN from the search, on its own connection. The identity of the service connection never changes.
- The service account needs read rights only. The module never writes to the directory.
- Each login opens two connections and closes both at the end. The module has no pool.
- The response time still differs a little, because an unknown user needs no second bind. Add a delay in front of the page when this matters.

### What is not checked here

The tests use a fake directory behind a small interface and a fake clock. No real LDAP server was used. Nobody has tested the module against Active Directory or OpenLDAP in this repository, so do the [manual check](../README.md#manual-check-a-person-with-a-real-directory) of the README. A person must also review the security files of the module before each merge.

## Next steps

- [Troubleshooting](troubleshooting.md)
- [Configuration](configuration.md)
- [Run modes](../../../core-engine/docs/guide/run-modes.md)
