---
technology: angular
versionModel: major
lines: ["21", "22"]
latest: "22.3.4"
checked: "2027-01-02"
updated: "2027-01-02"
---
# Angular: index

Rules for Angular applications: signals, change detection, dependency injection, forms, routing, HTTP, server rendering, security and tests. The version line is the major version.

- `common.md`: rules for all current lines.
- `21.md`: Angular 21 (21.0.0 in November 2025, last checked patch 21.2.28). Long-term support until June 2027.
- `22.md`: Angular 22 (22.0.0 in June 2026, latest patch 22.3.4). Active until June 2027, then long-term support until June 2028.

Angular 20 and older are no longer supported. A repository with an older version gets only `common.md`, and some rules there name APIs that its version does not have. A newer version uses the newest line of this index.

## How to find the version

Read the installed version of `@angular/core` in the lockfile. Without a lockfile, use the range in `package.json`. Do not use the version of a globally installed Angular CLI. `@angular/ssr`, `@angular/build` and `@angular/cli` have their own patch numbers, so check them separately.

## Change log

- 2027-01-02: first version with the lines 21 and 22.
