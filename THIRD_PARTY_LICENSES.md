# Third-party licenses

Railhand itself is licensed under the Apache License 2.0 (see `LICENSE`). It uses only the runtime libraries below (NFR-11). Each library keeps its own license. The versions are the exact versions in `package-lock.json`.

| Library | Version | License | Used by | Project |
|---|---|---|---|---|
| zod | 4.6.7 | MIT | `core-api`, `core-engine`, `core-testkit`, and as a peer dependency of the modules | https://github.com/colinhacks/zod |
| yaml | 2.9.1 | ISC | `core-engine`, `markdown`, `best-practices-library` | https://github.com/eemeli/yaml |
| marked | 18.1.1 | MIT | `atlassian` | https://github.com/markedjs/marked |
| ldapts | 9.2.0 | MIT | `auth-ldap` | https://github.com/ldapts/ldapts |

`ldapts` has one dependency of its own: `strict-event-emitter-types` 2.0.0 (ISC). The package of `auth-ldap` contains both libraries (`bundleDependencies`). The published package of `strict-event-emitter-types` has no license file. Its `package.json` names the license ISC and the author Brian Terlson. The license text is in [`packages/modules/auth-ldap/THIRD_PARTY_LICENSES.md`](packages/modules/auth-ldap/THIRD_PARTY_LICENSES.md), which is part of the archive of `auth-ldap`.

## Development tools

These tools are used to build and check the code. They are not shipped in the packages.

| Tool | Version | License |
|---|---|---|
| typescript | 6.0.3 | Apache-2.0 |
| @types/node | 24.19.2 | MIT |
| eslint | 10.16.0 | MIT |
| @eslint/js | 10.0.1 | MIT |
| typescript-eslint | 8.74.0 | MIT |

The full license texts are in the packages of each library (`node_modules/<name>/LICENSE`). The prompt pack has its own `THIRD_PARTY_LICENSES.md` for copied text. It says "none" as long as all prompt text is original (FR-2001).
