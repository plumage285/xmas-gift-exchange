/**
 * 參加者名單。改動需重新部署 —— 活動名單在開始前就確定，不做報名流程。
 * 這份資料本來就是公開資訊，進版控沒有問題。
 */
export const ROSTER = [
  { id: 'p01', name: '小明' },
  { id: 'p02', name: '小華' },
  { id: 'p03', name: '小美' },
  { id: 'p04', name: '阿強' },
  { id: 'p05', name: '小芳' },
  { id: 'p06', name: '大雄' },
  { id: 'p07', name: '小玉' },
  { id: 'p08', name: '小寶' },
  { id: 'p09', name: '阿德' },
  { id: 'p10', name: '阿公' },
  { id: 'p11', name: '阿嬤' },
] as const satisfies readonly { id: string; name: string }[]

/** 志願序深度上限。手機上排太多很痛苦，超出的部分一律視為「無所謂」 */
export const RANK_DEPTH = 8

export type RosterEntry = (typeof ROSTER)[number]
export type RosterPersonId = RosterEntry['id']

export function personName(id: string): string | undefined {
  return ROSTER.find((p) => p.id === id)?.name
}
