import type { AllocationResult } from '../allocator/index.js'
import { ROSTER, RANK_DEPTH, personName } from '../config/roster.js'
import type { Kind, PublicResult, Who } from '../shared/api.js'
import type { GiftRow } from './db.js'

export type { PublicResult } from '../shared/api.js'

const displayName = (personId: string): string => personName(personId) ?? personId

export function renderResult(args: {
  kind: Kind
  result: AllocationResult
  gifts: readonly GiftRow[]
  rankings: Record<string, string[]>
  seedCommit: string | null
}): PublicResult {
  const { kind, result, gifts, rankings, seedCommit } = args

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
    kind,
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
      // 加入這條規則之前抽的結果沒有這個欄位，當時就是沒有分組
      groupOf: result.groupOf ?? {},
      rankings,
    },
  }
}
