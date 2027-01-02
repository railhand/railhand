# web-ui: troubleshooting

Use this page to check that the module `web-ui` is ready and to find the cause of a common problem of the web page. For problems of the whole system, see the [troubleshooting page of the guide](../../../core-engine/docs/guide/troubleshooting.md).

## Check the module

The module runs its check when you run `railhand doctor` and when `railhand serve` starts. The command `run-once` does not start a page. The check reads the page files and says where the page will listen. It starts no server, opens no port and writes nothing.

1. Set the session secret in your terminal when you use one. See [Configuration](configuration.md#the-session-secret).
2. Run the check:

   ```bash
   railhand doctor
   ```

3. Find the line that starts with `web-ui:` under `Module checks`.

These are the results:

| Line | Meaning |
|---|---|
| `web-ui: ok (The web page will listen on 127.0.0.1:8787)` | The config is allowed and the page files exist. The text shows the address from `web.host` and `web.port`. |
| `web-ui: ok (The web block is not set, so no web page starts)` | The config has no `web` block. Add `web: {}` to turn the page on. |
| `web-ui: FAILED (A file of the web page is missing in the package folder static/)` | The install of the package is not complete. Install `railhand` again. |
| `web-ui: FAILED (The web page cannot start: web.host must be 127.0.0.1 in local mode, not "0.0.0.0")` | The config is not allowed in this mode. The text after the colon lists every problem. |
| `Start problem: web.auth is "ldap", but its plugin is not installed. Install the package @railhand/auth-ldap with railhand plugin add` | The login plugin is missing. This line is from the start checks of the engine, not from the module. |
| `Web page problem: web.auth is "ldap", but the config has no block "ldap", ...` | The plugin is installed, but its config block is missing. This line is from `doctor` of the engine. Add the block. |

When a check fails, `railhand doctor` ends with exit code 1, and `railhand serve` does not start. The check does not try the port and does not test a login. A busy port shows only when `serve` starts.

To see that a running page answers, call the health route. It needs no login. Use the address from the log line `The web page runs at ...`.

macOS and Linux:

```bash
curl http://127.0.0.1:8787/health
```

Windows (PowerShell, the command `curl.exe` comes with Windows 10 and newer):

```powershell
curl.exe http://127.0.0.1:8787/health
```

The answer is `{"status":"ok"}`. The commands were tested on macOS only.

## Common problems

The module writes its audit lines and its errors to the log of `serve`. Read them first when a button does not work. The default folder is `~/.railhand/work`, and the Windows form is `$HOME\.railhand\work`.

macOS and Linux:

```bash
grep '"module":"web-ui"' ~/.railhand/work/logs/railhand.log
```

Windows (PowerShell):

```powershell
Select-String '"module":"web-ui"' $HOME\.railhand\work\logs\railhand.log
```

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| No page starts | The log has no line `The web page runs at`. | The config has no `web` block. | Add `web: {}`. Run `railhand config show` and look for lines that start with `web.`. |
| Module missing | `The config has a web block, but the web-ui module is not installed` | The package `@railhand/web-ui` is not part of the install. | Install `railhand` again, or delete the `web` block. |
| Wrong host in `local` | `web.host must be 127.0.0.1 in local mode, not "..."` | `local` mode allows only `127.0.0.1`. The name `localhost` does not pass either. | Set `web.host: 127.0.0.1`. To listen on another address, use `service` mode with a login plugin. |
| No login in `service` | `web.auth "none" is allowed only in local mode: set web.auth to a login plugin` | The login `none` is only for `local` mode. | Set `web.auth` to `oidc` or `ldap` and install the plugin. |
| Address missing | `web.publicUrl is required in service mode` or `web.publicUrl must start with https:// in service mode` | The page must know its `https` address. | Set `web.publicUrl` to the address of your TLS proxy. |
| Secret missing | `web.sessionSecretEnv is required in service mode` or `The environment variable X is not set` | `service` mode needs a session secret. | Name a variable with `web.sessionSecretEnv` and set it. See [Configuration](configuration.md#the-session-secret). |
| Secret too short | `The session secret needs at least 32 characters` | The value is shorter than 32 characters. This also stops `local` mode when the variable is set. | Make a longer random text, for example with `openssl rand -base64 48`. |
| Plugin missing | `web.auth is "oidc", but its plugin is not installed` | The login plugin is not installed. | Run `railhand plugin add` for the package that the message names. |
| Port in use | `The web page cannot listen on 127.0.0.1:8787: listen EADDRINUSE` | Another program, or another `serve`, uses the port. In `serve` the log says `The web page did not start` and `serve` goes on without the page. | Change `web.port`, or use `0` to take a free port. |
| `forbidden` on every request | The answer is `{"error":"forbidden"}` and the page shows no data. | The `Host` header is not accepted. You used another name or address, such as the name of the machine. | In `local` mode use `http://127.0.0.1:<port>` or `http://localhost:<port>`. In `service` mode the proxy must pass the `Host` header of `web.publicUrl`. |
| A button says `forbidden` | A change fails and the audit line is `refused-post`. | The `Origin` header or the CSRF token is wrong. A proxy that changes `Origin` does this. | Reload the page. Let the proxy pass `Origin` unchanged. |
| A button says `You are not allowed to do this` | The audit line says `not allowed for the role of the user`. | The role is too low. A `viewer` only reads and an `operator` cannot use the kill switch. | Add the group of the user to `web.roles`. Check the role in the answer of `/api/status`. |
| Login does not work | The banner says `Your login does not work. Check that cookies are allowed and reload the page.` | The browser does not keep the cookie. In `service` mode the cookie is `Secure`, so it is lost when you use `http`. A new secret also ends old cookies. | Allow cookies. Open the page with the `https` address of `web.publicUrl`. |
| Login asked again after a restart | The page shows the login or a new session. | In `local` mode without `web.sessionSecretEnv` the key is random for each process. | Set `web.sessionSecretEnv`. |
| `Login expired` | A page with a link `Sign in again`. | The login did not start in this browser, or it took more than 10 minutes, or the login cookie is lost. | Choose `Sign in again`. Allow cookies. |
| `Login failed` | A page with 403, or the form shows `The login failed`. | The login plugin refused the user. The log has the line `login failed` with the provider and the reason. | Read the log line and the page of the login plugin. |
| The orchestrator does not answer | The red banner `The orchestrator does not answer since <time>`. | A call of the control API failed, so the answer was 502. The old data stays and is marked. | Read the log line `control api failed`. Check that `railhand serve` runs. |
| Request took too long | The answer is 503 `The request took too long`. | A call took more than 30 seconds. | Try again. Read the log of `serve`. |
| Input refused | `Enter a key, a URL or a story file`, or `A story file path is allowed only in local mode` | The input is empty, over 2000 characters, has a control character or is a path in `service` mode. | Give a key, an issue URL or a pull request URL. |
| Add issue refused | `No permission to edit PROJ-1234` and similar texts of the tracker | The control API or the tracker refused the issue. | Read the text. It comes from the tracker module. |
| Buttons are off | The bar says `Setup mode: no story is handled`. | `railhand serve --setup` runs. | Stop it and start `railhand serve`. |
| No tab "Settings" | The top bar has only Stories and Problems. | The role is not `admin`. With `auth: none`, any `web.roles` makes a `viewer`. | Remove `web.roles` in `local` mode, or add the group to `web.roles.admin`. |
| Empty "Settings" | `No settings sections are available.` | Settings sections come from selected modules, not from `web-ui`. | To see Jira workflow settings, replace `modules.tracker` with `atlassian`, add the block `atlassian` (`siteUrl`, `auth`) and restart `railhand serve`. Do not add a second `modules` block. The stories then come from Jira and not from your Markdown files. See [local-atlassian.yaml](../../../cli/examples/config/local-atlassian.yaml). |
| Save is off | `Save is not available: <reason>` | The engine says why, for example that Save works only in `local` mode, or that a variable sets a value of the block. | Use Generate and copy the YAML into the file yourself. |
| Save refused | `The file changed after you opened this section. Open the section again.` | The config file changed after you opened the section. | Choose "Open again" and make the change again. |
| Field not drawn | `This field type is not supported: <type>`, or the card `This section uses format <n>` | A module gives a view that this page version cannot draw. | Update `web-ui` and the module together. |
| No recent notifications | The list is empty or has no card. | `web-ui` is not in `modules.notifiers`, nothing was sent since the start, or (with a login method) the items name other people. | Add `web-ui` to `modules.notifiers`. With a login method the page shows only the items for your user ID or e-mail address and the items for nobody in particular. |
| No browser pop-up | The button "Allow notifications" is missing or nothing shows. | The browser has not allowed it, or the page is closed. Pop-ups come from "Needs my attention", not from the notifier. | Allow notifications for the address of the page, and keep the page open. |
| "My issues" is empty | The list has no story that you own, or it says `No tracker user was found for you`. | The control API found no tracker user for you. | In `service` mode, make sure that the e-mail of the login matches your tracker user. |
| Audit shows the proxy address | The field `remote` is the address of your proxy. | `web.trustedProxies` is not set. | List the IP addresses of your proxies in `web.trustedProxies`. |

## Next steps

- [Configuration](configuration.md)
- [How it works](how-it-works.md)
- [Troubleshooting of the whole system](../../../core-engine/docs/guide/troubleshooting.md)
