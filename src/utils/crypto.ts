import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';

const B64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const B64_LOOKUP = new Uint8Array(128).fill(255);
for (let i = 0; i < B64_ALPHABET.length; i++) {
  B64_LOOKUP[B64_ALPHABET.charCodeAt(i)] = i;
}
B64_LOOKUP['-'.charCodeAt(0)] = 62;
B64_LOOKUP['_'.charCodeAt(0)] = 63;

/**
 * Encodes raw bytes into standard Base64 (RFC 4648 §4) without relying on Node `Buffer` or DOM `btoa`.
 */
export function base64Encode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64_ALPHABET[a >> 2];
    out += B64_ALPHABET[((a & 3) << 4) | (b === undefined ? 0 : b >> 4)];
    out +=
      b === undefined
        ? '='
        : B64_ALPHABET[((b & 15) << 2) | (c === undefined ? 0 : c >> 6)];
    out += c === undefined ? '=' : B64_ALPHABET[c & 63];
  }
  return out;
}

/**
 * Decodes standard or URL-safe Base64 into raw bytes without relying on Node `Buffer` or DOM `atob`.
 */
export function base64Decode(b64: string): Uint8Array {
  const clean = b64.replace(/[\s=]+/g, '');
  const outLen = Math.floor((clean.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_LOOKUP[clean.charCodeAt(i)] ?? 0;
    const c1 = B64_LOOKUP[clean.charCodeAt(i + 1)] ?? 0;
    const c2 =
      i + 2 < clean.length ? (B64_LOOKUP[clean.charCodeAt(i + 2)] ?? 0) : 0;
    const c3 =
      i + 3 < clean.length ? (B64_LOOKUP[clean.charCodeAt(i + 3)] ?? 0) : 0;
    out[p++] = (c0 << 2) | (c1 >> 4);
    if (i + 2 < clean.length && p < outLen) {
      out[p++] = ((c1 & 15) << 4) | (c2 >> 2);
    }
    if (i + 3 < clean.length && p < outLen) {
      out[p++] = ((c2 & 3) << 6) | c3;
    }
  }
  return out;
}

/**
 * Encodes raw bytes into unpadded URL-safe Base64 (RFC 4648 §5).
 */
export function base64UrlEncode(bytes: Uint8Array): string {
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const first = bytes[i];
    const second = bytes[i + 1];
    const third = bytes[i + 2];
    result += B64URL_ALPHABET[first >> 2];
    result +=
      B64URL_ALPHABET[
        ((first & 3) << 4) | (second === undefined ? 0 : second >> 4)
      ];
    if (second !== undefined) {
      result +=
        B64URL_ALPHABET[
          ((second & 15) << 2) | (third === undefined ? 0 : third >> 6)
        ];
    }
    if (third !== undefined) {
      result += B64URL_ALPHABET[third & 63];
    }
  }
  return result;
}

/**
 * Generates cryptographically secure random bytes across Web, Expo/React Native, and Node.js.
 *
 * Security-sensitive callers must fail closed when the runtime has no CSPRNG.
 * A Math.random() fallback would make credentials, salts, and reset tokens
 * predictable in legacy runtimes.
 */
export function getRandomBytes(length: number): Uint8Array {
  return requireSecureRandomBytes(length);
}

/**
 * Generates cryptographically secure random bytes, throwing if Web Crypto CSPRNG is unavailable.
 */
export function requireSecureRandomBytes(
  length: number,
  errorMessage = 'Secure random number generation is unavailable.',
): Uint8Array {
  const cryptoObj =
    typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (!cryptoObj?.getRandomValues) {
    throw new Error(errorMessage);
  }
  return cryptoObj.getRandomValues(new Uint8Array(length));
}

/**
 * Constant-time string equality check (hashes both inputs with SHA-256 first
 * so even differing string lengths do not leak timing information).
 */
export function timingSafeEqual(a: string, b: string): boolean {
  const digestA = sha256(utf8ToBytes(a));
  const digestB = sha256(utf8ToBytes(b));
  let diff = a.length ^ b.length;
  for (let i = 0; i < digestA.length; i++) {
    diff |= digestA[i] ^ digestB[i];
  }
  return diff === 0;
}
