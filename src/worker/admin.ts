import { Hono } from 'hono'
import type { AllocationResult } from '../allocator/index.js'
import { ROSTER, personName } from '../config/roster.js'
import { KIND_LABEL, KINDS, type DrawPreview, type Kind } from '../shared/api.js'
import {
  advancePhase,
  advancePhaseStmt,
  insertStateIfAbsent,
  insertStateIfAbsentStmt,
  listExcluded,
  listGifts,
  listPrefs,
  parseRanking,
  readPhase,
  readPhases,
  readSeedCommits,
  readStateValue,
  reopenStmts,
  setParticipation,
} from './db.js'
import { buildAllocatorInput, infeasibleReason, runAllocation } from './draw.js'
import { ApiError, type AppEnv } from './env.js'
import { isPhase, isNextPhase } from './phase.js'
import { readJsonBody, requireKind, requireRosterPerson } from './validate.js'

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
 * 產生某一種禮物的 seed 與 sha256(seed) 的兩筆寫入敘述。
 *
 * 兩筆都用 `WHERE NOT EXISTS` 守住，所以重複執行不會覆蓋既有的 seed。
 * 呼叫端必須把這兩筆放進**同一個 batch**（D1 的 batch 是 transaction），
 * 否則會出現「有 seed 但沒有 commit」這種無法驗證的中間狀態。
 *
 * 兩種禮物**各用自己的 seed**：兩場分開抽選、分開公布，若共用 seed，
 * 先公布的那場會在另一場還能改志願序時就把 seed 公開（§8）。
 */
async function seedWrites(db: D1Database, kind: Kind): Promise<D1PreparedStatement[]> {
  const seed = randomSeed()
  const seedCommit = await sha256Hex(seed)
  return [
    insertStateIfAbsentStmt(db, `seed:${kind}`, seed),
    insertStateIfAbsentStmt(db, `seed_commit:${kind}`, seedCommit),
  ]
}

/**
 * 設定某人是否參加某一種（`{ personId, kind, participating }`，docs/SPEC.md §1.4）。
 *
 * 抽選前都能改（臨時不能來的人要能移除）。描述與志願序都留在資料庫，只是不列入：
 * 禮物清單不顯示他的，別人排了他的禮物也會在抽選時移除、後面的順位遞補。改回參加就恢復。
 */
admin.post('/participation', async (c) => {
  const body = await readJsonBody(c.req.raw)
  const personId = requireRosterPerson(body['personId'])
  const kind = requireKind(body['kind'])
  const participating = body['participating']
  if (typeof participating !== 'boolean') throw new ApiError(400, 'participating 必須是布林值')

  await setParticipation(c.env.DB, kind, personId, participating)
  // 寫入本身帶階段條件；讀回來確認真的生效，沒生效就是已經截止
  const excluded = await listExcluded(c.env.DB)
  if (excluded[kind].has(personId) === participating) {
    const phase = await readPhase(c.env.DB, kind)
    throw new ApiError(
      409,
      phase === 'ranking'
        ? `${personName(personId)}還沒填${KIND_LABEL[kind]}的描述，排序階段不能加入`
        : `${KIND_LABEL[kind]}已經抽選，不能再調整參加名單`,
    )
  }
  return c.json({ personId, kind, participating })
})

/**
 * 提早產生 seed 並公開 sha256(seed)（docs/SPEC.md §8），還在 collecting 的每一種各一份。
 *
 * **選用** —— 不呼叫的話 `/phase` 會在推進時自動補上。這支的用途只是讓大家
 * 早點看到 hash 可以截圖存證。只能執行一次，第二次回 409。
 */
admin.post('/commit-seed', async (c) => {
  const phases = await readPhases(c.env.DB)
  const kinds = KINDS.filter((k) => phases[k] === 'collecting')
  if (kinds.length === 0) {
    throw new ApiError(409, '只能在 collecting 階段產生 seed')
  }

  const writes = (await Promise.all(kinds.map((k) => seedWrites(c.env.DB, k)))).flat()
  const results = await c.env.DB.batch(writes)
  // 每種兩筆，取每種的第一筆（seed）看有沒有真的寫進去
  const created = kinds.filter((_, i) => (results[i * 2]?.meta.changes ?? 0) > 0)
  const seedCommits = await readSeedCommits(c.env.DB)
  if (created.length === 0) {
    return c.json({ error: 'seed 已經產生過，不能重來', seedCommits }, 409)
  }
  return c.json({ seedCommits })
})

/**
 * 推進階段。這裡只處理 `collecting -> ranking`，**兩種禮物一起開放**，
 * 不參加某一種的人不檢查那一種的描述；
 * `drawing` 只能由 /draw 進入（否則會出現沒有結果的 drawing），
 * `revealed` 只能由 /reveal 進入。
 *
 * 階段**不會**自動推進 —— 全員填完描述後仍停在 `collecting`，等管理員按這支。
 * 否則最後一個人送出的瞬間就凍結全部描述，而總會有人突然想改（docs/SPEC.md §2）。
 *
 * 還沒有 seed 的那種在這裡一併產生，整組寫入放在同一個 batch（= transaction）。
 * commit–reveal 的安全性取決於**時點**而非誰按：第一次開放時 prefs 必定還是空的，
 * 所以自動補產生與管理員提早手動 commit-seed 等價（§8）。
 */
admin.post('/phase', async (c) => {
  const body = await readJsonBody(c.req.raw)
  const to = body['to']
  if (!isPhase(to)) throw new ApiError(400, '缺少合法的 to')
  if (to === 'drawing' || to === 'revealed') {
    throw new ApiError(400, `${to} 階段要用 /api/admin/${to === 'drawing' ? 'draw' : 'reveal'}`)
  }

  const phases = await readPhases(c.env.DB)
  // 正常情況兩種同時在 collecting；只推進還在 collecting 的那幾種
  const kinds = KINDS.filter((k) => phases[k] === 'collecting')
  if (kinds.length === 0 || !kinds.every((k) => isNextPhase(phases[k], to))) {
    throw new ApiError(
      409,
      `階段只能往前推一格：目前 ${KINDS.map((k) => `${KIND_LABEL[k]} ${phases[k]}`).join('、')}，不能跳到 ${to}`,
    )
  }

  const [gifts, excluded] = await Promise.all([listGifts(c.env.DB), listExcluded(c.env.DB)])
  const missing: Partial<Record<Kind, string[]>> = {}
  for (const k of kinds) {
    const participants = ROSTER.filter((p) => !excluded[k].has(p.id))
    // 排不出結果的名單不能放行：之後 /draw 會失敗，而階段又回不去
    const reason = infeasibleReason(participants.map((p) => p.id))
    if (reason !== null) throw new ApiError(409, `${KIND_LABEL[k]}：${reason}`)
    const owners = new Set(gifts.filter((g) => g.kind === k).map((g) => g.owner_id))
    const names = participants.filter((p) => !owners.has(p.id)).map((p) => p.name)
    if (names.length > 0) missing[k] = names
  }
  if (Object.keys(missing).length > 0) {
    return c.json({ error: '還有人沒填禮物描述', missing }, 409)
  }

  const commits = await readSeedCommits(c.env.DB)
  const writes: D1PreparedStatement[] = []
  for (const k of kinds) {
    if (commits[k] === null) writes.push(...(await seedWrites(c.env.DB, k)))
  }
  // 條件式 UPDATE 放在最後：phase 仍是 collecting 才會真的推進
  const phaseWrites = kinds.map((k) => advancePhaseStmt(c.env.DB, k, 'collecting', to))
  const results = await c.env.DB.batch([...writes, ...phaseWrites])

  const advanced = results.slice(writes.length)
  if (advanced.some((r) => (r.meta.changes ?? 0) === 0)) {
    throw new ApiError(409, '階段已被其他人變更，請重新整理')
  }
  return c.json({ phases: await readPhases(c.env.DB), seedCommits: await readSeedCommits(c.env.DB) })
})

/**
 * 退回填描述：把還在 `ranking` 的種類一起退回 `collecting`（docs/SPEC.md §2）。
 * 這是唯一能往回的轉換；抽選後結果已定，不能退。
 *
 * **志願序全部刪除、gift_id 全部換新**，避免有人憑原本的排序對出哪段描述改成了哪段
 * （見 reopenStmts）。描述保留；seed 還沒公開、commit 已經給大家看過，所以也不換。
 */
admin.post('/reopen', async (c) => {
  const phases = await readPhases(c.env.DB)
  const kinds = KINDS.filter((k) => phases[k] === 'ranking')
  if (kinds.length === 0) {
    throw new ApiError(409, '只有排序階段（還沒抽選）才能退回填描述')
  }
  const groups = kinds.map((k) => reopenStmts(c.env.DB, k))
  const results = await c.env.DB.batch(groups.flat())
  // 每組最後一句是階段轉換
  const size = groups[0]!.length
  if (kinds.some((_, i) => (results[(i + 1) * size - 1]!.meta.changes ?? 0) === 0)) {
    throw new ApiError(409, '階段已被其他人變更，請重新整理')
  }
  return c.json({ phases: await readPhases(c.env.DB) })
})

admin.get('/prefs', async (c) => {
  const rows = await listPrefs(c.env.DB)
  return c.json({
    prefs: rows.map((r) => ({
      personId: r.person_id,
      name: personName(r.person_id) ?? r.person_id,
      kind: r.kind,
      ranking: parseRanking(r.ranking),
      updatedAt: r.updated_at,
    })),
  })
})

/**
 * 執行某一種禮物的抽選（`{ kind }`）。兩種分開抽：先抽的那種截止，另一種還能繼續排。
 * 冪等：已有結果就直接回傳，不重算。
 *
 * 順序很重要 ——
 * 1. 先驗證禮物數量（此時 gifts 已在 collecting 結束時凍結），避免抽選失敗
 *    卻已經把階段推到 drawing、再也回不去。
 * 2. 先把階段推到 drawing 再讀 prefs，確保讀到的志願序不會在計算途中被改。
 */
admin.post('/draw', async (c) => {
  const db = c.env.DB
  const kind = requireKind((await readJsonBody(c.req.raw))['kind'])

  const existing = await readStateValue(db, `result:${kind}`)
  if (existing !== null) {
    return c.json({
      kind,
      reused: true,
      preview: previewOf(JSON.parse(existing) as AllocationResult),
    })
  }

  let phase = await readPhase(db, kind)
  if (phase !== 'ranking' && phase !== 'drawing') {
    throw new ApiError(409, `${KIND_LABEL[kind]}只能在 ranking 階段抽選（目前 ${phase}）`)
  }

  const seed = await readStateValue(db, `seed:${kind}`)
  if (seed === null) throw new ApiError(409, '還沒有 seed，請先執行 commit-seed')

  const reason = infeasibleReason((await listGifts(db, kind)).map((g) => g.owner_id))
  if (reason !== null) throw new ApiError(400, `${KIND_LABEL[kind]}：${reason}`)

  if (phase === 'ranking') {
    await advancePhase(db, kind, 'ranking', 'drawing')
    phase = await readPhase(db, kind)
  }
  if (phase !== 'drawing') throw new ApiError(409, `階段異常：${phase}`)

  // 推進到 drawing 之後參加名單才鎖定，所以要重讀一次，不能用上面檢查時讀的那份
  const input = await buildAllocatorInput(db, kind, await listGifts(db, kind), seed)
  const result = runAllocation(input)

  if (!(await insertStateIfAbsent(db, `result:${kind}`, JSON.stringify(result)))) {
    const raced = await readStateValue(db, `result:${kind}`)
    return c.json({
      kind,
      reused: true,
      preview: previewOf(JSON.parse(raced ?? '{}') as AllocationResult),
    })
  }
  return c.json({ kind, reused: false, preview: previewOf(result) })
})

/** 公布某一種禮物（`{ kind }`）。該場的 seed 與全部志願序在這之後才會對外公開。不限順序 */
admin.post('/reveal', async (c) => {
  const kind = requireKind((await readJsonBody(c.req.raw))['kind'])
  const phase = await readPhase(c.env.DB, kind)
  if (phase === 'revealed') return c.json({ kind, phase })
  if (phase !== 'drawing') {
    throw new ApiError(409, `${KIND_LABEL[kind]}只能在 drawing 階段公布（目前 ${phase}）`)
  }
  if ((await readStateValue(c.env.DB, `result:${kind}`)) === null) {
    throw new ApiError(409, '還沒有抽選結果，請先執行 draw')
  }
  if (!(await advancePhase(c.env.DB, kind, 'drawing', 'revealed'))) {
    throw new ApiError(409, '階段已被其他人變更，請重新整理')
  }
  return c.json({ kind, phase: 'revealed' })
})

/** 公布前給管理員看的摘要。刻意不含 assignment —— 管理員也不該提前知道誰拿誰 */
function previewOf(result: AllocationResult): DrawPreview {
  return {
    rankHistogram: result.rankHistogram ?? {},
    worstRank: result.worstRank ?? 0,
    sampling: result.sampling,
    optimalCount: result.optimalCount ?? 0,
    cycleSizes: (result.cycles ?? []).map((cycle) => cycle.length),
  }
}
