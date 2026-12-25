import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { wsClientMessageSchema, wsQuerySchema } from '@krikbuzz/contracts';
import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { WebSocket, WebSocketServer } from 'ws';
import { ensureConnected, getRedisSubscriber } from '../plugins/redis.js';
import { getMatchChannel, type PublishedMatchEvent } from '../services/match-events.publisher.js';
import { createReplayService } from '../services/replay.service.js';

const MAX_BUFFERED_BYTES = 1 * 1024 * 1024; // 1 MiB slow-consumer threshold
const MAX_LIVE_BUFFER_SIZE = 500;
const HEARTBEAT_INTERVAL_MS = 15_000;

type SocketPhase = 'REPLAYING' | 'LIVE';

interface TrackedSocket {
  ws: WebSocket;
  matchId: string;
  phase: SocketPhase;
  lastSentSeq: number;
  isAlive: boolean;
  liveBuffer: PublishedMatchEvent[];
  gapRecovering: boolean;
}

export interface WsHubHandle {
  close(): Promise<void>;
  getConnectionCount(matchId?: string): number;
}

function safeSend(socket: TrackedSocket, payload: string): boolean {
  if (socket.ws.readyState !== WebSocket.OPEN) return false;
  if (socket.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
    socket.ws.close(1013, 'SLOW_CONSUMER: reconnect with since=<lastSeq>');
    return false;
  }
  socket.ws.send(payload);
  return true;
}

function sendJson(socket: TrackedSocket, event: object): boolean {
  return safeSend(socket, JSON.stringify(event));
}

export function attachWsHub(
  app: FastifyInstance,
  deps: {
    prisma: PrismaClient;
    subscriber?: Redis;
  },
): WsHubHandle {
  const wss = new WebSocketServer({ noServer: true });
  const replayService = createReplayService(deps.prisma);
  const subscriber = deps.subscriber ?? getRedisSubscriber();

  // matchId -> Set<TrackedSocket>
  const rooms = new Map<string, Set<TrackedSocket>>();
  // channel -> matchId
  const channelToMatch = new Map<string, string>();
  // Prevent concurrent subscribe races per match
  const subscribing = new Map<string, Promise<void>>();

  let closing = false;

  async function ensureSubscribed(matchId: string): Promise<void> {
    const channel = getMatchChannel(matchId);
    if (channelToMatch.has(channel)) return;

    const inflight = subscribing.get(channel);
    if (inflight) return inflight;

    const task = (async () => {
      await ensureConnected(subscriber);
      await subscriber.subscribe(channel);
      channelToMatch.set(channel, matchId);
    })().finally(() => {
      subscribing.delete(channel);
    });

    subscribing.set(channel, task);
    return task;
  }

  async function maybeUnsubscribe(matchId: string): Promise<void> {
    const room = rooms.get(matchId);
    if (room && room.size > 0) return;
    rooms.delete(matchId);

    const channel = getMatchChannel(matchId);
    if (!channelToMatch.has(channel)) return;
    channelToMatch.delete(channel);
    try {
      await subscriber.unsubscribe(channel);
    } catch {
      // Ignore during shutdown
    }
  }

  async function recoverGapAndForward(
    socket: TrackedSocket,
    targetEvent: PublishedMatchEvent,
  ): Promise<void> {
    if (socket.gapRecovering) {
      socket.liveBuffer.push(targetEvent);
      return;
    }
    socket.gapRecovering = true;
    socket.phase = 'REPLAYING';
    socket.liveBuffer.push(targetEvent);

    try {
      const targetSeq = targetEvent.type === 'ball' ? targetEvent.seq : undefined;
      const missed = await replayService.getBallsForReplay(socket.matchId, socket.lastSentSeq, {
        maxSeq: targetSeq !== undefined ? targetSeq - 1 : undefined,
      });

      for (const item of missed) {
        if (item.seq <= socket.lastSentSeq) continue;
        if (sendJson(socket, item)) {
          socket.lastSentSeq = item.seq;
        }
      }

      drainLiveBuffer(socket);
    } catch (error) {
      app.log.error({ err: error, matchId: socket.matchId }, 'WS gap recovery failed');
      socket.phase = 'LIVE';
      socket.liveBuffer.length = 0;
    } finally {
      socket.gapRecovering = false;
    }
  }

  function deliverLiveEvent(
    socket: TrackedSocket,
    event: PublishedMatchEvent,
    preSerialized?: string,
  ): void {
    if (socket.ws.readyState !== WebSocket.OPEN) return;

    if (socket.phase === 'REPLAYING') {
      if (socket.liveBuffer.length >= MAX_LIVE_BUFFER_SIZE) {
        socket.ws.close(1013, 'SLOW_CONSUMER: buffer overflow');
        return;
      }
      socket.liveBuffer.push(event);
      return;
    }

    if (event.type === 'ball') {
      // Strict dedup: never re-send a ball <= lastSentSeq
      if (event.seq <= socket.lastSentSeq) return;

      // Gap detected: recover missing balls from PostgreSQL before forwarding live ball
      if (event.seq > socket.lastSentSeq + 1) {
        void recoverGapAndForward(socket, event);
        return;
      }

      const sent = preSerialized
        ? safeSend(socket, preSerialized)
        : sendJson(socket, { ...event, replayed: false });
      if (sent) {
        socket.lastSentSeq = event.seq;
      }
      return;
    }

    if (preSerialized) {
      safeSend(socket, preSerialized);
    } else {
      sendJson(socket, event);
    }
  }

  function drainLiveBuffer(socket: TrackedSocket): void {
    // Sort buffered ball events by seq to guarantee strict ordering while preserving non-ball order
    while (socket.liveBuffer.length > 0 && socket.ws.readyState === WebSocket.OPEN) {
      const batch = socket.liveBuffer.splice(0, socket.liveBuffer.length);
      batch.sort((a, b) => {
        if (a.type === 'ball' && b.type === 'ball') return a.seq - b.seq;
        return 0;
      });

      for (const buffered of batch) {
        if (buffered.type === 'ball') {
          if (buffered.seq <= socket.lastSentSeq) continue;
          if (sendJson(socket, { ...buffered, replayed: false })) {
            socket.lastSentSeq = buffered.seq;
          }
        } else {
          sendJson(socket, buffered);
        }
      }
    }
    socket.phase = 'LIVE';
  }

  async function runReplay(socket: TrackedSocket, since: number): Promise<void> {
    try {
      const missed = await replayService.getBallsForReplay(socket.matchId, since);
      let count = 0;

      for (const item of missed) {
        if (socket.ws.readyState !== WebSocket.OPEN) return;
        if (item.seq <= socket.lastSentSeq) continue;
        if (sendJson(socket, item)) {
          socket.lastSentSeq = item.seq;
          count += 1;
        }
      }

      if (socket.ws.readyState !== WebSocket.OPEN) return;
      sendJson(socket, {
        type: 'replay_complete',
        matchId: socket.matchId,
        lastReplayedSeq: socket.lastSentSeq,
        count,
      });

      drainLiveBuffer(socket);
    } catch (error) {
      app.log.error({ err: error, matchId: socket.matchId }, 'WS replay failed');
      sendJson(socket, {
        type: 'error',
        code: 'REPLAY_FAILED',
        message: 'Failed to replay missed deliveries; reconnect with since=<lastSeq>.',
      });
      socket.ws.close(1011, 'REPLAY_FAILED');
    }
  }

  // Listen to Redis Pub/Sub messages across ALL API instances (G1)
  const onRedisMessage = (channel: string, rawMessage: string) => {
    const matchId = channelToMatch.get(channel);
    if (!matchId) return;
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return;

    let event: PublishedMatchEvent;
    try {
      event = JSON.parse(rawMessage) as PublishedMatchEvent;
    } catch {
      return;
    }

    // Pre-serialize once for all sockets in LIVE phase (critical for fan-out performance)
    const preSerialized = rawMessage;
    for (const socket of room) {
      deliverLiveEvent(socket, event, preSerialized);
    }
  };

  subscriber.on('message', onRedisMessage);

  // Heartbeat loop (ping every 15s, terminate dead sockets)
  const heartbeatTimer = setInterval(() => {
    for (const room of rooms.values()) {
      for (const socket of room) {
        if (!socket.isAlive) {
          socket.ws.terminate();
          continue;
        }
        socket.isAlive = false;
        if (socket.ws.readyState === WebSocket.OPEN) {
          socket.ws.ping();
        }
      }
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref();

  const onUpgrade = (req: IncomingMessage, headSocket: Duplex, head: Buffer) => {
    if (closing) {
      headSocket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      headSocket.destroy();
      return;
    }

    const reqUrl = new URL(req.url ?? '/', 'http://localhost');
    if (reqUrl.pathname !== '/ws') {
      headSocket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      headSocket.destroy();
      return;
    }

    const parsed = wsQuerySchema.safeParse({
      matchId: reqUrl.searchParams.get('matchId') ?? undefined,
      since: reqUrl.searchParams.get('since') ?? undefined,
      token: reqUrl.searchParams.get('token') ?? undefined,
    });

    wss.handleUpgrade(req, headSocket, head, (ws) => {
      void (async () => {
        if (!parsed.success) {
          ws.close(4000, 'INVALID_QUERY_PARAMS');
          return;
        }

        const { matchId, since } = parsed.data;
        const match = await deps.prisma.match.findUnique({
          where: { id: matchId },
          select: { id: true, currentCycle: true, currentSeq: true },
        });

        if (!match) {
          ws.close(4004, 'MATCH_NOT_FOUND');
          return;
        }

        const socket: TrackedSocket = {
          ws,
          matchId,
          phase: since !== undefined ? 'REPLAYING' : 'LIVE',
          lastSentSeq: since !== undefined ? since : match.currentSeq,
          isAlive: true,
          liveBuffer: [],
          gapRecovering: false,
        };

        // CRITICAL: Subscribe to Redis channel & register socket BEFORE querying replay balls
        let room = rooms.get(matchId);
        if (!room) {
          room = new Set();
          rooms.set(matchId, room);
        }
        room.add(socket);

        try {
          await ensureSubscribed(matchId);
        } catch (error) {
          room.delete(socket);
          app.log.error({ err: error, matchId }, 'Failed to subscribe Redis channel for WS');
          ws.close(1011, 'PUBSUB_UNAVAILABLE');
          return;
        }

        ws.on('pong', () => {
          socket.isAlive = true;
        });

        ws.on('message', (data) => {
          try {
            const raw = JSON.parse(String(data));
            const msg = wsClientMessageSchema.safeParse(raw);
            if (!msg.success) return;

            if (msg.data.type === 'ping') {
              sendJson(socket, { type: 'pong', ts: Date.now() });
            } else if (msg.data.type === 'resync') {
              socket.phase = 'REPLAYING';
              socket.lastSentSeq = msg.data.since;
              void runReplay(socket, msg.data.since);
            }
          } catch {
            // Ignore malformed client frames
          }
        });

        const cleanup = () => {
          const currentRoom = rooms.get(matchId);
          currentRoom?.delete(socket);
          void maybeUnsubscribe(matchId);
        };
        ws.on('close', cleanup);
        ws.on('error', cleanup);

        sendJson(socket, {
          type: 'connected',
          matchId,
          currentCycle: match.currentCycle,
          latestSeq: match.currentSeq,
          replayingFrom: since !== undefined ? since + 1 : null,
          serverTime: new Date().toISOString(),
        });

        if (since !== undefined) {
          await runReplay(socket, since);
        }
      })();
    });
  };

  app.server.on('upgrade', onUpgrade);

  return {
    getConnectionCount(matchId?: string): number {
      if (matchId) return rooms.get(matchId)?.size ?? 0;
      let total = 0;
      for (const room of rooms.values()) total += room.size;
      return total;
    },

    async close(): Promise<void> {
      closing = true;
      clearInterval(heartbeatTimer);
      app.server.off('upgrade', onUpgrade);
      subscriber.off('message', onRedisMessage);

      for (const room of rooms.values()) {
        for (const socket of room) {
          if (socket.ws.readyState === WebSocket.OPEN) {
            socket.ws.close(1012, 'SERVICE_RESTART');
          }
        }
      }
      rooms.clear();

      const channels = Array.from(channelToMatch.keys());
      channelToMatch.clear();
      if (channels.length > 0) {
        try {
          await subscriber.unsubscribe(...channels);
        } catch {
          // Ignore during shutdown
        }
      }

      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
    },
  };
}
