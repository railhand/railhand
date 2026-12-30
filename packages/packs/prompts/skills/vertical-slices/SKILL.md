---
name: vertical-slices
description: Use when you split a story into parts or review a split. Gives the split rules, vertical slices, prefactoring first, expand-migrate-contract, and the size of one part.
---
# Vertical slices and the split rules

A part is one piece of work that one agent run can finish and that a person can review in one pull request.

## Rules

1. **Vertical slice.** A part delivers a small working behavior through all layers that it needs (API, logic, storage, tests). Do not make one part per layer. A part that only adds a table or only adds a controller delivers nothing that a person can see.
2. **Delivers line.** Each part starts with a `Delivers:` line that says what a person can do or see after the part is merged.
3. **Prefactoring first.** When the code is hard to change for the new behavior, the first part makes the code easy to change and keeps all behavior the same. The next part adds the behavior.
4. **Expand, migrate, contract.** A wide change of a shared name, type or contract goes in three steps. Expand: add the new form next to the old one. Migrate: move the users one part at a time. Contract: remove the old form when nobody uses it.
5. **One run.** A part fits one agent run. When a part needs more than a few files or more than one idea, split it.
6. **Diff limit.** A part stays below the diff limit of the repository (`gates.maxDiffLines`, default 1000 added plus deleted lines). Plan for about half of it.
7. **Order.** Write `dependsOn` only when a part needs the code of another part, and name that file or function. Two parts that only change the same file get no dependency, because the orchestrator orders them itself.
8. **Each part is testable.** Each part lists the test cases it needs. A part with no test case is not a part.
9. **Documentation follows the code.** Text that describes a behavior goes into the part that adds the behavior. After each merge, the documentation is true.

## Checks

- Can each part be merged alone and leave the product working?
- Does the part title name a behavior and not a layer?
- Does a part change a public contract without the expand-migrate-contract steps?
- Does a part describe a behavior that only a later part adds?
- Is any part larger than one run or the diff limit?

When a check fails, split or merge parts until all checks pass.
