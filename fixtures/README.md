# Fixtures

For contributors who write or change end-to-end tests. This folder has the test data of the [end-to-end tests](../e2e/README.md): small repositories that the tests copy, the stories and fake agent steps that play on them, and the patches that the fake agent applies. Spec: [test-strategy.md](../docs/spec/test-strategy.md), section 3.

## What is in this folder

| Path | Content |
|---|---|
| [`repos/node-mini/`](repos/node-mini/README.md) | A tiny Node.js project. The fixture of the `e2e-fast` tests |
| [`repos/kotlin-maven/`](repos/kotlin-maven/README.md) | Kotlin, Maven wrapper, one REST controller, JUnit 5, JaCoCo, ktlint. The README has versions and profile commands |
| [`repos/java-gradle/`](repos/java-gradle/README.md) | Java 21, Gradle wrapper, one service class, JUnit 5, JaCoCo, Checkstyle |
| [`scenarios/`](scenarios/README.md) | One folder for each end-to-end scenario: story, fake agent steps, results, patches and expected end state |
| `variants/<repo>/uncovered.diff` | A patch that adds one new method and no test. Gate 3 fails on new code coverage (TC-2206, first patch of the scenario `jvm-feature`) |
| `variants/<repo>/covered-fix.diff` | A patch for the state after `uncovered.diff`. It adds the tests, so the new code is covered (TC-2206, fix patch) |
| `technologies.json` | The technologies and versions of the two JVM repositories, in the shape of the `technologies` key of a repository profile. TC-2102 checks that the best-practices pack has a version line for each |

The real JaCoCo reports of the two JVM repositories are in `packages/modules/coverage-jacoco/test/fixtures/` (`maven-kotlin.xml` and `gradle-java.xml`, each with a `.expected.json` file, TC-1501).

To use a variant in a scenario, apply the patch with `git apply` in the root of the copied repository. Both patches were applied and built with the real tools (see the README of each repository).

## How to rebuild the checked state of the JVM repositories

The two repositories need Java 21. The first build downloads dependencies and the Maven or Gradle distribution (network access to Maven Central and `services.gradle.org`). Nothing is downloaded into the repository: `target/`, `build/` and `.gradle/` are ignored.

```bash
cd fixtures/repos/kotlin-maven && ./mvnw -B clean verify    # report: target/site/jacoco/jacoco.xml
cd fixtures/repos/java-gradle && ./gradlew clean check      # report: build/reports/jacoco/test/jacocoTestReport.xml
```

To make the report fixtures again:

1. Copy the two report files into `packages/modules/coverage-jacoco/test/fixtures/`.
2. Replace the host name in the `id` of `<sessioninfo>` with `fixture-host`.
3. Write the `.expected.json` files from the reader output.
4. Check each number by hand against the `<counter>` and `<line>` elements.

The test `reader.test.ts` compares the reader output with the `.expected.json` files.

## Chosen details

- The version lines of the two fixtures are Kotlin 2.4, Spring Boot 4.1 and Java 21. They are lines of the best-practices pack (`packages/packs/best-practices`). If a line is removed from the pack, change the fixture or the pack so that TC-2102 passes again.
- `kotlin-maven` has no Spring Boot application class and no Spring test context, because the e2e tests need the build and the coverage report only. The controller is tested by calling it directly.
- JUnit is pinned to 5.14.4 in both repositories, as the spec says JUnit 5. The Spring Boot BOM would give JUnit 6.
- Both repositories write the JaCoCo report as part of the fast test command (`./mvnw test`, `./gradlew test`), because Gate 3 reads the report after a fast test run in the fix rounds.
