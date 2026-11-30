---
technology: grpc
versionModel: minor
lines: ["1.85", "1.86"]
latest: "1.86.0"
checked: "2026-11-28"
updated: "2026-11-28"
---
# gRPC: index

Rules for gRPC services and clients, and for Protocol Buffers contracts. The version line is the minor number of the gRPC Java release (`1.85`, `1.86`).

- `common.md`: rules that are true for all current lines. Most rules are about contracts, deadlines, errors and operations.
- `1.85.md`: changes of gRPC Java 1.85 and the removal of old Android API levels in 1.84.
- `1.86.md`: changes of gRPC Java 1.86 (latest checked release: 1.86.0).

A repository with an older gRPC version gets only `common.md`.

## Change log

- 2026-11-22: added the line 1.86, set `latest` to 1.86.0, removed an unverified sentence about the release train of other languages, and fixed rules after a fact check.
- 2026-10-31: first version, written from the public gRPC documentation and release notes. A person must review it.
- 2026-11-28: third fact check. Release dates and facts of 1.85 and 1.86 were checked again. One example in `common.md` was fixed.
