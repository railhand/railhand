---
technology: junit
updated: "2027-01-02"
---
# JUnit: common rules

These rules are true for JUnit 5 and JUnit 6. They use JUnit Jupiter and, for mocks, Mockito. Line files add the facts that differ.

## Rules

### BP-JUNIT-001 Use the JUnit line of the repository, not JUnit 4 annotations
Use JUnit 6 for new code with no required version. Jupiter ignores `@Before` and `@After` of JUnit 4, and without the migration support module also `@Rule` and `@Ignore`. On the JUnit Platform, JUnit 4 tests run only with the Vintage engine.
Good: `@BeforeEach void setUp()` in a class with `org.junit.jupiter.api.Test`.
Bad: `@org.junit.Before void setUp()` in the same class, which never runs.

### BP-JUNIT-016 Declare tests so that JUnit runs them
JUnit skips a `@Test` method that is `private`, `static` or returns a value, and the build stays green. A `@Nested` class must be an inner class (in Kotlin `inner class`). From 5.13, set `junit.platform.discovery.issue.severity.critical=WARNING` in `junit-platform.properties` to fail the run on such mistakes.
Good: `@Nested class WhenEmpty { @Test void rejects() { ... } }`
Bad: `@Test private void rejectsNull() { ... }`

### BP-JUNIT-017 Make sure that each assertion can fail the test
A failed assertion on another thread or in a callback often does not reach the test. An assertion in a loop over an empty collection never runs. Wait for the result, assert on the test thread, and check the size before you check each element.
Good: `assertEquals("ok", executor.submit(service::load).get(2, SECONDS));`
Bad: `executor.submit(() -> assertEquals("ok", service.load()));`

### BP-JUNIT-018 Do not use an assumption to check behavior
A failed assumption aborts the test and does not fail it, so the build stays green. Use `assumeTrue` only for a condition of the environment, such as a missing tool. Check the code under test with assertions.
Good: `assumeTrue(System.getenv("DOCKER_HOST") != null, "no Docker");`
Bad: `assumeTrue(order.isPaid());`

### BP-JUNIT-004 Assert the exact exception of one call
`assertThrows` also accepts a subclass, so `Exception.class` passes for an unexpected `NullPointerException`. Name the most specific type and keep only the call under test in the lambda. A `try` and `catch` with no `fail` passes when nothing is thrown.
Good: `var order = validOrder(); assertThrows(LimitExceededException.class, () -> account.pay(order));`
Bad: `assertThrows(RuntimeException.class, () -> account.pay(buildOrder()));`

### BP-JUNIT-014 Check the order of assertion arguments
Jupiter takes the expected value first and the message last. Code in the JUnit 4 order, with the message first, can compile and always pass, for example with `assertNotNull` or `assertNotEquals` on strings.
Good: `assertNotNull(name, "user name");`
Bad: `assertNotNull("user name", name);`, which checks only the literal.

### BP-JUNIT-019 Know which thread a timeout uses
`assertTimeoutPreemptively` and `@Timeout(threadMode = SEPARATE_THREAD)` run code on another thread. A Spring test transaction is not there, so writes can be committed and not rolled back. `assertTimeout` does not stop code that hangs.
Good: `@Timeout(5) @Test @Transactional void savesOrder()`
Bad: `assertTimeoutPreemptively(ofSeconds(5), () -> repo.save(order));` in a `@Transactional` test.

### BP-JUNIT-006 Never wait with a fixed sleep
A fixed sleep makes a test slow and flaky. Wait for the event with a time limit, for example with a `CountDownLatch`, a `Future.get` or `verify(mock, timeout(...))`. Inject a `Clock` into code that reads the time.
Good: `verify(listener, timeout(2000)).onDone();`
Bad: `Thread.sleep(2000); verify(listener).onDone();`

### BP-JUNIT-007 Do not share mutable state between tests
JUnit creates a new test instance for each method, but `static` fields, singletons and database rows stay. No test may need data or an order from another test. With `@TestInstance(PER_CLASS)`, reset instance fields in `@BeforeEach`.
Good: `@BeforeEach void init() { cart = new Cart(); }`
Bad: `static List<Order> saved = new ArrayList<>();` that several tests change.

### BP-JUNIT-005 Use @TempDir for files and folders
`@TempDir` gives a new folder and deletes it later. Do not write to a fixed path. A `static` `@TempDir` field is shared by all tests of the class.
Good: `@Test void exports(@TempDir Path dir) { ... }`
Bad: `Path out = Path.of("/tmp/report.csv");`

### BP-JUNIT-020 Do not expect per-test setup for dynamic tests
`@BeforeEach` and `@AfterEach` run once for a `@TestFactory` method, not for each `DynamicTest`. Fields and mocks keep their state between the dynamic tests. Create the state inside each executable, or use a parameterized test.
Good: `dynamicTest(name, () -> { var cart = new Cart(); check(cart, item); })`
Bad: dynamic tests that all add items to one `cart` field from `@BeforeEach`.

### BP-JUNIT-021 Check what a parameter source really passes
In `@CsvSource` an empty unquoted column is `null` and `''` is an empty string. Extra columns are ignored by default, so an expected value can stay unused. With 5.12 or newer, `junit.jupiter.params.argumentCountValidation=strict` turns this into an error.
Good: `@CsvSource({"abc, 3", "'', 0"}) void length(String text, int expected)`
Bad: `@CsvSource("abc, 3") void reads(String text)`, which never checks the `3`.

### BP-JUNIT-022 Keep the state of an extension in the Store
One extension instance can serve many tests, also in parallel. A field in the extension leaks state from one test to another. Keep per-test values in `context.getStore(namespace)`.
Good: `context.getStore(NS).put("start", clock.instant());`
Bad: `private Instant start;` in an extension, set in `beforeEach`.

### BP-JUNIT-023 Use a static field for RegisterExtension with class callbacks
With the default lifecycle, JUnit silently ignores `BeforeAllCallback` and `AfterAllCallback` of a non-static `@RegisterExtension` field. Make the field `static` (`@JvmStatic` in a Kotlin `companion object`).
Good: `@RegisterExtension static ServerExtension server = new ServerExtension();`
Bad: `@RegisterExtension ServerExtension server` for an extension that starts in `beforeAll`.

### BP-JUNIT-015 Lock shared resources before you run tests in parallel
Parallel execution needs `junit.jupiter.execution.parallel.enabled=true` and a concurrent mode. `@ResourceLock` protects only against tests that declare the same resource. Lock every test that writes it (`READ_WRITE`) or reads it (`READ`), and remove fixed ports and shared files.
Good: `@ResourceLock(value = Resources.SYSTEM_PROPERTIES, mode = ResourceAccessMode.READ)`
Bad: a lock only on the test that calls `System.setProperty`, while other tests read the value.

### BP-JUNIT-024 Keep strict stubs in Mockito tests
`MockitoExtension` uses strict stubs. They report unused stubs (`UnnecessaryStubbingException`) and calls with other arguments (`PotentialStubbingProblem`). Fix the stub or the code, and do not make a whole class lenient.
Good: `lenient().when(config.zone()).thenReturn(UTC);` for one shared stub.
Bad: `@MockitoSettings(strictness = Strictness.LENIENT)` on a test class.

### BP-JUNIT-025 Close static and constructor mocks
`mockStatic` and `mockConstruction` stay active on the thread until closed and can break later tests. Open them in try-with-resources. They work only on the current thread, so code on another thread calls the real method.
Good: `try (var ids = mockStatic(Ids.class)) { ids.when(Ids::next).thenReturn("1"); }`
Bad: `mockStatic(Ids.class);` in `@BeforeEach` with no `close`.

### BP-JUNIT-026 Remember that typed matchers do not match null
`any(Type.class)`, `anyString()` and `anyInt()` do not match `null`. A `never()` check with them passes when the code passes `null`. Use `any()`, `isNull()` or `nullable(Type.class)` when `null` counts.
Good: `verify(mailer, never()).send(any());`
Bad: `verify(mailer, never()).send(anyString());` when the address can be `null`.

### BP-JUNIT-027 Construct the object under test yourself
`@InjectMocks` reports no failure when it cannot inject a dependency, and can pass `null` to a constructor. Call the constructor, so the compiler shows a new dependency.
Good: `service = new OrderService(repository, mailer);`
Bad: `@InjectMocks OrderService service;`

### BP-JUNIT-028 Stub a spy with doReturn
`when(spy.method())` calls the real method while you stub it, with its side effects and exceptions. Use `doReturn(value).when(spy).method()`.
Good: `doReturn(rate).when(client).fetchRate();` for a spy `client`.
Bad: `when(client.fetchRate()).thenReturn(rate);`, which calls the real service.

### BP-JUNIT-011 Give every @Disabled a reason
Do not disable, delete or weaken a failing test to pass the build. Give each `@Disabled` a reason, with an issue key when the team has a tracker. For one platform, use a condition such as `@DisabledOnOs`.
Good: `@Disabled("PROJ-123: the fake server has no TLS yet")`
Bad: `@Disabled` with no reason on a test that started to fail.

### BP-JUNIT-012 Align the JUnit artifacts with one BOM
Align `org.junit` artifacts with `junit-bom` or the BOM of the framework. Do not override a framework version without a reason. In Gradle, also declare `junit-platform-launcher` as `testRuntimeOnly`.
Good: `testImplementation(platform("org.junit:junit-bom:6.1.3"))`
Bad: `junit-jupiter-api` 5.10.0 with `junit-jupiter-engine` 5.14.5.

### BP-JUNIT-013 Kotlin: add JvmStatic to BeforeAll in a companion object
Without `@JvmStatic`, JUnit never calls a `@BeforeAll` or `@AfterAll` in a `companion object`, and reports nothing. `@TestInstance(PER_CLASS)` with normal methods also works.
Good: `companion object { @JvmStatic @BeforeAll fun startDb() { ... } }`
Bad: `companion object { @BeforeAll fun startDb() { ... } }`

## Change log

- 2026-11-22: first version, checked against the JUnit user guide of 6.1.3 and 5.14.4.
- 2026-11-22: second review. BP-JUNIT-011 follows the JUnit guide: a reason is recommended and an issue key is a team choice. BP-JUNIT-012 warns that a Spring Boot version can manage an older JUnit release. Added BP-JUNIT-015 for parallel execution.
- 2026-11-28: fact check. BP-JUNIT-015 now says that `@Execution` works only when parallel execution is enabled. All other rules were checked against the user guide of 6.1.3 and the release notes of 5.14.5.
- 2027-01-02: removed advice on style (002, 003, 008, 009, 010). Added 016 to 028 on tests that do not run or cannot fail, timeouts, extensions and Mockito. Sharpened the other rules. Fact check fixes.
