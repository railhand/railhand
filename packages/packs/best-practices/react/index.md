---
technology: react
versionModel: major
lines: ["18", "19"]
latest: "19.3.1"
checked: "2027-01-02"
updated: "2027-01-02"
---
# React: index

Rules for React components and apps: hooks, state, rendering, forms, server features, security, accessibility and tests with Testing Library. The version line is the major version.

- `common.md`: rules for all current lines.
- `18.md`: React 18 (18.0 in March 2022, last release 18.3.1).
- `19.md`: React 19 (19.0 in December 2024, latest release 19.3.1).

Older lines are not kept. A repository with React 17 or older gets only `common.md`. A newer major uses the newest line of this index.

## How to find the version

Read the installed version of `react` from the lock file, or its range in `package.json`. In a monorepo, read it for each package, and check the workspace or pnpm catalog. The `peerDependencies` of a library give the oldest version that its code must support. A Next.js App Router app uses a React build inside `next`, so read the `next` version too.

## Change log

- 2027-01-02: first version with the lines 18 and 19, latest release 19.3.1.
