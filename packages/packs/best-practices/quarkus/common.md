---
technology: quarkus
updated: "2027-01-02"
---
# Quarkus: common rules

## Rules

### BP-QUARKUS-001 Keep blocking work off the event loop
Methods that return `Uni`, `Multi` or `CompletionStage` and Kotlin `suspend` handlers run on the event loop, and so does `@ConsumeEvent` unless marked blocking. Never call JDBC, `await()` or `Thread.sleep` there: add `@Blocking`, or give an endpoint a plain signature. From 3.35, `@Transactional` alone does not move a `Uni` endpoint off the loop.
Good: `@Blocking @Transactional Uni<Order> create(OrderDto dto)`
Bad: `Uni<Order> get(Long id) { return Uni.createFrom().item(repo.findById(id)); }`

### BP-QUARKUS-002 Return or chain every Uni
A `Uni` is lazy and does nothing without a subscriber. Return it or chain it into the returned pipeline.
Good: `return repo.persist(order).call(() -> audit.record(order.id));`
Bad: `audit.record(order.id);` as a statement, where `record` returns a `Uni`.

### BP-QUARKUS-003 Limit virtual thread endpoints
Use `@RunOnVirtualThread` for blocking I/O, not CPU work, which holds the carrier thread. No worker pool limits these calls, so bound the load on databases and remote services.
Good: `@RunOnVirtualThread @Bulkhead(20) Report load()`
Bad: `@RunOnVirtualThread byte[] render() { return pdfEngine.render(data); }`

### BP-QUARKUS-004 Do not access fields through a bean proxy
An injected `@ApplicationScoped` or `@RequestScoped` bean is a client proxy that forwards only method calls. A Java field (or Kotlin `@JvmField`) read or written through it belongs to the proxy.
Good: `int max = limits.max();`
Bad: `int max = limits.max;` in Java on an injected `@ApplicationScoped` bean.

### BP-QUARKUS-005 Keep request data out of shared beans
`@ApplicationScoped` and `@Singleton` beans serve many requests at once, and a REST resource without a scope annotation normally does too. Do not keep a user, a request value or a non thread-safe object in their fields.
Good: `String user = identity.getPrincipal().getName();` as a local variable.
Bad: `this.currentUser = identity.getPrincipal().getName();` in a resource.

### BP-QUARKUS-006 Roll back on checked exceptions
`@Transactional` commits when a checked exception leaves the method. Set `rollbackOn`, also in Kotlin for exceptions that extend `Exception` but not `RuntimeException`.
Good: `@Transactional(rollbackOn = Exception.class) void pay() throws PaymentException`
Bad: `@Transactional void pay() throws PaymentException`

### BP-QUARKUS-007 Put retries outside the transaction
With `@Retry` and `@Transactional` on one method, all attempts share one transaction, which the first failure may have spoiled, and a failed commit is not retried. Retry only work that is safe to repeat.
Good: `@Retry(maxRetries = 2) Receipt pay(Long id) { return tx.pay(id); }` where `tx.pay` is `@Transactional`.
Bad: `@Retry @Transactional Receipt pay(Long id)`

### BP-QUARKUS-008 Do not run one reactive session in parallel
In Hibernate Reactive, do not join `@Transactional` or `@WithTransaction` pipelines with `Uni.combine().all()` or `Uni.join().all()`, because they can share one session. Do not mix the two annotation families.
Good: `findA().chain(a -> findB().map(b -> merge(a, b)))`
Bad: `Uni.combine().all().unis(service.saveA(), service.saveB()).asTuple()` with both methods `@WithTransaction`.

### BP-QUARKUS-009 Prevent overlapping and duplicate jobs
A `@Scheduled` method can start while its last run is active, and every application instance runs it. Set `concurrentExecution = SKIP` when overlap is unsafe. `SKIP` covers one instance only, so for one run per cluster use clustered `quarkus-quartz` or a database lock.
Good: `@Scheduled(every = "1m", concurrentExecution = SKIP) void syncPrices()`
Bad: `@Scheduled(every = "1m") void chargeDueInvoices()` in a service with two replicas.

### BP-QUARKUS-010 Limit every cache and key it fully
A `@CacheResult` Caffeine cache has no size or time limit until you set one. The arguments are the key, and a method without arguments has one entry for all callers. Pass the user or tenant ID as an argument.
Good: `quarkus.cache.caffeine."prices".maximum-size=1000` with `expire-after-write=10M`.
Bad: `@CacheResult(cacheName = "profile") Profile current()` that reads `SecurityIdentity` inside.

### BP-QUARKUS-011 Reuse REST clients and set timeouts
Each `QuarkusRestClientBuilder.build` creates a new HTTP client and connection pool, so build once. The defaults wait 15 s to connect and 30 s to read, so set timeouts that fit the caller.
Good: `quarkus.rest-client.prices.read-timeout=2000` with `@RestClient PriceClient prices`.
Bad: `QuarkusRestClientBuilder.newBuilder().baseUri(uri).build(PriceClient.class)` inside a request method.

### BP-QUARKUS-012 Mask credentials in client logs
List `Authorization` and `Cookie` in `masked-headers`. From 3.34 both are masked by default, but your value replaces the list. 3.33 LTS and older mask nothing by default.
Good: `quarkus.rest-client.logging.masked-headers=Authorization,Cookie,X-Api-Key`
Bad: `quarkus.rest-client.logging.masked-headers=X-Api-Key`

### BP-QUARKUS-013 Secure endpoints with annotations
With no security annotation and no permission rule, an endpoint is public. Annotate resources, and in a protected service set `quarkus.security.jaxrs.deny-unannotated-endpoints=true`. Do not rely on `quarkus.http.auth.permission` paths alone, which had several bypass advisories.
Good: `@RolesAllowed("admin") @DELETE @Path("/{id}")`
Bad: `quarkus.http.auth.permission.admin.paths=/admin/*` as the only check of the admin resource.

### BP-QUARKUS-014 Verify the access token audience
`quarkus-oidc` checks the audience of access tokens only when `quarkus.oidc.token.audience` is set, so a token that the provider issued for another service passes. With `quarkus-smallrye-jwt`, set `mp.jwt.verify.audiences`.
Good: `quarkus.oidc.token.audience=orders-service`
Bad: a bearer token service with `auth-server-url` and `client-id` but no audience.

### BP-QUARKUS-015 Keep CORS origins exact
By default Quarkus allows credentials for every origin that matches the list or a regex, so list exact origins. In a regex, escape each dot (`\\\\.` in a properties file) and never put `.*` right before the domain. Use `*` or `/.*/` only for `%dev`.
Good: `quarkus.http.cors.origins=${WEB_ORIGIN}` with one exact origin.
Bad: `quarkus.http.cors.origins=/.*yourcompany.example/`

### BP-QUARKUS-016 Add CSRF protection for browser logins
CSRF protection is not on by default. When the browser sends the credential by itself (OIDC `web-app`, form or Basic login), protect state changes with `quarkus-rest-csrf` or the CORS origin check.
Good: `implementation("io.quarkus:quarkus-rest-csrf")` in a form application.
Bad: `quarkus.oidc.application-type=web-app` with `@POST` form endpoints and neither protection.

### BP-QUARKUS-017 Trust forwarded headers only from the proxy
With `quarkus.http.proxy.proxy-address-forwarding=true`, a caller can fake its address and scheme in headers. Set `quarkus.http.proxy.trusted-proxies`, or make sure that only the proxy can reach the service.
Good: `quarkus.http.proxy.trusted-proxies=10.0.0.5`
Bad: forwarding enabled and no trusted proxy on a service that clients reach directly.

### BP-QUARKUS-018 Prefix production connections with %prod
A datasource URL or broker address without a prefix also applies to dev and test, turns Dev Services off and can point tests at a real system.
Good: `%prod.quarkus.datasource.jdbc.url=${DB_URL}`
Bad: `quarkus.datasource.jdbc.url=jdbc:postgresql://db.yourcompany.example/shop`

### BP-QUARKUS-019 Do not let Hibernate change production schemas
Allow `drop-and-create`, `drop` and `update` of `schema-management.strategy` (older name `database.generation`) only for `%dev` and `%test`. Use migrations such as Flyway or Liquibase.
Good: `%dev.quarkus.hibernate-orm.schema-management.strategy=drop-and-create`
Bad: `quarkus.hibernate-orm.schema-management.strategy=update`

### BP-QUARKUS-020 Know what is fixed at build time
A property with a lock in the reference, such as `quarkus.datasource.db-kind`, is fixed at build time, so a deployment variable has no effect. `application.properties` is packaged, so keep secrets out of it.
Good: `quarkus.datasource.db-kind=postgresql` in the file and `QUARKUS_DATASOURCE_PASSWORD` at run time.
Bad: `QUARKUS_DATASOURCE_DB_KIND=mariadb` in a deployment manifest.

### BP-QUARKUS-021 Size the JDBC pool for all instances
The default `quarkus.datasource.jdbc.max-size` is 50 from 3.31 (20 before). Keep the sum over all instances below the connection limit of the database.
Good: `quarkus.datasource.jdbc.max-size=10` for 8 replicas and a limit of 100.
Bad: the default pool for 8 replicas and a limit of 100.

### BP-QUARKUS-022 Turn on graceful shutdown
Graceful HTTP shutdown is off by default, so a deployment can cut running requests. Set `quarkus.shutdown.timeout`.
Good: `quarkus.shutdown.timeout=20s`
Bad: an HTTP service with rolling updates and no shutdown timeout.

### BP-QUARKUS-023 Plan for a failed Kafka message
The default `failure-strategy` is `fail`, so one nacked record stops processing. Choose `dead-letter-queue`, or `ignore` when loss is acceptable. A method that takes `Message<T>` must `ack` or `nack` on every path.
Good: `mp.messaging.incoming.orders.failure-strategy=dead-letter-queue`
Bad: `return CompletableFuture.completedFuture(null);` for a `Message<Order>` without `ack`.

### BP-QUARKUS-024 Do not bind entities to request bodies
A client can set every bound field of an entity, such as `id`, `ownerId` or `role`, and Panache public fields make this easy. Accept a DTO and copy the allowed fields.
Good: `@POST void create(CreateUser dto)`
Bad: `@POST @Transactional void create(User user) { user.persist(); }`

### BP-QUARKUS-025 Limit what a client controls in a query
Do not call `listAll()` on a growing table: page and cap the size. Never pass client text to `Sort.disableEscaping()`, which allows HQL injection.
Good: `User.findAll(Sort.by("name")).page(page, Math.min(size, 100)).list()`
Bad: `User.listAll(Sort.by(sortParam).disableEscaping())`

### BP-QUARKUS-026 Roll back test data
`@Transactional` on a test commits its changes. Use `@TestTransaction`. It does not cover HTTP calls, which commit in their own transaction.
Good: `@Test @TestTransaction void savesOrder()`
Bad: `@Test @Transactional void savesOrder()`

### BP-QUARKUS-027 Kotlin: no suspend test in @QuarkusTest
JUnit skips a `suspend` test in a `@QuarkusTest` class with only a warning, so the build can stay green. Use `runBlocking<Unit>` in a normal function.
Good: `@Test fun saves() = runBlocking<Unit> { service.save(order) }`
Bad: `@Test suspend fun saves() { service.save(order) }`

### BP-QUARKUS-028 Kotlin: no @Transactional on suspend functions
The JTA interceptor does not know coroutines. It commits when the function first suspends, and later writes run outside of that transaction. Put the transaction in a normal function.
Good: `@Transactional fun save(order: Order)`
Bad: `@Transactional suspend fun save(order: Order)`

### BP-QUARKUS-029 Register reflection targets for native builds
In a native executable, a class that Quarkus cannot detect has no reflection data, so its JSON fails or is empty. Declare the type in the endpoint signature or add `@RegisterForReflection`.
Good: `RestResponse<Legume> get()`
Bad: `Response get() { return Response.ok(new Legume()).build(); }` with an unregistered `Legume`.

### BP-QUARKUS-030 Do not freeze run values in static fields
A native build runs static initializers at build time by default, so a time or environment value in a `static` field is frozen in the executable.
Good: `private final Instant started = Instant.now();` in a bean.
Bad: `static final String HOST = System.getenv("HOSTNAME");`

## Change log

- 2027-01-02: first version, checked against Quarkus guides, advisories and source code.
