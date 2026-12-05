import { LocalDBAdapter } from '../adapters/local/index.js';
import { RemoteDBAdapter } from '../adapters/remote/index.js';
import type { LocalFirstClientConfig } from '../core/client.js';
export type { OnDeleteAction, RelationshipDefinition } from '../core/client.js';
export type { LocalAuthEngineOptions } from '../auth/local.js';

export interface SupabaseConfigOptions {
  url?: string;
  anonKey?: string;
  client?: any;
  schema?: string;
  updatedAtColumn?: string;
  deletedColumn?: string;
  deletedValue?: any;
  deletedAtColumn?: string;
  pushRpcName?: string;
  channelName?: string;
  scopedTables?: string[];
}

export interface ConvexConfigOptions {
  /**
   * ConvexClient instance.
   */
  client: any;

  /**
   * Primary key field name. Default: config.primaryKey or 'id'
   */
  primaryKey?: string;

  /**
   * Convex mutation function or name for pushing changes.
   * Default: 'sync:pushBatch'
   */
  pushMutation?: any;

  /**
   * Convex query function or name for pulling changes.
   * Default: 'sync:pullDeltas'
   */
  pullQuery?: any;

  /**
   * Column used for soft deletes. Default: 'deleted'
   */
  deletedColumn?: string;

  /**
   * Column used for updatedAt timestamp. Default: 'updatedAt'
   */
  updatedAtColumn?: string;
}

export interface FirebaseConfigOptions {
  /**
   * Firestore database instance (from modular `firebase/firestore` v11+ SDK).
   */
  firestore: any;

  /**
   * Primary key field name. Default: config.primaryKey or 'id'
   */
  primaryKey?: string;

  /**
   * Field used for soft deletes. Default: 'deleted'
   */
  deletedColumn?: string;

  /**
   * Field used for updatedAt timestamp tracking. Default: 'updatedAt'
   */
  updatedAtColumn?: string;

  /**
   * Optional reference to modular firebase/firestore module if not globally available.
   */
  firestoreModule?: any;
}

export interface EmailConfig {
  /**
   * Email delivery provider:
   * - 'nodemailer': Direct SMTP, Sendmail, SES, or custom transport via Nodemailer.
   * - 'resend': Direct HTTP dispatch to Resend API.
   * - 'sendgrid': Direct HTTP dispatch to SendGrid API.
   * - 'postmark': Direct HTTP dispatch to Postmark API.
   * - 'http': Custom HTTP endpoint or webhook.
   * - 'preview': Local in-memory DevMailbox for development and testing.
   */
  provider?:
    | 'nodemailer'
    | 'resend'
    | 'sendgrid'
    | 'postmark'
    | 'http'
    | 'preview'
    | 'custom';

  /**
   * Transport configuration for Nodemailer:
   * - A Nodemailer Transporter instance (e.g. from nodemailer.createTransport(...))
   * - An SMTP configuration object ({ host, port, auth: { user, pass }, ... })
   * - A connection URL string (e.g. 'smtps://user:pass@smtp.example.com')
   */
  transport?: any;

  /**
   * API Key for HTTP email providers (Resend, SendGrid, Postmark).
   */
  apiKey?: string;

  /**
   * Target endpoint URL for HTTP dispatch or custom webhook.
   */
  endpoint?: string;

  /**
   * Custom HTTP request headers for HTTP providers.
   */
  headers?: Record<string, string>;

  /**
   * Default email options (e.g. default 'from' address or headers).
   */
  defaults?: {
    from?: string;
    [key: string]: any;
  };

  /**
   * Additional handler options (template renderer, beforeSend, afterSend).
   */
  options?: any;
}

export interface SelfHostedServerConfigOptions {
  /**
   * Endpoint base URL for the sync API (e.g. 'https://api.mycompany.com/api/sync').
   */
  url: string;

  /**
   * Optional secret or JWT auth token sent in `Authorization: Bearer <token>`.
   */
  token?: string;

  /**
   * Custom HTTP request headers.
   */
  headers?: Record<string, string>;

  /**
   * Custom fetch implementation (defaults to globalThis.fetch).
   */
  fetch?: typeof fetch;

  /**
   * Polling interval in milliseconds for live change detection. Default: 5000.
   */
  pollIntervalMs?: number;
}

export interface LocalLiteConfig extends Omit<
  LocalFirstClientConfig,
  'local' | 'remote'
> {
  /**
   * Local SQLite Database instance, name, factory function, or LocalDBAdapter.
   * - Pass an Expo database instance (e.g. from SQLite.openDatabaseAsync('app.db'))
   * - Pass a factory: () => SQLite.openDatabaseAsync('app.db')
   * - Pass a database file name: 'app.db'
   * - Or a custom LocalDBAdapter
   */
  database?: any | string | (() => Promise<any> | any) | LocalDBAdapter;

  /**
   * Explicit database filename for the Expo convenience opener when database is not provided.
   */
  databaseName?: string;

  /**
   * Supabase backend connection options.
   */
  supabase?: SupabaseConfigOptions;

  /**
   * Convex backend connection options.
   */
  convex?: ConvexConfigOptions;

  /**
   * Firebase / Firestore backend connection options.
   */
  firebase?: FirebaseConfigOptions;

  /**
   * Self-hosted sync backend options (using endpoints created with createSyncEndpoint() in local-lite/server).
   * Enables complete cloud-adapter independence and self-hosting data sovereignty.
   */
  server?: SelfHostedServerConfigOptions;

  /**
   * Custom remote adapter (overrides Supabase / Convex / Firebase).
   */
  remote?: RemoteDBAdapter;

  /**
   * Explicitly enable a temporary simulated remote for demos when no backend is provided.
   * Acknowledged writes exist only in memory. Never enabled implicitly.
   * Default: false
   */
  inMemoryRemote?: boolean;

  /**
   * Run purely local-only without requiring any remote cloud backend.
   * Disables cloud sync pushes and pulls while preserving all local SQLite features,
   * schema management, outbox tracking, and transactions.
   * Default: false
   */
  localOnly?: boolean;

  /**
   * Automatically call client.initialize() and create tables.
   * Default: true
   */
  autoInitialize?: boolean;

  /**
   * Direct email delivery configuration (Nodemailer SMTP, Resend, SendGrid, Postmark, or custom HTTP).
   * When set, `local-lite` handles all offline-queued emails directly without needing Convex,
   * Supabase, or any external database adapters.
   */
  email?: EmailConfig;
}
