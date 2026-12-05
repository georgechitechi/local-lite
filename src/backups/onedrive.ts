import type { BackupAccessTokenProvider, BackupStorage } from './operations.js';
import {
  BaseCloudBackupClient,
  type CloudBackupFile,
} from './cloud-storage.js';
import type {
  MicrosoftAuthClient,
  MicrosoftAuthClientOptions,
} from '../auth/microsoft.js';

export const MICROSOFT_GRAPH_DRIVE =
  'https://graph.microsoft.com/v1.0/me/drive';
const BACKUP_FOLDER = 'backups';

export class OneDriveBackupStorage implements BackupStorage {
  constructor(
    private readonly getAccessToken: BackupAccessTokenProvider,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async save(fileName: string, data: Uint8Array): Promise<void> {
    const token = await this.getAccessToken();
    const encodedName = encodeURIComponent(fileName);
    const url = `${MICROSOFT_GRAPH_DRIVE}/special/approot:/${BACKUP_FOLDER}/${encodedName}:/content`;

    const response = await this.fetcher(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
      },
      body: data.slice().buffer,
    });

    if (!response.ok) {
      let detail = '';
      try {
        const body = (await response.json()) as any;
        detail = body?.error?.message || response.statusText;
      } catch {
        detail = response.statusText;
      }
      throw new Error(`OneDrive upload failed (${response.status}): ${detail}`);
    }
  }

  async read(fileIdOrName: string): Promise<Uint8Array> {
    const token = await this.getAccessToken();
    let url = `${MICROSOFT_GRAPH_DRIVE}/items/${encodeURIComponent(fileIdOrName)}/content`;

    // Support reading directly by filename inside approot:/backups/
    if (fileIdOrName.endsWith('.db') && !fileIdOrName.startsWith('item-')) {
      url = `${MICROSOFT_GRAPH_DRIVE}/special/approot:/${BACKUP_FOLDER}/${encodeURIComponent(fileIdOrName)}:/content`;
    }

    const response = await this.fetcher(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      throw new Error(
        `OneDrive download failed (${response.status}): ${response.statusText}`,
      );
    }

    return new Uint8Array(await response.arrayBuffer());
  }

  async delete(fileIdOrName: string): Promise<void> {
    const token = await this.getAccessToken();
    let url = `${MICROSOFT_GRAPH_DRIVE}/items/${encodeURIComponent(fileIdOrName)}`;

    if (fileIdOrName.endsWith('.db') && !fileIdOrName.startsWith('item-')) {
      url = `${MICROSOFT_GRAPH_DRIVE}/special/approot:/${BACKUP_FOLDER}/${encodeURIComponent(fileIdOrName)}`;
    }

    const response = await this.fetcher(url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok && response.status !== 404) {
      throw new Error(
        `OneDrive delete failed (${response.status}): ${response.statusText}`,
      );
    }
  }

  async list(): Promise<CloudBackupFile[]> {
    const token = await this.getAccessToken();
    const url = `${MICROSOFT_GRAPH_DRIVE}/special/approot:/${BACKUP_FOLDER}:/children?$select=id,name,size,lastModifiedDateTime`;

    const response = await this.fetcher(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (response.status === 404) {
      return []; // Folder does not exist yet
    }

    if (!response.ok) {
      throw new Error(
        `OneDrive list failed (${response.status}): ${response.statusText}`,
      );
    }

    const result = (await response.json()) as {
      value?: Array<{
        id: string;
        name: string;
        size?: number;
        lastModifiedDateTime?: string;
      }>;
    };

    return (result.value ?? [])
      .filter((item) => item.name.endsWith('.db'))
      .map((item) => ({
        id: item.id,
        name: item.name,
        size: item.size,
        modifiedAt: item.lastModifiedDateTime,
      }));
  }
}

export type OneDriveBackupClientOptions =
  | MicrosoftAuthClientOptions
  | {
      authClient: MicrosoftAuthClient;
      fetch?: typeof fetch;
    };

export class OneDriveBackupClient extends BaseCloudBackupClient {
  static AuthClientClass:
    (new (options: MicrosoftAuthClientOptions) => MicrosoftAuthClient) | null =
    null;
  protected readonly storage: OneDriveBackupStorage;
  private readonly authClient: MicrosoftAuthClient;

  constructor(options: OneDriveBackupClientOptions) {
    super('OneDriveBackupClient');
    if ('authClient' in options && options.authClient) {
      this.authClient = options.authClient;
      this.storage = new OneDriveBackupStorage(
        () => this.authClient.getValidAccessToken(),
        options.fetch ?? fetch,
      );
    } else {
      const msOptions = options as MicrosoftAuthClientOptions;
      const scopes = msOptions.scopes ?? [
        'openid',
        'profile',
        'email',
        'User.Read',
        'Files.ReadWrite.AppFolder',
      ];
      const AuthClass = OneDriveBackupClient.AuthClientClass;
      if (!AuthClass) {
        throw new Error(
          'MicrosoftAuthClient is not registered. Pass an authClient instance in options or ensure local-lite/auth is loaded.',
        );
      }
      this.authClient = new AuthClass({
        ...msOptions,
        scopes,
      });
      this.storage = new OneDriveBackupStorage(
        () => this.authClient.getValidAccessToken(),
        msOptions.fetch ?? fetch,
      );
    }

    this.authClient.onAuthStateChange((user) => {
      this.notify(Boolean(user));
    });
  }

  async connect(): Promise<boolean> {
    const user = await this.authClient.signIn();
    const connected = user !== null;
    this.notify(connected);
    return connected;
  }

  async disconnect(): Promise<void> {
    await this.authClient.signOut();
    this.notify(false);
  }

  async isConnected(): Promise<boolean> {
    return this.authClient.isSignedIn();
  }
}
