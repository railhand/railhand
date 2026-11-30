---
name: bug-fix-test-first
description: Use when the story is a bug fix. Write a test that fails for the reported reason first, then make the smallest fix.
---
# Bug fix, test first

A bug fix without a failing test can not prove that the bug is gone.

## Steps

1. **Read the report.** Find the symptom, the steps to reproduce, the expected result and the actual result. Use the spec sections `Symptom`, `Root Cause`, `Fix` and `Verification`.
2. **Write the failing test.** Put it at the highest seam that shows the symptom (see the skill `test-seams`). Use the exact values of the report.
3. **Run it and read the failure.** It must fail for the reported reason. A failure for another reason, such as a compile error or a missing setup, is not a proof. Fix the test until the reason is right.
4. **Make the smallest fix.** Change the least code that makes the test pass. Do not clean up, rename or refactor in the same change.
5. **Run the test again.** It must pass. Then run the tests near the change to see that nothing else broke.
6. **Check the cause.** When the fix only hides the symptom, go back to the root cause in the spec. When the root cause in the spec is wrong, report a `planProblem`.

## Rules

- Never delete, skip or weaken a test to make the build pass.
- Keep the failing test in the change. It is the proof for the review.
- When two bugs hide in one report, fix the reported one and list the other in `notes`.
- When you can not make a test fail for the reported reason, say so in `notes` and do not invent a fix.
