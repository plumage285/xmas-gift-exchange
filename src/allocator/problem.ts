import { findOversizedGroup, groupKey } from './groups.js'
import { makeRng, shuffle, type Rng } from './prng.js'
import type { AllocatorInput, GiftId, PersonId } from './types.js'

/** rank 矩陣中代表「這條邊被禁止」（= 自己帶的、或同一人另一個身分帶的禮物） */
export const FORBIDDEN = -1

/**
 * 把 AllocatorInput 正規化成以索引為主的稠密結構，供各演算法共用。
 *
 * - 依 seed 打亂 persons 與 gifts 的順序，使演算法在多組最佳解之間的選擇被隨機化
 * - sanitize 每個人的志願序（見 docs/SPEC.md §5.3）
 */
export type Problem = {
  n: number
  /** 打亂後的順序 */
  persons: PersonId[]
  gifts: GiftId[]
  personIdx: Map<PersonId, number>
  giftIdx: Map<GiftId, number>
  /** giftIdx -> 帶這份禮物的 personIdx */
  ownerIdx: Int32Array
  /** personIdx -> 他自己帶的 giftIdx */
  ownGiftIdx: Int32Array
  /** personIdx -> sanitize 後的志願序（giftIdx 陣列） */
  prefs: number[][]
  /** rank[p * n + g]：1..rankDepth、unranked，或 FORBIDDEN */
  rank: Int32Array
  rankDepth: number
  /** 「沒排到」的 rank 值 = rankDepth + 1 */
  unranked: number
  rng: Rng
}

export function buildProblem(input: AllocatorInput): Problem {
  const { rankDepth, seed } = input

  if (!Number.isInteger(rankDepth) || rankDepth < 1) {
    throw new Error(`rankDepth 必須是 >= 1 的整數，收到 ${rankDepth}`)
  }
  if (input.persons.length !== input.gifts.length) {
    throw new Error(
      `人數與禮物數必須相同（persons=${input.persons.length}, gifts=${input.gifts.length}）`,
    )
  }

  const n = input.persons.length
  if (n < 2) {
    throw new Error(`至少需要 2 人才能交換禮物，收到 ${n}`)
  }
  if (new Set(input.persons).size !== n) throw new Error('persons 含有重複 id')
  if (new Set(input.gifts).size !== n) throw new Error('gifts 含有重複 id')

  const oversized = findOversizedGroup(input.persons, input.groupOf)
  if (oversized !== null) {
    throw new Error(`同一人的身分超過總數的一半，排不出結果：${oversized.join('、')}`)
  }

  const rng = makeRng(seed)
  const persons = shuffle(input.persons, rng)
  const gifts = shuffle(input.gifts, rng)

  const personIdx = new Map<PersonId, number>()
  persons.forEach((p, i) => personIdx.set(p, i))
  const giftIdx = new Map<GiftId, number>()
  gifts.forEach((g, i) => giftIdx.set(g, i))

  // ownerOf 必須是 gifts -> persons 的雙射
  const ownerIdx = new Int32Array(n).fill(-1)
  const ownGiftIdx = new Int32Array(n).fill(-1)
  for (let g = 0; g < n; g++) {
    const giftId = gifts[g] as GiftId
    const owner = input.ownerOf[giftId]
    if (owner === undefined) throw new Error(`禮物 ${giftId} 沒有對應的主人`)
    const p = personIdx.get(owner)
    if (p === undefined) throw new Error(`禮物 ${giftId} 的主人 ${owner} 不在 persons 中`)
    if (ownGiftIdx[p] !== -1) throw new Error(`${owner} 對應到多於一份禮物`)
    ownerIdx[g] = p
    ownGiftIdx[p] = g
  }
  for (let p = 0; p < n; p++) {
    if (ownGiftIdx[p] === -1) throw new Error(`${persons[p]} 沒有對應的禮物`)
  }

  const unranked = rankDepth + 1
  const rank = new Int32Array(n * n).fill(unranked)
  const groups = persons.map((p) => groupKey(input.groupOf, p))
  for (let p = 0; p < n; p++) {
    for (let g = 0; g < n; g++) {
      // 自己必定與自己同組，所以「不能拿自己的」是這條規則的特例
      if (groups[p] === groups[ownerIdx[g] as number]) rank[p * n + g] = FORBIDDEN
    }
  }

  const prefs: number[][] = []
  for (let p = 0; p < n; p++) {
    const personId = persons[p] as PersonId
    const raw = input.rankings[personId] ?? []
    const seen = new Set<number>()
    const list: number[] = []
    for (const giftId of raw) {
      if (list.length >= rankDepth) break
      const g = giftIdx.get(giftId)
      if (g === undefined) continue // 不存在的 giftId（例如有人中途退出）
      if (rank[p * n + g] === FORBIDDEN) continue // 自己或同一人帶的禮物
      if (seen.has(g)) continue // 重複
      seen.add(g)
      list.push(g)
      rank[p * n + g] = list.length
    }
    prefs.push(list)
  }

  return {
    n,
    persons,
    gifts,
    personIdx,
    giftIdx,
    ownerIdx,
    ownGiftIdx,
    prefs,
    rank,
    rankDepth,
    unranked,
    rng,
  }
}
