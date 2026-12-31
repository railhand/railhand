---
technology: python
versionModel: minor
lines: ["3.11", "3.12", "3.13", "3.14", "3.15"]
latest: "3.15.3"
checked: "2027-01-02"
updated: "2027-01-02"
---
# Python: index

Rules for Python (CPython). The version line is the minor number (`3.14`).

- `common.md`: rules for all lines. They assume Python 3.11 or newer.
- `3.11.md`: security fixes only, until October 2027.
- `3.12.md`: security fixes only, until October 2028.
- `3.13.md`: security fixes only, until October 2029.
- `3.14.md`: bug fixes and security fixes. Latest checked release 3.14.11.
- `3.15.md`: bug fixes and security fixes. Latest checked release 3.15.3.

Python 3.10 reached the end of life in October 2026. A repository with 3.10 or older gets only `common.md`, and some of its advice needs a newer Python.

## How to find the version

The line is the oldest Python that the code must run on.

1. Read `requires-python` in `pyproject.toml`, `python_requires` in `setup.cfg` or `setup.py`, or `tool.poetry.dependencies.python`. Take the lower bound: `>=3.12` is line `3.12`.
2. An application with one runtime can have a wider range. Then take the version that it runs on, from `.python-version`, the `FROM python:` line of a `Dockerfile` or the CI setup.
3. When the CI tests several versions, take the oldest.

Write only the number, for example `3.12`. The version of a package manager or of a library is not the Python version.

## Change log

- 2026-10-31: first version, written from the public Python documentation. A person must review it.
- 2026-11-22: checked against the official release pages. The latest release is 3.15.2. Added the minimum version of `common.md` and the support status of 3.12 and 3.11.
- 2026-11-28: fact check against the official release pages and the support table. The lines, the latest release 3.15.2 and the support dates are right. Updated the check date.
- 2027-01-02: added the lines 3.11 and 3.12. The latest release is 3.15.3. 3.13 is now in security mode and 3.10 is end of life. Added how to find the version.
- 2027-01-02: independent review of the rules on 3.11 to 3.15.
