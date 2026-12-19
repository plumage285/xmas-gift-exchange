import { applyD1Migrations } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach } from 'vitest'

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)

/**
 * 每個 test 前把資料庫清回 migration 剛跑完的狀態。
 * 不依賴 plugin 的 per-test storage 回捲 —— 階段機是全域狀態，
 * 一旦殘留就會讓後面的 test 以難懂的方式連鎖失敗。
 */
beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM gifts'),
    env.DB.prepare('DELETE FROM prefs'),
    env.DB.prepare('DELETE FROM state'),
    env.DB.prepare(
      `INSERT INTO state (k, v) VALUES ('phase:normal', 'collecting'), ('phase:flea', 'collecting')`,
    ),
  ])
})
