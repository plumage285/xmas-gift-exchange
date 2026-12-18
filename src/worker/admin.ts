import { Hono } from 'hono'
import type { AllocationResult } from '../allocator/index.js'
import { ROSTER, personName } from '../config/roster.js'
import {
  advancePhase,
  insertStateIfAbsent,
  listGifts,
  listPrefs,
  parseRanking,
  readPhase,
  readStateValue,
} from './db.js'
import { buildAllocatorInput, runAllocation } from './draw.js'
import { ApiError, type AppEnv } from './env.js'
import { isPhase, isNextPhase } from './phase.js'
import { readJsonBody } from './validate.js'

const hex = (bytes: Uint8Array): string =>
  [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')

/** 32 bytes 的密碼學隨機數，以小寫 hex 字串表示 */
function randomSeed(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return hex(bytes)
}

/** commit = sha256(seed 的 hex 字串 的 UTF-8 bytes)，公布頁照此重算驗證 */
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return hex(new Uint8Array(digest))
}

/** 定時比較，避免用回應時間逐字元猜 secret。長度本身會外洩，可接受 */
function secretMatches(provided: string, expected: string): boolean {
  const a = new TextEncoder().encode(provided)
  const b = new TextEncoder().encode(expected)
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= (a[i] as number) ^ (b[i] as number)
  return diff === 0
}

export const admin = new Hono<AppEnv>()

admin.use('*', async (c, next) => {
  const expected = c.env.ADMIN_SECRET
  // 沒設 secret 就一律拒絕 —— fail closed，而不是變成人人可管理
  if (typeof expected !== 'string' || expected === '') {
    throw new ApiError(500, '伺服器未設定 ADMIN_SECRET')
  }
  const provided = c.req.header('X-Admin-Secret') ?? ''
  if (!secretMatches(provided, expected)) throw new ApiError(401, '管理密碼錯誤')
  await next()
})

/**
 * 產生 seed 與 sha256(seed) 的兩筆寫入敘述。
 *
 * 兩筆都用 `WHERE NOT EXISTS` 守住，所以重複執行不會覆蓋既有的 seed。
 * 呼叫端必須把這兩筆放進**同一個 batch**（D1 的 batch 是 transaction），
 * 否則會出現「有 seed 但沒有 commit」這種無法驗證的中間狀態。
 */
async function seedWrites(db: D1Database): Promise<D1PreparedStatement[]> {
  const seed = randomSeed()
  const seedCommit = await sha256Hex(seed)
  return [
    db
      .prepare(
        `INSERT INTO state (k, v) SELECT 'seed', ? WHERE NOT EXISTS (SELECT 1 FROM state WHERE k = 'seed')`,
      )
      .bind(seed),
    db
      .prepare(
        `INSERT INTO state (k, v) SELECT 'seed_commit', ? WHERE NOT EXISTS (SELECT 1 FROM state WHERE k = 'seed_commit')`,
      )
      .bind(seedCommit),
  ]
}

/**
 * 提早產生 seed 並公開 sha256(seed)（docs/SPEC.md §8）。
 *
 * **選用** —— 不呼叫的話 `/phase` 會在推進時自動補上。這支的用途只是讓大家
 * 早點看到 hash 可以截圖存證。只能執行一次，第二次回 409。
 */
admin.post('/commit-seed', async (c) => {
  const phase = await readPhase(c.env.DB)
  if (phase !== 'collecting') {
    throw new ApiError(409, `只能在 collecting 階段產生 seed（目前 ${phase}）`)
  }

  const [seedWrite] = await c.env.DB.batch(await seedWrites(c.env.DB))
  if ((seedWrite?.meta.changes ?? 0) === 0) {
    const existing = await readStateValue(c.env.DB, 'seed_commit')
    return c.json({ error: 'seed 已經產生過，不能重來', seedCommit: existing }, 409)
  }
  return c.json({ seedCommit: await readStateValue(c.env.DB, 'seed_commit') })
})

/**
 * 推進階段。這裡只處理 `collecting -> ranking`；
 * `drawing` 只能由 /draw 進入（否則會出現沒有結果的 drawing），
 * `revealed` 只能由 /reveal 進入。
 *
 * 階段**不會**自動推進 —— 全員填完描述後仍停在 `collecting`，等管理員按這支。
 * 否則最後一個人送出的瞬間就凍結全部描述，而總會有人突然想改（docs/SPEC.md §2）。
 *
 * 還沒有 seed 的話在這裡一併產生，整組寫入放在同一個 batch（= transaction）。
 * commit–reveal 的安全性取決於**時點**而非誰按：此刻 prefs 必定還是空的，
 * 所以自動補產生與管理員提早手動 commit-seed 等價（§8）。
 */
admin.post('/phase', async (c) => {
  const body = await readJsonBody(c.req.raw)
  const to = body['to']
  if (!isPhase(to)) throw new ApiError(400, '缺少合法的 to')

  const from = await readPhase(c.env.DB)
  if (!isNextPhase(from, to)) {
    throw new ApiError(409, `階段只能往前推一格：目前 ${from}，不能跳到 ${to}`)
  }
  if (to !== 'ranking') {
    throw new ApiError(400, `${to} 階段要用 /api/admin/${to === 'drawing' ? 'draw' : 'reveal'}`)
  }

  const owners = new Set((await listGifts(c.env.DB)).map((g) => g.owner_id))
  const missing = ROSTER.filter((p) => !owners.has(p.id)).map((p) => p.name)
  if (missing.length > 0) {
    return c.json({ error: '還有人沒填禮物描述', missing }, 409)
  }

  const writes =
    (await readStateValue(c.env.DB, 'seed_commit')) === null ? await seedWrites(c.env.DB) : []
  // 條件式 UPDATE 放在最後：phase 仍是 from 才會真的推進
  writes.push(
    c.env.DB.prepare(`UPDATE state SET v = ? WHERE k = 'phase' AND v = ?`).bind(to, from),
  )
  const results = await c.env.DB.batch(writes)

  if ((results[results.length - 1]?.meta.changes ?? 0) === 0) {
    throw new ApiError(409, '階段已被其他人變更，請重新整理')
  }
  return c.json({ phase: to, seedCommit: await readStateValue(c.env.DB, 'seed_commit') })
})

admin.get('/prefs', async (c) => {
  const rows = await listPrefs(c.env.DB)
  return c.json({
    prefs: rows.map((r) => ({
      personId: r.person_id,
      name: personName(r.person_id) ?? r.person_id,
      ranking: parseRanking(r.ranking),
      updatedAt: r.updated_at,
    })),
  })
})

/**
 * 執行抽選。冪等：已有結果就直接回傳，不重算。
 *
 * 順序很重要 ——
 * 1. 先驗證禮物數量（此時 gifts 已在 collecting 結束時凍結），避免抽選失敗
 *    卻已經把階段推到 drawing、再也回不去。
 * 2. 先把階段推到 drawing 再讀 prefs，確保讀到的志願序不會在計算途中被改。
 */
admin.post('/draw', async (c) => {
  const db = c.env.DB

  const existing = await readStateValue(db, 'result')
  if (existing !== null) {
    return c.json({ reused: true, preview: previewOf(JSON.parse(existing) as AllocationResult) })
  }

  let phase = await readPhase(db)
  if (phase !== 'ranking' && phase !== 'drawing') {
    throw new ApiError(409, `只能在 ranking 階段抽選（目前 ${phase}）`)
  }

  const seed = await readStateValue(db, 'seed')
  if (seed === null) throw new ApiError(409, '還沒有 seed，請先執行 commit-seed')

  const gifts = await listGifts(db)
  if (gifts.length < 2) {
    throw new ApiError(400, `至少要有 2 份禮物才能抽選（目前 ${gifts.length} 份）`)
  }

  if (phase === 'ranking') {
    await advancePhase(db, 'ranking', 'drawing')
    phase = await readPhase(db)
  }
  if (phase !== 'drawing') throw new ApiError(409, `階段異常：${phase}`)

  const input = await buildAllocatorInput(db, gifts, seed)
  const result = runAllocation(input)

  if (!(await insertStateIfAbsent(db, 'result', JSON.stringify(result)))) {
    const raced = await readStateValue(db, 'result')
    return c.json({
      reused: true,
      preview: previewOf(JSON.parse(raced ?? '{}') as AllocationResult),
    })
  }
  return c.json({ reused: false, preview: previewOf(result) })
})

/** 公布。seed 與全部志願序在這之後才會對外公開 */
admin.post('/reveal', async (c) => {
  const phase = await readPhase(c.env.DB)
  if (phase === 'revealed') return c.json({ phase })
  if (phase !== 'drawing') throw new ApiError(409, `只能在 drawing 階段公布（目前 ${phase}）`)
  if ((await readStateValue(c.env.DB, 'result')) === null) {
    throw new ApiError(409, '還沒有抽選結果，請先執行 draw')
  }
  if (!(await advancePhase(c.env.DB, 'drawing', 'revealed'))) {
    throw new ApiError(409, '階段已被其他人變更，請重新整理')
  }
  return c.json({ phase: 'revealed' })
})

/** 公布前給管理員看的摘要。刻意不含 assignment —— 管理員也不該提前知道誰拿誰 */
function previewOf(result: AllocationResult): {
  rankHistogram: Record<string, number>
  worstRank: number
  /** 抽選方式。讓管理員看得見「有沒有因為規模過大而退回單一解」 */
  sampling: AllocationResult['sampling']
  optimalCount: number
  cycleSizes: number[]
} {
  return {
    rankHistogram: result.rankHistogram ?? {},
    worstRank: result.worstRank ?? 0,
    sampling: result.sampling,
    optimalCount: result.optimalCount ?? 0,
    cycleSizes: (result.cycles ?? []).map((cycle) => cycle.length),
  }
}
