# claude-code: troubleshooting

Use this page to check that the module `claude-code` can start `claude` and to find the cause of a common problem. For problems of the whole system, see the [troubleshooting page of the guide](../../../core-engine/docs/guide/troubleshooting.md).

## Check the module

The module runs its check when you run `railhand doctor` and when `railhand serve` starts. The command `run-once` does not run it. The check starts `claude --version` and, in the server modes, it looks at the variable of `claudeCode.authEnv`. It writes nothing and it never calls the Anthropic API, so it costs nothing. It starts the program without any environment variable of your shell. The `claude` 2.1.331 program starts with an empty environment, so this works.

1. Set the credential variable in your terminal. See [Configuration](configuration.md#environment-variables-and-secrets).
2. Run the check:

   ```bash
   railhand doctor
   ```

3. Find the line that starts with `claude-code:` under `Module checks`.

These are the results:

| Line | Meaning |
|---|---|
| `claude-code: ok (Claude Code 2.1.331 is ready)` | The program starts. The text shows its version. The module never warns about a version. |
| `claude-code: FAILED (cannot start the claude command "claude": Cannot start claude: not found on PATH. Install Claude Code or set claudeCode.command)` | The program is not on the `PATH`, or the path in `claudeCode.command` is wrong. |
| `claude-code: FAILED ("claude --version" failed with exit code 3)` | The program starts but ends with an error. The number is its exit code. |
| `claude-code: FAILED (the environment variable ANTHROPIC_API_KEY is empty or not set)` | A server mode is on, and the variable that `authEnv` names has no value. |
| `claude-code: FAILED (claudeCode.authEnv is required in mode service. Name the variable that holds ANTHROPIC_API_KEY or CLAUDE_CODE_OAUTH_TOKEN)` | A server mode is on, and the config has no `authEnv`. |

When two problems exist, the module joins the messages with a dot. When a check fails, `railhand doctor` ends with exit code 1. `railhand serve` does not start and ends with exit code 2.

With the core block `localModel`, `railhand doctor` also prints the line `Local model: ...` or `error: local model: ...`. The probe of the server is part of the core. The check of this module never calls the server. See [Run railhand with a local model](../../../core-engine/docs/guide/local-model.md#check-the-setup).

The check does not test the login. In `local` mode a missing login shows up only in the first run, as a login problem in the table below. This is how the code works. A check of the login would call the API and cost money.

## Common problems

The log of each run is the file `agent.log` in the run directory `<workDir>/stories/<KEY>/logs/agents/<unit id>/`. It holds every line of the program. The engine hides secrets in it. Read it first when a run fails.

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| Program not found | `Cannot start claude: not found on PATH` | Claude Code is not installed, or the `PATH` of this terminal does not have it. | Install Claude Code, or set `claudeCode.command` to its path. |
| Version call fails | `"claude --version" failed with exit code N` | The file exists but is not a working Claude Code program. | Run the same command by hand and read its output. |
| Variable name needed | `claudeCode.authEnv is required in mode github-actions` | The mode needs a credential, and the config has no `authEnv`. | Add `claudeCode.authEnv`. See [Configuration](configuration.md#claudecodeauthenv). |
| Variable empty | `the environment variable X is empty or not set` | The terminal that starts `railhand` has no value for the variable. | Export the variable in the same terminal or in the service. |
| Bad variable name | `claudeCode.authEnv: Must be an environment variable name such as ANTHROPIC_API_KEY` | The value is not a name. It may be the credential itself, or it has small letters. | Write the name, for example `ANTHROPIC_API_KEY`. Revoke a credential that you pasted. |
| Unknown key | `claudeCode.foo: unknown key claudeCode.foo` | The block is strict and has only `command`, `authEnv`, `extraArgs`, `allowedTools`, `authPatterns` and `transientPatterns`. | Remove the key or fix the spelling. |
| Unknown tool profile | `claudeCode.allowedTools.nope: unknown key claudeCode.allowedTools.nope` | `allowedTools` has only the keys `read-only`, `edit-build` and `web-research`. | Use one of these three names. |
| `--bare` refused | `claudeCode.extraArgs: The argument --bare is not allowed (D-11)` | `--bare` drops the login of Claude.ai, so the config refuses it. | Remove `--bare` from `claudeCode.extraArgs`. |
| Bad pattern | `claudeCode.authPatterns[0]: Must be a regular expression` | A pattern is not a valid regular expression, or it has more than 200 characters. | Fix the text of the pattern. Escape special marks such as `(` with a backslash. |
| Empty program | `claudeCode.command: Too small: expected string to have >=1 characters` | The value of `command` is an empty text. | Use `claude` or a path. |
| Credential does not arrive | The log has a login problem, but the variable is set in your terminal. | The agent gets only the variable that `authEnv` names. A name that starts with `RAILHAND_` never reaches it. `claude` does not read a name of your own. | Name the variable in `authEnv`, use a name such as `ANTHROPIC_API_KEY` and do not use the prefix `RAILHAND_`. |
| A variable or alias of your shell is missing | A command of the agent does not find a tool or a value that works in your terminal | The shell of the Bash tool does not get your shell startup files, on purpose. | Add the variable to the `env` of the repository profile, or its name to `agent.buildCredentials` when it is a secret. See [The shell of the Bash tool](how-it-works.md#the-shell-of-the-bash-tool). |
| Login problem | `Claude Code login or API key problem: <text>`, error kind `permanent` | The login is missing or expired. The key is wrong. The text has `Invalid API key`, `Please run /login` or `API Error: 401`. | In `local` mode, run `claude` and log in. In the server modes, create a new credential. A run on the local model does not use your login, so check the key in the variable of `localModel.apiKeyEnv`. The story is blocked until you resume it. |
| Wrong API key | `Claude Code login or API key problem: Invalid API key · Fix external API key`, error kind `permanent` | The variable that `authEnv` names holds a wrong key. The program ended with exit code 1 and the status 401. The cost is 0. | Create a new key and export it. |
| New login text | A login problem that has another text, and the run is `crashed` or `failed` | A new version of the program or a gateway prints a text that the module does not know. | Add a pattern to `claudeCode.authPatterns`, for example `["please sign in again"]`. |
| New busy text | A short problem of the service is `crashed` and not retried | The service prints a text without a status that the module does not know. | Add a pattern to `claudeCode.transientPatterns`. |
| Local server is stopped or restarts | `Claude Code API error: API Error: Connection refused ... (ECONNREFUSED)`, error kind `transient`, after about 3 minutes of retries of the CLI | The server of the local model is not running, it restarts, or it closed the connection. The text has no status, but the module knows these network texts. | Start the server again. The Team Lead waits and retries up to `teamLead.maxTransientRetries` times, and a retry is not a fix round. When the story is `BLOCKED`, run `railhand resume <key>`. `railhand` does not watch the server after the start. |
| API is busy | `Claude Code API error 529: <text>`, error kind `transient` | The API answered 429 or a 5xx status. | Wait. The Team Lead waits and retries up to `teamLead.maxTransientRetries` times. |
| Skills missing | `skills not loaded: <names>` | The `system/init` event does not list a skill of the run. The program must load skills from `--add-dir` folders. | Update Claude Code if the program does not load skills from `--add-dir`. The start refuses `--bare`, so it is not the cause. |
| Permission asked | Outcome `waiting-for-input` with `permission request for <tool>` | The stream has a permission request. Nobody can answer it in a run. | Read `agent.log`. Find out why the tool was needed. The Team Lead blocks the story. |
| Question asked | Outcome `waiting-for-input` with `the agent asked the user a question` | The agent used the tool `AskUserQuestion`. | Make the prompt clearer, or answer the story in the tracker. The Team Lead blocks the story. |
| Tool denied | Outcome `completed` with `tools denied by dontAsk: Bash` | The agent used a tool that the profile does not allow. The run may still end without a good `result.json`. | A `read-only` run cannot run commands. Check the prompt kind. A wrapper module can change the lists. |
| Turn limit | `crashed` with `claude exited with exit code 1, error_max_turns: Reached maximum number of turns (1)` | The run used `agent.maxTurns` turns. The number in the text is the limit. | Read the log. Raise `agent.maxTurns` only when the work is useful. |
| Budget limit | `crashed` with `claude exited with exit code 1, error_max_budget_usd: Reached maximum budget ($0.0001)` | The run reached `agent.maxCostUsd`. The number in the text is the limit. The cost is in the outcome. | Read the log. Raise `agent.maxCostUsd` only when the work is useful. |
| Other crash | `claude exited with exit code N: <last error line>` | The program ended with an error and without an error result. | Read the end of `agent.log`. |
| Error result | `crashed` or `failed` with `<subtype>: <text>` | The program sent an error `result` that is not an API or login error. | Read the subtype and the text in `agent.log`. |
| No result event | `claude ended without a result event` | The program ended with exit code 0 and sent no `result`. | Read `agent.log`. Run the program by hand. |
| No output | `no output for too long` or `No output line arrived for the stall time, so the run was stopped` | Nothing was written for `agent.stallMinutes` and no tool ran. | Raise `agent.stallMinutes` only when the task is slow by design. |
| Too long | `time limit reached` or `The run was longer than the time limit, so it was stopped` | The run took more than `agent.timeoutMinutes`. | Split the work or raise the limit. |
| Run stopped | `the run was stopped` | The engine ended the run. The engine sets the reason. | Read the log of the process and the story. |
| Missing result file | The engine reports `missing-result` | The agent ended without a `result.json` in the run directory. | Read `agent.log`. A `read-only` run may only write that one file. |
| Unknown effort | The start check names the key and the levels that the module knows | `agent.effort` or `roles.<id>.effort` is not one of `low`, `medium`, `high`, `xhigh` and `max`. | Use one of these values, or the word `default`. |
| Budget stops the story | The story is blocked and the reason names the budget | The cost of the story plus the limit of one run is over `limits.maxStoryCostUsd`. | Read the cost of the story. Raise the limit only after you check the log. |
| No local model target | `claude-code has a local model in its context, but the run has no local model target. The run is not started` | The block `localModel` is set, but the engine gave a run without a target. The module stops on purpose, so no cloud call happens. | Report it with the log. |
| Local server problem at the start | `Start problem: No local model server answers at ...` or `The model ... is not served at ...` | The probe of the core failed. This is not a fault of the module. | See the [troubleshooting section of the local model page](../../../core-engine/docs/guide/local-model.md#troubleshooting). |
| A local run is slow | `no output for too long` or `time limit reached` | A local model can need more time than a cloud model. | Raise `agent.stallMinutes` or `agent.timeoutMinutes`, see [Slow runs](../../../core-engine/docs/guide/local-model.md#slow-runs). |
| A cost in the log of a local run | `agent.log` shows a `costUSD` of about 0.2, and the outcome has `costUsd` 0 | `claude` writes a cost number of its own. The module reports 0 for a local run. | None. The number in the log is not a bill. |

The texts of the limits and of the wrong key above are the real output of Claude Code 2.1.331, recorded on 2026-12-12. Version 2.1.358 printed the same texts on 2026-12-31. Some facts are not checked. On 2026-12-15 Claude Code 2.1.346 was recorded with a stopped local server, a closed socket and an unknown host. It was also recorded with a local server that answered 429, 503, 504 or 529 (folder `test/fixtures/2.1.346/`). A real 429 or 5xx answer of the cloud API was not seen. That text comes from a hand-written file. An edit run with real tools in 2.1.331 or newer was not recorded. The program updates itself often, so a text can change. Use the pattern keys then.

## Next steps

- [Configuration](configuration.md)
- [How it works](how-it-works.md)
- [Troubleshooting of the whole system](../../../core-engine/docs/guide/troubleshooting.md)
