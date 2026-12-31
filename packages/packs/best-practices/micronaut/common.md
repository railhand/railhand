---
technology: micronaut
updated: "2027-01-02"
---
# Micronaut: common rules

## Rules

### BP-MICRONAUT-001 Let the platform choose module versions
Set one platform version (Gradle plugin, BOM or `micronaut-parent`) and give no version to artifacts that it manages. A pinned module can create an untested mix or keep a vulnerable release.
Good: `implementation("io.micronaut:micronaut-http-server-netty")`
Bad: `implementation("io.micronaut:micronaut-http-server-netty:5.2.0")`

### BP-MICRONAUT-002 Add the processor for each feature
Beans, serializers, repositories and validators are generated at compile time. Add each processor for main and test code: `annotationProcessor` in Java, `ksp` or `kapt` in Kotlin. With Lombok, list Lombok first.
Good: `ksp("io.micronaut.data:micronaut-data-processor")`
Bad: `annotationProcessor("io.micronaut.data:micronaut-data-processor")` in a Kotlin project, which does not process Kotlin code.

### BP-MICRONAUT-003 Give factory beans a scope
A `@Factory` method with only `@Bean` has prototype scope, unlike in Spring, so each injection point gets a new instance. Put `@Singleton` on pools, clients and other shared objects.
Good: `@Singleton SqsClient sqsClient() { ... }`
Bad: `@Bean SqsClient sqsClient() { ... }`

### BP-MICRONAUT-004 Do not expect singletons to exist at startup
`@Singleton` beans are created on first use. Startup work in `@PostConstruct` may never run, and a missing property fails only on a request. Listen to `StartupEvent`, or use `@Context`.
Good: `@EventListener void onStart(StartupEvent event) { consumer.start(); }`
Bad: `@Singleton class Consumer { @PostConstruct void start() { ... } }` that nothing injects.

### BP-MICRONAUT-005 Keep blocking calls off the event loop
Controllers, filter methods and WebSocket handlers run on the Netty event loop unless `micronaut.server.thread-selection` moves them. Add `@ExecuteOn(TaskExecutors.BLOCKING)` when they call JDBC, JPA, file I/O or a blocking client, also through a service.
Good: `@ExecuteOn(TaskExecutors.BLOCKING) @Get("/{id}") Book find(Long id) { ... }`
Bad: `@Get("/{id}") Book find(Long id) { return jdbcRepository.findById(id).orElseThrow(); }`

### BP-MICRONAUT-006 Make sure that input is validated
Constraints need `micronaut-validation` and its processor. A `@Body` object is checked only with `@Valid`, also for each nested object. A repository checks entity constraints only when its type argument has `@Valid`.
Good: `HttpResponse<?> create(@Body @Valid OrderRequest request)`
Bad: `HttpResponse<?> create(@Body OrderRequest request)` where `OrderRequest` has `@NotBlank` fields.

### BP-MICRONAUT-007 Do not send exception messages to clients
The default error response hides the message of an unhandled exception. Do not copy it into an `@Error` or `ExceptionHandler` response, and do not set `micronaut.server.error-response-include-message: always`.
Good: `log.error("request failed", e); return HttpResponse.serverError(new JsonError("Internal error"));`
Bad: `return HttpResponse.serverError(new JsonError(e.getMessage()));`

### BP-MICRONAUT-008 List the allowed CORS origins
`micronaut.server.cors.enabled: true` without an entry under `configurations` allows requests from every origin. Add a configuration with `allowed-origins`.
Good: `micronaut.server.cors.configurations.web.allowed-origins: ["${APP_ORIGIN}"]`
Bad: `cors.enabled: true` with no `configurations`.

### BP-MICRONAUT-009 Do not trust client address and host headers
The default address resolver reads `Forwarded` and `X-Forwarded-For` before the socket address, so a client can fake it. For IP checks or rate limits set `micronaut.server.client-address-header` to a header that your proxy always overwrites. Set `micronaut.server.host-resolution.allowed-hosts` when code builds links from the host.
Good: `micronaut.server.client-address-header: X-Real-IP` behind a proxy that overwrites it.
Bad: `if (addressResolver.resolve(request).startsWith("10.")) { allowAdmin(); }`

### BP-MICRONAUT-010 Allow-list sort properties from requests
A `Pageable` bound from a request lets the client choose the sort fields. A native query uses them as SQL names, and other queries can sort by hidden fields. Check each property against a fixed set.
Good: `pageable.getSort().getOrderBy().forEach(order -> requireAllowed(order.getProperty()));`
Bad: a `@Query(nativeQuery = true)` method that gets the request `Pageable` unchecked.

### BP-MICRONAUT-011 Handle a 404 from a declarative client
A blocking `@Client` method does not throw on HTTP 404. It returns `null` or an empty `Optional`, and a `void` method succeeds. Declare `Optional` or a nullable type and check it, or return `HttpResponse` where the status matters.
Good: `Optional<User> find(Long id);`
Bad: `void delete(Long id);` where a missing target must be an error.

### BP-MICRONAUT-012 Retry only calls that are safe to repeat
`@Retryable` needs `micronaut-retry`, and on an HTTP client it also retries 4xx errors except 404. Do not put it on non-idempotent calls unless the server accepts an idempotency key.
Good: `@Retryable @Get("/{id}") Optional<Order> find(Long id);`
Bad: `@Client("payments") @Retryable interface Payments { @Post Receipt charge(@Body Charge charge); }`

### BP-MICRONAUT-013 Keep client filter credentials away from redirects
A client filter runs again for a redirected request. It can send an API key or token to another host, even after the client removed the `Authorization` header. For such a client set `follow-redirects: false`, or check the target host in the filter.
Good: `micronaut.http.services.billing.follow-redirects: false`
Bad: a `@ClientFilter` that calls `request.bearerAuth(token)` for a client that follows redirects.

### BP-MICRONAUT-014 Keep TLS checks on
`insecure-trust-all-certificates: true` accepts any certificate. Use a trust store for a private CA or a self-signed certificate.
Good: `micronaut.http.services.billing.ssl.trust-store.path: ${TRUSTSTORE_PATH}`
Bad: `micronaut.http.client.ssl.insecure-trust-all-certificates: true`

### BP-MICRONAUT-015 Give secrets no default value
A placeholder default is used when the variable is missing, so production can start with a public password or signing key.
Good: `secret: ${JWT_SECRET}`
Bad: `secret: ${JWT_SECRET:pleaseChangeThisSecretForANewOne}`

### BP-MICRONAUT-016 Save changes of JDBC entities explicitly
Micronaut Data JDBC, R2DBC and MongoDB have no dirty checking. A changed object is not written when the transaction ends. Call an update method.
Good: `book.setTitle(title); repository.update(book);`
Bad: `repository.findById(id).ifPresent(book -> book.setTitle(title));` in a `@Transactional` method.

### BP-MICRONAUT-017 Fetch associations with @Join
Micronaut Data JDBC and R2DBC have no lazy loading. Without `@Join` on the query, an association is not filled or the read fails. Do not load it with one query per row.
Good: `@Join("author") Optional<Book> findById(Long id);`
Bad: `repository.findById(id).map(book -> book.getAuthor().getName())` without `@Join`.

### BP-MICRONAUT-018 Add @Version to entities with concurrent writes
Without a version the last write wins, and an update or delete of a missing row reports no error. With `@Version` they fail with `OptimisticLockException`, but a partial update needs a `@Version` parameter and `deleteById` does not check.
Good: `@Version Long version;`
Bad: read a balance, change it and call `repository.update(account)` on an entity without `@Version`.

### BP-MICRONAUT-019 Run side effects after the commit
An `@EventListener` runs at once, also when the transaction rolls back later. Use `@TransactionalEventListener` for mail, messages and remote calls. It is skipped without an active transaction, and database writes in it need `REQUIRES_NEW`.
Good: `@TransactionalEventListener void send(OrderPlaced event) { mailer.send(event); }`
Bad: `@EventListener void send(OrderPlaced event)` for an event published in a `@Transactional` method.

### BP-MICRONAUT-020 Mark serialized types as @Serdeable
With Micronaut Serialization every type in a body, also nested ones, needs `@Serdeable`, `@SerdeImport` (for a class that you cannot change) or a custom serializer. Else the call fails at run time.
Good: `@Serdeable record OrderResponse(String id, List<Line> lines) {}` with `@Serdeable` on `Line`.
Bad: a controller that returns a record with no `@Serdeable`.

### BP-MICRONAUT-021 Expect empty values to be missing in JSON
Micronaut Serialization uses `NON_EMPTY` by default, so `null` values and empty lists are missing in the output. When a client needs the field, set `@JsonInclude` or `micronaut.serde.serialization.inclusion`.
Good: `@JsonInclude(JsonInclude.Include.ALWAYS) List<Item> items`
Bad: an API contract that promises `"items": []` with the default setting.

### BP-MICRONAUT-022 Validate the issuer and audience of JWTs
The `iss` and `aud` checks of `claims-validators` run only when their properties are set. Without them a token that your provider issued for another service can be accepted.
Good: `micronaut.security.token.jwt.claims-validators: {issuer: "${ISSUER}", audience: orders-api}`
Bad: a JWKS `url` with no `claims-validators` entry.

### BP-MICRONAUT-023 Protect cookie and session logins against CSRF
When `micronaut.security.authentication` is `cookie`, `session` or `idtoken`, add `micronaut-security-csrf`. Its filter checks only form and multipart requests by default. List other types that change state in `micronaut.security.csrf.filter.content-types`, and never change state with GET.
Good: `implementation("io.micronaut.security:micronaut-security-csrf")`
Bad: a form that posts to a cookie-authenticated application without this module.

### BP-MICRONAUT-024 Keep management endpoints protected
Never set `endpoints.all.sensitive: false`. Keep endpoints such as `env`, `beans`, `threaddump`, `refresh`, `stop` and every write method behind authentication, also in a custom `@Endpoint`.
Good: `endpoints.health.sensitive: false` and the other endpoints left sensitive.
Bad: `@Endpoint(id = "cache", defaultSensitive = false)` with an `@Delete` method.

### BP-MICRONAUT-025 Know what a rolled back test cannot show
`@MicronautTest` rolls back the transaction of each test, so commit errors and after-commit listeners never happen. HTTP calls to the embedded server use other transactions, which do commit. For these tests use `transactional = false` and clean the data.
Good: `@MicronautTest(transactional = false)` for a test of an after-commit listener.
Bad: a test of a `@TransactionalEventListener` with the default `@MicronautTest`.

### BP-MICRONAUT-026 Pass the context to other threads
The request, security and tracing context does not follow work that you start with `CompletableFuture.supplyAsync` or your own executor. Wrap the task with `PropagatedContext.wrapCurrent`.
Good: `executor.execute(PropagatedContext.wrapCurrent(() -> { audit(id); }));`
Bad: `CompletableFuture.runAsync(() -> audit(id));`

## Change log

- 2027-01-02: first version, written from the official documentation and security advisories. A person must review it.
