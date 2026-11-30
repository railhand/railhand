---
technology: spring-boot
updated: "2026-11-28"
---
# Spring Boot: common rules

## Rules

### BP-SPRINGBOOT-001 Use constructor injection
Declare dependencies as constructor parameters and keep them in `final` fields (or a Kotlin `val`). Do not use field injection.
Good: `class OrderService(private val repo: OrderRepository)`
Bad: `@Autowired private lateinit var repo: OrderRepository`

### BP-SPRINGBOOT-002 Bind configuration with typed properties
Use `@ConfigurationProperties` with an immutable class. Add `@Validated` so that the constraints run, because constraint annotations alone are not checked. Register the class with `@ConfigurationPropertiesScan` or `@EnableConfigurationProperties`. Do not read many values with `@Value`.
Good: `@Validated @ConfigurationProperties("billing") record BillingProperties(@NotNull Duration timeout) {}`
Bad: `@Value("${billing.timeout}") String timeout` in five classes.

### BP-SPRINGBOOT-003 Keep secrets out of the repository
Read secrets from the environment or a secret store. Do not put passwords in `application.yml`. Use profiles only for non-secret differences.
Good: `spring.datasource.password: ${DB_PASSWORD}`
Bad: `spring.datasource.password: admin123`

### BP-SPRINGBOOT-004 Keep controllers thin
A controller maps HTTP to a service call and back. It has no business rules and no transaction. Return DTOs, not entities.
Good: `@GetMapping("/{id}") fun get(@PathVariable id: Long) = service.find(id).toDto()`
Bad: a controller that calls repositories and builds SQL.

### BP-SPRINGBOOT-005 Put transactions on the service layer
Use `@Transactional` on service methods that other beans call, normally public methods. A call from inside the same class does not pass the proxy and starts no transaction. Use `readOnly = true` for queries. Keep a transaction short and free of remote calls.
Good: `@Transactional(readOnly = true) fun find(id: Long)`
Bad: `@Transactional` on a method that calls a slow HTTP service.

### BP-SPRINGBOOT-006 Validate input and map errors to Problem Details
Use Bean Validation on request objects with `@Valid`. Return errors as `ProblemDetail` (RFC 9457) from one `@RestControllerAdvice`.
Good: `@PostMapping fun create(@Valid @RequestBody req: CreateRequest)`
Bad: each controller builds its own error JSON.

### BP-SPRINGBOOT-007 Do not expose entities and avoid lazy loading in views
Use DTOs at the API border. Fetch the data that you need in the service. Do not rely on open-session-in-view.
Good: `spring.jpa.open-in-view: false`
Bad: return a JPA entity with lazy collections from a controller.

### BP-SPRINGBOOT-008 Secure the application by default
Define a `SecurityFilterChain` bean. Deny by default and open only what is needed. Keep CSRF protection on for browser sessions.
Good: `.authorizeHttpRequests { it.requestMatchers("/health/**").permitAll().anyRequest().authenticated() }`
Bad: `.anyRequest().permitAll()` in production.

### BP-SPRINGBOOT-009 Expose only the actuator endpoints you need
Only health is exposed over HTTP by default, so add other endpoints by name and only when you need them. Check what the info endpoint shows (build, Git, SSL and process data) before you expose it. Protect the management port. Use liveness and readiness probes for Kubernetes.
Good: `management.endpoints.web.exposure.include: health,info,prometheus`
Bad: `management.endpoints.web.exposure.include: "*"` on the public port.

### BP-SPRINGBOOT-010 Use Testcontainers for integration tests
Prefer real databases and brokers in containers when production uses them, because an in-memory database can behave differently. Use `@ServiceConnection` to wire them. Use slice tests (`@WebMvcTest`, `@DataJpaTest`) for fast checks. The `PostgreSQLContainer` type has a type parameter on Boot 3.5 (Testcontainers 1.x) and has none on Boot 4.x (Testcontainers 2, where the package of the class also changes), so copy the declaration style of your line.
Good: a `@Bean @ServiceConnection` method that returns the database container in a `@TestConfiguration` class.
Bad: an H2 test database when production runs PostgreSQL and the tests use PostgreSQL features.

### BP-SPRINGBOOT-011 Do not start the full context in every test
Use `@SpringBootTest` only when you need the whole application. Keep test slices small so the suite stays fast, and share the context between tests.
Good: `@WebMvcTest(OrderController::class)` for a controller test.
Bad: `@SpringBootTest` for a unit test of one service.

### BP-SPRINGBOOT-012 Configure timeouts and pools for every outbound client
Do not depend on the default timeouts of the HTTP client library, because they differ between libraries. Set connect and read timeouts on `RestClient`, `WebClient` and database pools. For auto-configured Boot HTTP clients use `spring.http.client.*` (blocking) and `spring.http.reactiveclient.*` (`WebClient`) on 3.5, and `spring.http.clients.*` for both on 4.x. Use observation and metrics for outbound calls.
Good: a client with a 2 second connect timeout and a 5 second read timeout.
Bad: a client that keeps the default timeouts of its library.

### BP-SPRINGBOOT-013 Use structured logs
Log in a structured format in production and include a trace ID. Do not log secrets or personal data.
Good: `logging.structured.format.console: ecs`
Bad: log full request bodies with card numbers.

### BP-SPRINGBOOT-014 Shut down gracefully
Keep `server.shutdown: graceful` and set a timeout for the shutdown phase. Make scheduled and async work stop on shutdown.
Good: `spring.lifecycle.timeout-per-shutdown-phase: 30s`
Bad: kill requests in flight on every deploy.

### BP-SPRINGBOOT-015 Manage database changes with migrations
Use Flyway or Liquibase. Never use `ddl-auto: update` outside a local test.
Good: `spring.jpa.hibernate.ddl-auto: validate` and a migration script.
Bad: `spring.jpa.hibernate.ddl-auto: update` in production.

### BP-SPRINGBOOT-016 Use the Spring Boot dependency management
Import the Boot BOM or plugin and do not set versions of managed libraries by hand. Upgrade to each new minor line within its support window.
Good: a dependency without a version for a library that Boot manages.
Bad: a pinned `jackson` version that differs from the managed one.

## Change log

- 2026-10-31: first version from the public Spring Boot documentation.
- 2026-11-22: fact check. BP-SPRINGBOOT-002 now needs `@Validated`. BP-SPRINGBOOT-010 has no generic container type and says when containers are better. BP-SPRINGBOOT-012 does not claim that default timeouts are infinite.
- 2026-11-22: second fact check. BP-SPRINGBOOT-005 (proxy and self-invocation), 009 (only health is exposed by default, check the info content), 012 (3.5 has `spring.http.reactiveclient.*` for `WebClient`).
- 2026-11-28: fact check against the official docs for all four lines. BP-SPRINGBOOT-001 has clearer words for the `final` field. BP-SPRINGBOOT-010 says that the package of the Testcontainers class also changes in Testcontainers 2.
