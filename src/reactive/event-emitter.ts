type EventCallback = (data: any) => void;

const ROW_SEP = ':row:';
const FIELD_SEP = ':field:';

export class EventEmitter {
  private listeners: Map<string, Set<EventCallback>> = new Map();
  private fineGrainedCount = 0;
  /** Maps "<tableName>:row:<rowId>" -> set of active "<tableName>:field:<rowId>:<col>" event keys. */
  private rowFieldKeys: Map<string, Set<string>> = new Map();

  on(event: string, callback: EventCallback): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
      if (event.includes(ROW_SEP) || event.includes(FIELD_SEP)) {
        this.fineGrainedCount += 1;
        const fieldIdx = event.indexOf(FIELD_SEP);
        if (fieldIdx > 0) {
          const rest = event.slice(fieldIdx + FIELD_SEP.length);
          const colSep = rest.lastIndexOf(':');
          if (colSep > 0) {
            const tableName = event.slice(0, fieldIdx);
            const rowId = rest.slice(0, colSep);
            const rowKey = `${tableName}${ROW_SEP}${rowId}`;
            let fkSet = this.rowFieldKeys.get(rowKey);
            if (!fkSet) {
              fkSet = new Set();
              this.rowFieldKeys.set(rowKey, fkSet);
            }
            fkSet.add(event);
          }
        }
      }
    }
    set.add(callback);

    return () => {
      this.off(event, callback);
    };
  }

  /** Subscribes in O(1) to mutations affecting a specific `(tableName, rowId)`. */
  onRow(tableName: string, rowId: string, callback: EventCallback): () => void {
    return this.on(`${tableName}${ROW_SEP}${rowId}`, callback);
  }

  /** Subscribes in O(1) to mutations affecting a specific `(tableName, rowId, field)`. */
  onField(
    tableName: string,
    rowId: string,
    field: string,
    callback: EventCallback,
  ): () => void {
    return this.on(`${tableName}${FIELD_SEP}${rowId}:${field}`, callback);
  }

  off(event: string, callback: EventCallback): void {
    const eventSet = this.listeners.get(event);
    if (eventSet) {
      eventSet.delete(callback);
      if (eventSet.size === 0) {
        this.listeners.delete(event);
        if (event.includes(ROW_SEP) || event.includes(FIELD_SEP)) {
          this.fineGrainedCount = Math.max(0, this.fineGrainedCount - 1);
          const fieldIdx = event.indexOf(FIELD_SEP);
          if (fieldIdx > 0) {
            const rest = event.slice(fieldIdx + FIELD_SEP.length);
            const colSep = rest.lastIndexOf(':');
            if (colSep > 0) {
              const rowKey = `${event.slice(0, fieldIdx)}${ROW_SEP}${rest.slice(0, colSep)}`;
              const fkSet = this.rowFieldKeys.get(rowKey);
              if (fkSet) {
                fkSet.delete(event);
                if (fkSet.size === 0) this.rowFieldKeys.delete(rowKey);
              }
            }
          }
        }
      }
    }
  }

  private dispatch(event: string, data: any): void {
    const eventSet = this.listeners.get(event);
    if (!eventSet) return;
    eventSet.forEach((callback) => {
      try {
        callback(data);
      } catch (err) {
        console.error('Emitter error:', err);
      }
    });
  }

  emit(event: string, data: any, options?: { skipBroadcast?: boolean }): void {
    this.dispatch(event, data);

    // Zero-overhead fast path: skip fine-grained key construction when no row/field listeners exist
    if (
      this.fineGrainedCount > 0 &&
      !event.includes(':') &&
      data &&
      typeof data === 'object' &&
      typeof data.rowId === 'string' &&
      data.rowId.length > 0
    ) {
      const rowKey = `${event}${ROW_SEP}${data.rowId}`;
      this.dispatch(rowKey, data);

      const activeFieldKeys = this.rowFieldKeys.get(rowKey);
      if (activeFieldKeys && activeFieldKeys.size > 0) {
        if (data.operation === 'DELETE' || !data.payload) {
          for (const fk of activeFieldKeys) {
            this.dispatch(fk, data);
          }
        } else if (typeof data.payload === 'object') {
          const prefix = `${event}${FIELD_SEP}${data.rowId}:`;
          for (const col of Object.keys(data.payload)) {
            const fk = `${prefix}${col}`;
            if (activeFieldKeys.has(fk)) {
              this.dispatch(fk, data);
            }
          }
        }
      }
    }

    if (!options?.skipBroadcast && this.broadcastChannel) {
      try {
        this.broadcastChannel.postMessage({
          sourceTabId: this.tabId,
          event,
          data,
        });
      } catch {
        // Ignore serialization errors for non-cloneable payloads
      }
    }
  }

  private broadcastChannel: BroadcastChannel | null = null;
  private tabId: string = Math.random().toString(36).slice(2);

  /**
   * Bridges emitted events across browser tabs/windows via BroadcastChannel.
   * No-ops safely in environments without BroadcastChannel (Node, React Native).
   * @deprecated Prefer `TabCoordinator` for multi-tab apps, which adds single-leader `SyncWorker` election alongside cross-tab event mirroring.
   */
  enableCrossTab(channelName: string = 'local-lite-events'): () => void {
    const BC = (globalThis as any).BroadcastChannel;
    if (typeof BC !== 'function') {
      return () => {};
    }
    if (this.broadcastChannel) {
      this.broadcastChannel.close();
    }
    const channel: BroadcastChannel = new BC(channelName);
    this.broadcastChannel = channel;
    channel.onmessage = (msg: MessageEvent) => {
      const payload = msg?.data;
      if (
        payload &&
        payload.sourceTabId !== this.tabId &&
        typeof payload.event === 'string'
      ) {
        this.emit(payload.event, payload.data, { skipBroadcast: true });
      }
    };
    return () => {
      if (this.broadcastChannel === channel) {
        this.broadcastChannel = null;
      }
      channel.close();
    };
  }
}
