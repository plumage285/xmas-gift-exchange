import type { PersonId } from './types.js'

export type GroupOf = Readonly<Record<PersonId, string>>

/** 同一人的所有身分共用一個 key；沒標記的人自成一組（key 就是自己的 id） */
export const groupKey = (groupOf: GroupOf | undefined, person: PersonId): string =>
  groupOf?.[person] ?? person

/**
 * 找出大到排不出結果的那一組，沒有就回 null。
 *
 * 一組 s 個身分只能拿組外的 n - s 份禮物，所以必須 s <= n - s。
 * 依 Hall 定理，每一組都滿足時必有完美匹配：任意兩個不同組的人合起來
 * 就能拿到全部 n 份，只有同組的子集需要檢查。
 */
export function findOversizedGroup(
  persons: readonly PersonId[],
  groupOf: GroupOf | undefined,
): PersonId[] | null {
  const members = new Map<string, PersonId[]>()
  for (const p of persons) {
    const key = groupKey(groupOf, p)
    members.set(key, [...(members.get(key) ?? []), p])
  }
  for (const group of members.values()) {
    if (group.length >= 2 && group.length * 2 > persons.length) return group
  }
  return null
}
