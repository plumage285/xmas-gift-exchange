import { Hono } from 'hono'
import type { AllocationResult } from '../allocator/index.js'
import { RANK_DEPTH, ROSTER, personName } from '../config/roster.js'
import {
  KIND_LABEL,
  KINDS,
  type Kind,
  type KindProgress,
  type StatusResponse,
  type SubmissionProgress,
} from '../shared/api.js'
import { admin } from './admin.js'
import {
  listAllGiftIds,
  listExcluded,
  listGifts,
  listPrefs,
  parseRanking,
  readPhase,
  readPhases,
  readRounds,
  readSeedCommits,
  readStateValue,
  upsertGiftStmt,
  upsertPrefsStmt,
} from './db.js'
import { ApiError, type AppEnv } from './env.js'
import { renderResult } from './result.js'
import {
  readJsonBody,
  requireDescr,
  requireKind,
  requireKindMap,
  requireRanking,
  requireRosterPerson,
} from './validate.js'

const app = new Hono<AppEnv>()

app.route('/api/admin', admin)

app.get('/api/bootstrap', async (c) => {
  const [phases, seedCommits] = await Promise.all([
    readPhases(c.env.DB),
    readSeedCommits(c.env.DB),
  ])
  return c.json({
    phases,
    roster: ROSTER.map((p) => ({ personId: p.id, name: p.name })),
    rankDepth: RANK_DEPTH,
    seedCommits,
  })
})

/**
 * 某一種禮物的匿名清單（`?kind=normal|flea`）。**絕不包含 ownerId**（該場 `revealed` 前），
 * 每次請求重新打亂順序。
 *
 * 該場還在 `collecting` 時一律 403：此時 /api/status 看得到「誰剛剛交了」，若同時能讀
 * 清單，比對前後差異就能把新出現的描述對上那個人。描述只在 `ranking` 之後
 * 才需要被看到，關掉這段時間的讀取是零成本的。見 docs/SPEC.md §3。
 */
app.get('/api/gifts', async (c) => {
  const kind = requireKind(c.req.query('kind'))
  const phase = await readPhase(c.env.DB, kind)
  if (phase === 'collecting') {
    throw new ApiError(403, '收集階段還不能看禮物清單')
  }

  const gifts = shuffled(await listGifts(c.env.DB, kind))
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

/**
 * `{ personId, descrs: { normal?, flea? } }`。只給一種就只更新那一種 ——
 * 使用者只改了一份描述，另一份不該被覆蓋。兩種一起送時放在同一個 batch，要嘛都成功要嘛都不寫。
 */
app.post('/api/gift', async (c) => {
  const body = await readJsonBody(c.req.raw)
  const personId = requireRosterPerson(body['personId'])
  const descrs = requireKindMap(body['descrs'], 'descrs')
  const excluded = await listExcluded(c.env.DB)

  const now = Date.now()
  const writes: D1PreparedStatement[] = []
  for (const kind of KINDS) {
    if (!(kind in descrs)) continue
    const phase = await readPhase(c.env.DB, kind)
    if (phase !== 'collecting') {
      throw new ApiError(403, `${KIND_LABEL[kind]}已經截止，不能再修改禮物描述`)
    }
    if (excluded[kind].has(personId)) {
      throw new ApiError(403, `${personName(personId)}沒有參加${KIND_LABEL[kind]}`)
    }
    const descr = requireDescr(descrs[kind])
    // gift_id 必須隨機：由 owner_id 衍生或用遞增序號都會讓提交順序洩漏主人（§1.2）
    const giftId = crypto.randomUUID().replace(/-/g, '').slice(0, 12)
    writes.push(upsertGiftStmt(c.env.DB, { personId, kind, descr, giftId, now }))
  }
  await c.env.DB.batch(writes)
  return c.json({ ok: true, updated: KINDS.filter((k) => k in descrs) })
})

/**
 * `{ personId, rankings: { normal?, flea? } }`。同時是「我排好了」，空陣列也算（§4）。
 * 兩場分開抽選，所以可能一場已截止、另一場還能改：只能送還在 ranking 的那幾種。
 */
app.post('/api/prefs', async (c) => {
  const body = await readJsonBody(c.req.raw)
  const personId = requireRosterPerson(body['personId'])
  const rankings = requireKindMap(body['rankings'], 'rankings')
  const excluded = await listExcluded(c.env.DB)

  const now = Date.now()
  const writes: D1PreparedStatement[] = []
  const counts: Partial<Record<Kind, number>> = {}
  for (const kind of KINDS) {
    if (!(kind in rankings)) continue
    const phase = await readPhase(c.env.DB, kind)
    if (phase !== 'ranking') {
      throw new ApiError(403, `${KIND_LABEL[kind]}現在不能修改志願序（${phase}）`)
    }
    if (excluded[kind].has(personId)) {
      throw new ApiError(403, `${personName(personId)}沒有參加${KIND_LABEL[kind]}`)
    }
    // 含不參加者的禮物：名單可能在送出前一刻才改，照收，抽選時再移除並遞補
    const ranking = requireRanking(rankings[kind], await listAllGiftIds(c.env.DB, kind))
    counts[kind] = ranking.length
    writes.push(upsertPrefsStmt(c.env.DB, { personId, kind, ranking, now }))
  }
  await c.env.DB.batch(writes)
  return c.json({ ok: true, counts })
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
  const [phases, rounds, gifts, prefs, excluded] = await Promise.all([
    readPhases(c.env.DB),
    readRounds(c.env.DB),
    listGifts(c.env.DB),
    listPrefs(c.env.DB),
    listExcluded(c.env.DB),
  ])

  // 以 ROSTER 為基準展開，缺席者也要有一列（done: false），前端才列得出「還沒填：誰」
  const progress = (
    rows: ReadonlyArray<{ person: string; kind: Kind; updatedAt: number }>,
  ): SubmissionProgress[] => {
    const at = new Map(rows.map((r) => [`${r.person}:${r.kind}`, r.updatedAt]))
    const one = (personId: string, kind: Kind): KindProgress => {
      const updatedAt = at.get(`${personId}:${kind}`) ?? null
      return { participating: !excluded[kind].has(personId), done: updatedAt !== null, updatedAt }
    }
    return ROSTER.map((p) => ({
      personId: p.id,
      name: p.name,
      normal: one(p.id, 'normal'),
      flea: one(p.id, 'flea'),
    }))
  }

  const body: StatusResponse = {
    phases,
    rounds,
    total: ROSTER.length,
    gifts: progress(gifts.map((g) => ({ person: g.owner_id, kind: g.kind, updatedAt: g.updated_at }))),
    prefs: progress(prefs.map((p) => ({ person: p.person_id, kind: p.kind, updatedAt: p.updated_at }))),
  }
  return c.json(body)
})

/** 某一種禮物的結果（`?kind=`）。兩場分開公布，沒公布的那場一律 403 */
app.get('/api/result', async (c) => {
  const kind = requireKind(c.req.query('kind'))
  const phase = await readPhase(c.env.DB, kind)
  if (phase !== 'revealed') throw new ApiError(403, `${KIND_LABEL[kind]}還沒公布`)

  const raw = await readStateValue(c.env.DB, `result:${kind}`)
  if (raw === null) throw new ApiError(500, '已公布但找不到結果')

  const [gifts, prefRows, seedCommit] = await Promise.all([
    listGifts(c.env.DB, kind),
    listPrefs(c.env.DB, kind),
    readStateValue(c.env.DB, `seed_commit:${kind}`),
  ])
  // 公布的志願序與抽選時用的一致：只有參加的人，且不參加者的禮物已移除、後面的順位遞補
  const owners = new Set(gifts.map((g) => g.owner_id))
  const giftIds = new Set(gifts.map((g) => g.gift_id))
  const rankings: Record<string, string[]> = {}
  for (const row of prefRows) {
    if (!owners.has(row.person_id)) continue
    rankings[row.person_id] = parseRanking(row.ranking).filter((id) => giftIds.has(id))
  }

  return c.json(
    renderResult({
      kind,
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
