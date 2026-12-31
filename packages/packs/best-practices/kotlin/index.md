---
technology: kotlin
versionModel: minor
lines: ["2.3", "2.4", "2.5"]
latest: "2.5.0"
checked: "2027-01-02"
updated: "2027-01-02"
---
# Kotlin: index

Rules for Kotlin, mainly on the JVM. Version lines follow the first two numbers of the compiler version.

- `common.md`: rules for all current lines.
- `2.3.md`: Kotlin 2.3 (2.3.0 in December 2025, last patch 2.3.21).
- `2.4.md`: Kotlin 2.4 (2.4.0 in June 2026, latest patch 2.4.21).
- `2.5.md`: Kotlin 2.5 (2.5.0 in December 2026).

Older lines are not kept. A repository with an older Kotlin version gets only `common.md`. A newer version uses the newest line of this index.

## How to find the version

Use the version of the compiler. Read it from the Kotlin Gradle plugin (`org.jetbrains.kotlin.jvm`, `kotlin("jvm")` or another `kotlin(...)` plugin), from `kotlin.version` or the Kotlin Maven plugin, or from the Gradle version catalog. Do not use the version of `kotlin-stdlib`, `kotlin-stdlib-common` or `kotlinx-coroutines`, because these libraries can be older than the compiler.

## Change log

- 2026-10-31: first version, written from the public Kotlin documentation. A person must review it.
- 2026-11-22: fact check against the official release page. Updated the check date and the prose.
- 2026-11-28: fact check against the release page and release notes. Added the section "How to find the version".
- 2027-01-02: added the line 2.5 (Kotlin 2.5.0) and set the latest release to 2.5.0.
