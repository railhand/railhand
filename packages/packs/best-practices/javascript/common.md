---
technology: javascript
updated: "2027-01-02"
---
# JavaScript: common rules

## Rules

### BP-JAVASCRIPT-004 Handle every promise and every error
Await, return or catch each promise. Inside `try`, write `return await`, because without `await` the `catch` block does not see the rejection. Do not leave a `catch` block empty.
Good: `try { return await load(id); } catch (error) { throw new Error("load failed", { cause: error }); }`
Bad: `try { return load(id); } catch { return null; }`

### BP-JAVASCRIPT-005 Run independent work in parallel with a limit
Await independent tasks together with `Promise.all` or `Promise.allSettled`, and limit concurrency for big lists. Do not start several promises and then await them one by one, because a later rejection has no handler while you wait. `Promise.all` does not cancel the other tasks when one fails.
Good: `const [a, b] = await Promise.all([loadA(), loadB()]);`
Bad: `const a = loadA(); const b = loadB(); await a; await b;`

### BP-JAVASCRIPT-006 Throw Error objects and keep the cause
Throw `Error` or a subclass, never a string or a plain object. When you wrap an error, pass the original as `cause`, so its stack trace is not lost.
Good: `throw new Error("cannot load user", { cause: error });`
Bad: `throw new Error("cannot load user: " + error.message);`

### BP-JAVASCRIPT-007 Do not mutate arguments and shared state
`sort`, `reverse` and `splice` change the array itself. On an array that you do not own, such as an argument or shared state, use `toSorted`, `toReversed`, `toSpliced` or a copy.
Good: `const best = scores.toSorted((a, b) => b - a)[0];`
Bad: `function best(scores) { return scores.sort((a, b) => b - a)[0]; }`

### BP-JAVASCRIPT-008 Use optional chaining only for optional values
Use `?.` where a missing value is valid. On a required value it turns a clear error into `undefined`, which fails later and far from the cause.
Good: `const city = user.address?.city;`
Bad: `connect(config?.database?.url);`

### BP-JAVASCRIPT-009 Do not pass async callbacks to array methods
`forEach` does not wait for the promises of an async callback. `filter`, `some`, `every` and `find` get a promise, which is always truthy, so each item counts as a match.
Good: `const flags = await Promise.all(users.map((u) => isActive(u))); const active = users.filter((_, i) => flags[i]);`
Bad: `const active = users.filter(async (u) => await isActive(u));`

### BP-JAVASCRIPT-011 Validate external input where it enters
Data from `JSON.parse`, `response.json()`, forms, storage and messages can have any shape. Check types, ranges and sizes once at that point, for example with a schema library.
Good: `const order = OrderSchema.parse(await response.json());`
Bad: `const { total } = await response.json(); charge(total);`

### BP-JAVASCRIPT-012 Do not turn input into code or HTML
Do not pass input to `eval`, `new Function`, a string `setTimeout`, `innerHTML`, `insertAdjacentHTML` or `document.write`. Use `textContent` for text. For HTML from users use `setHTML()` where the browser has it (Safari does not), or a maintained sanitizer.
Good: `element.textContent = userName;`
Bad: `element.innerHTML = userName;`

### BP-JAVASCRIPT-014 Do not use floating-point numbers for money
`0.1 + 0.2` is not equal to `0.3`. Keep money in integer minor units or in a decimal library, and round in one defined place.
Good: `const totalCents = priceCents * quantity;`
Bad: `const total = 19.99 * quantity;`

### BP-JAVASCRIPT-016 Give long calls a timeout and a cancel signal
Pass `AbortSignal.timeout(ms)` to `fetch` and other long calls, and join it with the signal of the caller with `AbortSignal.any`. A timeout rejects with a `TimeoutError`, not an `AbortError`, so handle both names.
Good: `await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });`
Bad: `await fetch(url);`

### BP-JAVASCRIPT-017 Use ?? for defaults when 0 or an empty string is valid
The operator `||` replaces every falsy value, such as `0`, `""` and `false`. The operator `??` replaces only `null` and `undefined`.
Good: `const port = config.port ?? 8080;`
Bad: `const port = config.port || 8080;`

### BP-JAVASCRIPT-018 Do not use plain objects for keys that come from input
A plain object inherits keys such as `constructor`, and a write through `__proto__` can change the prototype of all objects. Use a `Map`. In a deep merge or a path setter, skip `__proto__`, `constructor` and `prototype`.
Good: `const settings = new Map(); settings.set(name, value);`
Bad: `settings[section][name] = value;` with `section` and `name` from a request.

### BP-JAVASCRIPT-019 Check the status of a fetch response
`fetch` does not reject for a status such as 404 or 500. Check `response.ok` or `response.status` before you use the body.
Good: `if (!response.ok) throw new Error("HTTP " + response.status);`
Bad: `const data = await (await fetch(url)).json();`

### BP-JAVASCRIPT-020 Pass a comparator to sort
Without a comparator, `sort` and `toSorted` compare items as strings, so 10 comes before 9. For text that users see, compare with `localeCompare` or `Intl.Collator`.
Good: `const ordered = ids.toSorted((a, b) => a - b);`
Bad: `const ordered = [10, 9, 1].sort();`

### BP-JAVASCRIPT-021 Keep large integer IDs as strings
A `Number` is exact only up to `Number.MAX_SAFE_INTEGER`, and `JSON.parse` rounds bigger values without an error. Send and store 64-bit IDs as strings. `BigInt` is exact, but `JSON.stringify` throws on it.
Good: `const orderId = params.orderId;`
Bad: `const orderId = Number(params.orderId);`

### BP-JAVASCRIPT-022 Parse numbers strictly
`Number("")` gives 0 and `parseInt("12px", 10)` gives 12. Reject empty text, convert with `Number`, and check `Number.isInteger` or `Number.isFinite` and the allowed range.
Good: `if (text.trim() === "" || !Number.isInteger(Number(text))) throw new RangeError("bad page");`
Bad: `const page = parseInt(query.page, 10);`

### BP-JAVASCRIPT-023 Do not trust Date parsing and local time
A date without a time such as `"2026-03-01"` is read as UTC, a date with a time and no offset as local time, and other formats differ between engines. `setMonth` overflows, so 31 January plus one month is a day in March. Use ISO strings with an offset, and Temporal or a date library for calendar math.
Good: `const day = new Date("2026-03-01T00:00:00Z").getUTCDate();`
Bad: `const day = new Date("2026-03-01").getDate();` gives 28 west of UTC.

### BP-JAVASCRIPT-024 Do not reuse a global regex with test or exec
A regular expression with the flag `g` or `y` keeps `lastIndex` between calls, so the next call can miss a match. Remove the flag for a yes or no check, or use `matchAll`.
Good: `const DIGIT = /\d/; items.filter((s) => DIGIT.test(s));`
Bad: `const DIGIT = /\d/g; items.filter((s) => DIGIT.test(s));`

### BP-JAVASCRIPT-025 Protect regular expressions from hostile input
Escape input before you put it into a pattern, with `RegExp.escape` (ES2025) or a tested helper. Nested quantifiers such as `^(\w+\s?)*$` can block the thread for a very long time on a crafted string, so rewrite them and limit the input length.
Good: `const pattern = new RegExp(RegExp.escape(term), "i");`
Bad: `const pattern = new RegExp(term, "i");`

### BP-JAVASCRIPT-026 Escape class characters for the v flag
Browsers compile the HTML `pattern` attribute with the `v` flag. With this flag, a literal `(`, `)`, `[`, `{`, `}`, `/`, `-` or `|` in a character class needs a backslash. An invalid `pattern` is ignored, so the field accepts any value.
Good: `<input pattern="[\w.\-]+">`
Bad: `<input pattern="[\w.-]+">`

### BP-JAVASCRIPT-027 Check URLs that come from input
A `javascript:` URL in `href`, `location` or `window.open` runs script. `new URL(input, base)` ignores the host of the base when the input is absolute or starts with `//`. Parse the URL and allow only expected protocols and origins before you navigate, redirect or fetch.
Good: `const url = new URL(next, location.origin); if (url.origin === location.origin) location.assign(url);`
Bad: `location.assign(params.get("next"));`

### BP-JAVASCRIPT-028 Encode values that go into a URL
String interpolation lets a value add path segments or query parameters. Use `URLSearchParams` for the query. Use `encodeURIComponent` for a path segment and reject the values `.` and `..`.
Good: `url.searchParams.set("q", term);`
Bad: `await fetch(`/api/search?q=${term}`);`

### BP-JAVASCRIPT-029 Check the origin of window messages
Any page with a reference to your window can send it a message. In a `message` handler, compare `event.origin` with an exact allowed value and validate `event.data`. Do not send private data with the target origin `"*"`.
Good: `if (event.origin !== ALLOWED_ORIGIN) return;`
Bad: `addEventListener("message", (event) => run(event.data.command));`

### BP-JAVASCRIPT-030 Use Web Crypto for secret values
`Math.random` is predictable. Make tokens, reset codes and keys with `crypto.getRandomValues` or `crypto.randomUUID`. In browsers `randomUUID` exists only in a secure context.
Good: `const token = crypto.getRandomValues(new Uint8Array(32));`
Bad: `const token = Math.random().toString(36).slice(2);`

### BP-JAVASCRIPT-031 Copy data with structuredClone, not with JSON
A JSON round trip turns a `Date` into a string and a `Map` or `Set` into `{}`, and it drops `undefined` values. `structuredClone` keeps these, but it throws on functions and does not keep class prototypes.
Good: `const copy = structuredClone(order);`
Bad: `const copy = JSON.parse(JSON.stringify(order));`

### BP-JAVASCRIPT-032 Remove listeners and timers with their owner
A listener on a long-lived object keeps the handler and its data in memory. When the owner closes, abort the `signal` that you passed to `addEventListener` and clear its intervals.
Good: `window.addEventListener("resize", onResize, { signal: controller.signal });`
Bad: `open() { window.addEventListener("resize", () => this.layout()); }`

### BP-JAVASCRIPT-033 Do not depend on the unload event
Chrome no longer fires `unload` by default, and mobile browsers often skip it. Save state on `visibilitychange` when the page becomes hidden, and send data with `navigator.sendBeacon` or `fetch` with `keepalive`.
Good: `document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") navigator.sendBeacon("/log", data); });`
Bad: `window.addEventListener("unload", () => fetch("/log", { method: "POST", body: data }));`

### BP-JAVASCRIPT-034 Match new features to the oldest supported runtime
Before you use a recent method or syntax, check `engines.node`, the browser list and the CI images. A missing method fails only when the line runs, and unknown syntax stops the whole file.
Good: `a.union(b)` with `"engines": { "node": ">=22" }`
Bad: `map.getOrInsert(key, [])` with `"engines": { "node": ">=24" }`

### BP-JAVASCRIPT-035 Do not let a using resource outlive its block
A resource declared with `using` or `await using` is disposed when the block ends, even when a closure or a returned object still holds it. In an async function write `return await` for a call on the resource, or it is disposed while the call still runs.
Good: `await using db = await connect(); return await db.query(sql);`
Bad: `await using db = await connect(); return db.query(sql);`

## Change log

- 2026-10-31: first version from public MDN and ECMAScript documentation.
- 2026-11-22: fact check. BP-002 now shows `===` and the default value topic moved to the new BP-017. BP-003, BP-010 and BP-013 are recommendations with a reason or a measurable check. BP-009 example no longer conflicts with BP-005. Idioms removed.
- 2026-11-22: second fact check. BP-002 allows the `== null` exception. BP-007 names the non-mutating array methods. New BP-018 is about keys that come from input.
- 2026-11-28: third fact check. All rules are true for the lines 2024, 2025 and 2026. BP-013 now uses plainer wording.
- 2027-01-02: removed BP-001, 002, 003, 010, 013 and 015 (linter work, general advice or Node.js topics). Sharpened the other old rules. Added BP-019 to BP-035.
