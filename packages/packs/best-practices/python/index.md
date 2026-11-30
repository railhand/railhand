---
technology: python
versionModel: minor
lines: ["3.13", "3.14", "3.15"]
latest: "3.15.2"
checked: "2026-11-28"
updated: "2026-11-28"
---
# Python: index

Rules for Python (CPython). The version line is the minor number (`3.14`).

- `common.md`: rules that are true for all current lines. They assume Python 3.11 or newer, because some examples use `asyncio.TaskGroup`, `asyncio.timeout`, `StrEnum` and `datetime.UTC`.
- `3.13.md`: Python 3.13 (October 2024, security fixes only).
- `3.14.md`: Python 3.14 (October 2025).
- `3.15.md`: Python 3.15 (October 2026).

Python 3.12 and 3.11 are still supported (security fixes only, until October 2028 and October 2027). They have no line file here, so a repository with 3.12 or 3.11 gets only `common.md`. Python 3.10 and older have reached the end of life and are not covered.

## Change log

- 2026-10-31: first version, written from the public Python documentation. A person must review it.
- 2026-11-22: checked against the official release pages. The latest release is 3.15.2. Added the minimum version of `common.md` and the support status of 3.12 and 3.11.
- 2026-11-28: fact check against the official release pages and the support table. The lines, the latest release 3.15.2 and the support dates are right. Updated the check date.
