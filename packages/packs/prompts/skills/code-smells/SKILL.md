---
name: code-smells
description: Use when you write, change or review code and want to find structure problems such as duplicated code, feature envy or speculative generality. Lists 12 common smells with the fix for each.
---
# Code smells

A smell is a sign of a design problem in the code. It is not a bug. Use this list when you write code, and when you review a diff. Look only at the lines that the change adds or edits.

## Rules for use

- A rule of the repository wins over a smell. When `overrides.md`, `limitations.md` or `standards.md` allows the pattern, do not report it and do not change it.
- Report a smell as `MEDIUM` or `LOW`. Use `MEDIUM` when the smell makes the new code hard to change or hard to test. Use `LOW` for a small problem.
- Do not report a smell in code that the change does not touch. Do not ask for a large refactoring in a small change.
- Quote the lines. A smell without a quote is a guess.
- When you write code, fix a smell only when the fix stays inside the plan of the part.

## The 12 smells

### Mysterious Name
What it is: a name that does not tell what the thing is or does.
Fix: rename it to say the intent. Use the words of `glossary.md`.

### Duplicated Code
What it is: the same logic in two or more places.
Fix: extract one function and call it from each place. Do not merge code that only looks alike by chance.

### Feature Envy
What it is: a method that uses the data of another class more than its own data.
Fix: move the method, or the part of it, to the class that owns the data.

### Data Clumps
What it is: the same group of values that always travel together in fields or parameters.
Fix: make one type for the group and pass that type.

### Primitive Obsession
What it is: plain strings or numbers for ideas such as money, an ID or a range.
Fix: make a small type that holds the value and checks it.

### Repeated Switches
What it is: the same `switch` or `if` chain on one kind in several places.
Fix: put the choice in one place, for example with polymorphism or a map of handlers.

### Shotgun Surgery
What it is: one small change forces edits in many classes.
Fix: bring the related code together in one module.

### Divergent Change
What it is: one class that changes for many different reasons.
Fix: split the class by reason, so each part has one reason to change.

### Speculative Generality
What it is: hooks, parameters or abstract classes for a need that does not exist yet.
Fix: remove them. Add the abstraction when a second real use appears.

### Message Chains
What it is: a long chain of calls such as `a.getB().getC().getD()`.
Fix: hide the chain behind one method of the first object.

### Middle Man
What it is: a class that only passes each call to another class.
Fix: call the real class directly, or remove the empty layer.

### Refused Bequest
What it is: a subclass that does not want most of what it inherits, or throws errors for it.
Fix: replace inheritance with composition, or move the unused part out of the parent.

## More detail

Read `references/examples.md` for a short before and after example of the smells that are hard to see.
