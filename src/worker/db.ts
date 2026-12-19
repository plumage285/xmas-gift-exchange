import { KINDS, type Kind, type Phases } from '../shared/api.js'
import { ApiError } from './env.js'
import { isPhase, type Phase } from './phase.js'

export type GiftRow = {
  gift_id: string
  owner_id: string
  kind: Kind
  descr: string
  updated_at: number
}

export type PrefRow = {
  person_id: string
  kind: Kind
  ranking: string
  updated_at: number
}

/** state 的每個 key 都分兩種禮物各一份（docs/SPEC.md §1.3） */
export type StateKey = `${'phase' | 'seed_commit' | 'seed' | 'result'}:${Kind}`

export async function readStateValue(db: D1Database, k: StateKey): Promise<string | null> {
  const row = await db.prepare('SELECT v FROM state WHERE k = ?').bind(k).first<{ v: string }>()
  return row?.v ?? null
}

export async function readPhase(db: D1Database, kind: Kind): Promise<Phase> {
  const v = await readStateValue(db, `phase:${kind}`)
  if (!isPhase(v)) {
    // migration 會種入 'collecting'；讀不到代表資料庫沒套 migration
    throw new ApiError(500, `資料庫的 phase:${kind} 欄位異常：${String(v)}`)
  }
  return v
}

export async function readPhases(db: D1Database): Promise<Phases> {
  const [normal, flea] = await Promise.all(KINDS.map((k) => readPhase(db, k)))
  return { normal: normal as Phase, flea: flea as Phase }
}

export async function readSeedCommits(db: D1Database): Promise<Record<Kind, string | null>> {
  const [normal, flea] = await Promise.all(
    KINDS.map((k) => readStateValue(db, `seed_commit:${k}`)),
  )
  return { normal: normal ?? null, flea: flea ?? null }
}

/**
 * 「不參加」用 state 表的 `excluded:<kind>:<personId>` 記錄，有這個 key 就是不參加。
 * 一人一種一個 key，切換是單一敘述，不會有 read-modify-write 競態。
 */
const excludedKey = (kind: Kind, personId: string): string => `excluded:${kind}:${personId}`

export async function listExcluded(db: D1Database): Promise<Record<Kind, Set<string>>> {
  const { results } = await db
    .prepare(`SELECT k FROM state WHERE k LIKE 'excluded:%'`)
    .all<{ k: string }>()
  const keys = new Set(results.map((r) => r.k))
  const of = (kind: Kind): Set<string> => {
    const prefix = excludedKey(kind, '')
    return new Set([...keys].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)))
  }
  return { normal: of('normal'), flea: of('flea') }
}

/**
 * 設定某人是否參加某一種。抽選前（collecting、ranking）才會生效，條件寫在同一道 SQL 裡。
 * ranking 時不能再填描述，所以那時要加回來的人必須已經有描述，否則他沒有禮物可以換。
 */
export async function setParticipation(
  db: D1Database,
  kind: Kind,
  personId: string,
  participating: boolean,
): Promise<void> {
  const key = excludedKey(kind, personId)
  const phaseKey = `phase:${kind}`
  const stmt = participating
    ? db
        .prepare(
          `DELETE FROM state WHERE k = ?1 AND (
             EXISTS (SELECT 1 FROM state WHERE k = ?2 AND v = 'collecting')
             OR (
               EXISTS (SELECT 1 FROM state WHERE k = ?2 AND v = 'ranking')
               AND EXISTS (SELECT 1 FROM gifts WHERE owner_id = ?3 AND kind = ?4)
             )
           )`,
        )
        .bind(key, phaseKey, personId, kind)
    : db
        .prepare(
          `INSERT OR IGNORE INTO state (k, v) SELECT ?1, '1'
           WHERE EXISTS (SELECT 1 FROM state WHERE k = ?2 AND v IN ('collecting', 'ranking'))`,
        )
        .bind(key, phaseKey)
  await stmt.run()
}

/** 某一種的所有 giftId，**含不參加者的**。只用來驗證志願序裡的 id 是真的 */
export async function listAllGiftIds(db: D1Database, kind: Kind): Promise<Set<string>> {
  const { results } = await db
    .prepare('SELECT gift_id FROM gifts WHERE kind = ?')
    .bind(kind)
    .all<{ gift_id: string }>()
  return new Set(results.map((r) => r.gift_id))
}

/**
 * 不給 kind 就回傳兩種的全部禮物。**不參加者的禮物一律不回傳**（資料庫裡仍保留）——
 * 禮物清單、抽選與公布都經過這裡，排除規則只寫在這一處。
 */
export async function listGifts(db: D1Database, kind?: Kind): Promise<GiftRow[]> {
  const sql = `SELECT gift_id, owner_id, kind, descr, updated_at FROM gifts
    WHERE NOT EXISTS (
      SELECT 1 FROM state WHERE k = 'excluded:' || gifts.kind || ':' || gifts.owner_id
    )`
  const stmt =
    kind === undefined
      ? db.prepare(`${sql} ORDER BY gift_id`)
      : db.prepare(`${sql} AND kind = ? ORDER BY gift_id`).bind(kind)
  return (await stmt.all<GiftRow>()).results
}

export async function listPrefs(db: D1Database, kind?: Kind): Promise<PrefRow[]> {
  const sql = 'SELECT person_id, kind, ranking, updated_at FROM prefs'
  const stmt =
    kind === undefined
      ? db.prepare(`${sql} ORDER BY person_id`)
      : db.prepare(`${sql} WHERE kind = ? ORDER BY person_id`).bind(kind)
  return (await stmt.all<PrefRow>()).results
}

/**
 * 依 (owner_id, kind) upsert。`gift_id` 只在第一次 insert 時產生，覆寫描述不會換 id ——
 * 換 id 沒有安全好處，但會讓已填的志願序指向不存在的禮物。
 *
 * 回傳 statement 而不直接執行：一次送出兩種描述時，呼叫端要把它們放進同一個 batch。
 */
export function upsertGiftStmt(
  db: D1Database,
  args: { personId: string; kind: Kind; descr: string; giftId: string; now: number },
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO gifts (gift_id, owner_id, kind, descr, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, kind) DO UPDATE SET descr = excluded.descr, updated_at = excluded.updated_at`,
    )
    .bind(args.giftId, args.personId, args.kind, args.descr, args.now)
}

export function upsertPrefsStmt(
  db: D1Database,
  args: { personId: string; kind: Kind; ranking: readonly string[]; now: number },
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO prefs (person_id, kind, ranking, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(person_id, kind) DO UPDATE SET ranking = excluded.ranking, updated_at = excluded.updated_at`,
    )
    .bind(args.personId, args.kind, JSON.stringify(args.ranking), args.now)
}

/** 條件式階段轉換的 statement：只有當下 phase 仍是 `from` 才會改（meta.changes = 1） */
export function advancePhaseStmt(
  db: D1Database,
  kind: Kind,
  from: Phase,
  to: Phase,
): D1PreparedStatement {
  return db.prepare(`UPDATE state SET v = ? WHERE k = ? AND v = ?`).bind(to, `phase:${kind}`, from)
}

/**
 * 從 `ranking` 退回 `collecting` 的整組敘述，要放在同一個 batch 執行；最後一句是階段轉換。
 *
 * 除了刪志願序，**也換掉全部 gift_id**：id 不變的話，比對前後清單或手機裡的舊草稿，
 * 就知道哪段描述改成了哪段。換掉之後舊草稿的 id 全部失效，不必靠每支手機自己清。
 * `round` 讓前端知道清單已經是新的一輪，不能沿用快取。
 */
export function reopenStmts(db: D1Database, kind: Kind): D1PreparedStatement[] {
  const phaseKey = `phase:${kind}`
  const guard = `EXISTS (SELECT 1 FROM state WHERE k = ?2 AND v = 'ranking')`
  return [
    db.prepare(`DELETE FROM prefs WHERE kind = ?1 AND ${guard}`).bind(kind, phaseKey),
    db
      .prepare(`UPDATE gifts SET gift_id = lower(hex(randomblob(6))) WHERE kind = ?1 AND ${guard}`)
      .bind(kind, phaseKey),
    db
      .prepare(
        `INSERT INTO state (k, v) SELECT ?1, '1' WHERE ${guard}
         ON CONFLICT (k) DO UPDATE SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT)`,
      )
      .bind(`round:${kind}`, phaseKey),
    advancePhaseStmt(db, kind, 'ranking', 'collecting'),
  ]
}

/** 每種被退回過幾次（沒有就是 0） */
export async function readRounds(db: D1Database): Promise<Record<Kind, number>> {
  const { results } = await db
    .prepare(`SELECT k, v FROM state WHERE k IN ('round:normal', 'round:flea')`)
    .all<{ k: string; v: string }>()
  const of = (kind: Kind) => Number(results.find((r) => r.k === `round:${kind}`)?.v ?? 0)
  return { normal: of('normal'), flea: of('flea') }
}

/**
 * 條件式階段轉換。回傳 false 代表當下的 phase 已不是 `from`
 * （有人搶先推進，或呼叫端讀到的是舊值）—— 呼叫端應回 409 而非覆寫。
 */
export async function advancePhase(
  db: D1Database,
  kind: Kind,
  from: Phase,
  to: Phase,
): Promise<boolean> {
  const res = await advancePhaseStmt(db, kind, from, to).run()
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
  const res = await insertStateIfAbsentStmt(db, k, v).run()
  return (res.meta.changes ?? 0) > 0
}

export function insertStateIfAbsentStmt(
  db: D1Database,
  k: StateKey,
  v: string,
): D1PreparedStatement {
  return db
    .prepare(`INSERT INTO state (k, v) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM state WHERE k = ?)`)
    .bind(k, v, k)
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
