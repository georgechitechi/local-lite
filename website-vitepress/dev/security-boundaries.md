---
title: Security Boundaries
description: Client vs server trust boundaries, SQLCipher and AES-256-GCM protections, OAuth PKCE, and redaction guidelines.
---

# Security Boundaries & Threat Model

This document clarifies what `local-lite` protects, what remains the host application's responsibility, and how trust boundaries are enforced.

## Trust Boundaries

| Boundary | Protected by `local-lite` | Host App Responsibility |
| --- | --- | --- |
| **Local SQLite database** | Optional SQLCipher key (`sqlCipherKey`) + optional AES-256-GCM field encryption (`FieldEncryptor`). | Store encryption keys in OS-backed secure storage (Keychain / Keystore / KMS), never hardcoded in source. |
| **Sync server endpoints** | Constant-time `timingSafeEqual` secret checks, `maxRequestBytes` enforcement (including post-gzip decompression bomb caps), `scopeId` required on SSE streams by default, parameterized SQL queries. | Terminate TLS/HTTPS, enforce tenant/user authorization in `authHandler`, rotate secrets. |
| **Local Auth (`client.auth`)** | Salted PBKDF2-SHA256 password hashing, per-account failed-attempt lockout, atomic OTP verification attempts. | Suitable for offline/single-device auth or pairing with a remote auth exchange (`remoteAuthHandler`); do not trust client-side roles on the server without server-side verification. |
| **Encrypted Backups** | Authenticated AES-256-GCM with random salt/IV per archive and bounded PBKDF2 iterations (`MAX_PBKDF2_ITERATIONS = 2_000_000` to prevent CPU DoS). | Passphrase strength, key recovery policy, and cloud bucket IAM permissions. |
| **OAuth Clients** | PKCE S256 + CSPRNG `state` validation on Google/Microsoft/GitHub/Apple flows. | Persist tokens in secure storage (`storage` / `tokenStore`), validate redirect URIs in provider consoles. |
| **Payment Webhooks** | HMAC signature verification + atomic `claimFinal` idempotency guard against replay/race conditions. | Protect webhook secrets and keep server endpoints behind HTTPS. |

## What AES-256-GCM Field Encryption Protects (and Does Not)

- **Protects:** Confidentiality and integrity of encrypted column values at rest in SQLite and in transit to remote storage (each write uses a fresh random 96-bit IV).
- **Does not protect:** Table names, primary keys, unencrypted columns, row counts, or timestamps; SQL `WHERE` / `ORDER BY` cannot index encrypted ciphertext directly.

## Logging & Diagnostics Redaction

- Never log raw passwords, OAuth access/refresh tokens, encryption keys, or `Authorization` headers.
- Production deployments should set `logger: false` or provide a redacted `CustomLogger`.
