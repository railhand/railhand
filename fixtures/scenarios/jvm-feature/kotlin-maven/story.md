---
status: ready
type: feature
title: Say goodbye to a name
repository: fake:acme/kotlin-maven
priority: medium
---
## Goal

A user wants to get a goodbye message for a name, like the greeting that the controller already gives.

## Acceptance criteria

- A new endpoint takes a name and returns the text Goodbye, the name and an exclamation mark.
- A blank name is rejected with the status 400.
