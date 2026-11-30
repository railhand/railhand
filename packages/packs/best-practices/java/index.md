---
technology: java
versionModel: major
lines: ["21", "25"]
latest: "25"
checked: "2026-11-28"
updated: "2026-11-28"
---
# Java: index

Rules for Java. The version line is the major number of the JDK.

- `common.md`: rules that are true for all current lines.
- `21.md`: Java 21, long-term support (LTS), released in September 2023.
- `25.md`: Java 25, LTS, released in September 2025. It also holds the features that arrived in Java 22 to 24.

The latest line of this pack is 25, the newest LTS. Java 26 (released 2026-03-17) and Java 27 (released 2026-09-15) are short-term releases and have no file of their own. A repository that uses 26 or 27 gets `common.md` and `25.md` (the engine uses the newest older line). `25.md` names the facts that change in Java 26 and 27. The next LTS is Java 29, planned for September 2027. When a person adds `29.md`, add the line to `lines` and set `latest` to `29`.

## Change log

- 2026-10-31: first version, written from the public OpenJDK and Oracle documentation. A person must review it.
- 2026-11-22: fact-check fixes. A file for a new LTS is `29.md`, not `27.md`. Release dates of Java 26 and 27 added. `checked` is renewed.
- 2026-10-31: `latest` is `25`, so that the latest line of the index always has a file (AC-2101.3).
- 2026-11-28: fact check. Release dates of Java 26 and 27 and the plan for Java 29 are confirmed. `checked` is renewed.
