---
technology: python
updated: "2027-01-02"
---
# Python: common rules

These rules assume Python 3.11 or newer.

## Rules

### BP-PYTHON-001 Add type hints and check them
Annotate public functions and check types in the build. Python does not check hints or `cast` at run time. Give each `# type: ignore` its error code.
Good: `def find(user_id: int) -> User | None:`
Bad: `def find(user_id):  # type: ignore`

### BP-PYTHON-002 Never use a mutable default argument
The default is created once and all calls share it. Use `None` and create the object inside. In a dataclass use `field(default_factory=list)`.
Good: `def add(item, items=None): items = [] if items is None else items`
Bad: `def add(item, items=[]):`

### BP-PYTHON-003 Close resources with context managers
Use `with` for files, locks and connections. `with` on a `sqlite3` connection only commits or rolls back, so also close it.
Good: `with contextlib.closing(sqlite3.connect(db)) as con, con:`
Bad: `data = open(path, encoding="utf-8").read()`

### BP-PYTHON-004 Catch specific exceptions
Do not use a bare `except:` and do not hide errors. Keep the cause with `raise ... from e`. A broad handler fits only at a program border that logs the traceback, or for cleanup that raises again.
Good: `except KeyError as e: raise ConfigError(name) from e`
Bad: `except Exception: pass`

### BP-PYTHON-005 Use typed models to validate external data
Type hints do not check JSON, request bodies or config files. Parse them into a typed model once, for example with `pydantic`, or check each field.
Good: `order = OrderModel.model_validate(payload)`
Bad: `order = cast(Order, json.loads(body))`

### BP-PYTHON-006 Set the encoding for text I/O
Before 3.15 the default depends on the platform and the locale. Pass `encoding="utf-8"` to `open`, `read_text`, `write_text` and text mode `subprocess` calls.
Good: `path.read_text(encoding="utf-8")`
Bad: `open(path).read()`

### BP-PYTHON-010 Make dependencies reproducible
Declare dependencies in `pyproject.toml`. An application commits a lock file (`uv.lock`, `poetry.lock`, `pylock.toml` or hashed requirements) and installs from it. A library declares version ranges.
Good: `uv sync --locked` in CI and in the image build.
Bad: `RUN pip install requests` with no version or lock.

### BP-PYTHON-011 Do not block the event loop
A blocking call in `async def` stops all tasks. Use an async library or `asyncio.to_thread`. Use a process pool for heavy CPU work.
Good: `data = await asyncio.to_thread(path.read_bytes)`
Bad: `time.sleep(1)` or `requests.get(url)` inside `async def`.

### BP-PYTHON-012 Never run or unpickle untrusted data
`eval`, `exec`, `pickle`, `shelve` and `yaml.load` with an unsafe loader can run code, and `marshal` is not safe against bad data. Use `json` or `yaml.safe_load`. Pass commands as a list, not with `shell=True`, and put `--` before user values where the program supports it.
Good: `subprocess.run(["git", "log", "--", path], check=True)`
Bad: `subprocess.run(f"git log {path}", shell=True)`

### BP-PYTHON-016 Use Decimal for money
A `float` cannot store most decimal fractions exactly. Create `Decimal` from a string or an integer, or use integer minor units.
Good: `price = Decimal("19.99")`
Bad: `price = Decimal(19.99)`

### BP-PYTHON-017 Pass values as arguments to logging calls
Logging then formats only the records that it emits. In an `except` block use `logger.exception` to keep the traceback. Never log secrets.
Good: `logger.info("loaded %s rows", count)`
Bad: `logger.info(f"login {user} {password}")`

### BP-PYTHON-018 Isolate unit tests
A unit test calls no real network service and leaves no global state. Use fakes, `tmp_path` for files and `monkeypatch` for environment variables and attributes.
Good: `monkeypatch.setenv("API_URL", url)`
Bad: `os.environ["API_URL"] = url` in a test.

### BP-PYTHON-019 Use timezone-aware datetimes
`datetime.utcnow()` and `utcfromtimestamp()` are deprecated since 3.12 and return naive values. Ordering a naive and an aware value raises `TypeError`.
Good: `datetime.now(UTC)`
Bad: `datetime.utcnow()`

### BP-PYTHON-020 Use secrets for tokens and keys
The `random` module is predictable. Create tokens with `secrets` and compare them with `secrets.compare_digest`.
Good: `token = secrets.token_urlsafe(32)`
Bad: `token = str(random.randint(0, 10**8))`

### BP-PYTHON-021 Do not use assert to check input
`python -O` removes `assert`. Check input and permissions with `if` and raise an exception.
Good: `if amount < 0: raise ValueError("negative amount")`
Bad: `assert user.is_admin`

### BP-PYTHON-022 Give every task an owner
The event loop holds a task only weakly, and `gather` does not cancel the other tasks when one fails. Use `TaskGroup` for related work. Keep a reference to a background task and handle its exception.
Good: `async with asyncio.TaskGroup() as tg: tg.create_task(send(msg))`
Bad: `asyncio.create_task(send(msg))` with the result dropped.

### BP-PYTHON-023 Let CancelledError propagate
Timeouts and task groups work by cancellation. Do not swallow `CancelledError` with a bare `except` or `except BaseException`. Clean up and raise it again.
Good: `except asyncio.CancelledError: await conn.close(); raise`
Bad: `except BaseException: log.warning("ignored")`

### BP-PYTHON-024 Set a timeout on external calls
`requests`, sockets, `urllib` and `subprocess.run` can wait forever by default. Pass a timeout, or use `asyncio.timeout` around awaits.
Good: `requests.get(url, timeout=10)`
Bad: `requests.get(url)`

### BP-PYTHON-025 Handle exception groups
A `TaskGroup` raises an `ExceptionGroup`, so `except ValueError:` around it does not match. Use `except*`.
Good: `except* ValueError as group:`
Bad: `except ValueError:` around `async with asyncio.TaskGroup()`.

### BP-PYTHON-026 Do not leave a finally block early
`return`, `break` or `continue` that leaves `finally` drops the active exception. Python 3.14 and newer give a `SyntaxWarning`.
Good: `finally: lock.release()`
Bad: `finally: return result`

### BP-PYTHON-027 Use query parameters in SQL
Never build SQL with values by f-string, `%` or `+`. Use the placeholders of the driver. Check table and column names against a fixed list.
Good: `cur.execute("SELECT * FROM users WHERE id = ?", (user_id,))`
Bad: `cur.execute(f"SELECT * FROM users WHERE id = {user_id}")`

### BP-PYTHON-028 Check paths that come from users
`base / name` drops `base` when `name` is absolute, and `is_relative_to` does not resolve `..`. Resolve both paths and then compare.
Good: `p = (base / name).resolve()` and `p.is_relative_to(base.resolve())`
Bad: `open(base / name, "rb")` with a name from a request.

### BP-PYTHON-029 Extract archives with a filter and limits
Pass `filter="data"` for tar files. Before 3.14 the default allows writes outside the target (the filter needs 3.11.4 or newer). Limit size and file count of untrusted archives.
Good: `tar.extractall(target, filter="data")`
Bad: `tar.extractall(target)`

### BP-PYTHON-030 Keep TLS verification on
Do not turn off certificate or host name checks. Trust a private CA through the context or the CA setting of the client.
Good: `ssl.create_default_context(cafile=ca_path)`
Bad: `requests.get(url, verify=False)`

### BP-PYTHON-031 Hash passwords with a slow function
A plain hash such as SHA-256 is fast to guess. Use `argon2`, `bcrypt` or `hashlib.scrypt` with a random salt for each password.
Good: `argon2.PasswordHasher().hash(password)`
Bad: `hashlib.sha256(password.encode()).hexdigest()`

### BP-PYTHON-032 Bind loop variables in closures
A function made in a loop reads the variable when it runs, so all see the last value. Use `functools.partial` or a default argument.
Good: `jobs = [partial(run, name) for name in names]`
Bad: `jobs = [lambda: run(name) for name in names]`

### BP-PYTHON-033 Use strict zip for equal lengths
`zip` stops at the shortest input and drops data silently. Pass `strict=True` when the lengths must match.
Good: `zip(ids, rows, strict=True)`
Bad: `zip(ids, rows)` where a missing row is an error.

### BP-PYTHON-034 Do not use or as a None check
`value or default` also replaces `0`, `False`, `""` and empty containers.
Good: `limit = 100 if limit is None else limit`
Bad: `limit = limit or 100` when `0` is a valid limit.

### BP-PYTHON-035 Do not cache methods with lru_cache
The cache keeps `self` alive. Use `cached_property` for a value without arguments, or cache a module function.
Good: `@cached_property` on `def total(self):`
Bad: `@lru_cache(maxsize=None)` on `def price(self, day):` of a short-lived object.

### BP-PYTHON-036 Pass regex flags and counts by keyword
In `re.sub` and `re.split` a positional flag is read as `count` or `maxsplit`. Positional use is deprecated since 3.13.
Good: `re.sub(pattern, "", text, flags=re.I)`
Bad: `re.sub(pattern, "", text, re.I)`

### BP-PYTHON-037 Lock state that threads share
`count += 1` and check-then-set are not atomic, and free-threaded builds run threads in parallel. Use a lock or a `queue.Queue`. From another thread, reach the event loop only with `call_soon_threadsafe` or `run_coroutine_threadsafe`.
Good: `with self._lock: self.total += n`
Bad: `self.total += n` from many threads.

### BP-PYTHON-038 Choose the multiprocessing start method
Since 3.14 the default on non-macOS Unix is `forkserver`, not `fork`. Set the method with `get_context`, keep the `__main__` guard and pass picklable objects. `fork` with threads can deadlock.
Good: `ctx = multiprocessing.get_context("spawn")`
Bad: a worker that needs globals set by the parent at run time.

### BP-PYTHON-039 Patch where the name is used
Patch the module that looks up the name. Add `autospec=True`, so a wrong signature or an unknown method fails.
Good: `patch("shop.orders.send_mail", autospec=True)`
Bad: `patch("shop.mail.send_mail")` when `orders` does `from shop.mail import send_mail`.

### BP-PYTHON-040 Keep pytest.raises narrow
`pytest.raises(Exception)` also passes on an unrelated bug. Name the type, add `match` and keep only the failing call in the block.
Good: `with pytest.raises(ValueError, match="negative"):`
Bad: `with pytest.raises(Exception):`

### BP-PYTHON-041 Run async tests with a plugin
pytest 8.4 and newer fail an `async def` test without a plugin such as `pytest-asyncio` or `anyio`. `pytest-asyncio` 1.0 removed the `event_loop` fixture.
Good: `loop = asyncio.get_running_loop()` in an async test.
Bad: `def test_fetch(event_loop):`

### BP-PYTHON-042 Replace pkg_resources
setuptools 82 removed `pkg_resources`. Use `importlib.metadata` for versions and entry points and `importlib.resources` for data files.
Good: `importlib.metadata.version("yourcompany-app")`
Bad: `import pkg_resources`

### BP-PYTHON-043 Do not use get_event_loop or loop policies to run code
Since 3.14 `get_event_loop()` raises `RuntimeError` without a current loop. Loop policies are deprecated and go away in 3.16. Use `asyncio.run`, or `asyncio.Runner` with `loop_factory`.
Good: `asyncio.run(main())`
Bad: `asyncio.get_event_loop().run_until_complete(main())`

## Change log

- 2026-10-31: first version from the public Python documentation.
- 2026-11-22: reviewed against the official docs. BP-PYTHON-006 now covers the UTF-8 default of 3.15. Split three mixed rules (008 into 008 and 017, 013 into 013 and 018, 016 into 016 and 019). BP-PYTHON-013 now uses a linter limit. Added the minimum version note and imports in examples. Removed the semicolon from the 003 example.
- 2026-11-22: fact check of 001, 002, 004, 005, 007, 009, 010, 012 and 014. Softened 001 (`Optional` is not deprecated), 004 (a bare handler is fine when it logs or re-raises), 008 (taste), 010 (a library does not pin) and 018 (`unittest` is valid). Fixed the invalid one-line dataclass example in 005. Added the dataclass default factory to 002, the `is` warning to 009 and the minor units to 016. Added 020 (secrets) and 021 (assert).
- 2027-01-02: removed 007, 008, 009, 013, 014 and 015 (taste, or a compiler or linter reports it). Narrowed the other rules to the real risk. Added 022 to 043 (asyncio, security, common bugs, pytest, removed APIs).
- 2027-01-02: independent review. Kept the typed model topic in the title of 005. Corrected the claim about `marshal` in 012.
