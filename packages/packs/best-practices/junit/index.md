---
technology: junit
versionModel: major
lines: ["5", "6"]
latest: "6.1.3"
checked: "2026-11-28"
updated: "2026-11-28"
---
# JUnit: index

Rules for JUnit Jupiter (the programming and extension model) and the JUnit Platform (the launcher and the engines) in tests written in Java and Kotlin. The version line is the first number of the version: `5.14.5` is line `5` and `6.1.3` is line `6`.

- `common.md`: rules that are true for both lines.
- `5.md`: JUnit 5, the line with the Java 8 baseline. The latest release is 5.14.5 (2026-11-27).
- `6.md`: JUnit 6, the current line with the Java 17 baseline. The latest release is 6.1.3 (2026-08-07).

JUnit 6.2.0-M1 (2026-11-15) is a milestone and not a final release. The pack does not use it as `latest`.

## How to find the version

Read the build files of the repository and use the first match.

- The artifact `org.junit.jupiter:junit-jupiter` (or `junit-jupiter-api`) or the bill of materials `org.junit:junit-bom`, in `pom.xml`, `build.gradle` or `build.gradle.kts`.
- The Gradle version catalog (`gradle/libs.versions.toml`), for example an entry with the module `org.junit:junit-bom`.
- A Maven property, for example `junit.version` or `junit-jupiter.version`. In a Spring Boot build the version comes from the Spring Boot dependency management, and the property name is `junit-jupiter.version`.
  In the newest patch release of each line, Spring Boot 3.5 manages JUnit 5.12.2, Spring Boot 4.0 and 4.1 manage 6.0.3, and Spring Boot 4.2 manages 6.1.3. A rule marked 6.1 needs 6.1 or newer, so it does not apply to a build that stays on 6.0.3.
- The resolved dependency tree (`mvn dependency:tree` or `gradle dependencies`), when the version is set in a parent build.

The version of the artifacts `org.junit.platform:*` is a second hint. In line 5 it starts with `1.` (for example `1.14.5`). In line 6 it is the same number as Jupiter (for example `6.1.3`).

## Owner decision

Many projects still use JUnit 5, and JUnit 6 is the current release line.

- When an agent reviews or changes existing code, it must determine the JUnit version of the repository and apply the rules of that line.
- When an agent writes new code from scratch and the requirements do not name a version, it must use the latest line (today JUnit 6).
- A repository on a version with no file of its own (for example a future 7) gets `common.md` and the newest line file of this pack.

## Change log

- 2026-11-22: first version, written from the public JUnit user guide, the release notes and the upgrade notes. Latest GA releases checked: 6.1.3 and 5.14.4. A person must review it.
- 2026-11-22: second review. Release dates and the latest versions are checked again against the JUnit release notes. Added the JUnit version that each Spring Boot line manages.
- 2026-11-28: fact check. The latest 5.x release is now 5.14.5 (2026-11-27). The Spring Boot versions are checked again and the text says that they are the versions of the newest patch release. `checked` is renewed.
