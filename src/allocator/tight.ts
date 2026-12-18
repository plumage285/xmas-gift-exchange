/**
 * Tight 子圖：「所有最佳解」的精確刻畫。
 *
 * 由 LP 對偶的互補鬆弛條件，Hungarian 終止時的對偶位能 u、v 滿足
 * 所有邊 `cost(i,j) >= u[i] + v[j]`，且匹配邊取等號。稱取等號的邊為 tight。
 *
 * - tight 子圖裡的任一完美匹配，總成本 = sum(u) + sum(v) = 最佳值 → 它是最佳解
 * - 任一最佳解的每條邊都必須 tight（否則總成本會嚴格大於 sum(u) + sum(v)）
 *
 * 兩個方向都成立，所以「所有最佳解」 == 「tight 子圖的所有完美匹配」。
 * 見 docs/SPEC.md §5.3 步驟 3。
 */

/** 位元遮罩上限。n 超過這個值就無法用一個 32-bit int 表示一列的鄰居集合 */
export const MAX_BITMASK_WIDTH = 30

/**
 * @returns adj[i] = 第 i 列所有 tight 行的位元遮罩
 */
export function tightAdjacency(
  n: number,
  cost: Readonly<Float64Array>,
  u: Readonly<Float64Array>,
  v: Readonly<Float64Array>,
): Int32Array {
  const adj = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    const ui = u[i] as number
    let mask = 0
    for (let j = 0; j < n; j++) {
      if ((cost[i * n + j] as number) === ui + (v[j] as number)) mask |= 1 << j
    }
    adj[i] = mask
  }
  return adj
}

/** tight 子圖的一個連通分量。rows 與 cols 等長（見下方說明） */
export type TightComponent = { rows: number[]; cols: number[] }

/**
 * 把 tight 子圖切成連通分量。各分量可以獨立計數與抽樣，再把結果拼起來 ——
 * 完美匹配的集合是各分量匹配集合的笛卡兒積，所以「各分量各自均勻」
 * 等價於「整體均勻」。這讓成本從 2^n 降到 2^(最大分量)。
 *
 * 因為匹配邊必定 tight，已知的那組完美匹配會把每個分量的列一對一映到同分量的行，
 * 所以每個分量的 rows 與 cols 必定等長。
 */
export function tightComponents(n: number, adj: Readonly<Int32Array>): TightComponent[] {
  // 行 -> 有哪些列連到它
  const colAdj = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    let b = adj[i] as number
    while (b) {
      const low = b & -b
      const j = 31 - Math.clz32(low)
      colAdj[j] = (colAdj[j] as number) | (1 << i)
      b ^= low
    }
  }

  const rowSeen = new Uint8Array(n)
  const colSeen = new Uint8Array(n)
  const out: TightComponent[] = []

  for (let start = 0; start < n; start++) {
    if (rowSeen[start]) continue
    const rows: number[] = []
    const cols: number[] = []
    // BFS：佇列元素為 (index, 是列還是行)
    const queue: Array<[number, boolean]> = [[start, true]]
    rowSeen[start] = 1
    rows.push(start)

    for (let head = 0; head < queue.length; head++) {
      const [idx, isRow] = queue[head] as [number, boolean]
      let b = (isRow ? (adj[idx] as number) : (colAdj[idx] as number)) as number
      while (b) {
        const low = b & -b
        const next = 31 - Math.clz32(low)
        b ^= low
        const seen = isRow ? colSeen : rowSeen
        if (seen[next]) continue
        seen[next] = 1
        ;(isRow ? cols : rows).push(next)
        queue.push([next, !isRow])
      }
    }

    rows.sort((a, b2) => a - b2)
    cols.sort((a, b2) => a - b2)
    out.push({ rows, cols })
  }

  return out
}
