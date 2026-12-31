---
technology: maven
updated: "2027-01-02"
---
# Maven: common rules

## Rules

### BP-MAVEN-001 Build with a wrapper that checks its download
Commit `mvnw`, `mvnw.cmd` and `.mvn/wrapper/maven-wrapper.properties`, and use `./mvnw` in CI. Set `distributionSha256Sum` (from wrapper 3.4.0 the goal `wrapper:lockdown` writes it). Keep passwords out of `distributionUrl`.
Good: `./mvnw -B verify` with `distributionSha256Sum` in the properties file.
Bad: `run: mvn verify` with whatever Maven the CI image has.

### BP-MAVEN-002 Pin every plugin version
Give each plugin a version in the POM, in `pluginManagement` or in a parent. Without one, the Maven release or the newest plugin release decides, so the build can change without a commit. Check it with the enforcer rule `requirePluginVersions`.
Good: `maven-compiler-plugin` with `<version>3.16.0</version>` in `pluginManagement`.
Bad: a `<plugin>` with `groupId` and `artifactId` only, and no managed version.

### BP-MAVEN-003 Append to inherited plugin lists
A child `<configuration>` is merged with the parent by element name and position, so a child list can silently remove parent items. This affects `compilerArgs` and `annotationProcessorPaths`. Add `combine.children="append"` to keep the parent items.
Good: `<compilerArgs combine.children="append"><arg>-Xlint:all</arg></compilerArgs>`
Bad: `<compilerArgs><arg>-Xlint:all</arg></compilerArgs>` in a child when the parent list has `<arg>-parameters</arg>`.

### BP-MAVEN-004 Declare annotation processors
From JDK 23, `javac` does not run processors that it only finds on the class path, so Lombok or MapStruct code is missing. List every processor in `annotationProcessorPaths`, because a set path hides all others. `<proc>full</proc>` is the other explicit choice.
Good: `annotationProcessorPaths` with a `<path>` and a version for each processor.
Bad: Lombok only as a `provided` dependency, with no `proc` setting.

### BP-MAVEN-005 Compile with release, not source and target
With `source` and `target` only, the code can call APIs that the target Java does not have, and it fails at run time. Set `maven.compiler.release` and remove the two old properties.
Good: `<maven.compiler.release>21</maven.compiler.release>`
Bad: `<maven.compiler.target>17</maven.compiler.target>` with no `release`, built on JDK 25.

### BP-MAVEN-006 Keep each dependency version in one place
Put versions in the root `dependencyManagement` or in an imported BOM. A module declares no version for a managed artifact, because its version wins and can split a library family.
Good: `jackson-bom` with `<scope>import</scope>` in the root POM.
Bad: a `<version>` on the managed `jackson-databind` in one module.

### BP-MAVEN-007 Override an imported BOM with an entry, not a property
A property of your POM does not change versions inside an imported BOM. Add your own `dependencyManagement` entry, which wins over every import, or import a family BOM before the big BOM (the first import wins). Comment the reason.
Good: `netty-bom` imported above the framework BOM, with a comment that names the CVE.
Bad: a new `<netty.version>` property next to an imported framework BOM.

### BP-MAVEN-008 Prevent silent downgrades
Maven takes the nearest version in the dependency tree, not the newest. A library can get an older dependency than it needs and fail with `NoSuchMethodError`. Run the enforcer rule `requireUpperBoundDeps` and fix each hit in `dependencyManagement`.
Good: `<requireUpperBoundDeps/>` in the enforcer rules.
Bad: a direct `slf4j-api` 1.7 next to a library that was built for 2.0.

### BP-MAVEN-009 Keep dependency resolution repeatable
Use no version ranges, `LATEST` or `RELEASE`, no `system` scope with a local path, and no `SNAPSHOT` dependency in a release. The enforcer rules `banDynamicVersions` and `requireReleaseDeps` check the versions, but not the scope.
Good: `<version>3.17.0</version>`
Bad: `<version>[3.0,)</version>`

### BP-MAVEN-010 Check the coordinates of a new dependency
Confirm `groupId` and `artifactId` in the official documentation of the library before you add them. Lookalike coordinates with malware have been published to Maven Central.
Good: `com.fasterxml.jackson.core:jackson-databind`
Bad: `org.fasterxml.jackson.core:jackson-databind`, a malicious lookalike.

### BP-MAVEN-011 Do not build environment variants with profiles
Build and test one artifact, then configure it at run time. A profile that changes dependencies or resources for each environment ships an artifact that was not tested.
Good: one JAR that reads `DB_URL` at start.
Bad: a `prod` profile that writes production URLs into resources.

### BP-MAVEN-012 Do not depend on activeByDefault
An `activeByDefault` profile is not active when another profile of the same POM is active, for example through `-P` or a JDK rule. Put required settings in the main `build`, or activate the profile by a property.
Good: `<property><name>!skipDocker</name></property>` as the activation.
Bad: `<activeByDefault>true</activeByDefault>` on the profile with required test settings, next to a profile `it`.

### BP-MAVEN-013 Run integration tests with Failsafe
Classes named `*IT` do not run unless Failsafe is bound, and Surefire skips them silently. Bind both goals, because only `verify` fails the build. Run `mvn verify`, not `mvn integration-test`, so that cleanup phases also run.
Good: `<goals><goal>integration-test</goal><goal>verify</goal></goals>`
Bad: a Failsafe execution with `<goal>integration-test</goal>` only.

### BP-MAVEN-014 Do not commit settings that hide test failures
Keep `testFailureIgnore`, `skipTests`, `skipITs` and `maven.test.skip` out of the POM, `.mvn/maven.config` and the main CI build. `maven.test.skip` also skips test compilation, which breaks modules that need a test JAR.
Good: `./mvnw -B verify` in CI.
Bad: `<testFailureIgnore>true</testFailureIgnore>`

### BP-MAVEN-015 Keep the coverage agent in argLine
An `argLine` in the Surefire or Failsafe configuration replaces the property that JaCoCo sets, and coverage is lost without a build error. Start the value with `@{argLine}`.
Good: `<argLine>@{argLine} -Xmx1g</argLine>`
Bad: `<argLine>-Xmx1g</argLine>` in a build with `jacoco:prepare-agent`.

### BP-MAVEN-016 Filter only the text files that need it
Resource filtering damages binary files such as keystores, fonts and PDF files. By default only some image types are not filtered. Filter named files and copy all others unchanged.
Good: `<filtering>true</filtering>` with `<include>app.properties</include>`, and a second `<resource>` that excludes this file.
Bad: `<filtering>true</filtering>` on all of `src/main/resources` with a `.p12` file in it.

### BP-MAVEN-017 Merge service files in a shaded JAR
Without `ServicesResourceTransformer`, only one of the `META-INF/services` files with the same name is kept, so `ServiceLoader` misses implementations. Copied signature files of dependencies cause a `SecurityException`, so exclude them.
Good: the transformer, plus excludes for `META-INF/*.SF`, `*.DSA` and `*.RSA`.
Bad: `maven-shade-plugin` with neither, in an application that uses gRPC or JDBC drivers.

### BP-MAVEN-018 Use HTTPS with certificate checks
No repository or mirror uses plain `http`, and no file or script disables TLS checks. Do not unblock the `maven-default-http-blocker` mirror of Maven 3.8.1 and newer.
Good: the company CA in the trust store of the JDK.
Bad: `-Dmaven.wagon.http.ssl.insecure=true` or `-Daether.transport.https.securityMode=insecure`.

### BP-MAVEN-019 Keep secrets out of the repository and command line
Read credentials from environment variables or a `settings.xml` outside the repository. The `{...}` password encryption of Maven 3 only hides text. To sign artifacts, use `MAVEN_GPG_PASSPHRASE` or `gpg-agent`.
Good: `<password>${env.REPO_TOKEN}</password>` in the CI `settings.xml`.
Bad: `-Dgpg.passphrase=...` in a CI script, or a token in a committed `settings.xml`.

### BP-MAVEN-020 Control which repositories serve artifacts
Each extra repository can serve any artifact, also one with your own `groupId`. Avoid a new `<repository>` in a POM. Use a repository manager as the mirror of `*`, with rules that take company groups only from the company repository.
Good: `<mirrorOf>*</mirrorOf>` to `repo.yourcompany.example` with routing rules.
Bad: a new public `<repository>` in the POM next to the company one.

### BP-MAVEN-021 Fail CI on a bad checksum
Maven 3 only warns by default when a checksum is wrong or missing. Run CI with `-C` (`--strict-checksums`) so that a damaged or changed download stops the build.
Good: `./mvnw -B -C verify`
Bad: `<checksumPolicy>ignore</checksumPolicy>`

### BP-MAVEN-022 Build a module together with its dependencies
`-pl` alone takes sibling modules from a repository, where they can be old. Add `-am`, or build all modules.
Good: `./mvnw -pl service -am verify`
Bad: `./mvnw -pl service test` after a change in the module `common`.

### BP-MAVEN-023 Publish to Central through the Central Portal
The old OSSRH service closed on 2025-06-30. Replace its hosts `oss.sonatype.org` and `s01.oss.sonatype.org`, for example with `central-publishing-maven-plugin`.
Good: `central-publishing-maven-plugin` with a pinned version.
Bad: `distributionManagement` that points to `s01.oss.sonatype.org`.

## Change log

- 2027-01-02: first version, checked against official Maven documentation, release notes and plugin documentation. A person must review it.
