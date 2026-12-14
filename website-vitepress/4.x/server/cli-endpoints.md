---
title: CLI & Endpoints
description: CLI commands and HTTP, SSE, and WebSocket API endpoints exposed by local-lite-server.
---

# CLI Reference & Server Endpoints

## CLI Commands

| Command | Description |
| --- | --- |
| `init [dir] [--force]` | Scaffold a backend project (`.env`, `src/schema.ts`, `src/rules.ts`, `src/commands/`) |
| `start` | Start the HTTP, SSE, and WebSocket server |
| `migrate` | Apply core + `schema.ts` migrations (advisory-locked) |
| `migrate status` | Show core migration status and pending schema changes |
| `migrate diff` | Print SQL statements for pending schema changes |
| `codegen [--out file]` | Generate a typed client SDK (commands, lens pulls, snapshots, SSE) |
| `backup [create\|list\|restore <file>]` | Create, list, or atomically merge sync-aware JSON backups |
| `--version` / `-v` | Print installed `local-lite-server` version |

## HTTP & WebSocket Endpoints

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | Database connectivity check |
| `POST /auth/*` | Signup, signin, token refresh, OTP password reset, Google/GitHub OAuth |
| `GET` / `POST /sync` | Table-level delta sync |
| `GET /sync/events?scopeId=<scope>` | Real-time change SSE stream |
| `GET /sync/lens/:name` & `/events` | Scoped Sync Lens delta pull and SSE |
| `GET /sync/snapshot/:name` | Consistent NDJSON (or `?format=json`) lens snapshot |
| `POST /sync/backups/import` | Admin-only transactional JSON backup preview (`?preview=1`) and merge import |
| `GET /cmd`, `POST /cmd/:module/:name` | Discover and execute transactional domain commands |
| `POST /email` | Authenticated email relay (requires SMTP config, bearer auth, and `X-App-Secret`) |
| `WS /ws` | Multiplexed WebSocket (`subscribeLens`, `call`, `presence.join` / `presence.broadcast`, `ping`) |
