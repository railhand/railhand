---
technology: spring-boot
versionModel: minor
lines: ["3.5", "4.0", "4.1", "4.2"]
latest: "4.2.1"
checked: "2027-01-02"
updated: "2027-01-02"
---
# Spring Boot: index

Rules for Spring Boot applications. The web rules are written for Spring MVC (servlet), and reactive code also has the `webflux` rules. The version line is the first two numbers of the Spring Boot version.

| File | Spring Framework | Latest open-source patch | Open-source support ends |
|---|---|---|---|
| `3.5.md` | 6.2 | 3.5.16 | ended 2026-06-30 |
| `4.0.md` | 7.0 | 4.0.11 | 2026-12-31 |
| `4.1.md` | 7.0 | 4.1.4 | 2027-07-31 |
| `4.2.md` | 7.1 | 4.2.1 | 2027-12-31 |

`common.md` has the rules for all four lines. Versions older than 3.5 have no file and no open-source support. Check the official support page for end dates, because they can change.

## How to find the version of a repository

- Maven: the version of the parent `spring-boot-starter-parent`, or of the imported `spring-boot-dependencies` BOM. It can be a property.
- Gradle: the version of the plugin `org.springframework.boot` in the build files, in `settings.gradle(.kts)` or in `gradle/libs.versions.toml`.
- A version of Spring Framework is not the Boot version. Use the Boot version to select the file.

## Change log

- 2026-10-31: first version from the public Spring Boot documentation and release notes.
- 2026-11-28: fact checks. Added the line 4.2 on 2026-11-22.
- 2027-01-02: latest release 4.2.1, new patch releases of 4.0 and 4.1, rules reviewed, how to find the version.
