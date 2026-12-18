import { buildProblem, FORBIDDEN, type Problem } from '../../src/allocator/problem.js'
import type { AllocatorInput, GiftId, PersonId } from '../../src/allocator/types.js'

/**
 * 暴力枚舉對照組（test-only，不進產品）。
 *
 * 列舉所有 derangement，直接比較 rank 分布向量的字典序。這是驗證 lexmin
 * 正確性的唯一可信標準答案。複雜度 O(n!)，只用於 n <= 7。
 */

/** counts[r] = 拿到第 r 志願的人數。index 0 不使用（rank 從 1 開始） */
export type RankVector = number[]

/** 字典序比較：從最差志願（最高 index）往第一志願比 */
export function compareRankVectors(a: RankVector, b: RankVector): number {
  for (let r = a.length - 1; r >= 1; r--) {
    const d = (a[r] as number) - (b[r] as number)
    if (d !== 0) return d
  }
  return 0
}

export function rankVectorOf(problem: Problem, assigned: Readonly<Int32Array>): RankVector {
  const { n, rank, unranked } = problem
  const counts = new Array<number>(unranked + 1).fill(0)
  for (let p = 0; p < n; p++) {
    const r = rank[p * n + (assigned[p] as number)] as number
    counts[r] = (counts[r] as number) + 1
  }
  return counts
}

function forEachDerangement(problem: Problem, visit: (assigned: Int32Array) => void): void {
  const { n, rank } = problem
  const assigned = new Int32Array(n).fill(-1)
  const used = new Uint8Array(n)

  const rec = (p: number): void => {
    if (p === n) {
      visit(assigned)
      return
    }
    for (let g = 0; g < n; g++) {
      if (used[g]) continue
      if ((rank[p * n + g] as number) === FORBIDDEN) continue
      used[g] = 1
      assigned[p] = g
      rec(p + 1)
      used[g] = 0
      assigned[p] = -1
    }
  }
  rec(0)
}

/** 字典序最佳的 rank 分布向量 */
export function bruteForceBestVector(problem: Problem): RankVector {
  let best: RankVector | null = null
  forEachDerangement(problem, (assigned) => {
    const v = rankVectorOf(problem, assigned)
    if (best === null || compareRankVectors(v, best) < 0) best = v
  })
  if (best === null) throw new Error('沒有任何 derangement，輸入不合法')
  return best
}

/**
 * 是否存在 Pareto 改進：另一組 derangement 讓所有人的志願序都不變差、
 * 且至少一人嚴格變好。
 */
export function findParetoImprovement(
  problem: Problem,
  assigned: Readonly<Int32Array>,
): Int32Array | null {
  const { n, rank } = problem
  const current: number[] = []
  for (let p = 0; p < n; p++) {
    current.push(rank[p * n + (assigned[p] as number)] as number)
  }

  let found: Int32Array | null = null
  forEachDerangement(problem, (candidate) => {
    if (found !== null) return
    let strictlyBetterSomewhere = false
    for (let p = 0; p < n; p++) {
      const r = rank[p * n + (candidate[p] as number)] as number
      const cur = current[p] as number
      if (r > cur) return // 有人變差
      if (r < cur) strictlyBetterSomewhere = true
    }
    if (strictlyBetterSomewhere) found = candidate.slice()
  })
  return found
}

/**
 * 把一組分配正規化成可比較的字串 key（依 personId 排序）。
 * 用 id 而非索引，才不會受 allocator 內部依 seed 洗牌的影響。
 */
export function assignmentKey(assignment: Readonly<Record<PersonId, GiftId>>): string {
  return Object.keys(assignment)
    .sort()
    .map((p) => `${p}=${assignment[p]}`)
    .join(',')
}

/**
 * 暴力枚舉「所有字典序最佳解」，回傳排序後的 key 陣列。
 * 這是驗證均勻抽樣的標準答案：抽樣器的支撐集必須恰好等於這個集合。
 */
export function bruteForceOptimalKeys(input: AllocatorInput): string[] {
  const problem = buildProblem(input)
  const best = bruteForceBestVector(problem)
  const keys: string[] = []
  forEachDerangement(problem, (assigned) => {
    if (compareRankVectors(rankVectorOf(problem, assigned), best) !== 0) return
    const assignment: Record<PersonId, GiftId> = {}
    for (let p = 0; p < problem.n; p++) {
      assignment[problem.persons[p] as PersonId] = problem.gifts[assigned[p] as number] as GiftId
    }
    keys.push(assignmentKey(assignment))
  })
  return keys.sort()
}
