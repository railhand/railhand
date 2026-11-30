---
technology: junit
updated: "2026-11-28"
---
# JUnit: common rules

These rules are true for JUnit 5 and JUnit 6. Examples use JUnit Jupiter, the programming model of both lines. Line files add the facts that differ.

## Rules

### BP-JUNIT-001 Use the JUnit line of the repository, and the latest line for new code without a requirement
Find the JUnit version of the repository first (see `index.md`) and apply the rules of that line. A new project with no named version uses the latest line (today JUnit 6). When the line cannot be determined, read the imports and the build files again. If it is still not clear, use the line of the nearest existing test module and tell the user about the doubt. Never mix lines in one module. Never put JUnit 4 types (`org.junit.Test`, `@RunWith`, `@Rule`) into a Jupiter test, because only the Vintage engine runs them, and the Jupiter engine does not.
Good: `import org.junit.jupiter.api.Test;` in a module that uses `junit-bom` 6.1.3.
Bad: `import org.junit.Test;` or `@RunWith(...)` in a class of a Jupiter module.

### BP-JUNIT-002 Test one behavior in each test
A test checks one behavior and its name tells which one. When a test fails, the name should show the cause without a debugger. Use several tests instead of one long test with many steps.
Good: `void rejectsNegativeAmount() { assertThrows(IllegalArgumentException.class, () -> account.deposit(-1)); }`
Bad: `void testAccount()` that creates, deposits, withdraws and closes in one method.

### BP-JUNIT-003 Use a parameterized test with a source for a table of cases
When the same logic runs for many inputs, write one `@ParameterizedTest` with a source such as `@ValueSource`, `@CsvSource`, `@EnumSource` or `@MethodSource`. Each case is reported on its own. The module `junit-jupiter-params` must be on the test classpath (the artifact `junit-jupiter` includes it).
Good: `@ParameterizedTest @CsvSource({"2, 4", "3, 9"}) void squares(int n, int expected) { assertEquals(expected, n * n); }`
Bad: `for (int n : new int[] {2, 3}) { assertEquals(n * n, square(n)); }` inside one `@Test`.

### BP-JUNIT-004 Use assertThrows and not try and catch
`assertThrows` fails when no exception is thrown or when the type is wrong, and it returns the exception so you can check the message. A `try` and `catch` block passes silently when no exception is thrown, unless you add `fail`. The annotation attribute `expected` of JUnit 4 does not exist in Jupiter.
Good: `var e = assertThrows(IllegalStateException.class, () -> service.close()); assertEquals("closed", e.getMessage());`
Bad: `try { service.close(); } catch (IllegalStateException e) { }` with no `fail` after the call.

### BP-JUNIT-005 Use @TempDir for files and folders
The `@TempDir` extension creates a fresh temporary directory and deletes it after the test. It works on a field, or on a parameter of a test method, a lifecycle method or a constructor. Use an instance field or a parameter, so each test has its own folder. A `static` field shares one folder between the tests of the class.
Good: `@Test void writes(@TempDir Path dir) throws IOException { Files.writeString(dir.resolve("a.txt"), "x"); }`
Bad: `Files.createTempFile("test", ".txt")` or a fixed path such as `/tmp/test.txt` that is never deleted.

### BP-JUNIT-006 Never wait with a fixed sleep
A fixed `Thread.sleep` followed by an assertion makes the test slow on a fast machine and flaky on a slow one. Wait for the event: use a `CountDownLatch` or another signal with a limit of time. A poll loop with a short pause is acceptable when you bound it with `@Timeout`. Inject a clock into the code under test instead of waiting for real time.
Good: `assertTrue(done.await(2, TimeUnit.SECONDS));` with a `CountDownLatch done`.
Bad: `Thread.sleep(2000); assertTrue(flag.get());`

### BP-JUNIT-007 Keep tests independent of order and of shared state
By default JUnit creates a new test class instance for each test method, and it runs the methods in an order that is stable but not obvious. Do not depend on that order. Do not keep mutable state in `static` fields or in a shared database row. If you use `@TestInstance(Lifecycle.PER_CLASS)`, reset the fields in `@BeforeEach`.
Good: `@BeforeEach void init() { cart = new Cart(); }` with a non-static field.
Bad: `static List<String> log = new ArrayList<>();` that test B reads after test A wrote to it.

### BP-JUNIT-008 Give each test a clear name
Use a method name that states the behavior, or `@DisplayName` for a readable report text. A `@DisplayName` always wins over a generated name. In Kotlin a function name in backticks also works. Avoid names such as `test1`.
Good: `@Test @DisplayName("rejects an empty name") void rejectsEmptyName() { ... }`
Bad: `@Test void test1() { ... }`

### BP-JUNIT-009 Group related assertions with assertAll
`assertAll` runs every assertion in the group and reports all failures together. Use it when several checks describe one result, so one failure does not hide the others. Do not use it for steps that depend on each other.
Good: `assertAll("person", () -> assertEquals("Jane", p.first()), () -> assertEquals("Doe", p.last()));`
Bad: two `assertEquals` calls in a row for one object, where the second never runs after the first fails.

### BP-JUNIT-010 Use extensions and not copy-paste setup
Put shared setup, such as a fake server or a clock, in a Jupiter extension. Register it with `@ExtendWith` for a plain extension, or with `@RegisterExtension` on a field when it needs constructor arguments. The extension model replaces the JUnit 4 runners and rules. For one-class setup, `@BeforeEach` is enough.
Good: `@ExtendWith(FakeClockExtension.class) class OrderTests { ... }`
Bad: the same 15 lines of setup copied in the `@BeforeEach` method of ten classes.

### BP-JUNIT-011 Give every @Disabled a reason
`@Disabled` may be written without a reason, but then nobody knows when to enable the test again. The JUnit team recommends a short reason. Add an issue key when the team uses a tracker. For a condition, such as an operating system, prefer an annotation of the package `org.junit.jupiter.api.condition` with `disabledReason`. Remove a disabled test that has no owner.
Good: `@Disabled("PROJ-123: flaky on the build server")`
Bad: `@Disabled` with no text.

### BP-JUNIT-012 Align the JUnit artifacts with one BOM or one version
All JUnit artifacts must have versions that fit each other. Import the bill of materials `org.junit:junit-bom`, or declare `junit-jupiter` with a version and let it bring the BOM (Gradle). In Gradle, also declare `org.junit.platform:junit-platform-launcher` as `testRuntimeOnly` without a version. In a Spring Boot build, do not import the BOM yourself. Change the version with the property `junit-jupiter.version` only for a good reason, because a Spring Boot version can manage an older release than the latest one. Check the resolved version before you use a feature that needs a newer release.
Good: `testImplementation(platform("org.junit:junit-bom:6.1.3"))` with `testImplementation("org.junit.jupiter:junit-jupiter")`.
Bad: `junit-jupiter-api` 5.10.0 together with `junit-jupiter-engine` 5.14.4.

### BP-JUNIT-013 Kotlin: use JvmStatic or a per-class lifecycle for BeforeAll
In Kotlin, `@BeforeAll` and `@AfterAll` need a static method. Put them in a `companion object` with `@JvmStatic`, or use `@TestInstance(Lifecycle.PER_CLASS)` and write normal methods. The same holds for a `@MethodSource` factory. Prefer `assertThrows<T> { ... }` from `org.junit.jupiter.api`, which uses a reified type.
Good: `@TestInstance(TestInstance.Lifecycle.PER_CLASS) class DbTests { @BeforeAll fun start() { } }`
Bad: `class DbTests { @BeforeAll fun start() { } }` with no companion object and the default lifecycle.

### BP-JUNIT-014 Put the expected value first and the message last
Jupiter assertions take the expected value first and the actual value second, and an optional message last. A message may be a `Supplier`, which is built only when the assertion fails. In JUnit 4 the message was the first argument, so check this when you move code.
Good: `assertEquals(3, list.size(), () -> "items: " + list);`
Bad: `assertEquals("size", 3, list.size());` in the JUnit 4 order, which matches no Jupiter method.

### BP-JUNIT-015 Prepare shared resources before you run tests in parallel
Jupiter runs tests one after the other. To change this, set `junit.jupiter.execution.parallel.enabled=true` and then choose an execution mode, with the default mode setting or with `@Execution`. Before you turn it on, remove shared mutable `static` state, fixed ports and shared files. Declare a global resource that tests must not use at the same time with `@ResourceLock`, for example `Resources.SYSTEM_PROPERTIES`, `Resources.LOCALE` or a name of your own.
Good: `@ResourceLock(Resources.SYSTEM_PROPERTIES) @Test void readsProperty() { ... }`
Bad: turn on `junit.jupiter.execution.parallel.mode.default=concurrent` while tests change `System.setProperty` with no lock.

## Change log

- 2026-11-22: first version, checked against the JUnit user guide of 6.1.3 and 5.14.4.
- 2026-11-22: second review. BP-JUNIT-011 follows the JUnit guide: a reason is recommended and an issue key is a team choice. BP-JUNIT-012 warns that a Spring Boot version can manage an older JUnit release. Added BP-JUNIT-015 for parallel execution.
- 2026-11-28: fact check. BP-JUNIT-015 now says that `@Execution` works only when parallel execution is enabled. All other rules were checked against the user guide of 6.1.3 and the release notes of 5.14.5.
