import { describe, expect, it } from 'vitest'
import { hungarian } from '../src/allocator/hungarian.js'
import { allocate, MAX_SAMPLING_COMPONENT } from '../src/allocator/index.js'
import { lexminCostMatrix } from '../src/allocator/lexmin.js'
import { buildProblem } from '../src/allocator/problem.js'
import { makeRng } from '../src/allocator/prng.js'
import { tightAdjacency, tightComponents } from '../src/allocator/tight.js'
import { countMatchings, sampleUniformOptimal } from '../src/allocator/uniform.js'
import type { AllocatorInput, GiftId, PersonId } from '../src/allocator/types.js'
import { assignmentKey, bruteForceOptimalKeys } from './helpers/brute.js'
import { giftId, personId, randomInput } from './helpers/random.js'

/** 用大量 seed 跑同一份輸入，統計每組解出現幾次 */
function tally(input: AllocatorInput, trials: number): Map<string, number> {
  const counts = new Map<string, number>()
  for (let t = 0; t < trials; t++) {
    const result = allocate({ ...input, seed: `${input.seed}#${t}` })
    const key = assignmentKey(result.assignment)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

describe('抽樣器的支撐集 == 暴力枚舉的最佳解集合', () => {
  // n <= 6：暴力枚舉可行，且最佳解數量夠少，抽樣能把每一組都碰到
  const cases: Array<{ n: number; fillRatio: number }> = []
  for (const n of [3, 4, 5, 6]) {
    for (const fillRatio of [0, 0.5, 1]) cases.push({ n, fillRatio })
  }

  it.each(cases)('n=$n fillRatio=$fillRatio', ({ n, fillRatio }) => {
    const input = randomInput(`support-${n}-${fillRatio}`, { n, fillRatio })
    const expected = bruteForceOptimalKeys(input)
    expect(expected.length).toBeGreaterThan(0)

    const seen = [...tally(input, Math.max(400, expected.length * 40)).keys()].sort()

    // 一個都不能多（多了代表抽到非最佳解）
    for (const key of seen) expect(expected).toContain(key)
    // 一個都不能少（少了代表某些最佳解永遠抽不到）
    expect(seen).toEqual(expected)
  })
})

describe('optimalCount', () => {
  it.each([3, 4, 5, 6, 7])('n=%i 時與暴力枚舉的最佳解數量一致', (n) => {
    for (const fillRatio of [0, 0.5, 1]) {
      const input = randomInput(`count-${n}-${fillRatio}`, { n, fillRatio })
      const result = allocate(input)
      expect(result.sampling).toBe('uniform')
      expect(result.optimalCount).toBe(bruteForceOptimalKeys(input).length)
    }
  })

  it('全員留空的 11 人 = 錯排數 D(11)', () => {
    // 全員留空時所有 derangement 一樣好，最佳解數就是錯排數。
    // 這是獨立於暴力枚舉的另一組標準答案，n=11 已遠超枚舉能力。
    const input = randomInput('blank-11', { n: 11, fillRatio: 0 })
    expect(allocate(input).optimalCount).toBe(14684570)
  })

  it('最佳解唯一時為 1', () => {
    // 兩人只能互換
    const input: AllocatorInput = {
      persons: [personId(0), personId(1)],
      gifts: [giftId(0), giftId(1)],
      ownerOf: { [giftId(0)]: personId(0), [giftId(1)]: personId(1) },
      rankings: {},
      rankDepth: 3,
      seed: 'unique',
    }
    expect(allocate(input).optimalCount).toBe(1)
  })
})

describe('均勻性', () => {
  /**
   * 四人輪轉：每個人都把「下一個人的禮物」排第一志願，所以最佳解是
   * 「全員拿到第一志願」。這種解共有多組，而且結構完全對稱 ——
   * 對稱是重點：此時均勻抽選等價於每組解機率相同，可以直接統計檢定。
   */
  const n = 4
  const persons = Array.from({ length: n }, (_, i) => personId(i))
  const gifts = Array.from({ length: n }, (_, i) => giftId(i))
  const ownerOf: Record<GiftId, PersonId> = {}
  gifts.forEach((g, i) => {
    ownerOf[g] = persons[i] as PersonId
  })
  const input: AllocatorInput = {
    persons,
    gifts,
    ownerOf,
    rankings: {},
    rankDepth: 3,
    seed: 'uniformity',
  }

  it('每組最佳解出現的次數都落在期望值附近', () => {
    const expectedKeys = bruteForceOptimalKeys(input)
    const trials = 100 * expectedKeys.length
    const counts = tally(input, trials)

    expect(counts.size).toBe(expectedKeys.length)
    const expectedPer = trials / expectedKeys.length
    for (const key of expectedKeys) {
      const got = counts.get(key) ?? 0
      // 期望 100 次、標準差約 10 次，容忍 ±50%（約 5 個標準差）
      expect(got).toBeGreaterThan(expectedPer * 0.5)
      expect(got).toBeLessThan(expectedPer * 1.5)
    }
  })

  it('抽樣不是在同一組解上打轉', () => {
    // 全員留空的 11 人：最佳解數量龐大，連續 50 個 seed 不該出現重複
    const real = randomInput('spread', { n: 11, fillRatio: 0 })
    expect(tally(real, 50).size).toBe(50)
  })
})

describe('tight 子圖', () => {
  it('分量的列數與行數相等，且涵蓋全部索引', () => {
    for (const fillRatio of [0, 0.3, 0.7, 1]) {
      const input = randomInput(`comp-${fillRatio}`, { n: 11, fillRatio })
      const { n } = buildProblem(input)
      const result = allocate(input)
      expect(result.sampling).toBe('uniform')

      // 直接檢查分量結構（用 allocate 內部同樣的路徑重建）
      const components = componentsOf(input)
      let rows = 0
      let cols = 0
      for (const c of components) {
        expect(c.rows.length).toBe(c.cols.length)
        rows += c.rows.length
        cols += c.cols.length
      }
      expect(rows).toBe(n)
      expect(cols).toBe(n)
    }
  })

  it('全員都有填志願序時子圖會裂成多個分量，DP 規模遠小於 2^n', () => {
    const input = randomInput('small-components', { n: 11, fillRatio: 1 })
    const components = componentsOf(input)
    expect(components.length).toBeGreaterThan(1)
    expect(Math.max(...components.map((c) => c.rows.length))).toBeLessThan(11)
  })
})

describe('規模上限', () => {
  it('超過上限時退回單一解，但結果仍然是合法最佳解', () => {
    // 全員留空 => tight 子圖是扣掉自配邊的完全二分圖，單一分量 = n
    const n = MAX_SAMPLING_COMPONENT + 2
    const input = randomInput('too-big', { n, fillRatio: 0 })
    const result = allocate(input)

    expect(result.sampling).toBe('deterministic')
    expect(result.optimalCount).toBe(0)
    expect(Object.keys(result.assignment)).toHaveLength(n)
    expect(new Set(Object.values(result.assignment)).size).toBe(n)
    for (const [p, g] of Object.entries(result.assignment)) {
      expect(input.ownerOf[g]).not.toBe(p)
    }
  })

  it('剛好在上限之內時仍然均勻抽選', () => {
    const input = randomInput('at-limit', { n: MAX_SAMPLING_COMPONENT, fillRatio: 0 })
    expect(allocate(input).sampling).toBe('uniform')
  })
})

describe('countMatchings', () => {
  it('完全二分圖的完美匹配數 = n!', () => {
    const factorial = [1, 1, 2, 6, 24, 120, 720, 5040]
    for (let m = 1; m <= 7; m++) {
      const adj = new Int32Array(m).fill((1 << m) - 1)
      expect(countMatchings(m, adj)[(1 << m) - 1]).toBe(factorial[m])
    }
  })

  it('扣掉對角線後等於錯排數', () => {
    // D(1..7) = 0, 1, 2, 9, 44, 265, 1854
    const derangements = [1, 0, 1, 2, 9, 44, 265, 1854]
    for (let m = 1; m <= 7; m++) {
      const adj = Int32Array.from({ length: m }, (_, i) => ((1 << m) - 1) & ~(1 << i))
      expect(countMatchings(m, adj)[(1 << m) - 1]).toBe(derangements[m])
    }
  })

  it('沒有完美匹配時為 0（精確的 0，不是極小值）', () => {
    // 三列都只連到同一行
    const adj = Int32Array.from([1, 1, 1])
    expect(countMatchings(3, adj)[7]).toBe(0)
  })
})

describe('sampleUniformOptimal 的防呆', () => {
  it('子圖沒有完美匹配時回 null，不會吐出半套分配', () => {
    const adj = Int32Array.from([1, 1, 1])
    expect(sampleUniformOptimal(3, adj, makeRng('x'))).toBeNull()
  })
})

/** 重建 allocate 內部的 tight 分量，供結構測試使用（與 lexmin 走同一條路徑） */
function componentsOf(input: AllocatorInput): ReturnType<typeof tightComponents> {
  const problem = buildProblem(input)
  const { cost } = lexminCostMatrix(problem)
  const { u, v } = hungarian(problem.n, cost)
  return tightComponents(problem.n, tightAdjacency(problem.n, cost, u, v))
}

describe('有同一人分組時的均勻抽樣', () => {
  it.each([0, 0.5, 1])('支撐集仍等於暴力枚舉，fillRatio=%s', (fillRatio) => {
    const input = randomInput(`same-support-${fillRatio}`, { n: 5, fillRatio, groups: [[0, 1]] })
    const expected = bruteForceOptimalKeys(input)
    expect(allocate(input).optimalCount).toBe(expected.length)
    expect([...tally(input, Math.max(400, expected.length * 40)).keys()].sort()).toEqual(expected)
  })
})
