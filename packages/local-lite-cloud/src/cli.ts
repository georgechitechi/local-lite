#!/usr/bin/env node
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import path from 'node:path';
import { createCloudControlPlane } from './control-plane.js';

async function readBody(request: IncomingMessage): Promise<Buffer | undefined> {
  if (request.method === 'GET' || request.method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function headersFrom(request: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value)
      headers.set(name, Array.isArray(value) ? value.join(', ') : value);
  }
  return headers;
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  host: string,
  cloud: ReturnType<typeof createCloudControlPlane>,
): Promise<void> {
  const body = await readBody(request);
  const url = `http://${host}${request.url || '/'}`;
  const webRequest = new Request(url, {
    method: request.method || 'GET',
    headers: headersFrom(request),
    body: body ? (new Uint8Array(body) as unknown as BodyInit) : undefined,
  });
  const webResponse = await cloud.fetch(webRequest);
  response.statusCode = webResponse.status;
  webResponse.headers.forEach((value, name) => response.setHeader(name, value));
  response.end(Buffer.from(await webResponse.arrayBuffer()));
}

export async function startCloudServer(): Promise<void> {
  const serverModule = (await import('local-lite-server')) as any;
  const { createDatabase, loadSettings } = serverModule;
  const databasePath = path.resolve(
    process.env.LOCAL_LITE_CLOUD_DB_PATH ||
      process.env.DB_PATH ||
      './local-lite-cloud.sqlite',
  );
  const settings = loadSettings({
    ...process.env,
    DB_DIALECT: process.env.DB_DIALECT || 'sqlite',
    DB_PATH: databasePath,
    SERVER_API_KEY:
      process.env.SERVER_API_KEY ||
      process.env.LOCAL_LITE_CLOUD_ADMIN_TOKEN ||
      'local-cloud-bootstrap-token',
  });
  const requireAuth = process.env.LOCAL_LITE_CLOUD_AUTH !== 'false';
  const adminToken =
    process.env.LOCAL_LITE_CLOUD_ADMIN_TOKEN || settings.apiKey;
  const port = Number(process.env.LOCAL_LITE_CLOUD_PORT || 8787);
  const host = process.env.LOCAL_LITE_CLOUD_HOST || '127.0.0.1';
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid LOCAL_LITE_CLOUD_PORT: ${port}`);
  }

  const database = await createDatabase(settings);
  const cloud = createCloudControlPlane({
    db: database.executor,
    adminToken,
    requireAuth,
  });
  await cloud.initialize();
  const server = createServer((request, response) => {
    void handleRequest(request, response, host, cloud).catch(() => {
      if (!response.headersSent)
        response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'Internal Server Error' }));
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });
  console.log(`[local-lite-cloud] database: ${databasePath}`);
  console.log(`[local-lite-cloud] listening on http://${host}:${port}`);

  const shutdown = async () => {
    server.close();
    await database.close();
  };
  process.once('SIGINT', () => void shutdown().finally(() => process.exit(0)));
  process.once('SIGTERM', () => void shutdown().finally(() => process.exit(0)));
}

if (process.argv[2] === 'start') {
  startCloudServer().catch((error) => {
    console.error('[local-lite-cloud] failed to start:', error);
    process.exitCode = 1;
  });
}
