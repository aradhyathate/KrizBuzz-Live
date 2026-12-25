import { buildApp } from './app.js';
import { getEnv } from './config/env.js';
import { disconnectDatabase, getPrisma } from './db/prisma.js';
import { disconnectRedis, getRedis } from './plugins/redis.js';
import { createDemoSimulator, type SimulatorHandle } from './services/simulator.service.js';
import { type AiWorkersHandle, closeAiQueues, startAiWorkers } from './workers/ai.workers.js';
import { attachWsHub } from './ws/hub.js';

async function start(): Promise<void> {
  const env = getEnv();
  const app = await buildApp();
  const wsHub = attachWsHub(app, { prisma: getPrisma() });

  const shouldAutoStart = env.AUTO_START_SIMULATOR ?? env.NODE_ENV !== 'test';
  let simulator: SimulatorHandle | null = null;
  let aiWorkers: AiWorkersHandle | null = null;

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down Krikbuzz API gracefully');
    if (simulator) {
      await simulator.stop();
    }
    if (aiWorkers) {
      await aiWorkers.close();
    }
    await closeAiQueues();
    await wsHub.close();
    await app.close();
    await Promise.all([disconnectDatabase(), disconnectRedis()]);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: env.PORT, host: env.HOST });

  if (env.NODE_ENV !== 'test') {
    aiWorkers = startAiWorkers(getPrisma(), (message, meta) => app.log.info(meta ?? {}, message));
    app.log.info('BullMQ AI commentary & innings summary workers started');
  }

  if (shouldAutoStart) {
    simulator = createDemoSimulator({
      prisma: getPrisma(),
      redis: getRedis(),
      intervalMs: env.SIMULATOR_INTERVAL_MS,
      onLog: (message, meta) => app.log.info(meta ?? {}, message),
    });
    simulator.start();
    app.log.info(
      { intervalMs: env.SIMULATOR_INTERVAL_MS },
      'Demo simulator started (leader-locked)',
    );
  }
}

start().catch((error) => {
  console.error('Failed to start Krikbuzz API:', error);
  process.exit(1);
});
