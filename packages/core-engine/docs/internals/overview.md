# Engine overview

This page shows how `core-engine` is built from the inside. After it, you can find the folder of any engine part, and you know how one tick of the engine runs.

## Layers

The engine is one layer in a stack of packages. A lower layer never depends on a higher one.

Figure: the packages in layers, and which package uses which.

```mermaid
flowchart LR
  API[core-api: ports, types, schemas]:::core
  ENG[core-engine]:::core
  TK[core-testkit]:::core
  MOD[modules]:::module
  PACK[packs: prompts, best practices]:::pack
  CLI[cli: the command railhand]:::core
  ENG --> API
  TK --> API
  MOD --> API
  CLI --> ENG
  CLI --> MOD
  CLI --> PACK
  MOD -.->|tests| TK
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
```

Legend: blue is the core, green is a module and orange is a pack.

These rules keep the layers clean:

- Package `core-engine` depends only on `core-api`, `zod` and `yaml`.
- The engine never imports a module. A module reaches the engine only through the ports of `core-api`.
- A module imports `core-api` for types only. At run time it gets helpers from `ModuleContext`.
- A pack has no code. The engine reads its files.

## Folders of `src/`

Each folder has one job. The last column names the page of this folder that explains the part.

| Folder | Job | Page |
|---|---|---|
| `config/` | Load the config from arguments, environment, files and presets. Check it with the schema | [Config and plugins](config-and-plugins.md) |
| `plugins/` | Find plugins, build the registry, run the start checks, create the modules | [Config and plugins](config-and-plugins.md) |
| `settings/` | The host of the page "Settings" in the web UI | [Config and plugins](config-and-plugins.md) |
| `workflow/` | The pure state machines. They decide the next actions | [Workflow](workflow.md) |
| `actions/` | The executor. It is the only code that runs actions and writes | [Workflow](workflow.md) |
| `gates/` | Gates 0 to 6 | [Quality gates](quality-gates.md) |
| `knowledge/` | Repository knowledge, the profile and its approval | [Knowledge](knowledge.md) |
| `runs/`, `prompts/` | One agent run, the sandbox, prompts, roles and skills | [Agent runs](agent-runs.md) |
| `lead/` | The Team Lead: failures, priority, health, budget | [Team Lead](team-lead.md) |
| `platform/`, `log/`, `work/`, `repos/` | Processes, files, logs, the work folder, the lock, related repositories | [Platform](platform.md) |
| `notify/` | The `console` notifier and the dispatcher | [Platform](platform.md) |
| `engine/` | The composition root, `observe`, the tick and the control API | This page |
| `cli/`, `commands/`, `serve/` | The commands, the `serve` loop and `run-once` | [Platform](platform.md) |

## The composition root

The function `createOrchestrator` is the one place that builds the engine. It takes the config, the registry, the clock, the mode and the live adapters of the started modules. It has no global state and no dependency injection container. Each service gets what it needs through its constructor.

Figure: what `createOrchestrator` builds.

```mermaid
flowchart TB
  CFG[config and registry]:::data --> BUILD[createOrchestrator]:::core
  AD[adapters of the live modules]:::module --> BUILD
  BUILD --> EXEC[ActionExecutor]:::core
  BUILD --> SVC[services: units, gates, knowledge, profiles]:::core
  BUILD --> LEAD[Team Lead runtime: advisor and breakers]:::core
  BUILD --> NOTE[notifier: console first, then the others]:::core
  BUILD --> LOC[repository locator and names]:::core
  EXEC --> SVC
  EXEC --> PORTS[tracker, docs, state store, code hosts]:::module
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: blue is the core, green is a module and yellow is a config.

The start code that calls it is in `src/cli/main.ts` and `src/cli/runtime.ts`. It first runs `prepareStart` (config and registry), then `startModules` (create and check the modules), and then `createOrchestrator`. [Config and plugins](config-and-plugins.md) explains the first two calls.

## One tick

A tick is one pass of the engine over all active stories. The command `serve` runs a tick after each poll. The command `run-once` runs ticks until no work is due. A tick also runs when a unit ends, and when a request file arrives.

Figure: the steps of one tick.

```mermaid
flowchart TB
  subgraph S1["1. Drain, Observe and Decide"]
    direction LR
    REQ["Drain requests/ +<br/>accept new starts"]:::data --> OBS["Observe active stories<br/>read ports (no writes)"]:::core
    OBS --> DEC["decide() (pure)<br/>split instant vs unit starts"]:::core
    DEC --> INST["Run instant actions<br/>collect ready units"]:::core
  end

  subgraph S2["2. Team Lead Schedule and Background Runs"]
    direction LR
    SNAP["Build LeadSnapshot"]:::core --> LEAD["decideLead() (pure)<br/>failures, breakers, priority"]:::core
    LEAD --> BG["Run Lead actions +<br/>start background units"]:::agent
    BG --> WAKE(["Unit saves outcome<br/>and calls wake()"]):::done
  end

  S1 -->|ready units| S2

  style S1 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S2 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: blue is the core, yellow is a file, pink is a work unit such as an agent run and green is the end of a unit.

The code is in `src/engine/orchestrator.ts` (`#tickOnce`), `src/engine/tick-run.ts` (`TickRunner`) and `src/engine/tick.ts`. These facts matter when you change it:

1. `observe` is the only code that reads the ports for a tick. It reads the code host only for a part that has a pull request.
2. The actions of `decide` are split in two groups. Instant actions run in the tick. Unit starts (`run-unit`, `prepare-knowledge`, `run-gates` and `run-code-gates`) never run by themselves.
3. The Team Lead picks which unit starts. A started unit runs in the background, so a tick never waits for an agent.
4. The tick does not start a unit that ended after the tick began. The tick read its stories before, so it does not know the result yet. The next tick starts from the saved outcome.
5. Ticks never overlap. The method `wake()` asks for one more tick, and many calls count as one.
6. A story that `observe` cannot read is skipped and logged. The other stories go on.

## Rules that hold in all parts

- The state machines (`workflow/`, `lead/`) are pure. They get the clock time as a parameter and do no I/O.
- Only the executor writes to the ports, the files and the run log. Each external write has an idempotency key.
- The state is saved before and after each external write, so a restart is safe.
- A work unit saves its result as an outcome file. The next tick reads it. A result is never kept only in memory.
- Logic gets a `Clock` and never calls `Date.now()` or `setTimeout`.
- A log line, a failure text and a notification pass through the `Masker`.

## Next steps

- [Workflow](workflow.md)
- [Config and plugins](config-and-plugins.md)
- [Architecture of the guide](../guide/architecture.md)
