import { personName, RANK_DEPTH } from '../config/roster.js'
import { DESCR_MAX, DESCR_MIN, isKind, KINDS, type Kind } from '../shared/api.js'
import { ApiError } from './env.js'

export { DESCR_MAX, DESCR_MIN } from '../shared/api.js'

/** 控制字元（含換行）。描述是「一行」，換行會破壞所有排版 */
const CONTROL_CHARS = /\p{Cc}/u

export async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    throw new ApiError(400, '請求內容不是合法的 JSON')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ApiError(400, '請求內容必須是 JSON 物件')
  }
  return body as Record<string, unknown>
}

export function requireRosterPerson(value: unknown): string {
  if (typeof value !== 'string' || value === '') {
    throw new ApiError(400, '缺少 personId')
  }
  if (personName(value) === undefined) {
    throw new ApiError(400, `名單中沒有這個人：${value}`)
  }
  return value
}

export function requireDescr(value: unknown): string {
  if (typeof value !== 'string') throw new ApiError(400, '缺少 descr')
  const descr = value.trim()
  // 用 code point 計數，一個 emoji 算一個字而不是兩個
  const length = [...descr].length
  if (length < DESCR_MIN) throw new ApiError(400, '描述不能是空白')
  if (length > DESCR_MAX) throw new ApiError(400, `描述最多 ${DESCR_MAX} 個字（目前 ${length} 個）`)
  if (CONTROL_CHARS.test(descr)) throw new ApiError(400, '描述只能是一行，不能含換行或控制字元')
  return descr
}

/**
 * 志願序驗證。刻意**允許空陣列**，也**允許含自己帶的禮物** ——
 * 後者是匿名性的要求：排序頁必須顯示全部 n 份禮物，若伺服器拒絕「排到自己」
 * 就等於告訴冒名者哪一份是該人的（docs/SPEC.md §3）。分配時由演算法忽略。
 */
export function requireRanking(value: unknown, knownGiftIds: ReadonlySet<string>): string[] {
  if (!Array.isArray(value)) throw new ApiError(400, 'ranking 必須是陣列')
  if (value.length > RANK_DEPTH) {
    throw new ApiError(400, `志願序最多 ${RANK_DEPTH} 個（目前 ${value.length} 個）`)
  }
  const seen = new Set<string>()
  const ranking: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') throw new ApiError(400, 'ranking 的元素必須是 giftId 字串')
    if (!knownGiftIds.has(item)) throw new ApiError(400, `不存在的禮物：${item}`)
    if (seen.has(item)) throw new ApiError(400, `志願序中有重複的禮物：${item}`)
    seen.add(item)
    ranking.push(item)
  }
  return ranking
}

export function requireKind(value: unknown): Kind {
  if (!isKind(value)) {
    throw new ApiError(400, `kind 必須是 ${KINDS.join(' 或 ')}（收到 ${String(value)}）`)
  }
  return value
}

/**
 * `{ normal?: X, flea?: X }` 形式的欄位：至少要有一種，其餘 key 一律拒絕。
 * 只給一種代表「只更新這一種」—— 沒給的那種保持原樣，不會被清掉。
 */
export function requireKindMap(value: unknown, field: string): Partial<Record<Kind, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ApiError(400, `${field} 必須是 { normal?, flea? } 物件`)
  }
  const entries = Object.entries(value as Record<string, unknown>)
  for (const [k] of entries) {
    if (!isKind(k)) throw new ApiError(400, `${field} 只能有 ${KINDS.join('、')}（收到 ${k}）`)
  }
  const present = entries.filter(([, v]) => v !== undefined)
  if (present.length === 0) throw new ApiError(400, `${field} 至少要有一種`)
  return Object.fromEntries(present) as Partial<Record<Kind, unknown>>
}
