---
technology: kotlin
versionModel: minor
lines: ["2.3", "2.4"]
latest: "2.4.21"
checked: "2026-11-28"
updated: "2026-11-28"
---
# Kotlin: index

Rules for Kotlin on the JVM. Version lines follow the minor number of the compiler (`2.3`, `2.4`).

- `common.md`: rules that are true for all current lines.
- `2.3.md`: Kotlin 2.3 (language release 2.3.0 in December 2025).
- `2.4.md`: Kotlin 2.4 (language release 2.4.0 in June 2026). The latest checked release is 2.4.21 (October 2026). Kotlin 2.5.0 is planned for December 2026 and has no line yet.

Older lines are not kept. A repository with an older Kotlin version gets only `common.md`. A newer version uses the newest line of this index.

## How to find the version

The version of Kotlin is the version of the compiler. Read it from the Kotlin Gradle plugin (`org.jetbrains.kotlin.jvm` or `kotlin("jvm")`), from `kotlin.version` or the Kotlin Maven plugin, or from the Gradle version catalog. Do not use the version of `kotlin-stdlib`, `kotlin-stdlib-common` or `kotlinx-coroutines`. These libraries can be older than the compiler, for example Kotlin 2.3 with `kotlinx-coroutines` 1.10 and `kotlin-stdlib-common` 1.9. Such a project is on line `2.3` and gets `common.md` and `2.3.md`. A wrong version like `1.9` or `1.10` is not a line of this pack, and the project would get only `common.md`.

## Change log

- 2026-10-31: first version, written from the public Kotlin documentation. A person must review it.
- 2026-11-22: fact check against the official release page. The lines, the latest release and the version model are right. Updated the check date and the prose.
- 2026-11-28: fact check against the official release page and release notes. The lines, the latest release 2.4.21 and the plan for 2.5.0 in December 2026 are right. Updated the check date.
- 2026-11-28: added the section "How to find the version" (the line is the compiler version, not the version of the standard library or coroutines).
