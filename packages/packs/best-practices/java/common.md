---
technology: java
updated: "2027-01-02"
---
# Java: common rules

## Rules

### BP-JAVA-001 Keep values immutable and copy mutable input
Records (Java 16) and `final` fields are shallow. Copy mutable collections and arrays when they enter and leave the object. `Collections.unmodifiableList` is only a view.
Good: `record Order(List<Item> items) { Order { items = List.copyOf(items); } }`
Bad: `this.items = Collections.unmodifiableList(input);` while the caller can change `input`.

### BP-JAVA-002 Avoid null in APIs and use Optional with care
Return empty collections, not `null`. Use `Optional` for return values only. `orElse` always evaluates its argument, so use `orElseGet` for a call.
Good: `return cached.orElseGet(() -> load(id));`
Bad: `return cached.orElse(load(id));`

### BP-JAVA-003 Use try-with-resources
Close every `AutoCloseable` that you open, also JDBC objects and the streams of `Files.lines`, `Files.list` and `Files.walk`.
Good: `try (var files = Files.list(dir)) { return files.count(); }`
Bad: `return Files.list(dir).count();`

### BP-JAVA-004 Catch specific exceptions and keep the cause
Catch `Exception` or `Throwable` only at the outer border, and never leave a `catch` block empty. Pass the cause when you wrap. Do not `return` or `throw` in `finally`.
Good: `throw new StorageException("save failed", e);`
Bad: `catch (IOException e) { throw new StorageException(e.getMessage()); }`

### BP-JAVA-005 Use BigDecimal for money and Instant for time
Never use `double` or `new BigDecimal(0.1)` for money, and give `divide` a `RoundingMode`. Compare with `compareTo`, because `equals` also compares the scale. Pass a `Clock` to code that reads the time.
Good: `total.divide(parts, 2, RoundingMode.HALF_UP)`
Bad: `if (total.equals(BigDecimal.ZERO))`

### BP-JAVA-007 Use streams for transformation, loops for side effects
Do not change shared state in `map`, `filter` or `forEach`. Do not use `parallelStream()` for blocking I/O, because it uses the common pool of the JVM.
Good: `orders.stream().map(Order::id).collect(Collectors.toList())`
Bad: `orders.parallelStream().map(client::fetch)`

### BP-JAVA-011 Make concurrency explicit and bounded
`newFixedThreadPool` has an unbounded queue and `newCachedThreadPool` has no thread limit. Limit both when requests create the work. Do not hold a lock during a remote call.
Good: `new ThreadPoolExecutor(8, 8, 0, SECONDS, new ArrayBlockingQueue<>(100), new CallerRunsPolicy())`
Bad: `Executors.newCachedThreadPool()` for work from requests.

### BP-JAVA-012 Log with placeholders and never log secrets
Pass the exception as the last argument, so the stack trace stays. Never log passwords, tokens or personal data. A record prints all components in `toString()`, so override it when one is secret.
Good: `log.warn("cannot load order {}", id, e);`
Bad: `log.warn("login failed: " + loginRequest);`

### BP-JAVA-014 Keep switches over closed sets exhaustive
Use a `switch` expression (Java 14) for an enum, and for a sealed type on Java 21 or newer. Without `default` the compiler then reports a new case. A plain `switch` statement over an enum is not checked.
Good: `return switch (state) { case OPEN -> remind(); case PAID -> ship(); };`
Bad: `default -> null` in a `switch` over an enum.

### BP-JAVA-017 Do not swallow InterruptedException
It asks the thread to stop. Pass it on, or call `Thread.currentThread().interrupt()` before you return or wrap it.
Good: `catch (InterruptedException e) { Thread.currentThread().interrupt(); return; }`
Bad: `catch (InterruptedException e) { log.warn("interrupted", e); }`

### BP-JAVA-018 Make compound actions on shared state atomic
A check and a later write are two steps, also on a `ConcurrentHashMap`, and `count++` on a `volatile` field is not atomic. Threads must not share a changing `HashMap` or a `SimpleDateFormat`.
Good: `counts.merge(key, 1, Integer::sum);`
Bad: `if (!cache.containsKey(id)) cache.put(id, load(id));`

### BP-JAVA-019 Handle the failure of every async task
A failed `submit` task or `CompletableFuture` stays silent when nobody reads the result. Give blocking work its own executor, not the common pool.
Good: `supplyAsync(() -> fetch(id), ioExecutor).exceptionally(e -> fallback(id, e))`
Bad: `executor.submit(() -> send(mail));` with the `Future` ignored.

### BP-JAVA-020 Set a timeout on every blocking call
`HttpClient` requests, sockets and `Future.get()` can wait forever by default. The `HttpRequest` timeout covers the body only from Java 26, so on older releases also limit the body read. Reuse one `HttpClient`.
Good: `HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(5))`
Bad: `remoteResult.get()` without a time limit.

### BP-JAVA-021 Know which collections you cannot change
`List.of`, `List.copyOf` and `Stream.toList()` (Java 16) are unmodifiable, and `Arrays.asList` cannot grow. Do not replace `Collectors.toList()` with `toList()` when a caller changes the list. The order of `Map.of` and `Set.of` can change between runs.
Good: `var ids = new ArrayList<>(source);` when the list must grow.
Bad: `var ids = stream.toList(); ids.add(extra);`

### BP-JAVA-022 Expect duplicate keys in Collectors.toMap
Without a merge function, `toMap` throws `IllegalStateException` on a duplicate key. It also throws `NullPointerException` for a `null` value.
Good: `toMap(User::email, User::id, (first, second) -> first)`
Bad: `toMap(User::email, User::id)` when two users can have the same email.

### BP-JAVA-023 Do not compare boxed values with ==
`==` compares references and works only for some cached values. `equals` between a `Long` and an `int` is `false`, and `map.get` with the wrong number type finds nothing.
Good: `Objects.equals(order.customerId(), customer.id())`
Bad: `order.customerId() == customer.id()` with two `Long` values.

### BP-JAVA-024 Guard integer arithmetic against overflow
`int` and `long` wrap without an error. Use `Math.addExact`, `multiplyExact` or `toIntExact` for amounts, sizes and outside input. In a comparator use `Integer.compare`, not subtraction.
Good: `long millis = days * 86_400_000L;`
Bad: `long millis = days * 86_400_000;` with an `int` value `days`.

### BP-JAVA-025 Name the locale and the charset
`toUpperCase()` and `String.format` follow the default locale, so use `Locale.ROOT` for technical text. Before Java 18 the default charset depends on the machine.
Good: `name.toUpperCase(Locale.ROOT)` and `new String(bytes, StandardCharsets.UTF_8)`
Bad: `Color.valueOf(code.toUpperCase())`, which fails for `i` on Turkish systems.

### BP-JAVA-026 Avoid the common date and time traps
In a pattern, `YYYY` is the week year and can show the next year in late December. Measure elapsed time with `System.nanoTime()`. `LocalDateTime` has no zone, so it cannot store a moment.
Good: `DateTimeFormatter.ofPattern("yyyy-MM-dd")`
Bad: `DateTimeFormatter.ofPattern("YYYY-MM-dd")`

### BP-JAVA-027 Do not deserialize untrusted data with Java serialization
`ObjectInputStream` on untrusted bytes can run attacker code. Use a format such as JSON. If you cannot, set an `ObjectInputFilter` (Java 9) with an allowlist and limits.
Good: `ObjectInputFilter.Config.createFilter("maxdepth=5;com.yourcompany.dto.*;!*")`
Bad: `new ObjectInputStream(request.getInputStream()).readObject()`

### BP-JAVA-028 Harden every XML parser
By default the JDK parsers read external entities, so a document can read local files. For DOM and SAX set `disallow-doctype-decl` by its full Apache URI. For StAX set `SUPPORT_DTD` to `false`. Restrict `TransformerFactory` and `SchemaFactory` too.
Good: `xmlInputFactory.setProperty(XMLInputFactory.SUPPORT_DTD, false);`
Bad: `DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(upload)`

### BP-JAVA-029 Use bound parameters in every SQL statement
Never concatenate input into SQL. A table or column name cannot be a parameter, so take it from a fixed list.
Good: `prepareStatement("SELECT id FROM users WHERE email = ?")`
Bad: `executeQuery("SELECT id FROM users WHERE email = '" + email + "'")`

### BP-JAVA-030 Keep file paths from input inside the base folder
Normalize the absolute base and the resolved path, then use `Path.startsWith`, not a string prefix. If links can exist, check `toRealPath()`. Check ZIP entry names the same way and limit the unpacked bytes.
Good: `var file = root.resolve(name).normalize(); if (!file.startsWith(root)) throw new SecurityException(name);`
Bad: `Files.newInputStream(base.resolve(name))`

### BP-JAVA-031 Start processes without a shell
Pass the program and each argument as separate items. Read or redirect the output, or the process can block on a full buffer. Wait with a time limit.
Good: `new ProcessBuilder("git", "log", "--", file).redirectErrorStream(true).redirectOutput(out)`
Bad: `new ProcessBuilder("sh", "-c", "git log " + file)`

### BP-JAVA-032 Use SecureRandom for secrets
Tokens, passwords, session IDs, salts and nonces need `SecureRandom`. `Random`, `ThreadLocalRandom` and `Math.random()` are predictable.
Good: `secureRandom.nextBytes(token);`
Bad: `String token = Long.toHexString(new Random().nextLong());`

### BP-JAVA-033 Use current cryptography
`Cipher.getInstance("AES")` means ECB mode, so use `AES/GCM/NoPadding` with a new nonce for each message, and no MD5 or SHA-1 for security. Hash passwords with Argon2id, bcrypt or PBKDF2 (600,000 iterations or more with HMAC-SHA256). Compare secrets with `MessageDigest.isEqual`.
Good: `Cipher.getInstance("AES/GCM/NoPadding")`
Bad: `MessageDigest` with SHA-256 to store a password.

### BP-JAVA-034 Never disable certificate or host name checks
Add a private certificate authority to a trust store. Do not remove entries from `jdk.tls.disabledAlgorithms` to reach an old server.
Good: a `TrustManagerFactory` that loads the company trust store.
Bad: an empty `checkServerTrusted` or a `HostnameVerifier` that returns `true`.

### BP-JAVA-035 Replace deprecated and removed JDK APIs
Use try-with-resources or `Cleaner` for `finalize()`, `URI.create(s).toURL()` for `new URL(s)` (deprecated in 20), `threadId()` for `getId()` (19), `ProcessBuilder` for `Runtime.exec(String)` (18), `valueOf` for `new Integer(..)`, and interrupts for `Thread.stop()`, if the project's Java version has them.
Good: `var url = URI.create(address).toURL();`
Bad: a class that overrides `finalize()`.

### BP-JAVA-036 Do not depend on JDK internals
`sun.*` and `jdk.internal.*` can change in any release, and Java 17 and newer block reflection into most internals. Each `--add-opens` or `--add-exports` needs a written reason.
Good: `Base64.getEncoder()`
Bad: `setAccessible(true)` on a private field of `java.util.HashMap`.

### BP-JAVA-037 Do not ship preview or incubator features
Preview class files run only on the Java release that compiled them, and preview or incubator APIs can change.
Good: `executor.invokeAll(tasks)`
Bad: `StructuredTaskScope` with `--enable-preview`, or `jdk.incubator.vector` in a release build.

### BP-JAVA-038 Remove ThreadLocal values on pooled threads
A pooled thread keeps the value for its next task, so data of one request can reach another. Call `remove()` in `finally`.
Good: `try { CONTEXT.set(user); handle(); } finally { CONTEXT.remove(); }`
Bad: `CONTEXT.set(user);` with no `remove()`.

## Change log

- 2026-10-31: first version from public Java documentation.
- 2026-11-22: fact-check fixes. BP-JAVA-002 says "prefer" for `Optional` (the Javadoc says "primarily"). BP-JAVA-012 names SLF4J and Log4j 2. BP-JAVA-015 has a measurable check. BP-JAVA-016 is neutral about the JUnit version. Phrasal verbs removed in 011 and 014.
- 2026-11-22: second review. BP-JAVA-005 says how to create a `BigDecimal` (the `double` constructor keeps the binary error). BP-JAVA-011 no longer says "prefer `ConcurrentHashMap` to locks", because compound updates need a lock, and it names the limit of tasks. BP-JAVA-015 says "avoid" and not "do not add". BP-JAVA-016 forbids a fixed sleep and not every sleep, to match BP-JUNIT-006.
- 2026-12-27: BP-JAVA-011 and BP-JAVA-014 name the Java version of their examples and give the form for Java 17, because a Java 17 repository gets only this file.
- 2027-01-02: refresh. Removed 006, 008, 009, 010, 013, 015 and 016. Sharpened the rest. Added 017 to 038. Fact check fixes.
