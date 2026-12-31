---
technology: typescript
versionModel: minor
lines: ["5.9", "6.0", "7.0", "7.1"]
latest: "7.1.2"
checked: "2027-01-02"
updated: "2027-01-02"
---
# TypeScript: index

Rules for TypeScript. The version line is the first two numbers of the `typescript` package, for example `6.0` for 6.0.3.

- `common.md`: rules that are true for all current lines.
- `5.9.md`: TypeScript 5.9, the last 5.x line.
- `6.0.md`: TypeScript 6.0 (March 2026), the bridge release to 7.0. It has the same API as 5.9.
- `7.0.md`: TypeScript 7.0, the native compiler written in Go. It has no stable API.
- `7.1.md`: TypeScript 7.1 (December 2026), with a new API, content mappers and `es2026`.

The latest checked release is 7.1.2.

## How to find the version of a repository

- Take the installed version from the lock file (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock` or `bun.lock`). A range such as `^5.4.0` in `package.json` can install a newer line.
- Some projects install two versions. Then `typescript` is an alias of `@typescript/typescript6` for tools, and `@typescript/native` is an alias of `typescript` 7. Use the line of the compiler that the build and type check scripts run.
- A version older than 5.9 has no line file and gets only `common.md`.

## Change log

- 2026-10-31: first version, written from the public TypeScript documentation and release notes. A person must review it.
- 2026-11-22: fact check against the official release notes. The latest release is still 7.0.2. TypeScript 7.1 is in beta (since 2026-10-20) and is not a line yet.
- 2026-11-28: third fact check. The latest release is still 7.0.2 and 7.1 is still in beta. The dates and the line descriptions are correct. `checked` is now 2026-11-28.
- 2027-01-02: added the line 7.1 (7.1.2 was released on 2026-12-17) and how to find the version of a repository.
