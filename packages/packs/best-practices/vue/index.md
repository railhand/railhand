---
technology: vue
versionModel: major
lines: ["3"]
latest: "3.5.48"
checked: "2027-01-02"
updated: "2027-01-02"
---
# Vue: index

Rules for Vue 3 applications: reactivity, Composition API, props and events, watchers, templates, security, accessibility, Vue Router, Pinia, server rendering and tests. The version line is the major version.

- `common.md`: rules for all current lines.
- `3.md`: Vue 3 (3.0.0 in September 2020, 3.5.0 in September 2024, latest stable patch 3.5.48 in December 2026). Vue 3.6 is still a release candidate.

Vue 2 reached end of life on 2023-12-31 and has no line. A Vue 2 repository gets only `common.md`, and these rules are written for Vue 3. A newer version uses the newest line of this index.

## How to find the version

Read the installed version of `vue` in the lockfile. Without a lockfile, use the range of `vue` in `package.json`, and check `peerDependencies` in a library. In a Nuxt repository, `vue` can be only in the lockfile. Do not use the version of `vue-tsc`, `vue-router`, Pinia or the Vite plugin.

## Change log

- 2027-01-02: first version with the line 3.
