/**
 * Zero-dependency gzip compression/decompression using standard Web/Node Streams
 * (`CompressionStream` / `DecompressionStream`).
 */

export class PayloadTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(
      `Decompressed payload exceeds maximum allowed size (${maxBytes} bytes).`,
    );
    this.name = 'PayloadTooLargeError';
  }
}

export function supportsGzipStreams(): boolean {
  return (
    typeof CompressionStream === 'function' &&
    typeof DecompressionStream === 'function'
  );
}

async function readStreamBounded(
  stream: ReadableStream<Uint8Array>,
  maxBytes?: number,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (maxBytes !== undefined && total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function gzipEncode(
  input: string | Uint8Array,
): Promise<Uint8Array> {
  if (!supportsGzipStreams()) {
    throw new Error(
      'CompressionStream("gzip") is not available in this runtime.',
    );
  }
  const bytes =
    typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  const writePromise = writer
    .write(bytes as BufferSource)
    .then(() => writer.close());
  const [encoded] = await Promise.all([
    readStreamBounded(cs.readable),
    writePromise,
  ]);
  return encoded;
}

export async function gzipDecode(
  input: Uint8Array,
  maxBytes?: number,
): Promise<Uint8Array> {
  if (!supportsGzipStreams()) {
    throw new Error(
      'DecompressionStream("gzip") is not available in this runtime.',
    );
  }
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  const writePromise = writer
    .write(input as BufferSource)
    .then(() => writer.close())
    .catch(() => {
      // Downstream read may cancel early on maxBytes overflow
    });
  const decoded = await readStreamBounded(ds.readable, maxBytes);
  await writePromise;
  return decoded;
}
