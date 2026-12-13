---
name: local-lite-upgrade
description: Review and update code using local-lite after an upgrade, consulting the changelog.
---

# local-lite upgrade review

Consult `CHANGELOG.md` in the installed local-lite package or the
[repository changelog](https://github.com/georgechitechi/local-lite/blob/main/CHANGELOG.md).
Review the applicable release sections; verify their guidance against the
installed version's public types and implementation.

Search application code, configuration, tests, and custom adapters for the
affected APIs. Distinguish unrelated matches, identify stored-data risks, and
report each required change with its file and line. Do not edit the application
unless asked.
