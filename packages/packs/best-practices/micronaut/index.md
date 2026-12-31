---
technology: micronaut
versionModel: major
lines: ["4", "5"]
latest: "5.2.11"
checked: "2027-01-02"
updated: "2027-01-02"
---
# Micronaut: index

Rules for Micronaut applications in Java and Kotlin. The version line is the major number of the Micronaut platform.

- `common.md`: rules for both lines. A repository on Micronaut 3 or older gets only this file, which is written for 4 and 5.
- `4.md`: Micronaut 4, Java 17 or newer (latest checked platform 4.10.28).
- `5.md`: Micronaut 5, Java 25 or newer (5.0 in May 2026, latest checked platform 5.2.11).

## How to find the version

Use the version of the Micronaut platform, not of a single module.

- Gradle: `micronautVersion` in `gradle.properties`, `micronaut { version(...) }` in the build script, or the version catalog.
- Maven: the version of the parent `io.micronaut.platform:micronaut-parent` or the property `micronaut.version`.

Do not use the version of an `io.micronaut` artifact such as `micronaut-core`. The modules have their own numbers, for example core 5.3 is out while the latest platform is 5.2.

## Change log

- 2027-01-02: first version with the lines 4 and 5, written from the official documentation, release notes and security advisories. A person must review it.
