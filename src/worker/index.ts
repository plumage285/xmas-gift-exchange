import { Hono } from 'hono'
import type { AllocationResult } from '../allocator/index.js'
import { RANK_DEPTH, ROSTER, personName } from '../config/roster.js'
import type { SubmissionProgress } from '../shared/api.js'
import { admin } from './admin.js'
import {
  listGifts,
  listPrefs,
  parseRanking,
  readPhase,
  readStateValue,
  upsertGift,
  upsertPrefs,
} from './db.js'
import { ApiError, type AppEnv } from './env.js'
import { renderResult } from './result.js'
import { readJsonBody, requireDescr, requireRanking, requireRosterPerson } from './validate.js'

const app = new Hono<AppEnv>()

app.route('/api/admin', admin)

app.get('/api/bootstrap', async (c) => {
  const [phase, seedCommit] = await Promise.all([
    readPhase(c.env.DB),
    readStateValue(c.env.DB, 'seed_commit'),
  ])
  return c.json({
    phase,
    roster: ROSTER.map((p) => ({ personId: p.id, name: p.name })),
    rankDepth: RANK_DEPTH,
    seedCommit,
  })
})

/**
 * 匿名禮物清單。**絕不包含 ownerId**（`revealed` 前），每次請求重新打亂順序。
 *
 * `collecting` 階段一律 403：此時 /api/status 看得到「誰剛剛交了」，若同時能讀
 * 清單，比對前後差異就能把新出現的描述對上那個人。描述只在 `ranking` 之後
 * 才需要被看到，關掉這段時間的讀取是零成本的。見 docs/SPEC.md §3。
 */
app.get('/api/gifts', async (c) => {
  const phase = await readPhase(c.env.DB)
  if (phase === 'collecting') {
    throw new ApiError(403, '收集階段還不能看禮物清單')
  }

  const gifts = shuffled(await listGifts(c.env.DB))
  if (phase === 'revealed') {
    return c.json(
      gifts.map((g) => ({
        giftId: g.gift_id,
        descr: g.descr,
        ownerName: personName(g.owner_id) ?? g.owner_id,
      })),
    )
  }
  return c.json(gifts.map((g) => ({ giftId: g.gift_id, descr: g.descr })))
})

app.post('/api/gift', async (c) => {
  const phase = await readPhase(c.env.DB)
  if (phase !== 'collecting') throw new ApiError(403, `${phase} 階段不能再修改禮物描述`)

  const body = await readJsonBody(c.req.raw)
  const personId = requireRosterPerson(body['personId'])
  const descr = requireDescr(body['descr'])

  // gift_id 必須隨機：由 owner_id 衍生或用遞增序號都會讓提交順序洩漏主人（§1.2）
  const giftId = crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  await upsertGift(c.env.DB, { personId, descr, giftId, now: Date.now() })
  return c.json({ ok: true })
})

app.post('/api/prefs', async (c) => {
  const phase = await readPhase(c.env.DB)
  if (phase !== 'ranking') throw new ApiError(403, `${phase} 階段不能修改志願序`)

  const body = await readJsonBody(c.req.raw)
  const personId = requireRosterPerson(body['personId'])
  const knownGiftIds = new Set((await listGifts(c.env.DB)).map((g) => g.gift_id))
  const ranking = requireRanking(body['ranking'], knownGiftIds)

  await upsertPrefs(c.env.DB, { personId, ranking, now: Date.now() })
  return c.json({ ok: true, count: ranking.length })
})

/**
 * 全站的輪詢端點（前端每 3 秒打一次），同時餵三個地方：
 * 階段切換偵測、「還沒填：誰」、身分切換選單的已填標記。
 *
 * 與 /api/bootstrap 刻意分開 —— 後者含 roster，太肥不適合輪詢。
 *
 * **只回 done 與 updatedAt，絕不含任何描述內容或志願序內容**（docs/SPEC.md §3）。
 */
app.get('/api/status', async (c) => {
  const [phase, gifts, prefs] = await Promise.all([
    readPhase(c.env.DB),
    listGifts(c.env.DB),
    listPrefs(c.env.DB),
  ])

  // 以 ROSTER 為基準展開，缺席者也要有一列（done: false），前端才列得出「還沒填：誰」
  const progress = (updatedAtOf: Map<string, number>): SubmissionProgress[] =>
    ROSTER.map((p) => ({
      personId: p.id,
      name: p.name,
      done: updatedAtOf.has(p.id),
      updatedAt: updatedAtOf.get(p.id) ?? null,
    }))

  return c.json({
    phase,
    total: ROSTER.length,
    gifts: progress(new Map(gifts.map((g) => [g.owner_id, g.updated_at]))),
    prefs: progress(new Map(prefs.map((p) => [p.person_id, p.updated_at]))),
  })
})

app.get('/api/result', async (c) => {
  const phase = await readPhase(c.env.DB)
  if (phase !== 'revealed') throw new ApiError(403, '還沒公布')

  const raw = await readStateValue(c.env.DB, 'result')
  if (raw === null) throw new ApiError(500, '已公布但找不到結果')

  const [gifts, prefRows, seedCommit] = await Promise.all([
    listGifts(c.env.DB),
    listPrefs(c.env.DB),
    readStateValue(c.env.DB, 'seed_commit'),
  ])
  const rankings: Record<string, string[]> = {}
  for (const row of prefRows) rankings[row.person_id] = parseRanking(row.ranking)

  return c.json(
    renderResult({
      result: JSON.parse(raw) as AllocationResult,
      gifts,
      rankings,
      seedCommit,
    }),
  )
})

app.notFound((c) =>
  c.req.path.startsWith('/api/')
    ? c.json({ error: `找不到端點 ${c.req.path}` }, 404)
    : c.text('Not Found', 404),
)

app.onError((err, c) => {
  if (err instanceof ApiError) return c.json({ error: err.message }, err.status)
  console.error(err)
  return c.json({ error: '伺服器錯誤' }, 500)
})

/** 每次請求重新打亂，不讓清單順序洩漏提交順序。偏差無關緊要，不需要去除模偏 */
function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items]
  if (out.length < 2) return out
  const rand = new Uint32Array(out.length)
  crypto.getRandomValues(rand)
  for (let i = out.length - 1; i > 0; i--) {
    const j = (rand[i] as number) % (i + 1)
    ;[out[i], out[j]] = [out[j] as T, out[i] as T]
  }
  return out
}

export default app
export { app }
