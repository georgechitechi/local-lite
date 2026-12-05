import { describe, it, expect } from 'vitest';
import { generateUUID, uuidv5 } from '../src/utils/uuid.js';

describe('UUID Utilities (RFC4122 v4)', () => {
  const UUID_V4_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  it('generates valid RFC4122 v4 UUID strings', () => {
    const id = generateUUID();
    expect(id).toMatch(UUID_V4_REGEX);
  });

  it('generates deterministic RFC4122 v5 UUID strings', () => {
    const ns = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
    const a = uuidv5('local-lite.dev', ns);
    const b = uuidv5('local-lite.dev', ns);
    expect(a).toBe(b);
    expect(a).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('generates unique identifiers across 1,000 iterations without collisions', () => {
    const set = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const id = generateUUID();
      expect(set.has(id)).toBe(false);
      set.add(id);
    }
    expect(set.size).toBe(1000);
  });

  it('falls back gracefully when crypto.randomUUID throws', () => {
    const originalDesc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    try {
      Object.defineProperty(globalThis, 'crypto', {
        value: {
          randomUUID: () => {
            throw new Error('Native randomUUID failed');
          },
          getRandomValues: (buf: Uint8Array) => {
            for (let i = 0; i < buf.length; i++) buf[i] = i * 16;
            return buf;
          },
        },
        configurable: true,
        writable: true,
      });

      const id = generateUUID();
      expect(id).toMatch(UUID_V4_REGEX);
    } finally {
      if (originalDesc) {
        Object.defineProperty(globalThis, 'crypto', originalDesc);
      }
    }
  });

  it('fails closed when crypto is completely unavailable', () => {
    const originalDesc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    try {
      Object.defineProperty(globalThis, 'crypto', {
        value: undefined,
        configurable: true,
        writable: true,
      });

      expect(() => generateUUID()).toThrow(
        'Secure random number generation is unavailable.',
      );
    } finally {
      if (originalDesc) {
        Object.defineProperty(globalThis, 'crypto', originalDesc);
      }
    }
  });
});
