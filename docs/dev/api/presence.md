---
title: Ephemeral Presence
description: Real-time, non-persisted presence channels for live cursors, typing indicators, and active record locks via local-lite/presence.
---

# Ephemeral Presence (`local-lite/presence`)

`PresenceChannel` provides ephemeral, non-persisted presence rooms for live cursors, typing indicators, online collaborators, and active record locks—backed by `BroadcastChannel` across browser tabs by default or any custom `PresenceTransport` (such as WebSockets).

## Using `client.presence(room)`

`LocalFirstClient` manages presence rooms automatically and disposes them cleanly on `client.close()`:

```ts
const room = client.presence<{ name: string; cursor?: number }>('doc:invoice-42');

room.join({ name: 'Alex', cursor: 0 });
room.updateState({ cursor: 128 });

const unsubscribe = room.subscribe((peers) => {
  console.log('Active peers:', peers);
});

// Clean up when leaving the screen
unsubscribe();
room.leave();
```

## Standalone `PresenceChannel` & Custom Transports

```ts
import {
  PresenceChannel,
  createBroadcastPresenceTransport,
  type PresenceTransport,
} from 'local-lite/presence';

// Custom WebSocket or realtime transport
const wsTransport: PresenceTransport = {
  send(message) {
    socket.send(JSON.stringify(message));
  },
  onMessage(handler) {
    const listener = (ev: MessageEvent) => handler(JSON.parse(ev.data));
    socket.addEventListener('message', listener);
    return () => socket.removeEventListener('message', listener);
  },
  close() {
    socket.close();
  },
};

const channel = new PresenceChannel<{ status: string }>({
  room: 'board:alpha',
  peerId: 'user-123',
  ttlMs: 30_000, // Stale peer eviction timeout (default: 30s)
  transport: wsTransport, // Omit to use createBroadcastPresenceTransport()
});

channel.join({ status: 'editing' });
```
