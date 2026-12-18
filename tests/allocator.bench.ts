import { bench, describe } from 'vitest'
import { allocate } from '../src/allocator/index.js'
import { randomInput } from './helpers/random.js'

/**
 * 抽選在 Cloudflare Worker 內執行，免費方案每次請求只有 10 ms CPU。
 * 這裡量測實際規模（11 人）與一些餘裕，確認距離上限有足夠空間。
 * 主導成本是均勻抽樣的子集合 DP：O(2^m)，m = tight 子圖的最大連通分量。
 */
describe('allocate', () => {
  for (const n of [11, 16, 20, 30]) {
    const input = randomInput(`bench-${n}`, { n, fillRatio: 0.8 })
    bench(`n=${n}`, () => {
      allocate(input)
    })
  }

  // 最壞情況：全員留空 => k* 直接升到 rankDepth + 1，tight 子圖是單一的完整分量。
  // n=18 是抽樣上限 MAX_SAMPLING_COMPONENT，再大就會退回單一解。
  for (const n of [11, 18]) {
    const worst = randomInput(`bench-worst-${n}`, { n, fillRatio: 0 })
    bench(`n=${n} 全員留空（單一分量，最壞情況）`, () => {
      allocate(worst)
    })
  }
})
