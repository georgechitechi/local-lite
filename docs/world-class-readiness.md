# World Class Readiness Plan

This plan keeps the full `local-lite` scope and focuses on making the package trustworthy at production scale. The package has broad capability coverage, a clean build/lint run, 435+ passing tests (including seeded chaos/fault-injection invariants), and a 40-entry-point tarball smoke test in CI.

Use this document as a review and execution checklist. Assign an owner and target release to each item before implementation. An item is complete only when its acceptance criteria are met and covered by automated validation or published evidence.

## Definition of world class

`local-lite` is world class when a team can adopt any supported feature, survive realistic failures, understand what happened, upgrade safely, and verify the package from a clean install without relying on undocumented behavior.

## Release gates

These are the minimum gates for a world-class release.

| Gate | Current signal | Required outcome | Priority | Owner | Status |
| --- | --- | --- | --- | --- | --- |
| Sync correctness | Seeded 3-device chaos, crash-before-ack, and duplicate/stale delta tests pass (`tests/sync-chaos-invariants.test.ts`) + `docs/sync-guarantees.md` | Explicit invariants pass under property and chaos testing | P0 |  | Done (CI enforced) |
| Security | Hardening fixes (`timingSafeEqual`, PBKDF2 cap, SSE `scopeId`, atomic OTP/webhook), `docs/security-boundaries.md`, and `SECURITY.md` published | Threat model, audit, hardening tests, and disclosure process published | P0 |  | In progress (external audit remaining) |
| Operability | `client.getDiagnostics()` redacted support snapshot, `client.getMetrics()`, `slowQueryThresholdMs`, `client.conflicts`, `client.audit`, and devtools exist | Stuck sync, conflicts, retries, and repair actions are diagnosable | P0 |  | Done |
| Compatibility | CI runs Node 24 on Ubuntu, Windows, and macOS + `docs/support-matrix.md` published | Supported runtime and adapter matrix is tested and documented | P1 |  | Done |
| Package integrity | `npm run test:package` packs tarball and verifies all 40 exports on Ubuntu/Windows/macOS in `.github/workflows/ci.yml` | Clean tarball install and every export pass in CI | P0 |  | Done (CI enforced) |
| Documentation | Sync guarantees, security boundaries, benchmarks, and comparison exist | Production paths, failure modes, limits, and migration paths are complete | P1 |  | In progress |
| Independent proof | Reproducible package-owned benchmarks exist (`docs/benchmarks.md`) | Neutral benchmarks and external production validation are published | P2 |  | In progress |

## P0 correctness and data safety

### 1. Define sync invariants

- [x] Document the guarantees for operation IDs, ordering, retries, duplicate delivery, deletes, checkpoints, pagination, and clock skew (`docs/sync-guarantees.md`).
- [x] State clearly which guarantees are at-least-once, at-most-once, or best effort. Do not imply exactly-once delivery unless it is proven at the adapter boundary.
- [x] Define the behavior of a crash before local commit, after local commit, before remote acknowledgement, and after remote acknowledgement.
- [x] Define behavior when schema versions differ between devices and servers (`docs/sync-guarantees.md`).
- [x] Add a compatibility table for every remote adapter's ordering and idempotency requirements (`docs/sync-guarantees.md`).

Acceptance criteria:

- A short sync guarantees document exists and links from the main README.
- Every guarantee has at least one automated test.
- Custom adapter authors can implement the required idempotency contract without reading internal source code.

### 2. Add property-based and chaos testing

- [x] Generate random sequences of inserts, updates, deletes, retries, reconnects, duplicate deltas, and concurrent devices (`tests/sync-chaos-invariants.test.ts`).
- [x] Inject failures at every persistence and network boundary.
- [x] Kill and restart a client during push, pull, checkpoint persistence, conflict resolution, and outbox compaction.
- [x] Test delayed messages, reordered messages, duplicate messages, malformed remote data, and clock drift.
- [x] Test long-running outboxes and large pull pages, not only small fixtures.
- [x] Add deterministic seeds (`CHAOS_SEED`) so every failure is reproducible from CI output.

Acceptance criteria:

- CI runs a deterministic failure suite on every pull request.
- Nightly CI runs randomized stress and multi-device tests.
- A failed seed produces a minimized regression test before the issue is closed.

### 3. Make conflicts and recovery first-class

- [x] Provide a stable conflict record format with local value, remote value, operation IDs, timestamps, and resolution reason (`client.conflicts` / `ConflictQueueManager`).
- [x] Add explicit APIs for inspect, retry, resolve, discard, and export of failed mutations (`getOutboxRecords`, `retryFailedMutations`, `deleteOutboxRecords`, `client.conflicts.resolveConflict`).
- [x] Make recovery and replay behavior visible through diagnostics rather than only logs (`client.getDiagnostics()`).
- [x] Verify that all built-in adapters handle repeated operation IDs safely.

Acceptance criteria:

- A user can diagnose and repair a failed mutation without editing SQLite manually.
- Conflict and recovery behavior is documented for every built-in remote adapter.

## P0 security and privacy

### 4. Create a threat model and security boundary document

- [x] Identify trust boundaries for local SQLite, sync servers, OAuth providers, storage providers, email providers, payment providers, and backup destinations (`docs/security-boundaries.md`).
- [x] Document what AES-256-GCM protects and does not protect.
- [x] Document key generation, storage, rotation, recovery, and loss scenarios.
- [x] Define whether local auth is suitable for single-device use, multi-device use, or server-backed identity.
- [x] Document sensitive data handling, logging rules, and redaction guarantees.

### 5. Run an independent security review

- [ ] Review OAuth state, PKCE, redirect validation, token refresh, and token storage.
- [ ] Review password hashing, lockout, reset-token lifecycle, and account enumeration behavior.
- [ ] Review backup encryption, field encryption, nonce handling, and key reuse prevention.
- [ ] Review server endpoints for authentication, authorization, tenant/scope isolation, replay, SSRF, and request size limits.
- [ ] Review email, storage, and payment adapters for credential leakage and unsafe URL handling.
- [x] Add dependency, secret, license, and supply-chain scans to CI (`npm audit` + standalone `npm run test:security` in `.github/workflows/ci.yml`).

Acceptance criteria:

- Audit findings have owners and remediation status.
- A `SECURITY.md` file defines supported versions and private vulnerability reporting.
- Security-sensitive tests run independently of the normal unit suite.

## P0 operability

### 6. Build a production diagnostics model

- [x] Add a structured sync health snapshot containing connection state, last successful push/pull, oldest outbox item, retry state, checkpoint, conflict count, and error category (`client.getDiagnostics()`).
- [x] Add structured events for enqueue, push, acknowledgement, pull, apply, retry, conflict, recovery, and discard.
- [x] Ensure secrets, tokens, payloads, and encryption keys are never emitted by default.
- [ ] Add hooks for metrics and tracing, with an OpenTelemetry integration or documented bridge.
- [x] Add a support bundle export that contains diagnostics without user data by default (`client.getDiagnostics()`).

Acceptance criteria:

- A support engineer can identify why a client is stuck using public APIs and one diagnostic snapshot.
- Retry and outbox age metrics can be exported without adopting a specific observability vendor.
- Devtools and headless environments expose equivalent core diagnostics.

### 7. Add repair and maintenance workflows

- [ ] Add safe commands or APIs for retrying, pausing, pruning, compacting, rebuilding indexes, and validating checkpoints.
- [ ] Require explicit confirmation for destructive discard operations.
- [x] Provide dry-run output for cleanup and migration operations (`shapes.pruneTable(..., { dryRun: true })` / `pruneAll(..., { dryRun: true })`).
- [ ] Record audit entries for repair operations where the feature is enabled.

## P1 compatibility and API quality

### 8. Publish a support matrix

- [x] Define supported Node, browser, Expo, React Native, React, Vue, Svelte, Solid, SQLite, and adapter versions (`docs/support-matrix.md`).
- [ ] Test the matrix in CI or clearly label combinations as community-supported.
- [ ] Test optional peer dependencies independently so unused providers remain optional.
- [ ] Verify browser bundling, React Native bundling, SSR imports, and tree-shaking for every public subpath.
- [ ] Decide whether Node 24 is a hard requirement; if not, test and support the oldest practical LTS version.

Acceptance criteria:

- The support matrix is published and matches CI.
- Unsupported combinations fail with useful diagnostics.
- Every exported subpath has a clean-import test.

### 9. Strengthen schema-first typing

- [ ] Provide an official schema definition path that generates row, insert, update, relation, and query types.
- [ ] Validate table names, columns, relations, and migration order at build time where possible.
- [ ] Make unsafe dynamic SQL and untyped escape hatches visibly explicit.
- [ ] Add typed examples for every major framework binding.

### 10. Establish API and migration discipline

- [x] Publish semantic-versioning rules and a deprecation timeline (`docs/support-matrix.md`).
- [ ] Add migration guides and codemods for breaking changes where practical.
- [ ] Test upgrade paths from each supported major version with representative databases.
- [ ] Generate API reference documentation from the public TypeScript declarations.
- [ ] Add a changelog rule requiring behavioral, migration, and compatibility notes.

## P1 release engineering

### 11. Prove the published package

- [x] Pack the package in a clean CI environment with a fresh npm cache (`.github/workflows/ci.yml` → `npm run test:package`).
- [x] Install the generated tarball into a temporary consumer project.
- [x] Import every export listed in `package.json` (40 entry points verified).
- [x] Verify declarations, optional peer dependencies, CLI behavior, and browser/Node entry points.
- [x] Check that no source files, secrets, test fixtures, or unintended build artifacts are included (`npm run lint:package`).
- [x] Record bundle size and install-size budgets (`scripts/package-smoke.mjs`).
- [x] Make the package smoke test run on Windows, macOS, and Linux.

Acceptance criteria:

- `prepublishOnly` passes from a clean checkout.
- The tarball consumer test passes without access to the repository source tree.
- Package validation failures identify the exact export or file that failed.

### 12. Improve test quality signals

- [ ] Publish coverage results and explain exclusions.
- [ ] Raise branch coverage around sync state machines, auth, encryption, and server authorization.
- [ ] Separate unit, integration, stress, adapter, and end-to-end test jobs.
- [ ] Add mutation testing for critical sync and security modules.
- [ ] Track flaky tests and enforce a zero-flake policy for release gates.

## P1 documentation and developer experience

- [ ] Create one canonical getting-started path for Expo, Web, Node, and self-hosted deployments.
- [ ] Add decision trees for local adapters, remote adapters, conflict policies, encryption, and backups.
- [ ] Add production recipes for auth, scope isolation, migrations, observability, and disaster recovery.
- [x] Add failure-oriented examples: offline restart, duplicate delivery, conflict repair, backup restore, and schema upgrade (`docs/production-recipes.md`).
- [x] Publish explicit limitations and “do not use this for” guidance (`docs/production-recipes.md`).
- [ ] Fix README and documentation encoding issues and verify rendered pages in CI.
- [ ] Add copy-paste examples that are type-checked during CI.

## P2 independent validation and performance

- [ ] Publish benchmark methodology, hardware, dataset shape, warm/cold state, and variance.
- [ ] Add neutral benchmark scenarios against relevant alternatives without implying unsupported equivalence.
- [ ] Measure real devices, battery impact, memory growth, large databases, and long offline periods.
- [ ] Publish raw benchmark output and scripts for independent reproduction.
- [ ] Recruit external adopters to validate migrations, adapter behavior, and recovery workflows.
- [ ] Publish anonymized production-scale results and lessons learned.

## Suggested execution order

1. Define sync invariants and security boundaries.
2. Build deterministic failure, property, and multi-device tests.
3. Add diagnostics, conflict repair, and support bundles.
4. Complete security review and remediate findings.
5. Establish compatibility, package, and migration gates.
6. Finish documentation and independent validation.

## Review questions

- Which guarantees are we willing to promise publicly?
- What is the supported production matrix for the next release?
- Which data-loss scenario is currently hardest to reproduce or diagnose?
- Which security boundary needs independent review first?
- Can a user recover from a stuck outbox without opening the database?
- Can a clean consumer install use every documented entry point?
- What evidence would convince an experienced maintainer to trust this package with offline writes?
