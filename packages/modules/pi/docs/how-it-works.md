# pi: how it works

Read this page to learn what the module `pi` does in one run and which files it writes. After it, you know how the module maps the events of `pi` to a result and which safety rules it keeps.

## Main flow

The module has no loop and no timer. The engine calls it once for each agent run. The module starts `pi`, reads the events until the process ends and gives one result back.

Figure: the path of one agent run through the module `pi`.

```mermaid
flowchart TB
  A[engine calls run]:::core --> B{checks}:::module
  B -->|no target, web-research or no model| X[error of kind permanent, no process]:::blocked
  B --> C[make pi-agent folder and models.json]:::module
  C --> D[start pi --mode json in the checkout]:::agent
  D --> E[each line goes to agent.log and the parser]:::data
  E -->|limit of turns or cost| S[stop the process]:::blocked
  E --> F[process ends, stalls, times out or is stopped]:::module
  S --> G
  F --> G[decideOutcome]:::module
  G -->|exit code 0 and agent_end| H[completed with session, turns and cost]:::done
  G -->|429, 5xx, network, 401 or 403 text| I[error of kind transient or permanent]:::blocked
  G -->|other cases| J[failed, crashed, stalled or timeout]:::blocked
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: blue is the engine, green is the module, pink is the `pi` run, yellow is a file, red is an error or a stop and teal is success.

1. The engine gives the module the run directory, the prompt file, the checkout folder, the model, the limits and a short environment. For a local model it also gives the target of the server.
2. The module checks the input. It starts no process for a run that cannot work.
3. The module makes the folder `<run directory>/pi-agent` when the run needs it. For a local model it writes `models.json` there.
4. The module starts `pi` in the checkout. It sends the prompt on standard input.
5. Each line of output goes to `agent.log`, to the engine and to the parser.
6. When the process ends, the module maps the facts to a result. The engine then reads `result.json` that the agent wrote, and runs its own checks.

## Functions

The module has no commands and no notifier. It has one adapter with two methods and one check.

### Start one run

The method `run(input, signal)` calls `pi` with these arguments in this order. The prompt is not in the list.

| Part | Arguments | When |
|---|---|---|
| Isolation | `--mode json -p --no-session --no-extensions --no-mcp --no-skills --no-prompt-templates --no-themes --no-context-files --no-approve` | always |
| Tools | `--tools <list>` | always. See [Configuration](configuration.md#tools). |
| Skills | `--skill <run directory>/skills` | when the folder has at least one skill |
| Agent folder | `--agent-dir <run directory>/pi-agent --offline --provider railhand-local` | with a local model |
| Agent folder | `--agent-dir <run directory>/pi-agent --provider <pi.provider>` | with `pi.authEnv` and no local model |
| Provider | `--provider <pi.provider>` | in `local` mode without `pi.authEnv`, when the key is set |
| Model | `--model <model>` | when the model is not empty |
| Effort | `--thinking <level>` | when the role has an effort |
| Extra | `pi.extraArgs` | at the end |

The module starts the process with the checkout as the working folder, also for a review request. The flags `--no-context-files` and `--no-approve` make `pi` load nothing from the checkout. It gives the process only the environment that the engine built. It passes the time limit and the stall limit to the `exec` helper of the engine, which stops the process when one is reached.

### Write the local model file

For a local model, the module writes `<run directory>/pi-agent/models.json` before the process starts. The file has one provider, `railhand-local`, with the address of the server and `/v1`, the API `openai-completions` and one model with the context size and the longest answer. The key is `$<localModel.apiKeyEnv>` or the word `local`. The module never writes a key value. It never writes `~/.pi/agent/models.json`.

### Read the stream

The module reads each line of standard output as JSON. Lines are split at the new line mark only, because a JSON text can hold the marks U+2028 and U+2029. A line that is not a JSON object goes to `agent.log` and is ignored.

| Event | What the module takes |
|---|---|
| `session` | The session ID, for the log |
| `turn_start` and `turn_end` | The number of turns |
| `message_end` of an assistant | The cost, the tokens (`usage` of one request, added to the sum), the stop reason and the error text |
| `auto_retry_end` with `success` false | The final error |
| `agent_end` | That the run reached its end |
| `agent_settled` | Whether `pi` aborted |

### Choose the outcome

The function `decideOutcome` checks the facts of the finished process in this order. The first rule that fits wins.

| Fact | Result |
|---|---|
| the time limit was reached | outcome `timeout` |
| `exec` stopped the process because it wrote nothing for too long | outcome `stalled` |
| the module stopped the process at the turn limit | outcome `crashed`, `Reached maximum number of turns (N)` |
| the module stopped the process at the cost limit | outcome `crashed`, `Reached the cost limit of N USD` |
| the signal of the engine was aborted, or `agent_settled` says `aborted` | outcome `crashed` |
| exit code 0, `agent_end`, an assistant message and a last stop reason that is not `error` or `aborted` | outcome `completed` |
| an error text with 429 or a 5xx status, a network text (for example `ECONNREFUSED`, `ECONNRESET`, `ENOTFOUND`, `UND_ERR_SOCKET`, `fetch failed`, `socket hang up`, `request timed out`), or a text of `pi.transientPatterns` | error of kind `transient` |
| an error text with 401 or 403, or a text of `pi.authPatterns` | error of kind `permanent` |
| another error text | outcome `failed` when `agent_end` came, else `crashed` |

The error text is the message of the last assistant message, then the final error of a retry, then the last three lines of stderr. The module never reports `waiting-for-input`. A local run reports a cost of 0 in the outcome and in the details of an error.

### Check the module

The check of `railhand doctor` runs `pi --version` and reads `pi --help`. It warns for a flag that the help does not list. It never warns about a version. See [Troubleshooting](troubleshooting.md#check-the-module).

## Files and data

The module writes three kinds of files and keeps no data of its own.

| Path | Written by | What it is |
|---|---|---|
| `<run directory>/prompt.md` | Engine | The prompt. The module reads it and sends it unchanged. |
| `<run directory>/agent.log` | Module | Each line that `pi` wrote to standard output and standard error. |
| `<run directory>/pi-agent/` | Module | A private folder (mode 700) for a local model or for `pi.authEnv`. For a local model it holds `models.json`. |
| `<run directory>/result.json` | The agent | The answer of the agent. The engine reads and checks it. |

The module writes nothing outside the run directory.

## Limits and safety

- **Isolation.** `pi` loads no extension, no MCP server, no skill of your user, no context file and no project setting. A user setting or a file of the checkout cannot change the run.
- **Tools.** A read-only run has no `bash` and no `edit`. The engine also guards read-only runs and reverts a changed checkout. The folder `pi-agent` is allowed in a read-only run.
- **No web search.** `pi` has no such tool, so a run with the profile `web-research` does not start.
- **Turn limit.** The module stops the process when a turn would start after `agent.maxTurns` turns. A run that ends in exactly `agent.maxTurns` turns is completed.
- **Cost limit.** A cloud run stops when its cost is over `agent.maxCostUsd`. A local run has no cost limit and reports 0.
- **Fail closed.** When the module has a local model in its context and a run brings no target or no model, the module throws an error and starts no process. A call to a cloud provider cannot happen by mistake.
- **Secrets.** The module reads no `process.env`. The file `models.json` holds a variable name or the word `local`. The key reaches `pi` through the environment of the run.
- **Refused arguments.** `pi.extraArgs` cannot hold a flag that changes the isolation. See [Configuration](configuration.md#refused-arguments).
- **No shell.** The module starts the program with an argument list and never builds a command text.
- **No splash.** The module never starts `splash`. You start the server yourself.

## Next steps

- [Troubleshooting](troubleshooting.md)
- [Configuration](configuration.md)
- [The processing workflow](../../../core-engine/docs/guide/processing-workflow.md)
