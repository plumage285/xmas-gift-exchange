import type { D1Migration } from 'cloudflare:test'

/**
 * `wrangler types` 會從 wrangler.jsonc 產生 `Cloudflare.Env`（含 DB binding），
 * 這裡補上它看不到的兩個：secret 與測試專用的 migrations。
 */
declare global {
  namespace Cloudflare {
    interface Env {
      ADMIN_SECRET: string
      TEST_MIGRATIONS: D1Migration[]
    }
  }
}

export {}
