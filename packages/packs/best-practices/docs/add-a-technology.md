# Add a technology or a version line

Use this page to add a new technology or a new version line to the pack, to check the files and to get them reviewed. You need a clone of the `railhand` repository and the file format from [Format of a library file](file-format.md).

## The path in short

Figure: the path from an idea to a checked and reviewed library file.

```mermaid
flowchart TB
  A[idea for a new technology or a new line]:::person --> B[write the files by hand]:::pack
  A --> C[or run best-practices update]:::agent
  C --> D
  B --> D[register the folder in package.json and helpers.ts]:::data
  D --> E[run the tests and the repository checks]:::core
  E -->|finding| F[fix the finding]:::blocked
  F --> E
  E -->|no finding| G[open a pull request]:::person
  G --> H[review steps by a person]:::person
  H -->|change needed| B
  H -->|approved| I[checked and reviewed library file]:::done
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: purple is a person, orange is a file written by hand, pink is an agent run, yellow is a shared file, blue is a check, red is a finding. Teal is the good end.

## Before you start

Set up the repository as the file `AGENTS.md` says. Use Node.js 24.12 or newer:

```bash
export PATH=/opt/homebrew/bin:$PATH   # only when your default Node.js is older than 24.12
npm ci --ignore-scripts
```

Do not run `npm install`. The pack needs no new dependency.

Use only public official sources, such as the documentation and the release notes of the technology. Write each rule in your own words.

## Add a new technology

The pack has 19 technologies now. The specification `docs/spec/packages/best-practices-pack.md` lists exactly these 19. A new technology changes the specification, so ask Kiryl before you start.

1. **Choose the folder name.** Use the name that the knowledge step writes in `profile.md` for this technology, in lower case. The engine picks the folder by this name.
2. **Choose the version model.** Use `minor` when a line is two numbers, such as `3.15`. Use `major` when a line is the first number, such as `25`.
3. **Make the folder.** Add `<technology>/index.md`, `<technology>/common.md` and one file for each line. Follow [Format of a library file](file-format.md).
4. **Add the folder to `files`.** Edit `packages/packs/best-practices/package.json` and add one line to the list `files`. Read the file again before you edit it.
5. **Add the folder to `TECHNOLOGIES`.** Edit `packages/packs/best-practices/test/helpers.ts` and add one entry with the `folder`, the `tech` part of the rule IDs and the `model`. Until you do this, a TC-2101 test fails for the new folder.
6. **Add the name to the prompt.** Add it to the list in the prompts `analyze-repository.md` and `refresh-knowledge.md` in `packages/packs/prompts/prompts/knowledge/`, say which version the agent writes, raise the `version` of both prompts and update the phrase in `packages/packs/prompts/test/required-phrases.yaml`. The test TC-2105 checks the names. Without this step, the agent can write another name in `profile.md`, and the repository gets no rules.
7. **Update the counts.** The files `README.md`, `AGENTS.md`, `docs/overview.md`, `package.json` (the description) and this page, and the packs row of the root `README.md`, name the number of technologies or list them. Update them.

## Add a new version line

1. Add the file `<line>.md` to the folder of the technology. Use the IDs `BP-<TECH>-<LINE>-NNN`.
2. Open `index.md`. Add the line at the end of `lines`, because the order is oldest first.
3. Set `latest` to the newest checked release and set `checked` and `updated` to today.
4. Add a line to the section `## Change log` of `index.md`.
5. Check the rules of `common.md`. A rule that is no longer true for all lines moves into the files of the lines.

To retire an old line, move its file to `<technology>/history/` and remove the line from `lines`. The library ignores the folder `history`. The test `TC-2102` reads `fixtures/technologies.json` and the build files of the fixture repositories. When a fixture uses the retired line, change the fixtures too.

## Change a rule

1. Edit the rule at its place. Keep its ID.
2. Add a new rule at the end of the file with the next free number. Never reuse the number of a removed rule. When the advice moves to another topic, remove the old rule and give the new one the next free number.
3. Set `updated` in the front matter and add a line to `## Change log`. The knowledge step merges a repository again only when `updated` changes.

## Keep the files compact

A repository gets `common.md` and one line file of each technology, and every agent run reads them. So keep `common.md` at most about 12 KB and a line file at most about 8 KB. The hard limit of one file is 20 KB. Remove a rule that a good model follows anyway or that a compiler or a linter reports.

## Write the files with the agent

You can ask an agent to write or refresh the files. This is optional. The agent searches the web, so it uses a real agent run and it costs money. A person must still review the result.

1. Use the mode `local`. Use an agent module that has web search.
2. Point the library to the folder of the pack in your clone. The installed pack is read only, so `update` fails without this key:

   ```yaml
   bestPracticesLibrary:
     dir: ~/railhand/packages/packs/best-practices
   ```

3. Run the command. A new technology needs `--version`:

   ```bash
   railhand best-practices update examplelang --version 1.2
   railhand best-practices update kotlin
   railhand best-practices update --all
   ```

The command checks each file with the same checks as above, including the secret scan. It writes nothing when one file fails. It also sets `updated` and prints the `git diff` of the folder.

## Check the files

1. Run the tests of the pack. They check the structure, the IDs, the front matter, the size, links and secrets:

   ```bash
   npm run typecheck -w @railhand/best-practices
   npx eslint packages/packs/best-practices
   npm test -w @railhand/best-practices
   npm run build -w @railhand/best-practices
   ```

2. Run the repository checks. Only the findings of your own package count while other work is open:

   ```bash
   npm run check:repo
   ```

3. Run `railhand best-practices status` to see what a repository gets. It reads the knowledge of the repositories in the work folder, so at least one repository needs a `profile.md` that lists the technology:

   ```bash
   railhand best-practices status
   ```

   For each technology of a profile, it prints the line that it chose and the lines of the library. A line `MISSING` means that a file is absent. A line `OLD` means that a file is older than `bestPractices.maxAge`.

## Get the review

The tests cannot check if a rule is true. A person with knowledge of the technology reviews the pull request and writes the approval in it. The steps are in the section "Review steps" of the [README](../README.md). In short, the person checks these points:

1. The values `lines`, `latest` and `checked` agree with the official release page.
2. Each rule agrees with the official documentation. Version facts and names of options and classes need most care.
3. Each rule is useful and not a matter of taste.
4. No text is copied. Each rule is in your own words.
5. The English is plain, with no long dash, no semicolon in prose and no link.
6. The tests pass and each change has a line in `## Change log`.

## What not to do

- Do not write a link. The check rejects `http://` and `https://` anywhere in a file.
- Do not write a secret, a token or an internal company name. Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Do not copy text from a book, a blog or the documentation.
- Do not reuse the ID of a removed rule, and do not change the topic of a rule ID.
- Do not use a rule ID that is not in the pattern of its file.
- Do not weaken a test, skip a test or remove a check to make a file pass.
- Do not change `docs/spec/`. A change of the specification needs Kiryl.
- Do not skip the review. Content that no person reviewed is a draft.

## Next steps

- [Format of a library file](file-format.md)
- [Overview of the pack](overview.md)
- [Knowledge in the engine](../../../core-engine/docs/internals/knowledge.md)
