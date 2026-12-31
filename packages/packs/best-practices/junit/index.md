---
technology: junit
versionModel: major
lines: ["5", "6"]
latest: "6.1.3"
checked: "2027-01-02"
updated: "2027-01-02"
---
# JUnit: index

Rules for JUnit Jupiter tests in Java and Kotlin, including the use of Mockito in them. The version line is the first number of the version: `5.14.5` is line `5`.

- `common.md`: rules for both lines.
- `5.md`: JUnit 5, Java 8 baseline. Latest release 5.14.5 (2026-11-27).
- `6.md`: JUnit 6, the current line, Java 17 baseline. Latest release 6.1.3 (2026-08-07). 6.2.0-M1 is a milestone and is not used as `latest`.

## How to find the version

Use the first match.

- `org.junit:junit-bom` or `org.junit.jupiter:*` in `pom.xml`, `build.gradle(.kts)` or `gradle/libs.versions.toml`.
- A property such as `junit.version` or `junit-jupiter.version`.
- The framework BOM. Spring Boot 3.5 manages JUnit 5.12.2, 4.0 and 4.1 manage 6.0.3, and 4.2 manages 6.1.3. The property `junit-jupiter.version` overrides it.
- The resolved tree: `mvn dependency:tree` or `gradle dependencies`.

`org.junit.platform:*` versions start with `1.` in line 5 and match Jupiter in line 6.

## Owner decision

- For existing code, find the version of the repository and apply the rules of that line.
- For new code with no required version, use the latest line (today JUnit 6).
- A version with no file (for example a future 7) gets `common.md` and the newest line file.

## Change log

- 2026-11-22: first version, written from the public JUnit user guide, the release notes and the upgrade notes. Latest GA releases checked: 6.1.3 and 5.14.4. A person must review it.
- 2026-11-22: second review. Release dates and the latest versions are checked again against the JUnit release notes. Added the JUnit version that each Spring Boot line manages.
- 2026-11-28: fact check. The latest 5.x release is now 5.14.5 (2026-11-27). The Spring Boot versions are checked again and the text says that they are the versions of the newest patch release. `checked` is renewed.
- 2027-01-02: latest releases and Spring Boot managed versions checked again. Shorter text.
