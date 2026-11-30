---
technology: python
updated: "2026-11-22"
---
# Python: common rules

These rules assume Python 3.11 or newer. Some examples need a newer version, and the rule says so in that case.

## Rules

### BP-PYTHON-001 Add type hints and check them
Annotate public functions and the data they use. Run a type checker (for example mypy or pyright) in the build. Write `X | None`. The form `Optional[X]` means the same and is not deprecated, so do not change old code only for this.
Good: `def find(user_id: int) -> User | None:`
Bad: `def find(user_id):` with no hints.

### BP-PYTHON-002 Never use a mutable default argument
A default value is created once, when the function is defined, and all calls share it. Use `None` and create the object in the function. In a dataclass, use `field(default_factory=list)`.
Good: `def add(item, items=None): items = [] if items is None else items`
Bad: `def add(item, items=[]):`

### BP-PYTHON-003 Use context managers for resources
Use `with` for files, locks, connections and temporary changes.
Good: `with open(path, encoding="utf-8") as f:`
Bad: `f = open(path)` and `data = f.read()` without a close.

### BP-PYTHON-004 Catch specific exceptions
Do not use a bare `except:` and do not hide errors. Catch the narrow type and keep the cause with `raise ... from e`. A broad handler is fine only at a program border, where it logs the traceback, or when it cleans up and then raises the same error again.
Good: `except KeyError as e: raise ConfigError(name) from e`
Bad: `except: pass`

### BP-PYTHON-005 Use dataclasses or typed models for data
Use `@dataclass` for plain records. Add `frozen=True` when the value must not change and `slots=True` to save memory. Use a validation library such as `pydantic` at system borders where you validate input.
Good: `@dataclass(frozen=True, slots=True)` above `class Money:` with the field `amount: Decimal`
Bad: pass dictionaries with free keys through the whole program.

### BP-PYTHON-006 Use pathlib and explicit encodings
Use `pathlib.Path` for paths. Set `encoding="utf-8"` when you open text files. In Python 3.13 and 3.14 the default encoding depends on the platform and the locale. Python 3.15 uses UTF-8 by default (PEP 686), but an explicit encoding keeps the same result on every version.
Good: `Path("data") / "file.txt"` and `read_text(encoding="utf-8")`
Bad: `"data" + "/" + "file.txt"` and `open(p)` for text.

### BP-PYTHON-007 Prefer comprehensions and generators
Use a comprehension for a clear transformation. Use a generator for big data. Do not write a comprehension with side effects or nested logic that is hard to read.
Good: `names = [u.name for u in users if u.active]`
Bad: `[print(u) for u in users]`

### BP-PYTHON-008 Prefer f-strings to build text
An f-string is short and shows the value next to the text. Use it instead of `+` joins in new code. The `%` style and `str.format` stay fine when the text template is stored apart from the values. Do not use an f-string in logging calls (see BP-PYTHON-017).
Good: `message = f"user {name} has {count} items"`
Bad: `message = "user " + name + " has " + str(count) + " items"`

### BP-PYTHON-009 Compare with is only for singletons
Use `is None` and `is not None`. Use `==` for values. Do not use `is` with numbers or strings, because Python warns about it and the result is not reliable. Do not compare booleans with `== True`.
Good: `if value is None:`
Bad: `if value == None:`

### BP-PYTHON-010 Keep dependencies isolated and reproducible
Use a virtual environment for each project and put project settings in `pyproject.toml`. An application pins its dependencies in a lock file (`uv.lock`, `poetry.lock`, `pylock.toml` of PEP 751 or a `pip-tools` file). A library declares compatible version ranges instead and tests against a locked set.
Good: `uv.lock` or `requirements.txt` with hashes in the repository of an application.
Bad: `pip install` into the system Python.

### BP-PYTHON-011 Use asyncio with care
Do not block the event loop. Use `asyncio.to_thread` for blocking calls. Use `asyncio.timeout` and `TaskGroup` for structured work. Keep a reference to each task you create with `asyncio.create_task`.
Good: `async with asyncio.TaskGroup() as tg: tg.create_task(work())`
Bad: `time.sleep(1)` inside `async def`.

### BP-PYTHON-012 Do not use eval, exec, pickle and shell=True on untrusted data
Use `json` for data and `subprocess.run([...])` with a list of arguments. Never build a shell command from user input.
Good: `subprocess.run(["git", "status"], check=True)`
Bad: `subprocess.run(f"git {user_input}", shell=True)`

### BP-PYTHON-013 Prefer small functions and measure their size
A function that does one thing is easier to test. Do not rely on taste in review. Set a limit in the linter, for example enable the `C901` complexity rule of ruff and set `max-complexity` in `pyproject.toml`.
Good: `[tool.ruff.lint.mccabe]` with `max-complexity = 10`
Bad: one function with many branches and no limit in the linter.

### BP-PYTHON-014 Format and lint automatically
Use `ruff` (lint and format) or an equal tool, and run it in the build. Follow PEP 8 and PEP 257 for docstrings.
Good: `ruff check` and `ruff format --check` in CI.
Bad: manual style changes in reviews.

### BP-PYTHON-015 Use enum and Literal for closed sets
Use `enum.Enum` or `typing.Literal` instead of free strings. Use `match` with a final `case _` that raises for unknown values.
Good: `from enum import StrEnum` and `class Status(StrEnum): ACTIVE = "active"`
Bad: `status = "actve"` that is never checked.

### BP-PYTHON-016 Use Decimal for money
A `float` cannot store most decimal fractions exactly. Use `decimal.Decimal` for money and create it from a string or an integer. Integer minor units (cents) are also a safe choice.
Good: `price = Decimal("19.99")`
Bad: `price = 19.99` as a float for money, or `Decimal(19.99)`.

### BP-PYTHON-017 Pass arguments to logging calls
A logging call formats the text only when the record is emitted, so pass the values as arguments. Never log secrets.
Good: `logger.info("loaded %s rows", count)`
Bad: `logger.info("loaded " + str(count) + " rows")`

### BP-PYTHON-018 Keep unit tests free of real network calls
Use a test framework with plain fixtures and parameters. `pytest` is common and `unittest` is in the standard library. A unit test must not call a real network service. Use a fake or a local test server.
Good: `@pytest.mark.parametrize("a,b,expected", [(1, 2, 3)])`
Bad: a unit test that calls a real web service.

### BP-PYTHON-019 Use timezone-aware datetimes
Use `datetime` with `tzinfo` set to UTC. `datetime.utcnow()` is deprecated since Python 3.12. Consider passing the time source as a parameter, so a test can fix the time.
Good: `from datetime import UTC, datetime` and `datetime.now(UTC)`
Bad: `datetime.utcnow()`

### BP-PYTHON-020 Use secrets for tokens and keys
The `random` module is not safe for security. Use the `secrets` module for tokens, passwords and reset links, and `secrets.compare_digest` to compare secret values.
Good: `token = secrets.token_urlsafe(32)`
Bad: `token = str(random.random())`

### BP-PYTHON-021 Do not use assert to check input
Python removes `assert` statements when it runs with the `-O` option. Use `assert` only for conditions that must always be true inside your own code. Check input and permissions with an `if` and raise an exception.
Good: `if amount < 0: raise ValueError("amount must not be negative")`
Bad: `assert amount >= 0` as the only check of user input.

## Change log

- 2026-10-31: first version from the public Python documentation.
- 2026-11-22: reviewed against the official docs. BP-PYTHON-006 now covers the UTF-8 default of 3.15. Split three mixed rules (008 into 008 and 017, 013 into 013 and 018, 016 into 016 and 019). BP-PYTHON-013 now uses a linter limit. Added the minimum version note and imports in examples. Removed the semicolon from the 003 example.
- 2026-11-22: fact check of 001, 002, 004, 005, 007, 009, 010, 012 and 014. Softened 001 (`Optional` is not deprecated), 004 (a bare handler is fine when it logs or re-raises), 008 (taste), 010 (a library does not pin) and 018 (`unittest` is valid). Fixed the invalid one-line dataclass example in 005. Added the dataclass default factory to 002, the `is` warning to 009 and the minor units to 016. Added 020 (secrets) and 021 (assert).
