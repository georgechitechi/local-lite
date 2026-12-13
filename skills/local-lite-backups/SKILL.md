---
name: local-lite-backups
description: Implement cloud backups, AES-256-GCM database encryption, and restore operations in local-lite. Use when configuring OneDrive or Google Drive backups, encrypted SQLite backups with passphrases, or useCloudBackup.
---

# local-lite Backups & Encryption

Comprehensive guide for creating, encrypting, and restoring SQLite database backups to Microsoft OneDrive and Google Drive.

---

## 1. Cloud Backup Providers

`local-lite/backups` provides dedicated clients for user-owned cloud drives. OneDrive uses `approot:/backups/`; Google Drive uses a `backups` folder in the ordinary Drive space with the `drive.file` scope, not `appDataFolder`.

### Supported Providers
* **Microsoft OneDrive**: `OneDriveBackupClient` (uses Microsoft Graph API).
* **Google Drive**: `GoogleDriveBackupClient` (uses Google Drive v3 REST API).

---

## 2. Setting Up Cloud Backups

### OneDrive Backup Setup
```typescript
import { OneDriveBackupClient } from 'local-lite/backups';
import { MicrosoftAuthClient } from 'local-lite/auth';
import * as WebBrowser from 'expo-web-browser';

// 1. Create or reuse your Microsoft Auth Client
const authClient = new MicrosoftAuthClient({
  clientId: process.env.EXPO_PUBLIC_MS_CLIENT_ID!,
  redirectUri: 'myapp://auth',
  scopes: ['openid', 'profile', 'Files.ReadWrite.AppFolder'],
  authorize: async ({ authorizationUrl, redirectUri }) => {
    const result = await WebBrowser.openAuthSessionAsync(authorizationUrl, redirectUri);
    if (result.type !== 'success') return null;
    const url = new URL(result.url);
    return { code: url.searchParams.get('code') ?? '', state: url.searchParams.get('state') ?? '' };
  },
});

// 2. Instantiate OneDriveBackupClient
export const oneDriveClient = new OneDriveBackupClient({
  authClient,
});
```

### Google Drive Backup Setup
```typescript
import { GoogleDriveBackupClient } from 'local-lite/backups';
import * as WebBrowser from 'expo-web-browser';

export const googleDriveClient = new GoogleDriveBackupClient({
  clientId: process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID!,
  redirectUri: 'myapp://auth',
  authorize: async ({ authorizationUrl, redirectUri }) => {
    const result = await WebBrowser.openAuthSessionAsync(authorizationUrl, redirectUri);
    if (result.type !== 'success') return null;
    const url = new URL(result.url);
    return { code: url.searchParams.get('code') ?? '', state: url.searchParams.get('state') ?? '' };
  },
});
```

For persistent sessions, supply a secure token store. Google Drive requests the
`https://www.googleapis.com/auth/drive.file` scope.

---

## 3. Creating & Restoring Backups

### Manual Backup Operation
```typescript
import { getSyncClient } from './sync.config';

const client = await getSyncClient();
// The client or its database adapter must implement exportDatabase() and importDatabase().
await oneDriveClient.connect();

// Upload current database snapshot to cloud
const fileName = await oneDriveClient.backup(client, {
  fileName: `backup-${Date.now()}.db`,
});
console.log('Uploaded backup:', fileName);

// List available cloud backups
const files = await oneDriveClient.list();

// Restore from a specific backup file
if (files.length > 0) await oneDriveClient.restore(client, files[0].name);
```

Google Drive restores require the file `id` returned by `list()`, not its name.
Use a database adapter implementing both methods; these operations are not
available on every SQLite adapter.

---

## 4. End-to-End Database Encryption (AES-256-GCM)

For maximum privacy, encrypt the SQLite database snapshot with an end-user passphrase before it leaves the device:

```typescript
// 1. Encrypted Backup
const encryptedName = await oneDriveClient.backup(client, {
  fileName: `encrypted-backup-${Date.now()}.db`,
  passphrase: 'UserSecretPassphrase123!',
  // Uses PBKDF2 key derivation and AES-256-GCM authenticated encryption
});

// 2. Encrypted Restore
const encryptedFile = (await oneDriveClient.list()).find((file) => file.name === encryptedName);
if (encryptedFile) {
  await oneDriveClient.restore(client, encryptedFile.name, {
    passphrase: 'UserSecretPassphrase123!',
  });
}
```

If the passphrase is incorrect or the backup payload has been tampered with, AES-256-GCM authentication fails immediately and protects the local database from corruption.

---

## 5. React Integration (`useCloudBackup`)

Use the `useCloudBackup` hook for reactive backup management:

```tsx
import React from 'react';
import { View, Text, Button, ActivityIndicator } from 'react-native';
import { useCloudBackup } from 'local-lite/react';
import type { LocalFirstClient } from 'local-lite';
import { oneDriveClient } from './backup.config';
import { getSyncClient } from './sync.config';

export function BackupScreen() {
  const [client, setClient] = React.useState<LocalFirstClient | undefined>(undefined);
  React.useEffect(() => { getSyncClient().then(setClient); }, []);

  const {
    isConnected,
    backups,
    isBackingUp,
    isRestoring,
    backup,
    restore,
    refreshBackups,
    connect,
  } = useCloudBackup(oneDriveClient, client);

  if (!client) return <ActivityIndicator />;

  if (!isConnected) {
    return <Button title="Connect to OneDrive" onPress={() => connect()} />;
  }

  return (
    <View>
      <Text>Cloud Backups ({backups.length} available)</Text>

      <Button
        title="Create Encrypted Backup"
        onPress={() => backup({ passphrase: 'MySecretPassphrase!' })}
        disabled={isBackingUp || isRestoring}
      />

      {backups.map((file) => (
        <View key={file.id}>
          <Text>{file.name}</Text>
          <Button
            title="Restore"
            onPress={() => restore(file.name, { passphrase: 'MySecretPassphrase!' })}
          />
        </View>
      ))}
    </View>
  );
}
```

