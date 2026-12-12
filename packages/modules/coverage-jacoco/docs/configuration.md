# coverage-jacoco: configuration

Read this page to select the module `coverage-jacoco` and to tell the engine where the report is. After it, you know that the module has no keys of its own and which other keys change the coverage check.

## Minimal example

The module needs no key. It is the default coverage reader, so this block only makes the choice clear.

```yaml
# example-config
modules:
  coverage: [coverage-jacoco]
```

The path and the format of the report are not in this config. They are in the front matter of `profile.md` of the repository that the agent works on. Set these two keys there:

```yaml
coverageReport: build/reports/jacoco/test/jacocoTestReport.xml
coverageFormat: jacoco
```

The path counts from the root of the checkout and uses `/` also on Windows. Do not use a path with `..`. A path outside the checkout makes the check fail with the status `ERROR`.

## All keys

The module has no config block and no config keys. The list `configKeys` in its `package.json` is empty, and its schema is a strict empty object. So `coverage-jacoco` has no key path of its own to set.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `coverage-jacoco` | none | none | There is no block of this name. | No |

A block with this name stops the start with an error such as `[step 9] coverage-jacoco: unknown key coverage-jacoco`. These keys work with the module, but they belong to the core of `railhand`:

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `modules.coverage` | list of text | `[coverage-jacoco]` | The coverage readers. A name is a module ID or an adapter ID such as `jacoco`. | No |
| `gates.newCodeCoverage` | number from 0 to 100 | `90` | The least percent of added lines that the tests must cover. Gate 3 fails below it. | No |
| `gates.maxCrap` | number above 0 | `8` | The highest CRAP score that a changed method may have. | No |

A name in `modules.coverage` that no module or adapter has stops the start. The doctor shows this text: `Start problem: modules.coverage names "lcov", but no installed module or adapter has this ID`.

The profile keys are not config keys of `railhand`. They are in `profile.md`:

| Profile key | Meaning |
|---|---|
| `coverageReport` | The path of the XML report in the checkout. The engine deletes the file before it runs the tests. |
| `coverageFormat` | The format name. Write `jacoco` for this module. |

Without `coverageFormat`, without `coverageReport`, or when no reader has the format, the coverage check is `NOT_VERIFIED`. It does not block, and the report shows a warning.

## Environment variables and secrets

The module has no key, so it has no variable of its own. The three core keys of the table above have the form `RAILHAND__<PATH>`. A value is read as YAML, so a list needs the list form.

| Key | Environment variable |
|---|---|
| `modules.coverage` | `RAILHAND__MODULES__COVERAGE` |
| `gates.newCodeCoverage` | `RAILHAND__GATES__NEW_CODE_COVERAGE` |
| `gates.maxCrap` | `RAILHAND__GATES__MAX_CRAP` |

The profile keys `coverageReport` and `coverageFormat` cannot be set by an environment variable. They come only from `profile.md`.

Set a variable in your terminal, then check the result with `railhand config show`. A value such as `coverage-jacoco` without brackets is not a list and gives the error `expected array, received string`.

macOS and Linux:

```bash
export RAILHAND__MODULES__COVERAGE='[coverage-jacoco]'
railhand config show
```

Windows (PowerShell):

```powershell
$env:RAILHAND__MODULES__COVERAGE = '[coverage-jacoco]'
railhand config show
```

Windows (cmd):

```bat
set RAILHAND__MODULES__COVERAGE=[coverage-jacoco]
railhand config show
```

The module needs no secret. It reads one local file and calls no system.

## Full example

The module has no key, so the full example is the minimal block with the two core limits. The values are the defaults.

```yaml
# example-config
modules:
  coverage: [coverage-jacoco]
gates:
  newCodeCoverage: 90
  maxCrap: 8
```

A Gradle project can use this profile front matter. A Maven project writes the report to `target/site/jacoco/jacoco.xml`.

```yaml
coverageReport: build/reports/jacoco/test/jacocoTestReport.xml
coverageFormat: jacoco
testResults: [build/test-results/test]
```

The key `testResults` is not needed by this module. The engine deletes these folders before the tests, so an old result cannot count.

## Next steps

- [How the module works](how-it-works.md)
- [Configuration of `railhand`](../../../core-engine/docs/guide/configuration.md)
