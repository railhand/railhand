# Fake HTTP server

This page shows how to start a fake HTTP server in a test. After it, you can define routes and replies, point your module to the server and check the requests that it sent.

## Why a fake server

A module talks to an outside system over HTTP, for example Jira or Slack. A test must never call the real system. The fake server stands in for it. It listens on `127.0.0.1` and answers from a route table that you write. It records each request, so the test can check what the module sent.

The context of `testModuleContext` has an `http` helper that uses the global `fetch`. So you only give the module the URL of the fake server. You do not replace `fetch`.

Figure: how a module test talks to the fake server.

```mermaid
flowchart LR
  T[your test]:::module -->|startFakeHttp with routes| S[fake server on 127.0.0.1]:::core
  M[your adapter with ctx.http]:::module -->|request| S
  S -->|first matching route| R[reply or sequence step]:::data
  S -->|no route| U[404 and unmatched list]:::blocked
  S --> L[list of requests]:::data
  T -->|read and assert| L
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: blue is the fake server, green is your code, yellow is data and red is a request without a route.

## Start a server

Call `startFakeHttp(routes, t?)`. It returns a `FakeHttpServer` after the server listens on a random port. Give the test context `t` as the second argument. Then the server stops after the test, and the test fails when a request had no route.

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startFakeHttp, testModuleContext } from '@railhand/core-testkit';

test('the module reads an item', async (t) => {
  const server = await startFakeHttp([{ method: 'GET', path: '/items/:id', json: { name: 'Item' } }], t);
  const ctx = await testModuleContext({ moduleId: 'my-module' });

  // Your adapter would call ctx.http with the URL of the fake server.
  const item = await ctx.http.json<{ name: string }>(`${server.url}/items/7`);

  assert.equal(item.name, 'Item');
  assert.equal(server.requestsTo('GET', '/items/7').length, 1);
  assert.equal(server.requests[0]?.params.id, '7');
});
```

The server has these members:

| Member | What it gives |
|---|---|
| `url` | The base URL, for example `http://127.0.0.1:41234`. |
| `port` | The port number. |
| `requests` | Every request, in order. |
| `unmatched` | The requests that no route matched. |
| `addRoute(route)` | Adds a route at the end of the table. |
| `requestsTo(method, path?)` | The requests with this method and, when given, this exact path. |
| `assertNoUnmatched()` | Throws when a request had no route. |
| `close()` | Stops the server, then throws when a request had no route. |

## Write a route

A route is an object with a matcher and a reply. The first route that matches wins.

| Field | Meaning |
|---|---|
| `method` | An HTTP method such as `GET`, or `ANY` for all methods. |
| `path` | An exact path, a pattern with `:name` parts and a last `*`, or a `RegExp`. The path has no query. All parts must match, so `/items` and `/items/` differ. A doubled slash also counts, so `//items` does not match `/items`. |
| `query` | Query values that must be present. Other query values are allowed. |
| `status` | The status code. The default is 200. |
| `headers` | Reply headers. |
| `json` | A JSON body. The content type is `application/json`, unless you set a `content-type` header. |
| `body` | A text body. |
| `fixture` | The path of a file whose content is the body. The content type is `application/json` for `.json` and plain text for other files. |
| `delayMs` | Waits this long before the answer. `close()` ends the wait. |
| `sequence` | A list of replies. They answer in order and the last one repeats. |
| `reply` | A function `(request) => reply` that makes the reply from the request. |

Give one body field. When a reply has more, `json` wins over `fixture`, and `fixture` wins over `body`. A route with `sequence` or `reply` ignores the reply fields of the route itself. A fixture file that cannot be read gives status 500 with a text that names the file.

The values of `:name` parts are in `request.params`. They are decoded, so a bad percent code in the URL gives status 500. A path with `*` at the end matches the rest of the path.

## Replies in order

Use `sequence` to test a retry or a rate limit. The first call gets 429 with a `Retry-After` header and the second gets 200:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startFakeHttp, testModuleContext } from '@railhand/core-testkit';

test('a rate limit is a transient error with a wait time', async (t) => {
  const url = (await startFakeHttp([
    {
      method: 'GET',
      path: '/limited',
      sequence: [{ status: 429, headers: { 'Retry-After': '1' } }, { status: 200, json: { ok: true } }],
    },
  ], t)).url;
  const ctx = await testModuleContext({ moduleId: 'my-module' });

  const first = await ctx.http.request(`${url}/limited`).catch((error: unknown) => error);
  assert.ok(ctx.isOrchError(first));
  assert.equal(first.kind, 'transient');
  assert.equal(first.retryAfterMs, 1000);
  assert.equal((await ctx.http.request(`${url}/limited`)).status, 200);
});
```

The `http` of `testModuleContext` accepts the option `retries` but never retries. So the test sees the first error at once. The retry rule belongs to the engine, and your module only has to give the right error.

To make a reply from the request, use `reply`. The function gets a recorded request:

```ts
{ method: 'POST', path: '/echo', reply: (request) => ({ status: 201, json: { got: request.json } }) }
```

## Read the requests

Each entry of `requests` has these fields:

| Field | Meaning |
|---|---|
| `method`, `path` | The method and the path without the query. |
| `query` | The query values as an object. |
| `headers` | The headers. The names are in lower case. |
| `body` | The body as text. |
| `json` | The body parsed as JSON, or `undefined` when it is empty or not JSON. |
| `params` | The values of the `:name` parts of the route that matched. |

Check the token header, the body and the number of calls. For a secret, use a fake value from the `secrets` option of `testModuleContext`, and check that your module sends it in the right header.

## Unmatched requests

A request without a route gets status 404. The answer has the header `x-fake-http-unmatched` and a JSON body that names the method and the path. The server records the request in `unmatched`.

The test fails later, not at the request. `close()` and `assertNoUnmatched()` throw `The fake HTTP server got N request(s) that no route matched`, with the list of requests. This way the code under test first sees a normal error answer. With the argument `t`, `close` runs after the test, so an unmatched request fails that test. Call `assertNoUnmatched()` yourself when the test must fail at a given line.

## Safety

- The server listens on `127.0.0.1` only, on a random port. A computer in the network cannot reach it. It speaks plain HTTP and has no TLS.
- `blockExternalFetch()` makes the global `fetch` throw for every host except `127.0.0.1`. The name `localhost` is blocked on purpose. Call it at the start of a test and give the returned function to `t.after`.
- `blockExternalFetch` wraps only the global `fetch`. A module that uses `node:http` directly is not blocked. In a module, use `ctx.http`.
- Use only fake values and the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`. Never put a real token or a real URL in a route.
- A fixture file may come from a recorded answer. Scrub it before you commit it, with `npm run scrub-fixture -- <file>`.

This test makes sure that no call leaves the computer:

```ts
import { test } from 'node:test';
import { blockExternalFetch } from '@railhand/core-testkit';

test('no real system is called', (t) => {
  t.after(blockExternalFetch());
  // Run the code under test here. A call to another host throws an error.
});
```

## Next steps

- [Fakes](fakes.md)
- [Contract tests](contract-tests.md)
- [Overview of core-testkit](overview.md)
