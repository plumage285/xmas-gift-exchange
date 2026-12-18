import { ApiError } from './env.js'
import { isPhase, type Phase } from './phase.js'

export type GiftRow = {
  gift_id: string
  owner_id: string
  descr: string
  updated_at: number
}

export type PrefRow = {
  person_id: string
  ranking: string
  updated_at: number
}

export type StateKey = 'phase' | 'seed_commit' | 'seed' | 'result'

export async function readStateValue(db: D1Database, k: StateKey): Promise<string | null> {
  const row = await db.prepare('SELECT v FROM state WHERE k = ?').bind(k).first<{ v: string }>()
  return row?.v ?? null
}

export async function readPhase(db: D1Database): Promise<Phase> {
  const v = await readStateValue(db, 'phase')
  if (!isPhase(v)) {
    // migration 會種入 'collecting'；讀不到代表資料庫沒套 migration
    throw new ApiError(500, `資料庫的 phase 欄位異常：${String(v)}`)
  }
  return v
}

export async function listGifts(db: D1Database): Promise<GiftRow[]> {
  const { results } = await db
    .prepare('SELECT gift_id, owner_id, descr, updated_at FROM gifts ORDER BY gift_id')
    .all<GiftRow>()
  return results
}

export async function listPrefs(db: D1Database): Promise<PrefRow[]> {
  const { results } = await db
    .prepare('SELECT person_id, ranking, updated_at FROM prefs ORDER BY person_id')
    .all<PrefRow>()
  return results
}

/**
 * 依 owner_id upsert。`gift_id` 只在第一次 insert 時產生，覆寫描述不會換 id ——
 * 換 id 沒有安全好處，但會讓已填的志願序指向不存在的禮物。
 */
export async function upsertGift(
  db: D1Database,
  args: { personId: string; descr: string; giftId: string; now: number },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO gifts (gift_id, owner_id, descr, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(owner_id) DO UPDATE SET descr = excluded.descr, updated_at = excluded.updated_at`,
    )
    .bind(args.giftId, args.personId, args.descr, args.now)
    .run()
}

export async function upsertPrefs(
  db: D1Database,
  args: { personId: string; ranking: readonly string[]; now: number },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO prefs (person_id, ranking, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(person_id) DO UPDATE SET ranking = excluded.ranking, updated_at = excluded.updated_at`,
    )
    .bind(args.personId, JSON.stringify(args.ranking), args.now)
    .run()
}

/**
 * 條件式階段轉換。回傳 false 代表當下的 phase 已不是 `from`
 * （有人搶先推進，或呼叫端讀到的是舊值）—— 呼叫端應回 409 而非覆寫。
 */
export async function advancePhase(db: D1Database, from: Phase, to: Phase): Promise<boolean> {
  const res = await db
    .prepare(`UPDATE state SET v = ? WHERE k = 'phase' AND v = ?`)
    .bind(to, from)
    .run()
  return (res.meta.changes ?? 0) > 0
}

/**
 * 只在該 key 還不存在時寫入，回傳是否真的寫進去了。
 * 用一道 SQL 完成「檢查 + 寫入」，避免 read-then-write 競態
 * —— seed 與 result 都必須「只能產生一次」。
 */
export async function insertStateIfAbsent(
  db: D1Database,
  k: StateKey,
  v: string,
): Promise<boolean> {
  const res = await db
    .prepare(`INSERT INTO state (k, v) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM state WHERE k = ?)`)
    .bind(k, v, k)
    .run()
  return (res.meta.changes ?? 0) > 0
}

/** 解析 prefs.ranking。資料庫裡的值理論上一定合法，壞掉時當成「沒排」而不是整場崩掉 */
export function parseRanking(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((x): x is string => typeof x === 'string')
  } catch {
    return []
  }
}
