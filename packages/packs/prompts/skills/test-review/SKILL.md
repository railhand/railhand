---
name: test-review
description: Use when you review tests in a diff or check that tests prove the requirements. Finds missing, empty, skipped and disabled tests, tests coupled to the implementation, and expected values computed like the code.
---
# Test review

A test is only useful when it fails for the right reason. Review the tests of a change with this list.

## What to look for

### Missing test
A required test case of the spec has no test. Search the diff for the test case ID (for example `TC-012`) and for the behavior in the case. No test means a `HIGH` finding.

### Empty test
A test has no assertion, only calls the code, or catches every error and passes. An empty test counts as missing.

### Skipped or disabled test
A skip marker such as `@Disabled`, `@Ignore`, `it.skip`, `xit`, `@pytest.mark.skip` or a commented out test. A skipped required test counts as missing. A deleted test or a lower number of tests is a finding too.

### Test coupled to the implementation
The test checks how the code works, not what it does. Signs: it checks private methods, the order of internal calls, or the exact number of calls of a mock that is not a port. Such a test breaks when the code is refactored although the behavior is the same. Ask for a test at a seam that shows the behavior.

### Expected value computed like the code
The test builds the expected value with the same formula or the same helper as the code. It passes even when the formula is wrong. The expected value must be a plain value from the spec, for example `42.50`.

### Weak assertion
The test only checks that a result is not null, or that a list is not empty, when the spec gives exact values.

## How to report

- Use the rule ID of the repository when one applies. Else use `CODE-TEST-MISSING`, `CODE-TEST-COUPLED`, `CODE-TEST-VALUE` or `CODE-TEST-WEAK`, the IDs that the code review prompt names.
- Quote the test line. Say in one sentence what is wrong and what the test must check.
- Severity: a missing, empty, disabled or skipped required test is `HIGH`. A coupled test or a computed expected value is `MEDIUM`. A weak assertion is `LOW` or `MEDIUM`.
- A rule of the repository wins over this list.
