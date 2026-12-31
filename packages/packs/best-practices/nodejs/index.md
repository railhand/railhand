---
technology: nodejs
versionModel: major
lines: ["22", "24", "26"]
latest: "26.15.1"
checked: "2027-01-02"
updated: "2027-01-02"
---
# Node.js: index

Rules for Node.js runtime code and package management with npm, pnpm and Yarn. The version line is the major version of Node.js.

- `common.md`: rules for all current lines.
- `22.md`: Node.js 22 (Maintenance LTS, end of life 2027-04-30).
- `24.md`: Node.js 24 (Maintenance LTS, end of life 2028-04-30).
- `26.md`: Node.js 26 (Active LTS from 2026-10-28, end of life 2029-04-30).

Node.js 27 has no stable release yet. Older lines are not kept. A repository on an older version gets only `common.md`. Any other version without a file, such as 23 or 25, uses the newest older line.

## How to find the version

1. Read `engines.node` in `package.json`. A range such as `>=22` means that the code must run on 22, so use the lowest line of the range.
2. Without it, read `.nvmrc`, `.node-version` or `devEngines.runtime`. The names `lts/jod`, `lts/krypton` and `lts/lithium` mean 22, 24 and 26.
3. Also check the base image (`FROM node:...`) and the `node-version` of CI. Report a mismatch between these places.

## Change log

- 2027-01-02: first version with the lines 22, 24 and 26, checked against the Node.js, npm, pnpm and Yarn documentation and release notes.
