import { EventEmitter } from 'node:events';

export type SyncChangeOperation = 'insert' | 'patch' | 'remove';

export interface SyncChangeEvent {
  scopeId: string;
  tableName: string;
  checkpoint: number;
  rowId?: string;
  op?: SyncChangeOperation;
  changedCols?: string[];
}

export interface SyncEventBroker {
  publish(event: SyncChangeEvent): void;
  subscribe(listener: (event: SyncChangeEvent) => void): () => void;
}

export function createSyncEventBroker(): SyncEventBroker {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);

  return {
    publish(event: SyncChangeEvent): void {
      if (!event.scopeId) return;
      emitter.emit('change', event);
    },
    subscribe(listener: (event: SyncChangeEvent) => void): () => void {
      emitter.on('change', listener);
      return () => {
        emitter.off('change', listener);
      };
    },
  };
}

export interface SyncEventsEndpointOptions {
  broker: SyncEventBroker;
  authenticate: (request: Request) => Promise<boolean>;
  scopeQueryParam?: string;
  heartbeatMs?: number;
  /**
   * When false (default), requests without a non-empty scope query parameter
   * are rejected with 400 to prevent accidental cross-tenant event leaks.
   */
  allowGlobalStream?: boolean;
}

export function createSyncEventsHandler(
  options: SyncEventsEndpointOptions,
): (request: Request) => Promise<Response> {
  const scopeParam = options.scopeQueryParam ?? 'scopeId';
  const heartbeatMs = options.heartbeatMs ?? 25_000;
  const allowGlobalStream = options.allowGlobalStream === true;

  return async (request: Request): Promise<Response> => {
    if (request.method.toUpperCase() !== 'GET') {
      return Response.json({ error: 'Method Not Allowed' }, { status: 405 });
    }
    const ok = await options.authenticate(request);
    if (!ok) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const url = new URL(request.url);
    const filterScope = url.searchParams.get(scopeParam)?.trim() || '';
    if (!filterScope && !allowGlobalStream) {
      return Response.json(
        { error: `Missing required "${scopeParam}" query parameter.` },
        { status: 400 },
      );
    }
    const encoder = new TextEncoder();
    let cleanup: (() => void) | null = null;

    const stream = new ReadableStream({
      start(controller) {
        const send = (chunk: string) => {
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            cleanup?.();
          }
        };

        send(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

        const unsubscribe = options.broker.subscribe((event) => {
          if (filterScope && event.scopeId !== filterScope) return;
          send(`data: ${JSON.stringify(event)}\n\n`);
        });

        const heartbeat = setInterval(() => {
          send(': keep-alive\n\n');
        }, heartbeatMs);

        cleanup = () => {
          clearInterval(heartbeat);
          unsubscribe();
          cleanup = null;
        };

        if (request.signal.aborted) {
          cleanup();
        } else {
          request.signal.addEventListener('abort', () => cleanup?.(), {
            once: true,
          });
        }
      },
      cancel() {
        cleanup?.();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  };
}
