---
technology: javascript
versionModel: major
lines: ["2024", "2025", "2026"]
latest: "2026"
checked: "2027-01-02"
updated: "2027-01-02"
---
# JavaScript: index

Rules for the ECMAScript language and the web platform APIs that runtimes share. The version line is the edition year of the ECMAScript standard (ECMA-262).

- `common.md`: rules that are true for all current lines.
- `2024.md`: ECMAScript 2024 (15th edition).
- `2025.md`: ECMAScript 2025 (16th edition).
- `2026.md`: ECMAScript 2026 (17th edition, June 2026). It is the newest published standard on 2027-01-02. ECMAScript 2027 is still a draft.

## Find the version of a repository

1. Use the edition year that a repository file states, for example `es2025` in `lib` or `target` of `tsconfig.json`, or a year in `ecmaVersion` of the ESLint config. The values `esnext` and `latest` state no edition.
2. A runtime version alone does not state an edition. The engine then takes the newest line, so check the runtime before you use a new feature. As a guide, Node.js 22 covers ECMAScript 2024, Node.js 24 covers 2025, and Node.js 26 covers 2026 except `Math.sumPrecise`.
3. For browser code, check each new feature against the browser list of the project.

## Change log

- 2026-10-31: first version, written from public TC39 and ECMA-262 information. A person must review it.
- 2026-11-22: fact check. ES2026 is the published standard (17th edition, June 2026). `checked` is now 2026-11-22.
- 2026-11-22: removed the sentence about ECMAScript 2027, because it will be out of date soon.
- 2026-11-28: third fact check against the published 17th edition (June 2026) and the TC39 list of finished proposals. Editions, lines and the latest line are correct. `checked` is now 2026-11-28.
- 2027-01-02: fact check of editions and lines. Added how to find the version of a repository and the runtime guide.
