import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/**
 * 前端建置設定。
 *
 * - 原始碼在 src/web，輸出到 dist/client，由 Workers Static Assets 服務（見 wrangler.jsonc）
 * - 開發時 `npm run dev:web` 起 Vite，`/api` 轉給 `npm run dev`（wrangler dev，port 8787）
 */
export default defineConfig({
  root: 'src/web',
  publicDir: '../../public',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
  },
  server: {
    proxy: {
      '/api': 'http://localhost:8787',
    },
  },
})
