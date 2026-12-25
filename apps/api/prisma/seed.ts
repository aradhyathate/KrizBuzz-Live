import 'dotenv/config';
import { type PlayerRole, PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/lib/password.js';

const prisma = new PrismaClient();

const DEMO_MATCH_ID = 'demo';

const INDIA_SQUAD: Array<{ name: string; shortName: string; role: PlayerRole }> = [
  { name: 'Rohit Sharma', shortName: 'R. Sharma', role: 'BATTER' },
  { name: 'Yashasvi Jaiswal', shortName: 'Y. Jaiswal', role: 'BATTER' },
  { name: 'Virat Kohli', shortName: 'V. Kohli', role: 'BATTER' },
  { name: 'Suryakumar Yadav', shortName: 'S. Yadav', role: 'BATTER' },
  { name: 'Rishabh Pant', shortName: 'R. Pant', role: 'WICKETKEEPER' },
  { name: 'Hardik Pandya', shortName: 'H. Pandya', role: 'ALL_ROUNDER' },
  { name: 'Ravindra Jadeja', shortName: 'R. Jadeja', role: 'ALL_ROUNDER' },
  { name: 'Axar Patel', shortName: 'A. Patel', role: 'ALL_ROUNDER' },
  { name: 'Kuldeep Yadav', shortName: 'K. Yadav', role: 'BOWLER' },
  { name: 'Jasprit Bumrah', shortName: 'J. Bumrah', role: 'BOWLER' },
  { name: 'Arshdeep Singh', shortName: 'A. Singh', role: 'BOWLER' },
];

const AUS_SQUAD: Array<{ name: string; shortName: string; role: PlayerRole }> = [
  { name: 'Travis Head', shortName: 'T. Head', role: 'BATTER' },
  { name: 'David Warner', shortName: 'D. Warner', role: 'BATTER' },
  { name: 'Mitchell Marsh', shortName: 'M. Marsh', role: 'ALL_ROUNDER' },
  { name: 'Glenn Maxwell', shortName: 'G. Maxwell', role: 'ALL_ROUNDER' },
  { name: 'Marcus Stoinis', shortName: 'M. Stoinis', role: 'ALL_ROUNDER' },
  { name: 'Tim David', shortName: 'T. David', role: 'BATTER' },
  { name: 'Matthew Wade', shortName: 'M. Wade', role: 'WICKETKEEPER' },
  { name: 'Pat Cummins', shortName: 'P. Cummins', role: 'BOWLER' },
  { name: 'Mitchell Starc', shortName: 'M. Starc', role: 'BOWLER' },
  { name: 'Adam Zampa', shortName: 'A. Zampa', role: 'BOWLER' },
  { name: 'Josh Hazlewood', shortName: 'J. Hazlewood', role: 'BOWLER' },
];

function requireEnv(key: string): string {
  const value = process.env[key]?.trim();
  if (!value) {
    throw new Error(
      `Missing required seed environment variable: ${key}. Copy .env.example to .env and configure dev credentials.`,
    );
  }
  return value;
}

async function main(): Promise<void> {
  const adminEmail = requireEnv('SEED_ADMIN_EMAIL').toLowerCase();
  const adminPassword = requireEnv('SEED_ADMIN_PASSWORD');
  const adminName = process.env.SEED_ADMIN_NAME?.trim() || 'Match Admin';

  const fanEmail = requireEnv('SEED_FAN_EMAIL').toLowerCase();
  const fanPassword = requireEnv('SEED_FAN_PASSWORD');
  const fanName = process.env.SEED_FAN_NAME?.trim() || 'Demo Fan';

  const [adminHash, fanHash] = await Promise.all([
    hashPassword(adminPassword),
    hashPassword(fanPassword),
  ]);

  await prisma.user.upsert({
    where: { email: adminEmail },
    update: { name: adminName, passwordHash: adminHash, role: 'ADMIN' },
    create: { email: adminEmail, name: adminName, passwordHash: adminHash, role: 'ADMIN' },
  });

  await prisma.user.upsert({
    where: { email: fanEmail },
    update: { name: fanName, passwordHash: fanHash, role: 'FAN' },
    create: { email: fanEmail, name: fanName, passwordHash: fanHash, role: 'FAN' },
  });

  // Ensure always-live demo match has stable id = "demo"
  await prisma.match.upsert({
    where: { id: DEMO_MATCH_ID },
    update: {
      isDemo: true,
    },
    create: {
      id: DEMO_MATCH_ID,
      title: 'India vs Australia — Demo T20',
      teamA: 'India',
      teamB: 'Australia',
      shortA: 'IND',
      shortB: 'AUS',
      venue: 'Wankhede Stadium, Mumbai',
      oversPerInnings: 20,
      status: 'LIVE',
      isDemo: true,
      currentCycle: 1,
      currentSeq: 0,
      currentInnings: 1,
      currentOver: 1,
      currentLegalBall: 0,
      battingTeam: 'IND',
      bowlingTeam: 'AUS',
      tossSummary: 'India won the toss and elected to bat first.',
    },
  });

  const existingPlayers = await prisma.player.count({ where: { matchId: DEMO_MATCH_ID } });
  if (existingPlayers === 0) {
    await prisma.player.createMany({
      data: [
        ...INDIA_SQUAD.map((p, idx) => ({
          id: `demo-ind-${idx + 1}`,
          matchId: DEMO_MATCH_ID,
          name: p.name,
          shortName: p.shortName,
          team: 'IND',
          role: p.role,
          battingOrder: idx + 1,
        })),
        ...AUS_SQUAD.map((p, idx) => ({
          id: `demo-aus-${idx + 1}`,
          matchId: DEMO_MATCH_ID,
          name: p.name,
          shortName: p.shortName,
          team: 'AUS',
          role: p.role,
          battingOrder: idx + 1,
        })),
      ],
    });
  }

  await prisma.match.update({
    where: { id: DEMO_MATCH_ID },
    data: {
      strikerId: 'demo-ind-1',
      nonStrikerId: 'demo-ind-2',
      currentBowlerId: 'demo-aus-8',
    },
  });

  await prisma.innings.upsert({
    where: {
      matchId_cycle_inningsNumber: {
        matchId: DEMO_MATCH_ID,
        cycle: 1,
        inningsNumber: 1,
      },
    },
    update: {},
    create: {
      matchId: DEMO_MATCH_ID,
      cycle: 1,
      inningsNumber: 1,
      battingTeam: 'IND',
      bowlingTeam: 'AUS',
      status: 'IN_PROGRESS',
    },
  });

  await prisma.simulatorState.upsert({
    where: { matchId: DEMO_MATCH_ID },
    update: {},
    create: {
      matchId: DEMO_MATCH_ID,
      enabled: true,
      isPaused: false,
      intervalMs: 2000,
      seed: 42,
      scenarioIndex: 0,
    },
  });

  console.log('Seed completed cleanly: match "demo", squads, admin & fan dev accounts ready.');
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
