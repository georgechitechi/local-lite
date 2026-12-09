import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import {
  base64Decode,
  base64UrlEncode,
  timingSafeEqual,
} from '../utils/crypto.js';
import { generateUUID } from '../utils/uuid.js';

export { base64UrlEncode, base64Decode as base64UrlDecode };

export interface CreateSignedTokenOptions<T = Record<string, any>> {
  payload: T;
  secret: string;
  expiresInMs?: number;
  expiresAt?: number;
  tokenId?: string;
}

export interface VerifySignedTokenResult<T = Record<string, any>> {
  valid: boolean;
  expired?: boolean;
  payload?: T;
  expiresAt?: number | null;
  tokenId?: string;
  error?: string;
}

export interface RenewSignedTokenOptions {
  extendMs?: number;
  newExpiresAt?: number;
  secret?: string;
}

function computeHmacSignature(content: string, secret: string): string {
  const sigBytes = hmac(sha256, utf8ToBytes(secret), utf8ToBytes(content));
  return base64UrlEncode(sigBytes);
}

/**
 * Creates a signed, tamper-evident token with optional expiration and token ID.
 * Format: [base64urlHeader].[base64urlPayload].[signature]
 */
export function createSignedToken<T = Record<string, any>>(
  options: CreateSignedTokenOptions<T>,
): string {
  if (!options.secret) {
    throw new Error('Signing secret is required to create a signed token.');
  }

  const now = Date.now();
  const expiresAt =
    options.expiresAt !== undefined
      ? options.expiresAt
      : options.expiresInMs !== undefined
        ? now + options.expiresInMs
        : null;

  const header = {
    alg: 'HS256',
    typ: 'LLT',
  };

  const payload = {
    data: options.payload,
    iat: now,
    exp: expiresAt,
    jti: options.tokenId || generateUUID(),
  };

  const headerB64 = base64UrlEncode(utf8ToBytes(JSON.stringify(header)));
  const payloadB64 = base64UrlEncode(utf8ToBytes(JSON.stringify(payload)));
  const content = `${headerB64}.${payloadB64}`;
  const signature = computeHmacSignature(content, options.secret);

  return `${content}.${signature}`;
}

/**
 * Verifies a signed token's cryptographic HMAC signature and expiration timestamp.
 */
export function verifySignedToken<T = Record<string, any>>(
  token: string,
  secret: string,
  options: { clockSkewSeconds?: number } = {},
): VerifySignedTokenResult<T> {
  if (!token || typeof token !== 'string') {
    return { valid: false, error: 'Token is missing or empty' };
  }
  if (!secret) {
    return { valid: false, error: 'Verification secret is required' };
  }

  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    return {
      valid: false,
      error: 'Malformed token structure: expected 3 parts',
    };
  }

  const [headerB64, payloadB64, signature] = parts;
  const content = `${headerB64}.${payloadB64}`;

  // 1. Verify HMAC Signature
  const expectedSignature = computeHmacSignature(content, secret);
  if (!timingSafeEqual(signature, expectedSignature)) {
    return { valid: false, error: 'Invalid token signature' };
  }

  // 2. Decode Payload
  let parsedPayload: any;
  try {
    const jsonStr = new TextDecoder().decode(base64Decode(payloadB64));
    parsedPayload = JSON.parse(jsonStr);
  } catch (err: any) {
    return {
      valid: false,
      error: `Failed to decode token payload: ${err?.message || err}`,
    };
  }

  // 3. Verify Expiration
  const clockSkewMs = (options.clockSkewSeconds ?? 60) * 1000;
  const now = Date.now();
  const exp = parsedPayload.exp;

  if (exp != null && typeof exp === 'number') {
    if (now > exp + clockSkewMs) {
      return {
        valid: false,
        expired: true,
        expiresAt: exp,
        tokenId: parsedPayload.jti,
        payload: parsedPayload.data as T,
        error: `Token expired at ${new Date(exp).toISOString()}`,
      };
    }
  }

  return {
    valid: true,
    expired: false,
    payload: parsedPayload.data as T,
    expiresAt: exp ?? null,
    tokenId: parsedPayload.jti,
  };
}

/**
 * Renews an existing valid signed token by extending its expiration time with a fresh signature.
 */
export function renewSignedToken<T = Record<string, any>>(
  token: string,
  secret: string,
  options: RenewSignedTokenOptions = {},
): string {
  const verification = verifySignedToken<T>(token, secret);
  if (!verification.valid && !verification.expired) {
    throw new Error(`Cannot renew token: ${verification.error}`);
  }

  const extendMs = options.extendMs ?? 7 * 24 * 60 * 60 * 1000; // default 7 days
  const newSecret = options.secret || secret;

  return createSignedToken<T>({
    payload: verification.payload as T,
    secret: newSecret,
    expiresAt: options.newExpiresAt,
    expiresInMs: options.newExpiresAt ? undefined : extendMs,
    tokenId: verification.tokenId,
  });
}
