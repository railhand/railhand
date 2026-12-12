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

The check never prints a warning. It has no list of supported versions, because the CLI changes often. When a check fails, `railhand doctor` ends with exit code 1, and `railhand serve` does not start.

The check starts the program without any environment variable of your shell. A program that needs `node` from your `PATH` may fail with a code such as 127, although `copilot --version` works in your terminal. This page did not check the real CLI for it.

To test the program yourself, run this in the terminal that starts `railhand`:

```bash
copilot --version
```

## Common problems

The `agent.log` file of a run holds the full output of the program. It is in the run folder `<story or part folder>/logs/agents/<unit id>/`. Read it first for any run problem. It does not hold a cost, because the module reports none.

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| Program not found | `Cannot start copilot: not found on PATH` | The CLI is not installed, or `PATH` of the terminal has no folder for it. | Install the Copilot CLI, or set `copilotCli.command` to its full path. |
| Version call fails | `"copilot --version" failed with exit code N` | The program starts and ends with an error. | Run `copilot --version` yourself and read the error. |
| Wrong run mode | `Module copilot-cli does not support the mode github-actions (it supports local)` | The module works in `local` mode only. | Set `mode: local`, or use `claude-code` for the other modes. |
| Unknown key | `copilotCli.authEnv: unknown key copilotCli.authEnv` | The block `copilotCli` has only `command` and `extraArgs`. The module has no key for a secret. | Delete the key. Log in with `copilot login`. |
| Empty command | `copilotCli.command: Too small: expected string to have >=1 characters` | The key is an empty text. | Write a program name or a full path, or delete the key. |
| `extraArgs` is not a list | `copilotCli.extraArgs: Invalid input: expected array, received string` | The key or the variable `RAILHAND__COPILOT_CLI__EXTRA_ARGS` holds a text and not a YAML list. | Write a list, for example `["--flag", "value"]`. |
| Unknown effort | `agent.effort has the effort "x", which the agent module does not know. It knows: none, minimal, ...` | The effort is not one of the seven levels. The same message exists for `roles.<id>.effort`. | Use `none`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`, or the word `default`. |
| Effort or model refused | The run ends with `crashed` or `failed`, and `agent.log` names the flag. | The CLI may refuse a level or a model that your license or the model does not allow. This page did not check it. | Change `agent.model` or the effort of the role. |
| Login problem | `Copilot login problem: ...`, error kind `permanent` | You are not logged in, the login ended, or the CLI answered 401 or 403. | Run `copilot login`. Then resume the story. The Team Lead blocks the story at once for this kind. |
| Token variable not seen | The login fails, although the variable is set in your shell | The engine gives the program only a short list of variables. | Use `copilot login`. Or name the variable in `agent.buildCredentials`. This page did not check the variable name. |
| API limit or server error | `Copilot API error 429: ...` or `Copilot API error 5xx: ...`, error kind `transient` | The Copilot service is busy, or your quota is used. | Wait. The Team Lead retries after a wait, up to `teamLead.maxTransientRetries` times. |
| The agent asks a question | Outcome `waiting-for-input` with the question text | The agent asked a person. The module stops the process at once. | Read `agent.log`. Change the prompt, the role or the task, and start the work again. |
| A permission has no answer | `waiting-for-input` with `permission request for shell: <command>` | The agent needed a tool that no flag allows, and `--no-ask-user` stops the question. | Read `agent.log`. Add a rule with `copilotCli.extraArgs`, for example `["--allow-tool", "shell(git status)"]`. The rule syntax was not checked. |
| Message about denied tools | `completed` with `tools denied by the CLI: shell` | The agent tried a tool that the profile denies. The run was not stopped. | None, if the result is good. For a code task the profile is `edit-build`, which allows all tools. |
| A read-only run fails after the agent wrote a file | The run fails with the kind `agent` and the checkout is reset | The tool `write` is allowed to write `result.json`. The agent also changed another file, and the read-only guard reverted it. | Read `agent.log`. Make the prompt clearer. The guard works as designed. |
| The CLI crashed | `crashed`, `copilot exited with exit code N: <last error line>` | The process ended with an exit code that is not 0 and with no error event. | Read `agent.log` and the last error line. |
| No result event | `failed`, `copilot ended without a result event` | The process ended with code 0, but the output has no `result` line. The output format may have changed. | Read `agent.log`. Check the version of the CLI. The code expects the format of the recorded 1.0.115 output. |
| Result with an error code | `failed`, `copilot reported exit code N` | The `result` event holds a code that is not 0. | Read `agent.log`. |
| Another session error | `failed` with the text `<type>: <message>` | The CLI sent a `session.error` that is not a limit or a login problem. | Read the text and `agent.log`. |
| Empty final answer | `completed` with `the model gave an empty final answer, the engine checks result.json` | The model gave no final text and the CLI exits with 1. The module treats the run as done. | None, if `result.json` is valid. Otherwise the engine fails the run by itself. |
| No output | `stalled`, `no output for too long` | The program printed nothing for `agent.stallMinutes` minutes. | Raise `agent.stallMinutes`, or read `agent.log` for a hung tool. |
| Run too long | `timeout`, `time limit reached` | The run was longer than `agent.timeoutMinutes`. | Raise `agent.timeoutMinutes`, or split the task. |
| The cost of a run is large | No message | The module cannot enforce `agent.maxTurns` or `agent.maxCostUsd`. | Use the time limits. Check the usage of your Copilot license in GitHub. |
| `limits.maxStoryCostUsd` is `NOT_VERIFIED` | A note in the Team Lead log | The module reports no cost. This is by design (decision D-12). | None. |
| A skill is not used | The agent ignores a skill of the run | The module cannot check that the CLI loaded the skills. This page did not check `COPILOT_SKILLS_DIRS` with the real CLI. | Read `agent.log` for the skill names. Check the skill load by hand with the real CLI. |
| A review request loads rules of the checkout | The agent follows instruction files of the pull request | The module ignores `untrustedCheckout` (decision D-56). This is a known residual risk. | Review only pull requests that you trust, or use `claude-code` for reviews. |
| The log has a warning | `agent.log cannot be written` | The disk is full, or the run folder is not writable. | Free disk space or fix the rights. The run goes on without the log. |

## Next steps

- [Configuration](configuration.md)
- [How it works](how-it-works.md)
- [Troubleshooting of the whole system](../../../core-engine/docs/guide/troubleshooting.md)
