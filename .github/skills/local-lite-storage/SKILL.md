---
name: local-lite-storage
description: Manage binary files, images, and attachments with BlobStorageManager, local file drivers, and cloud uploaders in local-lite.
---

# local-lite Blob & File Storage

`client.storage` stores blob metadata in SQLite and binary content through a `FileDriver`. Configure a driver and, when needed, a `RemoteStorageUploader` for cloud uploads.

## Configuration

```typescript
import { LocalFirstClient } from 'local-lite';
import { ExpoFileDriver } from 'local-lite/storage';
import { File, Directory, Paths } from 'expo-file-system';

const client = new LocalFirstClient({
  local: db,
  remote,
  storage: {
    driver: new ExpoFileDriver({ File, Directory, Paths }),
    bucket: 'user-attachments',
  },
});
await client.initialize();
```

Use `NodeFileDriver` for Node.js filesystem storage, `ExpoFileDriver` for Expo SDK 58+, or `MemoryFileDriver` for tests and ephemeral web usage.

## Saving and reading files

```typescript
const blob = await client.storage.save(
  'avatars/user-123.jpg',
  fileBytes,
  { name: 'user-123.jpg', mimeType: 'image/jpeg' },
);

const result = await client.storage.get('avatars/user-123.jpg');
const uri = await client.storage.getLocalUri('avatars/user-123.jpg');
await client.storage.delete('avatars/user-123.jpg');
```

`save` accepts a `Uint8Array` or string and returns a `BlobRecord` containing status, size, checksum, and local/remote paths. `saveFromUri` is available for direct Expo picker imports.

## Cloud uploaders

Use provider-specific factories when configuring storage explicitly:

```typescript
import { createSupabaseStorageUploader } from 'local-lite/storage';

const uploader = createSupabaseStorageUploader(supabaseClient, {
  bucket: 'user-attachments',
});
client.storage.setUploader(uploader);
```

The equivalent factories are `createFirebaseStorageUploader`, `createConvexStorageUploader`, and `createSelfHostedStorage`. The generic `createStorageUploader` factory is also available when the provider is selected dynamically.

There is no storage-specific React hook. Use `client.storage` from a component and manage loading/error state with ordinary React state or effects.
