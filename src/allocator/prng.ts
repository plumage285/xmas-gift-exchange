/**
 * 可重現的偽隨機數。
 *
 * 刻意不使用 sha256：seed 本身已經是 32 bytes 的密碼學亂數（由伺服器產生），
 * 這裡只需要把字串攤平成 PRNG 狀態，不需要密碼學強度。這讓整個 allocator
 * 保持同步、零依賴，可以同時在 Worker、瀏覽器與 Node 測試環境中執行。
 *
 * commit-reveal 用的 sha256(seed) 由 worker 層負責（見 docs/SPEC.md §8）。
 */

/** cyrb128 字串雜湊，回傳四個 32-bit 整數 */
export function cyrb128(str: string): [number, number, number, number] {
  let h1 = 1779033703
  let h2 = 3144134277
  let h3 = 1013904242
  let h4 = 2773480762
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i)
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067)
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233)
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213)
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179)
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067)
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233)
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213)
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179)
  return [
    (h1 ^ h2 ^ h3 ^ h4) >>> 0,
    (h2 ^ h1) >>> 0,
    (h3 ^ h1) >>> 0,
    (h4 ^ h1) >>> 0,
  ]
}

/** sfc32，週期足夠長且分布良好 */
export function sfc32(a: number, b: number, c: number, d: number): () => number {
  let s0 = a >>> 0
  let s1 = b >>> 0
  let s2 = c >>> 0
  let s3 = d >>> 0
  return () => {
    s0 >>>= 0
    s1 >>>= 0
    s2 >>>= 0
    s3 >>>= 0
    let t = (s0 + s1) | 0
    s0 = s1 ^ (s1 >>> 9)
    s1 = (s2 + (s2 << 3)) | 0
    s2 = (s2 << 21) | (s2 >>> 11)
    s3 = (s3 + 1) | 0
    t = (t + s3) | 0
    s2 = (s2 + t) | 0
    return (t >>> 0) / 4294967296
  }
}

export type Rng = () => number

export function makeRng(seed: string): Rng {
  const [a, b, c, d] = cyrb128(seed)
  const rng = sfc32(a, b, c, d)
  // 丟掉前幾個輸出，避免相似 seed 的開頭相關
  for (let i = 0; i < 16; i++) rng()
  return rng
}

/** Fisher-Yates，不改動輸入 */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = items.slice()
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const a = out[i] as T
    const b = out[j] as T
    out[i] = b
    out[j] = a
  }
  return out
}

/** 從陣列中隨機取一個元素 */
export function pick<T>(items: readonly T[], rng: Rng): T {
  if (items.length === 0) throw new Error('pick() 不能用於空陣列')
  return items[Math.floor(rng() * items.length)] as T
}
