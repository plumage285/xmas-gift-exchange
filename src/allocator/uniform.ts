import type { Rng } from './prng.js'
import { MAX_BITMASK_WIDTH, tightComponents, type TightComponent } from './tight.js'

/**
 * 在所有最佳解中均勻抽選。
 *
 * 作法：對 tight 子圖（= 所有最佳解的精確刻畫，見 tight.ts）
 * 1. 用子集合 DP 數出每個「剩餘行集合」底下的完美匹配數
 * 2. 用 self-reducibility 逐列抽樣：在第 i 列，從可用行 j 中
 *    以 `g[S \ {j}] / g[S]` 的機率抽一個
 *
 * 第 2 步讓每組完美匹配被抽中的機率恰為 1 / 總數。
 *
 * 見 docs/SPEC.md §5.3 步驟 3。
 */

/**
 * 單一連通分量的大小上限。超過就退回 Hungarian 的單一解（見 SamplingMode）。
 *
 * DP 是 O(2^m · m) 時間、2^m 個 float64 記憶體。實測最稠密情況
 * （全員留空）m=18 約 4.6 ms / 2 MB、m=20 約 11 ms —— 而 Workers 免費方案
 * 每次請求只有 10 ms CPU，所以上限壓在 18。
 */
export const MAX_SAMPLING_COMPONENT = 18

/**
 * - `uniform`：在所有最佳解中均勻抽選
 * - `deterministic`：tight 子圖規模超過上限，退回 Hungarian 的單一解。
 *   結果仍然是最佳解、仍然可重算驗證，只是不保證在最佳解之間均勻。
 */
export type SamplingMode = 'uniform' | 'deterministic'

export type UniformSample = {
  rowToCol: Int32Array
  /** 最佳解總數。超過 2^53 後有 ~1e-16 的相對誤差，只作為展示與驗算參考 */
  optimalCount: number
}

/**
 * @returns 抽樣結果；規模超過上限或子圖結構異常時回 null（呼叫端應退回單一解）
 */
export function sampleUniformOptimal(
  n: number,
  adj: Readonly<Int32Array>,
  rng: Rng,
): UniformSample | null {
  if (n > MAX_BITMASK_WIDTH) return null

  const components = tightComponents(n, adj)
  for (const c of components) {
    if (c.rows.length !== c.cols.length) return null // 不該發生：匹配邊必定 tight
    if (c.rows.length > MAX_SAMPLING_COMPONENT) return null
  }

  const rowToCol = new Int32Array(n).fill(-1)
  let optimalCount = 1

  for (const component of components) {
    const local = localAdjacency(component, adj)
    const m = component.rows.length
    const g = countMatchings(m, local)
    const total = g[(1 << m) - 1] as number
    if (!(total > 0)) return null // 不該發生：至少存在 Hungarian 找到的那組匹配

    const chosen = sampleComponent(m, local, g, rng)
    if (chosen === null) return null
    for (let a = 0; a < m; a++) {
      rowToCol[component.rows[a] as number] = component.cols[chosen[a] as number] as number
    }
    optimalCount *= total
  }

  return { rowToCol, optimalCount }
}

/** 把分量內的鄰接關係重新編號成 0..m-1 的局部索引 */
function localAdjacency(component: TightComponent, adj: Readonly<Int32Array>): Int32Array {
  const { rows, cols } = component
  const m = rows.length
  const colLocal = new Map<number, number>()
  cols.forEach((g, b) => colLocal.set(g, b))

  const local = new Int32Array(m)
  for (let a = 0; a < m; a++) {
    let b = adj[rows[a] as number] as number
    let mask = 0
    while (b) {
      const low = b & -b
      b ^= low
      const j = colLocal.get(31 - Math.clz32(low))
      if (j !== undefined) mask |= 1 << j
    }
    local[a] = mask
  }
  return local
}

/**
 * 子集合 DP。
 *
 * `g[S]` = 把第 `m - popcount(S)` 列起的所有列，完美配進行集合 `S` 的方法數。
 * 也就是「還剩 |S| 列要配」—— 列的處理順序固定由前往後，所以剩餘列數
 * 唯一決定了下一個要配的列是哪一列。
 *
 * 用 float64 計數：n=20 時總數可達 ~9e17，超過 2^53 後有 ~1e-16 的相對誤差。
 * 這對抽樣機率毫無影響，而且 IEEE-754 的運算與這裡固定的加總順序（由低位元起）
 * 都是確定的，所以逐位元完全可重現。
 * 零也一定精確：非負數相加只有在每一項都是 0 時才得到 0。
 */
export function countMatchings(m: number, adj: Readonly<Int32Array>): Float64Array {
  const size = 1 << m
  const g = new Float64Array(size)
  g[0] = 1
  for (let S = 1; S < size; S++) {
    const row = m - popcount(S)
    let total = 0
    let b = S & (adj[row] as number)
    while (b) {
      const low = b & -b
      total += g[S ^ low] as number
      b ^= low
    }
    g[S] = total
  }
  return g
}

/** @returns chosen[a] = 第 a 個局部列配到的局部行 */
function sampleComponent(
  m: number,
  adj: Readonly<Int32Array>,
  g: Readonly<Float64Array>,
  rng: Rng,
): Int32Array | null {
  const chosen = new Int32Array(m).fill(-1)
  let S = (1 << m) - 1

  for (let a = 0; a < m; a++) {
    const total = g[S] as number
    let target = rng() * total
    let fallback = -1
    let picked = -1

    let b = S & (adj[a] as number)
    while (b) {
      const low = b & -b
      b ^= low
      const count = g[S ^ low] as number
      if (!(count > 0)) continue
      fallback = low
      target -= count
      if (target < 0) {
        picked = low
        break
      }
    }

    // target 沒歸零只可能是浮點捨入，取最後一個可行的行
    if (picked === -1) picked = fallback
    if (picked === -1) return null

    chosen[a] = 31 - Math.clz32(picked)
    S ^= picked
  }

  return chosen
}

function popcount(x: number): number {
  let n = x - ((x >> 1) & 0x55555555)
  n = (n & 0x33333333) + ((n >> 2) & 0x33333333)
  n = (n + (n >> 4)) & 0x0f0f0f0f
  return (Math.imul(n, 0x01010101) >> 24) & 0xff
}
