---
technology: webflux
versionModel: minor
lines: ["6.2", "7.0", "7.1"]
latest: "7.1"
checked: "2026-11-28"
updated: "2026-11-28"
---
# WebFlux: index

Rules for Spring WebFlux and Project Reactor. WebFlux is part of Spring Framework, so the version line is the minor number of Spring Framework, not of Spring Boot.

- `common.md`: rules that are true for all lines.
- `6.2.md`: Spring Framework 6.2 (used by Spring Boot 3.5). Open-source support ended on 2026-06-30.
- `7.0.md`: Spring Framework 7.0 (used by Spring Boot 4.0 and 4.1).
- `7.1.md`: Spring Framework 7.1, released on 2026-11-19 (used by Spring Boot 4.2).

Map a Spring Boot version to a line with the list above: Boot 3.5 uses 6.2, Boot 4.0 and 4.1 use 7.0, and Boot 4.2 uses 7.1.

## Change log

- 2026-11-22: fact check. Added the line 7.1 and set it as latest. Added the mapping of Boot 4.2 and the end of open-source support of 6.2.
- 2026-10-31: first version, written from the public Spring Framework and Reactor documentation. A person must review it.
- 2026-11-28: third fact check. Lines, release date, support date and Boot mapping were checked again. No rule text changed.
