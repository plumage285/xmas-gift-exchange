import { allocate, findOversizedGroup, type AllocationResult, type AllocatorInput } from '../allocator/index.js'
import { personName, RANK_DEPTH, samePersonGroups } from '../config/roster.js'
import type { Kind } from '../shared/api.js'
import { listPrefs, parseRanking, type GiftRow } from './db.js'
import { ApiError } from './env.js'

/**
 * 這些人排得出結果嗎？排不出就回傳原因。開放排序與抽選前都要先問 ——
 * 階段只能往前，推進之後才發現排不出來就回不去了。
 */
export function infeasibleReason(persons: readonly string[]): string | null {
  if (persons.length < 2) return `至少要有 2 個人參加（目前 ${persons.length} 人）`
  const group = findOversizedGroup(persons, samePersonGroups(persons))
  if (group === null) return null
  const names = group.map((id) => personName(id) ?? id).join('、')
  return `${names}是同一人，不能超過參加身分的一半（目前 ${group.length}/${persons.length}），不然排不出結果`
}

/**
 * 從 D1 組出某一種禮物的演算法輸入。兩種禮物是兩場獨立的分配，
 * `gifts` 與志願序都只取同一種。
 *
 * `persons` 取自 **gifts 表的 owner**，不是 ROSTER —— 報名後沒來的人會被從
 * gifts 表刪掉（docs/SPEC.md §9），用 owner 當名單就自動處理掉他，
 * 而其他人志願序中指向他禮物的項目由 sanitize 略過。
 */
export async function buildAllocatorInput(
  db: D1Database,
  kind: Kind,
  gifts: readonly GiftRow[],
  seed: string,
): Promise<AllocatorInput> {
  const persons = gifts.map((g) => g.owner_id)
  const giftIds = gifts.map((g) => g.gift_id)
  const ownerOf: Record<string, string> = {}
  for (const g of gifts) ownerOf[g.gift_id] = g.owner_id

  const personSet = new Set(persons)
  const rankings: Record<string, string[]> = {}
  for (const row of await listPrefs(db, kind)) {
    // 只有還在名單上的人的志願序算數
    if (personSet.has(row.person_id)) rankings[row.person_id] = parseRanking(row.ranking)
  }

  return {
    persons,
    gifts: giftIds,
    ownerOf,
    groupOf: samePersonGroups(persons),
    rankings,
    rankDepth: RANK_DEPTH,
    seed,
  }
}

export function runAllocation(input: AllocatorInput): AllocationResult {
  try {
    return allocate(input)
  } catch (err) {
    // 演算法只在輸入不合法或超出數值安全範圍時拋錯，兩者都是伺服器端的問題
    throw new ApiError(500, `抽選失敗：${err instanceof Error ? err.message : String(err)}`)
  }
}
