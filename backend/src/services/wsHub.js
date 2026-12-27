import { WebSocketServer, WebSocket } from 'ws';
import db from '../db.js';

let wss = null;
let heartbeatTimer = null;

// Map<matchId, Set<WebSocket>>
const rooms = new Map();

const findMatchStmt = db.prepare('SELECT id FROM matches WHERE id = ?');
const getMissedBallsStmt = db.prepare(`
  SELECT id, match_id, seq, innings, "over", ball, runs, extras, extra_type,
         is_legal, is_wicket, batsman, bowler, commentary, created_at
  FROM balls
  WHERE match_id = ? AND seq > ?
  ORDER BY seq ASC
`);

function getOrCreateRoom(matchId) {
  let room = rooms.get(matchId);
  if (!room) {
    room = new Set();
    rooms.set(matchId, room);
  }
  return room;
}

function removeFromRoom(matchId, ws) {
  const room = rooms.get(matchId);
  if (!room) return;
  room.delete(ws);
  if (room.size === 0) {
    rooms.delete(matchId);
  }
}

export function broadcast(matchId, payload) {
  const room = rooms.get(matchId);
  if (!room || room.size === 0) return 0;

  const serialized = JSON.stringify(payload);
  let sent = 0;

  for (const client of room) {
    if (client.readyState !== WebSocket.OPEN) continue;
    try {
      client.send(serialized);
      sent += 1;
    } catch {
      // Ignore broken client write; close handler will clean up
    }
  }

  return sent;
}

export function broadcastBall(matchId, ball) {
  const room = rooms.get(matchId);
  if (!room || room.size === 0) return 0;

  const payload = {
    type: 'ball',
    ...ball,
    seq: Number(ball.seq),
  };
  const serialized = JSON.stringify(payload);
  let sent = 0;

  for (const client of room) {
    if (client.readyState !== WebSocket.OPEN) continue;
    // Prevent duplicate delivery if client already received this seq during replay
    if (typeof client.lastSentSeq === 'number' && payload.seq <= client.lastSentSeq) {
      continue;
    }
    try {
      client.send(serialized);
      client.lastSentSeq = payload.seq;
      sent += 1;
    } catch {
      // Cleanup happens on close/error
    }
  }

  return sent;
}

export function getRoomCount(matchId) {
  const room = rooms.get(matchId);
  return room ? room.size : 0;
}

export function initWsHub(server, { getScoreboard } = {}) {
  wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    } catch {
      socket.destroy();
      return;
    }

    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    const matchId = (url.searchParams.get('matchId') || 'demo').trim();
    const sinceRaw = url.searchParams.get('since');
    const parsedSince = Number.parseInt(sinceRaw ?? '0', 10);
    const since = Number.isFinite(parsedSince) && parsedSince >= 0 ? parsedSince : 0;

    const match = findMatchStmt.get(matchId);
    if (!match) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.matchId = matchId;
      ws.lastSentSeq = since;
      ws.isAlive = true;

      ws.on('pong', () => {
        ws.isAlive = true;
      });

      ws.on('error', () => {
        removeFromRoom(matchId, ws);
      });

      ws.on('close', () => {
        removeFromRoom(matchId, ws);
      });

      // 1. Replay all missed balls synchronously from SQLite first (no gaps, no duplicates).
      // Because better-sqlite3 is synchronous on the single event loop thread, no live ball
      // can be interleaved between this query and room subscription below.
      try {
        const missedBalls = getMissedBallsStmt.all(matchId, since);
        for (const ball of missedBalls) {
          if (ws.readyState !== WebSocket.OPEN) break;
          ws.send(
            JSON.stringify({
              type: 'ball',
              ...ball,
              seq: Number(ball.seq),
            })
          );
          ws.lastSentSeq = Number(ball.seq);
        }
      } catch (err) {
        console.error('WS replay error:', err);
      }

      // 2. Only after replay completes, subscribe socket to the live room broadcast.
      if (ws.readyState === WebSocket.OPEN) {
        getOrCreateRoom(matchId).add(ws);

        if (typeof getScoreboard === 'function') {
          try {
            const scoreboard = getScoreboard(matchId);
            if (scoreboard) {
              ws.send(
                JSON.stringify({
                  type: 'scoreboard',
                  matchId,
                  scoreboard,
                })
              );
            }
          } catch (err) {
            console.error('WS initial scoreboard error:', err);
          }
        }
      }
    });
  });

  heartbeatTimer = setInterval(() => {
    if (!wss) return;
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        removeFromRoom(ws.matchId, ws);
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        removeFromRoom(ws.matchId, ws);
        ws.terminate();
      }
    }
  }, 30_000);
  heartbeatTimer.unref?.();

  return wss;
}

export function closeWsHub() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  rooms.clear();
  if (wss) {
    for (const client of wss.clients) {
      try {
        client.close();
      } catch {
        // Ignore close errors during shutdown
      }
    }
    wss.close();
    wss = null;
  }
}
