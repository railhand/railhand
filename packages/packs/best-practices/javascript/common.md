---
technology: javascript
updated: "2026-11-28"
---
# JavaScript: common rules

## Rules

### BP-JAVASCRIPT-001 Use const and let, never var
Use `const` by default and `let` when you must reassign. Never use `var`.
Good: `const total = items.reduce((sum, i) => sum + i.price, 0);`
Bad: `var total = 0;`

### BP-JAVASCRIPT-002 Use strict equality
Use `===` and `!==`. The operators `==` and `!=` convert types and give results that are hard to predict. A check of `value == null` for `null` and `undefined` together is an accepted exception when the team allows it.
Good: `if (status === "ready") start();`
Bad: `if (status == "ready") start();`

### BP-JAVASCRIPT-003 Use ES modules
Use `import` and `export`. In Node.js set `"type": "module"`. Prefer named exports for libraries, because the names stay the same in all files and tools can find unused code.
Good: `import { readFile } from "node:fs/promises";`
Bad: `const fs = require("fs");` in new code.

### BP-JAVASCRIPT-004 Use async and await with error handling
Use `async` functions and `await`. Handle rejections with `try` and `catch` or `.catch`. Never leave a promise unhandled.
Good: `try { await save(user); } catch (error) { log(error); }`
Bad: `save(user);` without `await` or `catch`.

### BP-JAVASCRIPT-005 Run independent work in parallel with a limit
Use `Promise.all` for independent tasks and `Promise.allSettled` when failures are allowed. Limit concurrency for big lists. Use `for...of` with `await` when the order matters.
Good: `const [a, b] = await Promise.all([loadA(), loadB()]);`
Bad: `await` inside a loop for tasks that do not depend on each other.

### BP-JAVASCRIPT-006 Throw Error objects with a cause
Throw `Error` or a subclass, never a string. Use the `cause` option to keep the original error.
Good: `throw new Error("cannot load user", { cause: error });`
Bad: `throw "cannot load user";`

### BP-JAVASCRIPT-007 Do not mutate arguments and shared state
Return new values. Use spread and non-mutating methods. Methods such as `sort`, `reverse` and `splice` change the array itself, so use `toSorted`, `toReversed` and `toSpliced` on shared data.
Good: `const next = { ...state, count: state.count + 1 };`
Bad: `state.count++; return state;`

### BP-JAVASCRIPT-008 Use optional chaining with care
Use `?.` for values that can be missing by design. Do not hide bugs by chaining on values that must exist.
Good: `const city = user.address?.city;`
Bad: `config?.database?.url` when the config is required.

### BP-JAVASCRIPT-009 Use array methods and iterators
Use `map`, `filter`, `find`, `some` and `for...of`. Do not use `for...in` on arrays. Do not use `forEach` with `async` callbacks, because it does not wait for them.
Good: `await Promise.all(ids.map((id) => remove(id)));`
Bad: `ids.forEach(async (id) => { await remove(id); });`

### BP-JAVASCRIPT-010 Prefer small functions with one task
Prefer a function that does one task. Make the check measurable with the lint rules for function length and complexity. Keep side effects in a few outer functions and use clear names.
Good: `max-lines-per-function` and `complexity` are turned on in the ESLint configuration.
Bad: a function that parses input, reads a database and sends an email.

### BP-JAVASCRIPT-011 Validate all external input
Check types and ranges of input from users, files and HTTP. Use a schema library where data enters the program. Do not trust `JSON.parse` output.
Good: `const user = UserSchema.parse(JSON.parse(text));`
Bad: `const user = JSON.parse(text); user.name.trim();`

### BP-JAVASCRIPT-012 Avoid injection and unsafe code
Do not use `eval` or `new Function` with input. Do not build HTML with string concatenation. Use `textContent` or a template library that escapes. Never build a shell command from input.
Good: `element.textContent = userName;`
Bad: `element.innerHTML = userName;`

### BP-JAVASCRIPT-013 Run one linter and one formatter in CI
Run a linter and a formatter in the build, with one configuration for the repository. ESLint and Prettier are common choices, and other tools of the same kind are fine. Then a review does not need to discuss style.
Good: `eslint .` and `prettier --check .` run in CI.
Bad: CI does not run a linter and reviewers write style comments.

### BP-JAVASCRIPT-014 Do not use floating-point numbers for money
Use integer minor units or a decimal library. Use `BigInt` for big integers.
Good: `const cents = 1999;`
Bad: `0.1 + 0.2` for a total.

### BP-JAVASCRIPT-015 Test with the built-in runner or a standard tool
Write fast tests with `node:test` or a standard framework. Test one behavior per test. Replace time and network with fakes in the test.
Good: `test("rejects an empty name", () => { assert.throws(() => create("")); });`
Bad: a test that waits with `setTimeout` for a real second.

### BP-JAVASCRIPT-016 Pass an AbortSignal to cancelable work
Use `AbortController` and `AbortSignal.timeout()` for `fetch` and other long calls.
Good: `await fetch(url, { signal: AbortSignal.timeout(5000) });`
Bad: `await fetch(url);` without a timeout.

### BP-JAVASCRIPT-017 Use ?? for defaults when 0 or an empty string is valid
The operator `||` replaces every falsy value, such as `0`, `""` and `false`. The operator `??` replaces only `null` and `undefined`.
Good: `const port = config.port ?? 8080;`
Bad: `const port = config.port || 8080;` when `0` is valid.

### BP-JAVASCRIPT-018 Do not use plain objects for keys that come from input
A plain object has inherited keys such as `constructor` and `__proto__`. Use a `Map` when the keys come from users or files, or an object made with `Object.create(null)`. Test own keys with `Object.hasOwn`.
Good: `counts.set(word, (counts.get(word) ?? 0) + 1);` with `const counts = new Map();`
Bad: `counts[word] = (counts[word] ?? 0) + 1;` with `const counts = {};` when `word` can be `"constructor"`.

## Change log

- 2026-10-31: first version from public MDN and ECMAScript documentation.
- 2026-11-22: fact check. BP-002 now shows `===` and the default value topic moved to the new BP-017. BP-003, BP-010 and BP-013 are recommendations with a reason or a measurable check. BP-009 example no longer conflicts with BP-005. Idioms removed.
- 2026-11-22: second fact check. BP-002 allows the `== null` exception. BP-007 names the non-mutating array methods. New BP-018 is about keys that come from input.
- 2026-11-28: third fact check. All rules are true for the lines 2024, 2025 and 2026. BP-013 now uses plainer wording.
