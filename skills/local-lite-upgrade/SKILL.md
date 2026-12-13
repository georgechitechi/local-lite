---
name: local-lite-upgrade
description: Review and update code using local-lite after an upgrade, consulting the project's breaking-changes guide.
---

# local-lite upgrade review

Consult `docs/breaking-changes.md` in the local-lite repository or the
[breaking-changes guide](https://georgechitechi.github.io/local-lite/#/breaking-changes).
Use the guide corresponding to the version being installed; verify its guidance
against that version's public types and implementation.

Search application code, configuration, tests, and custom adapters for the
affected APIs. Distinguish unrelated matches, identify stored-data risks, and
report each required change with its file and line. Do not edit the application
unless asked.
