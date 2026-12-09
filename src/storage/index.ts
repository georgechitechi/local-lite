import { RemoteStorageUploader, StorageProviderType } from './types.js';
import {
  createSupabaseStorageUploader,
  SupabaseStorageUploaderOptions,
} from './supabase.js';
import {
  createConvexStorageUploader,
  ConvexStorageUploaderOptions,
} from './convex.js';
import {
  createFirebaseStorageUploader,
  FirebaseStorageUploaderOptions,
} from './firebase.js';
import {
  createSelfHostedStorage,
  SelfHostedStorageOptions,
} from './selfHosted.js';

export * from './types.js';
export * from './driver.js';
export * from './store.js';
export * from './manager.js';
export * from './expo.js';
export * from './supabase.js';
export * from './convex.js';
export * from './firebase.js';
export * from './selfHosted.js';

export type UnifiedStorageOptions =
  | ({ provider: 'supabase' } & SupabaseStorageUploaderOptions)
  | ({ provider: 'convex' } & ConvexStorageUploaderOptions)
  | ({ provider: 'firebase' } & FirebaseStorageUploaderOptions)
  | ({ provider: 'self-hosted' } & SelfHostedStorageOptions);

/**
 * Universal factory function to create a remote storage uploader for any supported provider:
 * 'supabase', 'convex', 'firebase', or 'self-hosted'.
 */
export function createStorageUploader(
  provider: StorageProviderType,
  client: any,
  options: any = {},
): RemoteStorageUploader {
  switch (provider) {
    case 'supabase':
      return createSupabaseStorageUploader(
        client,
        options as SupabaseStorageUploaderOptions,
      );
    case 'convex':
      return createConvexStorageUploader(
        client,
        options as ConvexStorageUploaderOptions,
      );
    case 'firebase':
      return createFirebaseStorageUploader(
        client,
        options as FirebaseStorageUploaderOptions,
      );
    case 'self-hosted':
      return createSelfHostedStorage(
        (options?.baseUrl ? options : client) as SelfHostedStorageOptions,
      );
    default:
      throw new Error(
        `Unsupported storage provider "${provider}". Supported providers: "supabase", "convex", "firebase", "self-hosted".`,
      );
  }
}
