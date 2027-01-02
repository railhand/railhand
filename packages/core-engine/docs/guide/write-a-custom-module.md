# Write a custom module

Use this page to write your own module, from an empty folder to a module that `railhand doctor` lists as loaded. The example is a notifier that writes one JSON line for each notification. Its files are in `packages/core-engine/docs/examples/custom-notifier/`, and the check `docs` makes sure that the code on this page equals those files.

## What a module is

A module is an npm package that gives one or more adapters to `railhand`. An adapter implements one port, which is an interface for one kind of outside work. The package has a manifest in the field `railhand` of its `package.json`. The default export of its main file is a provider. The provider makes the adapters when `railhand` starts.

Figure: the path from an idea to a loaded module.

```mermaid
flowchart TB
  subgraph S1["1. Author and Test"]
    direction LR
    IDEA(["Idea"]):::person --> PORT["Choose a port<br/>core-api interface"]:::core
    PORT --> MANIFEST["package.json<br/>railhand manifest"]:::data
    MANIFEST --> PROV["index.ts provider<br/>configSchema, create, check"]:::module
    PROV --> TEST["Contract tests<br/>core-testkit"]:::core
  end

  subgraph S2["2. Install and Verify"]
    direction LR
    INST["Install plugin<br/>plugins.dir or plugin add"]:::core --> CFG["Select in config.yaml<br/>modules block"]:::data
    CFG --> DOC(["railhand doctor: ok"]):::done
  end

  S1 -->|tests pass| S2

  style S1 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S2 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: purple is you, blue is a step with the core or its tools, yellow is a file, green is your code and teal is the result.

## Choose the port

Pick the port that matches what your module does. `core-testkit` has a contract test for each port. Run it, and you know that your adapter behaves as the engine expects.

| Port | What it does | Contract test of `core-testkit` |
|---|---|---|
| `IssueTracker` | Reads and writes stories | `describeIssueTrackerContract` |
| `StateStore` | Saves the state of a story | `describeStateStoreContract` |
| `DocsStore` | Publishes specs and documents | `describeDocsStoreContract` |
| `CodeHost` | Repositories, branches and pull requests | `describeCodeHostContract` |
| `RepoLocator` | Finds and clones repositories | `describeRepoLocatorContract` |
| `AgentRunner` | Runs one AI agent for one task | `describeAgentRunnerContract` |
| `Notifier` | Tells a person to act | `describeNotifierContract` |
| `WebUi` | The web page | `describeWebUiContract` |
| `AuthProvider` | The login of the web page | `describeAuthProviderContract` |
| `PromptStore` | Prompts, roles and skills | `describePromptStoreContract` |
| `BestPracticesProvider` | Rules for a technology | `describeBestPracticesProviderContract` |
| `CoverageReader` | Reads a coverage report | `describeCoverageReaderContract` |
| `LeadAdvisor` | Helps the Team Lead | `describeLeadAdvisorContract` |

A module can also be tested as a whole with `describeModuleProviderContract`. The example uses the port `Notifier`, because it is the smallest port: one method, `notify`.

## Create the package

1. Make an empty folder and start a package:

   ```bash
   mkdir custom-notifier
   cd custom-notifier
   npm init -y
   ```

2. Replace the `package.json` with the manifest of the next section. Write the code in a file `index.ts`. Node.js can run `.ts` files outside `node_modules`, so a plugin in `plugins.dir` needs no build step.
3. Use only the types of `core-api` and the library `zod`. A module never imports another module or `core-engine`.

## Write the manifest

The field `railhand` of `package.json` is the manifest. This is the file of the example:

<!-- from: ../examples/custom-notifier/package.json -->
```json
{
  "name": "custom-notifier-example",
  "version": "0.0.0",
  "private": true,
  "description": "Example module of the guide. A Notifier that writes one JSON line per notification to its data folder.",
  "type": "module",
  "exports": {
    ".": "./index.ts"
  },
  "peerDependencies": {
    "zod": ">=4.0.0 <5"
  },
  "railhand": {
    "kind": "module",
    "id": "custom-notifier",
    "coreApi": 1,
    "modes": ["local", "github-actions", "service"],
    "configKeys": ["customNotifier"],
    "provides": {
      "adapters": [{ "port": "Notifier", "id": "custom-notifier" }]
    }
  }
}
```

| Field | Meaning |
|---|---|
| `kind` | `module` for a module. |
| `id` | The module ID, used in `modules` of the config. |
| `coreApi` | The major version of `core-api`. Today it is `1`. |
| `modes` | The run modes where the module works. At least one. |
| `configKeys` | The names of the blocks in the config that the module owns. |
| `provides.adapters` | One entry for each adapter: the port and the adapter ID. |
| `provides.commands` | Optional. Names of commands that appear as `railhand <module id> <name>`. |

`zod` is a peer dependency. It must have the same major version as the `zod` of `core-api`, or the start stops. Your module has no other runtime dependency in this example. For `railhand plugin add`, a package with runtime dependencies names them in `bundleDependencies`, so they are inside the package. A `npm-shrinkwrap.json` works too, but npm 12 cannot make one.

## Write the provider

The provider has four parts: an `id`, a `configSchema`, `create` and `check`.

Figure: the inside of a module. The engine calls the provider, and the provider gives adapters.

```mermaid
flowchart LR
  ENG["core-engine<br/>plugin loader + runtime"]:::core

  subgraph MOD["Your module package"]
    M["package.json<br/>railhand manifest"]:::data
    S["configSchema<br/>strict Zod validation"]:::module
    C["create(config, ctx)<br/>builds adapters"]:::module
    A["Adapter<br/>implements Notifier"]:::module
    K["check(instance)<br/>read-only health check"]:::module
    C --> A
  end

  ENG -->|1. discover| M
  ENG -->|2. validate config| S
  ENG -->|3. instantiate| C
  ENG -->|4. call notify| A
  ENG -->|doctor / serve| K

  style MOD fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
```

Legend: blue is the engine, yellow is a file and green is the code of your module.

This is the file `index.ts` of the example:

<!-- from: ../examples/custom-notifier/index.ts -->
```ts
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModuleContext, ModuleProvider, Notification, Notifier } from '@railhand/core-api';
import { z } from 'zod';

/** The block `customNotifier` of the config file. The file name has no folder, so the notifier stays in its data folder. */
const ConfigSchema = z.strictObject({
  customNotifier: z
    .strictObject({
      fileName: z
        .string()
        .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Must be a file name without a folder')
        .default('notifications.jsonl'),
    })
    .default({ fileName: 'notifications.jsonl' }),
});
type Config = z.infer<typeof ConfigSchema>;

/** Writes one JSON line per notification to a file in the data folder of the module. */
class JsonLinesNotifier implements Notifier {
  readonly id = 'custom-notifier';

  private readonly ctx: ModuleContext;
  private readonly file: string;

  constructor(ctx: ModuleContext, file: string) {
    this.ctx = ctx;
    this.file = file;
  }

  async notify(notification: Notification): Promise<void> {
    const line = JSON.stringify({ at: this.ctx.clock.now().toISOString(), ...notification });
    try {
      await appendFile(this.file, `${line}\n`, 'utf8');
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw this.ctx.error('permanent', `Cannot write the notification to ${this.file}: ${reason}`);
    }
  }
}

const provider: ModuleProvider<Config> = {
  id: 'custom-notifier',
  configSchema: ConfigSchema,
  create(config, ctx) {
    const notifier = new JsonLinesNotifier(ctx, join(ctx.dataDir, config.customNotifier.fileName));
    return Promise.resolve({ adapters: [{ port: 'Notifier', id: 'custom-notifier', adapter: notifier }] });
  },
  check() {
    return Promise.resolve({ ok: true, message: 'custom-notifier: ready, the check writes nothing' });
  },
};

export default provider;
```

- `configSchema` is a strict `zod` object. Its keys are the `configKeys` of the manifest. Give each key a default when you can. When the block has required keys, the start stops if the config has no such block.
- `create(config, ctx)` gets the checked block and the module context. It returns the adapters.
- `check(instance)` is called by `railhand doctor` and `serve` with the result of `create`. It reports `ok` or not and gives a short message. It must write nothing.

A key that holds a secret must end with `Env` and name an environment variable. Never add a key for the secret itself.

## Use ModuleContext

The engine gives every module a `ModuleContext`. Use it for all work with the outside world, so the engine can mask secrets, stop calls and test your code.

Figure: where `ModuleContext` fits between the engine and your module.

```mermaid
flowchart LR
  ENG["core-engine<br/>creates context"]:::core --> MOD["Your module<br/>adapter code"]:::module

  subgraph OUT["Mediated through ModuleContext"]
    H["ctx.http<br/>timeout + retries"]:::external
    V["ctx.secrets + ctx.logger<br/>env vars, masked logs"]:::data
    P["ctx.exec + ctx.fs<br/>spawn, atomic writes, dataDir"]:::external
    R["ctx.error<br/>typed OrchError to Team Lead"]:::blocked
  end

  MOD --> H
  MOD --> V
  MOD --> P
  MOD --> R

  style OUT fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: blue is the engine, green is your module, yellow is a secret store, gray is an outside call and red is an error.

| Member | Use it for |
|---|---|
| `ctx.mode` | The run mode. |
| `ctx.logger` | Log lines. The engine masks secrets in them. |
| `ctx.http` | HTTP calls with a time limit, retries and a mapped error. |
| `ctx.secrets.get('NAME')` | The value of an environment variable. The value is then masked in every log. |
| `ctx.clock` | The time. Never call `Date.now()`. |
| `ctx.mask?.(text)` | Hides secrets in a text. Call it before you cut a text that can hold a secret. |
| `ctx.paths.hideHome(text)` | Writes the home folder as `~`. Call it for a text that goes to another system, so the account name of the computer does not go with it. |
| `ctx.error(kind, message)` | An error of the kind `transient`, `permanent`, `agent` or `unknown`. The Team Lead decides from the kind. |
| `ctx.exec(command, args)` | A program with an argument list and no shell. |
| `ctx.fs.writeFileAtomic(path, data)` | A safe write of a file. |
| `ctx.dataDir` | The private folder `<workDir>/modules/<id>/`. It exists. |

In the example, `notify` uses `ctx.clock` for the time of each line and `ctx.error('permanent', ...)` when the write fails.

## Test the module

Write the test first. `core-testkit` gives the contract tests and a fake context. This test file runs the contract of the provider and the contract of the notifier:

```ts
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Notifier } from '@railhand/core-api';
import { describeModuleProviderContract, describeNotifierContract, testModuleContext } from '@railhand/core-testkit';
import provider from './index.ts';

async function makeNotifier(): Promise<Notifier> {
  const ctx = await testModuleContext({ moduleId: 'custom-notifier' });
  const instance = await provider.create(provider.configSchema.parse({}), ctx);
  const entry = instance.adapters[0];
  if (entry?.port !== 'Notifier') throw new Error('The module gives no Notifier');
  return entry.adapter;
}

describeModuleProviderContract('custom-notifier provider', () => provider, { packageDir: dirname(fileURLToPath(import.meta.url)) });
describeNotifierContract('custom-notifier notifier', makeNotifier);
```

Run it with `node --test`. Add your own tests for what is special in your module, such as the file name and the error of a failed write. A test uses `node:test` and `node:assert/strict`. Use a fake only at the edge of your module. A fake HTTP server on `127.0.0.1` stands in for an outside system. Never call a real system in a test.

## Install the module

There are two ways. Both end in `plugins.dir`, which is `~/.railhand/plugins` by default.

1. **Copy the folder.** Put the folder of the package into `plugins.dir`:

   ```bash
   cp -R custom-notifier ~/.railhand/plugins/
   ```

2. **Use `plugin add`.** Pack the module with `npm pack`, then install the tarball:

   ```bash
   npm pack
   railhand plugin add ./custom-notifier-example-0.0.0.tgz
   ```

   The command unpacks the package into `plugins.dir`. It refuses a package with a link or a special file. It also refuses a package that does not contain one of its runtime dependencies and has no `npm-shrinkwrap.json`.

Then select the module in the config and check the setup:

```yaml
modules:
  notifiers: [custom-notifier]
customNotifier:
  fileName: notifications.jsonl
```

```bash
railhand doctor
```

The doctor lists the module in the plugin list, with the folder kind `plugins-dir`:

```text
custom-notifier-example 0.0.0 (module custom-notifier, plugins-dir)
  adapters: Notifier:custom-notifier
```

It also lists the result of the module check under "Module checks" and the module in the line "Notifiers". When the module is missing, run `railhand plugin list` and read [Troubleshooting](troubleshooting.md).

## Other plugin kinds

The manifest `kind` is one of four values. Only a `module` has code.

| Kind | Holds | Use it to |
|---|---|---|
| `module` | Adapters and a provider | Add an agent module (`AgentRunner`), a tracker setup (`IssueTracker`, `StateStore` and `DocsStore` together), a code host, a notifier and more. |
| `prompt-pack` | Prompts, roles, skills | Replace the whole pack `@railhand/prompts`. |
| `best-practices-pack` | Best practices files | Give your own rules for technologies. |
| `content-pack` | Prompts, roles, skills, review checks, presets | Share the rules of a company without code. |

### Make a best practices pack

A best practices pack is a package with Markdown files and no code. It has one folder for each technology, with the layout of the [best practices pack](../../../packs/best-practices/docs/file-format.md):

```text
best-practices/
  package.json
  kotlin/
    index.md
    common.md
    2.4.md
```

The `package.json` needs a name of your own, the manifest and the list of the folders that `npm pack` puts into the package:

```json
{
  "name": "@yourcompany/best-practices",
  "version": "1.0.0",
  "files": ["kotlin"],
  "railhand": { "kind": "best-practices-pack", "coreApi": 1 }
}
```

Install it from the folder of the pack:

```bash
npm pack
railhand plugin add ./yourcompany-best-practices-1.0.0.tgz
```

Then name the pack in the config. The module `best-practices-library` reads it in place of `@railhand/best-practices`:

```yaml
bestPracticesLibrary:
  pack: "@yourcompany/best-practices"
```

`railhand doctor` shows the folder that is read. Your pack replaces the whole library, so it has the rules for every technology that you want. To change only some rules of the default pack, use `bestPracticesLibrary.overrideDir`. To install a new version, remove the old folder in `plugins.dir`, then run `plugin add` again.

A tracker setup must give all three of its ports, because one run uses exactly one. An agent module needs the contract test `describeAgentRunnerContract`. A company module may wrap the public runner of `claude-code`. See [Customize the workflow](customize-workflow.md) for review checks and `replaces`.

## Rules to follow

- A module imports `core-api` with `import type` only. It never imports another module or `core-engine`. At run time it uses `ctx.error` and `ctx.isOrchError`.
- `zod` is a peer dependency with the same major version as the `zod` of `core-api`.
- Never put a secret in the config. Name an environment variable in a key that ends with `Env`.
- Use `ctx.http`, `ctx.exec`, `ctx.secrets` and `ctx.clock`. Do not call `fetch`, `child_process` with a shell or `Date.now()` for the work of the module.
- `check()` writes nothing and changes nothing outside.
- Two plugins must not own the same module ID or the same config key.
- A module that works in more than one mode must say so in `modes`. The start stops when the config selects it in a mode that it does not list.

## Next steps

- [Customize the workflow](customize-workflow.md)
- [Configuration](configuration.md)
- [Concepts](concepts.md)
