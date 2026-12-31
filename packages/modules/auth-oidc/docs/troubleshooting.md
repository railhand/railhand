# auth-oidc: troubleshooting

Use this page to check that the module `auth-oidc` can reach your identity provider and to find the cause of a common problem. For problems of the whole system, see the [troubleshooting page of the guide](../../../core-engine/docs/guide/troubleshooting.md).

## Check the module

The module runs its check when you run `railhand doctor` and when `railhand serve` starts. The check reads the discovery document and the keys of the provider. It writes nothing, sends no secret and does not start a login.

1. Set the variable of the client secret in your terminal. See [Configuration](configuration.md#environment-variables-and-secrets).
2. Run the check:

   ```bash
   railhand doctor
   ```

3. Find the line that starts with `oidc:` under `Module checks`.

These are the results:

| Line | Meaning |
|---|---|
| `oidc: ok (oidc: discovery and 1 signing key(s) read from https://login.yourcompany.example)` | The provider answers and publishes a usable key. The number is the count of usable keys. |
| `oidc: ok (oidc: not configured (no oidc block), the login method is not available)` | The plugin is installed, but the config has no block `oidc`. |
| `oidc: FAILED (oidc: The environment variable OIDC_CLIENT_SECRET (oidc.clientSecretEnv) is not set)` | The variable that `oidc.clientSecretEnv` names is empty or missing in this terminal. |
| `oidc: FAILED (oidc: The identity provider did not answer the discovery request)` | The issuer cannot be reached, or the address is wrong. The check can take up to 7 seconds more, because the engine retries. |
| `oidc: FAILED (oidc: The issuer in the discovery document does not match oidc.issuer)` | The `issuer` of the document is not exactly the text of `oidc.issuer`. A trailing slash counts. |
| `oidc: FAILED (oidc: oidc.issuer must be an https URL)` | The issuer uses `http` in `service` mode. |
| `oidc: FAILED (oidc: the provider publishes no usable signing key (RSA 2048 bit or more, or EC P-256))` | The key set has no key that the module accepts. |

The check can add a warning line under the `oidc:` line:

| Warning | Meaning |
|---|---|
| `oidc.redirectUrl should end with /login/callback, because the web page answers only that path` | The path of the redirect URL is wrong. The login would end at a page that does not exist. |
| `the provider does not list these scopes: <names>. A missing groups scope means no groups claim` | A scope of `oidc.scopes` is not in `scopes_supported` of the provider. |

The line `web-ui: ok (...)` has the warning `Login method oidc needs its plugin package`. The module `web-ui` always prints it when `web.auth` is `oidc`, also when the plugin works. You can ignore it.

When a check fails, `railhand doctor` ends with exit code 1. `railhand serve` does not start. It ends with exit code 2 and prints `Start problem: Module oidc: oidc: <message>`. The command `railhand serve --setup` only prints a warning and starts the web page.

The check does not test the value of the client secret, and it does not test the redirect URL at the provider. Both problems show up at the first login, as the messages in the table below.

## Common problems

A failed login shows a page with the title `Login failed` and one short message. The details are in the log of `railhand serve`. Look for the lines with `"module":"oidc"` or `"module":"web-ui"`. The log never has a token, a code or the secret.

### Install and config

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| Plugin already installed | `<plugins.dir>/railhand-auth-oidc already exists. Remove the folder first, then run plugin add again`, exit code 2 | The folder of the plugin exists. | Delete the folder `railhand-auth-oidc` in `plugins.dir`. Run `plugin add` again. |
| Registry call fails | `npm pack failed for @railhand/auth-oidc@0.1.0: <npm text>`, exit code 1 | `npm` cannot reach the registry, or the version does not exist. | Fix the network or the version. Or install from a tarball. See [Overview](overview.md#what-you-need). |
| Missing dependency | `<package> does not contain the runtime dependency <name> and has no npm-shrinkwrap.json. Nothing was installed`, exit code 2 | The package has a runtime dependency that it does not contain. This is the case for `auth-ldap` version `0.1.0`. | `auth-oidc` has no runtime dependency, so you do not get this message for it. Check the name of the package that you add. |
| Block not known | `[step 9] oidc: unknown key oidc` | The plugin is not installed in the `plugins.dir` of this config. | Run `railhand plugin add` and `railhand plugin list`. Check `plugins.dir`. |
| Variable not known | `[step 8] RAILHAND__OIDC__ISSUER: No config key matches this variable (none)` | The plugin is not installed, or the variable has a typo. | Install the plugin. Fix the name. |
| Plugin missing at start | `web.auth is "oidc", but its plugin is not installed. Install the package @railhand/auth-oidc with railhand plugin add` | `web.auth` is `oidc`, and no plugin gives that login method. | Install the plugin. |
| Wrong mode | `Module oidc does not support the mode github-actions (it supports service, local)` | The module works in `service` and `local` only. | Use one of these modes. |
| Secret name | `oidc.clientSecretEnv: Must be an environment variable name such as OIDC_CLIENT_SECRET, not the secret itself` | The value is not a name. It may be the secret, or it has small letters. | Write the name. Revoke a secret that you pasted. |
| Issuer address | `oidc.issuer: Must be an https URL (plain http only for 127.0.0.1 or localhost)` or `Must not have a query or a fragment` | The issuer or the redirect URL has the wrong form. | Use an `https` URL without `?` and `#`. |
| Scopes | `oidc.scopes: The scopes must include openid` | The list has no `openid`. | Add `openid`. |
| Missing key | `oidc.issuer: Invalid input: expected string, received undefined` | A required key is missing. | Add `oidc.issuer`, `oidc.clientId`, `oidc.clientSecretEnv` and `oidc.redirectUrl`. |
| Unknown key | `oidc.foo: unknown key oidc.foo` | The block is strict. | Remove the key or fix the spelling. |
| Groups from a variable | `oidc.groups: Invalid input: expected array, received string (env:RAILHAND__OIDC__GROUPS)` | A variable holds one group without brackets. | Write a YAML list, for example `[railhand-users]`. |
| Web page rules | `The web page cannot start: web.publicUrl is required in service mode, ...` | The module `web-ui` needs more keys in `service` mode. | See the [README of web-ui](../../web-ui/README.md). |
| No web page | `Web page problem: web.auth is "oidc", but the config has no block "oidc", ...` in `doctor`, or `The web page did not start` with `The login method "oidc" is not running. ...` in the log of `serve` | The config has no block `oidc`. `serve` goes on without the page. | Add the block `oidc`. |

### Start of the login

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| `/login` fails | The browser shows `{"error":"internal error"}` with status 500. The log has `request failed` and a reason. | `begin` failed. The secret variable is missing, or the provider did not answer, or the discovery document is wrong. | Read the reason in the log. Run `railhand doctor`. |
| Provider page shows an error | The page of your provider says the redirect URL or the client is not valid. | `oidc.redirectUrl` is not registered at the provider, or `oidc.clientId` is wrong. | Register the same redirect URL at the provider. Check the client ID. |
| Scope refused | The callback shows `The identity provider refused the login (invalid_scope)` | The provider does not know a scope, often `groups`. | Remove the scope from `oidc.scopes` and map the groups at the provider. |
| Person refused | The callback shows `The identity provider refused the login (access_denied)` | The person or the provider stopped the login. | Ask the provider admin. The code shows only the error code. |

### The callback

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| Cookie missing | The page `Login expired` says `The login did not start here or it took too long.` | The login cookie is gone, older than 10 minutes, or it belongs to another host name. | Open `/login` again. Use the same host name in the browser as in `oidc.redirectUrl`. |
| State differs | `The login state does not match. Start again.` | The person used an old tab or the back button. The cookie belongs to another login. | Close the other tabs. Open `/login` again. |
| Login too slow | `The login has expired. Start again.` or `The login data is not valid. Start again.` | The login took more than 10 minutes. Or the clock of the server moved back by more than 60 seconds during the login. | Sign in faster. Check the clock of the server. |
| Token request refused | `The identity provider refused the token request (HTTP 400)` or `(HTTP 401)` | The code is old or used twice, the redirect URL differs from the registered one, or the client secret is wrong. | Check the secret and the redirect URL. Start again. |
| No answer | `The identity provider did not answer the token request` | The network, a firewall or a timeout. | Check that the server can reach the token endpoint of the provider. |
| No ID token | `The identity provider gave an unexpected answer to the token request` | The answer has no `id_token`. | Check that the client uses OpenID Connect and that `openid` is in `oidc.scopes`. |
| Audience | `The token audience does not match this client` | `oidc.clientId` differs from the client ID in the token. | Copy the client ID again. |
| Authorized party | `The token authorized party does not match this client` or `... is missing` | The token has an `azp` claim of another client, or a list in `aud` without `azp`. | Use a client that gets its own tokens. Check the provider setup. |
| Issuer | `The token issuer does not match` | The `iss` of the token differs from `oidc.issuer`. | Copy `issuer` from the discovery document. |
| Clock | `The token has expired`, `The token is not valid yet` or `The token was issued in the future` | The clock of the server differs by more than 60 seconds. | Fix the clock of the server, for example with NTP. |
| Nonce | `The token nonce does not match` | The token was made for another login. | Start again at `/login`. |
| Algorithm | `The token algorithm is not allowed` | The provider signs with an algorithm other than `RS256` and `ES256`. | Change the signing algorithm of the client at the provider. |
| Signature | `The token signature is not valid` or `No signing key of the provider fits the token` | The key of the token is not in the key set, or the key type does not fit. The keys can also have changed twice in 30 seconds. | Wait and try again. Run `railhand doctor`. |
| No key ID | `The token has no kid and the provider has more than one signing key` | The module cannot choose a key. | Make the provider add `kid` to the header. |
| Not in a group | `Access denied` | The person is in none of the groups of `oidc.groups`, or the ID token has no `groups` claim. | Add the person to a group. Check the claim mapping of the provider. |

### After the login

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| Viewer only | The person can log in but cannot change anything. | `web.roles` is set, and no group of the person is in `roles.admin` or `roles.operator`. | Fix `web.roles` or the groups of the person. |
| Groups missing | `Access denied` for all, or the role is `viewer` for each person. | The claim has another name. The module reads only `groups`. Or the group names in the claim differ from the names in `web.roles`. The comparison is exact. | Map the claim to `groups` at the provider. Write the names in `web.roles` as the provider sends them. |
| Old groups | A group change has no effect. | The groups come from the ID token of the last login. | Log out and log in again. |
| Session ends at restart | The person must log in again after a restart in `local` mode. | Without `web.sessionSecretEnv`, the page makes a random key at each start. | Set `web.sessionSecretEnv`. |
| Logout without sign-out | After the logout, the next login needs no password. | The module logs out only from `railhand`. It does not end the session at the provider. | End the session at the provider. |

Some facts are not checked in this repository. The module is tested only with a fake provider on `127.0.0.1`. The exact error texts and the error pages of real providers, such as Okta, Keycloak or Microsoft Entra ID, are not verified. The cookie rule for another host name is the rule of the browser, and it was not tested in a browser here.

## Next steps

- [Configuration](configuration.md)
- [How it works](how-it-works.md)
- [Troubleshooting of the whole system](../../../core-engine/docs/guide/troubleshooting.md)
