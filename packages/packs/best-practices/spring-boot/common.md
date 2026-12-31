---
technology: spring-boot
updated: "2027-01-02"
---
# Spring Boot: common rules

## Rules

### BP-SPRINGBOOT-002 Bind configuration with typed properties
Use `@ConfigurationProperties` for groups of related keys. Constraints run only when the class has `@Validated`, and nested objects are checked only when the field has `@Valid`.
Good: `@Validated @ConfigurationProperties("billing") record Billing(@Valid @NotNull Client client) {}`
Bad: `record Billing(@NotNull Duration timeout)` with no `@Validated`, so a missing value is accepted.

### BP-SPRINGBOOT-003 Keep secrets out of the repository
Read passwords, tokens and keys from the environment or a secret store. A default value inside a placeholder is also a committed secret.
Good: `spring.datasource.password: ${DB_PASSWORD}`
Bad: `spring.datasource.password: ${DB_PASSWORD:admin123}`

### BP-SPRINGBOOT-017 Keep singleton beans free of request state
All request threads share controllers and services. Do not keep request or user data in their fields, and do not share mutable objects such as a plain `HashMap` without protection.
Good: pass `userId` as a parameter of the method.
Bad: `private var currentUser: User? = null` in a `@Service`, set at the start of each request.

### BP-SPRINGBOOT-018 Call annotated methods through the proxy
`@Transactional`, `@Async`, `@Cacheable`, `@Retryable` and `@PreAuthorize` have no effect on a call from the same class or on a `private` or `final` method. Most of them also need an `@Enable...` annotation, for example `@EnableAsync`, `@EnableCaching` or `@EnableMethodSecurity`.
Good: `reportService.generate()` on the injected bean.
Bad: `this.generate()` where `generate` is `@Async`, so it runs on the caller thread.

### BP-SPRINGBOOT-005 Put transactions on the service layer
Put `@Transactional` on the service method that is one unit of work, with `readOnly = true` for reads. Do not call HTTP services or brokers inside it, because it holds a database connection. `REQUIRES_NEW` takes a second connection and can empty the pool.
Good: `@Transactional fun place(order: Order)` that only works with the database.
Bad: `@Transactional` on a method that calls a slow payment API between two writes.

### BP-SPRINGBOOT-019 Set rollback for checked exceptions
By default only `RuntimeException` and `Error` roll back, so a checked exception commits the earlier writes. This is also true in Kotlin and in reactive methods. Set `rollbackFor`, or `rollbackOn = ALL_EXCEPTIONS` on `@EnableTransactionManagement`.
Good: `@Transactional(rollbackFor = Exception.class)`
Bad: `@Transactional void importFile() throws IOException` that keeps half of the rows after a failure.

### BP-SPRINGBOOT-020 Run side effects after the commit
A message or email that is sent inside a transaction is not undone by a rollback. Use `@TransactionalEventListener` (after commit by default), or an outbox table when the message must not be lost. Writes in an after commit listener are not committed without `REQUIRES_NEW`.
Good: `@TransactionalEventListener fun on(e: OrderPlaced) = mailer.send(e)`
Bad: `repo.save(order)` then `kafka.send(topic, event)` in one `@Transactional` method.

### BP-SPRINGBOOT-021 Protect concurrent updates
A read, change and save sequence can lose updates, and `@Transactional` alone does not prevent this at common isolation levels. Use `@Version`, one atomic update statement or a row lock. Enforce uniqueness with a database constraint.
Good: `@Version private long version;`
Bad: `if (!repo.existsByEmail(email)) repo.save(User(email))` with no unique constraint.

### BP-SPRINGBOOT-022 Avoid N+1 queries and paging in memory
A lazy relation that is read in a loop runs one query per row, so load it with a `join fetch`, an entity graph or a batch size. Before Hibernate 7.4 (Boot 3.5 and 4.0) a collection `join fetch` with `Pageable` also pages in memory.
Good: `@EntityGraph(attributePaths = "lines")` on the query whose rows are read with their lines.
Bad: `repo.findAll().forEach { total += it.lines.size }` with lazy `lines`.

### BP-SPRINGBOOT-007 Keep entities out of the API
Do not return JPA entities and do not bind requests to them, because clients can then read or set fields such as `role`. Set `spring.jpa.open-in-view` to `false`. The default `true` hides lazy queries in the web layer.
Good: `fun update(@Valid @RequestBody req: UpdateProfileRequest)`
Bad: `fun update(@RequestBody user: UserEntity) = repo.save(user)`

### BP-SPRINGBOOT-023 Limit page size and sort fields from clients
Lower `spring.data.web.pageable.max-page-size` (default 2000) and allow only known sort fields, above all for native queries. Set `spring.data.web.pageable.serialization-mode` to `via-dto`, because the JSON of `PageImpl` is not stable.
Good: `require(pageable.sort.all { it.property in SORTABLE })`
Bad: a native query method that takes the `Pageable` of the request unchanged.

### BP-SPRINGBOOT-015 Change the schema with migrations
Use Flyway or Liquibase with `ddl-auto` set to `validate` or `none`, and never edit a migration that already ran. During a rolling deploy old and new instances run together, so remove a column only when no running version uses it.
Good: add the new column in one release and remove the old one in a later release.
Bad: `spring.jpa.hibernate.ddl-auto: update` in production.

### BP-SPRINGBOOT-006 Validate input and return safe errors
Use `@Valid` on request bodies and nested fields. The annotations do nothing without a validator such as `spring-boot-starter-validation`. Map errors to `ProblemDetail` in one `@RestControllerAdvice`, without exception messages or stack traces.
Good: `fun create(@Valid @RequestBody req: CreateRequest)`
Bad: `ResponseEntity.status(500).body(ex.message)`

### BP-SPRINGBOOT-008 Secure the application by default
End each `SecurityFilterChain` with `anyRequest().authenticated()` or `denyAll()`. Turn CSRF off only when the browser sends no credential by itself (no session cookie, no Basic login). Do not use `web.ignoring()` for application paths, because it skips all security filters.
Good: `.requestMatchers("/public/**").permitAll().anyRequest().authenticated()`
Bad: `csrf { disable() }` in an application with form login.

### BP-SPRINGBOOT-024 Check access to each object
A login check does not show that the user may access this record. Check the owner or tenant in the query or with `@PreAuthorize`.
Good: `repo.findByIdAndOwnerId(id, principal.id)`
Bad: `repo.findById(id)` with an id from the URL in an endpoint for end users.

### BP-SPRINGBOOT-025 Validate the issuer and audience of JWTs
Set `issuer-uri` and `audiences` for the resource server, because the audience is not checked by default. `setJwtValidator` replaces the default validators, so combine yours with `JwtValidators.createDefaultWithIssuer`.
Good: `spring.security.oauth2.resourceserver.jwt.audiences: orders-api`
Bad: `decoder.setJwtValidator(audienceValidator)`, which drops the expiry check.

### BP-SPRINGBOOT-026 Do not allow credentials for any CORS origin
List the allowed origins. `allowedOriginPatterns` with `*` and `allowCredentials` set to `true` is accepted at startup and lets every origin make calls with the credentials of the user.
Good: `config.allowedOrigins = listOf(props.webOrigin)`
Bad: `config.allowedOriginPatterns = listOf("*")` with `config.allowCredentials = true`

### BP-SPRINGBOOT-027 Treat uploaded files as hostile
The value of `getOriginalFilename()` comes from the client and can contain `..`, so store files under a generated name. Keep the multipart size limits as low as the use case allows.
Good: `file.transferTo(uploadDir.resolve(UUID.randomUUID().toString()))`
Bad: `file.transferTo(uploadDir.resolve(file.originalFilename!!))`

### BP-SPRINGBOOT-009 Expose only the actuator endpoints you need
Only `health` is exposed over HTTP by default. Do not open `env`, `configprops`, `heapdump`, `loggers` or `shutdown` without authentication, and do not set `show-values: always`. Your own `SecurityFilterChain` replaces the default protection, so secure these paths in it.
Good: `management.endpoints.web.exposure.include: health,info,prometheus`
Bad: `management.endpoints.web.exposure.include: "*"`

### BP-SPRINGBOOT-028 Keep external systems out of the liveness probe
A failed liveness probe restarts the application, so a database outage must not fail it. Probe the `liveness` group and not the whole health endpoint.
Good: a `livenessProbe` on the path `/actuator/health/liveness`.
Bad: `management.endpoint.health.group.liveness.include: livenessState,db`

### BP-SPRINGBOOT-012 Configure every outbound HTTP client
Build a `RestClient` (not `RestTemplate`) from the injected `RestClient.Builder`, or metrics, tracing and Boot settings are missing. Set connect and read timeouts. Pass values as URI variables, so they are encoded and the `uri` metric tag stays small.
Good: `client.get().uri("/orders/{id}", id)` on a client with timeouts.
Bad: `RestClient.create().get().uri(base + "/orders/" + id)`

### BP-SPRINGBOOT-029 Bound the async executor and handle its errors
The default executor has 8 threads and an unbounded queue, so a backlog fills the memory. Set `spring.task.execution.pool.queue-capacity` and `max-size`. An error of a `void` `@Async` method never reaches the caller.
Good: `spring.task.execution.pool.queue-capacity: 500`
Bad: a `void` `@Async` method that sends invoices, with no error handling.

### BP-SPRINGBOOT-030 Plan scheduled jobs for many instances
By default all `@Scheduled` methods share one thread, so a slow job delays the others. Every application instance runs each job, so use a distributed lock when it must run once.
Good: a database lock around the billing job.
Bad: a `@Scheduled` billing run with three replicas and no lock.

### BP-SPRINGBOOT-031 Cache with a full key and a limit
The cache key must contain everything that changes the result, also the user or tenant. Without a cache library Boot uses maps in memory that never remove entries, so use a provider with a size limit and an expiry time in production.
Good: `@Cacheable("prices", key = "{#tenantId, #sku}") fun price(tenantId: String, sku: String)`
Bad: `@Cacheable("profile") fun current()` that reads the user from the security context.

### BP-SPRINGBOOT-032 Limit load when virtual threads are on
With `spring.threads.virtual.enabled` thread pool sizes no longer limit the load, so limit it with the connection pool or a concurrency limit. On Java 21 to 23 blocking inside `synchronized` pins the carrier thread. Set `spring.main.keep-alive` to `true` when only scheduled jobs keep the process running.
Good: Java 25 and a connection pool size from a load test.
Bad: virtual threads on Java 21 with a driver that blocks inside `synchronized`.

### BP-SPRINGBOOT-010 Use Testcontainers for integration tests
Test repositories and migrations on the database engine of production, with containers and `@ServiceConnection`. An in-memory database accepts other SQL and locks in other ways.
Good: a `@Bean @ServiceConnection` method that returns a PostgreSQL container.
Bad: H2 in tests when production runs PostgreSQL.

### BP-SPRINGBOOT-033 Do not trust a test that only rolls back
A `@Transactional` test never commits, so it can hide lazy loading errors, missing flushes and after commit listeners. Flush and clear before you check, or commit and clean up. With `RANDOM_PORT` the server writes are not rolled back.
Good: `entityManager.flush(); entityManager.clear()` before the assertion.
Bad: a `@Transactional` test that calls `save` and checks the same object.

## Change log

- 2026-10-31: first version from the public Spring Boot documentation.
- 2026-11-28: fact checks of all four lines (also on 2026-11-22).
- 2027-01-02: full review. Added rules 017 to 033. Removed rules 001, 004, 011, 013, 014 and 016 (obvious or taste).
- 2027-01-02: rule 019 also names reactive methods. It replaces BP-WEBFLUX-021.
