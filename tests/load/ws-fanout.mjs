import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const apiRequire = createRequire(path.resolve(process.cwd(), 'apps/api/package.json'));
const { PrismaClient } = apiRequire('@prisma/client');
const { WebSocket } = apiRequire('ws');
const joseUrl = pathToFileURL(apiRequire.resolve('jose')).href;
const { SignJWT } = await import(joseUrl);

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadDotEnv();

const PORT_A = 4011;
const PORT_B = 4012;
const CLIENT_COUNT = 50;
const BALL_COUNT = 20;
const MATCH_ID = `loadtest-${Date.now()}`;

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function waitForHealth(port) {
  const url = `http://127.0.0.1:${port}/api/health`;
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`API instance on port ${port} failed to become healthy`);
}

function startApiInstance(port) {
  return spawn(process.execPath, ['apps/api/dist/server.js'], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      NODE_ENV: 'production',
      AUTO_START_SIMULATOR: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function makeAdminToken() {
  const secret = new TextEncoder().encode(process.env.JWT_SECRET);
  return new SignJWT({ email: 'load@krikbuzz.local', name: 'Load Admin', role: 'admin' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject('load-admin')
    .setIssuer('krikbuzz-live')
    .setAudience('krikbuzz-clients')
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(secret);
}

async function seedLoadMatch(prisma) {
  await prisma.match.create({
    data: {
      id: MATCH_ID,
      title: '50-Client Load Test Match',
      teamA: 'Alpha',
      teamB: 'Beta',
      shortA: 'ALP',
      shortB: 'BET',
      venue: 'Benchmark Arena',
      oversPerInnings: 20,
      status: 'LIVE',
      isDemo: true,
      currentCycle: 1,
      currentSeq: 0,
      currentInnings: 1,
      currentOver: 1,
      currentLegalBall: 0,
      battingTeam: 'ALP',
      bowlingTeam: 'BET',
    },
  });

  await prisma.player.createMany({
    data: [
      {
        id: `${MATCH_ID}-a1`,
        matchId: MATCH_ID,
        name: 'A1',
        shortName: 'A1',
        team: 'ALP',
        role: 'BATTER',
        battingOrder: 1,
      },
      {
        id: `${MATCH_ID}-a2`,
        matchId: MATCH_ID,
        name: 'A2',
        shortName: 'A2',
        team: 'ALP',
        role: 'BATTER',
        battingOrder: 2,
      },
      {
        id: `${MATCH_ID}-b1`,
        matchId: MATCH_ID,
        name: 'B1',
        shortName: 'B1',
        team: 'BET',
        role: 'BOWLER',
        battingOrder: 1,
      },
      {
        id: `${MATCH_ID}-b2`,
        matchId: MATCH_ID,
        name: 'B2',
        shortName: 'B2',
        team: 'BET',
        role: 'BOWLER',
        battingOrder: 2,
      },
    ],
  });

  await prisma.match.update({
    where: { id: MATCH_ID },
    data: {
      strikerId: `${MATCH_ID}-a1`,
      nonStrikerId: `${MATCH_ID}-a2`,
      currentBowlerId: `${MATCH_ID}-b1`,
    },
  });

  await prisma.innings.create({
    data: {
      matchId: MATCH_ID,
      cycle: 1,
      inningsNumber: 1,
      battingTeam: 'ALP',
      bowlingTeam: 'BET',
      status: 'IN_PROGRESS',
    },
  });
}

async function openClient(id, port, since = undefined) {
  const query =
    since !== undefined ? `?matchId=${MATCH_ID}&since=${since}` : `?matchId=${MATCH_ID}`;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws${query}`);
  const state = {
    id,
    port,
    ws,
    seqs: [],
    latencies: [],
    duplicates: 0,
    outOfOrder: 0,
    seen: new Set(),
    replayedCount: 0,
  };

  ws.on('message', (data) => {
    const receivedAt = Date.now();
    const msg = JSON.parse(String(data));
    if (msg.type !== 'ball') return;

    const seq = msg.seq;
    if (state.seen.has(seq)) {
      state.duplicates += 1;
      return;
    }
    const prev = state.seqs[state.seqs.length - 1];
    if (prev !== undefined && seq <= prev) {
      state.outOfOrder += 1;
    }
    state.seen.add(seq);
    state.seqs.push(seq);

    if (msg.replayed) {
      state.replayedCount += 1;
    } else if (typeof msg.publishedAtMs === 'number') {
      state.latencies.push(Math.max(0, receivedAt - msg.publishedAtMs));
    }
  });

  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  return state;
}

async function main() {
  const prisma = new PrismaClient();
  let procA;
  let procB;
  const clients = [];

  try {
    await seedLoadMatch(prisma);
    const adminToken = await makeAdminToken();

    procA = startApiInstance(PORT_A);
    procB = startApiInstance(PORT_B);
    await Promise.all([waitForHealth(PORT_A), waitForHealth(PORT_B)]);

    // Connect 50 clients evenly split across Instance A (25) and Instance B (25)
    for (let i = 0; i < CLIENT_COUNT; i += 1) {
      const port = i % 2 === 0 ? PORT_A : PORT_B;
      clients.push(await openClient(i + 1, port));
    }
    await new Promise((r) => setTimeout(r, 400));

    // Emit balls strictly via Instance A; Instance B clients must receive via Redis Pub/Sub
    for (let b = 1; b <= BALL_COUNT; b += 1) {
      const res = await fetch(`http://127.0.0.1:${PORT_A}/api/matches/${MATCH_ID}/simulate`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: 'step' }),
      });
      if (!res.ok) {
        throw new Error(`Simulate ball ${b} failed: HTTP ${res.status} ${await res.text()}`);
      }
      await new Promise((r) => setTimeout(r, 120));
    }

    // Wait for propagation
    await new Promise((r) => setTimeout(r, 1000));

    let totalMissing = 0;
    let totalDuplicates = 0;
    let totalOutOfOrder = 0;
    const allLatencies = [];
    const perClientP95 = [];

    for (const c of clients) {
      const missing = BALL_COUNT - c.seen.size;
      totalMissing += Math.max(0, missing);
      totalDuplicates += c.duplicates;
      totalOutOfOrder += c.outOfOrder;
      allLatencies.push(...c.latencies);
      const sortedC = [...c.latencies].sort((a, b) => a - b);
      perClientP95.push(percentile(sortedC, 95));
    }

    allLatencies.sort((a, b) => a - b);
    const maxClientP95 = Math.max(...perClientP95);

    // Reconnect replay test: 5 fresh clients catch up from seq=5
    const replayClients = [];
    for (let i = 0; i < 5; i += 1) {
      replayClients.push(await openClient(100 + i, i % 2 === 0 ? PORT_B : PORT_A, 5));
    }
    await new Promise((r) => setTimeout(r, 800));
    const expectedReplay = BALL_COUNT - 5;
    let replayMissing = 0;
    let replayOrderErrors = 0;
    for (const rc of replayClients) {
      replayMissing += Math.max(0, expectedReplay - rc.seen.size);
      replayOrderErrors += rc.outOfOrder;
      rc.ws.close(1000);
    }

    console.log('\n=== Krikbuzz Live — 50-Client 2-Instance WS Load Test Report ===');
    console.log(`Clients:              ${CLIENT_COUNT} (25 on :${PORT_A}, 25 on :${PORT_B})`);
    console.log(
      `Balls Published:      ${BALL_COUNT} (committed via :${PORT_A}, fanned out via Redis Pub/Sub)`,
    );
    console.log(`Total Deliveries:     ${allLatencies.length} / ${CLIENT_COUNT * BALL_COUNT}`);
    console.log(`Missing Messages:     ${totalMissing}`);
    console.log(`Duplicate Messages:   ${totalDuplicates}`);
    console.log(`Ordering Errors:      ${totalOutOfOrder}`);
    console.log(`Latency min (ms):     ${allLatencies[0] ?? 'n/a'}`);
    console.log(`Latency p50 (ms):     ${percentile(allLatencies, 50)}`);
    console.log(`Latency p95 (ms):     ${percentile(allLatencies, 95)}`);
    console.log(`Latency p99 (ms):     ${percentile(allLatencies, 99)}`);
    console.log(`Latency max (ms):     ${allLatencies[allLatencies.length - 1] ?? 'n/a'}`);
    console.log(`Worst client p95(ms): ${maxClientP95}`);
    console.log(
      `Replay Test (5x):     missing=${replayMissing}, orderErrors=${replayOrderErrors} (expected ${expectedReplay} balls each)`,
    );
    console.log('================================================================\n');

    if (
      totalMissing > 0 ||
      totalDuplicates > 0 ||
      totalOutOfOrder > 0 ||
      replayMissing > 0 ||
      replayOrderErrors > 0 ||
      percentile(allLatencies, 99) >= 1000
    ) {
      process.exitCode = 1;
    }
  } finally {
    for (const c of clients) {
      try {
        c.ws.close(1000);
      } catch {
        // ignore
      }
    }
    procA?.kill();
    procB?.kill();
    await prisma.match.deleteMany({ where: { id: MATCH_ID } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Load test failed:', error);
  process.exit(1);
});
