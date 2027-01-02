# Override prompts

Use this page to change a prompt, a role or a skill of the pack for your team. You learn the two ways to do it, the rules that a new file must follow and how to check the result.

## Choose a way

There are two ways to replace an item of the pack. Start with the override folder. It needs only files and a config key.

| Way | Items | Who is affected | Needs |
|---|---|---|---|
| Override folder | Prompts and skills | Only you | The key `prompts.overrideDir` or `skills.overrideDir` |
| Plugin with `replaces` | Prompts, roles and skills | Everyone who installs the plugin | A package with a manifest |

There is no override folder for roles. To change a role file, use a plugin. To change only the model, the effort or the skills of a role, use the config key `roles.<id>`. See [Roles and skills](roles-and-skills.md).

An override changes the behavior of the agents, so test it before you use it for real work. A weak prompt can make agents guess or skip checks. The quality gates of the engine still run, but they do not read your prompt.

## The lookup order

The engine looks for each item by its ID. The first match wins. A match replaces the whole item, not a part of it.

Figure: how the engine picks the file of one item.

```mermaid
flowchart TB
  ASK[engine asks for an item]:::core --> O{file in the override folder}:::core
  O -->|yes| FO[override file]:::data
  O -->|no| R{plugin lists it in replaces}:::core
  R -->|yes| FP[plugin file]:::module
  R -->|no| FK[pack file]:::pack
  FO --> CHK[start check]:::core
  FP --> CHK
  FK --> CHK
  CHK -->|ok| RUN[agent runs with the file]:::done
  CHK -->|problem| STOP[start stops with an error]:::blocked
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: blue is the engine, yellow is an override file, green is a plugin file, orange is the pack file, teal is a good result and red is a stop.

Two files with the same ID in one folder tree are an error. This is the error code `prompt-duplicate`, `role-duplicate` or `item-duplicate`. A plugin that gives an ID without `replaces` is also an error.

## Rules for a replacing prompt

A replacing prompt must still work with the code of the engine. The code knows the prompt only by its ID, and it passes the variables and reads the result by the output schema.

| Rule | Why |
|---|---|
| The file name equals the `id` in the front matter | The loader reads the ID from the file name. |
| The front matter has only the keys `id`, `version`, `description`, `role`, `skills`, `outputSchema` and `variables` | An unknown key is an error. |
| Keep the same `outputSchema` as the original | The workflow reads the result as this schema. A plugin or an override file that changes it stops the start with `item-schema`. |
| Keep the same variables | The engine gives only known variables. Each `{{name}}` in the text must be in the `variables` list. Each listed name must be a known variable. |
| Use a role that exists | An unknown role is an error. |
| Keep the review pairs | A reviewer prompt must have another role than the prompt that it reviews. |
| Keep the required phrases | See the next paragraph. |

The required phrases are the three lines of the heading "Rules for every run" and the key sentences of the prompt. The key sentences are in the file `test/required-phrases.yaml` of the pack. One example is the `planProblem` field of `implement-part`. The pack tests check these phrases only for the pack, so nothing checks your file. The engine still expects the behavior. For example, it expects `result.json` as the only output. The engine adds its own notice about untrusted input to each run, but keep the line in your file too.

The pack limit of 150 lines for a prompt is also a good aim for your file. The engine does not check it.

## Override a prompt step by step

This example changes the text of the prompt `write-pr-description` for your own computer.

1. Make a folder for your files. Use a path in your home folder.

   ```bash
   mkdir -p ~/team-prompts
   ```

2. Name the folder in the config. The path may start with `~`.

   ```yaml
   # example-config
   prompts:
     overrideDir: ~/team-prompts
   ```

   The folder must exist. `railhand` does not start when the path names no folder, so create the folder first.

3. Copy the file of the original prompt into the folder. The original is the file `prompts/pr/write-pr-description.md` in the pack. In this repository, the pack is in the folder `packages/packs/prompts`. The new name must be the prompt ID. The file may be directly in the folder or in a group folder.

   ```bash
   cp packages/packs/prompts/prompts/pr/write-pr-description.md ~/team-prompts/
   ```

4. Keep the front matter and change only the text below it. Raise `version` when the meaning changes. The front matter of the example looks like this:

   ```markdown
   ---
   id: write-pr-description
   version: 2
   description: Writes the title and the description of a pull request for one part
   role: developer
   skills: []
   outputSchema: pr-description
   variables: [specPart, diff, gateResults]
   ---
   Text of your prompt with {{specPart}}, {{diff}} and {{gateResults}}.
   ```

5. Keep the three lines of "Rules for every run" at the end of the text.
6. Check the result with the commands in the next section.

Your file runs for every story that uses this config. Other people get it only when they use the same folder and the same config key.

## Override a skill

A skill override is a folder. The folder name is the skill name, and it has a `SKILL.md` file. Make the folder `~/team-skills` before you name it in the config, because `railhand` does not start without it.

```yaml
# example-config
skills:
  overrideDir: ~/team-skills
```

Put the new skill in `~/team-skills/code-smells/SKILL.md`. These rules apply:

- The key `name` in the front matter must equal the folder name.
- The key `description` must exist.
- The file has at most 500 lines.
- The folder must pass a secret scan with `gitleaks dir`.
- Your folder replaces the whole skill. Copy the `references/` folder too when the skill has one.

## Replace an item with a plugin

Use a plugin when a whole team must get the change, or when you want to replace a role. The plugin is a package with the manifest kind `content-pack`. The field `replaces` lists the items as `prompt:<id>`, `role:<id>` or `skill:<name>`. The package must also contain each item.

This is a small `package.json` for a plugin that replaces the prompt `write-spec`:

```json
{
  "name": "yourcompany-railhand-prompts",
  "version": "1.0.0",
  "type": "module",
  "railhand": {
    "kind": "content-pack",
    "coreApi": 1,
    "provides": { "prompts": ["write-spec"] },
    "replaces": ["prompt:write-spec"]
  }
}
```

The prompt file is `prompts/spec/write-spec.md` in the package. A role file is `roles/<id>.md` and a skill is `skills/<name>/SKILL.md`. Install the package with this command, or copy its folder into the folder `plugins.dir`:

```bash
railhand plugin add <tarball | name@version>
```

The start check stops with an error in these cases:

| Error code | Cause |
|---|---|
| `item-replace-missing` | The pack has no item with this ID. |
| `item-replaced-twice` | Two plugins replace the same item. |
| `item-duplicate` | A plugin gives an item that the pack has, and it does not list it in `replaces`. |
| `item-schema` | A replacing prompt has another `outputSchema` than the original. |
| `item-missing` | The manifest names an item, but the package has no file for it. |

## Check the result

Run these two commands after each change. They do not start an agent.

```bash
railhand plugin list
railhand doctor
```

The command `railhand plugin list` prints each plugin with its version and hash, the items that it gives and replaces, and a list of the files in the override folders. Your override file must be in the list under `override files:`. The command `railhand doctor` runs the start check and prints each problem.

These are common messages and their fixes:

| Message part | Fix |
|---|---|
| `uses {{x}}, which is not in its variables list` | Add the name to `variables`, or remove the placeholder. |
| `lists the variable x, which the code does not provide` | Use a known variable name. |
| `uses the unknown role` | Use one of the four roles of the pack. |
| `uses the unknown output schema` | Use the `outputSchema` of the original prompt. |
| `is not the file name` | Make the `id` equal to the file name. |
| `have the same role` | Give the reviewer another role than the writer. |

Each agent run also writes the prompt ID and the hash of the prompt and of each skill to its run log. You can use it to see which file ran.

## Next steps

- [Roles and skills](roles-and-skills.md)
- [Prompt catalog](prompt-catalog.md)
- [Customize the workflow](../../../core-engine/docs/guide/customize-workflow.md)
