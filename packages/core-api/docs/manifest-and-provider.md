# Manifest and provider

Read this page to learn what a plugin package must contain. After it, you can write the manifest and the provider of a module and you know which checks the plugin loader makes.

## What a plugin package has

A plugin is an npm package that `railhand` loads at start. It has two parts for a module and one part for a pack.

- The manifest is the field `railhand` in `package.json`. It says what the package is and what it gives. Every plugin has it.
- The provider is the default export of the main file. It makes the adapters. Only a module has it, because a pack has no code.

The package `core-api` has a `zod` schema for each part. The schema `ManifestSchema` checks the manifest. The schema `ModuleProviderSchema` checks the provider.

## The manifest

This manifest is for a module that gives one `Notifier`:

```json
{
  "railhand": {
    "kind": "module",
    "id": "custom-notifier",
    "coreApi": 1,
    "modes": ["local"],
    "configKeys": ["customNotifier"],
    "provides": {
      "adapters": [{ "port": "Notifier", "id": "custom-notifier" }]
    }
  }
}
```

| Key | Meaning |
|---|---|
| `kind` | Required. One of `module`, `prompt-pack`, `best-practices-pack` or `content-pack`. |
| `id` | The module ID. Required for a `module`. |
| `coreApi` | Required. The major version of `core-api` that the plugin was built for. It is an integer of 1 or more. |
| `modes` | The run modes where the module works, from `local`, `github-actions` and `service`. A `module` needs at least one. |
| `configKeys` | The names of the config blocks that the module owns. The default is an empty list. |
| `provides` | What the package gives. All lists are empty by default. |
| `replaces` | Items of another pack that this plugin replaces. The default is an empty list. |

The four kinds are:

| Kind | Has code | What it holds |
|---|---|---|
| `module` | Yes | Adapters, an ID and a provider. |
| `prompt-pack` | No | Prompts, roles and skills. |
| `best-practices-pack` | No | Best practices files. |
| `content-pack` | No | Prompts, roles, skills, review checks and presets of a company. |

The keys of `provides` are:

| Key | Content |
|---|---|
| `adapters` | A list of objects `{ port, id }`. The `port` is one of the names in `PORT_NAMES`. |
| `prompts`, `roles`, `skills` | Lists of names. A name becomes a file or folder name, so it has only letters, digits, `.`, `_` and `-`, and starts with a letter or a digit. |
| `reviewChecks` | A list of objects with `id`, `description`, `prompt`, `role` and `appliesTo`. The key `appliesTo` is a list of globs and the default is `["**/*"]`. A review check can only add findings. The `role` must be the role of the prompt, else `core-engine` does not start. |
| `commands` | A list of command names. |

An entry of `replaces` looks like `prompt:<id>`, `role:<id>` or `skill:<name>`. For example, `prompt:write-spec` replaces the prompt `write-spec` of the pack.

### Errors of the manifest

The schema reports each unknown key with its own path. This helps you to find the mistake. For example, the path `provides.reviewChecks.0.baz` says that the first review check has an unknown key `baz`. The schema also rejects an unknown `kind` and a `coreApi` that is not an integer. A `module` without `id` or without a mode is an error at the path `id` or `modes`.

## What the loader checks

The plugin loader of `core-engine` runs these checks in order. The first problem stops the load of that plugin, and the other plugins still load.

Figure: the checks of the plugin loader for one package.

```mermaid
flowchart TB
  PKG[package.json with the field railhand]:::data --> M[ManifestSchema]:::core
  M --> Z[zod major version equals the one of core-api]:::core
  Z --> C[coreApi equals the major of the engine]:::core
  C --> I[import the default export]:::core
  I --> P[ModuleProviderSchema]:::core
  P --> D[provider id equals manifest id]:::core
  D --> OK[plugin loaded]:::done
  M -->|any check fails| ERR[start error with the package name]:::blocked
  Z --> ERR
  C --> ERR
  I --> ERR
  P --> ERR
  D --> ERR
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: blue is a check of the core, yellow is a file, teal is the result and red is a start error.

| Step | Check | Start error code |
|---|---|---|
| 1 | The field `railhand` passes `ManifestSchema`. | `plugin-manifest` |
| 2 | The `zod` of the plugin has the same major version as the `zod` of `core-api`. | `zod-version` |
| 3 | A module only: `coreApi` equals the major version of the engine, which is 1. | `core-api` |
| 4 | A module only: the file can be imported. | `plugin-import` |
| 5 | A module only: the default export passes `ModuleProviderSchema`. | `plugin-provider` |
| 6 | A module only: the `id` of the provider equals the `id` of the manifest. | `plugin-provider` |

A pack has no code, so only the steps 1 and 2 apply to it. Because of step 2, a module lists `zod` as a peer dependency with the same major version as `core-api`.

## The provider

The provider is an object with four members. The default export of the main file must be this object.

| Member | Meaning |
|---|---|
| `id` | The module ID. It must equal `id` in the manifest. |
| `configSchema` | A `zod` schema of the blocks in `configKeys`. It is a strict object with one key for each config key. |
| `create(config, ctx)` | Gets the checked config and the [module context](module-context.md). Returns a `ModuleInstance`. |
| `check(instance)` | Gets the result of `create`. It writes nothing, for example it reads the current user. Returns a `CheckResult`. |

The type `ModuleProvider<C>` describes this object. The schema `ModuleProviderSchema` checks only the shape at run time. It allows extra keys. It checks `configSchema` with its `safeParse` method, so a `zod` schema from another copy of `zod` passes.

The next example is a complete small provider:

```ts
import type { ModuleProvider, Notifier } from '@railhand/core-api';
import { z } from 'zod';

const ConfigSchema = z.strictObject({
  customNotifier: z.strictObject({ prefix: z.string().default('note') }).default({ prefix: 'note' }),
});
type Config = z.infer<typeof ConfigSchema>;

const provider: ModuleProvider<Config> = {
  id: 'custom-notifier',
  configSchema: ConfigSchema,
  create(config, ctx) {
    const notifier: Notifier = {
      id: 'custom-notifier',
      notify(n) {
        ctx.logger.info(`${config.customNotifier.prefix}: ${n.title}`);
        return Promise.resolve();
      },
    };
    return Promise.resolve({ adapters: [{ port: 'Notifier', id: 'custom-notifier', adapter: notifier }] });
  },
  check() {
    return Promise.resolve({ ok: true, message: 'custom-notifier: ready' });
  },
};

export default provider;
```

A block that is missing in the config gets the default of the schema. A key that holds a secret names an environment variable. Never add a key for the secret value.

## What create returns

The function `create` returns a `ModuleInstance`. The instance has these members:

| Member | Type | Meaning |
|---|---|---|
| `adapters` | `AdapterInstance[]` | The adapters of the module. |
| `commands?` | `ModuleCommand[]` | Extra CLI commands of the module. |
| `settings?` | `SettingsProvider[]` | Sections of the page "Settings". |

An `AdapterInstance` is `{ port, id, adapter }`. The type of `adapter` follows the value of `port`, so the compiler checks that a `CodeHost` adapter really has the methods of `CodeHost`. The `id` is the adapter ID of the manifest. A module can return many adapters of one port. The `github` module makes one `CodeHost` for each entry of `codeHosts`.

A `ModuleCommand` is `{ name, description, run(args, io) }`. The `name` comes from `provides.commands`. The function `run` returns the exit code. The object `io` has `out(text)` and `err(text)`.

A `CheckResult` is `{ ok, message, warnings? }`. The warnings are problems that do not stop the start. A failed check can also throw an `OrchError`.

## Module settings

A module can give sections to the page "Settings" in `ModuleInstance.settings`. A section describes a form as data, and the core and the web page show it. A module never gives HTML, a script, a style or a URL. The core checks every view, routes the calls and writes the YAML.

A `SettingsProvider` has these members:

| Member | Meaning |
|---|---|
| `id` | `<module id>.<name>`, for example `atlassian.jira-workflow`. |
| `title`, `description?` | The text of the section. |
| `configPaths` | Dotted patterns of the config that the section edits. A `*` is exactly one segment. |
| `actions` | The declared actions, as `SettingsActionDecl` values. |
| `changesEffect` | What `changes` does outside, as a `SettingsEffect`. |
| `open(input, signal)` | Returns the first `SettingsView`. |
| `run(actionId, input, signal)` | Runs a declared action and returns a new view. |
| `changes(input, signal)` | Returns the `ConfigChange` values and messages. A message with the level `error` stops Generate. |

A view has the format `SETTINGS_FORMAT`, which is 1. It lists elements of ten types: `group`, `text`, `number`, `toggle`, `select`, `multiselect`, `mapping`, `rows`, `info` and `action`. The function `parseSettingsView(value, actionIds)` checks a view. It returns `{ ok: true, view }` or `{ ok: false, issues }`, and each issue has a `path` and a `message`.

| Limit | Value |
|---|---|
| Elements in a view | 500 |
| Options in one element | 2000 |
| Rows in a `rows` element | 200 |
| Characters in one text | 2000 |
| Characters in an ID | 1 to 100 |

The schemas `SettingsDraftSchema` and `ConfigChangeSchema` check the values of a form and a change of the config. A path of a `ConfigChange` has 1 to 8 segments.

## Next steps

- [Module context](module-context.md)
- [Write a custom module](../../core-engine/docs/guide/write-a-custom-module.md)
- [Config and plugins](../../core-engine/docs/internals/config-and-plugins.md)
