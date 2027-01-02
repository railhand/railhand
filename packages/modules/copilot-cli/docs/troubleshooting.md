# copilot-cli: troubleshooting

Use this page to check that the module `copilot-cli` can start the Copilot program and to find the cause of a common problem. For problems of the whole system, see the [troubleshooting page of the guide](../../../core-engine/docs/guide/troubleshooting.md).

## Check the module

The module runs a check when you run `railhand doctor` and when `railhand serve` starts. The check starts `copilot --version`. It writes nothing and does not call the network. It does not test your login. A missing login shows at the first real run.

1. Run the check:

   ```bash
   railhand doctor
   ```

2. Find the line that starts with `copilot-cli:` under `Module checks`.

These are the results:

| Line | Meaning |
|---|---|
| `copilot-cli: ok (Copilot CLI 1.1.3 is ready)` | The program started and printed a version. The number in the message is the version of your program. |
| `copilot-cli: ok (Copilot CLI <text> is ready)` | The output of `--version` had no number like `1.2.3`, so the module prints the whole output text. |
| `copilot-cli: FAILED (cannot start the copilot command "copilot": Cannot start copilot: not found on PATH. Install the GitHub Copilot CLI or set copilotCli.command)` | The program is not on `PATH`, or the path in `copilotCli.command` is wrong. |
| `copilot-cli: FAILED ("copilot --version" failed with exit code 1)` | The program started, but the version call failed. The number is the exit code. |

The check prints a warning for each flag that the CLI does not know. It has no list of supported versions, because the CLI changes often, and it never warns about a version. When a check fails, `railhand doctor` ends with exit code 1, and `railhand serve` does not start.

The check starts the program without any environment variable of your shell. The `copilot` 1.0.122 program starts with an empty environment, so the check works. A wrapper script that needs `node` from your `PATH` may still fail with a code such as 127, although `copilot --version` works in your terminal.

To test the program yourself, run this in the terminal that starts `railhand`:

```bash
copilot --version
```

## Common problems

The `agent.log` file of a run holds the full output of the program. It is in the run folder `<story or part folder>/logs/agents/<unit id>/`. Read it first for any run problem. The CLI writes the cost to the file `copilot-usage.json` in the same folder. The module reads this file and then removes it. When the cost is missing or partial, the log has one line with the text "AI credits".

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| Program not found | `Cannot start copilot: not found on PATH` | The CLI is not installed, or `PATH` of the terminal has no folder for it. | Install the Copilot CLI, or set `copilotCli.command` to its full path. |
| Version call fails | `"copilot --version" failed with exit code N` | The program starts and ends with an error. | Run `copilot --version` yourself and read the error. |
| Wrong run mode | `Module copilot-cli does not support the mode github-actions (it supports local)` | The module works in `local` mode only. | Set `mode: local`, or use `claude-code` for the other modes. |
| Unknown key | `copilotCli.authEnv: unknown key copilotCli.authEnv` | The block `copilotCli` has only `command`, `extraArgs`, `toolFlags`, `authPatterns` and `transientPatterns`. The module has no key for a secret. | Delete the key. Log in with `copilot login`. |
| Unknown tool profile | `copilotCli.toolFlags.nope: unknown key copilotCli.toolFlags.nope` | `toolFlags` has only the keys `read-only`, `edit-build` and `web-research`. | Use one of these three names. |
| Bad pattern | `copilotCli.authPatterns[0]: Must be a regular expression` | A pattern is not a valid regular expression, or it has more than 200 characters. | Fix the text of the pattern. Escape a special mark such as `(` with a backslash. |
| Empty command | `copilotCli.command: Too small: expected string to have >=1 characters` | The key is an empty text. | Write a program name or a full path, or delete the key. |
| `extraArgs` is not a list | `copilotCli.extraArgs: Invalid input: expected array, received string` | The key or the variable `RAILHAND__COPILOT_CLI__EXTRA_ARGS` holds a text and not a YAML list. | Write a list, for example `["--flag", "value"]`. |
| Unknown effort | `agent.effort has the effort "x", which the agent module does not know. It knows: none, minimal, ...` | The effort is not one of the seven levels. The same message exists for `roles.<id>.effort`. | Use `none`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`, or the word `default`. |
| Effort refused | The CLI ends with exit code 1, and `agent.log` names the value. | The CLI refuses an effort that is not one of the seven levels. The start check of the engine stops this earlier. The CLI may also refuse a level that the chosen model does not accept. This page did not check that. | Change the effort of the role or `agent.effort`. |
| Model not available | `Copilot model problem: ... Model "gpt-5-mini" is not available.`, error kind `permanent` | The model of `agent.model` or of a role is not available for your account. The CLI ended with exit code 1 and the event `session.error`. | Use a model that your account can use, or `auto`, which lets the CLI choose. Only a change of the config helps, so the engine does not retry. |
| Login problem | `Copilot login problem: ...`, error kind `permanent` | You are not logged in, the login ended, or the CLI answered 401 or 403. | Run `copilot login`. Then resume the story. The Team Lead blocks the story at once for this kind. |
| Login in another folder | `Copilot login problem`, although `copilot` works in your terminal | Your terminal uses `COPILOT_HOME`, and the run reads `~/.copilot`. | Name `COPILOT_HOME` in `agent.buildCredentials`. |
| Access denied by policy | `Copilot login problem: Error: Access denied by policy settings`, error kind `permanent` | The account has no Copilot license, or the organization does not allow the CLI. Or your shell turns off the system proxy with `COPILOT_SYSTEM_PROXY=0`, and the run does not get this variable. | Check the license and the policy. Behind a proxy name `COPILOT_SYSTEM_PROXY` in `agent.buildCredentials`. Then resume the story. |
| Credit limit | `Copilot reached the AI credit limit of the run before it wrote result.json`, error kind `permanent` | The run used all credits of `--max-ai-credits`. The CLI turned its tools off and ended with exit code 0. | Raise `agent.maxCostUsd`, or make the task smaller. Then resume the story. |
| A review cannot read the checkout | `agent.log` shows `Permission denied` for files of the checkout | A newer CLI may have changed the permission file that gives a review run access. | Use `claude-code` or `pi` for reviews, and report the CLI version. |
| A tool or skill of yours is missing | The agent does not use your MCP server, skill or setting | A run does not load your own settings (AC-606.5). The tools `task` and `lsp` are off. | Put a skill that the team needs into the repository, for example `.github/skills/`. Or read [`agent.loadUserSettings`](../../../core-engine/docs/guide/agent-settings.md) and its risk. |
| Token variable not seen | The login fails, although the variable is set in your shell | The engine gives the program only a short list of variables. The CLI reads `COPILOT_GITHUB_TOKEN`, then `GH_TOKEN`, then `GITHUB_TOKEN`. | Use `copilot login`. Or name the variable in `agent.buildCredentials`. A login by variable alone was not tested. A wrong `COPILOT_GITHUB_TOKEN` did not fail, because the CLI kept its stored login. |
| A new login text | A login problem that has another text, and the run is `failed` | A new CLI version or a wrapper prints a text that the module does not know. | Add a pattern to `copilotCli.authPatterns`, for example `["please sign in again"]`. |
| A new busy text | A short problem of the service is `failed` and not retried | The service prints a text that the module does not know. | Add a pattern to `copilotCli.transientPatterns`. |
| API limit, server or network error | `Copilot API error 429: ...`, `Copilot API error 5xx: ...` or `Copilot API error: ...`, error kind `transient` | The Copilot service is busy, your quota is used, or the network is down. | Wait. The Team Lead retries after a wait, up to `teamLead.maxTransientRetries` times. |
| The agent asks a question | Outcome `waiting-for-input` with the question text | The agent asked a person. The module stops the process at once. | Read `agent.log`. Change the prompt, the role or the task, and start the work again. |
| A permission has no answer | `waiting-for-input` with `permission request for shell: <command>` | The agent needed a tool that no flag allows, and `--no-ask-user` stops the question. | Read `agent.log`. Add a rule with `copilotCli.extraArgs`, for example `["--allow-tool", "shell(git status)"]`. The rule syntax was not checked. |
| Denied tool | `completed` with `tools denied by the CLI: shell`. In `agent.log` the event `tool.execution_complete` has `success: false` and the text `Permission to run this tool was denied due to the following rules` | The agent tried a tool that a rule of the profile denies, for example `--deny-tool shell`. The CLI refused it and the run ended with exit code 0. A run without questions has no permission events. | None, if the result is good. For a code task the profile is `edit-build`, which allows all tools. To allow a command, set `copilotCli.toolFlags`. |
| A read-only run fails after the agent wrote a file | The run fails with the kind `agent` and the checkout is reset | The tool `write` is allowed to write `result.json`. The agent also changed another file, and the read-only guard reverted it. | Read `agent.log`. Make the prompt clearer. The guard works as designed. |
| The CLI crashed | `crashed`, `copilot exited with exit code N: <last error line>` | The process ended with an exit code that is not 0 and with no error event. | Read `agent.log` and the last error line. |
| No result event | `failed`, `copilot ended without a result event` | The process ended with code 0, but the output has no `result` line. The output format may have changed. | Read `agent.log`. Check the version of the CLI. The code expects the format of the recorded 1.0.115 and 1.0.122 output. |
| Result with an error code | `failed`, `copilot reported exit code N` | The `result` event holds a code that is not 0. | Read `agent.log`. |
| Another session error | `failed` with the text `<type>: <message>` | The CLI sent a `session.error` that is not a limit or a login problem. | Read the text and `agent.log`. |
| Empty final answer | `completed` with `the model gave an empty final answer, the engine checks result.json` | The model gave no final text and the CLI exits with 1. The module treats the run as done. | None, if `result.json` is valid. Otherwise the engine fails the run by itself. |
| No output | `stalled`, `no output for too long` | The program printed nothing for `agent.stallMinutes` minutes and no tool ran. | Raise `agent.stallMinutes`, or read `agent.log` for a hung tool. |
| Run too long | `timeout`, `time limit reached` | The run was longer than `agent.timeoutMinutes`. | Raise `agent.timeoutMinutes`, or split the task. |
| The cost of a run is large | No message | The module cannot enforce `agent.maxTurns`. The cost limit is at least 30 credits (0.30 USD), and the last model call can go past it. | Lower `agent.timeoutMinutes`. Check the usage of your Copilot license in GitHub. |
| The log has a line "AI credits are not reported" or "AI credits are partial" | A line in `agent.log` | The usage file is missing (for example after a stop), is not a regular file, has no number, or has a status other than `complete`. A plan on the old billing may give no credits. | None. The cost of this run counts too low in `limits.maxStoryCostUsd`. |
| A skill is not used | The agent ignores a skill of the run | The module cannot check that the CLI loaded the skills. This page did not check `COPILOT_SKILLS_DIRS` with the real CLI. | Read `agent.log` for the skill names. Check the skill load by hand with the real CLI. |
| The log has a warning | `agent.log cannot be written` | The disk is full, or the run folder is not writable. | Free disk space or fix the rights. The run goes on without the log. |

The texts above for a denied tool and a model that is not available are the real output of `copilot` 1.0.122, recorded on 2026-12-12. Some facts are not checked. A real 429 or 5xx answer was not seen, so the text of a `transient` error comes from a hand-written file. An edit run with real tools in 1.0.122 was not recorded. The program updates itself often, so a text can change. Use the pattern keys then.

## Next steps

- [Configuration](configuration.md)
- [How it works](how-it-works.md)
- [Troubleshooting of the whole system](../../../core-engine/docs/guide/troubleshooting.md)
