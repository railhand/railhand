---
technology: webflux
updated: "2026-11-22"
---
# WebFlux: common rules

## Rules

### BP-WEBFLUX-001 Never block an event loop thread
Do not call `block()`, `Thread.sleep`, blocking JDBC or blocking file I/O in a reactive chain. Move unavoidable blocking work to `Schedulers.boundedElastic()`.
Good: `Mono.fromCallable { legacy.load(id) }.subscribeOn(Schedulers.boundedElastic())`
Bad: `legacy.load(id)` inside `map { }` on the event loop.

### BP-WEBFLUX-002 Do not subscribe inside your own code
Return the `Mono` or `Flux` and let the framework subscribe. A manual `subscribe()` loses errors, cancellation and context.
Good: `fun get(id: String): Mono<Order> = service.find(id)`
Bad: `service.find(id).subscribe { cache.put(id, it) }` inside a handler.

### BP-WEBFLUX-003 Build the pipeline lazily
Nothing happens before a subscription. Wrap code with side effects in `Mono.defer` or `fromCallable`. A `Mono` or a value that you pass to `switchIfEmpty(x)` or `onErrorReturn(x)` is evaluated when the chain is built. The function that you pass to `onErrorResume` is lazy.
Good: `.switchIfEmpty(Mono.defer { create() })`
Bad: `.switchIfEmpty(create())` where `create()` writes data when it is built.

### BP-WEBFLUX-004 Handle errors in the chain
Use `onErrorResume`, `onErrorMap` and `onErrorReturn` to recover from an error or to translate it. Use `doOnError` only for a side effect such as a log line, because it does not handle the error. Do not use try and catch around a chain, because most errors arrive later as a signal. Use `Mono.fromCallable` for code that throws a checked exception.
Good: `.onErrorMap(SQLException::class.java) { StorageException(it) }`
Bad: `try { service.load(id).map { parse(it) } } catch (e: Exception) { Mono.empty() }` that never sees a later error.

### BP-WEBFLUX-005 Set timeouts and a bounded retry with backoff
Use `timeout(Duration)` on every remote call. Use `retryWhen(Retry.backoff(3, Duration.ofMillis(200)))` only for idempotent calls and filter the errors.
Good: `.timeout(Duration.ofSeconds(2)).retryWhen(Retry.backoff(3, Duration.ofMillis(200)).filter(::isTransient))`
Bad: `.retry()` without a limit.

### BP-WEBFLUX-006 Limit concurrency in flatMap
`flatMap` runs inner publishers in parallel. Pass a concurrency value for large sources, or use `concatMap` to keep the order.
Good: `ids.flatMap({ client.load(it) }, 8)`
Bad: `Flux.fromIterable(millionIds).flatMap { client.load(it) }`

### BP-WEBFLUX-007 Respect backpressure and avoid collectList on big streams
Stream large results to the client as `Flux`. Do not collect an unbounded stream into memory. Use `limitRate` or `buffer` with a size.
Good: `@GetMapping("/items", produces = [MediaType.APPLICATION_NDJSON_VALUE]) fun items(): Flux<Item> = repo.findAll()`
Bad: `repo.findAll().collectList()` for a table with millions of rows.

### BP-WEBFLUX-008 Share one WebClient and set pool and timeout options
Create `WebClient` from the injected `WebClient.Builder`. Configure the Reactor Netty connection pool, connect timeout and response timeout once. By default every client uses the global Reactor Netty resources, so the main gain is one place for the settings.
Good: one `WebClient` bean per remote system with `responseTimeout`.
Bad: `WebClient.create()` in each method.

### BP-WEBFLUX-009 Use retrieve and handle status codes
Prefer `retrieve()` and `onStatus` for errors. Use `exchangeToMono` only when you need the status or the headers to choose how to decode. After the returned `Mono` completes, Spring releases a body that you did not read, so you cannot read the response later in another operator.
Good: `.exchangeToMono { if (it.statusCode().is2xxSuccessful) it.bodyToMono<Order>() else it.createError<Order>() }`
Bad: `.exchangeToMono { Mono.just(it) }` and a read of the body in a later operator.

### BP-WEBFLUX-010 Do not use ThreadLocal for request data
A request can run on many threads. Use the Reactor `Context` or Micrometer context propagation for trace IDs and security data.
Good: `.contextWrite { it.put("requestId", id) }`
Bad: `MDC.put("requestId", id)` and a read in another operator.

### BP-WEBFLUX-011 Keep the whole model non-blocking
Use `suspend` functions or `Mono` and `Flux` throughout. Do not mix a blocking repository with a reactive controller. Use R2DBC or a reactive driver, or isolate the blocking part.
Good: `ReactiveCrudRepository` or `suspend fun` with a coroutine repository.
Bad: a `JpaRepository` call in a `Mono.map`.

### BP-WEBFLUX-012 Test with StepVerifier and WebTestClient
Use `StepVerifier` for publishers and `WebTestClient` for endpoints. Use virtual time for delays. Never use `Thread.sleep` in a test.
Good: `StepVerifier.withVirtualTime { service.delayed() }.thenAwait(Duration.ofSeconds(5)).expectNext(x).verifyComplete()`
Bad: `service.delayed().block()` and a sleep.

### BP-WEBFLUX-013 Choose the return type with care
Return `Mono<T>` for zero or one value and `Flux<T>` for many. Do not return `Mono<List<T>>` for a stream. Do not return `Mono<Void>` and ignore a failure.
Good: `fun items(): Flux<Item>`
Bad: `fun items(): Mono<List<Item>>` for a long stream.

### BP-WEBFLUX-014 Use debugging tools only where needed
Use `checkpoint("name")` and `log()` while you debug. Do not enable `Hooks.onOperatorDebug()` in production, because it captures a stack trace in every operator and costs memory and CPU. For global debugging in production use `ReactorDebugAgent.init()` from `reactor-tools`, which does not have this cost. Micrometer observation gives metrics and traces, but it does not replace assembly traces.
Good: `.checkpoint("load order")` for one chain, or `ReactorDebugAgent.init()` at the start of a service.
Bad: `Hooks.onOperatorDebug()` in the main function of a service.

### BP-WEBFLUX-015 Release resources with using and doFinally
Use `Mono.using` or `Flux.using` for resources, and `doFinally` for cleanup that must run on completion, error and cancel. The function of `using` must return a `Publisher`.
Good: `Flux.using({ open() }, { Flux.fromStream(it.lines()) }, { it.close() })` where `open()` returns a `BufferedReader`.
Bad: close a resource only in `doOnNext` of the last element.

## Change log

- 2026-11-22: fixed after a fact check. BP-WEBFLUX-003 (`onErrorResume` is lazy), 004 (error operators), 007 (valid NDJSON constant), 008 (global resources), 009 (body is released), 011 (title), 013 (title), 014 (`ReactorDebugAgent`), 015 (valid example, title).
- 2026-10-31: first version from the public Spring Framework and Reactor documentation.
