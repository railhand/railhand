# Roles and skills

Use this page to learn what each role and each skill of the pack does. After it, you can change the model, the effort or the skills of a role in the config.

## Roles

A role says who does a task. The role file has a short charter with the duties of the role and a list of things that the role must never do. The engine writes the charter at the top of each prompt file that the agent reads.

A role file has these front matter keys: `id`, `title`, `description`, `skills`, `model` and `effort`. The keys `model` and `effort` are empty in the pack. A role file cannot set a tool profile or a limit. The engine takes the tool profile from the prompt ID.

| Role | File | Title | What it is for | Default skills |
|---|---|---|---|---|
| `team-lead` | `roles/team-lead.md` | Team Lead | Reads an incident file and chooses the next action for a failed work unit. It writes no code and no documents. | none |
| `architect` | `roles/architect.md` | Architect | Learns the repository, checks requirements, asks questions, and writes and fixes the spec and the plan. It writes no production code. | `ears-criteria`, `vertical-slices`, `test-seams` |
| `developer` | `roles/developer.md` | Developer | Implements the plan, fixes gates, findings and bot comments, resolves conflicts and writes the pull request description. It never commits, pushes or calls `gh`. | `code-smells` |
| `quality-engineer` | `roles/quality-engineer.md` | Quality Engineer | Reviews the spec, the plan and the code as a cold reader. It can only reject and it never fixes a problem itself. | `code-smells`, `test-review` |

The prompts of each role are in the table of the [Prompt catalog](prompt-catalog.md). The architect has nine prompts, the developer six and the quality engineer four. The team lead has one prompt. The prompt `repair-result` has no role of its own. It uses the role of the run that it repairs.

## Skills

A skill is a folder with a `SKILL.md` file. The file has the keys `name` and `description` in its front matter. The name must equal the folder name. The description starts with "Use when" and tells the agent when to read the skill.

No prompt of the pack lists a skill in its own front matter. The skills come from the role of the prompt. The engine adds one more skill for bug stories.

| Skill | What it teaches | Who gets it |
|---|---|---|
| `code-smells` | Twelve common structure problems, such as duplicated code or feature envy, with the fix for each. A rule of the repository wins over a smell. The skill folder also has a `references/` folder with examples. | The roles `developer` and `quality-engineer`, so all their prompts |
| `test-review` | How to find missing, empty, skipped and disabled tests, tests that depend on the code details, and expected values that the test computes like the code. | The role `quality-engineer` |
| `ears-criteria` | How to write an acceptance criterion in the EARS form, with one `SHALL` and concrete values. | The role `architect` |
| `vertical-slices` | The rules to split a story into parts. A part is a vertical slice, starts with a `Delivers:` line and fits one run. | The role `architect` |
| `test-seams` | How to choose where tests attach to the code. Use an existing seam, use the highest seam that shows the behavior and use as few seams as possible. | The role `architect` |
| `bug-fix-test-first` | The steps of a bug fix. Write a test that fails for the reported reason, then make the smallest fix. | Added by the engine to the developer prompts of a bug story |

For a bug story, the engine adds `bug-fix-test-first` to six prompts: `implement-part`, `fix-gate`, `fix-findings`, `resolve-conflicts`, `handle-pr-comment` and `write-pr-description`. A feature story does not get it.

Figure: which role gets which skill.

```mermaid
flowchart LR
  ARC[architect]:::pack --> EARS[ears-criteria]:::data
  ARC --> VS[vertical-slices]:::data
  ARC --> TS[test-seams]:::data
  DEV[developer]:::pack --> CS[code-smells]:::data
  QE[quality-engineer]:::pack --> CS
  QE --> TR[test-review]:::data
  TL[team-lead]:::pack
  ENG[engine, bug story only]:::core -->|adds| BUG[bug-fix-test-first]:::data
  BUG --> DEV
  CFG[config roles.id.skills]:::data -->|adds| DEV
  CFG -->|adds| QE
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
```

Legend: orange is a role, yellow is a skill or a config key and blue is the engine. The role `team-lead` has no skill.

The reviewer does not get `ears-criteria` by default, even when it reads acceptance criteria. You can add it with the config key `roles.quality-engineer.skills`.

## Review pairs

A writer must not review its own work. The pack gives a writer prompt and its reviewer prompt different roles. The start check of the engine fails when a pair has the same role.

| Writer prompt | Reviewer prompt | Writer role | Reviewer role |
|---|---|---|---|
| `write-spec` | `review-spec` | architect | quality-engineer |
| `write-plan` | `review-plan` | architect | quality-engineer |
| `implement-part` | `review-code-spec` | developer | quality-engineer |
| `implement-part` | `review-code-standards` | developer | quality-engineer |

The error code is `role-pair`. The same idea applies to the review checks of a plugin. A review check must not use the role `developer`, and its prompt must have the output schema `findings`.

## Change a role in the config

The config key `roles.<id>` changes one role for your team. It has three keys:

- The key `roles.<id>.model` sets the model of the role.
- The key `roles.<id>.effort` sets the effort of the role.
- The key `roles.<id>.skills` adds skills to the role.

This example gives the quality engineer a stronger model and one more skill:

```yaml
# example-config
roles:
  quality-engineer:
    model: my-review-model
    effort: high
    skills: [ears-criteria]
```

The engine decides the model and the effort with the first value that is not empty. The order is the same for both keys.

| Order | Source |
|---|---|
| 1 | `roles.<id>.model` or `roles.<id>.effort` in the config |
| 2 | The key `model` or `effort` in the role file |
| 3 | `agent.model` or `agent.effort` in the config |

The word `default` ends the search and passes nothing, so the agent module uses its own value. An empty text asks the next source.

The skills follow other rules:

- The skills of `roles.<id>.skills` come after the skills of the role file, without repeats.
- The engine joins the skills of the role and the skills of the prompt, with the role skills first.
- A name that does not exist stops the start with the error code `skill-missing`. An unknown role in `roles` stops it with `config-role`.

The config changes the role for all of its prompts. To change only one prompt, override the prompt file. The page [Override prompts](override-prompts.md) shows how. For the run itself, see [Agent runs](../../../core-engine/docs/internals/agent-runs.md).

## Next steps

- [Override prompts](override-prompts.md)
- [Customize the workflow](../../../core-engine/docs/guide/customize-workflow.md)
- [Agent runs](../../../core-engine/docs/internals/agent-runs.md)
