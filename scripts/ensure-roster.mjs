import { copyFileSync, existsSync, readFileSync } from 'node:fs'

/**
 * 名單不進版控。安裝時若還沒有 roster.local.ts，就從範例複製一份，讓測試與開發跑得起來。
 * 部署時（--deploy）則拒絕使用範例名單：id 會對上資料庫裡別人的資料，名字卻是假的。
 */
const LOCAL = new URL('../src/config/roster.local.ts', import.meta.url)
const EXAMPLE = new URL('../src/config/roster.example.ts', import.meta.url)

if (process.argv.includes('--deploy')) {
  const same = existsSync(LOCAL) && readFileSync(LOCAL, 'utf8') === readFileSync(EXAMPLE, 'utf8')
  if (!existsSync(LOCAL) || same) {
    console.error('src/config/roster.local.ts 不存在或還是範例名單，請先填入真實名單再部署')
    process.exit(1)
  }
} else if (!existsSync(LOCAL)) {
  copyFileSync(EXAMPLE, LOCAL)
  console.log('已建立 src/config/roster.local.ts（範例名單），請改成你的名單')
}
