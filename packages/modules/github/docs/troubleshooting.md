# github: troubleshooting

Use this page to check that the module `github` can log in and to find the cause of a common problem. For problems of the whole system, see the [troubleshooting page of the guide](../../../core-engine/docs/guide/troubleshooting.md).

## Check the module

The module runs a check when you run `railhand doctor` and when `railhand serve` starts. The command `run-once` does not run it. The check only reads. It writes nothing to GitHub.

1. Set the login variables in your terminal. See [Configuration](configuration.md#environment-variables-and-secrets).
2. Run the check:

   ```bash
   railhand doctor
   ```

3. Find the line that starts with `github:` under `Module checks`.

For each host, the module calls `GET /user` with a token or `GET /app` with the App login. Then it prints one message. These are the results:

| Line | Meaning |
|---|---|
| `github: ok (public: authenticated as jdoe on github.com)` | The login works. The message has the host ID, the login and the web host. |
| `github: ok (public: authenticated as jdoe on github.com. enterprise: authenticated as jdoe on github.yourcompany.example)` | The module has two hosts. The messages are joined with a dot. |
| `github: ok (No GitHub code host is configured.)` | No entry of `codeHosts` has the type `github`. |
| `github: ok (app: authenticated as yourcompany-railhand on github.com)` | An App login works. The name is the slug of the App. |
| `github: FAILED (HTTP 401 from https://api.github.com/user)` | GitHub refused the login. |
| `github: FAILED (The environment variable RAILHAND_GITHUB_TOKEN is not set or empty.)` | The variable that the config names has no value. |

When a check fails, `railhand doctor` ends with exit code 1, and `railhand serve` does not start. The check stops at the first host that fails.

With a token, `github: ok` is printed after `GET /user` succeeds. A `401` means GitHub rejected the token. Check that the token is new, belongs to the site of `apiUrl`, is copied without quotes or whitespace, and is set in the same terminal as `railhand`.

Two failures have different messages. A missing variable prints `The environment variable X is not set or empty.` A rejected token prints `HTTP 401 from https://api.github.com/user`.

The `doctor` command does not prove write access to the target repository. Check that the token has access to the repository. See [Credentials of the github module](../README.md#credentials) for fine-grained token permissions.

## Common problems

The text of an HTTP error has the status and the URL without its query. It never has the token. GitHub also sends a reason in its answer, but the module does not show it. Open the URL with a tool such as `curl` and your own token when you need the reason.

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| Variable not set | `The environment variable X is not set or empty.` | The variable that `codeHosts.auth.tokenEnv` or an App key names is not in the terminal that starts `railhand`. | Export the variable in the same terminal. See [Configuration](configuration.md#environment-variables-and-secrets). |
| Bad token | `HTTP 401 from https://api.github.com/user` | The token is wrong, expired or revoked. A token for another site also gives 401. | Create a new token for the site of `apiUrl` and set the variable again. Then restart `railhand serve`, because a running process does not see the new value. Check that the token is new, belongs to the site of `apiUrl`, is copied without quotes or whitespace and is set in the same terminal as `railhand`. See [Credentials](../README.md#credentials) for fine-grained token permissions. |
| Single sign-on | `HTTP 403` or `HTTP 404` on a repository of an organization | The organization uses single sign-on and the token is not authorized. | Authorize the token for the organization in the settings of the token. |
| Missing scope or permission | `HTTP 403 from .../repos/...` or `HTTP 404 from .../repos/...` | The token has no right for this call. GitHub answers 404 for a private repository that the token cannot see. | Add the missing permission. See the table of rights in [Overview](overview.md#what-you-need). |
| Checks of a private repository | `HTTP 403` or `HTTP 404` from `.../check-runs` | A fine-grained token has no `Checks` permission. | Use a GitHub App or a classic token with the scope `repo`. |
| Branch protection hidden | Log line `Cannot read the branch protection (admin rights are needed). Required checks may be incomplete.` | The token has no Administration (read) right. | Add the right, or accept that the required checks come only from the rules of the branch. |
| Branch rules hidden | Log line `Cannot read the branch rules. Required checks may be incomplete.` | The token cannot read rulesets, or the repository plan has none. | Add the right, or accept the missing required checks. |
| Rate limit | `HTTP 403 from ...` or `HTTP 429 from ...` with the error kind `transient` | The hourly quota of GitHub is used. | Wait. The Team Lead waits for the reset time that GitHub sends. Keep fewer stories in review at the same time. |
| Secondary rate limit | `GitHub refused the request because of a secondary rate limit.` | Too many requests in a short time, while the module reads the branch protection or the rules. | Wait. The Team Lead tries again. Keep fewer stories in review at the same time. |
| Wrong `apiUrl` form | `its config is not valid: codeHosts.0.apiUrl: Use https://api.github.com or https://<host>/api/v3. Plain http is accepted only for 127.0.0.1, localhost and [::1]` | The URL is not one of the three forms that the module knows, or it uses `http` for a host that is not on your computer. | Use `https://api.github.com`, `https://<host>/api/v3` or `https://api.<name>.ghe.com`. A server on another computer needs `https`. |
| Wrong host in `apiUrl` | `HTTP call to ... failed` with a network reason, or `The answer of ... is not valid JSON` | The host does not exist, a proxy blocks it, or a web page answers instead of the API. | Open the API URL in a browser or with `curl`. Fix the host or the proxy settings. |
| Link to another host | `The page link points to another host and was not followed.` | A server answered a list with a link to a different host. | Check `apiUrl` and the proxy settings of your server. |
| Not valid auth block | `use tokenEnv or appIdEnv with privateKeyEnv, not both` or `needs tokenEnv, or appIdEnv together with privateKeyEnv` | The block `codeHosts.auth` has the wrong mix of keys. | Use `tokenEnv` alone, or `appIdEnv` with `privateKeyEnv`. |
| A secret in the config | `value must be a variable name` | The config has a token text and not the name of a variable. | Put the name of the variable in the config. Revoke the token that you pasted. |
| Bad App key | `The variable X does not hold a valid RSA private key in PEM format.` | The variable is empty, cut or not a PEM key. | Copy the whole key file, with the `BEGIN` and `END` lines. |
| App login fails | `HTTP 401 from https://api.github.com/app` | The App ID does not match the key, or the clock of your computer is wrong by more than a minute. | Check the App ID and the key. Set the clock of your computer right. |
| App not installed | `HTTP 404 from .../users/yourcompany/installation` | The App is not installed on the first name in `orgs`. The module asks for an organization first and for a user account second. | Install the App there, or set `codeHosts.auth.installationId`. |
| Several installations | `The App has no installation or several. Set auth.installationId or list the org in orgs.` | The entry has no `orgs` and no `installationId`, and the App has more than one installation. | Set `codeHosts.auth.installationId`, or write the organization in `codeHosts.orgs`. |
| Bad installation answer | `GitHub gave an installation answer without a valid id.` or `GitHub gave no installation token or no expiry time.` | The server answered in an unexpected form. | Check `apiUrl`. For Enterprise Server, check the version and the proxy. |
| Copilot review does not start | Log line `GitHub refused the REST request of the bot review. Trying GraphQL.` | GitHub refused the first request. | Set `codeHosts.botReviewer` to `copilot`, and turn on Copilot code review for the repository. |
| Review has no inline comments | Log line `GitHub answered 422 for the inline comments. Sending them in the review body.` | A line of a comment is not in the diff. | No fix needed. The module sent the comments inside the review text. |
| URL of an owner is refused | `it is not a repository of a configured code host`, `The URL is not a pull request of a known code host and it has no issue key` or `A pr-fix story needs the URL of a pull request that a configured code host accepts.` | The entry has names in `orgs`, and the owner in the URL is not one of them. A plain link in a story to such a repository gives no message. | Add the owner to `codeHosts.orgs`, or add an entry for it. See [Owners and URLs](configuration.md#owners-and-urls). |
| Code search finds nothing | Log line `searchCode needs codeHosts[].orgs. No search was made.` | The entry has no `orgs`. | Write the organizations in `codeHosts.orgs`. |
| GraphQL error | `GitHub GraphQL error: <reason>` | GitHub refused a GraphQL call, for example a thread that the token cannot resolve. | Read the reason in the message and add the right that it names. |
| Pull request not found | `Pull request N was not found.` | The number is wrong, or the token cannot see the repository. | Check the number and the rights of the token. |
| Pull request is still a draft | The pull request stays a draft. | This is by design. The module opens drafts and never marks them ready. | Mark the pull request ready yourself, after your review. |

## Next steps

- [Configuration](configuration.md)
- [How it works](how-it-works.md)
- [Troubleshooting of the whole system](../../../core-engine/docs/guide/troubleshooting.md)
