import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';

const TEST_PORT = 4199;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws`;
const TEST_DB_PATH = path.join(os.tmpdir(), `krikbuzz-test-${Date.now()}.db`);

let serverProc;
let fanToken;
let adminToken;

async function waitForHealth(timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return;
    } catch {
      // Wait for server startup
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Backend server did not become healthy in time');
}

async function api(route, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${route}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

before(async () => {
  serverProc = spawn(process.execPath, ['src/server.js'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      DB_PATH: TEST_DB_PATH,
      DISABLE_SIMULATOR: '1',
      GEMINI_API_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  await waitForHealth();
});

after(async () => {
  if (serverProc && !serverProc.killed) {
    serverProc.kill('SIGTERM');
    await new Promise((resolve) => {
      serverProc.once('exit', resolve);
      setTimeout(resolve, 2000).unref();
    });
  }
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${TEST_DB_PATH}${suffix}`;
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
});

describe('Krikbuzz Live contract tests', () => {
  it('GET /api/health returns ok', async () => {
    const { status, data } = await api('/api/health');
    assert.equal(status, 200);
    assert.deepEqual(data, { status: 'ok' });
  });

  it('supports signup, login, and server-side RBAC on /simulate', async () => {
    const signup = await api('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Test Fan',
        email: 'fan@example.com',
        password: 'password123',
      },
    });
    assert.equal(signup.status, 201);
    assert.equal(signup.data.user.role, 'fan');
    assert.ok(signup.data.token);
    fanToken = signup.data.token;

    const fanLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'fan@example.com', password: 'password123' },
    });
    assert.equal(fanLogin.status, 200);
    assert.ok(fanLogin.data.token);

    const adminLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@krikbuzz.live', password: 'admin123' },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'admin');
    adminToken = adminLogin.data.token;

    // Fan must be forbidden (403)
    const forbidden = await api('/api/matches/demo/simulate', {
      method: 'POST',
      token: fanToken,
    });
    assert.equal(forbidden.status, 403);

    // Admin must succeed (200)
    const simulated = await api('/api/matches/demo/simulate', {
      method: 'POST',
      body: { runs: 4, extras: 0, extra_type: null, is_legal: 1, is_wicket: 0 },
      token: adminToken,
    });
    assert.equal(simulated.status, 200);
    assert.equal(simulated.data.ball.seq, 1);
    assert.equal(simulated.data.ball.runs, 4);
  });

  it('serves GET /api/matches and GET /api/matches/demo/balls?since=0', async () => {
    const matchesRes = await api('/api/matches');
    assert.equal(matchesRes.status, 200);
    const demo = matchesRes.data.matches.find((m) => m.id === 'demo');
    assert.ok(demo);
    assert.equal(demo.scoreboard.runs, 4);
    assert.equal(demo.scoreboard.overs, '0.1');

    // Add a wide ball and verify legal overs remain 0.1
    const wideRes = await api('/api/matches/demo/simulate', {
      method: 'POST',
      body: { runs: 0, extras: 1, extra_type: 'WD', is_legal: 0, is_wicket: 0 },
      token: adminToken,
    });
    assert.equal(wideRes.status, 200);
    assert.equal(wideRes.data.ball.seq, 2);
    assert.equal(wideRes.data.scoreboard.runs, 5);
    assert.equal(wideRes.data.scoreboard.overs, '0.1');

    const ballsRes = await api('/api/matches/demo/balls?since=0');
    assert.equal(ballsRes.status, 200);
    assert.equal(ballsRes.data.balls.length, 2);
    assert.deepEqual(
      ballsRes.data.balls.map((b) => b.seq),
      [1, 2]
    );

    const deltaRes = await api('/api/matches/demo/balls?since=1');
    assert.equal(deltaRes.status, 200);
    assert.deepEqual(
      deltaRes.data.balls.map((b) => b.seq),
      [2]
    );
  });

  it('locks started overs, blocks duplicate predictions, and auto-scores completed overs', async () => {
    // Over 1 already has balls -> must reject with 400
    const locked = await api('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '6-10' },
    });
    assert.equal(locked.status, 400);

    // Over 2 has not started -> must accept (201)
    const created = await api('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '6-10' },
    });
    assert.equal(created.status, 201);

    // Duplicate prediction by same fan for same over -> must return 409
    const dup = await api('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '11+' },
    });
    assert.equal(dup.status, 409);

    // Complete over 1 (5 more legal balls of 1 run)
    for (let i = 0; i < 5; i += 1) {
      await api('/api/matches/demo/simulate', {
        method: 'POST',
        body: { runs: 1, extras: 0, extra_type: null, is_legal: 1, is_wicket: 0 },
        token: adminToken,
      });
    }

    // Now bowl over 2 (6 legal balls totaling 8 runs -> exact bucket '6-10' = 10 pts)
    const over2Runs = [2, 1, 0, 4, 1, 0];
    let lastSim;
    for (const r of over2Runs) {
      lastSim = await api('/api/matches/demo/simulate', {
        method: 'POST',
        body: { runs: r, extras: 0, extra_type: null, is_legal: 1, is_wicket: 0 },
        token: adminToken,
      });
    }
    assert.equal(lastSim.status, 200);
    assert.equal(lastSim.data.scoredPredictions.length, 1);
    assert.equal(lastSim.data.scoredPredictions[0].points, 10);

    const lb = await api('/api/matches/demo/leaderboard');
    assert.equal(lb.status, 200);
    assert.equal(lb.data.leaderboard[0].total_points, 10);
  });

  it('enforces chat moderation (422) and per-user rate limit (429)', async () => {
    // Abusive message must be blocked with 422
    const blocked = await api('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'You are a fucking idiot' },
    });
    assert.equal(blocked.status, 422);

    // Send 4 clean messages (with the 1 blocked attempt above = 5 requests in 10s window)
    for (let i = 1; i <= 4; i += 1) {
      const ok = await api('/api/matches/demo/chat', {
        method: 'POST',
        token: fanToken,
        body: { text: `Great shot #${i}!` },
      });
      assert.equal(ok.status, 201);
    }

    // 6th message within 10s must hit rate limit (429)
    const limited = await api('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'One message too fast!' },
    });
    assert.equal(limited.status, 429);

    const chatList = await api('/api/matches/demo/chat');
    assert.equal(chatList.status, 200);
    assert.equal(chatList.data.messages.length, 4);
  });

  it('answers grounded match stats and refuses out-of-scope questions on /ask', async () => {
    const scoreAnswer = await api('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What is the current score and run rate?' },
    });
    assert.equal(scoreAnswer.status, 200);
    assert.match(scoreAnswer.data.answer, /18\/0/);

    const refuseAnswer = await api('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What is the weather and pitch report today?' },
    });
    assert.equal(refuseAnswer.status, 200);
    assert.match(refuseAnswer.data.answer, /not available|cannot answer/i);
  });

  it('delivers live balls to 50 simultaneous WebSocket clients in under 1 second with increasing seq', async () => {
    const CLIENT_COUNT = 50;
    const clients = [];
    const replayCounts = new Array(CLIENT_COUNT).fill(0);
    const seenSeqs = Array.from({ length: CLIENT_COUNT }, () => []);

    const currentBalls = await api('/api/matches/demo/balls?since=0');
    const expectedReplay = currentBalls.data.balls.length;
    const nextExpectedSeq = expectedReplay + 1;

    let resolveAllLive;
    const allLivePromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for 50 WS clients')), 3000);
      resolveAllLive = () => {
        clearTimeout(timer);
        resolve();
      };
    });

    const receivedLive = new Array(CLIENT_COUNT).fill(false);
    let liveDoneCount = 0;
    let triggerTime = 0;
    const latencies = [];

    await Promise.all(
      Array.from({ length: CLIENT_COUNT }, (_, idx) => {
        return new Promise((resolve, reject) => {
          const ws = new WebSocket(`${WS_URL}?matchId=demo&since=0`);
          clients.push(ws);

          ws.on('error', reject);
          ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString());
            if (msg.type !== 'ball') return;

            seenSeqs[idx].push(msg.seq);
            if (msg.seq <= expectedReplay) {
              replayCounts[idx] += 1;
              if (replayCounts[idx] === expectedReplay) {
                resolve();
              }
            } else if (msg.seq === nextExpectedSeq && !receivedLive[idx]) {
              receivedLive[idx] = true;
              latencies.push(Date.now() - triggerTime);
              liveDoneCount += 1;
              if (liveDoneCount === CLIENT_COUNT) {
                resolveAllLive();
              }
            }
          });
        });
      })
    );

    triggerTime = Date.now();
    const simRes = await api('/api/matches/demo/simulate', {
      method: 'POST',
      body: { runs: 6, extras: 0, extra_type: null, is_legal: 1, is_wicket: 0 },
      token: adminToken,
    });
    assert.equal(simRes.status, 200);
    assert.equal(simRes.data.ball.seq, nextExpectedSeq);

    await allLivePromise;

    for (let i = 0; i < CLIENT_COUNT; i += 1) {
      assert.equal(replayCounts[i], expectedReplay, `Client ${i} missed replay balls`);
      const seqs = seenSeqs[i];
      assert.equal(seqs.length, expectedReplay + 1, `Client ${i} had duplicate or missing balls`);
      for (let j = 1; j < seqs.length; j += 1) {
        assert.ok(seqs[j] > seqs[j - 1], `Client ${i} seq did not strictly increase`);
      }
      wsCloseSafe(clients[i]);
    }

    const maxLatency = Math.max(...latencies);
    assert.ok(
      maxLatency < 1000,
      `Expected max WS broadcast latency < 1000ms, got ${maxLatency}ms`
    );
  });
});

function wsCloseSafe(ws) {
  try {
    ws.close();
  } catch {
    // Ignore close errors
  }
}
