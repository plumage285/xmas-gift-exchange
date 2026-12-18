/**
 * 參加者名單。改動需重新部署 —— 活動名單在開始前就確定，不做報名流程。
 * 這份資料本來就是公開資訊，進版控沒有問題。
 */
export const ROSTER = [
  { id: 'p01', name: '範例一號' },
  { id: 'p02', name: '範例二號' },
] as const satisfies readonly { id: string; name: string }[]

/** 志願序深度上限。手機上排太多很痛苦，超出的部分一律視為「無所謂」 */
export const RANK_DEPTH = 8

export type RosterEntry = (typeof ROSTER)[number]
export type RosterPersonId = RosterEntry['id']

export function personName(id: string): string | undefined {
  return ROSTER.find((p) => p.id === id)?.name
}
