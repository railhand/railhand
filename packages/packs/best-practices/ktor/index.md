---
technology: ktor
versionModel: major
lines: ["3"]
latest: "3.6.3"
checked: "2027-01-02"
updated: "2027-01-02"
---
# Ktor: index

Rules for Ktor servers and clients on the JVM. The version line is the first number of the Ktor version.

- `common.md`: rules for all current lines.
- `3.md`: Ktor 3 (3.0.0 in October 2024, latest release 3.6.3 of December 2026). Security releases, changed defaults and deprecated APIs.

Ktor 2 has no line file. A repository on Ktor 2 gets only `common.md`. A newer major version uses the newest line of this index.

## How to find the version

Use the version of the `io.ktor` artifacts. Read it from the version catalog (also `ktorLibs`), from a property such as `ktor_version` in `gradle.properties` or `pom.xml`, or from `io.ktor:ktor-bom`. When the artifacts have no version of their own, the version of the `io.ktor.plugin` Gradle plugin usually sets it.

## Change log

- 2027-01-02: first version, with the line 3 and the latest release 3.6.3.
