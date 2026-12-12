# Overview of core-api

Read this page to learn what the package `@railhand/core-api` holds and who uses it. After it, you can find the page for each part of the contract.

## What the package is

The program `railhand` has a core and many plugins. A plugin can be a tracker, a code host or an AI agent. All of them must agree on the same data and the same interfaces. The package `@railhand/core-api` holds this agreement and nothing else.

The contract is a separate package for two reasons. A module can use it without the engine. A change of the contract is also easy to see and to review.

The package has almost no logic. It has types, interfaces, `zod` schemas, type guards and a few small pure helpers. It depends only on `zod`. It has no config, reads no secret and calls no outside system. Its `package.json` has no `railhand` field, so the plugin loader never treats it as a plugin.

A breaking change of a port, of the plugin interface or of an output schema needs a new major version. A new field is added as an optional field, so the major version stays 1.

## Who uses the contract

The engine imports the package at run time. A module imports only types, with `import type`, and never imports another module or `core-engine`. At run time a module uses the `ModuleContext` object that the engine gives to it. A pack has no code and only names the major version of `core-api` that it needs.

Figure: who depends on core-api and how.

```mermaid
flowchart LR
  ENG[core-engine]:::core -->|imports at run time| API[core-api: types, ports, schemas]:::core
  MOD[module]:::module -->|import type only| API
  PACK[prompt pack or best practices pack]:::pack -->|manifest field coreApi| API
  TK[core-testkit]:::core -->|fakes and contract tests| API
  ENG -->|gives| CTX[ModuleContext object]:::core
  CTX -->|used at run time| MOD
  API -->|depends on| ZOD[zod library]:::external
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
```

Legend: blue is the core, green is a module, orange is a pack and gray is a library.

## The parts of the package

Each part has one source file or folder. The pages of this folder explain the parts in detail.

| Part | Main names | Source | Page |
|---|---|---|---|
| Domain types | `StoryKind`, `StoryState`, `PartState`, `Severity`, `GateId`, `GateStatus`, `ErrorKind`, `RunMode`, `RepoRef`, `TrackerUser` | `src/domain.ts` | This page |
| Ports | 13 interfaces, from `IssueTracker` to `LeadAdvisor`, and `PORT_NAMES` | `src/ports/*.ts` | [ports.md](ports.md) |
| Manifest and provider | `ManifestSchema`, `ModuleProviderSchema`, `ModuleProvider`, `ModuleInstance`, `AdapterInstance` | `src/manifest.ts`, `src/module.ts` | [manifest-and-provider.md](manifest-and-provider.md) |
| Module settings | `SettingsProvider`, `parseSettingsView`, `SettingsDraftSchema`, `ConfigChangeSchema` | `src/settings.ts` | [manifest-and-provider.md](manifest-and-provider.md) |
| Module context | `ModuleContext` and its parts | `src/context.ts` | [module-context.md](module-context.md) |
| Errors | `OrchError`, `isOrchError`, `errorFromHttp`, `errorMessage`, `errorCode` | `src/errors.ts` | [errors-and-schemas.md](errors-and-schemas.md) |
| Output schemas | `outputSchemas` and one schema for each ID | `src/schemas/*.ts` | [errors-and-schemas.md](errors-and-schemas.md) |
| Records | `StoryRecordSchema`, `PartRecordSchema`, `parseStoryRecord` | `src/records.ts` | [errors-and-schemas.md](errors-and-schemas.md) |
| Coverage model | `CoverageModelSchema`, `CoverageReader` | `src/coverage.ts` | [errors-and-schemas.md](errors-and-schemas.md) |
| Control API | `ControlApi` and its types | `src/control.ts` | This page |

The file `src/index.ts` only re-exports these names. The folder `schemas/` has one generated JSON Schema file for each output schema.

## Domain types

The domain types are unions of string literals. Each one has a list constant and a `zod` schema with the same values. For example, `StoryKind` has `STORY_KINDS` and `StoryKindSchema`.

| Type | Values |
|---|---|
| `StoryKind` | `feature`, `bug`, `review`, `pr-fix` |
| `StoryState` | `ANALYZING`, `NEEDS_REFINEMENT`, `SPEC_DRAFTING`, `SPEC_REVIEW`, `PLANNING`, `IMPLEMENTING`, `HUMAN_REVIEW`, `REVIEWING`, `REVIEWED`, `BLOCKED`, `CANCELLED`, `DONE` |
| `PartState` | `PLANNING`, `PLAN_REVIEW`, `PLANNED`, `CODING`, `GATES`, `AI_REVIEW`, `FIXING`, `PR_REVIEW`, `REBASING`, `HUMAN_REVIEW`, `DONE`, `BLOCKED`, `CANCELLED` |
| `Severity` | `CRITICAL`, `HIGH`, `MEDIUM`, `LOW` |
| `GateId` | `0`, `1`, `2`, `3`, `4`, `5`, `6` |
| `GateStatus` | `PASSED`, `FAILED`, `NOT_VERIFIED`, `ERROR` |
| `ErrorKind` | `transient`, `permanent`, `agent`, `unknown` |
| `RunMode` | `local`, `github-actions`, `service` |

Two small interfaces are shared by many ports. A `RepoRef` is `{ hostId, owner, name }` and is printed as `host:owner/name`. A `TrackerUser` is `{ id, name, email? }`. The meaning of the states is in [Processing workflow](../../core-engine/docs/guide/processing-workflow.md).

The package also has three small helpers for this data:

| Helper | What it does |
|---|---|
| `assertNever(x)` | Ends an exhaustive `switch`. The compiler reports a missing case. |
| `formatRepoRef(ref)` | Prints a `RepoRef` as `host:owner/name`. |
| `parseRepoRef(text)` | Reads `host:owner/name`. It returns `undefined` for other text, and for `.` or `..` as owner or name. |

```ts
import { formatRepoRef, parseRepoRef } from '@railhand/core-api';

const ref = parseRepoRef('github:yourcompany/shop');
// ref is { hostId: 'github', owner: 'yourcompany', name: 'shop' }
console.log(ref === undefined ? 'not a repository' : formatRepoRef(ref));
```

## The control API

The interface `ControlApi` is the only way a UI plugin talks to the core. The engine implements it. The module `web-ui` receives it in `WebUi.start`. All text in the answers is already masked, so a UI never sees a secret.

| Method | What it does |
|---|---|
| `listStories(filter)` | Lists the stories as `StorySummary` values. The filter has `owner?` and `attention?`. |
| `queue()` | Lists the ready units in order as `QueueEntry` values. |
| `listFailures(filter)` | Lists at most 200 failure records. The filter has `open?`, `story?` and `sinceHours?`. |
| `getFailure(id)` | Gives one failure with its log excerpt and history, or `undefined`. |
| `status()` | Gives the `ProcessStatus`: start time, uptime, last crash, kill switch, breakers, module checks and last polls. |
| `addIssue(input, user)` | Adds a story from a key, a URL, a story file path or a pull request URL. |
| `act(key, action, user)` | Runs `check`, `cancel` or `resume` on a story. |
| `setKillSwitch(on, user)` | Turns the kill switch on or off. |
| `currentTrackerUser(user)` | Gives the tracker account of a logged-in person, or `undefined`. |
| `settings?` | The calls of the page "Settings" as `SettingsControl`. A core without module settings leaves it out. |

The `user` argument is an `AuthUser`, which the `AuthProvider` made at login. The type `ProcessStatus` has the optional field `setupMode`, which is `true` while `railhand serve --setup` runs.

## Next steps

- [Ports](ports.md)
- [Manifest and provider](manifest-and-provider.md)
- [Write a custom module](../../core-engine/docs/guide/write-a-custom-module.md)
