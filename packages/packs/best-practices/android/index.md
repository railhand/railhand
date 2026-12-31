---
technology: android
versionModel: major
lines: ["36", "37"]
latest: "37.2"
checked: "2027-01-02"
updated: "2027-01-02"
---
# Android: index

Rules for Android apps: lifecycle, Jetpack Compose, permissions, components, security, background work and release builds. A line is the `targetSdk` API level.

- `common.md`: rules for all current lines.
- `36.md`: targetSdk 36 (Android 16, released in June 2025).
- `37.md`: targetSdk 37 (Android 17, released in June 2026). The newest minor release is API 37.2.

Google Play needs targetSdk 36 for new phone apps and updates since 31 August 2026, and has announced 37 for August 2027. A repository with targetSdk 35 or lower gets only `common.md`. A newer level uses the newest line.

## How to find the version

The version of a repository is the `targetSdk` of its app module, not the Android Gradle Plugin version and not `minSdk`. Read `targetSdk` or `targetSdkVersion` in `build.gradle` or `build.gradle.kts`, in a convention plugin or in the version catalog `libs.versions.toml`. With no value in an app, AGP 9 uses `compileSdk`. A library has no own target, so use its `compileSdk`.

## Change log

- 2027-01-02: first version, written from the official Android and Google Play documentation. A person must review it.
