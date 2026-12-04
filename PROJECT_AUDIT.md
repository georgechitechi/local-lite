# local-lite engineering audit

Date: 2026-12-04  
Scope: repository source, tests, benchmarks, package metadata, CI, and documentation. The initial audit was read-only; remediation changes are recorded in the working tree.

## Remediation status

The findings in this report have now been addressed in the working tree. The implementation adds regression coverage and currently passes strict TypeScript plus the full test suite (69 files, 412 tests). The original audit text below is retained as the rationale and change record.

## Executive summary

The repository is in good shape mechanically: strict TypeScript passes and the full test suite passes (69 files, 410 tests). The strongest improvement opportunities are concentrated in server-side correctness/security boundaries and in reducing duplicated adapter code. The highest-value fixes are:

1. Make self-hosted sync authentication match its own documented `x-sync-secret` contract.
2. Make password-reset OTP consumption atomic and add reset-request throttling.
3. Enforce last-write-wins and bounded/paginated reads in the PostgreSQL adapter.
4. Validate and cap sync request parameters and payload sizes before handing them to storage.

## Confirmed findings

### High — documented `x-sync-secret` authentication is not implemented

`ServerSyncEndpointOptions.secret` documents `Authorization: Bearer <token>` **or** `x-sync-secret`, but `verifyAuth()` only reads the Authorization header. CORS also omits `x-sync-secret` from `Access-Control-Allow-Headers`.

- Evidence: [src/server/sync.ts:500](src/server/sync.ts:500), [src/server/sync.ts:559](src/server/sync.ts:559), [src/server/sync.ts:562](src/server/sync.ts:562), [src/server/sync.ts:568](src/server/sync.ts:568)
- Impact: clients using the documented header always receive 401; browser clients cannot preflight that header successfully.
- Recommendation: accept `x-sync-secret` as a fallback, include it in CORS, and add a regression test for both GET and POST.

### High — password-reset OTP redemption is raceable

Reset flow reads an unused OTP, verifies it, updates the password, then marks the OTP used in separate operations. Two concurrent requests can both pass the unused check and both reset the account.

- Evidence: [src/server/auth.ts:556](src/server/auth.ts:556), [src/server/auth.ts:582](src/server/auth.ts:582), [src/server/auth.ts:589](src/server/auth.ts:589); storage API split at [src/server/auth.ts:53](src/server/auth.ts:53) and [src/server/auth.ts:71](src/server/auth.ts:71)
- Impact: a one-time credential is not actually single-use under concurrent requests; the final password is nondeterministic.
- Recommendation: add a storage-level atomic `consumeResetOtp(id, expectedAttempts, now)` operation, or perform conditional `UPDATE ... WHERE used_at IS NULL` in a transaction and only continue when exactly one row is claimed.

### High — PostgreSQL adapter does not enforce the advertised last-write-wins contract

`PostgresRemoteAdapter.pushChanges()` blindly updates/deletes rows. It does not compare the incoming operation timestamp against the stored `updated_at` value, unlike the server sync stores.

- Evidence: [src/adapters/remote/postgres.ts:78](src/adapters/remote/postgres.ts:78), [src/adapters/remote/postgres.ts:82](src/adapters/remote/postgres.ts:82), [src/adapters/remote/postgres.ts:106](src/adapters/remote/postgres.ts:106)
- Impact: a delayed offline mutation can overwrite newer remote data, or a stale delete can tombstone a newer row.
- Recommendation: use conditional writes (`WHERE updated_at IS NULL OR updated_at < $incoming`) and report zero-row conditional writes as conflicts/no-ops. Cover stale update and stale delete cases.

### High — PostgreSQL pulls are unbounded and non-paginated

For every configured table, `fetchChanges()` executes `SELECT * ... ORDER BY updated_at ASC` with no `LIMIT`, page token, or `hasMore` result.

- Evidence: [src/adapters/remote/postgres.ts:124](src/adapters/remote/postgres.ts:124), [src/adapters/remote/postgres.ts:153](src/adapters/remote/postgres.ts:153)
- Impact: a large backlog can consume excessive database, network, and client memory and block the sync worker for a long time.
- Recommendation: add a configurable page size, deterministic `(updated_at, primary_key)` cursor, and `hasMore`; keep the cursor stable when multiple rows share a timestamp.

### Medium — sync query parameters accept `NaN`, infinity, negative, and huge values

The sync endpoint converts client-controlled `since` and `limit` with `Number()` and passes the result through without finite/range validation.

- Evidence: [src/server/sync.ts:610](src/server/sync.ts:610), [src/server/sync.ts:611](src/server/sync.ts:611), [src/server/sync.ts:670](src/server/sync.ts:670), [src/server/sync.ts:671](src/server/sync.ts:671)
- Impact: malformed values can produce storage errors, empty pages with `hasMore`, excessive work, or pathological pagination loops. The endpoint also accepts an unbounded JSON body and operation array.
- Recommendation: parse with a shared bounded integer helper; require `since >= 0`, clamp `limit` to a documented maximum, reject invalid values with 400, and cap body bytes/operation count/payload size before parsing or applying.

### Medium — password-reset requests have no abuse throttle or cleanup policy

Every valid-looking forgot-password request can invalidate the previous OTP and create another one; there is no per-email/IP cooldown, attempt budget across requests, or cleanup of expired OTP rows.

- Evidence: [src/server/auth.ts:487](src/server/auth.ts:487), [src/server/auth.ts:504](src/server/auth.ts:504), [src/server/auth.ts:509](src/server/auth.ts:509)
- Impact: email/SMS cost and inbox harassment, plus unbounded growth of the reset-token table over time.
- Recommendation: add a rate-limit storage interface keyed by normalized email and client identity, return the same generic response, and periodically delete expired/used records.

### Medium — storage file serving falls back to arbitrary untracked files

When metadata lookup fails, GET/HEAD resolves the requested path directly under `uploadDir` and serves it as public content. The same fallback exists for delete.

- Evidence: [src/server/storage.ts:461](src/server/storage.ts:461), [src/server/storage.ts:476](src/server/storage.ts:476), [src/server/storage.ts:482](src/server/storage.ts:482)
- Impact: files left on disk without metadata bypass bucket visibility and ownership checks; operationally placed files under the upload root can become public.
- Recommendation: require metadata for serving/deleting by default, retain legacy fallback only behind an explicit compatibility option, and use `realpath`/symlink checks if filesystem fallback remains supported.

### Medium — bucket administration is only authenticated, not authorized

All authenticated users can list all buckets, create buckets, and delete any empty non-default bucket. The endpoint exposes `isAdmin` in its auth context and uses it for file ownership checks, but not for bucket management.

- Evidence: [src/server/storage.ts:17](src/server/storage.ts:17), [src/server/storage.ts:386](src/server/storage.ts:386), [src/server/storage.ts:409](src/server/storage.ts:409), [src/server/storage.ts:427](src/server/storage.ts:427)
- Impact: cross-tenant metadata disclosure and destructive namespace changes if the endpoint is used by multiple users/tenants.
- Recommendation: make bucket-management authorization explicit (admin-only by default, or a configurable policy), and add tenant scoping to metadata operations.

## Code reduction and maintainability opportunities

### Consolidate remote adapter plumbing

Supabase, Convex, Firestore, self-hosted, and PostgreSQL adapters each repeat request dispatch, error normalization, scope resolution, live-subscription bookkeeping, and row/delta mapping. Introduce small internal primitives for:

- abortable request execution and response/error normalization;
- scope resolution and stable cursor handling;
- delta normalization and deleted-row detection;
- common storage-operation result types.

This should reduce drift between adapters—particularly the current difference between server-side LWW implementations and PostgreSQL—and make behavior changes testable once.

### Split oversized orchestration modules

`src/core/client.ts` (~67 KB), `src/core/sync-worker.ts` (~35 KB), `src/auth/local.ts` (~44 KB), and the two devtools components are doing several unrelated jobs. Extracting query execution, mutation/outbox transactions, lifecycle management, and import/export into focused modules would lower review risk without changing the public API.

### Reduce public `any` surface systematically

The source contains approximately 834 occurrences of `any` versus 105 of `unknown`; the largest concentrations are email, action definitions, config, auth/provider bridges, and remote adapters. Keep `unknown` at integration boundaries and add narrow runtime guards/type adapters. This would make the stated “stricter TypeScript types” promise more consistent with the implementation and catch malformed provider responses earlier.

### Add shared server-input helpers

The same unsafe pattern appears in sync, cron, email, and storage handlers: parse JSON, coerce values, and continue. A shared helper for bounded JSON bodies, finite integers, enum validation, and content-length limits would remove repeated code and provide one security policy.

## Documentation/API consistency

- `package.json` declares Node `>=24`, while the README labels the built-in `node:sqlite` adapter as Node 22+. Either support Node 22 in the package contract or clarify that the adapter exists but the package as a whole requires Node 24. Evidence: [package.json:32](package.json:32), [README.md:534](README.md:534).
- The `x-sync-secret` mismatch should be fixed in both implementation and docs/tests so the public contract has one source of truth.
- Production-oriented server docs should explicitly state that `MemoryServerSyncStorage` is process-local and that every endpoint requires an application-level authorization policy, not merely authentication.

## Positive signals

- `npx.cmd tsc --noEmit`: passed.
- `npm.cmd test`: passed — 69 test files, 410 tests.
- CI covers Linux, Windows, and macOS on Node 24 and runs build, lint, isolated tests, coverage, package lint, and package smoke tests.
- The repository has strong feature-level test coverage around sync, conflicts, backups, auth, storage, adapters, migrations, and package entry points.

## Audit limitations

`npm run lint:package` could not complete in this managed Windows environment because npm cache tarball creation failed with `EPERM`. No project files were changed by the audit; the only intended repository change is this report.

## Suggested order of work

1. Fix sync auth header compatibility and add bounded request validation.
2. Make OTP consumption atomic and add reset throttling/cleanup.
3. Correct PostgreSQL LWW writes and add pagination/cursors.
4. Lock down storage metadata fallback and bucket authorization.
5. Extract shared adapter/server primitives, then chip away at the `any` surface with contract tests.
