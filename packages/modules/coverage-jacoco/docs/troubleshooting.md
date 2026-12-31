# coverage-jacoco: troubleshooting

Use this page when the coverage check of `railhand` is `NOT_VERIFIED`, `ERROR` or `FAILED` and the module `coverage-jacoco` may be the cause. After it, you can check the module with `railhand doctor` and fix the most common problems. For problems of the whole system, see the [troubleshooting page of the guide](../../../core-engine/docs/guide/troubleshooting.md).

## Check the module

The module has a check that `railhand doctor` runs. The check does not read a report and calls no system. It always passes, because the module needs no setup. So the check only shows that the module is installed and loaded.

1. Run the doctor:

   ```bash
   railhand doctor
   ```

2. Find the line that starts with `coverage-jacoco:` under `Module checks:`. The result looks like this:

   ```text
   Module checks:
     coverage-jacoco: ok (The JaCoCo XML reader needs no setup)
   ```

3. If the line is missing, the module is not selected. Check `modules.coverage` with `railhand config show`. The default is `["coverage-jacoco"]`.

4. A name that no module has gives a start problem and the exit code 1:

   ```text
   Start problem: modules.coverage names "lcov", but no installed module or adapter has this ID
   ```

The doctor cannot tell if your report is valid. The report is read only in Gate 3, after the test command ran. To see a problem of the report, read the result of Gate 3 in the report of the pull request or in the log of the run.

## Common problems

The engine shows the problems of the coverage check as the reason of a Gate 3 result. The errors of the module come after the words `cannot read the jacoco report:`.

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| No format | `NOT_VERIFIED`, `no coverageFormat in profile` | `profile.md` has no `coverageFormat`. | Add `coverageFormat: jacoco` to the front matter. |
| No path | `NOT_VERIFIED`, `no coverageReport in profile` | `profile.md` has no `coverageReport`. | Add the path of the XML report, for example `build/reports/jacoco/test/jacocoTestReport.xml`. |
| No reader | `NOT_VERIFIED`, `no CoverageReader for jaccoco` | The format has a typo, or it is not `jacoco`. | Write `jacoco`. Other formats such as `lcov` have no reader in this module. |
| No report file | `NOT_VERIFIED`, `the coverage report <path> is missing after the build` | The test command did not write the report. The path is wrong, or the build does not make the XML report. | Run the build by hand and look for the file. In Gradle set `xml.required = true`. In Maven add the goal `report`. Fix `coverageReport`. |
| Not a JaCoCo report | `ERROR`, `The file is not a JaCoCo XML report: <path> (There is no <report> element)` | The file is empty, or it is another format such as lcov or a HTML page. | Point `coverageReport` to the XML file of JaCoCo. |
| Another root element | `The file is not a JaCoCo XML report: <path> (The root element is "html", not "report")` | The file is XML, but not a JaCoCo report. | Use the file `jacoco.xml` or `jacocoTestReport.xml`, not the HTML output. |
| Broken XML | `The file is not a JaCoCo XML report: <path> (Unexpected end tag "report" at offset 26)` | A tag is not closed, or the file is cut. The build may have stopped while it wrote the file. | Run the build again. Check the disk space. |
| File not readable | `Cannot read the coverage report <path>: <reason>` | The file exists for the engine, but the module cannot read it, for example for a missing right. | Fix the rights of the file. |
| Path outside the checkout | `ERROR`, `the profile path <path> is outside the checkout` | `coverageReport` has `..` or a link that leaves the checkout. | Use a path inside the repository. |
| Report is in git | `ERROR`, `the profile path <path> is the git folder or has tracked files, so it is not deleted` | The report file is committed. The engine will not delete a tracked file. | Remove the report from git and add its folder to `.gitignore`. |
| Coverage too low | `FAILED`, `new code coverage 62.5 % is under 90 %` | The tests do not run all added lines. | Add tests for the lines that the report lists as missed. See `gates.newCodeCoverage`. |
| Nothing was measured | `PASSED`, `no coverable added lines` | No added line is in the report as covered or missed. The change may be only in docs, in config, in tests or in lines without code. | Nothing to do when the change has no production code. |
| Changed file is not in the report | `NOT_VERIFIED`, `changed files are not in the coverage report: <files>` | The report is from another module, the folders of a Kotlin file do not repeat its package, or the file has no code (a Java interface or an annotation). | Open the report and search for the file name. For several Gradle or Maven modules, use a report that has all changed modules. Keep the folders equal to the package. |
| No complexity data | `NOT_VERIFIED`, `no complexity data` for `crap` | The methods of the report have no `COMPLEXITY` counter, and the profile has no `commands.complexity`. | Use a normal JaCoCo report, or add `commands.complexity` to the profile. |
| A method is missing | A method has no entry in the model | JaCoCo gives no `line` attribute to abstract and synthetic methods, so the module skips them. | No fix is needed. |
| Same path in two modules | The coverage of a file in one Maven or Gradle module is the number of a file in another module | Two files have the same package path, for example `com/example/Util.kt`. The engine takes the first entry with that path, so it cannot tell them apart. | No fix is needed in the module. Use different package paths, or check the numbers of such a file by hand. |
| Branch coverage is ignored | A branch is missed, but the check passes | The module reads lines only. It does not read branch counters. | No fix is needed. Write tests for the branches that you care about. |
| A block of the module | `[step 9] coverage-jacoco: unknown key coverage-jacoco` | The config has a block `coverage-jacoco`, but the module has no keys. | Remove the block. See [Configuration](configuration.md). |
| Wrong value of the variable | `modules.coverage: Invalid input: expected array, received string` | `RAILHAND__MODULES__COVERAGE` has the text `coverage-jacoco` and no brackets. | Write `[coverage-jacoco]`. |

If a problem is not in the table, read the log of the process. Its path is `<workDir>/logs/railhand.log`. Open the report file in an editor and check that the first element is `<report`.

## Next steps

- [How the module works](how-it-works.md)
- [Troubleshooting in the guide](../../../core-engine/docs/guide/troubleshooting.md)
