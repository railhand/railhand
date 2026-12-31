---
technology: angular
updated: "2027-01-02"
---
# Angular: common rules

## Rules

### BP-ANGULAR-001 Notify Angular when shown state changes
In a zoneless app (default from 21) or an `OnPush` component (default in 22), async code that sets a plain field or calls `setValue` on a reactive form does not refresh the view. Use signals, the `async` pipe or `markForCheck()`. Without zone.js `NgZone.onStable` never emits, so use `afterNextRender`.
Good: `this.user.set(user)` inside `subscribe`
Bad: `this.user = user` inside `subscribe`, with `{{ user?.name }}` in the template.

### BP-ANGULAR-002 Do not mutate values in signals and inputs
Signals and input bindings compare with `Object.is`. A `push` or a property change on the same object updates no `computed`, effect or `OnPush` child. `asReadonly()` does not stop such changes.
Good: `this.items.update(list => [...list, item])`
Bad: `this.items().push(item)`

### BP-ANGULAR-003 Derive state without effects
Use `computed` for derived values, and `linkedSignal` for a value that the user can change and that resets with its source. Keep `effect` for work outside Angular, such as storage or a chart library.
Good: `total = computed(() => sum(this.items()))`
Bad: `effect(() => this.total.set(sum(this.items())))`

### BP-ANGULAR-004 Read signals before the first await
An `effect` tracks only the signals that it reads synchronously. A change of a signal that is read after `await` does not run the effect again.
Good: `effect(async () => { const id = this.id(); await this.ready; this.save(id); })`
Bad: `effect(async () => { await this.ready; this.save(this.id()); })`

### BP-ANGULAR-005 Give a resource its inputs through params
The `loader` of a `resource` is not tracked, so a signal that is read only there does not reload the data. Pass `abortSignal` on. Use `HttpClient` methods, not a resource, for requests that change data.
Good: `resource({ params: () => this.id(), loader: ({ params, abortSignal }) => load(params, abortSignal) })`
Bad: `resource({ loader: () => load(this.id()) })`

### BP-ANGULAR-006 Check a resource before you read its value
`value()` of `resource`, `rxResource` and `httpResource` throws in the error state. Guard it with `hasValue()` and show the error.
Good: `@if (user.hasValue()) { {{ user.value().name }} } @else if (user.error()) { <app-error /> }`
Bad: `{{ user.value()?.name }}`

### BP-ANGULAR-007 Do not read required inputs during construction
A required input has no value in the constructor or in a plain field initializer, and reading it throws NG0950. Read it in `computed`, `effect`, the template or `ngOnInit`.
Good: `title = computed(() => 'User ' + this.userId())`
Bad: `constructor() { this.load(this.userId()); }`

### BP-ANGULAR-008 Call inject() only in an injection context
`inject()` works in constructors, field initializers, factories and the synchronous part of guards and interceptors. In a later method call or callback, or after `await`, it throws NG0203.
Good: `private readonly router = inject(Router);`
Bad: `async save() { await this.api.save(); inject(Router).navigate(['/']); }`

### BP-ANGULAR-009 Do not provide a shared service again
A class in the `providers` of a component or a route gets a new instance there, with its own state and cache. List it only when a separate instance is needed.
Good: `cart = inject(CartStore)` where `CartStore` is `providedIn: 'root'`.
Bad: `@Component({ providers: [CartStore] })` on a page that must show the shared cart.

### BP-ANGULAR-010 End subscriptions with the component
A subscription to a long-lived stream stays after the component is destroyed. Put `takeUntilDestroyed()` last, so that it also ends inner requests, and pass a `DestroyRef` outside the constructor.
Good: `ids$.pipe(switchMap(load), takeUntilDestroyed(this.destroyRef)).subscribe()`
Bad: `ids$.pipe(takeUntilDestroyed(this.destroyRef), switchMap(load)).subscribe()`

### BP-ANGULAR-011 Cancel old requests and keep the stream alive
Nested `subscribe` lets a slow old response replace a newer one. Use `switchMap` for reads, and `concatMap` or `exhaustMap` for writes. Catch errors on the inner stream, or the first error ends the outer one.
Good: `query$.pipe(switchMap(q => api.find(q).pipe(catchError(() => of([])))))`
Bad: `query$.subscribe(q => api.find(q).subscribe(r => this.rows.set(r)))`

### BP-ANGULAR-012 Subscribe once to each HttpClient call
`HttpClient` Observables are cold. Without a subscription no request is sent, and each subscription sends a new request, so two `async` pipes load twice.
Good: `this.http.delete(url).subscribe()`
Bad: `save() { this.http.post(url, body); }`

### BP-ANGULAR-013 Add tokens only to requests for your API
An interceptor runs for every request, also for other hosts. Check the URL before you add an `Authorization` header or another secret.
Good: `if (!req.url.startsWith('/api/')) return next(req);` before the header is added.
Bad: `return next(req.clone({ setHeaders: { Authorization: bearer } }));` for every URL.

### BP-ANGULAR-014 Keep interceptors active
With `provideHttpClient`, `HTTP_INTERCEPTORS` classes run only with `withInterceptorsFromDi()`. `provideHttpClient` in a child injector replaces the parent setup and its interceptors, unless it has `withRequestsMadeViaParent()`.
Good: `provideHttpClient(withRequestsMadeViaParent(), withInterceptors([tenant]))` on a lazy route.
Bad: `provideHttpClient(withInterceptors([tenant]))` on a lazy route, so the root `auth` interceptor no longer runs.

### BP-ANGULAR-015 Do not read route params only once
The router reuses a component when only params or query params change, so a value from `route.snapshot` becomes stale. Use `paramMap`, or `withComponentInputBinding()` with a signal input.
Good: `id = toSignal(this.route.paramMap.pipe(map(p => p.get('id'))))`
Bad: `id = this.route.snapshot.paramMap.get('id');`

### BP-ANGULAR-016 Treat router-bound inputs as URL data
With `withComponentInputBinding()`, a query param sets the input of the routed component with the same name. By default an input with no matching value is set to `undefined`, which replaces its default.
Good: `page = input(1, { transform: (v: string | undefined) => Number(v) || 1 })`
Bad: `isAdmin = input(false)` on a routed component, which `?isAdmin=true` sets.

### BP-ANGULAR-017 Do not use route guards as authorization
Guards run in the browser and a user can change them, so the server must check each request. Guards in one array can run at the same time, so one must not need the work of another.
Good: `canActivate: [adminGuard]` plus a role check in the API.
Bad: `canActivate: [loadUser, isAdmin]` where `isAdmin` needs the user that `loadUser` stores.

### BP-ANGULAR-018 Track list items by a stable ID
Use a unique ID in `@for`. With `track $index` on a list that changes, or with repeated keys, row state can move to another item. `$index` is fine for fixed lists.
Good: `@for (user of users(); track user.id) { <app-row [user]="user" /> }`
Bad: `@for (user of users(); track $index) { <app-row [user]="user" /> }` with sort or delete.

### BP-ANGULAR-019 Keep deferred code out of the main bundle
`@defer` loads a component later only if it is standalone and not used outside the block in the same file. A `viewChild` query on its class also makes it load early.
Good: `@defer (on viewport) { <app-chart /> } @placeholder { <div class="chart-box"></div> }`
Bad: `chart = viewChild(Chart)` next to `@defer { <app-chart /> }`

### BP-ANGULAR-020 Do not mark outside data as trusted
`bypassSecurityTrust*` disables sanitization. Never give it data from a user, a URL or an API. Use it only for a value that you build from checked parts.
Good: `if (/^[\w-]{11}$/.test(id)) this.src = s.bypassSecurityTrustResourceUrl(videoBase + id);`
Bad: `this.html = s.bypassSecurityTrustHtml(comment.body);`

### BP-ANGULAR-021 Do not bypass the template sanitizer
HTML that is written through `nativeElement` or `Renderer2.setProperty` is not sanitized. A template that is built from data and compiled at runtime can run any code.
Good: `<div [innerHTML]="comment.body"></div>`
Bad: `this.host.nativeElement.innerHTML = comment.body;`

### BP-ANGULAR-022 Keep secrets out of environment files
`environment.ts` values are part of the JavaScript that each visitor downloads. Keep private API keys and client secrets on a server.
Good: `export const environment = { apiUrl: '/api' };`
Bad: `export const environment = { paymentSecret: '...' };`

### BP-ANGULAR-023 Allow only your own hosts in SSR
Server rendering builds URLs from request headers. List real host names in `allowedHosts`, not `*`. Use `trustProxyHeaders` only behind a proxy that overwrites these headers.
Good: `new AngularNodeAppEngine({ allowedHosts: ['shop.yourcompany.example'] })`
Bad: `new AngularNodeAppEngine({ allowedHosts: ['*'], trustProxyHeaders: true })`

### BP-ANGULAR-024 Do not share request data on the server
Module-level variables, static fields and `useValue` objects live as long as the server process and are shared by all users. Keep request data in injected services, or use `useFactory`.
Good: `{ provide: SESSION, useFactory: () => new Session() }`
Bad: `let currentUser: User | undefined;` at the top of a service file.

### BP-ANGULAR-025 Keep private responses out of the transfer cache
With hydration, server responses are written into the page. Do not enable `includeRequestsWithAuthHeaders` (in 22 also `includeRequestsWithCredentials` and `includeNonCacheableRequests`) for user data. Set `transferCache: false` on a private request without an `Authorization` or `Cookie` header or credentials, for example one with a custom token header.
Good: `this.http.get('/api/me', { transferCache: false })`
Bad: `withHttpTransferCacheOptions({ includeRequestsWithAuthHeaders: true })`

### BP-ANGULAR-026 Keep server rendering and hydration working
With SSR, do not use `window` or `localStorage` during rendering. Use them in `afterNextRender`. Hydration fails after manual DOM changes and with invalid HTML such as a `div` in a `p`.
Good: `afterNextRender(() => this.theme.set(localStorage.getItem('theme')))`
Bad: `theme = signal(localStorage.getItem('theme'));`

### BP-ANGULAR-027 Send disabled fields with getRawValue
`value` of a reactive form group leaves out disabled controls, so a save can lose or clear data.
Good: `this.api.save(this.form.getRawValue())`
Bad: `this.api.save(this.form.value as User)`

### BP-ANGULAR-028 Move focus after a route change
A navigation loads no new page, so keyboard and screen reader users keep the old position. After `NavigationEnd`, focus the main heading (`tabindex="-1"`) or announce the new page.
Good: `navigationEnd$.subscribe(() => this.heading().nativeElement.focus())`
Bad: An app shell with `<router-outlet />` and no focus or announcement code.

### BP-ANGULAR-029 Do not add deprecated APIs
Use `@if`, `@for` and `@switch`, not `*ngIf`, `*ngFor` and `*ngSwitch`. Use CSS with `animate.enter` and `animate.leave`, not `@angular/animations`. Use `provideHttpClient` and `provideRouter`, not `HttpClientModule` and `RouterTestingModule`.
Good: `<p animate.enter="fade-in">Saved</p>`
Bad: `animations: [trigger('fade', [])]` in a new component.

### BP-ANGULAR-030 Let tests prove that the view updates
In new tests, set inputs with `setInput` and wait with `await fixture.whenStable()`. `detectChanges()` forces a refresh and can hide a missing notification. `fakeAsync` needs zone.js, so use the fake timers of the test runner.
Good: `fixture.componentRef.setInput('id', 1); await fixture.whenStable();`
Bad: `fixture.componentInstance.name = 'a'; fixture.detectChanges();`

### BP-ANGULAR-031 Order HTTP test providers correctly
Put `provideHttpClientTesting()` after `provideHttpClient(...)`, because it replaces parts of it. Call `verify()` after each test to fail on unexpected requests.
Good: `providers: [provideHttpClient(withInterceptors([auth])), provideHttpClientTesting()]`
Bad: `providers: [provideHttpClientTesting(), provideHttpClient()]`

## Change log

- 2027-01-02: first version, checked against the Angular documentation, source code, release notes and security advisories.
