# Config and plugins

This page explains how the engine loads the config, finds the plugins and builds the registry. After it, you know which function does each start step and where to change a start rule.

The folders are `src/config/`, `src/plugins/`, `src/settings/` and the commands `config`, `doctor` and `plugin` in `src/commands/`. For the user view of the config, see [Configuration](../guide/configuration.md).

## The config loader

The loader reads the values from four sources. The first match wins: arguments, environment variables, the YAML file with its presets, and the defaults of the schema. The loader runs in two stages, because the module blocks of the config are known only after the plugins are loaded.

| Function | File | Job |
|---|---|---|
| `loadCoreStage` | `config/load-core.ts` | Steps 1 to 4: read the file and the presets given as paths, apply the environment of core keys, check the core keys |
| `finishConfig` | `config/load.ts` | Steps 6 to 9: apply the presets given as IDs, apply the environment of module blocks, check the full config |
| `loadConfig` | `config/load.ts` | Runs both stages with the module schemas as an input. Tests and `recheck` use it |
| `prepareStart` | `plugins/start.ts` | Runs the whole order of the start, with the plugin loading in between |

Some facts help when you read the code:

- The core schema is `CoreConfigSchema` in `config/core-schema.ts`. It is a strict `zod` object, so an unknown key is an error. The TypeScript type of the config comes from the same schema.
- Each key has a source. `mergeLayer` in `config/merge.ts` saves it while the layers are merged. The command `config show` prints it, and the settings host uses it.
- `mapEnvEntries` in `config/env-map.ts` turns the name `RAILHAND__LIMITS__MAX_FIX_ROUNDS` into the key `limits.maxFixRounds`. A name that matches no key or more than one key stops the start.
- A module block is a key of the full schema. `moduleBlocks` takes the shape of each `configSchema` and uses the `configKeys` of the manifest as names.
- The list `SHARED_CORE_KEYS` holds the keys that a module may name in its `configKeys` while the core still owns them. Today it is `codeHosts`.
- The schema has no key for a secret. A secret is named by a key that ends with `Env` or `Keychain`. The function `checkSecretNames` refuses an `Env` key whose value is not the name of an environment variable, so a pasted token is an error.
- Presets (`config/presets.ts`) are merged first, as a chain. The child wins key by key and a list in the child replaces the list of the parent. A cycle stops the start and lists the files.

## From a plugin folder to a live module

A plugin is a package with the field `railhand` in its `package.json`. The engine finds it, checks it and creates its module in a fixed order.

Figure: the path of a plugin from the folder to a live module.

```mermaid
flowchart LR
  A[distribution dependencies and plugins.dir]:::data --> B[check the manifest with ManifestSchema]:::core
  B --> C[check the zod and core-api versions]:::core
  C --> D[import the default export and check ModuleProviderSchema]:::module
  D --> E[buildRegistry: clashes, prompts, roles, skills]:::core
  E --> F[startChecks: the pure rules of the start]:::core
  F --> G[startModules: parse the block, create, check]:::core
  G --> H[live module with its adapters]:::done
  B -.->|any error| X[the start stops with exit code 2]:::blocked
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: blue is the core, yellow is a folder, green is a module, teal is the good end and red is a stop.

Each step has one function:

1. `discoverPlugins` (`plugins/discover.ts`) lists the candidates. It reads the `dependencies` of the `package.json` in the distribution folder, then each sub-folder of `plugins.dir`. A link to a folder is followed. Both lists are sorted by name.
2. `loadPlugins` (`plugins/load.ts`) checks each candidate in this order: the manifest, the `zod` major version, the `coreApi` major version and the default export. A module is checked before its code is imported. An error names the package, and the other plugins still load.
3. `linkPeers` (`plugins/peers.ts`) gives a plugin in `plugins.dir` links to the `zod` and `core-api` of the host, when it has none. So the plugin and the host share one copy.
4. `buildRegistry` (`plugins/registry.ts`) builds the registry once.
5. `startChecks` (`plugins/start-checks.ts`) is a pure function. It returns one error for each wrong setup, for example an unknown module ID or two agent modules.
6. `startModules` (`plugins/start-modules.ts`) parses the block of each selected module with its `configSchema`, calls `create`, and for `serve` and `doctor` also `check()`. The command `run-once` does not call `check()`.

## The registry

The registry is a read-only object. It does not change while the process runs. It has the plugins, the adapters, the review checks, and the prompts, roles and skills.

- The order is fixed: packages of the distribution by name, then plugin folders by name.
- `ownerErrors` finds two plugins with the same module ID, the same config key or the same adapter. It names both packages.
- The built-in adapters are in `BUILTIN_ADAPTERS`: the `console` notifier, the `none` best practices and the `agent` and `none` advisors.
- `lookup(kind, id)` for a prompt, role or skill returns the first match of three places. First the override folder, then a plugin that lists the item in `replaces`, then the pack.
- `collectItems` (`plugins/registry-items.ts`) checks the rules of `replaces`: a replaced item must exist, no two plugins replace the same item, and a replacing prompt keeps its `outputSchema`.

## The commands

| Command | File | Notes |
|---|---|---|
| `config show`, `config schema` | `commands/config.ts` | `show` uses `describeLines` of `config/sources.ts`. `schema` prints the JSON Schema of the full config |
| `doctor` | `commands/doctor.ts` | Prints the plugins, the `check()` results and the tool versions. It exits with 1 when `gitleaks` is missing or older than 8.19 |
| `plugin list` | `commands/plugin-list.ts` | Prints each plugin with the hash of its package folder |
| `plugin add` | `plugins/add.ts`, `plugins/bundled.ts` | Unpacks a package into `plugins.dir`. Runs `npm ci --omit=dev --ignore-scripts` only when the package needs it |

The function `addPlugin` is careful. The function `missingDependency` looks for a runtime dependency that is not in the package. Such a package needs `npm-shrinkwrap.json`, else `addPlugin` refuses it. `npm ci` gets that file as `package-lock.json`. `addPlugin` checks the unpacked folder with `lstat` and refuses a link or a special file. When a later step fails, it removes the half made folder. Every call of `tar` and `npm` has a time limit.

## The local model probe

The core block `localModel` is checked by the core schema, so a wrong value stops the start in step 4. The block is refused in the mode `github-actions`. The code is in `src/local-model/`.

When the block is set, `startLocalModel` (`local-model/start.ts`) runs after the modules are created and before the orchestrator is built. It has two parts:

1. `probeLocalModel` sends the `GET` requests `/health`, `/v1/models` and, for `splash`, `/status`. Each has a time limit of 5 seconds and no retry. A failure of the first two is an `OrchError` of kind `permanent` with the system `local-model`. A failure of `/status` is never an error.
2. `localModelStartErrors` checks that the agent module offers an API that the provider has, and that the model of each role is served.

`serve`, `run-once`, `check`, `start <key>`, `resume`, `cancel`, `knowledge refresh` and `best-practices update` print a failure as `Start problem: <text>` and exit with code 2. `doctor` prints `error: local model: <text>` and exits with code 1. The probe runs at most once in a process. The commands `check`, `start <key>`, `resume` and `cancel` probe before they act, because each runs a tick in its own process (AC-218.9). When another process holds the lock, they only save a request file and do not probe. The commands `config`, `plugin`, `serve --setup`, `run-once --dry-run`, `run-once --list-due`, `start <file>`, `review` and `knowledge clear` never probe. For the texts and their fixes, see [Run railhand with a local model](../guide/local-model.md#troubleshooting).

## The settings host

The page "Settings" of the web UI shows forms that the modules describe as data. The engine side is in `src/settings/`. It has no state between calls.

- `registry.ts` collects the sections of all live modules and checks their IDs and `configPaths`.
- `host.ts` implements `SettingsControl`. It calls a provider with a time limit of 25 seconds and checks every view it returns.
- `generate.ts` and `target.ts` apply the changes to the text of the config file in memory and find the place of each block. `blocks.ts` makes the YAML for that place. It follows each instruction on the text and checks that the result has the same values as the changed document, so it never shows YAML that breaks the file.
- `save.ts` writes the file only in the mode `local`, only after a hash check, and only with `writeFileAtomic`.

The host never writes a file in `generate`. It uses `PreparedStart.recheck`, which loads the config again with the same input as the start and the new text in place of the file.

## Where to change

- To add a core key: change `CoreConfigSchema`, give it a default, and add the key to [Configuration](../guide/configuration.md). The check `docs` fails when a core key is missing there.
- To add a start rule: change `startChecks` and write a test with a test case ID.
- To change a prompt lookup: change `buildRegistry` and `collectItems`, and keep the three places in the same order.
- A module must never use a core internal. If a module needs more, change `core-api` first.

## Next steps

- [Workflow](workflow.md)
- [Write a custom module](../guide/write-a-custom-module.md)
- [Replace modules](../guide/replace-modules.md)
