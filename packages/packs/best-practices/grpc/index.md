---
technology: grpc
versionModel: minor
lines: ["1.85", "1.86"]
latest: "1.86.0"
checked: "2027-01-02"
updated: "2027-01-02"
---
# gRPC: index

Rules for gRPC services and clients in Java and Kotlin, and for Protocol Buffers contracts. The version line is the minor number of the gRPC Java release (`1.85`, `1.86`).

- `common.md`: rules for all lines: contracts, deadlines, errors, streams, security, health, versions, Kotlin and tests.
- `1.85.md`: rules for gRPC Java 1.85 (latest patch: 1.85.1).
- `1.86.md`: rules for gRPC Java 1.86 (latest checked release: 1.86.0).

## How to find the version of a repository

Look for the version of `io.grpc:grpc-bom` or of an artifact such as `io.grpc:grpc-api` or `io.grpc:grpc-stub` in `pom.xml`, `build.gradle`, `build.gradle.kts` or `gradle/libs.versions.toml`. When a framework BOM manages gRPC, read the resolved version with `mvn dependency:tree` or `gradle dependencyInsight --dependency grpc-api`. Do not use the version of `grpc-kotlin`, of Protocol Buffers or of gRPC in another language.

A repository with a version older than 1.85 gets only `common.md`. A newer version uses `1.86.md` until this pack has its own file.

## Change log

- 2026-10-31: first version, written from the public gRPC documentation and release notes. A person must review it.
- 2026-11-22: added the line 1.86, set `latest` to 1.86.0, removed an unverified sentence about the release train of other languages, and fixed rules after a fact check.
- 2026-11-28: third fact check. Release dates and facts of 1.85 and 1.86 were checked again. One example in `common.md` was fixed.
- 2027-01-02: checked that 1.86.0 is the latest release, added how to find the version, and revised the rules of all files.
