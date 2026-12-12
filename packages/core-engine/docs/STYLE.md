# Style guide for the documentation

Read this page before you write or change a page in a `docs/` folder. It tells you the language rules, the colors of the diagrams and the template of a page. The command `npm run check:repo` checks most of these rules.

## Language

1. Write plain English at level B1. Use short sentences, active voice and one idea in each sentence.
2. Do not use idioms. Do not use a phrasal verb where a simple verb exists. Write "start" and not "kick off".
3. Keep each sentence under 31 words. Keep the average of a page at 20 words or less.
4. Do not use the long dash. Do not use a semicolon in prose. Code, tables and headings are not prose, so they may have these marks.
5. Explain a term when it first appears, or link to `concepts.md` of the guide.
6. Use only placeholders in examples: `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`. Write the name of an environment variable and never a secret value.
7. Name real files, keys and commands. Never write about a feature that the code does not have.
8. Warn before a step that changes something outside the computer, for example a real pull request, a real Jira issue or a cost.

## Layout of a page

Each page is about one goal. Say the goal in the first sentence.

1. A page has at most 400 lines.
2. A page starts with the H1 title. Then come one or two sentences that say what the reader can do after the page.
3. A page that is not an index ends with the section `## Next steps` with one to three links.
4. Steps are numbered lists. Each step has one action and each command is in a fenced block.
5. When a command, a path or a credential store differs by system, show three blocks: macOS, Linux and Windows.
6. Show a small example first and the full example second.
7. Use a table for facts that you compare, such as keys, modes and errors. Use text for reasons.
8. Start a YAML block with the line `# example-config` when `railhand` must accept it as a config. The check runs the block through `railhand config show` with all bundled modules. Do not mark a block that needs a plugin or another file.

This is the template of a page:

~~~markdown
# Title of the page

One or two sentences. They say what the reader can do after this page.

## First section

Text, steps and examples.

Figure: what the diagram shows.

```mermaid
flowchart LR
  A[engine]:::core --> B[module]:::module
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
```

Legend: blue is the core and green is a module.

## Next steps

- [The next page](next-page.md)
~~~

## Diagrams

Diagrams are Mermaid blocks in the Markdown file. GitHub and Obsidian draw them. Do not add image files.

1. The line before a block starts with `Figure:` and says what the diagram shows.
2. A block has at least two `classDef` lines with `fill`, `stroke` and `color`. It applies the classes to its nodes.
3. A block has at most 15 nodes. Split a bigger flow into several figures.
4. When a diagram uses colors, the text after it has a one-line legend.
5. One color means one kind of thing in every diagram. Use the palette below.

| Class | Meaning | Fill | Stroke |
|---|---|---|---|
| `core` | `core-api`, `core-engine`, `core-testkit`, a state machine, the Team Lead | `#DCE9FF` | `#3366CC` |
| `module` | a module or an adapter | `#D9F2D9` | `#2E8B2E` |
| `pack` | a pack, prompts, roles, skills | `#FFE8CC` | `#E07B00` |
| `person` | a person acts (answer, approve, review, merge) | `#EBDDFB` | `#7B3FC4` |
| `agent` | an AI agent run | `#FFD9E6` | `#D6336C` |
| `external` | Jira, GitHub, Slack, a login provider | `#E6E6E6` | `#666666` |
| `data` | a file, a config, a store | `#FFF6B3` | `#B39B00` |
| `blocked` | `BLOCKED`, an error, a stop | `#FFD6D6` | `#CC2222` |
| `done` | success, `DONE`, a passed gate | `#D4F5F0` | `#0F9D8A` |

The text color of every class is `#1A1A1A`. The fills are light and the text is dark, so the diagrams are readable in a light and in a dark theme. Copy the nine lines of this block into a diagram and keep the classes that you use:

```text
classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Figure: a module connects the engine to an external system.

```mermaid
flowchart LR
  A[core-engine]:::core --> B[github]:::module --> C[GitHub]:::external
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
```

Legend: blue is the core, green is a module and gray is an external system.

A state diagram uses the same `classDef` lines. Apply a class with `class A,B core`.

## Next steps

- [The specification of the documentation](../../../docs/spec/packages/documentation.md)
- [The README of core-engine](../README.md)
