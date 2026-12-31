---
technology: grpc
updated: "2027-01-02"
---
# gRPC: common rules

## Rules

### BP-GRPC-001 Never reuse or renumber a field
Do not change a field type or make a `repeated` field single, because data can be lost. Put removed numbers and names in `reserved`, unquoted in editions.
Good: `reserved 4; reserved "legacy_id";`
Bad: reuse number `4` for a new field.

### BP-GRPC-002 Start every enum with an unspecified zero value
Name it `<ENUM>_UNSPECIFIED`, give it no business meaning, and prefix all values with the enum name.
Good: `enum Status { STATUS_UNSPECIFIED = 0; STATUS_ACTIVE = 1; }`
Bad: `enum Status { ACTIVE = 0; }`

### BP-GRPC-003 Give each method its own request and response message
`Empty`, wrapper types and shared messages cannot change for one method alone. A reviewer may accept an exception with a reason.
Good: `rpc DeleteOrder(DeleteOrderRequest) returns (DeleteOrderResponse);`
Bad: `rpc DeleteOrder(google.protobuf.StringValue) returns (google.protobuf.Empty);`

### BP-GRPC-004 Version the package and do not rename it
The wire path is `/package.Service/Method`, so renaming any part breaks clients. Version the package, and add `v2` next to `v1` for a breaking change.
Good: `package shop.orders.v1;`
Bad: rename `rpc GetOrder` to `rpc FetchOrder` in place.

### BP-GRPC-006 Set a deadline on every call
There is no default deadline. `withDeadlineAfter` fixes a point in time, so call it per request and never store that stub. A call in the context of a server call inherits its deadline. In Kotlin, `withTimeout` sends no deadline to the server.
Good: `stub.withDeadlineAfter(2, TimeUnit.SECONDS).getOrder(request)`
Bad: `this.orders = stub.withDeadlineAfter(2, TimeUnit.SECONDS);`

### BP-GRPC-007 Return the right status code
An exception without a gRPC status reaches the client as `UNKNOWN`. Map domain errors in one place to codes such as `INVALID_ARGUMENT`, `NOT_FOUND`, `FAILED_PRECONDITION` or `ABORTED` (conflict). Use `UNAVAILABLE` only when a retry of the same call can work.
Good: `responseObserver.onError(Status.NOT_FOUND.withDescription("no order " + id).asRuntimeException());`
Bad: `throw new OrderNotFoundException(id);` with no mapping.

### BP-GRPC-008 Keep error messages safe
The status description goes to the client, so put no stack traces, SQL or secrets in it. For data the client acts on, send `google.rpc.Status` with `StatusProto`.
Good: `Status.INVALID_ARGUMENT.withDescription("quantity must be positive")`
Bad: `Status.INTERNAL.withDescription(exception.toString())`

### BP-GRPC-009 Reuse channels and shut them down
A channel is costly, so share one per target. At shutdown call `shutdown()`, `awaitTermination` with a limit, then `shutdownNow()`.
Good: one `ManagedChannel` bean per backend with a destroy method.
Bad: `ManagedChannelBuilder.forTarget(target).build()` in a request method.

### BP-GRPC-010 Use TLS and verify the peer
Use `usePlaintext()` only in tests or behind an encrypting local proxy. Keep certificate and host name checks on. Authenticate callers and authorize each method.
Good: `Grpc.newChannelBuilder(target, TlsChannelCredentials.create())`
Bad: `.trustManager(InsecureTrustManagerFactory.INSTANCE)` or `.endpointIdentificationAlgorithm("")`

### BP-GRPC-011 Retry only safe calls with a service config
Use `retryPolicy` in the service config, not a loop around the stub, and start with `UNAVAILABLE` only. Retry or hedge only idempotent methods or methods with an idempotency key.
Good: `"retryPolicy": {"maxAttempts": 3, "initialBackoff": "0.2s", "maxBackoff": "2s", "backoffMultiplier": 2, "retryableStatusCodes": ["UNAVAILABLE"]}`
Bad: `while (true) { try { return stub.charge(req); } catch (StatusRuntimeException e) { } }`

### BP-GRPC-012 Keep messages small
The default receive limit is 4 MiB. Stream or page big or unbounded data, and do not raise the limit to a huge value.
Good: `rpc Download(DownloadRequest) returns (stream Chunk);`
Bad: `maxInboundMessageSize(Integer.MAX_VALUE)`

### BP-GRPC-013 Respect flow control in streams
`onNext` does not wait for a slow receiver, so memory fills up. In a long stream, write only while `isReady()` is true and continue in `setOnReadyHandler` of `ServerCallStreamObserver`, set before the method returns. A grpc-kotlin `Flow` does this.
Good: `out.setOnReadyHandler(() -> { while (out.isReady() && rows.hasNext()) out.onNext(rows.next()); if (!rows.hasNext() && !done.getAndSet(true)) out.onCompleted(); });`
Bad: `for (var row : millionRows) out.onNext(row);`

### BP-GRPC-014 Stop work when the call is cancelled
gRPC does not interrupt a running handler. In long work, check `Context.current().isCancelled()` or set a cancel handler.
Good: `serverObserver.setOnCancelHandler(() -> job.cancel(true));`
Bad: a long export loop that never checks for cancellation.

### BP-GRPC-016 Do not ping more often than the server allows
A default server accepts a ping without data only every 5 minutes during a call, and every 2 hours without calls. A faster client gets `too_many_pings` and is disconnected. To ping more, the server owner must change its `permitKeepAlive` settings.
Good: `keepAliveTime(5, TimeUnit.MINUTES)`
Bad: `keepAliveTime(10, TimeUnit.SECONDS).keepAliveWithoutCalls(true)` against a default server.

### BP-GRPC-017 Keep reflection and admin services private
Reflection, Channelz and `AdminInterface.getStandardServices()` show the API or internal state. Keep them from public callers. Use `ProtoReflectionServiceV1`, not the deprecated `ProtoReflectionService.newInstance()`.
Good: add `ProtoReflectionServiceV1.newInstance()` only in a `dev` profile or on an internal port.
Bad: reflection on a public endpoint without authentication.

### BP-GRPC-018 Limit the threads and calls of a server
The default executor is unbounded, and Netty does not limit calls per connection. Set a bounded executor, and `maxConcurrentCallsPerConnection` on a public server. Use `directExecutor()` only when no callback blocks.
Good: `NettyServerBuilder.forPort(port).executor(boundedPool).maxConcurrentCallsPerConnection(100)`
Bad: `directExecutor()` with a handler that calls JDBC.

### BP-GRPC-019 End each response stream exactly once
Every path calls `onCompleted` or `onError` once and sends nothing after it. `StreamObserver` is not thread-safe, so synchronize when several threads write.
Good: `responseObserver.onError(error); return;`
Bad: `responseObserver.onError(error);` without `return`, and the code goes on to `onNext`.

### BP-GRPC-020 Fork the context for work that outlives the call
The server `Context` is cancelled when the call ends, also after success, and outgoing calls that use it fail with `CANCELLED`. Start such work in `Context.current().fork()`, with its own deadline.
Good: `Context.current().fork().run(() -> audit.withDeadlineAfter(5, TimeUnit.SECONDS).record(event, observer));`
Bad: an async `audit.record(event, observer);` right before `onCompleted()`.

### BP-GRPC-021 Check the order and threads of interceptors
`intercept` of a builder or `ServerInterceptors` runs the last added interceptor first, so add authentication after those that need the identity. Pass data with `Contexts.interceptCall` and a `Context.Key`, not a `ThreadLocal`. To reject a call, close it and do not call `next.startCall`. Do not log all `Metadata` (it can hold tokens).
Good: `return Contexts.interceptCall(Context.current().withValue(USER, user), call, headers, next);`
Bad: `userThreadLocal.set(user); return next.startCall(call, headers);`

### BP-GRPC-022 Report health and shut down gracefully
Register the health service of `io.grpc.protobuf.services` (not the deprecated `io.grpc.services`). At shutdown call `enterTerminalState()`, `server.shutdown()`, `awaitTermination` with a limit, then `shutdownNow()`.
Good: `health.enterTerminalState(); server.shutdown(); if (!server.awaitTermination(20, SECONDS)) server.shutdownNow();`
Bad: only `server.shutdownNow()` in the shutdown hook.

### BP-GRPC-023 Balance calls across server instances
The default `pick_first` policy uses one connection, so behind an L4 balancer or a ClusterIP Service calls stay on one instance. Use an L7 proxy, or `round_robin` with a headless Service and `maxConnectionAge` on the server.
Good: `forTarget("dns:///orders-headless:9090").defaultLoadBalancingPolicy("round_robin")`
Bad: `forTarget("orders:9090")` to a ClusterIP Service with several pods and no L7 proxy.

### BP-GRPC-024 Keep gRPC and Protobuf versions matched
Use `grpc-bom` and give `protoc-gen-grpc-java` the same version. The protobuf-java runtime must not be older than `protoc`. `grpc-protobuf` brings only protobuf-java 3.25, so declare a 4.x runtime for a newer `protoc`. Never force it below 3.25.5 (CVE-2024-7254).
Good: `protoc` 37.1 with `com.google.protobuf:protobuf-java:4.37.1`
Bad: `protoc` 37.1 and no protobuf-java version in the build.

### BP-GRPC-025 Do not force another Netty version under grpc-netty
gRPC 1.83 and newer is built on Netty 4.2. A framework BOM or a forced version can replace it and break gRPC at run time. Use `grpc-netty-shaded`, or keep the Netty version that the gRPC release lists.
Good: `runtimeOnly("io.grpc:grpc-netty-shaded")`
Bad: `grpc-netty` 1.86.0 with `io.netty` forced to 4.1.

### BP-GRPC-026 Run a gRPC release that gets fixes
Only the latest and the previous gRPC Java release get fixes. Netty-based servers before 1.84.0 miss the fix for the stream limit bypass CVE-2026-47244 (1.82.4 and 1.83.1 have it). `grpc-netty-shaded` before 1.75.0 has CVE-2025-55163. If a framework sets the version, update the framework.
Good: `io.grpc:grpc-bom:1.86.0`
Bad: a server that stays on `grpc-netty-shaded` 1.74.0.

### BP-GRPC-027 Catch StatusException from Kotlin stubs
Kotlin coroutine stubs throw `StatusException`, so a catch of `StatusRuntimeException` never matches. In a handler, an escaping `CancellationException`, also from `withTimeout`, reaches the client as `CANCELLED`.
Good: `catch (e: StatusException) { if (e.status.code == Status.Code.NOT_FOUND) return null else throw e }`
Bad: `catch (e: StatusRuntimeException) { return null }` around a coroutine stub call.

### BP-GRPC-028 Do not block the dispatcher of a Kotlin handler
grpc-kotlin runs handlers on `Dispatchers.Default` unless you or your framework pass another context. The server builder `executor` does not change this. Move blocking calls to `Dispatchers.IO`.
Good: `override suspend fun getOrder(request: GetOrderRequest) = withContext(Dispatchers.IO) { load(request) }`
Bad: a JDBC call in a `suspend` handler without `withContext`.

### BP-GRPC-029 Check presence with hasX, not null
Java Protobuf getters never return null. An unset field reads as its default. Use `hasX()` on message and `optional` fields. In partial updates use presence or a `FieldMask`, so defaults do not overwrite data.
Good: `if (request.hasNickname()) user.setNickname(request.getNickname());`
Bad: `if (request.getAddress() != null) save(request.getAddress());`

### BP-GRPC-030 Handle unknown enum values
A value from a newer schema reads as `UNRECOGNIZED` in Java (open enums), and `getNumber()` on it throws. Handle it in each `switch`. The getter with the `Value` suffix gives the number.
Good: `case UNRECOGNIZED, STATUS_UNSPECIFIED -> reject(request.getStatusValue());`
Bad: `int code = request.getStatus().getNumber();`

### BP-GRPC-031 Do not build keys from serialized bytes
The same data can serialize to other bytes after a schema or library change. Do not use the bytes for cache keys, deduplication or equality.
Good: `var key = request.getCustomerId() + ":" + request.getOrderId();`
Bad: `cache.get(sha256(request.toByteArray()))`

### BP-GRPC-032 Test with a real stub and an in-process server
Do not mock stubs. A mock skips deadlines, cancellation and status handling. Use `InProcessServerBuilder` and close server and channel after each test (`GrpcCleanupRule` is for JUnit 4). The in-process transport does not enforce message size limits.
Good: `InProcessServerBuilder.forName(name).directExecutor().addService(service).build().start()`
Bad: `when(blockingStub.getOrder(any())).thenReturn(response)`

## Change log

- 2026-10-31: first version.
- 2026-11-28: fact checks.
- 2027-01-02: removed 005 and 015, added 019 to 032, fixed others.
