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
  OneDriveBackupStorage,
  OneDriveBackupClient,
  type OneDriveBackupClientOptions,
} from '../backups/onedrive.js';

export const MICROSOFT_GRAPH_ENDPOINT = 'https://graph.microsoft.com/v1.0';
export const DEFAULT_MICROSOFT_AUTH_SCOPES = [
  'openid',
  'profile',
  'email',
  'User.Read',
];

export interface MicrosoftUser extends AuthUser {
  provider: 'microsoft';
  givenName?: string;
  familyName?: string;
  userPrincipalName?: string;
}

export type MicrosoftAuthTokens = PkceOAuthTokens;
export type MicrosoftAuthTokenStore = OAuthTokenStore<
  MicrosoftAuthTokens,
  MicrosoftUser
>;
export type MicrosoftAuthKeyValueStorage = OAuthKeyValueStorage;
export type MicrosoftAuthorizationRequest = OAuthAuthorizationRequest;
export type MicrosoftAuthorizationResponse = OAuthAuthorizationResponse;

export interface MicrosoftAuthClientOptions extends PkceOAuthClientOptions<MicrosoftUser> {
  tenantId?: 'common' | 'consumers' | 'organizations' | string;
  prompt?: 'select_account' | 'consent' | 'login' | 'none';
}

function validateUser(value: unknown): value is MicrosoftUser {
  if (!value || typeof value !== 'object') return false;
  const user = value as Partial<MicrosoftUser>;
  return (
    typeof user.id === 'string' &&
    typeof user.email === 'string' &&
    typeof user.name === 'string'
  );
}

export function createInMemoryMicrosoftTokenStore(): MicrosoftAuthTokenStore {
  return createInMemoryOAuthTokenStore<MicrosoftAuthTokens, MicrosoftUser>();
}

export function createMicrosoftAuthTokenStore(
  storage: MicrosoftAuthKeyValueStorage,
  prefix = 'local-lite-microsoft-auth',
): MicrosoftAuthTokenStore {
  return createOAuthTokenStore(
    storage,
    prefix,
    isValidPkceOAuthTokens,
    validateUser,
  );
}

export class MicrosoftAuthClient extends PkceOAuthClient<MicrosoftUser> {
  protected readonly defaultScopes = DEFAULT_MICROSOFT_AUTH_SCOPES;
  private readonly tenant: string;

  constructor(private readonly options: MicrosoftAuthClientOptions) {
    super(options, {
      providerLabel: 'Microsoft',
      storagePrefix: 'local-lite-microsoft-auth',
      validateUser,
    });
    this.tenant = options.tenantId?.trim() || 'common';
  }

  get authorizationEndpoint(): string {
    return `https://login.microsoftonline.com/${this.tenant}/oauth2/v2.0/authorize`;
  }

  get tokenEndpoint(): string {
    return `https://login.microsoftonline.com/${this.tenant}/oauth2/v2.0/token`;
  }

  protected buildAuthorizationParams(
    scopes: string[],
    codeChallenge: string,
    state: string,
  ): Record<string, string> {
    return {
      client_id: this.options.clientId,
      response_type: 'code',
      redirect_uri: this.options.redirectUri,
      response_mode: 'query',
      scope: scopes.join(' '),
      prompt: this.options.prompt ?? 'select_account',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state,
    };
  }

  protected override buildTokenExchangeParams(
    code: string,
    codeVerifier: string,
    scopes: string[],
  ): Record<string, string> {
    return {
      ...super.buildTokenExchangeParams(code, codeVerifier, scopes),
      scope: scopes.join(' '),
    };
  }

  protected override buildRefreshParams(
    refreshToken: string,
    scopes: string[],
  ): Record<string, string> {
    return {
      ...super.buildRefreshParams(refreshToken, scopes),
      scope: scopes.join(' '),
    };
  }

  protected async fetchUserProfile(
    accessToken: string,
  ): Promise<MicrosoftUser> {
    const res = await this.fetcher(`${MICROSOFT_GRAPH_ENDPOINT}/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!res.ok) {
      throw new Error(
        `Failed to fetch Microsoft user profile (${res.status}).`,
      );
    }

    const raw = (await res.json()) as any;
    const email = (raw.mail || raw.userPrincipalName || '')
      .trim()
      .toLowerCase();
    const sub = String(raw.id || raw.sub || 'microsoft_user');
    const id = resolveUnifiedUserId(
      { id: sub, email, emailVerified: true },
      'microsoft',
    );
    const name = raw.displayName || email || 'Microsoft User';

    return {
      id,
      email,
      emailVerified: true,
      name,
      avatarUrl: null,
      provider: 'microsoft',
      providerAccountId: sub,
      givenName: raw.givenName,
      familyName: raw.surname,
      userPrincipalName: raw.userPrincipalName,
      rawProfile: raw,
      createdAt: Date.now(),
    };
  }

  createOneDriveBackupStorage(): OneDriveBackupStorage {
    return new OneDriveBackupStorage(
      () => this.getValidAccessToken(),
      this.fetcher,
    );
  }

  createOneDriveBackupClient(
    options?: Partial<OneDriveBackupClientOptions>,
  ): OneDriveBackupClient {
    return new OneDriveBackupClient({
      authClient: this,
      fetch: this.fetcher,
      ...options,
    });
  }
}

OneDriveBackupClient.AuthClientClass = MicrosoftAuthClient;
