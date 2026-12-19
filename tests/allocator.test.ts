import { describe, expect, it } from 'vitest'
import { allocate, verifyResult } from '../src/allocator/index.js'
import { buildProblem } from '../src/allocator/problem.js'
import type { AllocatorInput, GiftId, PersonId } from '../src/allocator/types.js'
import {
  bruteForceBestVector,
  compareRankVectors,
  findParetoImprovement,
  rankVectorOf,
} from './helpers/brute.js'
import { giftId, personId, randomInput } from './helpers/random.js'

/** 把輸出的 histogram 轉成與暴力枚舉同格式的 rank 向量 */
function histogramToVector(
  hist: Record<string, number>,
  rankDepth: number,
): number[] {
  const v = new Array<number>(rankDepth + 2).fill(0)
  for (let r = 1; r <= rankDepth; r++) v[r] = hist[String(r)] ?? 0
  v[rankDepth + 1] = hist['unranked'] ?? 0
  return v
}

/** 重建 personId -> giftIdx 的分配，供 brute helper 使用 */
function assignmentToIndices(
  input: AllocatorInput,
  assignment: Record<PersonId, GiftId>,
  problem: ReturnType<typeof buildProblem>,
): Int32Array {
  const out = new Int32Array(problem.n)
  problem.persons.forEach((p, i) => {
    const g = problem.giftIdx.get(assignment[p] as GiftId)
    if (g === undefined) throw new Error(`結果中出現未知的 giftId：${assignment[p]}`)
    out[i] = g
  })
  return out
}

describe('基本不變量', () => {
  const cases: Array<{ n: number; fillRatio: number; dirty: boolean }> = []
  for (let n = 2; n <= 24; n++) {
    for (const fillRatio of [0, 0.3, 0.7, 1]) {
      cases.push({ n, fillRatio, dirty: n % 3 === 0 })
    }
  }

  it.each(cases)('n=$n fill=$fillRatio dirty=$dirty 時是無自配的完美匹配', (c) => {
    for (let trial = 0; trial < 12; trial++) {
      const seed = `inv-${c.n}-${c.fillRatio}-${trial}`
      const input = randomInput(seed, {
        n: c.n,
        fillRatio: c.fillRatio,
        dirty: c.dirty,
      })
      const result = allocate(input)

      const receivers = Object.keys(result.assignment)
      expect(receivers).toHaveLength(c.n)

      const received = new Set(Object.values(result.assignment))
      expect(received.size).toBe(c.n)

      for (const [person, gift] of Object.entries(result.assignment)) {
        expect(input.ownerOf[gift]).not.toBe(person)
      }
    }
  })
})

describe('決定性與可驗算', () => {
  it('相同輸入與 seed 必定得到相同結果', () => {
    for (let n = 2; n <= 20; n += 3) {
      const input = randomInput(`det-${n}`, { n, fillRatio: 0.8 })
      const a = allocate(input)
      const b = allocate(input)
      expect(b.assignment).toEqual(a.assignment)
      expect(b.cycles).toEqual(a.cycles)
      expect(b.rankHistogram).toEqual(a.rankHistogram)
    }
  })

  it('verifyResult 對正確結果回報 ok', () => {
    const input = randomInput('verify-ok', { n: 14, fillRatio: 0.9 })
    const result = allocate(input)
    expect(verifyResult(input, result)).toEqual({ ok: true, mismatches: [] })
  })

  it('verifyResult 抓得出被竄改的結果', () => {
    const input = randomInput('verify-bad', { n: 10, fillRatio: 0.9 })
    const result = allocate(input)
    const [a, b] = Object.keys(result.assignment) as [PersonId, PersonId]
    const tampered = {
      ...result.assignment,
      [a]: result.assignment[b] as GiftId,
      [b]: result.assignment[a] as GiftId,
    }
    const check = verifyResult(input, { assignment: tampered })
    expect(check.ok).toBe(false)
    expect(check.mismatches.sort()).toEqual([a, b].sort())
  })

  it('不同 seed 會得到不同結果', () => {
    const base = randomInput('spread', { n: 12, fillRatio: 0.6 })
    const signatures = new Set<string>()
    for (let i = 0; i < 20; i++) {
      const result = allocate({ ...base, seed: `spread-seed-${i}` })
      signatures.add(JSON.stringify(result.assignment))
    }
    expect(signatures.size).toBeGreaterThan(1)
  })
})

describe('最佳性（對照暴力枚舉）', () => {
  it('n <= 7 時 rank 分布向量與字典序最佳解完全一致', () => {
    for (let n = 2; n <= 7; n++) {
      for (const fillRatio of [0, 0.4, 0.8, 1]) {
        for (let trial = 0; trial < 8; trial++) {
          const seed = `opt-${n}-${fillRatio}-${trial}`
          const input = randomInput(seed, { n, fillRatio, rankDepth: 4 })
          const problem = buildProblem(input)
          const result = allocate(input)

          const actual = histogramToVector(result.rankHistogram, input.rankDepth)
          const best = bruteForceBestVector(problem)

          expect(
            compareRankVectors(actual, best),
            `seed=${seed} 實際=${JSON.stringify(actual)} 最佳=${JSON.stringify(best)}`,
          ).toBe(0)
        }
      }
    }
  })

  it('worstRank 等於實際分布中最差的志願序', () => {
    for (let n = 2; n <= 16; n += 2) {
      const input = randomInput(`worst-${n}`, { n, fillRatio: 0.7 })
      const result = allocate(input)
      const maxRank = Math.max(...Object.values(result.rankOf))
      expect(result.worstRank).toBe(maxRank)
    }
  })

  it('n <= 7 時找不到 Pareto 改進', () => {
    for (let n = 3; n <= 7; n++) {
      for (let trial = 0; trial < 10; trial++) {
        const seed = `pareto-${n}-${trial}`
        const input = randomInput(seed, { n, fillRatio: 0.9, rankDepth: 4 })
        const problem = buildProblem(input)
        const result = allocate(input)
        const assigned = assignmentToIndices(input, result.assignment, problem)

        expect(rankVectorOf(problem, assigned)).toEqual(
          histogramToVector(result.rankHistogram, input.rankDepth),
        )
        expect(findParetoImprovement(problem, assigned), `seed=${seed}`).toBeNull()
      }
    }
  })
})

describe('回歸案例：貪心會留下沒排到的人', () => {
  // A 只想要 c；B 想要 c 再 d；C 想要 d 再 a；D 想要 a 再 b。
  //
  // 「比第一名、重複猜拳」的結果：C 的 d 與 D 的 a 都沒人搶而先被拿走，
  // A/B 猜拳搶 c，輸的人連第二志願 d 都沒了 —— 有 1 人完全沒排到。
  //
  // 字典序最小化會先壓低「沒排到」的人數：A←c、B←d、C←a、D←b，
  // 全員都拿到志願序內的禮物（1 人第一志願 + 3 人第二志願）。
  const input: AllocatorInput = {
    persons: ['A', 'B', 'C', 'D'],
    gifts: ['a', 'b', 'c', 'd'],
    ownerOf: { a: 'A', b: 'B', c: 'C', d: 'D' },
    rankings: { A: ['c'], B: ['c', 'd'], C: ['d', 'a'], D: ['a', 'b'] },
    rankDepth: 8,
    seed: 'regression',
  }

  it('沒有任何人落到「沒排到」', () => {
    const result = allocate(input)
    expect(result.assignment).toEqual({ A: 'c', B: 'd', C: 'a', D: 'b' })
    expect(result.rankHistogram['unranked']).toBe(0)
    expect(result.rankHistogram['1']).toBe(1)
    expect(result.rankHistogram['2']).toBe(3)
    expect(result.worstRank).toBe(2)
  })

  it('結果不受 seed 影響（此例最佳解唯一）', () => {
    for (let i = 0; i < 10; i++) {
      const result = allocate({ ...input, seed: `regression-${i}` })
      expect(result.assignment).toEqual({ A: 'c', B: 'd', C: 'a', D: 'b' })
    }
  })

  it('contested 記錄下 A 與 B 搶同一份禮物', () => {
    const result = allocate(input)
    expect(result.contested).toEqual([{ giftId: 'c', contenders: ['A', 'B'], winner: 'A' }])
  })
})

describe('傳遞環', () => {
  it('覆蓋全部參加者且每條環長度 >= 2', () => {
    for (let n = 2; n <= 20; n += 2) {
      for (const fillRatio of [0, 0.5, 1]) {
        const input = randomInput(`cyc-${n}-${fillRatio}`, { n, fillRatio })
        const result = allocate(input)

        const flat = result.cycles.flat()
        expect(new Set(flat).size).toBe(n)
        expect(flat).toHaveLength(n)
        for (const cycle of result.cycles) {
          expect(cycle.length).toBeGreaterThanOrEqual(2)
        }
      }
    }
  })

  it('環的方向是「前者帶的禮物給後者」', () => {
    const input = randomInput('cyc-dir', { n: 12, fillRatio: 0.7 })
    const result = allocate(input)
    const giftOf = new Map<PersonId, GiftId>()
    for (const g of input.gifts) giftOf.set(input.ownerOf[g] as PersonId, g)

    for (const cycle of result.cycles) {
      for (let i = 0; i < cycle.length; i++) {
        const giver = cycle[i] as PersonId
        const receiver = cycle[(i + 1) % cycle.length] as PersonId
        expect(result.assignment[receiver]).toBe(giftOf.get(giver))
      }
    }
  })
})

describe('志願序 sanitize', () => {
  const base = {
    persons: ['A', 'B', 'C', 'D'],
    gifts: ['a', 'b', 'c', 'd'],
    ownerOf: { a: 'A', b: 'B', c: 'C', d: 'D' },
    rankDepth: 3,
    seed: 'sanitize',
  }

  const prefsOf = (input: AllocatorInput, person: PersonId): GiftId[] => {
    const problem = buildProblem(input)
    const p = problem.personIdx.get(person) as number
    return (problem.prefs[p] as number[]).map((g) => problem.gifts[g] as GiftId)
  }

  it('剔除自己帶的禮物', () => {
    const input = { ...base, rankings: { A: ['a', 'b', 'c'] } } as AllocatorInput
    expect(prefsOf(input, 'A')).toEqual(['b', 'c'])
  })

  it('剔除重複項，保留第一次出現的位置', () => {
    const input = { ...base, rankings: { A: ['c', 'b', 'c'] } } as AllocatorInput
    expect(prefsOf(input, 'A')).toEqual(['c', 'b'])
  })

  it('剔除不存在的 giftId（例如有人中途退出）', () => {
    const input = { ...base, rankings: { A: ['zz', 'b'] } } as AllocatorInput
    expect(prefsOf(input, 'A')).toEqual(['b'])
  })

  it('截斷超過 rankDepth 的部分', () => {
    const input = {
      ...base,
      persons: ['A', 'B', 'C', 'D', 'E'],
      gifts: ['a', 'b', 'c', 'd', 'e'],
      ownerOf: { a: 'A', b: 'B', c: 'C', d: 'D', e: 'E' },
      rankings: { A: ['b', 'c', 'd', 'e'] },
    } as AllocatorInput
    expect(prefsOf(input, 'A')).toEqual(['b', 'c', 'd'])
  })

  it('缺漏與空陣列都視為完全沒有偏好', () => {
    const input = { ...base, rankings: { A: [] } } as AllocatorInput
    expect(prefsOf(input, 'A')).toEqual([])
    expect(prefsOf(input, 'B')).toEqual([])
  })
})

describe('邊界狀況', () => {
  it('n = 2 必然互換', () => {
    const input: AllocatorInput = {
      persons: ['A', 'B'],
      gifts: ['a', 'b'],
      ownerOf: { a: 'A', b: 'B' },
      rankings: {},
      rankDepth: 8,
      seed: 'n2',
    }
    const result = allocate(input)
    expect(result.assignment).toEqual({ A: 'b', B: 'a' })
    expect(result.cycles).toEqual([['A', 'B']])
  })

  it('全員留空時退化為隨機 derangement', () => {
    const input = randomInput('empty', { n: 15, fillRatio: 0 })
    const result = allocate(input)
    expect(result.rankHistogram['unranked']).toBe(15)
    expect(result.worstRank).toBe(input.rankDepth + 1)
  })

  it('全員把同一份排第一時，恰好一人拿到它、其餘沒排到', () => {
    const n = 6
    const input = randomInput('contested-all', { n, fillRatio: 0 })
    const target = giftId(0)
    for (const p of input.persons) {
      ;(input.rankings as Record<PersonId, GiftId[]>)[p] = [target]
    }
    const result = allocate(input)
    expect(result.rankHistogram['1']).toBe(1)
    expect(result.rankHistogram['unranked']).toBe(n - 1)
  })

  it('同一組偏好下，不同 seed 會把那份禮物分給不同的人', () => {
    const n = 6
    const input = randomInput('fair', { n, fillRatio: 0 })
    const target = giftId(0)
    for (const p of input.persons) {
      ;(input.rankings as Record<PersonId, GiftId[]>)[p] = [target]
    }

    const wins = new Map<PersonId, number>()
    const trials = 600
    for (let i = 0; i < trials; i++) {
      const result = allocate({ ...input, seed: `fair-${i}` })
      const winner = Object.keys(result.assignment).find(
        (p) => result.assignment[p] === target,
      ) as PersonId
      wins.set(winner, (wins.get(winner) ?? 0) + 1)
    }

    // 禮物主人（p00）不可能拿到自己的禮物，其餘 n-1 人應大致均分
    expect(wins.has(personId(0))).toBe(false)
    expect(wins.size).toBe(n - 1)
    const expected = trials / (n - 1)
    for (const [, count] of wins) {
      expect(count).toBeGreaterThan(expected * 0.5)
      expect(count).toBeLessThan(expected * 1.5)
    }
  })

  it('輸入不合法時明確拋錯', () => {
    const ok: AllocatorInput = {
      persons: ['A', 'B'],
      gifts: ['a', 'b'],
      ownerOf: { a: 'A', b: 'B' },
      rankings: {},
      rankDepth: 8,
      seed: 's',
    }
    expect(() => allocate({ ...ok, persons: ['A'], gifts: ['a'], ownerOf: { a: 'A' } })).toThrow(
      /至少需要 2 人/,
    )
    expect(() => allocate({ ...ok, persons: ['A', 'B', 'C'] })).toThrow(/人數與禮物數必須相同/)
    expect(() => allocate({ ...ok, persons: ['A', 'A'] })).toThrow(/重複/)
    expect(() => allocate({ ...ok, rankDepth: 0 })).toThrow(/rankDepth/)
    expect(() => allocate({ ...ok, ownerOf: { a: 'A', b: 'A' } })).toThrow(/多於一份禮物/)
  })
})

describe('同一人的多個身分', () => {
  const cases = [
    { n: 4, groups: [[0, 1]] },
    { n: 4, groups: [[0, 1], [2, 3]] }, // 剛好一半：兩組互換
    { n: 6, groups: [[0, 1, 2]] }, // 三個身分，剛好一半
    { n: 7, groups: [[0, 3], [1, 5, 6]] },
    { n: 12, groups: [[1, 11]] }, // 實際情況
  ]

  it.each(cases)('n=$n groups=$groups 時不會互相抽到', ({ n, groups }) => {
    for (let trial = 0; trial < 60; trial++) {
      const fillRatio = [0, 0.5, 1][trial % 3] as number
      const input = randomInput(`same-${n}-${trial}`, { n, fillRatio, dirty: true, groups })
      const result = allocate(input)
      expect(new Set(Object.values(result.assignment)).size).toBe(n)
      const key = (p: PersonId) => input.groupOf?.[p] ?? p
      for (const [p, g] of Object.entries(result.assignment)) {
        expect(key(input.ownerOf[g] as PersonId)).not.toBe(key(p))
      }
    }
  })

  it('即使互相排第一志願也不會拿到，而且該志願會被略過', () => {
    const base = randomInput('mutual', { n: 6, fillRatio: 0, groups: [[0, 1]] })
    const input: AllocatorInput = {
      ...base,
      rankings: {
        [personId(0)]: [giftId(1), giftId(2)],
        [personId(1)]: [giftId(0), giftId(3)],
      },
    }
    const result = allocate(input)
    expect(result.assignment[personId(0)]).toBe(giftId(2))
    expect(result.assignment[personId(1)]).toBe(giftId(3))
    expect(result.rankOf[personId(0)]).toBe(1)
    // 沒有分組時本來會互換，證明上面不是碰巧
    const ungrouped = allocate({ ...input, groupOf: {} })
    expect(ungrouped.assignment[personId(0)]).toBe(giftId(1))
  })

  it('加上限制後仍是字典序最佳解', () => {
    for (let trial = 0; trial < 40; trial++) {
      const input = randomInput(`same-opt-${trial}`, { n: 6, fillRatio: 0.8, groups: [[0, 4]] })
      const result = allocate(input)
      expect(
        compareRankVectors(
          histogramToVector(result.rankHistogram, input.rankDepth),
          bruteForceBestVector(buildProblem(input)),
        ),
      ).toBe(0)
    }
  })

  it('同一人超過一半時明確拋錯', () => {
    const input = randomInput('too-many', { n: 5, fillRatio: 0, groups: [[0, 1, 2]] })
    expect(() => allocate(input)).toThrow(/同一人/)
  })

  it('分組會存進結果', () => {
    const input = randomInput('stored', { n: 5, fillRatio: 0, groups: [[0, 1]] })
    expect(allocate(input).groupOf).toEqual(input.groupOf)
  })
})
