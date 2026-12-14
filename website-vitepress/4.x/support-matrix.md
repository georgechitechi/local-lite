---
title: Support Matrix
description: Supported Node.js, Expo, browser, SQLite driver, framework, and local-lite-server versions plus SemVer deprecation policy.
---

# Support Matrix & Versioning Policy

## Supported Runtimes & Drivers

| Target | Supported Versions | Verification |
| --- | --- | --- |
| **Node.js** | `>= 24.0.0` (`node:sqlite` built-in) | Automated CI (Ubuntu, Windows, macOS) |
| **Expo / React Native** | Expo SDK 58+ (`expo-sqlite` with `runAsync` / `withExclusiveTransactionAsync`) | Tested in production apps & unit mocks |
| **Web Browsers** | Modern evergreen browsers (Chrome, Safari, Firefox, Edge) with `SqliteWasmAdapter` / `sql.js` + `BroadcastChannel` | Unit + multi-tab tests |
| **SQLite Drivers** | `NodeSQLiteAdapter`, `BetterSQLite3Adapter`, `ExpoSQLiteAdapter`, `OpSQLiteAdapter`, `LibSQLAdapter`, `SqlJsAdapter`, `SqliteWasmAdapter` | Integration tests |
| **Framework Bindings** | React `>= 18` (`local-lite/react`), Vue 3 (`local-lite/vue`), Svelte 4/5 (`local-lite/svelte`), SolidJS (`local-lite/solid`) | Package export & hook tests |
| **Self-Hosted Server (`local-lite-server`)** | `v0.3.x` on Node.js `>= 24.0.0` (SQLite, PostgreSQL, MySQL) | Server unit, command & sync tests |

All provider-specific dependencies (`react`, `expo-sqlite`, `better-sqlite3`, `@supabase/supabase-js`, `firebase`, `nodemailer`, etc.) are **optional peer dependencies** — unused entry points never pull them into your bundle.

## Semantic Versioning & Deprecation Policy

- **`local-lite` follows SemVer (`MAJOR.MINOR.PATCH`):**
  - **Patch (`4.1.x`):** Bug fixes, performance improvements, and security hardening with zero breaking changes.
  - **Minor (`4.x.0`):** Backward-compatible features and additive config options.
  - **Major (`x.0.0`):** Breaking API or storage-format changes, accompanied by migration notes in `CHANGELOG.md` and the [Upgrade Guide](./upgrade-guide.md).
- **Deprecations:** v4 exposes no deprecated public APIs. Future deprecations will be marked `@deprecated` with a replacement for at least **1 minor release** before removal in a major release (unless a security fix requires immediate removal).
