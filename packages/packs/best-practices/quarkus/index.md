---
technology: quarkus
versionModel: major
lines: ["3", "4"]
latest: "4.0.2.1"
checked: "2027-01-02"
updated: "2027-01-02"
---
# Quarkus: index

Rules for Quarkus applications in Java and Kotlin: threads, CDI, REST, data, configuration, security, native builds and tests. The version line is the first number of the Quarkus version.

- `common.md`: rules for both lines.
- `3.md`: Quarkus 3. LTS releases in support are 3.40 (until 30 September 2027) and 3.33 (until 25 March 2027).
- `4.md`: Quarkus 4 (4.0.0 in November 2026, latest patch 4.0.2.1). 4.0 is not an LTS release.

A repository with Quarkus 2 or older gets only `common.md`, and some of its rules may not fit. A newer version uses the newest line of this index.

## How to find the version

Use the version of the Quarkus platform, which is the BOM `io.quarkus.platform:quarkus-bom` (or `io.quarkus:quarkus-bom`). Read `quarkus.platform.version` in `pom.xml`, `quarkusPlatformVersion` in `gradle.properties`, or the Gradle version catalog. Do not use the version of a Quarkiverse extension, because these have their own numbers.

## Change log

- 2027-01-02: first version with the lines 3 and 4, latest release 4.0.2.1.
