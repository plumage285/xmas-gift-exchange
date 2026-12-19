import type { RosterRow } from './roster.js'

/**
 * 範例名單。npm install 會把這份複製成 roster.local.ts（不進版控），真實名單請改那一份。
 * id 對應資料庫裡的資料，開始使用後不要改動或重排。
 */
export const ROSTER: readonly RosterRow[] = [
  { id: 'p01', name: '小明' },
  { id: 'p02', name: '小華' },
  { id: 'p03', name: '小美' },
  { id: 'p04', name: '阿強' },
  { id: 'p05', name: '小芳' },
  { id: 'p06', name: '大雄' },
  { id: 'p07', name: '小玉' },
  // 一人帶兩份時，第二份用獨立身分參加，samePersonAs 指向本尊
  { id: 'p08', name: '小明（第二份）', samePersonAs: 'p01' },
]
