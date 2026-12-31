---
technology: gradle
updated: "2027-01-02"
---
# Gradle: common rules

## Rules

### BP-GRADLE-001 Verify the downloaded distribution
`gradle-wrapper.properties` needs an `https` `distributionUrl` (Gradle or a company mirror) and the matching `distributionSha256Sum`. Change the version and the checksum together, and keep `validateDistributionUrl=true`.
Good: `./gradlew wrapper --gradle-version <version> --gradle-distribution-sha256-sum <sum>`
Bad: `distributionSha256Sum` deleted to make an upgrade work.

### BP-GRADLE-002 Treat the wrapper files as executable code
The wrapper scripts and `gradle-wrapper.jar` run before any build logic. Commit them, change them only with the `wrapper` task, and validate the jar in CI, which `gradle/actions/setup-gradle` does by default.
Good: run `./gradlew wrapper` a second time after an upgrade, so the jar and scripts are new too.
Bad: `validate-wrappers: false` in a workflow, or a jar copied from another project.

### BP-GRADLE-003 Do not let the project redirect the Gradle client
`org.gradle.daemon.registry.base` or `systemProp.gradle.user.home` in a committed `gradle.properties` make Gradle trust a folder that the project chooses, before any build logic runs. Treat such a line in a pull request as a security risk.
Good: `export GRADLE_USER_HOME=/ci/gradle-home` on the CI machine.
Bad: `org.gradle.daemon.registry.base=.gradle/daemons` in the project.

### BP-GRADLE-004 Declare repositories in the settings file
Use `dependencyResolutionManagement` with `FAIL_ON_PROJECT_REPOS`, and `pluginManagement` for plugin repositories. Then a module cannot add a source that nobody reviewed.
Good: `dependencyResolutionManagement { repositoriesMode = RepositoriesMode.FAIL_ON_PROJECT_REPOS; repositories { mavenCentral() } }`
Bad: `repositories { maven(vendorUrl) }` in a module build script.

### BP-GRADLE-005 Reserve company groups for the company repository
Gradle asks repositories in order, so a public artifact with an internal name can win (dependency confusion). Use `exclusiveContent`, also in `pluginManagement` for internal plugins. `includeGroup` does not cover subgroups.
Good: `exclusiveContent { forRepository { maven(companyUrl) }; filter { includeGroupAndSubgroups("com.yourcompany") } }`
Bad: `repositories { mavenCentral(); maven(companyUrl) }` with no filter.

### BP-GRADLE-006 Do not use local or insecure repositories
`mavenLocal()` resolves whatever one machine has, so builds differ. `allowInsecureProtocol = true` permits plain text downloads, and for SFTP it disables the host key check. For a failing SFTP check, add the verified key to `known_hosts`.
Good: `maven(companyUrl)` with an `https` URL.
Bad: `mavenLocal()` or `allowInsecureProtocol = true` in a committed script.

### BP-GRADLE-007 Do not use dynamic or changing versions
No `1.+`, ranges, `latest.release` or external `-SNAPSHOT` for libraries, plugins, catalogs or `buildSrc` dependencies. New uploads enter the build without review. A team that needs ranges must use dependency locking and commit the lock files.
Good: `implementation("com.yourcompany:billing:2.4.1")`
Bad: `implementation("com.yourcompany:billing:2.+")`

### BP-GRADLE-008 Add new dependencies to the version catalog
When the build has `gradle/libs.versions.toml`, declare the library or plugin there and use the accessor. A version written in a module script drifts from the rest of the build.
Good: `implementation(libs.billing.client)`
Bad: `implementation("com.yourcompany:billing:2.4.1")` next to a catalog.

### BP-GRADLE-009 Check the resolved version, not only the declared one
A version in a script or catalog is a minimum, and conflict resolution can pick a higher one. Steer transitive versions with `platform(...)` or a constraint, not with `force`, and write down why. Check the result with `dependencyInsight`.
Good: `constraints { implementation(libs.commons.compress) { because("fixes a CVE") } }`
Bad: `configurations.all { resolutionStrategy.force("org.apache.commons:commons-compress:1.27.1") }`

### BP-GRADLE-010 Do not publish enforcedPlatform
`enforcedPlatform` makes every BOM version strict, so it can downgrade the dependencies of consumers. Use `platform` in a library, and do not suppress the publishing check.
Good: `api(platform(libs.jackson.bom))`
Bad: `suppressedValidationErrors.add("enforced-platform")`

### BP-GRADLE-011 Use api only for types in public signatures
In a library, a dependency whose types are in public or protected signatures is `api`, and others are `implementation`. A wrong `implementation` breaks the compile step of consumers, and a wrong `api` leaks onto their classpath.
Good: `api(libs.okhttp)` for `class Client(val http: OkHttpClient)`
Bad: `implementation(libs.okhttp)` for the same public property.

### BP-GRADLE-012 Do not weaken dependency verification
With `gradle/verification-metadata.xml`, do not commit `lenient` or `off` mode, `disableDependencyVerification()` or wide trust rules. Generated checksums trust whatever was downloaded, so review them. A new checksum for an unchanged version is a warning sign.
Good: `<trust group="com.yourcompany" reason="built by our CI"/>`
Bad: `org.gradle.dependency.verification=lenient` in `gradle.properties`.

### BP-GRADLE-013 Keep secrets out of build files
No password, token or signing key in build scripts, the committed `gradle.properties` or `distributionUrl`. `credentials(PasswordCredentials::class)` reads `<name>Username` and `<name>Password` from the user `gradle.properties` or `ORG_GRADLE_PROJECT_` variables.
Good: `maven(companyUrl) { name = "company"; credentials(PasswordCredentials::class) }`
Bad: `credentials { username = "ci"; password = "abc123" }`

### BP-GRADLE-014 Set the Java version in the build
Declare a toolchain, so the result does not depend on `JAVA_HOME`. For code that must run on an older Java, also set `options.release`. `sourceCompatibility` and `targetCompatibility` do not stop the use of newer APIs.
Good: `java { toolchain { languageVersion = JavaLanguageVersion.of(21) } }`
Bad: `java { targetCompatibility = JavaVersion.VERSION_17 }` while CI compiles with JDK 21.

### BP-GRADLE-015 Register and configure tasks lazily
Use `register`, `named` and `withType<T>().configureEach`. `create`, `all` and `withType<T> { }` create tasks in every build, also when they do not run.
Good: `tasks.withType<JavaCompile>().configureEach { options.release = 17 }`
Bad: `tasks.withType<JavaCompile> { options.release = 17 }`

### BP-GRADLE-016 Do not resolve while configuring
In configuration code, `.files`, `.singleFile` or `.resolve()` on a configuration and `get()` on a provider do the work each time the build is configured, and can read a value too early. Pass the collection, or a `map` or `flatMap` provider, to a task.
Good: `inputs.files(configurations.runtimeClasspath)`
Bad: `val jars = configurations.runtimeClasspath.get().files`

### BP-GRADLE-017 Connect tasks through their outputs
Pass the producer task or its output property to the consumer, so Gradle adds the dependency. A hard-coded path does not say who makes the files, so the consumer can read missing or old files.
Good: `from(generateDocs.flatMap { it.outputDir })`
Bad: `from("$buildDir/docs")`

### BP-GRADLE-018 Declare everything that changes the output
A task with outputs but a missing input can be up to date, or come from the build cache, with old results. Declare files, flags, tool versions and environment variables as inputs.
Good: `inputs.property("apiUrl", providers.environmentVariable("API_URL").orElse(""))`
Bad: `outputs.dir(out); doLast { generate(System.getenv("API_URL")) }`

### BP-GRADLE-019 Annotate task types correctly
Annotate each property of a task class for its role (input, output, `@Nested` and so on), and use `@Internal` only when it cannot change the result. File inputs of a `@CacheableTask` need a normalization such as `@PathSensitive` or `@Classpath`. Cache a task only when equal inputs give equal outputs.
Good: `@get:InputDirectory @get:PathSensitive(PathSensitivity.RELATIVE) abstract val specDir: DirectoryProperty`
Bad: `@get:Internal abstract val apiVersion: Property<String>` that goes into generated code.

### BP-GRADLE-020 Keep inputs stable and output folders separate
A timestamp or random value in an input or a generated file removes cache hits. Tasks that write to one folder are not cached and can see the files of each other.
Good: `outputDir = layout.buildDirectory.dir("generated/billing")`
Bad: `inputs.property("builtAt", Instant.now().toString())`

### BP-GRADLE-021 Do not use project or script state while a task runs
In `doLast` or `@TaskAction`, `project`, `task.project`, another task or a top-level Kotlin script `val` break the configuration cache, and Gradle 10 rejects `Task.getProject()` there. Capture values inside the task block, and inject `FileSystemOperations` or `ExecOperations`.
Good: `tasks.register("show") { val v = providers.provider { project.version.toString() }; doLast { println(v.get()) } }`
Bad: `doLast { project.copy { from("docs"); into("out") } }`

### BP-GRADLE-022 Read processes and the environment through providers
In configuration code, `String.execute()`, `ProcessBuilder` or `ExecOperations` break the configuration cache, and Gradle 9 deprecates these calls. Use `providers.exec`, `providers.environmentVariable` or a `ValueSource`, and give the provider to a task without `get()`.
Good: `val sha = providers.exec { commandLine("git", "rev-parse", "HEAD") }.standardOutput.asText`
Bad: `def sha = "git rev-parse HEAD".execute().text`

### BP-GRADLE-023 Do not share mutable objects or build listeners
With the configuration cache each task gets its own copy of an object, so a list filled by one task stays empty in another. `buildFinished` and `taskGraph.afterTask` are not supported. Use task outputs or a shared build service with `usesService`.
Good: `usesService(counterService)`
Bad: `val failed = mutableListOf<String>()` filled by one task and read by another.

### BP-GRADLE-024 Do not hide configuration cache problems or warnings
Do not commit `org.gradle.configuration-cache.problems=warn` or `org.gradle.warning.mode=none`. Fix the cause, or mark only the affected task with `notCompatibleWithConfigurationCache` and a reason.
Good: `notCompatibleWithConfigurationCache("PROJ-12: reads Project")`
Bad: `org.gradle.warning.mode=none`

### BP-GRADLE-025 Do not add cross-project configuration
New logic in `allprojects` or `subprojects` hides where a setting comes from and couples projects. Put it in a convention plugin in `build-logic` or `buildSrc` and apply it in each module.
Good: `plugins { id("yourcompany.java-library") }`
Bad: `subprojects { apply(plugin = "java-library") }` in the root script.

### BP-GRADLE-026 Do not wait for values with afterEvaluate
`afterEvaluate` blocks run in registration order, so one can read a value before another sets it. Connect `Property` and `Provider` values, and react to a plugin with `pluginManager.withPlugin`.
Good: `toolVersion.set(extension.toolVersion)`
Bad: `afterEvaluate { toolVersion.set(extension.toolVersion.get()) }`

### BP-GRADLE-027 Make sure every Test task runs its tests
Jupiter tests need `useJUnitPlatform()`. A `Test` task that you register needs its own `testClassesDirs` and `classpath`, or Gradle 9 runs nothing and passes. In Gradle 9, do not set `failOnNoDiscoveredTests = false` without a reason.
Good: `tasks.register<Test>("itest") { testClassesDirs = itestSet.output.classesDirs; classpath = itestSet.runtimeClasspath; useJUnitPlatform() }`
Bad: `tasks.register<Test>("itest") { useJUnitPlatform() }`

### BP-GRADLE-028 Do not publish to OSSRH
OSSRH ended on 2025-06-30, so `oss.sonatype.org` and `s01.oss.sonatype.org` no longer work. Publish through the Central Portal with a maintained plugin or its staging API.
Good: `mavenPublishing { publishToMavenCentral() }` with the plugin `com.vanniktech.maven.publish`.
Bad: a publishing repository on `s01.oss.sonatype.org`.

## Change log

- 2027-01-02: first version, checked against the Gradle user manual, release notes and security advisories.
- 2027-01-02: independent review. 022 is deprecated only in Gradle 9. The examples of 001 and 009 now fit both lines.
