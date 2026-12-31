# coverage-jacoco: how it works

Use this page to learn how the module `coverage-jacoco` reads a JaCoCo report, how the engine uses the result and which limits and safety rules the module keeps.

## Main flow

The engine owns the coverage check. The module only answers one call, `read(reportPath)`. This is the path of Gate 3 for one part of a story.

Figure: the steps from the test command to the result of the coverage check.

```mermaid
flowchart TB
  A[engine deletes the old report]:::core --> B[engine runs the test command]:::core
  B --> C[build writes the XML report]:::external
  C --> D[engine checks the profile keys and the file]:::core
  D -->|no key, no reader or no file| N[NOT_VERIFIED]:::blocked
  D --> E[module reads the file]:::module
  E -->|not a report or not readable| X[ERROR]:::blocked
  E --> F[module builds the covered and missed lines]:::module
  F --> G[engine maps the paths to the added lines]:::core
  G --> H[engine computes new code coverage and CRAP]:::core
  H --> I[PASSED or FAILED result]:::done
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: blue is the engine, green is the module, gray is the build, red is a result that does not check the coverage and teal is the coverage result.

The engine gives the module the full path of the report inside the checkout. These are the results that the engine shows:

| Result | Reason text |
|---|---|
| `PASSED` | `new code coverage 95.0 %, the limit is 90 %` |
| `PASSED` | `no coverable added lines` |
| `FAILED` | `new code coverage 62.5 % is under 90 %` |
| `NOT_VERIFIED` | `no coverageFormat in profile`, `no coverageReport in profile`, `no CoverageReader for <format>` `the coverage report <path> is missing after the build` or `changed files are not in the coverage report: <files>` |
| `ERROR` | `cannot read the jacoco report: <message of the module>` |

`NOT_VERIFIED` never blocks. `FAILED` starts a fix round. `ERROR` goes to the Team Lead.

## Functions

The module implements the port `CoverageReader` with the format name `jacoco`. It has one method and one check.

### What a JaCoCo XML report is

JaCoCo runs next to the tests and records which parts of the Java byte code ran. The XML report is a tree of `<report>`, `<package>`, `<class>`, `<method>` and `<sourcefile>` elements. Each `<line>` of a `<sourcefile>` has `ci` and `mi`, the covered and missed instructions of that line. Each `<counter>` has a `type` and the numbers `covered` and `missed`.

### `read(reportPath)`

The method reads the file as text and returns a `CoverageModel`. A report with `<group>` elements (an aggregate report of several modules) works, because the module walks all elements.

1. It removes a byte order mark at the start of the file.
2. For each `<package>`, it takes the `name` of the package. For each `<sourcefile>`, it makes one file entry. The path is `<package name>/<sourcefile name>`, for example `com/example/app/Greeter.kt`. A package without a name gives the plain file name.
3. For each `<line>` of the source file, it reads `nr`, `ci` and `mi`. A line with `ci` above 0 is covered, also when some instructions are missed. A line with `ci` 0 and `mi` above 0 is missed. A line with both at 0 is in no list. A line with `nr` below 1 is ignored.
4. For each `<method>`, it reads `name` and `line` and the two counters `LINE` and `COMPLEXITY` of the method.
5. It joins the methods of all classes that have the same `sourcefilename` in the package with the source file. Methods of inner classes and lambdas come in this way too. A method without a `line` attribute is skipped. JaCoCo gives none to abstract and synthetic methods.
6. It sorts the methods by `firstLine`. A method ends on the line before the next method that starts later. The last method ends on the last `<line>` of the file. A lambda, a local function or a method of an anonymous or local class does not end the range of the method around it. The reader knows them by their JVM names (`lambda$name$0`, `name$lambda$0`, `name$local`, a class such as `Foo$1`).

For each method, the model has these values:

| Field | Source |
|---|---|
| `name` | The `name` attribute, for example `greet` or `<init>` |
| `firstLine` | The `line` attribute |
| `lastLine` | The line before the next method (nested methods do not count for an outer method), or the last line of the file |
| `lineCoverage` | `covered / (covered + missed)` of the `LINE` counter. A method without this counter, or with 0 lines, gets 0. |
| `complexity` | `covered + missed` of the `COMPLEXITY` counter. A method without the counter has no `complexity`. |

### Which counters it reads

The module reads the line data and the two method counters above. It does not read the `BRANCH` counter, the `mb` and `cb` attributes of a line, or any counter of a class, package or report. The model has no branch data. The coverage check of the engine counts lines only. A line with a branch that is half covered counts as covered when one instruction ran.

### How the engine maps a report to changed files

A path in the report has no source folder, for example `com/example/app/Greeter.kt`. A changed file of the diff has the full repository path, for example `src/main/kotlin/com/example/app/Greeter.kt`. The engine finds the entry of the report with the longest path suffix match. The file path must be the same or must end with `/` and the path of the entry. When two entries have the same path, the first one is used. So two files with the same package path in different Maven or Gradle modules cannot be told apart.

For each added line of the diff, the engine looks at the entry:

- A line in `coveredLines` counts as covered and coverable.
- A line in `missedLines` counts as coverable only.
- Any other line, such as a comment or a blank line, does not count.

New code coverage is the covered added lines divided by the coverable added lines. A changed file that is not in the report adds nothing to either number. When the report has files with the same extension and nothing failed, the result is `NOT_VERIFIED` (test files, generated files, `package-info.java` and `module-info.java` do not count). The CRAP score uses `complexity` and `lineCoverage` of each method that has an added line. See [Quality gates](../../../core-engine/docs/internals/quality-gates.md#gate-3-the-tests).

### `check()`

The check does no call and reads no file. It always returns `ok` with the message `The JaCoCo XML reader needs no setup`. `railhand doctor` shows it as `coverage-jacoco: ok (The JaCoCo XML reader needs no setup)`.

## Files and data

The module reads one file for each call, the report that the engine names. It writes no file and keeps nothing in memory between calls. It does not use its `dataDir`.

The build of the target repository must write the report. These commands are examples. They come from the fixture repositories of this project, `fixtures/repos/java-gradle` and `fixtures/repos/kotlin-maven`. They were not run for this page, so check them with your own build.

macOS and Linux:

```bash
./gradlew --console=plain test        # writes build/reports/jacoco/test/jacocoTestReport.xml
./mvnw -B test                        # writes target/site/jacoco/jacoco.xml
```

Windows (PowerShell or cmd):

```bat
gradlew.bat --console=plain test
mvnw.cmd -B test
```

The Gradle project needs the plugin `jacoco`, and the task `jacocoTestReport` needs `xml.required = true`. The Maven project needs `jacoco-maven-plugin` with the goal `prepare-agent` and the goal `report` in the phase `test`. The fixtures show a Gradle test task that is finalized by the report task, so a fast test run has the report too.

The engine deletes the file of `coverageReport` before it runs the tests. It refuses a path outside the checkout, under `.git` or with tracked files.

## Limits and safety

- The whole report is read into memory as text. A report of 20 MB is read in at most 5 seconds on a CI runner. A test checks this limit.
- The module reads only the JaCoCo XML format. It does not read lcov, Cobertura, or the CSV and HTML output of JaCoCo.
- The module has no time limit, no retry and no network call. Each error is of the kind `permanent`.
- The module has its own small XML reader. It skips the `DOCTYPE`, comments, CDATA and processing instructions. It loads no entity, no DTD and no file that the report names.
- It decodes only `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;` and numeric character references. Any other entity, such as `&xxe;`, stays as text.
- Paths use `/`, also on Windows, because they come from the report.
- Two entries with the same path (the same file in two `<group>` elements) stay as two entries. The engine uses the first one that matches.
- The module does no math, reads no git diff and knows no limit. The limits `gates.newCodeCoverage` and `gates.maxCrap` belong to the engine.

## Next steps

- [Troubleshooting](troubleshooting.md)
- [Configuration](configuration.md)
- [Quality gates](../../../core-engine/docs/internals/quality-gates.md)
