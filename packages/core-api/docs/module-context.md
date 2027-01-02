# Module context

Read this page to learn what a module may use from the core. After it, you can call HTTP, read a secret, run a program and make an error in the way the engine expects.

## What the context is

The engine gives every module one `ModuleContext` object. The module gets it as the second argument of `create`. A module uses the context for all work with the outside world. This has three results. The engine can mask secrets in every log line. The engine can stop a call that takes too long. A test can replace the context with a fake.

The package `core-api` has the type only. A module imports it with `import type`. The engine builds the real object. The package `core-testkit` has the function `testModuleContext` that builds a test version.

Figure: the members of the context and what stands behind each one.

```mermaid
flowchart LR
  MOD[your module]:::module --> CTX[ModuleContext]:::core
  CTX -->|logger| LOG[JSON log with masking]:::core
  CTX -->|http| NET[HTTP with timeout and retries]:::external
  CTX -->|secrets| SEC[environment variable or keychain]:::data
  CTX -->|exec| PRG[program with arguments and no shell]:::external
  CTX -->|fs| FILE[atomic file write]:::data
  CTX -->|dataDir| DIR[private folder of the module]:::data
  CTX -->|clock| CLK[time and sleep]:::core
  CTX -->|error| ERR[OrchError with a kind]:::blocked
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: green is your module, blue is a service of the core, gray is an outside call, yellow is a store and red is an error.

## The members

| Member | Type | Use it for |
|---|---|---|
| `mode` | `RunMode` | The run mode: `local`, `github-actions` or `service`. |
| `logger` | `ModuleLogger` | Log lines with `debug`, `info`, `warn` and `error`. Each takes a message and optional fields. |
| `http` | `ModuleHttp` | HTTP calls with `json`, `text` and `request`. |
| `secrets` | `ModuleSecrets` | `get(name)` reads a secret. |
| `clock` | `Clock` | `now()` and `sleep(ms, signal?)`. |
| `mask?` | function | `mask(text)` hides secrets in a text, as the log does. Call it before you cut a text that can hold a secret. |
| `error` | function | `error(kind, message, details?)` makes an `OrchError`. |
| `isOrchError` | function | `isOrchError(value)` is a type guard for an `OrchError`. |
| `fs` | `ModuleFs` | `writeFileAtomic(path, data, options?)` writes a file safely. |
| `records` | object | `parseStoryRecord(json)` checks a story record. |
| `exec` | function | `exec(command, args, options?)` runs a program. |
| `paths` | `ModulePaths` | `home`, `tmp` and `expand(path)`. |
| `dataDir` | `string` | The private folder `<workDir>/modules/<id>/`. It exists. |
| `localModel?` | `LocalModelRef` | The local server of the config block `localModel` (`provider` and `baseUrl`). Set only for the module that `modules.agent` names. |
| `bestPracticesPackDir?` | function | `bestPracticesPackDir(packageName)` gives the folder of a loaded plugin of the kind `best-practices-pack`, also one in `plugins.dir`. It gives `undefined` for every other name. |

## HTTP

The object `ctx.http` has three methods. They take a URL and an `HttpInit`, which is the `fetch` options plus `timeoutMs` and `retries`.

| Method | Result |
|---|---|
| `json<T>(url, init?)` | Sends the request and parses the JSON answer. |
| `text(url, init?)` | Sends the request and returns the answer text. |
| `request(url, init?)` | Returns the `Response`. Use it for binary uploads and downloads. |

All three methods use a time limit of 30 seconds. The key `timeoutMs` replaces it. They also retry a `transient` error 3 times, with a wait that grows each time and respects `Retry-After`. The key `retries` replaces the 3. An error answer throws an `OrchError`, so you never check the status code yourself.

```ts
import type { ModuleContext } from '@railhand/core-api';

async function readTitle(ctx: ModuleContext, baseUrl: string): Promise<string> {
  const token = await ctx.secrets.get('EXAMPLE_TOKEN');
  if (token === undefined) throw ctx.error('permanent', 'The variable EXAMPLE_TOKEN is not set');
  const issue = await ctx.http.json<{ title: string }>(`${baseUrl}/issues/1`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return issue.title;
}
```

Set `retries: 0` for a POST that is not idempotent. A retry would send it twice.

```ts
import type { ModuleContext } from '@railhand/core-api';

async function postComment(ctx: ModuleContext, baseUrl: string, text: string): Promise<void> {
  await ctx.http.json(`${baseUrl}/comments`, { method: 'POST', body: JSON.stringify({ text }), retries: 0 });
}
```

## Secrets

The call `ctx.secrets.get(name)` returns a promise, because a keychain call starts a process. The name is an environment variable or a keychain entry. The result is `undefined` when the secret is missing or empty. The engine registers each value for masking, so it never appears in a log.

Your config names the variable and never holds the value. A key that holds a secret ends with `Env`, for example `tokenEnv: EXAMPLE_TOKEN`.

## Clock

Logic never calls `Date.now()` or `setTimeout`. Use `ctx.clock.now()` for the time and `await ctx.clock.sleep(ms, signal)` to wait. The promise of `sleep` rejects when the signal aborts. A test can give a fixed clock, so the code stays easy to test.

## Run a program

The call `ctx.exec(command, args, options)` starts a program with an argument list and without a shell. A shell never reads the arguments.

| Option | Meaning |
|---|---|
| `cwd` | The working folder. |
| `env` | The full environment of the process. The helper never adds `process.env`. |
| `input` | Text for the standard input. |
| `timeoutMs` | A time limit. |
| `stallMs` | Stops the program when it writes nothing to stdout or stderr for this time. |
| `stallPaused` | A function that is asked when the stall time ends. While it returns `true`, the program is not stopped and the stall time starts again. |
| `signal` | An `AbortSignal`. On abort or timeout the helper stops the whole process tree. |
| `onLine` | Called for each complete output line with the line and the stream (`stdout` or `stderr`). |

The result has `exitCode`, `stdout`, `stderr`, `timedOut` and the optional `stalled`. The flag `stalled` is `true` when the program stopped because of `stallMs`.

```ts
import type { ModuleContext } from '@railhand/core-api';

async function gitVersion(ctx: ModuleContext): Promise<string> {
  const result = await ctx.exec('git', ['--version'], { timeoutMs: 10_000 });
  if (result.exitCode !== 0) throw ctx.error('permanent', result.stderr);
  return result.stdout.trim();
}
```

## Files and folders

The call `ctx.fs.writeFileAtomic(path, data, { mode? })` writes a temp file in the same folder, flushes it and renames it. A reader sees the old or the new content and never a part of it. It makes the folder when it is missing. Text is written as UTF-8 with LF and bytes are written as they are. Use `mode: 0o600` for a token file.

The object `ctx.paths` has the home folder `home`, the temp folder `tmp` and `expand(path)`. The function `expand` turns `~` into the home folder and `/` into the separator of the system.

The folder `ctx.dataDir` is private to your module. Keep your own files there, for example a cache.

## Errors and records

The call `ctx.error(kind, message, details?)` makes an `OrchError` and sets the ID of your module as its `system`. Throw it when a step fails. The kind decides what the Team Lead does. See [Errors and schemas](errors-and-schemas.md) for the four kinds.

The guard `ctx.isOrchError(value)` is true for an `OrchError`, also for one from another copy of `core-api`. Use it in a `catch` block. The call `ctx.records.parseStoryRecord(json)` returns a `StoryRecord` or an `OrchError`. It never throws.

```ts
import type { ModuleContext, StoryRecord } from '@railhand/core-api';

function readRecord(ctx: ModuleContext, text: string): StoryRecord {
  const record = ctx.records.parseStoryRecord(JSON.parse(text));
  if (ctx.isOrchError(record)) throw record;
  return record;
}
```

Because of these helpers, a module needs no runtime import of `core-api`.

Mask a text before you cut it. A cut can divide a secret, and the engine does not find a part of a secret. The member is optional, so write `(ctx.mask?.(text) ?? text).slice(0, 300)`.

## Next steps

- [Errors and schemas](errors-and-schemas.md)
- [Manifest and provider](manifest-and-provider.md)
- [Write a custom module](../../core-engine/docs/guide/write-a-custom-module.md)
