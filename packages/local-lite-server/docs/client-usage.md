# Client Usage & Authentication

## 1. Local-First Sync (`local-lite/self-hosted`)

Point `SelfHostedRemoteAdapter` at your server's `/sync` endpoint:

```ts
import { LocalFirstClient } from 'local-lite/core';
import { SelfHostedRemoteAdapter } from 'local-lite/self-hosted';

const remote = new SelfHostedRemoteAdapter({
  url: 'https://api.yourdomain.com/sync',
  token: userJwtOrApiKey,
  tables: ['notes'],
  pollIntervalMs: 5000,
});

const client = new LocalFirstClient({
  local: mySqliteAdapter,
  remote,
});

await client.initialize();
// Sync starts automatically by default; use client.startSync() if autoStart is false.
```

### Realtime Sync Events (SSE)

Listen for change notifications on `/sync/events` with a non-empty `scopeId`:

```ts
const es = new EventSource(
  `https://api.yourdomain.com/sync/events?token=${encodeURIComponent(token)}&scopeId=${encodeURIComponent(scopeId)}`
);
es.onmessage = () => {
  void client.syncWorker.pullRemoteChanges().catch(console.error);
};
// Call es.close() when the listener is no longer needed.
```

The scope is a caller-selected filter, not an authorization check. Restrict
access independently if notification metadata is sensitive. Query-string tokens
can appear in server and proxy logs; protect or redact those logs.

## 2. User Accounts (`/auth/*`)

Set `APP_SECRET` in `.env` to enable user accounts (rate-limited to 20 requests/min per IP):

- **Sign Up:**
  ```http
  POST /auth/signup
  Content-Type: application/json

  { "mode": "signup", "email": "user@example.com", "password": "strongpassword", "displayName": "Alex" }
  ```
  Returns `{ token, user }`.
- **Sign In:**
  ```http
  POST /auth/signin
  Content-Type: application/json

  { "mode": "signin", "email": "user@example.com", "password": "strongpassword" }
  ```
- **Refresh Token:** `POST /auth/refresh` with `Authorization: Bearer <token>`
- **Password Reset (6-digit Email OTP, requires `SMTP_*`):**
  1. `POST /auth/forgot-password` with `{ "email": "user@example.com" }`
  2. `POST /auth/reset-password` with `{ "email": "user@example.com", "otp": "123456", "newPassword": "newpassword" }`

## 3. Typed Client SDK (`codegen`)

Generate a zero-dependency TypeScript client from your schema, commands, and lenses:

```bash
npx local-lite-server codegen --out ../my-frontend/src/api.ts
```

Then import and use `createClient`:

```ts
import { createClient, type NotesRow } from './api';

const api = createClient({
  url: 'https://api.yourdomain.com',
  getToken: () => localStorage.getItem('token'),
});

// Commands are generated for commands present in src/commands/.
const response = await api.runCommand<NotesRow[]>('notes/list', {});
const notes = response.result;

// Subscribe to a lens defined in src/lenses.ts.
const unsubscribe = api.subscribeLens('notes', {}, (deltas) => {
  console.log('Notes updated:', deltas);
});
```

Or call `/cmd/:module/:name` directly with `fetch`:

```ts
const res = await fetch('https://api.yourdomain.com/cmd/notes/create', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  },
  body: JSON.stringify({ args: { title: 'My Note', pinned: true } }),
});
const { result } = await res.json();
```
