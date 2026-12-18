/**
 * 參加者名單。改動需重新部署 —— 活動名單在開始前就確定，不做報名流程。
 * 這份資料本來就是公開資訊，進版控沒有問題。
 */
/** TODO 活動前換成真實名單。目前是佔位資料，只為了讓 API 測試跑在真實規模 */
export const ROSTER = [
  { id: 'p01', name: '範例01' },
  { id: 'p02', name: '範例02' },
  { id: 'p03', name: '範例03' },
  { id: 'p04', name: '範例04' },
  { id: 'p05', name: '範例05' },
  { id: 'p06', name: '範例06' },
  { id: 'p07', name: '範例07' },
  { id: 'p08', name: '範例08' },
  { id: 'p09', name: '範例09' },
  { id: 'p10', name: '範例10' },
  { id: 'p11', name: '範例11' },
  { id: 'p12', name: '範例12' },
] as const satisfies readonly { id: string; name: string }[]

/** 志願序深度上限。手機上排太多很痛苦，超出的部分一律視為「無所謂」 */
export const RANK_DEPTH = 8

export type RosterEntry = (typeof ROSTER)[number]
export type RosterPersonId = RosterEntry['id']

export function personName(id: string): string | undefined {
  return ROSTER.find((p) => p.id === id)?.name
}
