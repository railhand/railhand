---
technology: webflux
updated: "2027-01-02"
---
# WebFlux: common rules

## Rules

### BP-WEBFLUX-001 Never block an event loop thread
No `block()`, `Thread.sleep`, JDBC, JPA, `RestTemplate`, `RestClient` or blocking file I/O in a reactive chain or `suspend` handler. An `@HttpExchange` method on `WebClient` that returns a plain value blocks too. Move unavoidable blocking work to `Schedulers.boundedElastic()` or `Dispatchers.IO`.
Good: `Mono.fromCallable { legacy.load(id) }.subscribeOn(Schedulers.boundedElastic())`
Bad: `.map { legacy.load(it) }` on the event loop.

### BP-WEBFLUX-002 Return or compose every Mono and Flux
Nothing runs without a subscription, so a `repo.save(x)` whose result is dropped does nothing. Do not call `subscribe()` in a handler or pipeline, because errors, cancellation and context are lost.
Good: `return repo.save(order).flatMap { events.publish(it) }`
Bad: `repo.save(order); return Mono.just(order)`

### BP-WEBFLUX-003 Build the pipeline lazily
The argument of `switchIfEmpty(x)` or `then(x)` is evaluated when the chain is built, also when it is not used. If that evaluation does work, as in `Mono.just(call())`, use `Mono.defer`, `fromSupplier` or `fromCallable`.
Good: `.switchIfEmpty(Mono.fromSupplier { newDraft(id) })`
Bad: `.switchIfEmpty(Mono.just(newDraft(id)))`

### BP-WEBFLUX-004 Handle errors in the chain
`try`/`catch` around a chain misses later error signals. Use `onErrorResume` or `onErrorMap` for specific errors. Do not use `onErrorContinue`: it acts on operators above it and only some support it.
Good: `.flatMap { client.load(it).onErrorResume(NotFound::class.java) { Mono.empty() } }`
Bad: `.flatMap { client.load(it) }.onErrorContinue { e, _ -> log.warn("skip", e) }`

### BP-WEBFLUX-005 Set timeouts and a bounded, filtered retry
Give every remote call a timeout, and retry only idempotent calls, with `Retry.backoff` and a `filter`. `timeout` before `retryWhen` limits each attempt, after it all attempts together. Exhausted retries fail with a new exception that wraps the last one.
Good: `.timeout(Duration.ofSeconds(2)).retryWhen(Retry.backoff(3, Duration.ofMillis(200)).filter(::isTransient))`
Bad: `.retry()` on a `POST`.

### BP-WEBFLUX-006 Limit concurrency in flatMap
`flatMap` runs 256 inner publishers at once by default and does not keep the order. Pass a concurrency value for remote calls and queries. `concatMap` runs them one by one, and `flatMapSequential` keeps the order with concurrency.
Good: `ids.flatMap({ client.load(it) }, 8)`
Bad: `Flux.fromIterable(millionIds).flatMap { client.load(it) }`

### BP-WEBFLUX-007 Stream large results, do not collect them
`collectList()` and `Mono<List<T>>` keep every element in memory. Return a `Flux` as NDJSON or SSE for large or endless results. Send a heartbeat on idle SSE streams to detect lost clients.
Good: `@GetMapping("/items", produces = [MediaType.APPLICATION_NDJSON_VALUE]) fun items(): Flux<Item>`
Bad: `repo.findAll().collectList()` for a table with millions of rows.

### BP-WEBFLUX-008 Share one configured WebClient per remote system
Build it once from the injected `WebClient.Builder`, for metrics and tracing. Reactor Netty has no response timeout by default, so set `responseTimeout` (or the Boot property) and a connect timeout. A custom `ConnectionProvider` allows only 2 connections per CPU core (at least 16) by default, and one provider per call is a leak.
Good: one bean with `HttpClient.create(provider).responseTimeout(Duration.ofSeconds(5))`
Bad: `WebClient.create(url)` in each method.

### BP-WEBFLUX-009 Check the status before you decode
`retrieve()` turns 4xx and 5xx into errors. `exchangeToMono` does not, so check the status. It releases an unread body when its result completes, so a later operator cannot read it.
Good: `.exchangeToMono { if (it.statusCode().is2xxSuccessful) it.bodyToMono<Order>() else it.createError<Order>() }`
Bad: `.exchangeToMono { it.bodyToMono<Order>() }` that decodes an error body as an order.

### BP-WEBFLUX-010 Keep request data in the Reactor Context
One request runs on many threads, so `ThreadLocal` and `MDC.put` values are lost or leak to another request. Use `contextWrite` and `deferContextual`. For log and trace IDs add `io.micrometer:context-propagation` and set `spring.reactor.context-propagation=auto` (Boot) or call `Hooks.enableAutomaticContextPropagation()`.
Good: `.contextWrite { it.put("requestId", id) }`
Bad: `MDC.put("requestId", id)` and a read in a later operator.

### BP-WEBFLUX-012 Test with StepVerifier and WebTestClient
A `StepVerifier` without a verify call never runs, so the test passes. With virtual time, create the publisher inside the supplier. Test WebFlux endpoints with `WebTestClient`, because `RestTestClient` mock setups are servlet only.
Good: `StepVerifier.withVirtualTime { service.delayed() }.thenAwait(Duration.ofSeconds(5)).expectNext(x).verifyComplete()`
Bad: `StepVerifier.create(service.load(id)).expectNext(order)` with no verify call.

### BP-WEBFLUX-014 Keep debug switches out of production
`Hooks.onOperatorDebug()` captures a stack trace for every operator. `wiretap(true)` and `enableLoggingRequestDetails(true)` can write tokens and personal data to logs. Use `checkpoint("name")`, or `ReactorDebugAgent.init()` from `reactor-tools`.
Good: `.checkpoint("load order")`
Bad: `Hooks.onOperatorDebug()` in `main`, or `wiretap(true)` in production.

### BP-WEBFLUX-015 Clean up on completion, error and cancel
`doOnSuccess` and `doOnError` do not run when the subscriber cancels. Tie a resource to the chain with `Flux.using` or `Mono.usingWhen`, or use `doFinally`.
Good: `Mono.usingWhen(locks.acquire(key), { work() }, { it.release() })`
Bad: `locks.acquire(key).flatMap { l -> work().doOnSuccess { l.releaseNow() } }`

### BP-WEBFLUX-016 Handle empty results
`zip` and `zipWith` complete empty and cancel the other source when one side is empty, as a `Mono<Void>` always is. `map` and `flatMap` after a `Mono<Void>` never run. A controller that returns an empty `Mono` answers 200 with no body.
Good: `repo.deleteById(id).then(events.publish(id))`
Bad: `repo.deleteById(id).flatMap { events.publish(id) }`

### BP-WEBFLUX-017 Do not cache errors by accident
`Mono.cache()` and `cache(ttl)` replay errors and empty results too, with `cache()` forever. For a token or remote configuration use `cache(ttlForValue, ttlForError, ttlForEmpty)` with zero for errors and empty.
Good: `login().cache({ Duration.ofMinutes(50) }, { Duration.ZERO }, { Duration.ZERO })`
Bad: `val token: Mono<Token> = login().cache()`

### BP-WEBFLUX-018 Configure Sinks and check emission
`multicast().onBackpressureBuffer()` shuts down for good when its last subscriber cancels, so pass `autoCancel = false` for a long-lived stream. `tryEmitNext` reports a lost event only in its result, for example when two threads emit at once. Check it, or use `emitNext` with `busyLooping`.
Good: `Sinks.many().multicast().onBackpressureBuffer<Event>(256, false)`
Bad: `sink.tryEmitNext(event)` from many request threads with an ignored result.

### BP-WEBFLUX-019 Expect a client disconnect to cancel the chain
A closed connection can cancel the handler chain, so a sequence of writes can stop half way. Keep such writes in one transaction. Work that must finish belongs outside the request, for example in an outbox.
Good: `tx.transactional(orders.save(order).then(outbox.save(event)))`
Bad: `orders.save(order).then(stock.reserve(order))` with no transaction.

### BP-WEBFLUX-020 Do not cancel a reactive transaction by accident
A cancel signal rolls back a reactive transaction. `take`, `next` and `timeout` after the transactional publisher send one, so consume the whole publisher.
Good: `tx.transactional(repo.saveAll(items).then())`
Bad: `tx.transactional(repo.saveAll(items)).next()`

### BP-WEBFLUX-022 Make sure that R2DBC save() inserts new entities
Without `@Version`, Spring Data R2DBC `save()` runs an update for an entity that already has an id. An update that matches no row succeeds and stores nothing. For ids that the application creates, call `insert`, implement `Persistable` or add a nullable `@Version` property.
Good: `template.insert(Order(id = UUID.randomUUID()))`
Bad: `orderRepository.save(Order(id = UUID.randomUUID()))`

### BP-WEBFLUX-023 Bind SQL parameters
Never join input into the SQL text of `DatabaseClient`. Use named parameters and `bind`.
Good: `db.sql("select * from orders where status = :status").bind("status", status)`
Bad: `db.sql("select * from orders where status = '$status'")`

### BP-WEBFLUX-024 Do not query while a result is still streaming
In a transaction all queries share one connection, so a query in `flatMap` over rows that still arrive can hang. Join in SQL, or collect the bounded outer result first.
Good: `orders.findOpen().collectList().flatMapIterable { it }.concatMap { lines.findByOrderId(it.id) }`
Bad: `orders.findOpen().flatMap { lines.findByOrderId(it.id) }` in a transaction.

### BP-WEBFLUX-025 Limit the wait for an R2DBC connection
By default `r2dbc-pool` has 10 connections and no acquire timeout, so callers can wait forever. Set `maxAcquireTime` and size the pool for the load.
Good: `spring.r2dbc.pool.max-acquire-time: 3s`
Bad: `ConnectionPoolConfiguration.builder(factory).maxSize(50).build()` in production, with no `maxAcquireTime`.

### BP-WEBFLUX-026 Retire idle HTTP connections
Reactor Netty sets no idle time limit on pooled connections. When a server or load balancer closes one first, a request can fail with a connection reset. Set `maxIdleTime` below the idle timeout of the other side.
Good: `ConnectionProvider.builder("billing").maxConnections(100).maxIdleTime(Duration.ofSeconds(50)).build()`
Bad: no `maxIdleTime` behind a load balancer with a 60 second idle timeout.

### BP-WEBFLUX-027 Pass values as URI variables
Joining values into the URI string lets input change the path or query, and each value creates a new `uri` tag in client metrics. Use a template.
Good: `client.get().uri("/orders/{id}", id)`
Bad: `client.get().uri("/orders/" + id)`

### BP-WEBFLUX-028 Use the reactive security APIs
`SecurityContextHolder` is empty in WebFlux, so use `ReactiveSecurityContextHolder` or `@AuthenticationPrincipal`. `@PreAuthorize` is ignored without `@EnableReactiveMethodSecurity`, and the method must return `Mono`, `Flux` or `Flow`, or be `suspend`.
Good: `ReactiveSecurityContextHolder.getContext().map { it.authentication }`
Bad: `SecurityContextHolder.getContext().authentication` in a handler.

### BP-WEBFLUX-029 Handle uploaded files safely
`filename()` comes from the client, so never use it in a path. The application must `delete()` parts that it reads with `@RequestBody`, or temporary files can stay on disk.
Good: `file.transferTo(dir.resolve(UUID.randomUUID().toString()))`
Bad: `file.transferTo(dir.resolve(file.filename()))`

### BP-WEBFLUX-030 Keep the codec memory limit
Codecs buffer at most 256 KB per object by default and fail with `DataBufferLimitException`. Stream large bodies, or raise `maxInMemorySize` only for the client or endpoint that needs it. Do not remove the limit.
Good: `.codecs { it.defaultCodecs().maxInMemorySize(2 * 1024 * 1024) }`
Bad: `maxInMemorySize(-1)`

### BP-WEBFLUX-031 Release the buffers that you consume
Netty `DataBuffer` objects are pooled. Code that takes them, such as `bodyToFlux(DataBuffer::class.java)`, must pass them on or release them, also on error and cancel.
Good: `DataBufferUtils.write(response.bodyToFlux(DataBuffer::class.java), path)`
Bad: `response.bodyToFlux(DataBuffer::class.java).map { it.readableByteCount() }`

## Change log

- 2027-01-02: removed 021, because it is the same rule as BP-SPRINGBOOT-019. Do not use 021 again.
- 2027-01-02: fixed the kept rules, removed 011 and 013, added 016 to 031.
- 2026-11-22: fact check of several rules.
- 2026-10-31: first version.
