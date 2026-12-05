/**
 * Lightweight serialized async write/transaction queue with a 0-overhead idle fast path.
 * Shared across local SQLite adapters to prevent concurrent transaction interleaving.
 */
export class AsyncWriteQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private pending = 0;

  get isIdle(): boolean {
    return this.pending === 0;
  }

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      try {
        return await task();
      } finally {
        this.pending -= 1;
      }
    };
    const wasIdle = this.pending === 0;
    this.pending += 1;
    const next = wasIdle ? run() : this.tail.then(run, run);
    this.tail = next.catch(() => {});
    return next;
  }

  async drain(): Promise<void> {
    await this.tail;
  }
}
