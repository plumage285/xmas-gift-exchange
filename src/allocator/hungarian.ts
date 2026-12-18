/**
 * Hungarian 演算法（Jonker-Volgenant / 最短增廣路變體），O(n^3)。
 * 在 n x n 的成本矩陣上求「最小成本完美匹配」。
 *
 * 見 docs/SPEC.md §5.3 步驟 2。
 */

/**
 * @param n    矩陣邊長
 * @param cost 長度 n*n 的扁平矩陣，cost[i * n + j] = 把第 i 列配給第 j 行的成本
 * @returns    rowToCol[i] = 第 i 列配到的行
 */
export function hungarian(n: number, cost: Readonly<Float64Array | number[]>): Int32Array {
  if (cost.length !== n * n) {
    throw new Error(`成本矩陣長度應為 ${n * n}，收到 ${cost.length}`)
  }

  // 1-indexed，與經典實作對齊
  const u = new Float64Array(n + 1)
  const v = new Float64Array(n + 1)
  const p = new Int32Array(n + 1) // p[j] = 配給第 j 行的列（0 表示未配）
  const way = new Int32Array(n + 1)
  const minv = new Float64Array(n + 1)
  const used = new Uint8Array(n + 1)

  const at = (i: number, j: number): number => cost[(i - 1) * n + (j - 1)] as number

  for (let i = 1; i <= n; i++) {
    p[0] = i
    let j0 = 0
    minv.fill(Infinity)
    used.fill(0)

    do {
      used[j0] = 1
      const i0 = p[j0] as number
      let delta = Infinity
      let j1 = -1

      for (let j = 1; j <= n; j++) {
        if (used[j]) continue
        const cur = at(i0, j) - (u[i0] as number) - (v[j] as number)
        if (cur < (minv[j] as number)) {
          minv[j] = cur
          way[j] = j0
        }
        if ((minv[j] as number) < delta) {
          delta = minv[j] as number
          j1 = j
        }
      }

      if (j1 === -1) throw new Error('Hungarian: 找不到增廣路，成本矩陣可能含有 Infinity')

      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j] as number] = (u[p[j] as number] as number) + delta
          v[j] = (v[j] as number) - delta
        } else {
          minv[j] = (minv[j] as number) - delta
        }
      }
      j0 = j1
    } while (p[j0] !== 0)

    // 沿著 way 回溯，翻轉增廣路
    do {
      const j1 = way[j0] as number
      p[j0] = p[j1] as number
      j0 = j1
    } while (j0 !== 0)
  }

  const rowToCol = new Int32Array(n).fill(-1)
  for (let j = 1; j <= n; j++) {
    const i = p[j] as number
    if (i > 0) rowToCol[i - 1] = j - 1
  }
  return rowToCol
}
