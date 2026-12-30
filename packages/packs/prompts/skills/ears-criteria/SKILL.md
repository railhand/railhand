---
name: ears-criteria
description: Use when you write or review acceptance criteria. Gives the EARS patterns, with one SHALL and concrete values in each criterion.
---
# EARS acceptance criteria

EARS means Easy Approach to Requirements Syntax. It gives each requirement one clear shape, so a reader and a test can check it.

## Rules

- One criterion has exactly one `SHALL`. Two behaviors need two criteria.
- Use concrete values: numbers, units, status codes, field names and exact texts. Do not write words such as fast, robust, as needed, etc., user-friendly, appropriate or scalable.
- Name the actor in capital letters, for example `THE service SHALL`.
- Give each criterion an ID such as `AC-001.1` that belongs to a requirement such as `REQ-001`.
- Each criterion needs at least one test case that names it in the `Covers` column.

## The patterns

| Pattern | Shape | Example |
|---|---|---|
| Ubiquitous | THE `<system>` SHALL `<response>` | THE API SHALL return the field `total` as a decimal with 2 digits. |
| Event driven | WHEN `<event>` THE `<system>` SHALL `<response>` | WHEN the cart is empty THE API SHALL return status 422 and the code `CART_EMPTY`. |
| State driven | WHILE `<state>` THE `<system>` SHALL `<response>` | WHILE the user is locked THE API SHALL reject a login with status 423. |
| Optional feature | WHERE `<feature>` THE `<system>` SHALL `<response>` | WHERE a coupon is set THE API SHALL subtract its value from `total`. |
| Unwanted behavior | IF `<condition>` THEN THE `<system>` SHALL `<response>` | IF the payment service times out after 5 seconds THEN THE API SHALL return status 504. |

A longer criterion can join patterns, for example `WHILE` and `WHEN`. It still has one `SHALL`.

## Check a criterion

1. Is there one `SHALL` and one actor?
2. Could a person write a test with the values in the text and no other question?
3. Does the text say what happens in the error case, not only in the good case?
4. Is the wording free of vague words?

When an answer is no, rewrite the criterion. When a value is missing and the story does not say it, write an assumption with a default or ask a question.
