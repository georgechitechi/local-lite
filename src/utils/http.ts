import { timingSafeEqual } from './crypto.js';

/**
 * Builds a JSON HTTP Response with a UTF-8 `Content-Type` header.
 */
export function jsonResponse(
  data: unknown,
  statusOrInit: number | ResponseInit = 200,
): Response {
  const init: ResponseInit =
    typeof statusOrInit === 'number' ? { status: statusOrInit } : statusOrInit;
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json; charset=utf-8');
  }
  return new Response(JSON.stringify(data), {
    ...init,
    status: init.status ?? 200,
    headers,
  });
}

/**
 * Builds a standardized `{ error: message }` JSON HTTP Response.
 */
export function jsonError(
  message: string,
  statusOrInit: number | ResponseInit = 400,
): Response {
  const init: ResponseInit =
    typeof statusOrInit === 'number' ? { status: statusOrInit } : statusOrInit;
  return jsonResponse(
    { error: message },
    { ...init, status: init.status ?? 400 },
  );
}

/**
 * Builds standard CORS response headers for server endpoints.
 */
export function createCorsHeaders(
  origin: string | undefined,
  methods: string,
  allowHeaders: string,
): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': allowHeaders,
  };
}

/**
 * Constant-time verification of a shared secret via `Authorization: Bearer <secret>`
 * (or raw `Authorization` when `allowRawAuthorization` is true) or a custom secret header.
 */
export function verifySecretHeader(
  request: Request,
  secret: string,
  customHeaderName?: string,
  allowRawAuthorization = false,
): boolean {
  const authHeader = request.headers.get('authorization') || '';
  if (
    authHeader.startsWith('Bearer ') &&
    timingSafeEqual(authHeader.slice('Bearer '.length), secret)
  ) {
    return true;
  }
  if (
    allowRawAuthorization &&
    authHeader.length > 0 &&
    timingSafeEqual(authHeader, secret)
  ) {
    return true;
  }
  if (customHeaderName) {
    const customValue = request.headers.get(customHeaderName) || '';
    if (customValue.length > 0 && timingSafeEqual(customValue, secret)) {
      return true;
    }
  }
  return false;
}

/**
 * Reads and parses a JSON request body while enforcing a byte-length cap.
 */
export async function readBoundedJsonBody<T = any>(
  request: Request,
  maxBytes: number,
  headers?: Record<string, string>,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > maxBytes) {
    return {
      ok: false,
      response: Response.json(
        { error: 'Payload Too Large' },
        { status: 413, headers },
      ),
    };
  }
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > maxBytes) {
      return {
        ok: false,
        response: Response.json(
          { error: 'Payload Too Large' },
          { status: 413, headers },
        ),
      };
    }
    return { ok: true, data: JSON.parse(raw) as T };
  } catch {
    return {
      ok: false,
      response: Response.json(
        { error: 'Bad Request: Invalid JSON payload' },
        { status: 400, headers },
      ),
    };
  }
}
