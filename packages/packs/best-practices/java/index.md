---
technology: java
versionModel: major
lines: ["17", "21", "25"]
latest: "25"
checked: "2027-01-02"
updated: "2027-01-02"
---
# Java: index

Rules for Java. The version line is the major number of the JDK.

- `common.md`: rules for all lines. A repository older than Java 17 gets only this file.
- `17.md`: Java 17, long-term support (LTS), September 2021. Also used for 18 to 20.
- `21.md`: Java 21, LTS, September 2023. Also used for 22 to 24.
- `25.md`: Java 25, LTS, September 2025. Also used for 26 and 27.

Java 26 (2026-03-17) and Java 27 (2026-09-15) are short-term releases without a file of their own. Java 28 is planned for 2027-03-09. The next LTS is Java 29, planned for September 2027. When a person adds `29.md`, add the line to `lines` and set `latest` to `29`.

To find the version of a repository, look for the compile target first, because it decides which APIs the code can use:

- Maven: `maven.compiler.release`, then `maven.compiler.target` or `java.version` (Spring Boot).
- Gradle: `options.release`, then `targetCompatibility` or the toolchain `languageVersion`.
- Without a target: `.java-version`, `.sdkmanrc`, `.tool-versions`, the CI setup or the base image in `Dockerfile`.

A value such as `1.8` means Java 8.

## Change log

- 2026-10-31: first version, written from the public OpenJDK and Oracle documentation. A person must review it.
- 2026-11-22: fact-check fixes. A file for a new LTS is `29.md`, not `27.md`. Release dates of Java 26 and 27 added. `checked` is renewed.
- 2026-10-31: `latest` is `25`, so that the latest line of the index always has a file (AC-2101.3).
- 2026-11-28: fact check. Release dates of Java 26 and 27 and the plan for Java 29 are confirmed. `checked` is renewed.
- 2027-01-02: added the line 17 and how to find the version of a repository. Release dates and the plans for 28 and 29 checked against openjdk.org.
