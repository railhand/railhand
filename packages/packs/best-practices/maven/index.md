---
technology: maven
versionModel: major
lines: ["3"]
latest: "3.10.3"
checked: "2027-01-02"
updated: "2027-01-02"
---
# Maven: index

Rules for Maven builds: POM files, dependencies, plugins, the wrapper, profiles and repository security. The version line is the first number of the Maven version.

- `common.md`: rules for all current lines.
- `3.md`: Maven 3 (3.9.x and 3.10.x, latest release 3.10.3 in December 2026).

Maven 4 has only release candidates (the last one is 4.0.0-rc-7), so there is no line 4 yet. A repository that uses a candidate gets the newest line of this index.

## How to find the version

Read `distributionUrl` in `.mvn/wrapper/maven-wrapper.properties`. Without a wrapper, read the Maven version of the CI image or setup step, and the range of `requireMavenVersion`. Do not use `modelVersion` or the schema name: the value 4.0.0 there is the POM model, which Maven 3 also uses.

## Change log

- 2027-01-02: first version, with the line 3 and the latest release 3.10.3.
