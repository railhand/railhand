# pi: troubleshooting

Use this page to check that the module `pi` finds the `pi` program and to find the cause of a common problem. For problems of the whole system, see the [troubleshooting page of the guide](../../../core-engine/docs/guide/troubleshooting.md).

## Check the module

The module has a check that `railhand doctor` runs. It also runs when `railhand serve` starts. The check writes nothing and starts no model run, so it costs nothing. It runs `pi --version` and reads `pi --help`. For a run that uses your folder `~/.pi/agent`, it also looks for two keys in `settings.json`.

1. Run the doctor:

   ```bash
   railhand doctor
   ```

2. Find the line `pi:` under `Module checks:`. A good result looks like this:

   ```text
   Module checks:
     pi: ok (pi 1.10.0 is ready)
   ```

3. A program that cannot start gives a failure and the exit code 1. The text names the program from `pi.command`.
4. A flag that `pi --help` does not list gives a warning that names the flag. The result stays `ok`. Update `railhand` or remove the flag from `pi.extraArgs`.
5. When `pi.authEnv` is set and its variable is empty, the check fails and names the variable.
6. With the block `localModel`, `railhand doctor` also prints the line `Local model: ...` or `error: local model: ...`. The probe of the server is part of the core, not of this module.
7. Without `pi.authEnv`, and when not every run uses a local model, `~/.pi/agent/settings.json` with `shellPath` or `shellCommandPrefix` gives a warning. The result stays `ok`. A file that is not a JSON object, or that cannot be read, gives a warning too.

`pi: ok` checks that `pi --version` and `pi --help` work and that the variable named by `pi.authEnv` is not empty. It makes no model request. It does not prove that the DeepSeek key, provider and model are correct. When `pi.authEnv` is set and its variable is empty, `doctor` fails and names the variable. The message is `the environment variable NAME is empty or not set`.

## Common problems

A message of a failed run is in the log `agent.log` of the run directory. See [Files and data](how-it-works.md#files-and-data) for the path.

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| The program is not found | `pi: FAILED (cannot start the pi command ...)` | `pi` is not on the `PATH` of the shell that runs `railhand`. | Install `pi` and open a new terminal. Or set `pi.command` to an absolute path. |
| The version check fails | `"pi --version" failed with exit code N` | The program starts but is broken. | Run `pi --version` in the same terminal to see why. Repair or update `pi`. |
| The variable is empty | `the environment variable NAME is empty or not set` | `pi.authEnv` names a variable without a value. | Export the variable in the shell that runs `railhand`. |
| `pi.provider` is missing | `pi.provider is required when pi.authEnv is set` | A cloud run needs the provider of the key. | Add `pi.provider`, for example `anthropic`. |
| `pi.authEnv` is missing | `pi.authEnv is required in mode service` | `service` and `github-actions` mode cannot use your login. | Add `pi.authEnv` and `pi.provider`. In `service` mode you can also run every role on the local model (`localModel` without `roles`). With `localModel.roles` the key is still required. |
| A model is missing | `pi needs a model when pi.authEnv is set. Set agent.model or the model of the role` | A cloud run with a key needs a model name. | Set `agent.model` or `roles.<id>.model`. |
| A refused flag | The start stops with `pi.extraArgs must not hold the flag ...` | The entry changes the isolation, the tools, the provider, the mode or the session. Examples are `--provider`, `--api-key` and `--agent-dir`. | Remove the entry. |
| Your shell settings reach a run | `warning: ~/.pi/agent/settings.json sets shellPath` or `shellCommandPrefix` | Without `pi.authEnv` and a local model, `pi` uses your agent folder and reads `settings.json`. Your own `git` can then come before the `git` wrapper of `railhand`. | Remove the two keys there, or set `pi.authEnv` and `pi.provider`. |
| No web search | `pi has no web search tool` | A prompt asked for the profile `web-research`. | Use another agent module for this prompt, for example `claude-code`. |
| No local target | `pi has a local model in its context, but the run has no local model target. The run is not started` | The block `localModel` is set, but the engine gave a run without a target. This is a fault of the engine or of a wrapper. | Report it with the log. The module stops on purpose, so no cloud call happens. |
| Login problem | An error of kind `permanent` with `pi login or key problem: ...` | The text of the error has 401 or 403, or a text of `pi.authPatterns`. | For a cloud run, check the key in the variable of `pi.authEnv`. In `local` mode without `pi.authEnv`, log in with `pi`. A run on the local model does not read your login, so check the key in the variable of `localModel.apiKeyEnv`. |
| Service error | An error of kind `transient` with `pi error: ...` | The text has 429 or a 5xx status, or a text of `pi.transientPatterns`. | Wait. The engine retries by its rules. After a 429 answer, the other units of `pi` wait too. |
| Local server is stopped or restarts | An error of kind `transient` with `pi error: Connection error.: connect ECONNREFUSED ...` or `other side closed (UND_ERR_SOCKET)` | The server of the local model is not running, it restarts, or it closed the connection. The text has no status, but the module knows these network texts. | Start the server again. The Team Lead waits and retries up to `teamLead.maxTransientRetries` times, and a retry is not a fix round. When the story is `BLOCKED`, run `railhand resume <key>`. `railhand` does not watch the server after the start. |
| A model is not served | The outcome is `failed` with `404: ... model ... not found` | The server does not serve the model name of the run. | Use a name from the list of `railhand doctor`. The core also checks this at the start. |
| Local server problem at the start | `Start problem: No local model server answers at ...` or `The model ... is not served at ...` | The probe of the core failed. This is not a fault of the module. | See the [troubleshooting section of the local model page](../../../core-engine/docs/guide/local-model.md#troubleshooting). |
| The turn limit | Outcome `crashed`, `Reached maximum number of turns (N)` | The agent needed more turns than `agent.maxTurns`. | Split the task, or raise `agent.maxTurns`. |
| The cost limit | Outcome `crashed`, `Reached the cost limit of N USD` | A cloud run cost more than `agent.maxCostUsd`. | Split the task, or raise `agent.maxCostUsd`. |
| No output for too long | Outcome `stalled`, message `no output for too long` | `pi` wrote nothing for `agent.stallMinutes` minutes and no tool ran. A local model can need a long time to read a big prompt. | Read `agent.log`. Raise `agent.stallMinutes` when the task is slow and sound. |
| Time limit reached | Outcome `timeout`, message `time limit reached` | The run took more than `agent.timeoutMinutes` minutes. | Split the task, or raise `agent.timeoutMinutes`. |
| The run crashed | Outcome `crashed` with an exit code | `pi` ended with a non-zero code and no `agent_end`. | Open `agent.log`. |
| The run was stopped | Outcome `crashed`, message `the run was stopped` | The engine stopped the run, for example by the kill switch. | Start the story again when you want it. |
| A read-only run changed files | `A read-only run changed files. They were restored.` | The agent used a tool in a way that changed a file. The engine reverted it. | Read `agent.log`. Change the prompt or the task. |
| Interactive pi ignores my /login or global settings | The run uses no login or custom provider of your user. | With `pi.authEnv`, railhand passes `--agent-dir <runDir>/pi-agent` to `pi`. Then `pi` does not read `~/.pi/agent/auth.json` or `~/.pi/agent/models.json`. | Export `DEEPSEEK_API_KEY` in the shell that starts `railhand`. Set `pi.authEnv: DEEPSEEK_API_KEY` and `pi.provider: deepseek`. See [Configuration](configuration.md#environment-variables-and-secrets). |
| Provider only in an extension or custom provider in models.json is not found | `pi` reports an unknown provider or model. | Railhand disables extensions and does not copy `~/.pi/agent/models.json` into the isolated folder. | Use the built-in `deepseek` provider. `pi.extraArgs` refuses `--provider`, `--api-key` and `--agent-dir`. |
| doctor says ok but the cloud run fails | The run fails after `pi: ok`. | `pi: ok` makes no model request. | Verify the model ID with `pi --list-models deepseek`, check the provider `deepseek`, and check that `DEEPSEEK_API_KEY` is in the same terminal that starts `railhand`. |
| localModel used for the DeepSeek API | A local model target points at an API that is not local. | `localModel` is only for your own model server. | Remove `localModel` and use the cloud path. See [localModel is not the DeepSeek cloud path](configuration.md#localmodel-is-not-the-deepseek-cloud-path). |

The texts come from the code and from `pi` 1.10.0. A run with a real DeepSeek API key is not recorded in this repository. A real 429 or 5xx answer of a cloud provider was not seen with this module, so a text can differ. A stopped local server and a local server that answered 429, 503 or 504 were checked on 2026-12-15. Use the pattern keys when a text differs.

If a problem is not in the table, read the log of the process and the run log. The guide lists their paths in [Where are the logs](../../../core-engine/docs/guide/troubleshooting.md#where-are-the-logs).

## Next steps

- [How the module works](how-it-works.md)
- [Troubleshooting in the guide](../../../core-engine/docs/guide/troubleshooting.md)
