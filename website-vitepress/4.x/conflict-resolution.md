---
title: Conflict Resolution
description: Resolve concurrent offline edits with 3-way field merge, Last-Write-Wins with clock healing, or manual conflict queues.
---

# Conflict Resolution

When multiple offline clients modify the same record concurrently, `local-lite` resolves conflicts deterministically during the pull phase.

::: tip LWW Clock-Drift Convergence Healing
In `local-lite` v4, when `SQLiteServerSyncStorage` or `MemoryServerSyncStorage` rejects a stale/slow-clock client write via Last-Write-Wins, it re-emits the winning server record with a fresh cursor so the losing client heals on its next pull instead of diverging.
:::

---

## 1. Built-in Strategies

Specify your strategy directly in `defineSyncConfig`:

```typescript
export const config = defineSyncConfig({
  conflictResolver: 'field-merge', // 'last-write-wins' | 'server-wins' | 'client-wins' | 'field-merge' | 'manual'
});
```

### Strategy Matrix

| Strategy | Behavior | Best For |
| --- | --- | --- |
| **`field-merge`** (Recommended) | 3-way field-level merge combining disjoint edits with per-field rules for overlaps. | Collaborative apps editing different properties of one item |
| **`last-write-wins`** (Default) | Compares mutation timestamps; newer timestamp wins the row. | Standard apps where record-level replacement fits |
| **`server-wins`** | Incoming remote records override uncommitted local edits. | Authoritative server state (inventory, billing) |
| **`client-wins`** | Local edits override incoming remote updates. | Single-user drafts and local preferences |
| **`manual`** | Queues conflicting edits into `client.conflicts` (`ConflictQueueManager`). | Financial or compliance workflows needing human review |

---

## 2. Smart 3-Way Field-Level Conflict Resolver (`createFieldMergeResolver`)

Instead of picking all-local or all-remote, `createFieldMergeResolver` intelligently inspects individual columns:
* **Disjoint edits preserved:** If user A modifies `title` offline and user B modifies `notes` on the server, both changes are preserved in the merged row.
* **Granular field rules:** Apply `max`, `min`, `newer`, `local`, `remote`, or custom functions per table and column.
* **Custom delete handling:** Choose whether deletions win (`delete-wins`) or offline edits take precedence (`update-wins`).

```typescript
import { createFieldMergeResolver } from 'local-lite';
import { defineSyncConfig } from 'local-lite/config';

export const config = defineSyncConfig({
  conflictResolver: createFieldMergeResolver({
    defaultWinner: 'newer', // Default for overlapping fields without explicit rules
    deleteHandling: 'delete-wins',
    fieldRules: {
      notes: {
        // Automatically union tag arrays
        tags: (localTags, remoteTags) =>
          Array.from(new Set([...(localTags ?? []), ...(remoteTags ?? [])])),
        // Highest counter wins
        view_count: 'max',
      },
      '*': {
        updated_at: 'newer',
      },
    },
  }),
});
```

---

## 3. Low-Level Custom Conflict Resolvers

You can also provide a completely custom resolver function:

```typescript
import { defineSyncConfig } from 'local-lite/config';
import { ConflictContext } from 'local-lite';

export const config = defineSyncConfig({
  conflictResolver: (context: ConflictContext) => {
    const { localOutboxRecord, remoteChange, localRow } = context;

    // Return 'apply-remote' | 'keep-local' | { mergePayload: Record<string, any> }
    return 'apply-remote';
  },
});
```

