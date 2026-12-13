# HTTP, SSE & WebSocket API

The Node HTTP server limits request bodies to 6,000,000 bytes. `/health` is
public; sync and command endpoints require an API key or user bearer token.
Dashboard APIs require an admin API key or console session.

## Health and authentication

- `GET /health` checks the database and returns `{ "ok": true, "timestamp": "..." }`.
- `POST /auth/signup`, `/auth/signin`, `/auth/refresh`,
  `/auth/forgot-password`, and `/auth/reset-password` provide user accounts
  when `APP_SECRET` is configured. Password reset delivery requires SMTP.
- `POST /auth/google-token` and `/auth/github-token` exchange OAuth codes.
- `GET` or `POST /login` handles console login and bootstrap; `POST /logout`
  clears the console session.

## Sync and lenses

- `GET /sync?tables=notes&since=0&limit=500` pulls table deltas.
- `POST /sync` pushes an `operations` array (up to 1,000 operations).
- `GET /sync/events?scopeId=<scope>` subscribes to sync notifications.
  EventSource clients may pass an authentication token as `?token=...`.
  The scope is a caller-selected filter, not an authorization check; do not
  expose sensitive notifications without independently restricting access.
- `GET /sync/lens/:name?args=...&since=...` pulls a lens delta.
- `GET /sync/lens/:name/events?args=...&since=...` streams lens deltas.
- `GET /sync/snapshot/:name?args=...` streams a snapshot as NDJSON; pass
  `format=json` for a JSON response.

## Commands

`GET /cmd` lists commands. Invoke a command with:

```http
POST /cmd/notes/create
Authorization: Bearer <token>
Content-Type: application/json
Idempotency-Key: <unique-key-for-this-attempt>

{"args":{"title":"Hello"}}
```

An optional idempotency key reuses successful results in the current server
process, keyed by command name and key. It is not scoped by user or arguments,
persists neither across restarts nor across instances, and does not prevent
concurrent duplicates. Reuse a key when retrying the same operation and use a
new key for a distinct operation; enforce durable idempotency separately when
required.

## Dashboard APIs

The dashboard is served at `/`; its administrative endpoints include
`/stats.json`, `/api/schema`, `/api/rows`, `/api/auth`, `/api/keys`,
`/api/changes`, `/api/outbox`, `/api/crons`, `/api/env`, `/api/storage`,
and `/api/backups`. See `/api/endpoints` for registered commands and lenses.
Dashboard file operations use `/api/storage/upload` and `/api/storage/file`.

`POST /api/backups/import` and `POST /sync/backups/import` accept a JSON backup
with a `tables` object. Add `?preview=1` to validate without writing. The
dashboard endpoint can also restore a saved archive using `?file=<filename>`.
Imports require admin credentials and can be disabled with
`enableBackupImport: false` in dashboard configuration.

## WebSocket and projects

`WS /ws` supports lens subscriptions, command calls, and ephemeral presence.
When multi-project hosting is configured, requests can be routed using
`/p/<slug>/...` or the `X-Project` header. The host exposes `/api/projects`.
