import { hopcroftKarp } from './hopcroftKarp.js'
import { hungarian } from './hungarian.js'
import { FORBIDDEN, type Problem } from './problem.js'
import { tightAdjacency } from './tight.js'
import { sampleUniformOptimal, type SamplingMode } from './uniform.js'

export type LexminResult = {
  /** assignment[p] = 第 p 人拿到的 giftIdx */
  assignment: Int32Array
  sampling: SamplingMode
  /** 同樣好的分配共有幾組。sampling === 'deterministic' 時為 0（沒算） */
  optimalCount: number
  /** 最倒楣的人拿到第幾志願 */
  kStar: number
}

/**
 * 字典序最小化。
 *
 * 目標：先讓「最慘的人」盡可能不慘，再讓拿到第一志願的人盡可能多。
 * 形式化：令 c_r = 拿到第 r 志願的人數，對向量 (c_unranked, ..., c_2, c_1)
 * 做字典序最小化。
 *
 * 見 docs/SPEC.md §5.3。
 */
export function lexmin(problem: Problem): LexminResult {
  const { n, rng } = problem
  const { cost, kStar } = lexminCostMatrix(problem)

  // ── 步驟 3：求解 ────────────────────────────────────────────────
  const { rowToCol, u, v } = hungarian(n, cost)

  // ── 步驟 4：在所有最佳解中均勻抽選 ──────────────────────────────
  // 不讓 Hungarian 的 tie-breaking 決定哪一組最佳解勝出 —— 它偏好什麼取決於
  // 實作細節，講不清楚也驗不了。改成先用對偶位能把「所有同樣好的解」圈出來
  // （見 tight.ts），再依 seed 從中均勻抽一組（見 uniform.ts）。
  //
  // 注意：均勻 ≠ 每個人拿到每份禮物的機率相同。某個人拿到某份禮物的機率是
  // 「含這條邊的最佳解數 ÷ 總數」，會受其他人有幾種配法影響。見 SPEC §5.3。
  const tight = tightAdjacency(n, cost, u, v)
  const sampled = sampleUniformOptimal(n, tight, rng)
  if (sampled !== null) {
    return {
      assignment: sampled.rowToCol,
      sampling: 'uniform',
      optimalCount: sampled.optimalCount,
      kStar,
    }
  }

  // 規模超過上限：退回 Hungarian 的單一解。仍是最佳解、仍可重算驗證。
  return { assignment: rowToCol, sampling: 'deterministic', optimalCount: 0, kStar }
}

/**
 * 把 lexmin 的目標編碼成成本矩陣，並回傳 k*。
 *
 * 匯出是為了讓測試能取得同一份矩陣來檢查 tight 子圖結構，
 * 不必在測試裡複製一份成本編碼。
 */
export function lexminCostMatrix(problem: Problem): { cost: Float64Array; kStar: number } {
  const { n, rank, unranked } = problem

  // ── 步驟 1：求 k*（最倒楣的人的志願序）──────────────────────────
  // k = unranked 必定可行（buildProblem 已擋掉過大的同一人分組，見 groups.ts），
  // 所以迴圈保證終止。
  let kStar = -1
  for (let k = 1; k <= unranked; k++) {
    const adj: number[][] = []
    for (let p = 0; p < n; p++) {
      const row: number[] = []
      for (let g = 0; g < n; g++) {
        const r = rank[p * n + g] as number
        if (r !== FORBIDDEN && r <= k) row.push(g)
      }
      adj.push(row)
    }
    if (hopcroftKarp(n, adj).size === n) {
      kStar = k
      break
    }
  }
  if (kStar === -1) {
    throw new Error('找不到可行的完美匹配，輸入可能不是合法的 1:1 問題')
  }

  // ── 步驟 2a：rank 壓縮 ──────────────────────────────────────────
  // 只有「在 rank <= k* 的子圖中實際出現過」的志願序才需要佔一個位數。
  // 沒出現過的 rank 其 c_r 恆為 0，拿掉不影響字典序比較，但能壓低指數。
  const present = new Set<number>()
  for (let p = 0; p < n; p++) {
    for (let g = 0; g < n; g++) {
      const r = rank[p * n + g] as number
      if (r !== FORBIDDEN && r <= kStar) present.add(r)
    }
  }
  const ordered = [...present].sort((a, b) => a - b)
  const compressed = new Map<number, number>()
  ordered.forEach((r, i) => compressed.set(r, i + 1))
  const maxExp = ordered.length

  // ── 步驟 2b：成本矩陣 ───────────────────────────────────────────
  // cost = B^rank，B = n + 1。因為 sum(c_r) = n < B，總成本就是 (c_m,...,c_1)
  // 的 base-B 位數表示且不會進位，所以「最小化總成本」等價於「從最差志願
  // 開始逐位字典序最小化」。
  const base = n + 1
  const pow: number[] = [1]
  for (let e = 1; e <= maxExp; e++) pow.push((pow[e - 1] as number) * base)
  const maxFeasible = n * (pow[maxExp] as number)
  const sentinel = maxFeasible + 1 // 任一條禁止邊就會超過所有可行解的總成本

  // Hungarian 的中間值（成本 - 對偶變數）量級不超過 ~2 倍最大成本。
  // 這個界限同時保證 u、v 與 u + v 都落在精確整數範圍內，
  // tight.ts 才能直接用 === 比較是否取等號。
  if (sentinel * 2 >= Number.MAX_SAFE_INTEGER) {
    throw new Error(
      `成本矩陣超出安全整數範圍（n=${n}, 位數=${maxExp}）。` +
        `請降低 rankDepth，或改用 BigInt 版求解器。`,
    )
  }

  const cost = new Float64Array(n * n)
  for (let p = 0; p < n; p++) {
    for (let g = 0; g < n; g++) {
      const r = rank[p * n + g] as number
      const e = r === FORBIDDEN || r > kStar ? undefined : compressed.get(r)
      cost[p * n + g] = e === undefined ? sentinel : (pow[e] as number)
    }
  }

  return { cost, kStar }
}
