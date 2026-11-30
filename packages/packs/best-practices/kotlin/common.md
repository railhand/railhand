---
technology: kotlin
updated: "2026-11-28"
---
# Kotlin: common rules

## Rules

### BP-KOTLIN-001 Use val by default
Declare local variables and properties with `val`. Use `var` only when the value must change.
Good: `val total = items.sumOf { it.price }`
Bad: `var total = 0; items.forEach { total += it.price }`

### BP-KOTLIN-002 Avoid the not-null assertion
Prefer `?.`, `?:`, `requireNotNull` with a message, or a better type. Use `!!` only where the compiler cannot prove that the value is not null, and say why in a short comment. Prefer a safe cast `as?` to an unchecked `as` on a value that you did not check.
Good: `val name = user.name ?: return Result.NotFound`
Bad: `val name = user.name!!`

### BP-KOTLIN-003 Model closed sets with sealed types
Use `sealed interface` or `sealed class` and an exhaustive `when` without `else`. The compiler then finds every missed case.
Good: `when (result) { is Ok -> use(result.value); is Failed -> log(result.error) }`
Bad: `when (result) { is Ok -> use(result.value); else -> log("failed") }`

### BP-KOTLIN-004 Use data classes for plain values
Use `data class` with `val` properties for values. Use `copy` to change a value. The generated `toString` prints every property, so override it when a property holds a secret or personal data.
Good: `data class Money(val amount: BigDecimal, val currency: String)`
Bad: a class with mutable fields and hand-written `equals` and `hashCode`.

### BP-KOTLIN-005 Prefer expressions and named arguments
Use `if`, `when` and `try` as expressions. Name the arguments when a call has several parameters of the same primitive type or a `Boolean` parameter, unless the meaning is clear from the context.
Good: `createUser(name = n, email = e, active = true)`
Bad: `createUser(n, e, true)`

### BP-KOTLIN-006 Avoid nested scope functions
Use `let`, `apply`, `also` and `run` for small and clear blocks. The official guide advises you not to nest scope functions, because the meaning of `this` and `it` becomes unclear.
Good: `val port = config.port?.let { it + offset }`
Bad: `a?.let { b?.let { c?.let { use(it) } } }`

### BP-KOTLIN-007 Use collection operators, not index loops
Use `map`, `filter`, `groupBy` and `associateBy`. For a long chain on a large collection, consider `asSequence()` to avoid temporary lists.
Good: `orders.filter { it.paid }.map { it.id }`
Bad: `val ids = mutableListOf<Long>(); for (i in 0 until orders.size) { ... }`

### BP-KOTLIN-008 Return read-only collection types
Public APIs return `List`, `Set` and `Map`, not the mutable types. These types are read-only views, not immutable, so copy an internal mutable collection before you return it.
Good: `fun items(): List<Item> = items.toList()`
Bad: `fun items(): MutableList<Item> = items`

### BP-KOTLIN-009 Structured concurrency for coroutines
Start coroutines in a scope that has an owner. Avoid `GlobalScope`, because the library marks it as a delicate API. A background job that must live as long as the application is the only normal use, and it needs an explicit opt-in. A new `CoroutineScope(...)` that nobody cancels has the same problems. Never swallow `CancellationException`. `runCatching` and `catch (e: Exception)` around a suspend call also catch it, so rethrow it, or call `currentCoroutineContext().ensureActive()` before you handle the failure.
Good: `coroutineScope { launch { work() } }`
Bad: `GlobalScope.launch { work() }`

### BP-KOTLIN-010 Do not block inside suspend functions
Move blocking calls to `withContext(Dispatchers.IO)`. Pass the dispatcher as a parameter so tests can replace it. Use `delay` and not `Thread.sleep`.
Good: `suspend fun read() = withContext(io) { file.readText() }`
Bad: `suspend fun read() = file.readText()` on the default dispatcher.

### BP-KOTLIN-011 Choose one error style for each expected outcome
This is a design choice for the team. Use exceptions for programming errors and unexpected failures. For an expected business outcome such as "not found", prefer a nullable value or a sealed result type, and do not also throw for the same case.
Good: `fun find(id: Id): Customer?` or `sealed interface FindResult`
Bad: `fun find(id: Id): Customer` that throws `Exception` for "not found".

### BP-KOTLIN-012 Validate input with require and check
Use `require` for arguments and `check` for state. The messages should name the value.
Good: `require(quantity > 0) { "quantity must be positive: $quantity" }`
Bad: `if (quantity <= 0) throw Exception()`

### BP-KOTLIN-013 Keep extension functions close to their use
Write extensions for small, focused helpers and restrict their visibility as much as it makes sense. Avoid business logic or I/O in an extension on a common type.
Good: `private fun Order.isOverdue(now: Instant) = due < now`
Bad: a public `fun String.sendEmail()` extension.

### BP-KOTLIN-014 Use value classes for typed identifiers
Wrap IDs and units in `@JvmInline value class` so that `UserId` and `OrderId` cannot be mixed. The compiler boxes a value class when it is nullable, generic or used as an interface type. Java code sees changed function names for functions that take one. Test the serialization and persistence libraries that handle the type before you use it at a boundary.
Good: `@JvmInline value class UserId(val value: Long)`
Bad: `fun load(userId: Long, orderId: Long)`

### BP-KOTLIN-015 Prefer constructor injection
Pass required dependencies through the primary constructor and initialize properties where you declare them. Use `lateinit` only when a framework or a test setup must set the value later.
Good: `class Billing(private val gateway: PaymentGateway)`
Bad: `lateinit var gateway: PaymentGateway` that application code sets by hand.

### BP-KOTLIN-016 Check the coding conventions in the build
Follow the official Kotlin coding conventions and consider a formatter or linter in the build, for example the third-party tools ktlint or detekt. A tool ends style discussions in reviews.
Good: the build fails on a formatter or linter finding.
Bad: a style that differs from file to file.

### BP-KOTLIN-017 Write tests with clear names
Prefer backtick names that say the behavior, and test one behavior per test. The official conventions allow backtick names only in tests, and the Android runtime supports them only from API level 30. Consider real objects and fakes before mocks, because they keep tests close to the real behavior.
Good: ``fun `rejects a negative quantity`()``
Bad: `fun test1()`

### BP-KOTLIN-018 Handle Java interop at the border
Treat platform types (`String!`) as nullable at the border and declare the Kotlin type once. A Java API with nullability annotations, such as JSpecify, already gives a real Kotlin type, and the compiler checks it. Use `@JvmStatic`, `@JvmOverloads` and `@Throws` only for APIs that Java code calls.
Good: `val name: String? = javaObject.name`
Bad: `val name = javaObject.name` and later `name.length` without a check.

### BP-KOTLIN-019 Do not expose mutable flows
Keep a `MutableStateFlow` or `MutableSharedFlow` private and expose `StateFlow` or `SharedFlow`, for example with `asStateFlow()`. Change a state flow with `update { }`, which is atomic. Its lambda can run more than once, so it must have no side effects. Since Kotlin 2.4 an explicit backing field can replace the private twin property.
Good: `val state: StateFlow<UiState> = _state.asStateFlow()`
Bad: `val state = MutableStateFlow(UiState())` as a public property.

### BP-KOTLIN-020 Test coroutines with runTest
Use `runTest` from `kotlinx-coroutines-test` for tests that call suspend functions. It skips delays with virtual time and fails a test that runs longer than its timeout. Give the code under test a `StandardTestDispatcher` that shares the test scheduler. Start helper coroutines in `backgroundScope`, so that they end with the test.
Good: `@Test fun retries() = runTest { advanceTimeBy(1.seconds); runCurrent() }`
Bad: `@Test fun retries() = runBlocking { delay(1000) }` that really waits.

### BP-KOTLIN-021 Consider explicit API mode for libraries
A library that others depend on can turn on explicit API mode. The compiler then requires a visibility modifier and a type on each public declaration, so no public API appears by accident. Start with the warning mode if the library already exists. It does not apply to an application module.
Good: `kotlin { explicitApi() }` in the build of a published library.
Bad: a public function of a library with an inferred return type and no visibility modifier.

### BP-KOTLIN-022 Check library versions before you use a new API
The Kotlin line of a project is the version of the compiler or of the Kotlin Gradle or Maven plugin. The standard library and other Kotlin libraries have their own versions, and they can be older. A project can use Kotlin 2.3 with `kotlinx-coroutines` 1.10, for example. The Kotlin Gradle plugin adds `kotlin-stdlib` in the version of the plugin, unless the build declares it or sets `coreLibrariesVersion`. The compiler option `-api-version` limits the standard library APIs that the code may use. Before you use an API that a line file names, such as `kotlin.time.Clock` from 2.3, check the version of the library that has it. `runTest` in rule 020 needs `kotlinx-coroutines-test` 1.7 or newer. Treat `kotlin-stdlib-common` as a leftover: `kotlin-stdlib` is enough since 1.9.20, and the JAR is removed in 2.1.0.
Good: Kotlin 2.3 with `kotlin-stdlib` 2.3 and `kotlinx-coroutines` 1.10, and no `kotlin-stdlib-common` dependency.
Bad: a `kotlin.time.Clock` call in a module whose standard library or API version is older than 2.3.

## Change log

- 2026-10-31: first version from the public Kotlin documentation.
- 2026-11-22: fact check against the official documentation. Softened BP-KOTLIN-006, 008, 011, 015, 016 and 017 (reason given in each rule), added the named-argument condition to 005, and added the visibility advice to 013.
- 2026-11-22: second fact check. Softened 002 (the official guide allows `!!` when the compiler cannot prove non-null) and 009 (`GlobalScope` has documented legitimate uses). Added the `runCatching` and `ensureActive` facts to 009, `toString` to 004, boxing and Java name changes to 014, annotated Java types to 018, and new rules 019 to 021.
- 2026-11-28: added rule 022 (the Kotlin line is the compiler version, and the standard library and other libraries can be older).
