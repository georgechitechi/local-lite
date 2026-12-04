import { sha1 } from '@noble/hashes/legacy.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { requireSecureRandomBytes } from './crypto.js';

/**
 * Generates an RFC4122 version 4 compliant UUID.
 * Works natively across Web, React Native (Hermes), Node.js, and Expo without bare global lookups.
 */
export function generateUUID(): string {
  const gCrypto =
    typeof globalThis !== 'undefined' ? (globalThis as any).crypto : undefined;
  if (typeof gCrypto?.randomUUID === 'function') {
    try {
      return gCrypto.randomUUID();
    } catch {
      // Fallback to byte-based generation
    }
  }

  const bytes = new Uint8Array(16);
  if (typeof gCrypto?.getRandomValues === 'function') {
    try {
      gCrypto.getRandomValues(bytes);
    } catch {
      requireSecureRandomBytes(16).forEach((value, index) => {
        bytes[index] = value;
      });
    }
  } else {
    bytes.set(requireSecureRandomBytes(16));
  }

  // RFC4122 §4.4: Set version to 0100 (v4) and variant to 10xx (RFC4122)
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  let hex = '';
  for (let i = 0; i < 16; i++) {
    if (i === 4 || i === 6 || i === 8 || i === 10) {
      hex += '-';
    }
    const b = bytes[i];
    hex += (b < 16 ? '0' : '') + b.toString(16);
  }

  return hex;
}

export const uuidv4 = generateUUID;

function parseUuidBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, '');
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) {
    throw new TypeError(`Invalid UUID namespace: "${uuid}"`);
  }
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Generates an RFC4122 version 5 (SHA-1 namespace) deterministic UUID.
 * Zero-dependency implementation backed by `@noble/hashes`.
 */
export function uuidv5(name: string, namespace: string): string {
  const nsBytes = parseUuidBytes(namespace);
  const nameBytes = utf8ToBytes(name);
  const input = new Uint8Array(nsBytes.length + nameBytes.length);
  input.set(nsBytes, 0);
  input.set(nameBytes, nsBytes.length);

  const hash = sha1(input);
  const bytes = hash.slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC4122 variant

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(
    '',
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
