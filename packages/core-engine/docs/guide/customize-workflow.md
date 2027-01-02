# Customize the workflow

Use this page to change how `railhand` works for your team. It shows six levels, from a simple setting to a change of the code, so you can pick the smallest one that does the job.

## Choose the right level

Start with level 1. Go to the next level only when the level before cannot do what you need.

| Level | Change | Needs code |
|---|---|---|
| 1 | Settings in the config: limits, gates, review, notify, Team Lead, knowledge | no |
| 2 | `extraContext`: one text that goes into every prompt | no |
| 3 | Override folders for prompts and skills, and `roles` in the config | files only |
| 4 | Plugins: `replaces` and review checks | a package, with code or without |
| 5 | A team preset with `extends` | no |
| 6 | A change of the code of `core-engine` | yes |

Figure: the six levels as layers. Each layer below needs more work than the layer above.

```mermaid
flowchart TB
  subgraph S1["Start Here: Config and Local Files (no code)"]
    direction LR
    L1["1. Settings<br/>limits, gates, review"]:::done --> L2["2. extraContext<br/>global prompt rules"]:::done
    L2 --> L3["3. Override folders<br/>prompts, skills, roles"]:::pack
  end

  subgraph S2["Scale Up: Packages and Core Changes"]
    direction LR
    L4["4. Plugins<br/>replaces + reviewChecks"]:::module --> L5["5. Team preset<br/>share via extends"]:::data
    L5 --> L6["6. Core code<br/>src/workflow/"]:::blocked
  end

  S1 -->|need shared or deeper change| S2

  style S1 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S2 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: teal is a config change, orange is a file change, green is a plugin, yellow is a shared file and red is a change of the code.

Figure: which level do I need.

```mermaid
flowchart TD
  Q1{a number or a switch in the config}:::core -->|yes| A1[level 1 settings]:::done
  Q1 -->|no| Q2{one sentence for every agent run}:::core
  Q2 -->|yes| A2[level 2 extraContext]:::done
  Q2 -->|no| Q3{other words in a prompt, role or skill}:::core
  Q3 -->|yes| A3[level 3 override folders]:::pack
  Q3 -->|no| Q4{a new check or a replaced item in a package}:::core
  Q4 -->|yes| A4[level 4 plugins]:::module
  Q4 -->|no| A6[level 6 change the code]:::blocked
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: blue is a question, teal is a config change, orange is a file change, green is a plugin and red is a change of the code. Level 5 does not change behavior. It only shares the result of the levels 1 to 4 with a team.

This table maps a wish to the place to change. Each row names a key, a prompt ID, a role ID or a file that exists:

| I want to | Change |
|---|---|
| Allow more fix rounds before a part is blocked | `limits.maxFixRounds` |
| Work on more parts or runs at the same time | `limits.maxParallelParts` and `limits.maxParallelRuns` |
| Raise the coverage of new code | `gates.newCodeCoverage` |
| Allow a bigger diff | `gates.maxDiffLines` |
| Require another section in a feature spec | `gates.spec.sections.feature` (your list replaces the default list) |
| Post fewer review comments | `review.minSeverity` and `review.maxComments` |
| Send the reminder later | `notify.reminderWorkingDays` |
| Tell every agent a rule of your company | `extraContext` |
| Change the text of the spec writer | The prompt `write-spec` in `prompts.overrideDir` |
| Use another model for the developer | `roles.developer.model` |
| Teach the quality engineer a new skill | `roles.quality-engineer.skills` and a folder in `skills.overrideDir` |
| Add an AI review of your own rules | `reviewChecks` in the manifest of a plugin |
| Share the settings of a team | `extends` in the config file |
| Change a state or a step | The files in `packages/core-engine/src/workflow/` |

## Change settings

Level 1 needs only the config file. The blocks are `limits`, `gates`, `review`, `notify`, `teamLead` and `knowledge`. Every key with its default is in [Configuration](configuration.md#core-keys). This example allows two parts at the same time and a stricter coverage:

```yaml
# example-config
limits:
  maxParallelParts: 2
  maxParallelRuns: 2
gates:
  newCodeCoverage: 95
```

Check the result with `railhand config show`. In `github-actions` mode, `limits.maxParallelRuns` must equal `max-parallel` of the workflow.

## Add context to every prompt

The key `extraContext` is a text. `railhand` adds it to every prompt, after the untrusted-input notice. Use it for rules that apply to all work, such as the language of the comments or a banned library:

```yaml
# example-config
extraContext: |
  Write all code comments in English.
  Do not add a new dependency without a note in the pull request.
```

Keep it short. Do not put secrets or long texts in it. The text goes to every agent run and costs tokens each time.

## Change prompts roles and skills

A prompt tells the agent what to do. A role is the setup of one agent run. A skill is a folder with a `SKILL.md` file. The pack `@railhand/prompts` gives 21 prompts, four roles (`team-lead`, `architect`, `developer` and `quality-engineer`) and six skills.

1. **Change a prompt or a skill with a file.** Make a folder and name it in the config. `railhand` does not start when a named folder does not exist:

   ```yaml
   # example-config
   prompts:
     overrideDir: ~/.railhand/prompts
   skills:
     overrideDir: ~/.railhand/skills
   ```

   Copy the file of the prompt from the pack, for example `write-spec.md`, into the folder. The name of the file is the ID of the prompt. A skill is a folder with the name of the skill and a `SKILL.md` file inside. The file in your folder wins over the pack. A prompt file can be in a sub-folder of any depth, so keep no other `.md` files in the prompt folder. A file or a folder can also be a link, for example to your dotfiles. Folders that start with `.` are not read.
2. **Keep the header of the file.** The start stops when a prompt uses a variable that is not in its `variables` list, or when its `role` or `outputSchema` is unknown. Do not rename a variable. Change only the text.
3. **Change a role with the config.** There is no folder for roles. Use the key `roles.<role id>`:

   ```yaml
   # example-config
   roles:
     developer:
       model: my-fast-model
       effort: high
       skills: [test-seams]
   ```

   An empty `model` or `effort` asks the next level: the file of the role, then `agent.model` and `agent.effort`. The word `default` passes nothing.
4. **Check the result.** Run `railhand plugin list` and `railhand doctor`. Both print the pack with its hash. The run log of each agent run has the prompt ID, its hash and the hash of each skill, so you can see which file ran.

A writer and its reviewer must use different roles, for example `write-spec` and `review-spec`. The start stops when they use the same role.

## Add review checks

A review check is an extra AI review in Gate 6. It can only add findings. It cannot approve a change. A plugin gives it in the field `provides.reviewChecks` of its manifest:

```json
{
  "railhand": {
    "kind": "content-pack",
    "coreApi": 1,
    "provides": {
      "prompts": ["review-security-rules"],
      "reviewChecks": [
        {
          "id": "security-rules",
          "description": "Checks the rules of our security team",
          "prompt": "review-security-rules",
          "role": "quality-engineer",
          "appliesTo": ["src/**"]
        }
      ]
    }
  }
}
```

The check runs when at least one changed file matches `appliesTo`. Its role must not be `developer`. The package also holds the prompt file with the ID `review-security-rules`. The `role` in the manifest and the `role` of the prompt must be the same. This also holds when a file in `prompts.overrideDir` or a plugin with `replaces` replaces the prompt. The prompt must have the output schema `findings` and may use only the variables `specPart`, `diff`, `gateResults`, `reviewTarget`, `repoKnowledge`, `leadHint` and `extraContext`. The start stops when the prompt is missing or breaks one of these rules. Install the package with `railhand plugin add`, or put it in a sub-folder of `plugins.dir`.

A plugin can also replace a prompt, a role or a skill of the pack with the key `replaces` in its manifest, for example `prompt:write-spec`. The replacing prompt must keep the `outputSchema` of the original. A change by a plugin applies to all who install it. A change in an override folder applies to you only.

## Share a team preset

A team shares its settings in a YAML file that other config files extend. See [Presets with extends](configuration.md#presets-with-extends) for the rules:

```yaml
extends: ~/team/railhand-base.yaml
user:
  name: jdoe
```

The parent has the levels 1 and 2. A content pack can also give presets by ID. A preset by ID cannot set `modules` or `plugins.dir`.

## Change the code

Change the code only when no other level works, for example for a new state, a new step or a new gate. The workflow is code and it is small and pure:

1. Read `AGENTS.md` of the repository and of `packages/core-engine`.
2. Write a failing test first. The tests of the rules are in `packages/core-engine/test/workflow/`.
3. Change the rule files. The state machines are in `packages/core-engine/src/workflow/`. A new kind of action goes into `actions.ts`, and then into the tables `HANDLERS` (`src/actions/executor.ts`) and `META` (`src/actions/action-meta.ts`). `tsc` fails when one is missing.
4. Run the checks of the package:

   ```bash
   npm run typecheck -w @railhand/core-engine
   npx eslint packages/core-engine
   npm test -w @railhand/core-engine
   npm run check:repo
   ```

A change of a port, of the plugin interface or of an output schema is a new major version of `core-api`. Plan it with care.

## What config cannot change

These parts are code on purpose:

- The state machines of a story, a part and a review request, and the order of the steps.
- The gate numbers 0 to 6 and the rule that an AI review can only reject.
- The rule that only the Team Lead starts, stops and retries work.
- The sandbox of an agent run and its list of allowed variables.
- The rule that `railhand` opens draft pull requests only and never merges.
- The rule that a writer never reviews its own output.

## Next steps

- [Configuration](configuration.md)
- [Processing workflow](processing-workflow.md)
- [The README of core-engine](../../README.md)
