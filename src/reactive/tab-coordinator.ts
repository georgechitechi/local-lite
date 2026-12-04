import type { TableChangeEvent } from '../core/types.js';
import type { EventEmitter } from '../reactive/event-emitter.js';
import { generateUUID } from '../utils/uuid.js';

export interface BroadcastChannelLike {
  postMessage(message: unknown): void;
  addEventListener?(
    type: 'message',
    listener: (event: { data: unknown }) => void,
  ): void;
  removeEventListener?(
    type: 'message',
    listener: (event: { data: unknown }) => void,
  ): void;
  onmessage?: ((event: any) => any) | null;
  close(): void;
}

export interface TabSyncClientLike {
  events: EventEmitter;
  syncWorker: {
    start(): void;
    stop(): void;
    pause?(): void;
    resume?(): void;
  };
}

export interface TabCoordinatorOptions {
  /** Channel name shared by all tabs of the same database. Default: 'local-lite-tabs'. */
  channelName?: string;
  /** Tables whose local/remote events should be mirrored across tabs. */
  tables: string[];
  /** Heartbeat interval (ms) for leader liveness when Web Locks is unavailable. Default: 2500. */
  heartbeatMs?: number;
  /** Optional BroadcastChannel override (useful for tests or custom transports). */
  channel?: BroadcastChannelLike;
  /** Callback fired whenever leadership state changes. */
  onLeaderChange?: (isLeader: boolean) => void;
}

interface TabMessage {
  type: 'table-change' | 'leader-heartbeat' | 'leader-resign';
  senderId: string;
  tableName?: string;
  event?: TableChangeEvent;
  timestamp?: number;
}

/**
 * Coordinates multiple browser tabs sharing the same local SQLite/OPFS database:
 * - Elects a single leader tab to run `syncWorker.start()` (preventing duplicate polling/locks).
 * - Mirrors table change events across tabs over `BroadcastChannel` so follower UIs stay live.
 */
export class TabCoordinator {
  readonly tabId = generateUUID();
  private channel: BroadcastChannelLike | null = null;
  private isLeaderFlag = false;
  private started = false;
  private lastLeaderHeartbeat = 0;
  private heartbeatTimer?: ReturnType<typeof setInterval>;
  private unsubscribers: Array<() => void> = [];
  private messageListener?: (ev: { data: unknown }) => void;
  private suppressingInbound = false;
  private readonly channelName: string;
  private readonly heartbeatMs: number;

  constructor(
    private readonly client: TabSyncClientLike,
    private readonly options: TabCoordinatorOptions,
  ) {
    this.channelName = options.channelName ?? 'local-lite-tabs';
    this.heartbeatMs = Math.max(250, options.heartbeatMs ?? 2500);
  }

  get isLeader(): boolean {
    return this.isLeaderFlag;
  }

  start(): void {
    if (this.started) return;
    this.started = true;

    if (this.options.channel) {
      this.channel = this.options.channel;
    } else if (typeof BroadcastChannel === 'function') {
      this.channel = new BroadcastChannel(this.channelName);
    }

    // Mirror outgoing table mutations from this tab to sibling tabs
    for (const tableName of this.options.tables) {
      const unsub = this.client.events.on(
        tableName,
        (event: TableChangeEvent) => {
          if (this.suppressingInbound || !this.channel) return;
          const msg: TabMessage = {
            type: 'table-change',
            senderId: this.tabId,
            tableName,
            event,
          };
          this.channel.postMessage(msg);
        },
      );
      this.unsubscribers.push(unsub);
    }

    if (this.channel) {
      this.messageListener = (ev: { data: unknown }) => {
        this.handleMessage(ev.data as TabMessage);
      };
      if (typeof this.channel.addEventListener === 'function') {
        this.channel.addEventListener('message', this.messageListener);
      } else {
        this.channel.onmessage = this.messageListener;
      }
    }

    // Become leader immediately if no BroadcastChannel exists or no leader heartbeat arrives
    if (!this.channel) {
      this.setLeader(true);
      return;
    }

    // Check liveness & claim leadership if no leader is active
    this.lastLeaderHeartbeat = 0;
    this.claimLeadership();
    this.heartbeatTimer = setInterval(() => {
      if (this.isLeaderFlag) {
        this.channel?.postMessage({
          type: 'leader-heartbeat',
          senderId: this.tabId,
          timestamp: Date.now(),
        } satisfies TabMessage);
      } else if (Date.now() - this.lastLeaderHeartbeat > this.heartbeatMs * 2) {
        this.claimLeadership();
      }
    }, this.heartbeatMs);
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;

    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }

    if (this.isLeaderFlag && this.channel) {
      try {
        this.channel.postMessage({
          type: 'leader-resign',
          senderId: this.tabId,
        } satisfies TabMessage);
      } catch {
        // ignore closed channel
      }
    }

    this.setLeader(false);

    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];

    if (this.channel) {
      if (
        this.messageListener &&
        typeof this.channel.removeEventListener === 'function'
      ) {
        this.channel.removeEventListener('message', this.messageListener);
      } else {
        this.channel.onmessage = null;
      }
      if (!this.options.channel) {
        this.channel.close();
      }
      this.channel = null;
    }
  }

  private claimLeadership(): void {
    this.setLeader(true);
    this.channel?.postMessage({
      type: 'leader-heartbeat',
      senderId: this.tabId,
      timestamp: Date.now(),
    } satisfies TabMessage);
  }

  private setLeader(next: boolean): void {
    if (this.isLeaderFlag === next) return;
    this.isLeaderFlag = next;
    if (next) {
      this.client.syncWorker.start();
    } else {
      this.client.syncWorker.stop();
    }
    this.options.onLeaderChange?.(next);
  }

  private handleMessage(msg: TabMessage): void {
    if (
      !this.started ||
      !msg ||
      typeof msg !== 'object' ||
      msg.senderId === this.tabId
    ) {
      return;
    }

    if (msg.type === 'table-change' && msg.tableName && msg.event) {
      this.suppressingInbound = true;
      try {
        this.client.events.emit(msg.tableName, msg.event);
      } finally {
        this.suppressingInbound = false;
      }
      return;
    }

    if (msg.type === 'leader-heartbeat') {
      this.lastLeaderHeartbeat = Date.now();
      // Deterministic tie-breaker if two tabs claimed leadership simultaneously
      if (this.isLeaderFlag) {
        if (msg.senderId < this.tabId) {
          this.setLeader(false);
        } else {
          // Assert our lower-ID leadership immediately so the other tab steps down
          this.channel?.postMessage({
            type: 'leader-heartbeat',
            senderId: this.tabId,
            timestamp: Date.now(),
          } satisfies TabMessage);
        }
      }
      return;
    }

    if (msg.type === 'leader-resign' && !this.isLeaderFlag && this.started) {
      this.claimLeadership();
    }
  }
}
