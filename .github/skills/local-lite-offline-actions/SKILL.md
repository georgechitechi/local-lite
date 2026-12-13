---
name: local-lite-offline-actions
description: Queue offline actions, schedule background jobs, store key-value preferences, and track sync telemetry in local-lite. Use when using client.actions, client.scheduler, client.kvStore, client.getMetrics(), or handling offline mutation retries.
---

# local-lite Offline Actions, KV Store & Scheduler

Guide for executing queued actions, running background jobs, persisting key-value pairs, and inspecting sync telemetry with `local-lite`.

---

## 1. Action Manager & Outbox (`client.actions`)

The Action Manager handles complex business logic mutations that must be queued offline and executed reliably when connectivity is restored:

### Type-Safe Action Contracts (`defineAction`)
Validate payloads before writing to SQLite using runtime schema validators (custom predicates or Zod/TypeBox schemas):

```typescript
// Define action with runtime schema validation
client.actions.defineAction({
  name: 'PROCESS_PAYMENT',
  schema: (payload: any) => {
    if (!payload.amount || payload.amount <= 0) throw new Error('Positive amount required');
    if (!payload.currency) throw new Error('Currency required');
    return payload;
  },
  handler: async (action) => {
    const res = await fetch('/api/process-payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(action.payload),
    });
    if (!res.ok) throw new Error(`Payment request failed: ${res.status}`);
    return await res.json();
  },
});
```

### Rate Limiting & Concurrency Control
Configure worker concurrency and token-bucket rate limiting to avoid tripping downstream API rate limits:

```typescript
const client = await createSyncClient({
  database,
  localOnly: true,
  actions: { concurrency: 3, rateLimit: { max: 10, windowMs: 1000 } },
});
```

The local idempotency key deduplicates stored actions, but a crash after a
side effect and before completion is recorded can retry the handler. Enforce
idempotency at the receiving service for payments and other side effects.

### Inbuilt Offline Email Queue (`client.actions.sendEmail`)
Enqueue transactional emails locally without waiting for the network:

```typescript
const emailAction = await client.actions.sendEmail({
  to: 'user@example.com',
  subject: 'Order #{{orderId}} Confirmed',
  html: '<h2>Thanks {{name}}!</h2>',
  templateData: { name: 'Alice', orderId: 1042 },
  idempotencyKey: 'order_1042',
  attachments: [
    { filename: 'receipt.pdf', url: 'file:///data/user/0/receipt.pdf' }
  ],
  react: <ReceiptEmail orderId={1042} />, // Optional React Email JSX rendering
});
```

### Unified Email Providers (`local-lite/email`)
Dispatch via Nodemailer SMTP, HTTP APIs (Resend, SendGrid, Postmark), or In-Memory Dev Mode:

```typescript
import { createEmailHandler, DevMailbox } from 'local-lite/email';

// 1. In-Memory Dev Mode (no external credentials needed in development)
client.actions.registerEmailHandler(
  createEmailHandler({ provider: 'preview' })
);
console.log('Dev Mailbox:', DevMailbox.getInbox());

// 2. Nodemailer SMTP
import { createNodemailerHandler } from 'local-lite/server';
client.actions.registerEmailHandler(
  createNodemailerHandler({
    transport: { host: 'smtp.mailgun.org', port: 587, auth: { user: '...', pass: '...' } },
    defaultFrom: '"Support" <support@myapp.com>',
  })
);

// 3. HTTP Provider (Resend, SendGrid, Postmark)
client.actions.registerEmailHandler(
  createEmailHandler({
    provider: 'resend',
    apiKey: process.env.RESEND_API_KEY, // server runtime only
    defaultFrom: 'onboarding@resend.dev',
  })
);
```

---

## 2. Key-Value Store & Secret Preferences (`client.kvStore`)

`client.kvStore` provides lightweight key-value storage directly within SQLite with optional TTL expiration and AES-256-GCM encryption.

### Basic KV Store Usage
```typescript
// Store with optional TTL (expires in 24 hours)
await client.kvStore.set('last_viewed_tab', 'dashboard', { ttlMs: 24 * 60 * 60 * 1000 });

// Read value (returns undefined if expired or missing)
const tab = await client.kvStore.get('last_viewed_tab');

// Delete value
await client.kvStore.delete('last_viewed_tab');
```

### Encrypted Secrets (AES-256-GCM)
Encrypt client-side values with a user-supplied passphrase. Keep provider-wide
API keys on a trusted server, not in application bundles.

```typescript
// Encrypt and persist
await client.kvStore.setSecret('private_note', 'private value', { passphrase: userPassphrase });

// Decrypt
const note = await client.kvStore.getSecret('private_note', userPassphrase);
```

---

## 3. Background Job Scheduler (`client.scheduler`)

Schedule recurring cron-style or interval jobs that run within your application:

```typescript
// Register a recurring maintenance task
await client.scheduler.register({
  id: 'CLEANUP_OLD_LOGS',
  schedule: { intervalMs: 60 * 60 * 1000 },
  handler: async () => {
    const oneWeekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    await client.db.execute('DELETE FROM activity_logs WHERE created_at < ?;', [oneWeekAgo]);
    console.log('Old activity logs purged.');
  },
});

// Start scheduler execution
client.scheduler.start();
```

Jobs run only while the app and scheduler are running; re-register handlers after
restart. Cron-like expressions are reduced to intervals, not full calendar cron.

---

## 4. Sync Telemetry & Health Metrics (`client.getMetrics()`)

Monitor the health of your local-first sync pipeline in real time:

```typescript
const metrics = await client.getMetrics();

console.log('Outbox Queue Size:', metrics.outboxPendingCount);
console.log('Pushed Operations:', metrics.totalPushedOperations);
console.log('Failed Outbox Records:', metrics.outboxFailedCount);
console.log('Last Push Duration:', metrics.lastPushDurationMs, 'ms');
console.log('Last Push Timestamp:', metrics.lastPushTimestamp);
```

