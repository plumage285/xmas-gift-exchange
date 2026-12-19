import { makeRng, shuffle, type Rng } from '../../src/allocator/prng.js'
import type { AllocatorInput, GiftId, PersonId } from '../../src/allocator/types.js'

export const personId = (i: number): PersonId => `p${String(i).padStart(2, '0')}`
export const giftId = (i: number): GiftId => `g${String(i).padStart(2, '0')}`

export type RandomInputOptions = {
  n: number
  /** 每個人「有填志願序」的機率，0 = 全部留空、1 = 全部都填 */
  fillRatio: number
  rankDepth?: number
  /** 讓志願序刻意混入自己的禮物 / 重複項，用來測 sanitize */
  dirty?: boolean
  /** 同一人的身分分組，用索引表示：[[0, 1]] = 第 0、1 人是同一人 */
  groups?: number[][]
}

/**
 * 產生隨機測資。owner 關係固定為 gift[i] 屬於 person[i]，
 * 但 allocator 內部會依 seed 重新洗牌，所以不會造成索引上的巧合。
 */
export function randomInput(seed: string, opts: RandomInputOptions): AllocatorInput {
  const { n, fillRatio, rankDepth = 8, dirty = false, groups = [] } = opts
  const rng: Rng = makeRng(`gen:${seed}`)

  const persons = Array.from({ length: n }, (_, i) => personId(i))
  const gifts = Array.from({ length: n }, (_, i) => giftId(i))
  const ownerOf: Record<GiftId, PersonId> = {}
  gifts.forEach((g, i) => {
    ownerOf[g] = persons[i] as PersonId
  })

  const rankings: Record<PersonId, GiftId[]> = {}
  persons.forEach((p, i) => {
    if (rng() >= fillRatio) {
      rankings[p] = []
      return
    }
    const len = 1 + Math.floor(rng() * rankDepth)
    const list = shuffle(gifts, rng).slice(0, len)
    if (dirty) {
      // 混入自己的禮物與一個重複項，驗證 sanitize 會剔除
      list.push(gifts[i] as GiftId)
      if (list.length > 1) list.push(list[0] as GiftId)
    }
    rankings[p] = list
  })

  const groupOf: Record<PersonId, string> = {}
  for (const group of groups) {
    for (const i of group) groupOf[personId(i)] = personId(group[0] as number)
  }

  return { persons, gifts, ownerOf, groupOf, rankings, rankDepth, seed }
}
