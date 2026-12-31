---
technology: android
updated: "2027-01-02"
---
# Android: common rules

## Rules

### BP-ANDROID-001 Set targetSdk yourself
Without `targetSdk`, AGP 9 uses `compileSdk` and AGP 8 used `minSdk`, so behavior changes silently. Google Play needs 36 for new phone apps and updates, and 37 from August 2027.
Good: `defaultConfig { targetSdk = 36 }`
Bad: an app module with `compileSdk = 37` and no `targetSdk`.

### BP-ANDROID-002 Fix NewApi findings, do not hide them
A call above `minSdk` crashes on older devices. With `compileSdk` 35 or newer, Kotlin `removeFirst()` and `removeLast()` on a list call Java methods that need API 35.
Good: `items.removeAt(items.lastIndex)`
Bad: `items.removeLast()` with `minSdk = 26`.

### BP-ANDROID-003 Apply window insets
From targetSdk 35 the app draws behind the system bars, and at 36 `windowOptOutEdgeToEdgeEnforcement` has no effect on Android 16. Pad with the insets.
Good: `Scaffold { padding -> LazyColumn(contentPadding = padding) { rows() } }`
Bad: `Scaffold { _ -> LazyColumn { rows() } }`

### BP-ANDROID-004 Handle back with the back APIs
From targetSdk 36 on Android 16, `onBackPressed()` is not called and `KEYCODE_BACK` is not sent. Use `BackHandler` or `OnBackPressedCallback`, enabled only while needed.
Good: `BackHandler(enabled = hasDraft) { askToDiscard() }`
Bad: `override fun onBackPressed() { askToDiscard() }`

### BP-ANDROID-005 Collect flows with the lifecycle
A plain `launch` collector keeps working in the background and can crash. Use `collectAsStateWithLifecycle()` or `repeatOnLifecycle`, in a fragment on `viewLifecycleOwner`.
Good: `viewLifecycleOwner.lifecycleScope.launch { viewLifecycleOwner.repeatOnLifecycle(STARTED) { vm.state.collect(::render) } }`
Bad: `lifecycleScope.launch { vm.state.collect(::render) }`

### BP-ANDROID-006 Keep UI state across process death
A `ViewModel` does not survive process death. Put small input in `rememberSaveable` or `SavedStateHandle` and large data on disk. Big saved state or extras throw `TransactionTooLargeException`.
Good: `var draft by rememberSaveable { mutableStateOf("") }`
Bad: `outState.putParcelableArrayList("rows", allRows)`

### BP-ANDROID-007 Register result launchers unconditionally
Call `registerForActivityResult` while the activity or fragment is created, in the same order each time. A late call can crash, and a conditional one loses results.
Good: `val pick = registerForActivityResult(PickVisualMedia()) { show(it) }` as a property.
Bad: `registerForActivityResult(...)` inside a click listener.

### BP-ANDROID-008 Do not block the main thread
Disk, database and network work on it causes freezes and ANRs. Do not use `runBlocking` or `allowMainThreadQueries()` in app code.
Good: `lifecycleScope.launch { val token = store.data.first() }`
Bad: `val token = runBlocking { store.data.first() }` in `onCreate`.

### BP-ANDROID-009 No side effects in composition
A composable can run often, in any order, or be dropped. Do not call network, analytics or navigation in its body, and do not write state that it has read.
Good: `LaunchedEffect(done) { if (done) onFinished() }`
Bad: `if (done) navController.navigate("home")` in a composable body.

### BP-ANDROID-010 Give effects the right keys
Values that must restart an effect or `remember` are its keys. Read a changing value that must not restart an effect through `rememberUpdatedState`.
Good: `LaunchedEffect(userId) { vm.load(userId) }`
Bad: `LaunchedEffect(Unit) { vm.load(userId) }`

### BP-ANDROID-011 Use observable state in Compose
A change inside a plain mutable list or object does not recompose the UI. Use `mutableStateListOf`, or set a new immutable value.
Good: `val items = remember { mutableStateListOf<Item>() }`
Bad: `val items = remember { mutableStateOf(mutableListOf<Item>()) }` with `items.value.add(item)`.

### BP-ANDROID-012 Give lazy items stable keys
Without a key, item state follows the position and a moved item recomposes others. Use a unique ID that a `Bundle` can save, not the index.
Good: `items(notes, key = { it.id }) { NoteRow(it) }`
Bad: `itemsIndexed(notes, key = { i, _ -> i }) { _, note -> NoteRow(note) }`

### BP-ANDROID-013 Defer reads of fast-changing state
A scroll or animation value read in composition recomposes on each frame. Read it in a lambda modifier, or use `derivedStateOf` for a rare change.
Good: `Modifier.offset { IntOffset(0, scroll.value) }`
Bad: `Modifier.offset(y = scroll.value.dp)`

### BP-ANDROID-014 Check permissions at each use
A user can revoke a permission at any time. Check before the protected call and handle a denial. On Android 13+ a new install shows no notifications until `POST_NOTIFICATIONS` is granted.
Good: `if (checkSelfPermission(CAMERA) == PERMISSION_GRANTED) open() else ask.launch(CAMERA)`
Bad: `open()` because the permission was granted at first start.

### BP-ANDROID-015 Use the photo picker
Google Play allows `READ_MEDIA_IMAGES` and `READ_MEDIA_VIDEO` only when the picker is not enough for a core feature. The picker needs no permission.
Good: `pick.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly))`
Bad: requesting `READ_MEDIA_IMAGES` to choose an avatar.

### BP-ANDROID-016 Check exact alarm access
Most new installs do not have `SCHEDULE_EXACT_ALARM`, and `setExact` then throws `SecurityException`. Check first, or use an inexact alarm.
Good: `if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) alarms.setExact(RTC_WAKEUP, at, intent)`
Bad: `alarms.setExact(RTC_WAKEUP, at, intent)` with no check.

### BP-ANDROID-017 Do not probe for other apps first
Since Android 11, `resolveActivity` can return nothing for an installed app. Call `startActivity` and catch the failure, or declare `<queries>`.
Good: `try { startActivity(view) } catch (e: ActivityNotFoundException) { showNoApp() }`
Bad: `if (view.resolveActivity(packageManager) != null) startActivity(view)`

### BP-ANDROID-018 Protect exported components
Any app can call an exported component or deep link. Validate input, and require a signature permission or user consent for sensitive actions. Register internal receivers with `RECEIVER_NOT_EXPORTED`.
Good: `<service android:name=".SyncService" android:exported="false" />`
Bad: an exported activity that sends money to `intent.getStringExtra("to")` at once.

### BP-ANDROID-019 Do not forward intents from outside
Starting an `Intent` taken from an extra lets the caller reach private components and URI grants. Build the intent yourself or filter it with `IntentSanitizer`.
Good: `startActivity(Intent(this, DetailActivity::class.java).putExtra("id", id))`
Bad: `startActivity(intent.getParcelableExtra<Intent>("next"))`

### BP-ANDROID-020 Make PendingIntent immutable
Another app can fill empty fields of a mutable one and act as your app. Use `FLAG_IMMUTABLE`. When the system must add data, use `FLAG_MUTABLE` with an explicit intent.
Good: `PendingIntent.getActivity(ctx, 0, Intent(ctx, Main::class.java), FLAG_IMMUTABLE)`
Bad: `PendingIntent.getBroadcast(ctx, 0, Intent("DONE"), FLAG_MUTABLE)`

### BP-ANDROID-021 Share narrow file paths only
A `FileProvider` with `root-path`, `.` or `/` can expose private files. Add the URI grant flags yourself, because apps that target Android 18 get no automatic grants for send and camera intents.
Good: `<files-path name="export" path="export/" />`
Bad: `<root-path name="all" path="." />`

### BP-ANDROID-022 Do not trust outside file names
A name from another app or a zip entry can contain `../` and overwrite your files. Use your own name, or check that the canonical path stays in the folder.
Good: `val out = File(dir, UUID.randomUUID().toString())`
Bad: `val out = File(dir, zipEntry.name)`

### BP-ANDROID-023 Do not weaken TLS
Trust managers or hostname verifiers that accept all, and `proceed()` after an SSL error, allow interception. Allow cleartext or a custom CA only per host or for debug builds.
Good: `override fun onReceivedSslError(v: WebView, h: SslErrorHandler, e: SslError) = h.cancel()`
Bad: `android:usesCleartextTraffic="true"` on `<application>`.

### BP-ANDROID-024 Limit what web pages can call
`addJavascriptInterface` exposes the object to every frame, also third-party ones. Give a bridge only to your own pages, for example with `addWebMessageListener` and allowed origins.
Good: `WebViewCompat.addWebMessageListener(web, "app", ownOrigins, listener)`
Bad: `web.addJavascriptInterface(bridge, "app")` in a view that opens any link.

### BP-ANDROID-025 Keep secrets out of the APK
Anyone can read keys from code, resources, `BuildConfig` and native files. Keep service secrets on a server and give the app short-lived user tokens.
Good: `val url = api.createUploadUrl(session)`
Bad: `header("Authorization", BuildConfig.PAYMENT_SECRET_KEY)`

### BP-ANDROID-026 Protect stored tokens
Encrypt them with an Android Keystore key, and do not add the deprecated `EncryptedSharedPreferences`. Exclude the files in `dataExtractionRules` and `fullBackupContent`, because the key does not move to a new device.
Good: `<exclude domain="file" path="datastore/session.preferences_pb" />`
Bad: `prefs.edit { putString("refresh_token", value) }`

### BP-ANDROID-027 Keep user data on schema changes
Room destructive migration deletes user data when a path is missing. Add a migration and test it with `MigrationTestHelper`.
Good: `autoMigrations = [AutoMigration(from = 1, to = 2)]`
Bad: `.fallbackToDestructiveMigration(dropAllTables = true)`

### BP-ANDROID-028 Create one DataStore per file
A second active instance for the same file throws `IllegalStateException`. Declare it once, or provide it as a singleton.
Good: `val Context.settings by preferencesDataStore("settings")` at top level.
Bad: `PreferenceDataStoreFactory.create { file }` in each new repository.

### BP-ANDROID-029 Enqueue unique work
`enqueue` adds a new request each time, so calls at app start pile up periodic jobs. Use unique work, and make the worker safe to run again.
Good: `work.enqueueUniquePeriodicWork("sync", ExistingPeriodicWorkPolicy.KEEP, request)`
Bad: `work.enqueue(periodicRequest)` in `Application.onCreate`.

### BP-ANDROID-030 Follow foreground service limits
Declare the type and its permission, and do not start it from the background without an exemption. From targetSdk 35, `dataSync` and `mediaProcessing` get 6 hours in 24: stop in `onTimeout`.
Good: `override fun onTimeout(startId: Int, fgsType: Int) { stopSelf() }`
Bad: starting a `dataSync` service from a `BOOT_COMPLETED` receiver.

### BP-ANDROID-031 Play background audio from a service
On Android 17, audio calls of a background app without a foreground service fail with no exception. Start a `mediaPlayback` service while visible or from a user action.
Good: a `MediaSessionService` that starts when the user taps play.
Bad: `player.play()` in a `BOOT_COMPLETED` receiver.

### BP-ANDROID-032 Return fast from onReceive
It runs on the main thread, and the process can end after it returns. Give long work to WorkManager. `goAsync()` allows only seconds.
Good: `WorkManager.getInstance(context).enqueue(uploadRequest)`
Bad: `thread { uploadAll() }` in `onReceive`.

### BP-ANDROID-033 Shrink release builds with R8
Turn on code and resource shrinking, keep R8 full mode, and test that build, because R8 faults show at runtime.
Good: `isMinifyEnabled = true` with `isShrinkResources = true`, or `optimization { enable = true }` (AGP 9.3+).
Bad: `isMinifyEnabled = false` for release, or `android.enableR8.fullMode=false`.

### BP-ANDROID-034 Write narrow keep rules
Keep only what reflection or JNI needs, and name the members. In AGP 9, `-keep class A` no longer keeps the default constructor. Libraries must not ship options like `-dontobfuscate`.
Good: `-keepclassmembers class com.yourcompany.UserDto { <init>(); <fields>; }`
Bad: `-keep class com.yourcompany.** { *; }`

### BP-ANDROID-035 Support 16 KB memory pages
From February 2027, Google Play blocks updates without it for apps that target 35+. Rebuild native code and SDKs (NDK r28+, AGP 8.5.1+) and do not assume 4096 bytes.
Good: `long page = sysconf(_SC_PAGESIZE);`
Bad: `#define PAGE_SIZE 4096`

## Change log

- 2027-01-02: first version, written from the official Android documentation. Fact check fixes.
