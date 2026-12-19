import { ROSTER } from './roster.local.js'

export type RosterRow = {
  id: string
  name: string
  /**
   * 這個身分其實是誰（一人帶多份時用）。同一人的身分不會互相抽到。
   * 一律指向本尊的 id，不要串接。
   */
  samePersonAs?: string
}

/**
 * 參加者名單在 `roster.local.ts`，**不進版控**（repo 是公開的，名字不該上去）；
 * repo 裡只有 `roster.example.ts`。改動需重新部署，不做報名流程。
 */
export { ROSTER }

/** 志願序深度上限。手機上排太多很痛苦，超出的部分一律視為「無所謂」 */
export const RANK_DEPTH = 8

/**
 * 給演算法的同一人分組：personId -> 本尊 id。只列出 `persons` 中真的有兩個以上
 * 身分的人；本尊沒參加時，他的另外兩個身分一樣算同一組。
 */
export function samePersonGroups(persons: readonly string[]): Record<string, string> {
  const keyOf = (id: string) => ROSTER.find((r) => r.id === id)?.samePersonAs ?? id
  const keys = persons.map(keyOf)
  const groups: Record<string, string> = {}
  persons.forEach((id, i) => {
    const key = keys[i] as string
    if (keys.filter((k) => k === key).length > 1) groups[id] = key
  })
  return groups
}

export function personName(id: string): string | undefined {
  return ROSTER.find((p) => p.id === id)?.name
}
