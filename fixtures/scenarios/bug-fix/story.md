---
status: ready
type: bug
title: The price text loses the zero of the cents
repository: fake:acme/node-mini
priority: high
---
## Symptom

The shop page shows 12.5 for a price of 1205 cents. It must show 12.05.

## Expected

The text of a price always has two digits for the cents.
