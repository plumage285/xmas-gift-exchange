import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

// 測試用的 D1 跑在 miniflare 的本機 SQLite，套用與正式環境同一份 migrations
const migrations = await readD1Migrations('./migrations')

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          ADMIN_SECRET: 'test-secret',
          TEST_MIGRATIONS: migrations,
        },
      },
    }),
  ],
  test: {
    name: 'worker',
    globals: true,
    include: ['tests/worker/*.test.ts'],
    setupFiles: ['./tests/worker/setup.ts'],
  },
})
