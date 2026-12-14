---
title: Auth, API Keys & Custom Routes
description: Authentication resolution order, user accounts, Google/GitHub OAuth token exchange, scoped API keys, and custom sync-aware HTTP routes.
---

# Auth, API Keys & Custom Routes

## Authentication Resolution Order

On every protected request, `resolveAuth()` checks credentials in this exact order:

1. **Master Server API Key (`SERVER_API_KEY`)** — Constant-time match via `Authorization: Bearer <key>` or `x-sync-secret`. Resolves `{ isAdmin: true }`.
2. **Scoped API Keys (`keys` CLI / Dashboard)** — Verifies database-backed keys (and enforces `projectId === settings.appName` when scoped). Resolves `{ isAdmin, userId }`.
3. **User Bearer Token (`APP_SECRET`)** — Verifies signed user tokens issued by `/auth/signin` / `/auth/signup`. Resolves `{ isAdmin: false, userId }`.
4. **OAuth Access Token** — Verifies Google/GitHub OAuth tokens via `verifyOAuthToken()` (cached for 5 minutes with deterministic `resolveUnifiedUserId`). Resolves `{ isAdmin: false, userId }`.
5. **Admin Dashboard Session Cookie** — Used when no bearer token is sent (browser admin UI). Resolves `{ isAdmin: true, userId }`.

## Built-In User Auth & OAuth

Set `APP_SECRET` in `.env` to enable user account endpoints (protected by built-in IP rate limiting):

- `POST /auth/signup` — Create a user account (`PBKDF2-SHA256`) and receive a signed token
- `POST /auth/signin` — Sign in with email/password (includes failed-attempt lockout)
- `POST /auth/refresh` — Rotate/refresh an active bearer token
- `POST /auth/forgot-password` — Generate a 6-digit OTP reset code (sent via SMTP when configured)
- `POST /auth/reset-password` — Verify OTP and update password

### Server-Side OAuth Code Exchange

Keep OAuth client secrets off mobile/web clients by proxying code exchanges through `local-lite-server`:

- **`POST /auth/google-token`** — Requires `GOOGLE_CLIENT_SECRET`. Accepts JSON or form-encoded `authorization_code` and `refresh_token` grants.
- **`POST /auth/github-token`** — Requires `GITHUB_CLIENT_SECRET`. Exchanges GitHub OAuth authorization codes.

## Managing Scoped API Keys

Create, list, and revoke scoped API keys from either the Admin Dashboard (`/keys`) or the CLI:

```bash
# List all active & revoked API keys
npx local-lite-server keys list

# Create a new admin or user-scoped key
npx local-lite-server keys create mobile-ci --role admin
npx local-lite-server keys create partner-read --role user

# Revoke a key by ID
npx local-lite-server keys revoke <key-id>
```

## Custom HTTP Routes (`src/routes.ts`)

Add custom REST endpoints, webhooks, or public portals alongside sync routes by exporting a `CustomRoutesFactory` from `src/routes.ts` (or `ROUTES_PATH`):

```ts
// src/routes.ts
import type { CustomRoutesFactory } from 'local-lite-server';

const routes: CustomRoutesFactory = (ctx) => ({
  '/api/public/ping': {
    GET: async () => Response.json({ ok: true, app: ctx.settings.appName }),
  },

  '/api/webhooks/order': {
    POST: async ({ request }) => {
      const auth = await ctx.resolveAuth(request);
      if (!auth?.isAdmin) {
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
      }

      const body = await request.json();
      // Writes directly to SQL, appends _server_changes, and broadcasts live sync events
      await ctx.syncWrite('orders', body.id, {
        status: 'paid',
        updated_at: Date.now(),
      });

      await ctx.sendMail({
        to: body.email,
        subject: 'Order Received',
        html: `<p>Order ${body.id} confirmed.</p>`,
      });

      return Response.json({ ok: true });
    },
  },
});

export default routes;
```

### `CustomRoutesContext` Properties

| Property | Description |
| --- | --- |
| `ctx.db` | Active `SqlExecutor` (`query`, `execute`, `withTransaction`) |
| `ctx.settings` | Loaded `ServerSettings` |
| `ctx.schema` | Normalized `SchemaDictionary` |
| `ctx.broker` | Live `SyncEventBroker` |
| `ctx.resolveAuth(request, allowQuery?)` | Runs the server's full auth resolution pipeline |
| `ctx.sendMail(msg)` | Dispatches email using the configured SMTP transport |
| `ctx.syncWrite(table, rowId, data)` | Upserts a row into SQL, logs `_server_changes`, and notifies connected clients |
| `ctx.syncDelete(table, rowId)` | Soft-deletes a row, logs `_server_changes`, and notifies connected clients |
