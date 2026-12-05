import { resolveUnifiedUserId, type AuthUser } from './identity.js';
import {
  PkceOAuthClient,
  createInMemoryOAuthTokenStore,
  createOAuthTokenStore,
  isValidPkceOAuthTokens,
  type OAuthAuthorizationRequest,
  type OAuthAuthorizationResponse,
  type OAuthKeyValueStorage,
  type OAuthTokenStore,
  type PkceOAuthClientOptions,
  type PkceOAuthTokens,
} from '../utils/oauth.js';
import {
  GoogleDriveBackupStorage,
  GoogleDriveBackupClient,
  type GoogleDriveBackupClientOptions,
} from '../backups/cloud-storage.js';

export const GOOGLE_AUTHORIZATION_ENDPOINT =
  'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GOOGLE_USERINFO_ENDPOINT =
  'https://www.googleapis.com/oauth2/v3/userinfo';
export const DEFAULT_GOOGLE_AUTH_SCOPES = ['openid', 'email', 'profile'];

export interface GoogleUser extends AuthUser {
  provider: 'google';
  givenName?: string;
  familyName?: string;
  locale?: string;
}

export type GoogleAuthTokens = PkceOAuthTokens;
export type GoogleAuthTokenStore = OAuthTokenStore<
  GoogleAuthTokens,
  GoogleUser
>;
export type GoogleAuthKeyValueStorage = OAuthKeyValueStorage;
export type GoogleAuthorizationRequest = OAuthAuthorizationRequest;
export type GoogleAuthorizationResponse = OAuthAuthorizationResponse;

export interface GoogleAuthClientOptions extends PkceOAuthClientOptions<GoogleUser> {
  prompt?: 'consent' | 'select_account' | 'none';
  accessType?: 'offline' | 'online';
}

function validateUser(value: unknown): value is GoogleUser {
  if (!value || typeof value !== 'object') return false;
  const user = value as Partial<GoogleUser>;
  return (
    typeof user.id === 'string' &&
    typeof user.email === 'string' &&
    typeof user.name === 'string'
  );
}

export function createInMemoryGoogleTokenStore(): GoogleAuthTokenStore {
  return createInMemoryOAuthTokenStore<GoogleAuthTokens, GoogleUser>();
}

export function createGoogleAuthTokenStore(
  storage: GoogleAuthKeyValueStorage,
  prefix = 'local-lite-google-auth',
): GoogleAuthTokenStore {
  return createOAuthTokenStore(
    storage,
    prefix,
    isValidPkceOAuthTokens,
    validateUser,
  );
}

export class GoogleAuthClient extends PkceOAuthClient<GoogleUser> {
  protected readonly defaultScopes = DEFAULT_GOOGLE_AUTH_SCOPES;
  protected get authorizationEndpoint(): string {
    return GOOGLE_AUTHORIZATION_ENDPOINT;
  }
  protected get tokenEndpoint(): string {
    return GOOGLE_TOKEN_ENDPOINT;
  }

  constructor(private readonly options: GoogleAuthClientOptions) {
    super(options, {
      providerLabel: 'Google',
      storagePrefix: 'local-lite-google-auth',
      validateUser,
    });
  }

  protected buildAuthorizationParams(
    scopes: string[],
    codeChallenge: string,
    state: string,
  ): Record<string, string> {
    return {
      client_id: this.options.clientId,
      redirect_uri: this.options.redirectUri,
      response_type: 'code',
      scope: scopes.join(' '),
      access_type: this.options.accessType ?? 'offline',
      prompt: this.options.prompt ?? 'select_account',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state,
    };
  }

  protected async fetchUserProfile(accessToken: string): Promise<GoogleUser> {
    const res = await this.fetcher(GOOGLE_USERINFO_ENDPOINT, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!res.ok) {
      throw new Error(`Failed to fetch Google user profile (${res.status}).`);
    }

    const raw = (await res.json()) as any;
    const email = raw.email ? String(raw.email).trim().toLowerCase() : '';
    const emailVerified = Boolean(raw.email_verified ?? true);
    const sub = String(raw.sub || raw.id || 'google_user');
    const id = resolveUnifiedUserId(
      { id: sub, email, emailVerified },
      'google',
    );
    const name = raw.name || raw.email || 'Google User';
    const avatarUrl = raw.picture || null;

    return {
      id,
      email,
      emailVerified,
      name,
      avatarUrl,
      provider: 'google',
      providerAccountId: sub,
      givenName: raw.given_name,
      familyName: raw.family_name,
      locale: raw.locale,
      rawProfile: raw,
      createdAt: Date.now(),
    };
  }

  createDriveBackupStorage(): GoogleDriveBackupStorage {
    return new GoogleDriveBackupStorage(
      () => this.getValidAccessToken(),
      this.fetcher,
    );
  }

  createDriveBackupClient(
    options: Partial<GoogleDriveBackupClientOptions> = {},
  ): GoogleDriveBackupClient {
    return new GoogleDriveBackupClient({
      authClient: this,
      fetch: this.fetcher,
      ...options,
    });
  }
}
