import type { AllocationResult } from '../allocator/index.js'
import { ROSTER, RANK_DEPTH, personName } from '../config/roster.js'
import type { GiftRow } from './db.js'

type Who = { personId: string; name: string }

/**
 * 公布頁用的結果（docs/SPEC.md §4、§7）。
 * 只在 `phase === 'revealed'` 之後才會離開伺服器。
 */
export type PublicResult = {
  assignment: Array<{
    receiverId: string
    receiver: string
    giftId: string
    giftDescr: string
    giverId: string
    giver: string
    rank: number
  }>
  /** cycles[k][i] 帶來的禮物，給了 cycles[k][(i+1) % len] */
  cycles: Array<Array<Who & { giftId: string; giftDescr: string }>>
  rankHistogram: Record<string, number>
  worstRank: number
  rankDepth: number
  /** 'uniform' = 在所有同樣好的分配中均勻抽選；'deterministic' = 規模過大而退回單一解 */
  sampling: AllocationResult['sampling']
  /**
   * 同樣好的分配共有幾組。公布頁要不要顯示隨意 —— 刻意不提供「某人拿到某禮物的
   * 機率」，那個數字現場解釋成本太高（§7）。
   */
  optimalCount: number
  contested: Array<{ giftId: string; giftDescr: string; contenders: Who[]; winner: Who }>
  /** 讓任何人能在瀏覽器裡用同一支純函式重算比對（docs/SPEC.md §8） */
  verification: {
    seed: string
    seedCommit: string | null
    rankDepth: number
    persons: string[]
    gifts: string[]
    ownerOf: Record<string, string>
    rankings: Record<string, string[]>
  }
}

const displayName = (personId: string): string => personName(personId) ?? personId

export function renderResult(args: {
  result: AllocationResult
  gifts: readonly GiftRow[]
  rankings: Record<string, string[]>
  seedCommit: string | null
}): PublicResult {
  const { result, gifts, rankings, seedCommit } = args

  const descrOf = new Map(gifts.map((g) => [g.gift_id, g.descr]))
  const ownerOfGift = new Map(gifts.map((g) => [g.gift_id, g.owner_id]))
  const giftOfOwner = new Map(gifts.map((g) => [g.owner_id, g.gift_id]))

  const who = (personId: string): Who => ({ personId, name: displayName(personId) })
  const node = (personId: string): Who & { giftId: string; giftDescr: string } => {
    const giftId = giftOfOwner.get(personId) ?? ''
    return { ...who(personId), giftId, giftDescr: descrOf.get(giftId) ?? '' }
  }

  // 依 ROSTER 順序排，公布頁的查詢對照表才有穩定的瀏覽順序
  const rosterOrder = new Map(ROSTER.map((p, i) => [p.id as string, i]))
  const assignment = Object.entries(result.assignment)
    .map(([receiverId, giftId]) => {
      const giverId = ownerOfGift.get(giftId) ?? ''
      return {
        receiverId,
        receiver: displayName(receiverId),
        giftId,
        giftDescr: descrOf.get(giftId) ?? '',
        giverId,
        giver: displayName(giverId),
        rank: result.rankOf[receiverId] ?? RANK_DEPTH + 1,
      }
    })
    .sort(
      (a, b) =>
        (rosterOrder.get(a.receiverId) ?? Number.MAX_SAFE_INTEGER) -
        (rosterOrder.get(b.receiverId) ?? Number.MAX_SAFE_INTEGER),
    )

  const ownerOf: Record<string, string> = {}
  for (const g of gifts) ownerOf[g.gift_id] = g.owner_id

  return {
    assignment,
    cycles: result.cycles.map((cycle) => cycle.map(node)),
    rankHistogram: result.rankHistogram,
    worstRank: result.worstRank,
    rankDepth: RANK_DEPTH,
    sampling: result.sampling,
    optimalCount: result.optimalCount,
    contested: result.contested.map((c) => ({
      giftId: c.giftId,
      giftDescr: descrOf.get(c.giftId) ?? '',
      contenders: c.contenders.map(who),
      winner: who(c.winner),
    })),
    verification: {
      seed: result.seed,
      seedCommit,
      rankDepth: RANK_DEPTH,
      persons: gifts.map((g) => g.owner_id),
      gifts: gifts.map((g) => g.gift_id),
      ownerOf,
      rankings,
    },
  }
}
