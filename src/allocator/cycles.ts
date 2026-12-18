/**
 * 排列的環分解。
 *
 * 分配結果是一個排列，而排列必然可分解成數條不相交的環。因為禁止自配，
 * 所有環長度必定 >= 2。這是公布頁「傳遞環狀圖」的資料來源（docs/SPEC.md §7.2）。
 */

/**
 * @param next next[i] = i 指向的下一個節點，必須是 0..n-1 的一個排列
 * @returns 每條環各一個陣列，環內順序為 `[a, next[a], next[next[a]], ...]`
 */
export function decomposeCycles(next: Readonly<Int32Array>): number[][] {
  const n = next.length
  const seen = new Uint8Array(n)
  const cycles: number[][] = []

  for (let start = 0; start < n; start++) {
    if (seen[start]) continue
    const cycle: number[] = []
    let cur = start
    while (!seen[cur]) {
      seen[cur] = 1
      cycle.push(cur)
      const nxt = next[cur] as number
      if (nxt < 0 || nxt >= n) {
        throw new Error(`環分解失敗：next[${cur}] = ${nxt} 超出範圍`)
      }
      cur = nxt
    }
    if (cur !== start) {
      throw new Error('環分解失敗：next 不是一個排列（出現匯流）')
    }
    cycles.push(cycle)
  }

  return cycles
}
