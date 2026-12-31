# markdown: configuration

Read this page to set the keys of the block `markdown` in your config. After it, you can choose the folder, the story key prefix and the poll time, and you can set each key from the environment.

## Minimal example

The module needs no key. The tracker `markdown` is the default, so the first two lines only make the choice clear. The block sets the folder that you and `railhand` share.

```yaml
# example-config
modules:
  tracker: markdown
markdown:
  dir: ~/railhand
```

Without a `markdown` block, the module uses all defaults. The block is strict, so an unknown key stops the start with an error such as `markdown: Unrecognized key: "foo"`.

## All keys

The block is `markdown`. All keys are optional, and no key is required. The schema checks each key when `railhand` starts.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `markdown` | object | all defaults | The block of the module. Put it in your config file. | No |
| `markdown.dir` | string | `~/railhand` | The folder that you and the orchestrator share. It must not be empty. A `~` is expanded. | No |
| `markdown.keyPrefix` | string | `TASK` | The start of each story key, as in `TASK-0001`. Use letters and digits only, and start with a letter. | No |
| `markdown.pollSeconds` | integer | `60` | The seconds between two polls of the folder when `serve` runs. The least value is 1. | No |
| `markdown.archiveAfterDays` | number | `30` | The days after which a `DONE` or `CANCELLED` story moves to `archive/`. The least value is 0. | No |
| `markdown.owner` | string | `user.name`, or the login name of your system | The owner of a story file that has no `owner`. It is also the account that `currentUser` returns. | No |

Some notes on the keys:

- The key `markdown.dir` is made absolute. A relative path counts from the folder where you start `railhand`, so use an absolute path or a path with `~`.
- The first `railhand serve`, `run-once`, `start` or `review` makes the folder, with its subfolders and a few files. `railhand doctor` makes nothing. See [Files and data](how-it-works.md#files-and-data).
- The key `markdown.owner` is usually not set by you. The loader copies `user.name` into it when it is missing. This copy is made when the engine starts, so `railhand config show` does not print `markdown.owner`.
- A story file can set its own `owner` in its front matter. That value wins over `markdown.owner`.
- The key `markdown.pollSeconds` is used by the engine, not by the module. It also sets the time that the command `health` accepts.

An invalid value stops the start. The message names the key, for example `Module markdown: its config is not valid: markdown.keyPrefix: Use letters and digits only, starting with a letter`.

## Environment variables and secrets

Each key has an environment form. The rule is `RAILHAND__<PATH>`. Use `__` between levels and `_` between the words of a key name. Write the names in upper case.

| Key | Environment variable |
|---|---|
| `markdown.dir` | `RAILHAND__MARKDOWN__DIR` |
| `markdown.keyPrefix` | `RAILHAND__MARKDOWN__KEY_PREFIX` |
| `markdown.pollSeconds` | `RAILHAND__MARKDOWN__POLL_SECONDS` |
| `markdown.archiveAfterDays` | `RAILHAND__MARKDOWN__ARCHIVE_AFTER_DAYS` |
| `markdown.owner` | `RAILHAND__MARKDOWN__OWNER` |

An environment variable wins over the config file. Run `railhand config show` to see the value of each key and where it comes from.

```bash
export RAILHAND__MARKDOWN__POLL_SECONDS=30
railhand config show
```

The module needs no secret, so it has no secret variable. The module reads no environment variable of its own. The other modules of a full setup have their own secrets. For example, the example config names `RAILHAND_GITHUB_TOKEN` for the module `github`.

## Full example

This config uses every key of the block. The values of `keyPrefix`, `pollSeconds` and `archiveAfterDays` are the defaults. The value of `owner` is a placeholder name.

```yaml
# example-config
modules:
  tracker: markdown
markdown:
  dir: ~/railhand
  keyPrefix: TASK
  pollSeconds: 60
  archiveAfterDays: 30
  owner: jdoe
```

The package `@railhand/cli` has a full config for a local setup with an agent and GitHub. It is [local-markdown.yaml](../../../cli/examples/config/local-markdown.yaml).

## Next steps

- [How the module works](how-it-works.md)
- [Configuration of `railhand`](../../../core-engine/docs/guide/configuration.md)
