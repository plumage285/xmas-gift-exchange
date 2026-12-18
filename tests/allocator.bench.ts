import { bench, describe } from 'vitest'
import { allocate } from '../src/allocator/index.js'
import { randomInput } from './helpers/random.js'

/**
 * 抽選在 Cloudflare Worker 內執行，免費方案對每次請求的 CPU 時間有上限。
 * 這裡量測實際規模（n < 20）與一些餘裕，確認距離上限有足夠空間。
 */
describe('allocate', () => {
  for (const n of [10, 16, 20, 30]) {
    const input = randomInput(`bench-${n}`, { n, fillRatio: 0.8 })
    bench(`n=${n}`, () => {
      allocate(input)
    })
  }

  // 最壞情況：全員留空 => k* 直接升到 rankDepth + 1，子圖最稠密
  const worst = randomInput('bench-worst', { n: 20, fillRatio: 0 })
  bench('n=20 全員留空（最稠密子圖）', () => {
    allocate(worst)
  })
})
