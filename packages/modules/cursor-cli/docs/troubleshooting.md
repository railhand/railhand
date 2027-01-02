# cursor-cli: troubleshooting

Use this page to check that the module `cursor-cli` finds the Cursor CLI and to find the cause of a common problem. For problems of the whole system, see the [troubleshooting page of the guide](../../../core-engine/docs/guide/troubleshooting.md).

## Check the module

The module has a check that `railhand doctor` runs. It also runs when `railhand serve` starts. The check writes nothing and starts no model run, so it costs nothing. It runs `agent --version` only. It does not check your login. It starts the program without any environment variable of your shell. The `agent` 2026.12.10 program starts with an empty environment, so this works.

1. Run the doctor:

   ```bash
   railhand doctor
   ```

2. Find the line `cursor-cli:` under `Module checks:`. A good result looks like this:

   ```text
   Module checks:
     cursor-cli: ok (Cursor CLI 2026.12.10-878bda3 is ready (program agent). Log in with "agent login" if a run reports a login problem)
   ```

3. A program that cannot start gives a failure and the exit code 1. The text names the program from `cursorCli.command`:

   ```text
   Module checks:
     cursor-cli: FAILED (cannot start the Cursor CLI "no-such-agent": Cannot start no-such-agent: not found on PATH. Install the Cursor CLI (program "agent" or "cursor-agent") or set cursorCli.command)
   ```

4. A program that starts but ends `--version` with an error gives `FAILED ("agent --version" failed with exit code 2)`. The number is the exit code of the program.
5. Fix the cause and run the doctor again.

With the default command, the module tries `agent` and then `cursor-agent`. When both are missing, the message names `cursor-agent`, because that was the last try. When the check passes but a run reports a login problem, run `agent login`.

The doctor also prints problems of the mode and of the config. In a wrong mode it prints `Start problem: Module cursor-cli does not support the mode service (it supports local)`.

## Common problems

A message of a failed run is in the log `agent.log` of the run directory. See [Files and data](how-it-works.md#files-and-data) for the path.

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| The program is not found | `cursor-cli: FAILED (cannot start the Cursor CLI ...)` | Neither `agent` nor `cursor-agent` is on the `PATH` of the shell that runs `railhand`. | Install the Cursor CLI and open a new terminal. Or set `cursorCli.command` to an absolute path. |
| The other name is not tried | The check fails for a name that you set | A command in `cursorCli.command` has no fallback. | Set the name of the program that you have, or remove the key to get `agent` with the fallback. |
| The version check fails | `"agent --version" failed with exit code N` | The program starts but is broken. Run `agent --version` in the same terminal to see why. | Repair or update the Cursor CLI. |
| Login problem | An error of kind `permanent` with `Cursor CLI login problem: ...` | The login is missing or has expired. Words such as `Not logged in`, `Authentication required` or `agent login` in the output, or a status 401 or 403, give this error. | Run `agent login` in a terminal. Start the story again. |
| Wrong API key | `Cursor CLI login problem: ... The provided API key is invalid. Please check you have the right key, create a new one, or authenticate without it.`, error kind `permanent` | The CLI got a wrong API key. It ended with exit code 1, wrote nothing to stdout and wrote these two lines to stderr. The first line has color codes, which the module removes. | Use a right key, or log in with `agent login` and use no key. |
| Unknown model | `Cursor CLI model problem: Cannot use this model: <name>. Available models: ...`, error kind `permanent` | The model of `agent.model` or of a role is not known to the CLI. The CLI ended with exit code 1. | Use a name from the list in the message, or `auto`. Only a change of the config helps, so the engine does not retry. |
| A new login text | A login problem that has another text, and the run is `crashed` | A new CLI version or a wrapper prints a text that the module does not know. | Add a pattern to `cursorCli.authPatterns`, for example `["please sign in again"]`. |
| A new busy text | A short problem of the service is `crashed` and not retried | The service prints a text that the module does not know. | Add a pattern to `cursorCli.transientPatterns`. |
| Unknown option | The run is `crashed` with exit code 1 | The CLI refuses an unknown option, for example a wrong value in `cursorCli.extraArgs`. | Read the last lines in `agent.log`. Fix or remove the argument. |
| Service error | An error of kind `transient` with `Cursor CLI service error: ...` | The service answered with a status 429 or 5xx, or the text says rate limit, too many requests, overloaded, a timeout or a network problem such as `ECONNREFUSED` or `fetch failed`. A `--version` call that does not answer in time gives the same kind. | Wait. The engine retries by its rules. See the guide for `teamLead.maxTransientRetries`. |
| The run crashed | Outcome `crashed`, message `the Cursor CLI exited with exit code N: ...` | The CLI ended with an exit code other than 0 and no error result. The text is the last line of standard error. | Open `agent.log`. Run the same `agent` call by hand in a test repository only when you accept the cost. |
| The stream stopped early | Outcome `failed`, message `the Cursor CLI ended without a result event` | The CLI ended with exit code 0 but wrote no `result` event. | Open `agent.log`. A new CLI version can change the output. See the next row. |
| The output format changed | Outcome `failed` for every run, and `agent.log` has lines that are not like the fixtures | A new CLI version changed the event names or the fields. The module has no list of supported versions and the doctor never warns. | Compare `agent.log` with `test/fixtures/` of the module. Report the version of `agent --version`. |
| Error from the model | Outcome `failed`, message `error: <text>` or `<subtype>: <text>` | The CLI sent a `result` event with `is_error` and a text that is not a login or rate limit text. | Read the text in the message. Read `agent.log` for more. |
| No output for too long | Outcome `stalled`, message `no output for too long` | The CLI wrote nothing for `agent.stallMinutes` minutes and no tool ran. The default is 10. | Read `agent.log`. Raise `agent.stallMinutes` only when the task is slow and sound. |
| Time limit reached | Outcome `timeout`, message `time limit reached` | The run took more than `agent.timeoutMinutes` minutes. The default is 90. | Split the task, or raise `agent.timeoutMinutes`. A longer run can cost more. |
| The run was stopped | Outcome `failed`, message `the run was stopped` | The engine stopped the run, for example by the kill switch or a stop of `serve`. | Start the story again when you want it. |
| `maxCostUsd` or `maxTurns` has no effect | The run goes on after the limit | The CLI has no flag for these limits, so the module cannot pass them. | Use `agent.timeoutMinutes`. Watch your Cursor usage yourself. `limits.maxStoryCostUsd` is `NOT_VERIFIED`. |
| An effort is refused | At the start: `roles.<id>.effort sets the effort "high", but the agent module does not support effort. Remove it or use the word default` | The module has no effort levels, because Cursor puts the effort into the model name. | Remove `effort` from the role. Put the effort into `roles.<id>.model`. See [Configuration](configuration.md#all-keys). |
| A read-only run changed files | `A read-only run changed files. They were restored.` | `--force` allows all tools, so the CLI changed a file in a run that must not. The engine reverted it. | Read `agent.log`. The run failed on purpose. Change the prompt or the task. |
| A read-only run does not start | `The checkout has uncommitted changes, so a read-only run cannot start: <path>` | The checkout has changes. The guard would have to revert work of the story. | Commit or remove the changes in that folder. |
| A review request is refused | `The checkout of the review request has hooks in <file>, ...`, error kind `permanent` | The checkout of the pull request has a hook file. The CLI would run the hooks as shell commands. | Set `modules.agent` to `pi` or `claude-code` and run `railhand resume <key>`, or review by hand. The exact rule is in [Review requests and hooks](../README.md#review-requests-and-hooks). |
| The mode is wrong | `Module cursor-cli does not support the mode service (it supports local)` | The module works in `local` mode only. | Use `mode: local`. |
| The config is wrong | `[step 9] cursorCli.foo: unknown key cursorCli.foo` | The block `cursorCli` has a key that does not exist. It has `command`, `extraArgs`, `authPatterns` and `transientPatterns`. | Remove the key. See [Configuration](configuration.md). |
| A bad pattern | `cursorCli.authPatterns[0]: Must be a regular expression` | A pattern is not a valid regular expression, or it has more than 200 characters. | Fix the text. Escape a special mark such as `(` with a backslash. |
| A variable has no effect | `No config key matches this variable` | The name has a wrong spelling. | Use `RAILHAND__CURSOR_CLI__COMMAND`. See [Configuration](configuration.md#environment-variables-and-secrets). |
| A variable or alias of your shell is missing | A command of the agent does not find a tool or a value that works in your terminal | The commands of the agent do not get your shell startup files, on purpose (AC-1303.6). | Add the variable to the `env` of the repository profile, or its name to `agent.buildCredentials` when it is a secret. |
| The doctor warns about the stored login | `warning: The runs use your stored login of Cursor, so they also load ...` | The home folder of the CLI stays with a stored login, so your rules, skills, hooks, plugins and MCP servers load (AC-1303.23). | Set `cursorCli.authEnv` to a variable with a Cursor API key. Or remove what a run must not use from your Cursor settings. |
| The API key is missing | `cursorCli.authEnv names <name>, but this variable is empty or not set` | The variable is not exported in the shell that runs `railhand`. | Export the variable, or remove `cursorCli.authEnv`. |

The texts of the wrong key and the wrong model are the real stderr of the CLI 2026.12.10, recorded on 2026-12-12. A real 429 or 5xx answer was not seen, so a rate limit text comes from a hand-written file. The CLI updates itself often, so a text can change. Use the pattern keys then.

If a problem is not in the table, read the log of the process and the run log. The guide lists their paths in [Where are the logs](../../../core-engine/docs/guide/troubleshooting.md#where-are-the-logs).

## Next steps

- [How the module works](how-it-works.md)
- [Troubleshooting in the guide](../../../core-engine/docs/guide/troubleshooting.md)
