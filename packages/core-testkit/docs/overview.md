# Overview of core-testkit

This page shows what `@railhand/core-testkit` gives you. After it, you know which part to use when you test a `railhand` module and which page to read next.

## What the package is

`core-testkit` is a test library for `railhand`. A module is a plugin that connects `railhand` to one outside system. It gives the engine one or more adapters. An adapter implements a port, which is an interface of `core-api`, such as `IssueTracker` or `Notifier`.

The engine trusts every adapter of a port. So every adapter must pass the same checks. This package holds those checks, and it also holds fakes. A fake lets a test run without a real GitHub, Jira or AI agent.

The package is a dev dependency. Users of `railhand` never get it. Some parts need `git` on the `PATH`, namely `FakeCodeHost`, the patches of `FakeAgentRunner` and `runGit`. The package has no config, no credentials and no `railhand` manifest field, so the plugin loader never loads it.

## What it gives you

| Part | What it is | Page |
|---|---|---|
| Contract tests | One `describe<Port>Contract` function for each port. It registers `node:test` tests against your adapter. | [Contract tests](contract-tests.md) |
| Fakes | In-memory adapters, such as `FakeNotifier` and `FakeCodeHost`, and `FakeAgentRunner`, which replays a scenario file. | [Fakes](fakes.md) |
| Fake HTTP server | `startFakeHttp` starts a server on `127.0.0.1` with routes that you define. | [Fake HTTP server](fake-http.md) |
| Helpers | `testModuleContext`, `fixedClock`, `tempDir`, `blockExternalFetch`, `runGit` and builders of valid test data. | This page |

## How the parts work together

A module test has three jobs. It runs the contract of each port that the module gives. It tests the special rules of the module. It never calls a real system.

Figure: how a test of a module uses the parts of core-testkit.

```mermaid
flowchart LR
  T[your test file]:::module --> CT[describe contract function]:::core
  CT -->|calls the factory| AD[your adapter]:::module
  T --> CX[testModuleContext]:::core
  CX -->|gives ctx| AD
  AD -->|ctx.http| FH[fake HTTP server]:::core
  T --> FK[fakes of other ports]:::core
  T --> HP[clock, temp folder, builders]:::core
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
```

Legend: blue is `core-testkit` and green is your code.

## Run a first contract test

The smallest test checks the provider of a module. This is the test file of the `desktop` module in this repository:

```ts
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeModuleProviderContract } from '@railhand/core-testkit';
import provider from '../src/index.ts';

const packageDir = dirname(dirname(fileURLToPath(import.meta.url)));

describeModuleProviderContract('desktop module provider contract', () => provider, { packageDir });
```

The factory `() => provider` gives the default export of the module. The option `packageDir` is the folder with the `package.json` of the module. Run the file from the root of this repository:

```bash
node --test --conditions=source packages/modules/desktop/test/provider.test.ts
```

In your own plugin project, run `node --test` on the file. The flag `--conditions=source` makes Node.js read the TypeScript source of the workspace packages, so only this repository needs it. The next page lists all contract tests and their options.

## The helpers

The helpers have no page of their own. Each one is short.

| Name | What it does |
|---|---|
| `await testModuleContext(options?)` | Makes a `ModuleContext` for the tests of a module. Options are `mode`, `moduleId`, `secrets`, `clock`, `dataDir` and `home`. Its `http` uses the global `fetch` and never retries. Its `exec` starts a program without a shell. It has a `logs` list with every line of the logger. |
| `fixedClock(iso)` | A `Clock` that starts at the UTC time `iso`. The call `advance(ms)` moves it and ends all pending `sleep` calls. |
| `tempDir(t?)` | Makes a temp folder. With a test context `t`, it is removed when that test ends. Without `t`, it is removed when the process ends. |
| `blockExternalFetch()` | Makes the global `fetch` throw for every host except `127.0.0.1`. It returns a function that puts the old `fetch` back. |
| `runGit(args, options?)` | Runs `git` with an argument list, no shell and no user config. A failure is an `OrchError`. |
| `buildStoryRecord`, `buildNotification` and more | Make valid test data. Each takes an `overrides` object. |
| `CallLog` | The record of calls that each fake keeps as `calls`. |

A test context has no secrets unless you give them. Put a fake value in `secrets`, and the module reads it with `ctx.secrets.get(name)`. Never write a real token in a test.

## Rules for tests with the kit

1. Test first. Write the failing test, see it fail, then write the code.
2. Use a fake only at a port seam. File system and `git` are real, in temp folders.
3. Call no real system. A test that needs HTTP uses the fake HTTP server.
4. Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.

For a full module with its own test, see [Write a custom module](../../core-engine/docs/guide/write-a-custom-module.md).

## Next steps

- [Contract tests](contract-tests.md)
- [Fakes](fakes.md)
- [Fake HTTP server](fake-http.md)
