---
technology: kotlin
updated: "2027-01-02"
---
# Kotlin: common rules

## Rules

### BP-KOTLIN-002 Avoid the not-null assertion and unsafe casts
`!!` and `as T` fail at runtime when the value is null or has another type. Use `?:`, `requireNotNull` with a message, `as?` or a better type. Where `!!` is needed, say why in a comment.
Good: `val name = user.name ?: return Result.NotFound`
Bad: `val name = user.name!!`

### BP-KOTLIN-003 Model closed sets with sealed types
Use a sealed type or an `enum class` and a `when` without `else`. A new case is then a compile error and not a silent fallback.
Good: `when (result) { is Ok -> use(result.value); is Failed -> log(result.error) }`
Bad: `when (result) { is Ok -> use(result.value); else -> log("failed") }`

### BP-KOTLIN-004 Use data classes for plain values
Use `val` properties and `copy` for changes. The generated `toString` prints every constructor property, so override it when one holds a secret or personal data. An `Array` property is compared by reference.
Good: `data class Money(val amount: BigDecimal, val currency: String)`
Bad: `data class Login(val user: String, val password: String)` that is logged.

### BP-KOTLIN-008 Return read-only collection types
Public APIs return `List`, `Set` and `Map`, not mutable types. These types are only views, so copy an internal mutable collection before you return it.
Good: `fun items(): List<Item> = items.toList()`
Bad: `fun items(): List<Item> = items` where `items` is a `MutableList` field.

### BP-KOTLIN-009 Structured concurrency for coroutines
Start coroutines in a scope with an owner that cancels it, not in `GlobalScope` or a new `CoroutineScope(...)` that nobody cancels. Do not pass a new `Job` to a builder, because it cuts the link to the parent.
Good: `coroutineScope { launch { work() } }`
Bad: `launch(SupervisorJob()) { work() }`

### BP-KOTLIN-010 Do not block inside suspend functions
Move blocking calls (JDBC, file I/O, `Future.get`) to `withContext` with an injected dispatcher, `Dispatchers.IO` in production. Use `delay` and not `Thread.sleep`. Do not call `runBlocking` inside a coroutine, which can deadlock.
Good: `suspend fun read() = withContext(io) { file.readText() }`
Bad: `suspend fun user() = runBlocking { repo.load() }`

### BP-KOTLIN-018 Handle Java interop at the border
A Java value without nullability annotations has a platform type (`String!`) without compiler checks. Declare its Kotlin type at the border, nullable unless the Java API promises a value. Add `@Throws` when Java callers must catch a checked exception.
Good: `val name: String? = javaObject.name`
Bad: `fun name() = javaObject.name` as a public function.

### BP-KOTLIN-019 Do not expose mutable flows
Keep a `MutableStateFlow` or `MutableSharedFlow` private and expose the read-only type (`asStateFlow()`, `asSharedFlow()`, or an explicit backing field from Kotlin 2.4). Change state with `update { }`, which is atomic and can run its lambda more than once.
Good: `_state.update { it.copy(count = it.count + 1) }`
Bad: `_state.value = _state.value.copy(count = _state.value.count + 1)`

### BP-KOTLIN-020 Test coroutines with runTest
Use `runTest` from `kotlinx-coroutines-test`, which skips delays with virtual time. Pass a `StandardTestDispatcher(testScheduler)` to the code under test. Start collectors that never end in `backgroundScope`.
Good: `@Test fun retries() = runTest { client.start(); advanceTimeBy(1.seconds); runCurrent() }`
Bad: `@Test fun retries() = runBlocking<Unit> { client.start(); delay(5_000) }`

### BP-KOTLIN-023 Do not swallow CancellationException
`runCatching`, `catch (e: Exception)` and `catch (e: Throwable)` around a suspend call also catch cancellation. Catch specific types (not `IllegalStateException`, which includes cancellation), or call `currentCoroutineContext().ensureActive()` in the handler. A suspend call in `finally` needs `withContext(NonCancellable)`.
Good: `try { api.load() } catch (e: IOException) { fallback() }`
Bad: `runCatching { api.load() }.getOrDefault(emptyList())`

### BP-KOTLIN-024 Do not lose a timeout
Give each remote call a timeout. `withTimeout` throws a `CancellationException` that can end a `launch` silently, so use `withTimeoutOrNull` and handle `null`. A timeout stops only code that suspends or checks `ensureActive()`, so wrap interruptible blocking calls in `runInterruptible`.
Good: `withTimeoutOrNull(2.seconds) { client.sync() } ?: throw SyncTimeout()`
Bad: `launch { withTimeout(2.seconds) { client.sync() } }`

### BP-KOTLIN-025 Run independent calls in parallel, with a limit
`async { }.await()` one by one is sequential. Start all calls and then use `awaitAll`. For a large or unknown input, limit the parallel calls with a `Semaphore`.
Good: `ids.map { async { limit.withPermit { load(it) } } }.awaitAll()`
Bad: `ids.map { async { load(it) }.await() }`

### BP-KOTLIN-026 Create a shared flow once
`stateIn` and `shareIn` start a new sharing coroutine on each call. Keep the result in a property. A function or getter that calls them adds a coroutine each time.
Good: `val users = repo.users().stateIn(scope, SharingStarted.WhileSubscribed(5_000), emptyList())`
Bad: `fun users() = repo.users().stateIn(scope, SharingStarted.Eagerly, emptyList())`

### BP-KOTLIN-027 Do not lose events in a SharedFlow
On a default `MutableSharedFlow()`, `tryEmit` returns `false` and sends nothing while someone collects, so use `emit` or a buffer. Both still drop a value when nobody collects. Use a `Channel` when an event must not be lost.
Good: `private val events = Channel<Event>(Channel.BUFFERED)` with `events.send(e)`
Bad: `MutableSharedFlow<Event>().tryEmit(e)` with an ignored result.

### BP-KOTLIN-028 Put immutable values into a StateFlow
`StateFlow` skips a new value that is equal to the old one. A change inside a mutable object that it already holds sends no update.
Good: `items.update { it + item }`
Bad: `items.value.add(item)` on a `MutableStateFlow<MutableList<Item>>`.

### BP-KOTLIN-029 Keep the context and errors of a flow clean
Use `flowOn`, because `emit` inside another `withContext` fails at runtime. Handle upstream errors with the `catch` operator. A `try` around `emit` also catches errors of the collector.
Good: `flow { emit(api.load()) }.flowOn(io).catch { emit(fallback) }`
Bad: `flow { withContext(io) { emit(api.load()) } }`

### BP-KOTLIN-030 Protect shared mutable state
A `var` or mutable collection in an `object` or singleton is shared by threads. Use atomics, `ConcurrentHashMap` or a `Mutex` (not reentrant), and hold no JVM lock across a suspend call. `getOrPut` on a `ConcurrentMap` can run its lambda for a present key, so use `computeIfAbsent`.
Good: `clients.computeIfAbsent(host) { createClient(it) }`
Bad: `object Cache { val clients = mutableMapOf<String, Client>() }`

### BP-KOTLIN-031 Carry thread-local context into coroutines
A coroutine can resume on another thread, so MDC and other `ThreadLocal` values are lost or belong to other work. Add `MDCContext()` or `asContextElement()` to the coroutine context.
Good: `withContext(io + MDCContext()) { log.info("load") }`
Bad: `MDC.put("requestId", id); withContext(io) { log.info("load") }`

### BP-KOTLIN-032 Handle BigDecimal with care
`==` on `BigDecimal` also compares the scale, and `/` keeps the scale of the left value. Compare with `compareTo`, and divide with an explicit scale and `RoundingMode`.
Good: `total.divide(count, 2, RoundingMode.HALF_UP)`
Bad: `BigDecimal("1") / BigDecimal("3")`, which is `0`.

### BP-KOTLIN-033 Use SecureRandom for secrets
`kotlin.random.Random`, `random()` and `shuffled()` are not safe for tokens, passwords or codes. Use `java.security.SecureRandom`.
Good: `ByteArray(32).also(SecureRandom()::nextBytes)`
Bad: `(1..32).map { alphabet.random() }.joinToString("")`

### BP-KOTLIN-034 Do not put input into commands with string templates
A template with outside input in SQL, JPQL, a shell command or HTML allows injection. Use bound parameters, an argument list for `ProcessBuilder` and an escaping template engine.
Good: `jdbc.query("SELECT * FROM users WHERE email = ?", mapper, email)`
Bad: `jdbc.query("SELECT * FROM users WHERE email = '$email'", mapper)`

### BP-KOTLIN-035 Set the locale for machine-readable text
`"%.2f".format(x)` uses the default locale, which can write `1,50`. Pass `Locale.ROOT` for CSV, JSON, keys and protocols.
Good: `"%.2f".format(Locale.ROOT, price)`
Bad: `"%.2f".format(price)` in a CSV export.

### BP-KOTLIN-036 Watch for duplicate keys
`associate`, `associateBy` and `toMap` keep only the last value of a key without a message. Use `groupBy`, or check that the keys are unique.
Good: `orders.groupBy { it.customerId }`
Bad: `orders.associateBy { it.customerId }` when a customer has many orders.

### BP-KOTLIN-037 Inject a clock and measure with a monotonic source
Logic gets the time from an injected clock, for example `kotlin.time.Clock` (stable from 2.3, with `kotlin.time.Instant`). Measure durations with `measureTime` or `TimeSource.Monotonic`, because a wall clock can jump.
Good: `val elapsed = measureTime { sync() }`
Bad: `val elapsed = System.currentTimeMillis() - start`

### BP-KOTLIN-038 Compile against the Java API of the runtime
A `jvmTarget` below the JDK of the build still allows calls to newer Java methods. For example, `list.removeFirst()` can bind to a Java 21 method and fail on Java 17. Use a toolchain of the runtime version or `-Xjdk-release`.
Good: `kotlin { jvmToolchain(17) }` for a service on Java 17.
Bad: `jvmTarget` 17 on JDK 21 without `-Xjdk-release=17`.

### BP-KOTLIN-039 Keep a published API binary compatible
In a library, a new default parameter or `data class` property breaks compiled callers. Keep the old signature as an overload (from 2.5 `@IntroducedAt` can create it), and declare public return types.
Good: `fun send(m: Message) = send(m, retries = 0)` kept next to the new function.
Bad: `fun send(m: Message, retries: Int = 0)` that replaces the released `send(m)`.

### BP-KOTLIN-040 Configure one Json instance on purpose
Create a kotlinx.serialization `Json` once and share it. By default it fails on unknown keys and does not write a property that has its default value. Set `ignoreUnknownKeys`, `encodeDefaults` or `@EncodeDefault` as the contract needs.
Good: `val apiJson = Json { ignoreUnknownKeys = true }` at top level.
Bad: `Json { ignoreUnknownKeys = true }.decodeFromString<User>(body)` in each call.

### BP-KOTLIN-041 Decode untrusted JSON safely
kotlinx.serialization before 1.12.0 allows denial of service with recursive JSON (CVE-2026-135271), so use 1.13.0 or newer. Error messages contain parts of the input by default. For private data do not log or return them, or set `exceptionsWithDebugInfo = false` (experimental, from 1.11).
Good: `catch (e: SerializationException) { log.warn("invalid user payload") }`
Bad: `catch (e: SerializationException) { return badRequest(e.message) }`

### BP-KOTLIN-042 Let test functions return Unit
JUnit does not run a `@Test` function that returns a value, and the build stays green. An expression body such as `= runBlocking { }` or `= assertThrows<E> { }` can return one. Use a block body or `runBlocking<Unit>`.
Good: `@Test fun loads() = runBlocking<Unit> { repo.load() shouldBe user }`
Bad: `@Test fun loads() = runBlocking { repo.load() shouldBe user }`

### BP-KOTLIN-043 Remove static and object mocks after the test
`mockkStatic`, `mockkObject` and `mockkConstructor` change code for the whole JVM and can break later tests. Use the block form of `mockkStatic` or `mockkObject`, or call `unmockkAll()` after each test.
Good: `mockkObject(Config) { assertDefaults() }`
Bad: `mockkObject(Config)` with no `unmockkObject` or `unmockkAll`.

## Change log

- 2026-10-31: first version from the public Kotlin documentation.
- 2026-11-22: two fact checks. Softened and extended several rules, added 019 to 021.
- 2026-11-28: added 022 (compiler version and library versions).
- 2027-01-02: removed 001, 005 to 007, 011 to 017, 021 and 022 (style, design choice or checked by the compiler). Fixed the other old rules, moved the cancellation text of 009 to 023, and added 023 to 042. Fact check fixes.
