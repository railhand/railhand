---
name: test-seams
description: Use when you choose where tests attach to the code. Prefer existing seams, the highest seam that observes the behavior, and as few seams as possible.
---
# Test seams

A test seam is a place where a test can call the code or replace a dependency, so the test sees the behavior without knowing the inner details.

## Rules

1. **Prefer an existing seam.** Search the repository for the tests that already exist near the change. Use the same entry point, the same helpers and the same fakes. Mark it as `Existing (do not recreate)` in the spec.
2. **Use the highest seam that observes the behavior.** A test through the public API or the use case checks more with less code than a test of one private class. Go lower only when the high seam cannot show the behavior, or when the case is too slow or too hard to set up.
3. **Use as few seams as possible.** Each new seam is code to build and keep. Prefer one seam with many test cases over many seams with one case.
4. **Replace only the outside.** Put a fake at the border of the system, such as a database, a clock, a network call or a file system. Do not replace the classes of your own module.
5. **Make time and chance visible.** When the behavior depends on the clock or on random values, pass them in, so a test can set them.
6. **Say it in the spec.** List each seam with its name, the entry point, the fakes it needs, and the test cases that use it.

## Checks

- Does each test case name its seam?
- Is there a seam that only one test case uses, and a higher seam that could serve it?
- Would a refactoring that keeps the behavior break the tests? If yes, the seam is too low.
- Does the plan build a new seam when an existing one fits?
