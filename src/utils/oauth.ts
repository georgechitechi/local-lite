import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { base64UrlEncode, requireSecureRandomBytes } from './crypto.js';

export interface OAuthKeyValueStorage {
  getItem(key: string): Promise<unknown>;
  setItem(key: string, value: unknown): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface OAuthTokenStore<TTokens, TUser> {
  getTokens(): Promise<TTokens | null>;
  setTokens(tokens: TTokens): Promise<void>;
  removeTokens(): Promise<void>;
  getUser(): Promise<TUser | null>;
  setUser(user: TUser | null): Promise<void>;
}

export function createInMemoryOAuthTokenStore<
  TTokens,
  TUser,
>(): OAuthTokenStore<TTokens, TUser> {
  let storedTokens: TTokens | null = null;
  let storedUser: TUser | null = null;
  return {
    getTokens: async () => storedTokens,
    setTokens: async (tokens) => {
      storedTokens = tokens;
    },
    removeTokens: async () => {
      storedTokens = null;
    },
    getUser: async () => storedUser,
    setUser: async (user) => {
      storedUser = user;
    },
  };
}

export function createOAuthTokenStore<TTokens, TUser>(
  storage: OAuthKeyValueStorage,
  prefix: string,
  validateTokens: (value: unknown) => value is TTokens,
  validateUser: (value: unknown) => value is TUser,
): OAuthTokenStore<TTokens, TUser> {
  const tokensKey = `${prefix}-tokens`;
  const userKey = `${prefix}-user`;
  return {
    getTokens: async () => {
      const raw = await storage.getItem(tokensKey);
      return validateTokens(raw) ? raw : null;
    },
    setTokens: (tokens) => storage.setItem(tokensKey, tokens),
    removeTokens: () => storage.removeItem(tokensKey),
    getUser: async () => {
      const raw = await storage.getItem(userKey);
      return validateUser(raw) ? raw : null;
    },
    setUser: async (user) => {
      if (user) {
        await storage.setItem(userKey, user);
      } else {
        await storage.removeItem(userKey);
      }
    },
  };
}

export interface OAuthTokenErrorPayload {
  error?: string;
  error_description?: string;
}

export async function parseOAuthTokenResponse<
  T extends OAuthTokenErrorPayload = Record<string, any>,
>(response: Response, providerLabel: string): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new Error(
      `${providerLabel} OAuth request failed (${response.status}).`,
    );
  }
}

export function throwOAuthError(
  payload: OAuthTokenErrorPayload,
  status: number,
  providerLabel: string,
): never {
  throw new Error(
    payload.error_description ||
      payload.error ||
      `${providerLabel} OAuth request failed (${status}).`,
  );
}

export interface PkceChallengePair {
  codeVerifier: string;
  codeChallenge: string;
  state: string;
}

/**
 * Generates a PKCE S256 verifier/challenge pair and an OAuth state token using a CSPRNG.
 */
export function createPkceChallengePair(
  randomBytes: (length: number) => Uint8Array = requireSecureRandomBytes,
): PkceChallengePair {
  const verifierBytes = randomBytes(32);
  const stateBytes = randomBytes(32);
  if (verifierBytes.length !== 32 || stateBytes.length !== 32) {
    throw new Error(
      'The randomBytes provider returned an invalid number of bytes.',
    );
  }
  const codeVerifier = base64UrlEncode(verifierBytes);
  const codeChallenge = base64UrlEncode(sha256(utf8ToBytes(codeVerifier)));
  const state = base64UrlEncode(stateBytes);
  return { codeVerifier, codeChallenge, state };
}

export interface OAuthAuthorizationRequest {
  authorizationUrl: string;
  redirectUri: string;
  state: string;
}

export interface OAuthAuthorizationResponse {
  code: string;
  state: string;
}

export interface PkceOAuthTokens {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  expiresAt: number;
  tokenType?: string;
  scope?: string;
}

export function isValidPkceOAuthTokens(
  value: unknown,
): value is PkceOAuthTokens {
  if (!value || typeof value !== 'object') return false;
  const tokens = value as Partial<PkceOAuthTokens>;
  return (
    typeof tokens.accessToken === 'string' &&
    typeof tokens.expiresAt === 'number' &&
    (tokens.refreshToken === undefined ||
      typeof tokens.refreshToken === 'string') &&
    (tokens.idToken === undefined || typeof tokens.idToken === 'string')
  );
}

export interface BaseOAuthClientConfig<TTokens, TUser> {
  providerLabel: string;
  tokenStore?: OAuthTokenStore<TTokens, TUser>;
  storage?: OAuthKeyValueStorage;
  storagePrefix: string;
  validateTokens: (value: unknown) => value is TTokens;
  validateUser: (value: unknown) => value is TUser;
  fetch?: typeof fetch;
}

/**
 * Shared base class for OAuth clients (Google, Microsoft, GitHub, Apple):
 * manages token store resolution, auth-state listeners, `signOut()`, and `isSignedIn()`.
 */
export abstract class BaseOAuthClient<TTokens, TUser> {
  protected readonly tokenStore: OAuthTokenStore<TTokens, TUser>;
  protected readonly fetcher: typeof fetch;
  protected readonly providerLabel: string;
  protected readonly validateTokensFn: (value: unknown) => value is TTokens;
  private readonly listeners = new Set<(user: TUser | null) => void>();
  protected currentUser: TUser | null = null;

  constructor(config: BaseOAuthClientConfig<TTokens, TUser>) {
    this.providerLabel = config.providerLabel;
    this.validateTokensFn = config.validateTokens;
    this.fetcher = config.fetch ?? fetch;
    if (config.tokenStore) {
      this.tokenStore = config.tokenStore;
    } else if (config.storage) {
      this.tokenStore = createOAuthTokenStore(
        config.storage,
        config.storagePrefix,
        config.validateTokens,
        config.validateUser,
      );
    } else {
      this.tokenStore = createInMemoryOAuthTokenStore<TTokens, TUser>();
    }
  }

  onAuthStateChange(listener: (user: TUser | null) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  protected notify(user: TUser | null): void {
    this.currentUser = user;
    for (const listener of this.listeners) {
      try {
        listener(user);
      } catch (err) {
        console.error(
          `Error in ${this.providerLabel}AuthClient listener:`,
          err,
        );
      }
    }
  }

  async signOut(): Promise<void> {
    await this.tokenStore.removeTokens();
    if (this.tokenStore.setUser) {
      await this.tokenStore.setUser(null);
    }
    this.notify(null);
  }

  async isSignedIn(): Promise<boolean> {
    const tokens = await this.tokenStore.getTokens();
    return this.validateTokensFn(tokens);
  }
}

export interface PkceOAuthClientOptions<TUser> {
  clientId: string;
  redirectUri: string;
  scopes?: string[];
  authorize: (
    request: OAuthAuthorizationRequest,
  ) => Promise<OAuthAuthorizationResponse | null>;
  tokenStore?: OAuthTokenStore<PkceOAuthTokens, TUser>;
  storage?: OAuthKeyValueStorage;
  randomBytes?: (length: number) => Uint8Array;
  fetch?: typeof fetch;
}

/**
 * Shared PKCE S256 OAuth2 client base (used by GoogleAuthClient and MicrosoftAuthClient):
 * handles `signIn()`, token exchange, `getUser()`, and `getValidAccessToken()` with automatic refresh.
 */
export abstract class PkceOAuthClient<TUser> extends BaseOAuthClient<
  PkceOAuthTokens,
  TUser
> {
  protected abstract readonly defaultScopes: string[];
  protected abstract get authorizationEndpoint(): string;
  protected abstract get tokenEndpoint(): string;

  constructor(
    protected readonly pkceOptions: PkceOAuthClientOptions<TUser>,
    baseConfig: Omit<
      BaseOAuthClientConfig<PkceOAuthTokens, TUser>,
      'tokenStore' | 'storage' | 'fetch' | 'validateTokens'
    >,
  ) {
    if (!pkceOptions.clientId?.trim()) {
      throw new Error(
        `${baseConfig.providerLabel} OAuth client ID is required.`,
      );
    }
    if (!pkceOptions.redirectUri?.trim()) {
      throw new Error(
        `${baseConfig.providerLabel} OAuth redirect URI is required.`,
      );
    }
    super({
      ...baseConfig,
      tokenStore: pkceOptions.tokenStore,
      storage: pkceOptions.storage,
      fetch: pkceOptions.fetch,
      validateTokens: isValidPkceOAuthTokens,
    });
  }

  protected getScopes(): string[] {
    return this.pkceOptions.scopes && this.pkceOptions.scopes.length > 0
      ? this.pkceOptions.scopes
      : this.defaultScopes;
  }

  protected abstract buildAuthorizationParams(
    scopes: string[],
    codeChallenge: string,
    state: string,
  ): Record<string, string>;

  protected buildTokenExchangeParams(
    code: string,
    codeVerifier: string,
    _scopes: string[],
  ): Record<string, string> {
    return {
      client_id: this.pkceOptions.clientId,
      code,
      code_verifier: codeVerifier,
      grant_type: 'authorization_code',
      redirect_uri: this.pkceOptions.redirectUri,
    };
  }

  protected buildRefreshParams(
    refreshToken: string,
    _scopes: string[],
  ): Record<string, string> {
    return {
      client_id: this.pkceOptions.clientId,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    };
  }

  protected abstract fetchUserProfile(accessToken: string): Promise<TUser>;

  async signIn(): Promise<TUser | null> {
    const { codeVerifier, codeChallenge, state } = createPkceChallengePair(
      this.pkceOptions.randomBytes,
    );
    const scopes = this.getScopes();

    const authorizationParams = new URLSearchParams(
      this.buildAuthorizationParams(scopes, codeChallenge, state),
    );

    const authorization = await this.pkceOptions.authorize({
      authorizationUrl: `${this.authorizationEndpoint}?${authorizationParams.toString()}`,
      redirectUri: this.pkceOptions.redirectUri,
      state,
    });

    if (!authorization) return null;

    if (authorization.state !== state) {
      throw new Error(
        `${this.providerLabel} OAuth state validation failed. Please try connecting again.`,
      );
    }

    if (!authorization.code) {
      throw new Error(
        `${this.providerLabel} OAuth did not return an authorization code.`,
      );
    }

    const response = await this.fetcher(this.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(
        this.buildTokenExchangeParams(authorization.code, codeVerifier, scopes),
      ).toString(),
    });

    const payload = await parseOAuthTokenResponse<{
      access_token?: string;
      refresh_token?: string;
      id_token?: string;
      expires_in?: number;
      token_type?: string;
      scope?: string;
      error?: string;
      error_description?: string;
    }>(response, this.providerLabel);

    if (!response.ok) {
      throwOAuthError(payload, response.status, this.providerLabel);
    }

    if (!payload.access_token) {
      throw new Error(
        `${this.providerLabel} OAuth did not return an access token.`,
      );
    }

    const priorTokens = await this.tokenStore.getTokens();
    const storedTokens: PkceOAuthTokens = {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token ?? priorTokens?.refreshToken,
      idToken: payload.id_token ?? priorTokens?.idToken,
      expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000,
      tokenType: payload.token_type,
      scope: payload.scope,
    };

    await this.tokenStore.setTokens(storedTokens);

    const user = await this.fetchUserProfile(storedTokens.accessToken);
    if (this.tokenStore.setUser) {
      await this.tokenStore.setUser(user);
    }
    this.notify(user);
    return user;
  }

  async getUser(): Promise<TUser | null> {
    if (this.currentUser) return this.currentUser;

    if (this.tokenStore.getUser) {
      const cached = await this.tokenStore.getUser();
      if (cached) {
        this.currentUser = cached;
        return cached;
      }
    }

    const tokens = await this.tokenStore.getTokens();
    if (!isValidPkceOAuthTokens(tokens)) return null;

    try {
      const accessToken = await this.getValidAccessToken();
      const user = await this.fetchUserProfile(accessToken);
      if (this.tokenStore.setUser) {
        await this.tokenStore.setUser(user);
      }
      this.currentUser = user;
      return user;
    } catch {
      return null;
    }
  }

  async getValidAccessToken(): Promise<string> {
    const tokens = await this.tokenStore.getTokens();
    if (!isValidPkceOAuthTokens(tokens)) {
      throw new Error(
        `No ${this.providerLabel} account signed in. Please sign in first.`,
      );
    }

    if (tokens.expiresAt > Date.now() + 60_000) {
      return tokens.accessToken;
    }

    if (!tokens.refreshToken) {
      throw new Error(
        `Your ${this.providerLabel} sign-in session expired. Please sign in again.`,
      );
    }

    const response = await this.fetcher(this.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(
        this.buildRefreshParams(tokens.refreshToken, this.getScopes()),
      ).toString(),
    });

    const payload = await parseOAuthTokenResponse<{
      access_token?: string;
      refresh_token?: string;
      id_token?: string;
      expires_in?: number;
      token_type?: string;
      scope?: string;
      error?: string;
      error_description?: string;
    }>(response, this.providerLabel);

    if (!response.ok) {
      throwOAuthError(payload, response.status, this.providerLabel);
    }

    if (!payload.access_token) {
      throw new Error(
        `${this.providerLabel} OAuth token refresh did not return an access token.`,
      );
    }

    const updatedTokens: PkceOAuthTokens = {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token ?? tokens.refreshToken,
      idToken: payload.id_token ?? tokens.idToken,
      expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000,
      tokenType: payload.token_type ?? tokens.tokenType,
      scope: payload.scope ?? tokens.scope,
    };

    await this.tokenStore.setTokens(updatedTokens);
    return updatedTokens.accessToken;
  }
}
