---
technology: ktor
updated: "2027-01-02"
---
# Ktor: common rules

These rules are written for Ktor 3. On Ktor 2, check that an API exists before you use it.

## Rules

### BP-KTOR-001 Do not block in a route handler
Netty runs handlers on a few event loop threads, also inside `suspend` code. Put JDBC, file I/O, blocking clients and password hashing into `withContext` with `Dispatchers.IO` or an injected dispatcher.
Good: `val user = withContext(io) { dao.find(id) }`
Bad: `get("/users") { call.respond(dao.findAll()) }` where `dao` uses JDBC.

### BP-KTOR-002 Do not use a bare launch for request work
In a Ktor 3 route, a bare `launch` or `async` binds to the `Application` scope. The work goes on after the response, and the caller never sees its error. Use `coroutineScope { }`, and for background work call `application.launch` on purpose.
Good: `coroutineScope { val user = async { users.load(id) }; call.respond(user.await()) }`
Bad: `post("/orders") { launch { repo.save(order) }; call.respond(HttpStatusCode.Created) }`

### BP-KTOR-003 Return after an early response
`call.respond` does not end the handler. Without `return`, the code after a failed check still runs.
Good: `if (!user.isAdmin) return@delete call.respond(HttpStatusCode.Forbidden)`
Bad: `if (!user.isAdmin) call.respond(HttpStatusCode.Forbidden)` before `repo.delete(id)`

### BP-KTOR-004 Make bad parameters give 400
`parameters["id"]!!.toLong()` fails with 500, so use `getOrFail<T>`. `call.parameters` also holds query values, which matters for `getAll` on a `{path...}` tailcard. Read path values from `call.pathParameters`.
Good: `val id = call.pathParameters.getOrFail<Long>("id")`
Bad: `val id = call.parameters["id"]!!.toLong()`

### BP-KTOR-005 Keep client errors out of the catch-all handler
`exception<Throwable>` in `StatusPages` also catches bad requests, wrong media types and too large bodies. Take their status from `defaultExceptionStatusCode`, or add handlers for them. Send a response in each handler, or the exception passes on.
Good: `exception<Throwable> { call, e -> call.respond(defaultExceptionStatusCode(e) ?: HttpStatusCode.InternalServerError) }`
Bad: `exception<Throwable> { call, _ -> call.respond(HttpStatusCode.InternalServerError) }` as the only handler

### BP-KTOR-006 Protect every route that is not public
Put each such route inside `authenticate`. With the default strategy, `authenticate("a", "b")` and nested blocks need only one provider to pass. When all must pass, give each block `strategy = AuthenticationStrategy.Required` and use 3.6.2 or newer, because older releases have bypasses there. Check roles as a separate step.
Good: `val all = AuthenticationStrategy.Required; authenticate("user", strategy = all) { authenticate("admin", strategy = all) { adminRoutes() } }`
Bad: `authenticate("user") { authenticate("admin") { adminRoutes() } }`

### BP-KTOR-007 Check the issuer and audience of a JWT
The JWK forms of `verifier` do not check `aud`, and `verifier(jwkProvider)` does not check `iss`. Require both, and let `validate` return `null` for a token that must not pass.
Good: `verifier(jwkProvider, issuer) { withAudience("orders-api") }`
Bad: `verifier(jwkProvider)` with `validate { JWTPrincipal(it.payload) }`

### BP-KTOR-008 Verify the OAuth state
The default `nonceManager` of `OAuth2ServerSettings` accepts every `state`, so an attacker can log a victim into another account. Save the state in the session of the browser in `onStateCreated` and compare it on the callback (`verifyState` from 3.6).
Good: `verifyState = { call, state -> state != null && state == call.sessions.get<LoginState>()?.value }`
Bad: `OAuth2ServerSettings` with the default `nonceManager` and no check of `state`

### BP-KTOR-009 Protect the session data
A client can read and change a session that lives only in a cookie or header, so sign it, and encrypt it when the data is private. Only a server storage can end a session at logout. It keeps the session ID on `set`, so use different session names before and after login.
Good: `cookie<UserSession>("sid") { transform(SessionTransportTransformerEncrypt(encryptKey, signKey)) }`
Bad: `cookie<UserSession>("sid")` where `UserSession` holds `userId` and `role`

### BP-KTOR-010 Set cookie flags and stop CSRF
Session cookies have `secure = false` and no `SameSite` by default, so set both. A route that changes state with cookie authentication also needs the `CSRF` plugin or its own check. It must not be a GET, which the plugin skips.
Good: `cookie.secure = true; cookie.sameSite = SameSite.Lax` and `install(CSRF) { allowOrigin(appOrigin) }` on the route
Bad: `post("/transfer")` with a cookie session, no `SameSite` and no CSRF check

### BP-KTOR-011 Trust forwarded headers only from your proxy
`XForwardedHeaders` and `ForwardedHeaders` take the first value by default, which the client can write. Install them only behind your proxy, and select the value that the proxy adds with `useLastProxy()`, `useLastValue()` or `skipKnownProxies`.
Good: `install(XForwardedHeaders) { useLastProxy() }`
Bad: `install(XForwardedHeaders)` with an IP allow list on `call.request.origin.remoteAddress`

### BP-KTOR-012 Do not allow every origin with credentials
With `anyHost()` and `allowCredentials = true` the `CORS` plugin returns the origin of each caller. Then every web site can send requests as the user. List the hosts.
Good: `allowHost("app.yourcompany.example", schemes = listOf("https")); allowCredentials = true`
Bad: `anyHost(); allowCredentials = true`

### BP-KTOR-013 Give a rate limit a key
By default all requests of a `RateLimit` provider share one limit, so one client can block everyone. Key a login limit by client address and keep it outside `authenticate`, because a rejected login never reaches a limit inside. Key a per-user limit by principal and put it inside.
Good: `requestKey { call -> call.request.origin.remoteAddress }`
Bad: `register(RateLimitName("login")) { rateLimiter(limit = 5, refillPeriod = 60.seconds) }`

### BP-KTOR-014 Limit the request body
Ktor has no default limit for the body that `receive` reads. Set `bodyLimit` of `RequestBodyLimit` or a limit in the proxy. The multipart default of 50 MiB is for each part, not for the whole request.
Good: `install(RequestBodyLimit) { bodyLimit { 1_048_576L } }`
Bad: `install(RequestBodyLimit)` with no `bodyLimit`, which limits nothing

### BP-KTOR-015 Do not build file paths from input
A file name from a parameter or `originalFileName` can contain `../`. Use `call.respondFile(baseDir, name)` for downloads and a name that the server creates for uploads.
Good: `call.respondFile(reportsDir, name)`
Bad: `File(uploadDir, part.originalFileName!!)`

### BP-KTOR-016 Limit WebSocket frames
By default `maxFrameSize` is `Long.MAX_VALUE` and pings are off. One client can fill the memory, and dead connections stay open.
Good: `install(WebSockets) { maxFrameSize = 65_536L; pingPeriod = 15.seconds }`
Bad: `install(WebSockets)`

### BP-KTOR-017 Share one HttpClient and close it
Each `HttpClient` holds threads and connections. Create one for each remote system at start and close it at shutdown, not one for each request.
Good: `val billing = HttpClient(CIO); monitor.subscribe(ApplicationStopping) { billing.close() }`
Bad: `get("/price") { call.respond(HttpClient().get(url).bodyAsText()) }`

### BP-KTOR-018 Set client timeouts
The defaults depend on the engine: CIO stops a request after 15 s, and the Java engine has no timeout. Install `HttpTimeout` with values, because `install(HttpTimeout)` alone sets none.
Good: `install(HttpTimeout) { requestTimeoutMillis = 5_000; connectTimeoutMillis = 2_000 }`
Bad: `HttpClient(Java) { install(HttpTimeout) }`

### BP-KTOR-019 Check the status of a client response
`expectSuccess` is `false` by default, so a `4xx` or `5xx` answer does not fail the call. Check `response.status` or set `expectSuccess = true`.
Good: `if (!response.status.isSuccess()) throw BillingException(response.status)`
Bad: `client.post(url) { setBody(payment) }` with the response ignored

### BP-KTOR-020 Retry only calls that are safe to repeat
`install(HttpRequestRetry)` retries each method on server errors and exceptions, also `POST`. Limit both `retryIf` and `retryOnExceptionIf`, because each one replaces only its own default.
Good: `retryIf { req, res -> req.method == HttpMethod.Get && res.status.value >= 500 }; retryOnExceptionIf { req, _ -> req.method == HttpMethod.Get }`
Bad: `install(HttpRequestRetry) { exponentialDelay() }` on a client that sends payments

### BP-KTOR-021 Keep secrets out of client logs
The client `Logging` plugin logs headers by default and masks none. Mask secret headers with `sanitizeHeader` and match names without case, and do not log bodies with private data.
Good: `install(Logging) { sanitizeHeader { it.lowercase() in setOf("authorization", "cookie", "set-cookie") } }`
Bad: `install(Logging)`

### BP-KTOR-022 Use a client with Auth for one identity and one API
By default `bearer` sends its token with every request to any host, so do not call other hosts with that client. It also caches the result of `loadTokens`. A client for many users must not load the current user token there.
Good: `shared.get(url) { bearerAuth(userToken) }`
Bad: `loadTokens { currentUserTokens() }` in a client that serves all users

### BP-KTOR-023 Mark the token refresh request
In `refreshTokens`, call `markAsRefreshTokenRequest()` on the refresh call. Without it, a `401` answer to that call starts a refresh inside the refresh, and the request can hang.
Good: `client.submitForm(tokenUrl, form) { markAsRefreshTokenRequest() }`
Bad: `refreshTokens { client.submitForm(tokenUrl, form).body<Token>().toBearerTokens() }`

### BP-KTOR-024 Stream large bodies
`get` and `post` keep the whole response body in memory. Read a body of large or unknown size with `prepareGet(url).execute { }` and write it in parts.
Good: `client.prepareGet(url).execute { it.bodyAsChannel().copyAndClose(file.writeChannel()) }`
Bad: `file.writeBytes(client.get(url).body<ByteArray>())`

### BP-KTOR-025 Keep the Ktor defaults when you configure Json
`json()` uses `DefaultJson`, which writes default values and still fails on unknown keys. `json(Json { ... })` drops the first setting, so properties with a default value are no longer sent. Start from `DefaultJson`.
Good: `json(Json(DefaultJson) { ignoreUnknownKeys = true })`
Bad: `json(Json { ignoreUnknownKeys = true })`

### BP-KTOR-026 Give a secret no default value
A default in `application.yaml` or `application.conf` lets the server start with a known secret when the variable is missing. Refer to the variable without a default, and in HOCON without quotes.
Good: `signKey: "$SIGN_KEY"` in YAML, `signKey = ${SIGN_KEY}` in HOCON
Bad: `signKey: "$SIGN_KEY:changeme"` in YAML, or a fixed value before `signKey = ${?SIGN_KEY}` in HOCON

### BP-KTOR-027 Give shutdown enough time
The default `shutdownGracePeriod` is 1 s and `shutdownTimeout` is 5 s, so a deployment can cut longer requests. Set both from the longest request of the service.
Good: `shutdownGracePeriod: 30000` and `shutdownTimeout: 35000` under `ktor.deployment`
Bad: a service with 30 s exports that keeps the default values

## Change log

- 2027-01-02: first version, checked against the Ktor documentation and the source of 3.6.3. Fact check fixes.
