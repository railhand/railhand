# auth-oidc: how it works

Use this page to learn how the module `auth-oidc` runs a login and checks the answer of the provider. It also shows what the module stores and which limits it keeps.

## Main flow

The module `web-ui` owns the routes, the cookies and the session. The module `auth-oidc` answers only two calls of the port `AuthProvider`: `begin` and `complete`. A third function, `check`, is for `railhand doctor`. This is the path of one login.

Figure: the steps of one login, from the first request of the browser to the session.

```mermaid
flowchart TB
  subgraph S1["1. Start Login (GET /login)"]
    direction LR
    REQ["Browser opens<br/>GET /login"]:::person --> BEGIN["auth-oidc begin()<br/>discovery cache + 32B<br/>state, nonce, PKCE S256"]:::module
    BEGIN --> COOKIE["web-ui saves aio_login<br/>signed 10m cookie,<br/>302 to IdP"]:::module
  end

  subgraph S2["2. Sign In at Identity Provider"]
    direction LR
    SIGNIN["Person signs in at IdP<br/>company SSO + MFA"]:::external --> CB["IdP redirects browser<br/>/login/callback?code&state"]:::external
  end

  subgraph S3["3. Verify and Issue Session (complete)"]
    direction LR
    PRE["Check cookie + state<br/>constant-time, 10m TTL"]:::module -->|valid| EXCH["POST token endpoint<br/>code + PKCE verifier<br/>+ client secret"]:::module
    EXCH --> JWT["Verify ID token + groups<br/>RS256/ES256 JWKS, claims,<br/>nonce, oidc.groups"]:::module
    JWT -->|allowed| SESS(["Set aio_session cookie<br/>HttpOnly, SameSite=Strict"]):::done
    PRE -->|invalid| FAIL["Login failed page<br/>fixed error message"]:::blocked
    JWT -->|bad token or denied| FAIL
  end

  S1 -->|302 redirect| S2
  S2 -->|callback to web-ui| S3

  style S1 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S2 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S3 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: green is the module or `web-ui`, purple is a person, gray is the identity provider, teal is a good result and red is a stop.

The module never decides what a person may do after the login. The key `web.roles` of `web-ui` does that. The module has no retry of its own and no state between two logins, except two caches.

## Functions

### Start

At start, the module makes one adapter when the config has the block `oidc`. Without the block it makes none. The start makes no network call and does not read the secret. The first read of the discovery document happens at the first login or when a check runs.

### begin

`begin` starts a login. It does these things:

1. It reads the discovery document of the issuer. It uses the cached copy when the copy is younger than one hour.
2. It reads the client secret from the variable of `oidc.clientSecretEnv`. A missing variable stops the login now, so the error shows at `/login` and not at the callback.
3. It makes three random values of 32 bytes each: `state`, `nonce` and the code verifier.
4. It builds the address of the authorization endpoint with these parameters: `response_type=code`, `client_id`, `redirect_uri`, `scope` (the scopes joined with a space), `state`, `nonce`, `code_challenge` and `code_challenge_method=S256`.
5. It returns a redirect step. The step holds the address and the saved data: `state`, `nonce`, `codeVerifier` and the time `createdAt`.

The module keeps none of these values. The web page keeps them in a signed cookie of the browser for 10 minutes and gives them back to `complete`.

### complete

`complete` finishes the login. It makes the checks below in this order. The first check that fails stops the login with a short fixed message.

| Step | Check | Message when it fails |
|---|---|---|
| 1 | The saved data has all four values. | `The login did not start here. Start again.` |
| 2 | The time is not in the future by more than 60 seconds, and the data is not older than 10 minutes. | `The login data is not valid. Start again.` or `The login has expired. Start again.` |
| 3 | The `state` of the query equals the saved `state` (compared in constant time). | `The login state does not match. Start again.` |
| 4 | The query has no `error`. | `The identity provider refused the login (<code>)` |
| 5 | The query has a `code` of at most 2048 characters. | `The identity provider sent no code` |
| 6 | The token request works and the answer has an `id_token`. | A message that names the token request. |
| 7 | The ID token passes the checks of the next section. | A message such as `The token audience does not match this client`. |
| 8 | When `oidc.groups` is not empty, the person is in at least one of them. | `Access denied` |

In step 4, the module keeps only the letters `a` to `z` and `_` of the code, up to 40 characters. So text that the provider controls never reaches the page. The text `error_description` is never shown.

The token request is a POST with the form fields `grant_type=authorization_code`, `code`, `redirect_uri`, `client_id` and `code_verifier`. The client secret goes in the header `Authorization` (HTTP Basic). It goes in the field `client_secret` only when the provider lists `client_secret_post` and not `client_secret_basic`.

### Checks of the ID token

The module checks the token in a fixed order. It reads no claim before the signature is good.

1. The size is at most 32768 characters. The token has three parts with only the characters of base64url.
2. The header has `alg` equal to `RS256` or `ES256`. Every other value is refused, including `none` and every `HS*` value. A header with `crit` is refused.
3. The module picks the signing keys of the provider that fit the algorithm and the `kid`. A token with no `kid` is accepted only when exactly one key fits.
4. The signature is checked with `node:crypto`. The module has no JWT library.
5. Only then does it read the claims: `iss` equals `oidc.issuer`, `aud` has `oidc.clientId`, `azp` is checked, and `exp`, `nbf` and `iat` fit the clock with a skew of 60 seconds.
6. The `nonce` equals the saved `nonce` and the `sub` is a text of 1 to 255 characters.

The `aud` claim may be a text or a list. A list with more than one entry needs an `azp` claim that equals the client ID. An `azp` claim must always equal the client ID.

### The user and the groups

After the checks, the module builds the user for `web-ui`:

| Field | Value |
|---|---|
| `id` | The claim `sub`. |
| `name` | The claim `name`. If it is missing, `preferred_username`. If that is missing, the verified e-mail. At last, `sub`. Cut at 200 characters. |
| `email` | The claim `email`, only when `email_verified` is missing or is the boolean `true`. The text `"true"` counts as not verified. |
| `groups` | The claim `groups`, as a list of texts or as one text. Any other form gives no groups. |

The tracker module maps the e-mail to its own user, so an unverified address must not pass. The module `web-ui` then maps the groups to a role with `web.roles`. A person in a group of `roles.admin` is an admin. A person in a group of `roles.operator` is an operator. Everyone else is a viewer. Without `web.roles`, every person is an admin.

### Discovery and keys

The module reads two documents and caches both for one hour.

- The discovery document at `<issuer>/.well-known/openid-configuration`. Its `issuer` must equal `oidc.issuer` exactly. The three endpoints must be `https` URLs. When the document lists them, it must support the response type `code`, the method `S256` and one of the algorithms `RS256` and `ES256`. The module uses `client_secret_basic` unless the provider lists only `client_secret_post`. A provider with neither is refused.
- The key set at `jwks_uri`. A key counts only when its type fits (`RSA` for `RS256`, `EC` for `ES256`) and `use` is `sig` or missing. A key also needs `alg` missing or equal, and `key_ops` missing or with `verify`. An RSA key must have 2048 bits or more. An EC key must use the curve P-256. The set may hold at most 100 keys.

A token with an unknown `kid` makes the module load the keys once more, so a key rotation works without a restart. The module does this at most once in 30 seconds. The limit stops a flood of forged tokens from becoming a flood of requests to your provider.

### check

`check` is the function behind `railhand doctor`, and `railhand serve` runs it at start. It makes the same reads as a login and changes nothing. See [Troubleshooting](troubleshooting.md#check-the-module) for the lines it prints. It does these things:

1. It looks at the variable of `oidc.clientSecretEnv`.
2. It reads and checks the discovery document.
3. It loads the key set and counts the usable keys. With no usable key, the check fails.
4. It adds warnings when the path of `oidc.redirectUrl` is not `/login/callback` or when the provider does not list a scope of `oidc.scopes`.

Without the block `oidc`, the check passes with the note that the login method is not available.

### Session and logout

The session belongs to `web-ui`. After a good login it sets the cookie `aio_session`, which holds the user, a session ID and the end time. In `service` mode the name is `__Host-aio_session` and the cookie has the flag `Secure`. The cookie is `HttpOnly` and `SameSite=Strict`, and it lasts `web.sessionHours` (12 by default).

The logout is `POST /logout` of `web-ui`. It needs the CSRF token of the session and the own `Origin`. It puts the session ID on a list in the memory of the server and removes the cookie. It makes no call to the identity provider. So the person stays logged in at the provider, and a new login may need no password.

The module takes no tokens for later use. There is no refresh token and no call to the userinfo endpoint. A change of the groups at the provider reaches `railhand` only at the next login.

## Files and data

The module writes no file and does not use its `dataDir`. It keeps these things in memory, and a restart clears all of them:

- The checked discovery document, for one hour.
- The usable keys of the provider, for one hour.
- A pending read of each of the two, so two logins at the same time make one request.

The data of a login in progress is not in the module. It is in the cookie `aio_login` of the browser (`__Host-aio_login` in `service` mode). The cookie holds `state`, `nonce`, the code verifier and the start time. `web-ui` signs it but does not encrypt it. It is `HttpOnly` and `SameSite=Lax`, because the provider sends the browser back from another site. It lives for 10 minutes and the page removes it after the callback.

The ID token and the client secret are never stored. The session cookie holds the user. With `web.roles` it holds only the groups that give the role. Without it, it holds at most 20 groups of 100 characters each. When the cookie would be too big, `web-ui` drops the groups.

The module writes these log lines through the logger of the engine. The engine hides secrets in them.

| Line | Fields |
|---|---|
| `oidc: <what> failed` | The reason, cut at 200 characters, and the HTTP status. |
| `oidc: the ID token was refused` | The reason, for example `The token has expired`. |
| `oidc: access denied, the user is in no allowed group` | The `sub` of the person. |

A line never holds a token, a code, a code verifier or the client secret.

## Limits and safety

### Time limits

| What | Limit |
|---|---|
| From `begin` to the callback | 10 minutes. The login cookie has the same limit. |
| Clock skew for `exp`, `nbf` and `iat` | 60 seconds. |
| Discovery document and keys | One hour in the cache. |
| Reload of the keys for an unknown `kid` | At most once in 30 seconds. |
| One call to the provider | 30 seconds. |
| Retry of a transient error | Up to 3 times, after 1, 2 and 4 seconds. |
| Session | `web.sessionHours`, 12 hours by default. |

The module never sets its own retry. The `ctx.http` of the engine does it. It retries network errors, timeouts, HTTP 408, 429 and 5xx up to 3 times, also the POST to the token endpoint. It does not retry the errors 400, 401, 403 and 404. The browser waits while a call is retried, and the waits alone add up to 7 seconds.

### Safety rules

- The flow always uses PKCE with `S256`, a `state` and a `nonce`. There is no setting to turn them off.
- The compare of `state`, `nonce`, issuer and audience is constant time.
- Only `RS256` and `ES256` are allowed. The signature is checked before any claim is read.
- An `https` issuer is required in `service` mode. The module sends no request to a plain `http` issuer there.
- The module does not follow redirects of the provider. A redirect is an error.
- A failed login always gives a short fixed message of type `permanent`. The text of the provider answer is never shown.
- The client secret goes only to the token endpoint. The engine registers it for masking when the module reads it.
- With `oidc.groups` empty, every person who can log in at the provider may enter. List the groups for a real service.

### What the module does not do

- It does not call the userinfo endpoint and does not use refresh tokens.
- It does not log the person out at the provider.
- It does not use `max_age` and does not check `at_hash`.
- It does not accept encrypted ID tokens (JWE).
- It does not log in with a private key. It needs a client secret.

## Next steps

- [Troubleshooting](troubleshooting.md)
- [Configuration](configuration.md)
- [The ports of core-api](../../../core-api/docs/ports.md)
