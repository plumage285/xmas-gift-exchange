/**
 * Hopcroft–Karp 最大二分匹配。
 *
 * 用來回答「只用某個志願序門檻以內的邊，還能不能讓每個人都分到禮物？」
 * 見 docs/SPEC.md §5.3 步驟 1。
 */

export type Matching = {
  /** 匹配大小。等於 n 時為完美匹配 */
  size: number
  /** matchL[u] = 配到的右側節點，未配為 -1 */
  matchL: Int32Array
  /** matchR[v] = 配到的左側節點，未配為 -1 */
  matchR: Int32Array
}

/**
 * 必須塞得進 Int32Array —— 用 Number.MAX_SAFE_INTEGER 會被截斷成 -1，
 * 導致 `dist[w] === INF` 永遠不成立、BFS 無法分層，演算法會悄悄退化成貪心匹配。
 */
const INF = 0x7fffffff

/**
 * @param n   左右兩側節點數（本專案中人數 = 禮物數 = n）
 * @param adj adj[u] = 左側節點 u 可連到的右側節點清單
 */
export function hopcroftKarp(n: number, adj: readonly (readonly number[])[]): Matching {
  const matchL = new Int32Array(n).fill(-1)
  const matchR = new Int32Array(n).fill(-1)
  const dist = new Int32Array(n)
  const queue = new Int32Array(n)
  let size = 0

  const bfs = (): boolean => {
    let head = 0
    let tail = 0
    for (let u = 0; u < n; u++) {
      if (matchL[u] === -1) {
        dist[u] = 0
        queue[tail++] = u
      } else {
        dist[u] = INF
      }
    }
    let foundFreeRight = false
    while (head < tail) {
      const u = queue[head++] as number
      for (const v of adj[u] as readonly number[]) {
        const w = matchR[v] as number
        if (w === -1) {
          foundFreeRight = true
        } else if (dist[w] === INF) {
          dist[w] = (dist[u] as number) + 1
          queue[tail++] = w
        }
      }
    }
    return foundFreeRight
  }

  const dfs = (u: number): boolean => {
    for (const v of adj[u] as readonly number[]) {
      const w = matchR[v] as number
      if (w === -1 || (dist[w] === (dist[u] as number) + 1 && dfs(w))) {
        matchL[u] = v
        matchR[v] = u
        return true
      }
    }
    dist[u] = INF
    return false
  }

  while (bfs()) {
    for (let u = 0; u < n; u++) {
      if (matchL[u] === -1 && dfs(u)) size++
    }
  }

  return { size, matchL, matchR }
}
