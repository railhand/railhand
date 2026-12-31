---
technology: gradle
versionModel: major
lines: ["8", "9"]
latest: "9.9.4"
checked: "2027-01-02"
updated: "2027-01-02"
---
# Gradle: index

Rules for Gradle builds in the Kotlin DSL and the Groovy DSL. The version line is the first number of the Gradle version. Most examples are in the Kotlin DSL, and the rules apply to Groovy too.

- `common.md`: rules for all lines. API names are those of 8.14 and newer.
- `8.md`: Gradle 8, first released in February 2023. The last 8.14 patch is 8.14.9 (2026-12-10).
- `9.md`: Gradle 9, first released on 2025-07-31. The latest release is 9.9.4 (2026-12-10).

Gradle 10 is not released. A repository that uses it gets `9.md`. A repository with Gradle 7 or older gets only `common.md`.

## How to find the version

Read `distributionUrl` in `gradle/wrapper/gradle-wrapper.properties`. For example, `gradle-8.14.9-bin.zip` means version 8.14.9. Without a wrapper, read the `gradle-version` input of `gradle/actions/setup-gradle` or the build image in CI. Do not use the version of Kotlin, Spring Boot or the Android Gradle plugin.

## Change log

- 2027-01-02: first version with the lines 8 and 9, checked against the Gradle user manual, release notes and security advisories.
