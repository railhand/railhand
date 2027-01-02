# Your own agent settings

Read this page before you set `agent.loadUserSettings`. After it, you know what an agent run loads with and without the key, what stays protected and what the risk is.

## Default

By default an agent run is isolated from your own settings, plugins, skills and MCP servers of the agent program, as far as the agent module can do it.

| Agent module | What still loads by default |
|---|---|
| `claude-code` | nothing of your user settings |
| `cursor-cli` | with your stored login: your rules, skills, hooks, plugins and MCP servers. With `cursorCli.authEnv`: rule files of folders above the checkout |
| `copilot-cli` | your sign-in, your proxy and your blocked URLs |
| `pi` | without `pi.authEnv` and `localModel`: `settings.json` of your folder `~/.pi/agent`, also `shellPath` and `shellCommandPrefix`. `doctor` warns about these two keys |

`railhand doctor` and the pages of the modules say more.

## Load your own settings

Set the key in your config file. It applies to all four agent modules.

```yaml
agent:
  loadUserSettings: true
```

The variable `RAILHAND__AGENT__LOAD_USER_SETTINGS=true` does the same.

| Agent module | What a run loads with `true` |
|---|---|
| `claude-code` | your user settings, plugins, skills, memory file and MCP servers. Hooks stay off |
| `cursor-cli` | everything of your home folder that the CLI reads, also your hooks and MCP servers |
| `copilot-cli` | your config folder `~/.copilot`, also your trusted folders and saved permissions |
| `pi` | your extensions, MCP servers, skills and prompt templates. With `pi.authEnv` or `localModel` the run keeps its own agent folder, so nothing of `~/.pi/agent` is loaded |

## Risk

Your MCP servers and plugins then run inside an agent run, with your accounts and your data. A text in a story, a comment or a file can try to make the agent use them. Your permission rules can also allow more than the tool profile of a run. Turn the key on only when you need it and you trust the stories and the repositories. `railhand doctor` prints a warning while it is on.

## What stays protected

- The key has no effect on a review request (the pull request of another person).
- The agent still gets only the short list of [variables](configuration.md#secrets).
- The `git` and `gh` wrappers and the guard of read-only runs stay.
- The rules for the startup files of your shell stay.

## Next steps

- [Configuration](configuration.md#agent-prompts-and-roles)
- [Troubleshooting](troubleshooting.md)
