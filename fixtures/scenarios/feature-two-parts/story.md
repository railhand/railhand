---
status: ready
type: feature
title: Add a discount to the order total
repository: fake:acme/node-mini
priority: medium
---
## Goal

A shop owner wants to give a percent discount on a whole order. The code needs a function for the discount and a function for the order total.

## Acceptance criteria

- A function takes a price in cents and a percent and returns the discounted price in cents.
- A function takes the lines of an order and a percent and returns the total of the order in cents with the discount.
- An order without lines has the total 0.
