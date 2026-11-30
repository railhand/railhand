---
technology: grpc
updated: "2026-11-28"
---
# gRPC: common rules

## Rules

### BP-GRPC-001 Never reuse or renumber a field
Field numbers are the wire contract. When you remove a field, mark its number and name as `reserved`. Write the names in quotes in proto2 and proto3 and without quotes in editions. Almost never change the type of a field.
Good: `reserved 4; reserved "legacy_id";` in proto3, or `reserved 4; reserved legacy_id;` in an edition.
Bad: reuse number `4` for a new field with another meaning.

### BP-GRPC-002 Start every enum with an unspecified zero value
The zero value is the default on the wire. Name it `<ENUM>_UNSPECIFIED` and prefix all values with the enum name.
Good: `enum Status { STATUS_UNSPECIFIED = 0; STATUS_ACTIVE = 1; }`
Bad: `enum Status { ACTIVE = 0; }`

### BP-GRPC-003 Prefer one request and one response message per method
A primitive or wrapper type cannot get new fields, and a message shared by two methods ties their changes together. A message of its own lets you add fields later without a new method. This is a design default and not a rule of the gRPC documentation, so a reviewer may accept an exception with a reason.
Good: `rpc GetOrder(GetOrderRequest) returns (GetOrderResponse);`
Bad: `rpc GetOrder(google.protobuf.StringValue) returns (Order);`

### BP-GRPC-004 Put a version in the package name
Use a package such as `shop.orders.v1`. Add `v2` only for a breaking change and run both for a time. This is a common design practice and not a rule of the gRPC documentation, so a reviewer may accept another versioning scheme with a reason.
Good: `package shop.orders.v1;`
Bad: `package orders;` and a breaking change in place.

### BP-GRPC-005 Use standard types for time and duration
Use `google.protobuf.Timestamp` for a point in time and `google.protobuf.Duration` for a span of time. Do not invent a number with a unit in its name when a standard type fits. Use `optional` when "not set" is different from the default value.
Good: `google.protobuf.Timestamp created_at = 3;`
Bad: `int64 timeout_millis = 4;` when `google.protobuf.Duration` fits.

### BP-GRPC-006 Set a deadline on every call
A call without a deadline can wait forever. Set a deadline on the client stub per call, and propagate the remaining time to downstream calls. In gRPC Java the deadline of an incoming call is passed on by default to calls that you make in the context of that call.
Good: `stub.withDeadlineAfter(2, TimeUnit.SECONDS).getOrder(request)`
Bad: `stub.getOrder(request)` with no deadline.

### BP-GRPC-007 Return the right status code
Use specific codes: `INVALID_ARGUMENT`, `NOT_FOUND`, `ALREADY_EXISTS`, `FAILED_PRECONDITION`, `PERMISSION_DENIED`, `UNAUTHENTICATED`, `RESOURCE_EXHAUSTED`, `UNAVAILABLE`, `DEADLINE_EXCEEDED`. Do not return `UNKNOWN` or `INTERNAL` for a client mistake.
Good: `Status.NOT_FOUND.withDescription("order " + id)`
Bad: `Status.INTERNAL` for a missing order.

### BP-GRPC-008 Keep error messages safe
The status description goes to the client. Do not put stack traces, SQL or secrets in it. Use rich error details (`google.rpc.Status`) for data that a client can act on.
Good: `Status.INVALID_ARGUMENT.withDescription("quantity must be positive")`
Bad: `Status.INTERNAL.withDescription(exception.toString())`

### BP-GRPC-009 Reuse channels and close them
A channel is expensive and thread-safe. Create one per target and share it. Shut it down with `shutdown()` and `awaitTermination` when the application stops.
Good: one `ManagedChannel` bean per backend.
Bad: a new channel for every call.

### BP-GRPC-010 Use TLS and authenticate calls
Use TLS for all traffic that leaves a trusted network, and mutual TLS or tokens in call credentials for authentication. Check authorization in an interceptor or in the method.
Good: `NettyChannelBuilder.forAddress(host, 443).useTransportSecurity()`
Bad: `usePlaintext()` for a production call.

### BP-GRPC-011 Retry only safe calls, with a service config
Retry `UNAVAILABLE` for idempotent methods, with backoff and a limit. Use the retry policy of the service config and do not write retry loops around the stub. Do not retry methods that create data without an idempotency key.
Good: a retry policy with `maxAttempts` 3, the backoff fields (`initialBackoff`, `maxBackoff`, `backoffMultiplier`) and `retryableStatusCodes: ["UNAVAILABLE"]`
Bad: `while (true) { try { stub.charge(req) } catch (...) { } }`

### BP-GRPC-012 Limit message size and stream big data
The default maximum message size is 4 MiB for receiving. Do not raise it for big payloads. Use server streaming or client streaming with chunks.
Good: `rpc Download(Req) returns (stream Chunk);`
Bad: a single response with a 100 MB `bytes` field.

### BP-GRPC-013 Respect flow control in streams
For a long stream, send from an on-ready handler (`setOnReadyHandler` on `ServerCallStreamObserver`) and write only while `isReady()` is true. Do not drop items when the stream is not ready, and do not buffer without a limit. Always complete or cancel a stream.
Good: `observer.setOnReadyHandler { while (observer.isReady && items.hasNext()) observer.onNext(items.next()) }`
Bad: `for (item in millionItems) observer.onNext(item)` without a check.

### BP-GRPC-014 Handle cancellation on the server
Check `Context.current().isCancelled()` or the observer cancel handler in long work. Stop the work when the client cancels or disconnects.
Good: `serverCallObserver.setOnCancelHandler { job.cancel() }`
Bad: continue a long query after the client has cancelled.

### BP-GRPC-015 Use interceptors for cross-cutting logic
Put logging, metrics, tracing and authentication into interceptors. Keep method code free of this logic.
Good: a `ServerInterceptor` that reads the token from metadata.
Bad: the same header code in each method.

### BP-GRPC-016 Add health checking and keepalive settings
Implement the standard health service. Use keepalive pings to detect broken connections, but keep the client interval at or above the minimum that the server accepts. The server default is 5 minutes, and a client that pings more often gets a `GOAWAY` with `too_many_pings`. Avoid a client interval much below one minute, and avoid pings without calls. The server owner decides whether keepalive is allowed, so agree on the setting with that owner and set `permitKeepAliveTime` on the server when a lower value is accepted.
Good: `grpc.health.v1.Health` service and `keepAliveTime(5, TimeUnit.MINUTES)` on the client.
Bad: `keepAliveTime(10, TimeUnit.SECONDS)` against a server with the default `permitKeepAliveTime`.

### BP-GRPC-017 Consider turning off reflection in production
Reflection lets a caller list your services and message types. The gRPC documentation says that you may not want to expose reflection on an API for public users, because it can be a security issue, and it leaves the choice to you. Register the reflection service only where the tools need it, for example in development, or protect it with authentication. Use `ProtoReflectionServiceV1`, because `ProtoReflectionService` uses the old v1alpha proto and its `newInstance()` is deprecated.
Good: add `ProtoReflectionServiceV1.newInstance()` to the server only in a `dev` profile.
Bad: reflection open on a public endpoint without authentication.

### BP-GRPC-018 Give the server a bounded executor
By default a server runs calls on a static cached thread pool, which has no upper limit. The gRPC Java documentation advises an executor that limits the number of threads. Set one that fits your blocking work, and size database pools to match. Never block the callbacks of an async client.
Good: `NettyServerBuilder.forPort(port).executor(boundedPool)`
Bad: the default executor with a service that blocks on a small database pool.

## Change log

- 2026-11-22: fact check. Fixed 001 (reserved names in editions), 003 (softened), 005 (no wrapper types), 013 (on-ready handler), 014 (wording), 016 (keepalive example and server default), 017 (softened, v1 reflection), 018 (removed unverified advice).
- 2026-11-22: second fact check. BP-GRPC-004 (marked as a design practice), 006 (Java propagates the deadline), 016 (the server owner decides), 017 (the gRPC documentation does mention the reflection risk).
- 2026-10-31: first version from the public gRPC and Protocol Buffers documentation.
- 2026-11-28: third fact check. BP-GRPC-011 (the example retry policy now names the backoff fields that the policy needs).
