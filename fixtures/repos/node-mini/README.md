# node-mini

A tiny Node.js project. It is the fixture repository of the `e2e-fast` tests of Railhand (test case TC-2201 and the others of `e2e/fast/`). It is for contributors who change those tests.

## What is in it

- One module, `src/prices.js`, and one test file, run with `node --test`.
- `scripts/full-check.mjs` is the `fullCheck` command. It runs all tests with line coverage and then runs `scripts/write-jacoco.mjs`.
- `scripts/write-jacoco.mjs` turns the lcov output of the Node.js test runner into `build/jacoco.xml`. The report has `LINE` counters and no `COMPLEXITY` counters, so the new code coverage check runs and the CRAP check is `NOT_VERIFIED`.
- No dependency and no install step. It needs Node.js 24.12 or newer.

## The bug on purpose

`formatPrice(1205)` returns `12.5` instead of `12.05`. The scenario `bug-fix` fixes this on purpose.
