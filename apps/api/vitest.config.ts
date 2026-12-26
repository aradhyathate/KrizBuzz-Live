import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    env: {
      NODE_ENV: 'test',
      PORT: '4000',
      HOST: '127.0.0.1',
      CORS_ORIGIN: 'http://localhost:3000',
      DATABASE_URL:
        'postgresql://krikbuzz:krikbuzz_dev_password@localhost:5432/krikbuzz?schema=public',
      REDIS_URL: 'redis://localhost:6379',
      JWT_SECRET: 'test_only_jwt_secret_minimum_32_characters_long',
      JWT_EXPIRES_IN: '24h',
      LLM_PROVIDER: 'fallback',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      MODERATION_FAIL_MODE: 'open',
    },
  },
});
