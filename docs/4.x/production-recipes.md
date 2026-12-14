---
title: Production Recipes
description: Diagnostic snapshots, manual conflict resolution, safe dry-run pruning, encrypted recovery, and explicit limitations.
---

# Production Recipes & Explicit Limitations

## Failure-Oriented Recipes

### 1. Diagnosing a Stuck Client Without Opening SQLite
```ts
const snapshot = await client.getDiagnostics();
// Safe to attach to support tickets: contains zero row payloads or secrets.
console.log(JSON.stringify(snapshot, null, 2));

if (snapshot.outbox.failed > 0) {
  await client.retryFailedMutations();
}
```

### 2. Manual Conflict Inspection & Repair
```ts
const client = new LocalFirstClient({
  local,
  remote,
  tables: ['invoices'],
  conflictResolver: 'manual',
});

const pending = await client.conflicts.listConflicts({ status: 'PENDING' });
for (const conflict of pending) {
  await client.conflicts.resolveConflict(client, conflict.id, {
    merged: { ...conflict.remotePayload, ...conflict.localPayload },
  });
}
```

### 3. Safe Dry-Run Before Local Shape Pruning
```ts
const preview = await client.shapes.pruneAll(client, { dryRun: true });
// [{ table: 'audit_logs', evictedCount: 1420, dryRun: true }]
await client.shapes.pruneAll(client); // Local-only eviction; never deletes from server
```

### 4. Encrypted Backup & Disaster Recovery
```ts
const backupId = await client.backup(cloudStorage, {
  passphrase: userRecoveryPassphrase,
});

// On a new device:
await client.restore(cloudStorage, backupId, {
  passphrase: userRecoveryPassphrase,
});
```

---

## Explicit Limitations ("Do Not Use `local-lite` For...")

- **Strongly consistent distributed transactions across devices:** Local writes commit immediately offline and sync asynchronously (eventual consistency). Do not rely on `local-lite` for cross-device ACID inventory locks without a server-side check.
- **Multi-GB binary blobs inside SQLite:** Store large media via `client.storage` (blob/file drivers) rather than base64 strings in SQLite columns.
- **Querying encrypted columns with SQL `WHERE` / `ORDER BY`:** AES-256-GCM ciphertext is randomized per write (`FieldEncryptor`); keep indexed filter columns unencrypted or use SQLCipher (`sqlCipherKey`) for full-database encryption.
- **Untrusted client-side authorization:** Always enforce tenant/user authorization in your server `authHandler` and `onBeforePush` hooks.
