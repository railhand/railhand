---
technology: java
updated: "2026-12-27"
---
# Java: common rules

## Rules

### BP-JAVA-001 Keep objects immutable
Make fields `final`. Use records for plain values. Return unmodifiable collections.
Good: `record Money(BigDecimal amount, String currency) {}`
Bad: a class with public setters for a value.

### BP-JAVA-002 Avoid null in APIs
Do not return `null` for a collection. Use an empty collection. Prefer `Optional` as a return type only, because the Javadoc says it is made mainly for method results. Avoid it as a field or a parameter.
Good: `Optional<User> findById(long id)`
Bad: `User findById(long id)` that returns `null`.

### BP-JAVA-003 Use try-with-resources
Close every `AutoCloseable` with try-with-resources.
Good: `try (var in = Files.newInputStream(path)) { ... }`
Bad: `var in = Files.newInputStream(path); ... in.close();`

### BP-JAVA-004 Catch specific exceptions and keep the cause
Do not catch `Exception` or `Throwable` without a strong reason. Do not swallow an exception. Wrap with the cause.
Good: `throw new StorageException("cannot save " + id, e);`
Bad: `catch (Exception e) { }`

### BP-JAVA-005 Use BigDecimal for money and Instant for time
Never use `double` for money. Create a `BigDecimal` from a `String` or with `BigDecimal.valueOf`, because `new BigDecimal(0.1)` keeps the binary error of the `double`. Use `java.time` types. Pass a `Clock` into code that reads the time.
Good: `Instant now = clock.instant();`
Bad: `new Date()` or `System.currentTimeMillis()` in business code.

### BP-JAVA-006 Prefer composition and small interfaces
Depend on interfaces and inject dependencies through the constructor. Avoid deep class hierarchies.
Good: `class Billing { Billing(PaymentGateway gateway) { ... } }`
Bad: `class Billing extends BaseService` that reads static singletons.

### BP-JAVA-007 Use streams for transformation, loops for side effects
Keep a stream pipeline short and free of side effects. Do not change shared state in `map` or `forEach`.
Good: `orders.stream().filter(Order::paid).map(Order::id).toList()`
Bad: `orders.forEach(o -> total += o.amount())` with a captured field.

### BP-JAVA-008 Use var for obvious local types only
Use `var` when the type is clear from the right side. Write the type when it helps the reader.
Good: `var users = new ArrayList<User>();`
Bad: `var result = service.process(input);` when the type is not clear.

### BP-JAVA-009 Implement equals and hashCode together
Use records or generate both methods. Never use mutable fields in `hashCode` of a key.
Good: `record UserId(long value) {}`
Bad: `equals` without `hashCode`.

### BP-JAVA-010 Do not use raw types and avoid unchecked casts
Declare generic types. Fix an unchecked warning at its cause. Use `@SuppressWarnings` on the smallest scope with a reason.
Good: `List<String> names = new ArrayList<>();`
Bad: `List names = new ArrayList();`

### BP-JAVA-011 Make concurrency explicit and bounded
Use an `ExecutorService` and not a raw `Thread` that nobody owns. Name the threads. Close every executor and limit the number of tasks that run at the same time. Prefer immutable data and concurrent collections to shared mutable state. Use a lock when several steps must change the state as one unit.
Good: `try (var executor = Executors.newFixedThreadPool(4)) { ... }` on Java 19 or newer. On Java 17, call `executor.shutdown()` and `awaitTermination` in a `finally` block.
Bad: `new Thread(() -> work()).start()` without a handle.

### BP-JAVA-012 Log with placeholders and never log secrets
Use a logging facade with `{}` placeholders, for example SLF4J or Log4j 2. The JDK `System.Logger` uses `{0}` style, so follow the facade of the repository. Log an exception as the last argument. Do not log tokens or personal data.
Good: `log.warn("cannot load order {}", id, e);`
Bad: `log.warn("cannot load order " + id + ": " + e.getMessage());`

### BP-JAVA-013 Validate input at the boundary
Check arguments with `Objects.requireNonNull` and explicit checks. Use `IllegalArgumentException` for bad arguments.
Good: `Objects.requireNonNull(name, "name");`
Bad: let a `NullPointerException` happen deep in the code.

### BP-JAVA-014 Use switch expressions and pattern matching
Use `switch` expressions with `->`. On Java 21 or newer a `switch` can match types. For sealed hierarchies omit `default` then, so the compiler checks all cases. Java 17 has no type patterns in `switch`, so use `instanceof` with a pattern variable there.
Good: `return switch (shape) { case Circle c -> c.area(); case Square s -> s.area(); };` on Java 21 or newer, or `if (shape instanceof Circle c) { return c.area(); }` on Java 17.
Bad: an `if` chain with `instanceof` and casts.

### BP-JAVA-015 Prefer small methods and do not add behavior flags
Prefer a method that one reader can follow without scrolling. Avoid a `boolean` parameter that switches the behavior. Write two methods instead, because each call then says what it does.
Good: `void sendReminder(Customer customer)`
Bad: `void process(Customer customer, boolean remind, boolean save)`

### BP-JAVA-016 Test one behavior per test
Write one behavior per test. Use a parameterized test for a table of cases. Do not use a fixed `Thread.sleep` to wait for a result in a test. Wait for a signal or inject a `Clock`. The rules of the JUnit version of the repository apply.
Good: `@Test void rejectsNegativeQuantity() { ... }`
Bad: a test with many asserts for many cases and a sleep.

## Change log

- 2026-10-31: first version from public Java documentation.
- 2026-11-22: fact-check fixes. BP-JAVA-002 says "prefer" for `Optional` (the Javadoc says "primarily"). BP-JAVA-012 names SLF4J and Log4j 2. BP-JAVA-015 has a measurable check. BP-JAVA-016 is neutral about the JUnit version. Phrasal verbs removed in 011 and 014.
- 2026-11-22: second review. BP-JAVA-005 says how to create a `BigDecimal` (the `double` constructor keeps the binary error). BP-JAVA-011 no longer says "prefer `ConcurrentHashMap` to locks", because compound updates need a lock, and it names the limit of tasks. BP-JAVA-015 says "avoid" and not "do not add". BP-JAVA-016 forbids a fixed sleep and not every sleep, to match BP-JUNIT-006.
- 2026-12-27: BP-JAVA-011 and BP-JAVA-014 name the Java version of their examples and give the form for Java 17, because a Java 17 repository gets only this file.
