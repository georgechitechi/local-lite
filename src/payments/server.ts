import crypto from 'node:crypto';
import { quoteIdent, type SqlExecutor } from '../server/sqlDialect.js';
import { createSignedToken, verifySignedToken } from '../keys/signed-token.js';
import type { PaymentRegistry } from './registry.js';
import type {
  PaymentInitiateInput,
  PaymentReservationRecord,
  PaymentReservationStore,
  PaymentWebhookResult,
  PaymentIntentPayload,
} from './types.js';

export function createPaymentIntentToken(
  payload: PaymentIntentPayload,
  secret: string,
  expiresInMs = 15 * 60 * 1000,
): string {
  return createSignedToken({ payload, secret, expiresInMs });
}

export function verifyPaymentIntentToken(
  token: string,
  secret: string,
): PaymentIntentPayload | null {
  const result = verifySignedToken<PaymentIntentPayload>(token, secret, {
    clockSkewSeconds: 5,
  });
  if (!result.valid || !result.payload) return null;
  const payload = result.payload;
  if (
    typeof payload.actionId !== 'string' ||
    !payload.actionId ||
    typeof payload.amount !== 'number' ||
    !Number.isFinite(payload.amount) ||
    payload.amount <= 0 ||
    typeof payload.currency !== 'string' ||
    !/^[A-Z]{3}$/.test(payload.currency)
  ) {
    return null;
  }
  return payload;
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function createCallbackToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * In-memory PaymentReservationStore useful for testing and prototypes.
 */
export function createMemoryPaymentStore(): PaymentReservationStore {
  const byActionId = new Map<string, PaymentReservationRecord>();

  return {
    async findByActionId(actionId) {
      return byActionId.get(actionId) ?? null;
    },
    async findByCallbackHash(callbackHash) {
      for (const record of byActionId.values()) {
        if (record.callbackHash === callbackHash) return record;
      }
      return null;
    },
    async findByProviderRef(providerRef) {
      for (const record of byActionId.values()) {
        if (record.providerRef === providerRef) return record;
      }
      return null;
    },
    async reserve(record) {
      if (byActionId.has(record.actionId)) {
        throw new Error(`Action ID "${record.actionId}" is already reserved.`);
      }
      byActionId.set(record.actionId, { ...record });
    },
    async markPending(actionId, update) {
      const existing = byActionId.get(actionId);
      if (!existing) return;
      byActionId.set(actionId, {
        ...existing,
        status: 'pending',
        providerRef: update.providerRef ?? existing.providerRef,
        customerMessage: update.customerMessage ?? existing.customerMessage,
      });
    },
    async markFinal(actionId, status, error = null) {
      const existing = byActionId.get(actionId);
      if (!existing) return;
      byActionId.set(actionId, {
        ...existing,
        status,
        error,
      });
    },
  };
}

/**
 * SQL-backed PaymentReservationStore for MySQL and PostgreSQL servers.
 */
export function createSqlPaymentStore(
  executor: SqlExecutor,
  tableName = '_payment_requests',
): PaymentReservationStore {
  const table = quoteIdent(tableName, executor.dialect);
  const uniqueActionIndex = quoteIdent(
    `${tableName}_action_id_uq`,
    executor.dialect,
  );
  const PAYMENT_COLUMNS =
    'action_id, user_id, provider, currency, phone, email, amount, callback_hash, status, checkout_id, customer_message, error';
  const mapRow = (row: any): PaymentReservationRecord | null => {
    if (!row) return null;
    return {
      actionId: String(row.action_id),
      provider: (row.provider ||
        'manual') as PaymentReservationRecord['provider'],
      amount: Number(row.amount),
      currency: String(row.currency || ''),
      userId: row.user_id ? String(row.user_id) : undefined,
      phone: row.phone ? String(row.phone) : undefined,
      email: row.email ? String(row.email) : undefined,
      callbackHash: String(row.callback_hash),
      status: row.status,
      providerRef: row.checkout_id ? String(row.checkout_id) : undefined,
      customerMessage: row.customer_message
        ? String(row.customer_message)
        : undefined,
      error: row.error ? String(row.error) : null,
    };
  };

  return {
    async ensureSchema() {
      if (executor.dialect === 'mysql') {
        try {
          await executor.execute(
            `CREATE UNIQUE INDEX ${uniqueActionIndex} ON ${table} (action_id)`,
          );
        } catch (err: any) {
          const msg = String(err?.message ?? '');
          const code = err?.code ?? err?.errno;
          if (
            code !== 'ER_DUP_KEYNAME' &&
            code !== 1061 &&
            !msg.includes('Duplicate key name')
          ) {
            throw err;
          }
        }
        return;
      }
      await executor.execute(
        `CREATE UNIQUE INDEX IF NOT EXISTS ${uniqueActionIndex} ON ${table} (action_id)`,
      );
    },
    async findByActionId(actionId) {
      const rows = await executor.query(
        `SELECT ${PAYMENT_COLUMNS} FROM ${table} WHERE action_id = ? LIMIT 1`,
        [actionId],
      );
      return mapRow(rows[0]);
    },
    async findByCallbackHash(callbackHash) {
      const rows = await executor.query(
        `SELECT ${PAYMENT_COLUMNS} FROM ${table} WHERE callback_hash = ? LIMIT 1`,
        [callbackHash],
      );
      return mapRow(rows[0]);
    },
    async findByProviderRef(providerRef) {
      const rows = await executor.query(
        `SELECT ${PAYMENT_COLUMNS} FROM ${table} WHERE checkout_id = ? OR action_id = ? LIMIT 1`,
        [providerRef, providerRef],
      );
      return mapRow(rows[0]);
    },
    async reserve(record) {
      await executor.execute(
        `INSERT INTO ${table} (action_id, user_id, provider, currency, phone, email, amount, callback_hash, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          record.actionId,
          record.userId || '',
          record.provider,
          record.currency,
          record.phone || '',
          record.email || '',
          record.amount,
          record.callbackHash,
          record.status,
        ],
      );
    },
    async markPending(actionId, update) {
      await executor.execute(
        `UPDATE ${table} SET status = ?, checkout_id = ?, customer_message = ? WHERE action_id = ?`,
        [
          'pending',
          update.providerRef || actionId,
          update.customerMessage || '',
          actionId,
        ],
      );
    },
    async markFinal(actionId, status, error = null) {
      await executor.execute(
        `UPDATE ${table} SET status = ?, error = ? WHERE action_id = ?`,
        [status, error, actionId],
      );
    },
    async claimFinal(actionId, status, error = null) {
      const res: any = await executor.execute(
        `UPDATE ${table} SET status = ?, error = ? WHERE action_id = ? AND status NOT IN ('completed', 'failed')`,
        [status, error, actionId],
      );
      if (typeof res === 'number') return res > 0;
      const meta = Array.isArray(res) ? res[0] : res;
      const affected = Number(
        meta?.affectedRows ??
          meta?.changes ??
          meta?.rowsAffected ??
          meta?.rowCount ??
          0,
      );
      return affected > 0;
    },
  };
}

export interface PaymentServerHandlerOptions {
  registry: PaymentRegistry;
  store: PaymentReservationStore;
  callbackBaseUrl?: string;
  /** Authenticates administrative/status operations and trusted initiation. */
  authenticate?: (
    request: Request,
  ) => Promise<boolean | unknown> | boolean | unknown;
  /** Secret used to verify short-lived anonymous checkout intents. */
  paymentIntentSecret?: string;
  /** Local-only escape hatch; never enable on an internet-facing endpoint. */
  allowUnauthenticatedInitiation?: boolean;
  maxAmount?: number;
  allowedCurrencies?: string[];
  onCompleted?: (
    reservation: PaymentReservationRecord,
    webhook: PaymentWebhookResult,
  ) => Promise<void>;
  onReconcile?: (
    reservation: PaymentReservationRecord,
    request: Request,
  ) => Promise<Response>;
}

/**
 * Creates a framework-agnostic Fetch Request handler for idempotent payment
 * initiation and webhook/callback verification across registered providers.
 */
export function createPaymentServerHandler(
  options: PaymentServerHandlerOptions,
): (request: Request) => Promise<Response> {
  const {
    registry,
    store,
    callbackBaseUrl,
    onCompleted,
    onReconcile,
    authenticate,
    paymentIntentSecret,
    allowUnauthenticatedInitiation,
    maxAmount,
    allowedCurrencies,
  } = options;

  const verifyRequest = async (request: Request): Promise<boolean> => {
    if (!authenticate) return allowUnauthenticatedInitiation === true;
    return Boolean(await authenticate(request));
  };

  let storeReady: Promise<void> | null = null;
  const ensureStoreReady = async (): Promise<void> => {
    if (!options.store.ensureSchema) return;
    if (!storeReady) {
      storeReady = options.store.ensureSchema().catch((err) => {
        storeReady = null;
        throw err;
      });
    }
    await storeReady;
  };

  const activeCallbackActions = new Set<string>();

  const duplicateResponse = (existing: PaymentReservationRecord): Response =>
    Response.json({
      success: true,
      duplicate: true,
      status: existing.status,
      provider: existing.provider,
      actionId: existing.actionId,
      providerRef: existing.providerRef,
      customerMessage: existing.customerMessage,
    });

  async function handleInitiate(request: Request): Promise<Response> {
    await ensureStoreReady();
    const body: any = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return Response.json({ error: 'Invalid JSON payload.' }, { status: 400 });
    }
    const authenticated = await verifyRequest(request);
    let intent: PaymentIntentPayload | null = null;
    if (
      !authenticated &&
      paymentIntentSecret &&
      typeof body.paymentIntent === 'string'
    ) {
      intent = verifyPaymentIntentToken(
        body.paymentIntent,
        paymentIntentSecret,
      );
    }
    if (!authenticated && !intent) {
      return Response.json(
        { error: 'Payment authentication is required.' },
        { status: 401 },
      );
    }
    const actionId = intent?.actionId ?? body.actionId;
    const provider = body?.provider || 'manual';
    const amount = intent?.amount ?? Number(body?.amount);
    const currency = String(intent?.currency ?? body?.currency ?? '')
      .trim()
      .toUpperCase();

    if (
      typeof actionId !== 'string' ||
      !actionId ||
      actionId.length > 128 ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !currency ||
      (maxAmount !== undefined && amount > maxAmount) ||
      (allowedCurrencies && !allowedCurrencies.includes(currency))
    ) {
      return Response.json(
        {
          error: 'Valid actionId, provider, currency, and amount are required.',
        },
        { status: 400 },
      );
    }

    if (!registry.supports(provider, { currency, isOnline: true })) {
      return Response.json(
        { error: `Provider "${provider}" is not enabled for ${currency}.` },
        { status: 400 },
      );
    }

    const existing = await store.findByActionId(actionId);
    if (existing) {
      if (
        existing.provider !== provider ||
        existing.currency !== currency ||
        Number(existing.amount) !== amount
      ) {
        return Response.json(
          { error: 'Action ID is already in use.' },
          { status: 409 },
        );
      }
      if (!existing.providerRef && existing.status !== 'completed') {
        return Response.json(
          { error: 'Payment is already reserved. Reconcile before retrying.' },
          { status: 409 },
        );
      }
      return duplicateResponse(existing);
    }

    const callbackToken = createCallbackToken();
    const callbackUrl = callbackBaseUrl
      ? (() => {
          const url = new URL(callbackBaseUrl);
          url.searchParams.set('callback_token', callbackToken);
          url.searchParams.set('provider', provider);
          return url.toString();
        })()
      : body?.callbackUrl;

    const reservation: PaymentReservationRecord = {
      actionId,
      provider,
      currency,
      amount,
      userId: intent?.userId ?? body?.userId,
      phone: body?.phone,
      email: body?.email,
      callbackHash: sha256Hex(callbackToken),
      status: 'initializing',
      metadata: intent?.metadata ?? body?.metadata,
    };
    try {
      await store.reserve(reservation);
    } catch (error) {
      // A database unique constraint may win a concurrent reservation race.
      const raced = await store.findByActionId(actionId);
      if (
        raced &&
        raced.provider === provider &&
        raced.currency === currency &&
        Number(raced.amount) === amount
      ) {
        if (!raced.providerRef && raced.status !== 'completed') {
          return Response.json(
            {
              error: 'Payment is already reserved. Reconcile before retrying.',
            },
            { status: 409 },
          );
        }
        return duplicateResponse(raced);
      }
      throw error;
    }

    try {
      const input: PaymentInitiateInput = {
        actionId,
        provider,
        amount,
        currency,
        userId: intent?.userId ?? body?.userId,
        phone: body?.phone,
        email: body?.email,
        callbackUrl: intent?.callbackUrl ?? callbackUrl,
        returnUrl: intent?.returnUrl ?? body?.returnUrl,
        description: intent?.description ?? body?.description,
        metadata: intent?.metadata ?? body?.metadata,
      };
      const result = await registry.initiate(input);
      if (result.status === 'completed') {
        await store.markFinal(actionId, 'completed', null);
      } else {
        await store.markPending(actionId, {
          providerRef: result.providerRef,
          customerMessage: result.customerMessage,
        });
      }
      return Response.json(result);
    } catch (error) {
      await store
        .markFinal(
          actionId,
          'failed',
          error instanceof Error ? error.message : 'Initiation failed',
        )
        .catch(() => {});
      return Response.json(
        {
          error:
            error instanceof Error
              ? error.message
              : 'Payment initiation failed.',
        },
        { status: 502 },
      );
    }
  }

  async function handleCallback(request: Request): Promise<Response> {
    await ensureStoreReady();
    const url = new URL(request.url);
    const token = url.searchParams.get('callback_token');
    let reservation: PaymentReservationRecord | null = null;

    if (token && /^[a-f0-9]{64}$/.test(token) && store.findByCallbackHash) {
      reservation = await store.findByCallbackHash(sha256Hex(token));
    }

    const providerId =
      url.searchParams.get('provider') || reservation?.provider || '';
    const adapter = registry.getProvider(providerId);
    if (!adapter?.verifyWebhook) {
      return Response.json(
        { error: 'Unsupported payment callback provider.' },
        { status: 400 },
      );
    }

    const webhook = await adapter.verifyWebhook(request);
    if (!webhook.verified) {
      return Response.json(
        { error: webhook.error || 'Callback could not be verified.' },
        { status: 400 },
      );
    }

    if (!reservation && webhook.actionId) {
      reservation = await store.findByActionId(webhook.actionId);
    }
    if (!reservation && webhook.providerRef && store.findByProviderRef) {
      reservation = await store.findByProviderRef(webhook.providerRef);
    }
    if (!reservation) {
      return Response.json(
        { error: 'Payment reservation not found.' },
        { status: 404 },
      );
    }

    if (['completed', 'failed'].includes(reservation.status)) {
      return Response.json({ ResultCode: 0, ResultDesc: 'Already processed' });
    }

    if (activeCallbackActions.has(reservation.actionId)) {
      return Response.json({ ResultCode: 0, ResultDesc: 'Already processed' });
    }
    activeCallbackActions.add(reservation.actionId);

    try {
      if (webhook.status === 'completed') {
        if (
          typeof webhook.amount === 'number' &&
          Math.round(webhook.amount * 100) !==
            Math.round(reservation.amount * 100)
        ) {
          return Response.json(
            { error: 'Callback amount mismatch.' },
            { status: 400 },
          );
        }
        if (
          webhook.currency &&
          webhook.currency.toUpperCase() !== reservation.currency.toUpperCase()
        ) {
          return Response.json(
            { error: 'Callback currency mismatch.' },
            { status: 400 },
          );
        }
        if (store.claimFinal) {
          const claimed = await store.claimFinal(
            reservation.actionId,
            'completed',
            null,
          );
          if (!claimed) {
            return Response.json({
              ResultCode: 0,
              ResultDesc: 'Already processed',
            });
          }
          if (onCompleted) {
            await onCompleted(reservation, webhook);
          }
        } else {
          if (onCompleted) {
            await onCompleted(reservation, webhook);
          }
          await store.markFinal(reservation.actionId, 'completed', null);
        }
      } else if (webhook.status === 'failed') {
        if (store.claimFinal) {
          await store.claimFinal(
            reservation.actionId,
            'failed',
            webhook.error || 'Payment failed',
          );
        } else {
          await store.markFinal(
            reservation.actionId,
            'failed',
            webhook.error || 'Payment failed',
          );
        }
      }

      return Response.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    } finally {
      activeCallbackActions.delete(reservation.actionId);
    }
  }

  async function handleOptions(request: Request): Promise<Response> {
    const url = new URL(request.url);
    let currency = url.searchParams.get('currency') || undefined;
    let country = url.searchParams.get('country') || undefined;
    if (request.method === 'POST') {
      const body: any = await request.json().catch(() => null);
      currency = body?.currency || currency;
      country = body?.country || country;
    }
    return Response.json({
      options: registry.getAvailableOptions({
        currency,
        country,
        isOnline: true,
      }),
    });
  }

  async function handleStatus(request: Request): Promise<Response> {
    await ensureStoreReady();
    const url = new URL(request.url);
    const ref =
      url.searchParams.get('checkoutRequestId') ||
      url.searchParams.get('actionId') ||
      '';
    if (!ref) {
      return Response.json(
        { error: 'checkoutRequestId is required.' },
        { status: 400 },
      );
    }
    const row =
      (store.findByProviderRef ? await store.findByProviderRef(ref) : null) ??
      (await store.findByActionId(ref));
    if (!row) {
      return Response.json({ status: 'pending' });
    }
    return Response.json({
      status: row.status,
      error: row.error || undefined,
      amount: row.amount,
    });
  }

  async function handleReconcile(request: Request): Promise<Response> {
    await ensureStoreReady();
    if (!onReconcile) {
      return Response.json(
        { error: 'Payment reconciliation is not configured.' },
        { status: 501 },
      );
    }
    const body: any = await request.json().catch(() => null);
    const actionId = body?.actionId;
    if (typeof actionId !== 'string' || !actionId || actionId.length > 128) {
      return Response.json(
        { error: 'Valid actionId is required.' },
        { status: 400 },
      );
    }
    const reservation = await store.findByActionId(actionId);
    if (!reservation) {
      return Response.json(
        { error: 'Payment request not found.' },
        { status: 404 },
      );
    }
    return await onReconcile(reservation, request);
  }

  return async (request: Request): Promise<Response> => {
    const pathname = new URL(request.url).pathname;
    if (pathname.endsWith('/options')) {
      if (!['GET', 'POST'].includes(request.method)) {
        return Response.json({ error: 'Method Not Allowed' }, { status: 405 });
      }
      return handleOptions(request);
    }
    if (pathname.endsWith('/callback')) {
      if (request.method !== 'POST') {
        return Response.json({ error: 'Method Not Allowed' }, { status: 405 });
      }
      return handleCallback(request);
    }
    if (pathname.endsWith('/status') && request.method === 'GET') {
      if (!(await verifyRequest(request))) {
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
      }
      return handleStatus(request);
    }
    if (request.method !== 'POST') {
      return Response.json({ error: 'Method Not Allowed' }, { status: 405 });
    }
    if (pathname.endsWith('/reconcile')) {
      if (!(await verifyRequest(request))) {
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
      }
      return handleReconcile(request);
    }
    return handleInitiate(request);
  };
}
