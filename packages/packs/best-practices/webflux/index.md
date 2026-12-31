---
technology: webflux
versionModel: minor
lines: ["6.2", "7.0", "7.1"]
latest: "7.1.1"
checked: "2027-01-02"
updated: "2027-01-02"
---
# WebFlux: index

Rules for Spring WebFlux, Project Reactor, `WebClient` and R2DBC. The version line is the major and minor number of **Spring Framework**, not of Spring Boot.

- `common.md`: rules for all lines.
- `6.2.md`: Spring Framework 6.2 (Spring Boot 3.5). Open-source support ended on 2026-06-30, last release 6.2.19.
- `7.0.md`: Spring Framework 7.0 (Spring Boot 4.0 and 4.1). Newest checked release 7.0.12.
- `7.1.md`: Spring Framework 7.1, released on 2026-11-19 (Spring Boot 4.2). Newest checked release 7.1.1.

A repository gets `common.md` and one line file. So a rule for several lines is in each of their files, with its own ID.

## How to find the version of a repository

1. Read the resolved version of `org.springframework:spring-webflux`, for example with `./gradlew dependencyInsight --dependency spring-webflux` or `./mvnw dependency:tree -Dincludes=org.springframework`. A project that only uses `WebClient` also has this artifact.
2. When you cannot run the build, map the Spring Boot version: 3.5 uses 6.2, 4.0 and 4.1 use 7.0, and 4.2 uses 7.1. A version of Spring Framework that the build sets itself wins over this map.

## Change log

- 2027-01-02: checked the releases (6.2.19, 7.0.12, 7.1.1) and added how to find the version.
- 2026-11-28: lines, dates and the Spring Boot map checked again.
- 2026-11-22: added the line 7.1.
- 2026-10-31: first version.
