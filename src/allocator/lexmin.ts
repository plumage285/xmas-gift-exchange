import { hopcroftKarp } from './hopcroftKarp.js'
import { hungarian } from './hungarian.js'
import { FORBIDDEN, type Problem } from './problem.js'

/**
 * 演算法 A：字典序最小化（預設）。
 *
 * 目標：先讓「最慘的人」盡可能不慘，再讓拿到第一志願的人盡可能多。
 * 形式化：令 c_r = 拿到第 r 志願的人數，對向量 (c_unranked, ..., c_2, c_1)
 * 做字典序最小化。
 *
 * 見 docs/SPEC.md §5.3。
 */
export function lexmin(problem: Problem): Int32Array {
  const { n, rank, unranked } = problem

  // ── 步驟 1：求 k*（最倒楣的人的志願序）──────────────────────────
  // n >= 2 時 k = unranked 必定可行（完全二分圖扣掉一組完美匹配必有 derangement），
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

  // ── 步驟 3：求解（輸入順序已在 buildProblem 依 seed 打亂，
  //     因此多組最佳解之間的選擇是可重現的隨機）────────────────────
  return hungarian(n, cost)
}
