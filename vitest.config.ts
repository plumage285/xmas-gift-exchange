import { defineConfig } from 'vitest/config'

/**
 * 兩個 project：
 * - `node`   純函式演算法，跑在 Node，最快、無外部依賴
 * - `worker` API 測試，跑在真的 workerd + miniflare D1 裡
 */
export default defineConfig({
  test: {
    projects: ['vitest.node.config.ts', 'vitest.worker.config.ts'],
  },
})
