import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { verifyResult } from '../../src/allocator/index.js'
import { RANK_DEPTH, ROSTER } from '../../src/config/roster.js'
import type {
  BootstrapResponse,
  Kind,
  PublicResult,
  StatusResponse,
} from '../../src/shared/api.js'
import {
  ADMIN_HEADERS,
  api,
  commitSeed,
  descrFor,
  enterRanking,
  json,
  listGifts,
  postGift,
  postJson,
  postPrefs,
  sha256Hex,
  submitAllGifts,
  type GiftItem,
} from './helpers.js'

const N = ROSTER.length
const someone = ROSTER[0]!.id
const other = ROSTER[1]!.id

const draw = (kind: Kind) => postJson('/api/admin/draw', { kind }, ADMIN_HEADERS)
const reveal = (kind: Kind) => postJson('/api/admin/reveal', { kind }, ADMIN_HEADERS)

/** 讓每個人都排一點志願序，且刻意讓所有人搶同一份（第一志願重複） */
async function rankEveryone(kind: Kind, gifts: GiftItem[]): Promise<void> {
  for (const [i, p] of ROSTER.entries()) {
    const ranking = [gifts[0]!.giftId, gifts[(i + 1) % N]!.giftId].filter(
      (id, idx, arr) => arr.indexOf(id) === idx,
    )
    const res = await postPrefs(p.id, kind, ranking)
    expect(res.status, await res.text()).toBe(200)
  }
}

/** 跑完某一種禮物的流程，回傳公布後的結果 */
async function runToReveal(kind: Kind = 'normal'): Promise<PublicResult> {
  const gifts = await enterRanking()
  await rankEveryone(kind, gifts[kind])
  expect((await draw(kind)).status).toBe(200)
  expect((await reveal(kind)).status).toBe(200)
  return json<PublicResult>(await api(`/api/result?kind=${kind}`))
}

describe('GET /api/bootstrap', () => {
  it('回傳兩種禮物的階段、名單、志願序深度', async () => {
    const body = await json<BootstrapResponse>(await api('/api/bootstrap'))

    expect(body.phases).toEqual({ normal: 'collecting', flea: 'collecting' })
    expect(body.rankDepth).toBe(RANK_DEPTH)
    expect(body.seedCommits).toEqual({ normal: null, flea: null })
    expect(body.roster.map((p) => p.personId)).toEqual(ROSTER.map((p) => p.id))
  })

  it('commit-seed 之後公開兩種各自的 seedCommit', async () => {
    const commits = await commitSeed()
    const body = await json<BootstrapResponse>(await api('/api/bootstrap'))
    expect(body.seedCommits).toEqual(commits)
    expect(commits.normal).toMatch(/^[0-9a-f]{64}$/)
    expect(commits.flea).toMatch(/^[0-9a-f]{64}$/)
    expect(commits.normal).not.toBe(commits.flea)
  })
})

describe('POST /api/gift', () => {
  it('接受合法描述並 trim', async () => {
    expect((await postGift(someone, 'normal', '  咖啡愛好者  ')).status).toBe(200)
    await submitRestThenRanking()
    const gifts = await listGifts('normal')
    expect(gifts.map((g) => g.descr)).toContain('咖啡愛好者')
  })

  it('兩種可以一次送出，各自進各自的清單', async () => {
    await submitAllGifts()
    await commitSeed()
    await postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)

    const normal = await listGifts('normal')
    const flea = await listGifts('flea')
    expect(normal).toHaveLength(N)
    expect(flea).toHaveLength(N)
    expect(normal.map((g) => g.descr)).toContain(descrFor(0, 'normal'))
    expect(normal.map((g) => g.descr)).not.toContain(descrFor(0, 'flea'))
    expect(flea.map((g) => g.descr)).toContain(descrFor(0, 'flea'))
    // 兩種的 giftId 不會重疊
    const ids = new Set(normal.map((g) => g.giftId))
    for (const g of flea) expect(ids.has(g.giftId)).toBe(false)
  })

  it('只送一種時，另一種維持上次送出的內容（不會被清掉或覆蓋）', async () => {
    await postJson('/api/gift', { personId: someone, descrs: { normal: '正常一', flea: '跳蚤一' } })
    await postGift(someone, 'normal', '正常二')
    await submitRestThenRanking()

    expect((await listGifts('normal')).map((g) => g.descr)).toContain('正常二')
    expect((await listGifts('flea')).map((g) => g.descr)).toContain('跳蚤一')
  })

  it('拒絕名單外的人', async () => {
    const res = await postGift('p99', 'normal', '來路不明')
    expect(res.status).toBe(400)
  })

  it.each([
    ['空白', '   '],
    ['超過 60 字', 'ㄅ'.repeat(61)],
    ['含換行', '第一行\n第二行'],
    ['含 tab', '前面\t後面'],
    ['不是字串', 123],
  ])('拒絕描述：%s', async (_label, descr) => {
    const res = await postGift(someone, 'normal', descr as string)
    expect(res.status).toBe(400)
  })

  it.each([
    ['沒有 descrs', { personId: someone }],
    ['descrs 是空物件', { personId: someone, descrs: {} }],
    ['不認得的種類', { personId: someone, descrs: { luxury: '名牌包' } }],
    ['descrs 是字串', { personId: someone, descrs: '咖啡' }],
  ])('拒絕：%s', async (_label, body) => {
    expect((await postJson('/api/gift', body)).status).toBe(400)
  })

  it('一次送兩種時有一種不合法，兩種都不寫入', async () => {
    const res = await postJson('/api/gift', {
      personId: someone,
      descrs: { normal: '合法的描述', flea: 'ㄅ'.repeat(61) },
    })
    expect(res.status).toBe(400)
    const status = await json<StatusResponse>(await api('/api/status'))
    const mine = status.gifts.find((g) => g.personId === someone)!
    expect(mine.normal.done).toBe(false)
    expect(mine.flea.done).toBe(false)
  })

  it('60 字剛好可以，emoji 算一個字', async () => {
    expect((await postGift(someone, 'normal', 'ㄅ'.repeat(60))).status).toBe(200)
    expect((await postGift(someone, 'flea', '🎁'.repeat(60))).status).toBe(200)
  })

  it('重複提交是覆寫，不是新增', async () => {
    await postGift(someone, 'normal', '舊的描述')
    await postGift(someone, 'normal', '新的描述')
    await submitRestThenRanking()

    const gifts = await listGifts('normal')
    expect(gifts).toHaveLength(N)
    expect(gifts.map((g) => g.descr)).toContain('新的描述')
    expect(gifts.map((g) => g.descr)).not.toContain('舊的描述')
  })

  it('覆寫描述不會換掉 giftId（否則別人排好的志願序會指向不存在的禮物）', async () => {
    const before = (await enterRanking()).normal
    const target = before.find((g) => g.descr === descrFor(0))!

    // 回到 collecting 不可能，直接驗證 DB 層的 upsert 行為
    await env.DB.prepare(
      `INSERT INTO gifts (gift_id, owner_id, kind, descr, updated_at) VALUES (?, ?, 'normal', ?, ?)
       ON CONFLICT(owner_id, kind) DO UPDATE SET descr = excluded.descr, updated_at = excluded.updated_at`,
    )
      .bind('ffffffffffff', someone, '換過的描述', 1)
      .run()

    const after = await listGifts('normal')
    expect(after.find((g) => g.descr === '換過的描述')?.giftId).toBe(target.giftId)
    expect(after.map((g) => g.giftId)).not.toContain('ffffffffffff')
  })

  it('collecting 以外的階段回 403', async () => {
    await enterRanking()
    expect((await postGift(someone, 'normal', '太晚了')).status).toBe(403)
    expect((await postGift(someone, 'flea', '太晚了')).status).toBe(403)
  })
})

describe('匿名性（最高優先）', () => {
  it('collecting 階段不開放讀禮物清單（避免用 status 的提交時間對出是誰）', async () => {
    await postGift(someone, 'normal', descrFor(0))
    expect((await api('/api/gifts?kind=normal')).status).toBe(403)
    expect((await api('/api/gifts?kind=flea')).status).toBe(403)
  })

  it('GET /api/gifts 沒給或給錯 kind 回 400', async () => {
    await enterRanking()
    expect((await api('/api/gifts')).status).toBe(400)
    expect((await api('/api/gifts?kind=luxury')).status).toBe(400)
  })

  it.each(['normal', 'flea'] as const)(
    'GET /api/gifts?kind=%s 只有 giftId 與 descr，不含任何主人線索',
    async (kind) => {
      await enterRanking()
      const res = await api(`/api/gifts?kind=${kind}`)
      const raw = await res.clone().text()
      const gifts = await json<Array<Record<string, unknown>>>(res)

      expect(gifts).toHaveLength(N)
      for (const g of gifts) {
        expect(Object.keys(g).sort()).toEqual(['descr', 'giftId'])
      }
      for (const p of ROSTER) {
        expect(raw).not.toContain(p.id)
        expect(raw).not.toContain(p.name)
      }
      expect(raw).not.toContain('owner')
    },
  )

  it('giftId 是隨機的，與 owner_id 無關、也不是遞增序號', async () => {
    const gifts = (await enterRanking()).normal
    const ids = gifts.map((g) => g.giftId)

    expect(new Set(ids).size).toBe(N)
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{12}$/)
    for (const p of ROSTER) {
      for (const id of ids) expect(id).not.toContain(p.id)
    }
    // 排序後的 giftId 順序與提交順序無關
    const byDescr = new Map(gifts.map((g) => [g.descr, g.giftId]))
    const submitOrder = ROSTER.map((_, i) => byDescr.get(descrFor(i))!)
    const sorted = [...submitOrder].sort()
    if (N >= 3) expect(submitOrder).not.toEqual(sorted)
  })

  it('每次請求重新打亂順序', async () => {
    await enterRanking()
    const seen = new Set<string>()
    for (let i = 0; i < 30; i++) {
      seen.add((await listGifts('normal')).map((g) => g.giftId).join(','))
    }
    expect(seen.size).toBeGreaterThan(1)
  })

  it('公布前沒有任何公開端點吐得出志願序', async () => {
    const gifts = await enterRanking()
    await postPrefs(someone, 'normal', [gifts.normal[0]!.giftId])
    await postPrefs(someone, 'flea', [gifts.flea[0]!.giftId])

    // /api/gifts 本來就該列出所有 giftId（那是禮物池），其餘端點都不該出現 giftId
    for (const path of [
      '/api/bootstrap',
      '/api/status',
      '/api/result?kind=normal',
      '/api/result?kind=flea',
    ]) {
      const res = await api(path)
      if (res.status !== 200) continue
      const raw = await res.text()
      for (const g of [...gifts.normal, ...gifts.flea]) expect(raw).not.toContain(g.giftId)
    }
    expect((await api('/api/admin/prefs')).status).toBe(401)
  })

  it('一場公布後，另一場的主人、種子與志願序仍不外流', async () => {
    const gifts = await enterRanking()
    await rankEveryone('normal', gifts.normal)
    await postPrefs(someone, 'flea', [gifts.flea[1]!.giftId])
    await draw('normal')
    await reveal('normal')

    // 正常版公布了，跳蚤版還在 ranking
    const fleaGifts = await json<Array<Record<string, unknown>>>(await api('/api/gifts?kind=flea'))
    for (const g of fleaGifts) expect(Object.keys(g).sort()).toEqual(['descr', 'giftId'])
    expect((await api('/api/result?kind=flea')).status).toBe(403)

    const normalResult = await api('/api/result?kind=normal')
    const raw = await normalResult.text()
    const fleaSeed = await env.DB.prepare(`SELECT v FROM state WHERE k = 'seed:flea'`).first<{
      v: string
    }>()
    expect(raw).not.toContain(fleaSeed!.v)
    for (const g of gifts.flea) expect(raw).not.toContain(g.giftId)
  })
})

describe('POST /api/prefs', () => {
  it('ranking 以外的階段回 403', async () => {
    const res = await postPrefs(someone, 'normal', [])
    expect(res.status).toBe(403)
  })

  it('允許空陣列，兩種可以一次送出', async () => {
    await enterRanking()
    const res = await postJson('/api/prefs', {
      personId: someone,
      rankings: { normal: [], flea: [] },
    })
    expect(res.status).toBe(200)
    expect(await json<{ counts: Record<Kind, number> }>(res)).toMatchObject({
      counts: { normal: 0, flea: 0 },
    })
  })

  it('只送一種時，另一種維持未交', async () => {
    await enterRanking()
    await postPrefs(someone, 'normal', [])
    const status = await json<StatusResponse>(await api('/api/status'))
    const mine = status.prefs.find((p) => p.personId === someone)!
    expect(mine.normal.done).toBe(true)
    expect(mine.flea.done).toBe(false)
  })

  it('允許排到自己帶的禮物（分配時才忽略）', async () => {
    const gifts = await enterRanking()
    const own = gifts.normal.find((g) => g.descr === descrFor(0))!
    const res = await postPrefs(someone, 'normal', [own.giftId])
    expect(res.status).toBe(200)
  })

  it.each([
    ['不是陣列', () => 'not-an-array' as unknown],
    ['元素不是字串', () => [1, 2]],
  ])('拒絕：%s', async (_label, make) => {
    await enterRanking()
    const res = await postPrefs(someone, 'normal', make())
    expect(res.status).toBe(400)
  })

  it('拒絕重複的禮物', async () => {
    const gifts = await enterRanking()
    const id = gifts.normal[0]!.giftId
    const res = await postPrefs(someone, 'normal', [id, id])
    expect(res.status).toBe(400)
  })

  it('拒絕不存在的 giftId', async () => {
    await enterRanking()
    const res = await postPrefs(someone, 'normal', ['deadbeefcafe'])
    expect(res.status).toBe(400)
  })

  it('不能把另一種的禮物排進來', async () => {
    const gifts = await enterRanking()
    const res = await postPrefs(someone, 'normal', [gifts.flea[0]!.giftId])
    expect(res.status).toBe(400)
  })

  it(`拒絕超過 RANK_DEPTH=${RANK_DEPTH} 個`, async () => {
    await enterRanking()
    const tooMany = Array.from({ length: RANK_DEPTH + 1 }, (_, i) => `fake${i}`)
    const res = await postPrefs(someone, 'normal', tooMany)
    expect(res.status).toBe(400)
  })

  it('重複提交是覆寫', async () => {
    const gifts = await enterRanking()
    await postPrefs(someone, 'normal', [gifts.normal[0]!.giftId])
    await postPrefs(someone, 'normal', [])

    const body = await json<{
      prefs: Array<{ personId: string; kind: Kind; ranking: string[] }>
    }>(await api('/api/admin/prefs', { headers: ADMIN_HEADERS }))
    expect(body.prefs.filter((p) => p.personId === someone && p.kind === 'normal')).toEqual([
      expect.objectContaining({ personId: someone, kind: 'normal', ranking: [] }),
    ])
  })
})

describe('GET /api/status', () => {
  it('以名單展開每個人兩種禮物的 done / updatedAt，不含任何描述或志願序內容', async () => {
    await postGift(someone, 'normal', descrFor(0))
    const body = await json<StatusResponse>(await api('/api/status'))

    expect(body.phases).toEqual({ normal: 'collecting', flea: 'collecting' })
    expect(body.total).toBe(N)
    expect(body.gifts).toHaveLength(N)
    expect(body.prefs).toHaveLength(N)
    for (const row of [...body.gifts, ...body.prefs]) {
      expect(Object.keys(row).sort()).toEqual(['flea', 'name', 'normal', 'personId'])
      for (const k of ['normal', 'flea'] as const) {
        expect(Object.keys(row[k]).sort()).toEqual(['done', 'participating', 'updatedAt'])
      }
    }

    const mine = body.gifts.find((g) => g.personId === someone)!
    expect(mine.normal).toMatchObject({ done: true, updatedAt: expect.any(Number) })
    expect(mine.flea).toEqual({ participating: true, done: false, updatedAt: null })
    expect(body.gifts.find((g) => g.personId === other)!.normal).toEqual({
      participating: true,
      done: false,
      updatedAt: null,
    })
    expect(body.prefs.every((p) => !p.normal.done && !p.flea.done)).toBe(true)

    // 匿名性：描述內容絕不出現在輪詢端點
    expect(JSON.stringify(body)).not.toContain(descrFor(0))
  })
})

describe('管理端點授權', () => {
  it.each([
    ['POST', '/api/admin/commit-seed'],
    ['POST', '/api/admin/phase'],
    ['POST', '/api/admin/participation'],
    ['POST', '/api/admin/reopen'],
    ['GET', '/api/admin/prefs'],
    ['POST', '/api/admin/draw'],
    ['POST', '/api/admin/reveal'],
  ])('%s %s 缺 secret 回 401', async (method, path) => {
    const res = await api(path, { method })
    expect(res.status).toBe(401)
  })

  it('錯誤的 secret 回 401', async () => {
    const res = await postJson('/api/admin/commit-seed', {}, { 'X-Admin-Secret': 'wrong' })
    expect(res.status).toBe(401)
  })

  it('正確的 secret 通過', async () => {
    const res = await postJson('/api/admin/commit-seed', {}, ADMIN_HEADERS)
    expect(res.status).toBe(200)
  })
})

describe('POST /api/admin/commit-seed', () => {
  it('第二次呼叫回 409 且 commit 不變', async () => {
    const first = await commitSeed()
    const res = await postJson('/api/admin/commit-seed', {}, ADMIN_HEADERS)
    expect(res.status).toBe(409)
    expect(await json<{ seedCommits: Record<Kind, string> }>(res)).toMatchObject({
      seedCommits: first,
    })
  })

  it('collecting 以外的階段回 409', async () => {
    await enterRanking()
    const res = await postJson('/api/admin/commit-seed', {}, ADMIN_HEADERS)
    expect(res.status).toBe(409)
  })
})

describe('POST /api/admin/phase', () => {
  it('兩種一起進 ranking；沒先 commit-seed 也行，兩種各自建立 seed 且 sha256(seed) === commit', async () => {
    await submitAllGifts()
    const res = await postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)
    expect(res.status).toBe(200)
    const body = await json<{ phases: Record<Kind, string>; seedCommits: Record<Kind, string> }>(
      res,
    )
    expect(body.phases).toEqual({ normal: 'ranking', flea: 'ranking' })

    for (const kind of ['normal', 'flea'] as const) {
      const seed = await env.DB.prepare(`SELECT v FROM state WHERE k = ?`)
        .bind(`seed:${kind}`)
        .first<{ v: string }>()
      expect(seed).not.toBeNull()
      expect(await sha256Hex(seed!.v)).toBe(body.seedCommits[kind])
    }
    expect(body.seedCommits.normal).not.toBe(body.seedCommits.flea)
    expect((await json<BootstrapResponse>(await api('/api/bootstrap'))).seedCommits).toEqual(
      body.seedCommits,
    )
  })

  it('已先 commit-seed 時，推進不會換掉既有的 seed', async () => {
    await submitAllGifts()
    const committed = await commitSeed()
    const res = await postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)
    expect(res.status).toBe(200)
    expect((await json<{ seedCommits: Record<Kind, string> }>(res)).seedCommits).toEqual(committed)
  })

  it('有人沒填禮物描述就回 409，並依種類列出是誰', async () => {
    // 第一個人兩種都填、第二個人只填正常版、其餘都沒填
    await postJson('/api/gift', {
      personId: someone,
      descrs: { normal: descrFor(0, 'normal'), flea: descrFor(0, 'flea') },
    })
    await postGift(other, 'normal', descrFor(1, 'normal'))
    const res = await postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)
    expect(res.status).toBe(409)

    const { missing } = await json<{ missing: Record<Kind, string[]> }>(res)
    expect(missing.normal).not.toContain(ROSTER[0]!.name)
    expect(missing.normal).not.toContain(ROSTER[1]!.name)
    expect(missing.flea).not.toContain(ROSTER[0]!.name)
    expect(missing.flea).toContain(ROSTER[1]!.name)

    const status = await json<StatusResponse>(await api('/api/status'))
    expect(status.phases).toEqual({ normal: 'collecting', flea: 'collecting' })
  })

  it('全員填完正常版、跳蚤版還缺人時也不能開放', async () => {
    for (const [i, p] of ROSTER.entries()) await postGift(p.id, 'normal', descrFor(i))
    const res = await postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)
    expect(res.status).toBe(409)
    expect((await json<{ missing: Record<Kind, string[]> }>(res)).missing.flea).toHaveLength(N)
  })

  it('不能跳階段', async () => {
    await submitAllGifts()
    await commitSeed()
    expect((await postJson('/api/admin/phase', { to: 'drawing' }, ADMIN_HEADERS)).status).toBe(400)
    expect((await postJson('/api/admin/phase', { to: 'revealed' }, ADMIN_HEADERS)).status).toBe(400)
  })

  it('不能倒退', async () => {
    await enterRanking()
    const res = await postJson('/api/admin/phase', { to: 'collecting' }, ADMIN_HEADERS)
    expect(res.status).toBe(409)
  })

  it('drawing 要走 /draw，不能用 /phase', async () => {
    await enterRanking()
    const res = await postJson('/api/admin/phase', { to: 'drawing' }, ADMIN_HEADERS)
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('draw')
  })

  it('已經開放後再按回 409', async () => {
    await enterRanking()
    const res = await postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)
    expect(res.status).toBe(409)
  })
})

describe('POST /api/admin/reopen', () => {
  const reopen = () => postJson('/api/admin/reopen', {}, ADMIN_HEADERS)
  const phases = async () => (await json<StatusResponse>(await api('/api/status'))).phases

  it('兩種一起退回填描述，描述可以再改、志願序不能送', async () => {
    await enterRanking()
    expect((await reopen()).status).toBe(200)
    expect(await phases()).toEqual({ normal: 'collecting', flea: 'collecting' })
    expect((await postGift(someone, 'normal', '改過的描述')).status).toBe(200)
    expect((await postPrefs(someone, 'normal', [])).status).toBe(403)
    expect((await api('/api/gifts?kind=normal')).status).toBe(403)
  })

  it('退回後志願序全部刪除、禮物編號全換、描述保留、seed commit 不變', async () => {
    await enterRanking()
    const commits = async () =>
      (await json<BootstrapResponse>(await api('/api/bootstrap'))).seedCommits
    const before = await commits()
    const oldGifts = await listGifts('flea')
    const oldIds = oldGifts.map((g) => g.giftId)
    const ranker = ROSTER[2]!.id
    await postPrefs(ranker, 'flea', oldIds.slice(0, 3))
    await postPrefs(ranker, 'normal', [])

    await reopen()
    const status = await json<StatusResponse>(await api('/api/status'))
    expect(status.prefs.some((p) => p.normal.done || p.flea.done)).toBe(false)
    expect(status.gifts.every((p) => p.normal.done && p.flea.done)).toBe(true)
    expect(status.rounds).toEqual({ normal: 1, flea: 1 })
    await postGift(ROSTER[0]!.id, 'flea', '改過的描述')
    expect((await postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)).status).toBe(200)

    const gifts = await listGifts('flea')
    expect(gifts).toHaveLength(N)
    expect(new Set(gifts.map((g) => g.giftId)).size).toBe(N)
    for (const g of gifts) {
      expect(g.giftId).toMatch(/^[0-9a-f]{12}$/)
      expect(oldIds).not.toContain(g.giftId)
    }
    const expected = ROSTER.map((_, i) => (i === 0 ? '改過的描述' : descrFor(i, 'flea')))
    expect(gifts.map((g) => g.descr).sort()).toEqual(expected.sort())
    expect(await commits()).toEqual(before)
    // 手機上的舊草稿送不進來
    expect((await postPrefs(ranker, 'flea', oldIds.slice(0, 1))).status).toBe(400)

    // 新的一輪可以正常排序、抽選
    const target = gifts.find((g) => g.descr === '改過的描述')!.giftId
    await postPrefs(ranker, 'flea', [target])
    await draw('flea')
    await reveal('flea')
    const result = await json<PublicResult>(await api('/api/result?kind=flea'))
    expect(result.assignment.find((a) => a.receiverId === ranker)!.giftId).toBe(target)
  })

  it('已抽選的那種不受影響，只退回還在排序的', async () => {
    await enterRanking()
    await postPrefs(someone, 'normal', [])
    await draw('normal')
    expect((await reopen()).status).toBe(200)
    expect(await phases()).toEqual({ normal: 'drawing', flea: 'collecting' })
    const status = await json<StatusResponse>(await api('/api/status'))
    expect(status.prefs.find((p) => p.personId === someone)!.normal.done).toBe(true)
    expect(status.rounds).toEqual({ normal: 0, flea: 1 })
    expect((await postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)).status).toBe(200)
    expect(await phases()).toEqual({ normal: 'drawing', flea: 'ranking' })
  })

  it('沒有任何一種在排序時回 409', async () => {
    expect((await reopen()).status).toBe(409)
    await enterRanking()
    await draw('normal')
    await draw('flea')
    expect((await reopen()).status).toBe(409)
  })
})

describe('POST /api/admin/participation', () => {
  const setIn = (personId: string, kind: Kind, participating: unknown) =>
    postJson('/api/admin/participation', { personId, kind, participating }, ADMIN_HEADERS)
  const openRanking = () => postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)

  it('不參加跳蚤版的人沒填跳蚤版，仍可開放排序', async () => {
    for (const [i, p] of ROSTER.entries()) {
      await postGift(p.id, 'normal', descrFor(i, 'normal'))
      if (p.id !== someone) await postGift(p.id, 'flea', descrFor(i, 'flea'))
    }
    expect((await openRanking()).status).toBe(409)
    expect((await setIn(someone, 'flea', false)).status).toBe(200)
    expect((await openRanking()).status).toBe(200)

    expect(await listGifts('normal')).toHaveLength(N)
    expect(await listGifts('flea')).toHaveLength(N - 1)
  })

  it('只影響那一種；不參加的那種不能填也不能排，抽選不會算到他', async () => {
    await submitAllGifts()
    await setIn(someone, 'flea', false)
    expect((await postGift(someone, 'flea', '不該收')).status).toBe(403)
    expect((await postGift(someone, 'normal', descrFor(0))).status).toBe(200)

    await openRanking()
    // 先前填過的描述也不會出現在禮物池
    expect((await listGifts('flea')).map((g) => g.descr)).not.toContain(descrFor(0, 'flea'))
    expect((await postPrefs(someone, 'flea', [])).status).toBe(403)
    expect((await postPrefs(someone, 'normal', [])).status).toBe(200)

    for (const kind of ['normal', 'flea'] as const) {
      await draw(kind)
      await reveal(kind)
    }
    const flea = await json<PublicResult>(await api('/api/result?kind=flea'))
    expect(flea.assignment).toHaveLength(N - 1)
    expect(flea.assignment.some((a) => a.receiverId === someone || a.giverId === someone)).toBe(false)
    const normal = await json<PublicResult>(await api('/api/result?kind=normal'))
    expect(normal.assignment).toHaveLength(N)
  })

  it('改回參加後，先前填的描述恢復', async () => {
    await postGift(someone, 'flea', '原本的描述')
    const mine = async () =>
      (await json<StatusResponse>(await api('/api/status'))).gifts.find(
        (g) => g.personId === someone,
      )!.flea

    await setIn(someone, 'flea', false)
    expect(await mine()).toMatchObject({ participating: false, done: false })
    await setIn(someone, 'flea', true)
    expect(await mine()).toMatchObject({ participating: true, done: true })
  })

  it('排序中改為不參加：清單隱藏他的禮物，抽選時從志願序移除並遞補', async () => {
    await enterRanking()
    const [me, other, gone] = [ROSTER[2]!.id, ROSTER[3]!.id, ROSTER[4]!.id]
    const gifts = await listGifts('flea')
    const idOf = (i: number) => gifts.find((g) => g.descr === descrFor(i, 'flea'))!.giftId
    const [otherGift, goneGift] = [idOf(3), idOf(4)]
    await postPrefs(me, 'flea', [goneGift, otherGift])
    await postPrefs(gone, 'flea', [otherGift])

    expect((await setIn(gone, 'flea', false)).status).toBe(200)
    expect((await listGifts('flea')).map((g) => g.giftId)).not.toContain(goneGift)
    expect(await listGifts('normal')).toHaveLength(N)
    // 畫面還停在舊清單的人送出時不會被擋
    expect((await postPrefs(other, 'flea', [goneGift])).status).toBe(200)

    await draw('flea')
    await reveal('flea')
    const result = await json<PublicResult>(await api('/api/result?kind=flea'))
    expect(result.assignment).toHaveLength(N - 1)
    const mine = result.assignment.find((a) => a.receiverId === me)!
    expect(mine).toMatchObject({ giftId: otherGift, rank: 1 })
    const v = result.verification
    expect(v.rankings[me]).toEqual([otherGift])
    expect(v.rankings[other]).toEqual([])
    expect(v.rankings[gone]).toBeUndefined()
    const claimed = Object.fromEntries(result.assignment.map((a) => [a.receiverId, a.giftId]))
    expect(verifyResult(v, { assignment: claimed })).toEqual({ ok: true, mismatches: [] })
  })

  it('排序中改回參加，描述與志願序都恢復', async () => {
    await enterRanking()
    await postPrefs(someone, 'flea', [])
    await setIn(someone, 'flea', false)
    expect(await listGifts('flea')).toHaveLength(N - 1)
    expect((await setIn(someone, 'flea', true)).status).toBe(200)
    expect(await listGifts('flea')).toHaveLength(N)
    const status = await json<StatusResponse>(await api('/api/status'))
    expect(status.prefs.find((p) => p.personId === someone)!.flea.done).toBe(true)
  })

  it('排序中不能加入沒填描述的人', async () => {
    for (const [i, p] of ROSTER.entries()) {
      await postGift(p.id, 'normal', descrFor(i, 'normal'))
      if (p.id !== someone) await postGift(p.id, 'flea', descrFor(i, 'flea'))
    }
    await setIn(someone, 'flea', false)
    expect((await openRanking()).status).toBe(200)
    expect((await setIn(someone, 'flea', true)).status).toBe(409)
  })

  it('抽選後就不能再調整', async () => {
    await enterRanking()
    await draw('flea')
    expect((await setIn(someone, 'flea', false)).status).toBe(409)
    expect((await setIn(someone, 'normal', false)).status).toBe(200)
  })

  it('參加人數少於 2 人時不能開放排序', async () => {
    await submitAllGifts()
    for (const p of ROSTER.slice(1)) await setIn(p.id, 'flea', false)
    expect((await openRanking()).status).toBe(409)
  })

  it('拒絕不合法的輸入', async () => {
    expect((await setIn('p99', 'flea', false)).status).toBe(400)
    expect((await setIn(someone, 'x' as Kind, false)).status).toBe(400)
    expect((await setIn(someone, 'flea', 'no')).status).toBe(400)
  })
})

describe('同一人的身分（roster 的 samePersonAs）', () => {
  const rows: readonly { id: string; samePersonAs?: string }[] = ROSTER
  const pairs = rows.filter((r) => r.samePersonAs !== undefined)

  it('samePersonAs 都指向名單上的本尊，不串接', () => {
    for (const r of pairs) {
      const target = rows.find((x) => x.id === r.samePersonAs)
      expect(target).toBeDefined()
      expect(target!.id).not.toBe(r.id)
      expect(target!.samePersonAs).toBeUndefined()
    }
  })

  it.each(['normal', 'flea'] as const)('%s：互相排第一志願也不會抽到對方的', async (kind) => {
    await enterRanking()
    const giftOf = async (id: string) => {
      const i = ROSTER.findIndex((p) => p.id === id)
      return (await listGifts(kind)).find((g) => g.descr === descrFor(i, kind))!.giftId
    }
    for (const r of pairs) {
      await postPrefs(r.id, kind, [await giftOf(r.samePersonAs!)])
      await postPrefs(r.samePersonAs!, kind, [await giftOf(r.id)])
    }
    await draw(kind)
    await reveal(kind)
    const result = await json<PublicResult>(await api(`/api/result?kind=${kind}`))
    const keyOf = (id: string) => rows.find((r) => r.id === id)?.samePersonAs ?? id
    for (const a of result.assignment) expect(keyOf(a.giverId)).not.toBe(keyOf(a.receiverId))
    for (const r of pairs) {
      expect(result.verification.groupOf[r.id]).toBe(r.samePersonAs)
      expect(result.verification.groupOf[r.samePersonAs!]).toBe(r.samePersonAs)
    }
  })

  it('同一人超過參加身分的一半時不能開放排序', async () => {
    await submitAllGifts()
    const pair = pairs[0]!
    const others = ROSTER.filter((p) => p.id !== pair.id && p.id !== pair.samePersonAs)
    // 只留下這兩個身分加一個別人：2/3 超過一半
    for (const p of others.slice(1)) {
      const body = { personId: p.id, kind: 'flea', participating: false }
      await postJson('/api/admin/participation', body, ADMIN_HEADERS)
    }
    const res = await postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)
    expect(res.status).toBe(409)
    expect((await json<{ error: string }>(res)).error).toContain('同一人')
  })

  it('公布前不對外透露誰跟誰是同一人', async () => {
    for (const path of ['/api/bootstrap', '/api/status']) {
      expect(await (await api(path)).text()).not.toMatch(/samePersonAs|groupOf/)
    }
  })
})

describe('POST /api/admin/draw', () => {
  it('沒給或給錯 kind 回 400', async () => {
    await enterRanking()
    expect((await postJson('/api/admin/draw', {}, ADMIN_HEADERS)).status).toBe(400)
    expect((await postJson('/api/admin/draw', { kind: 'x' }, ADMIN_HEADERS)).status).toBe(400)
  })

  it('ranking 之前不能抽', async () => {
    await submitAllGifts()
    await commitSeed()
    expect((await draw('normal')).status).toBe(409)
  })

  it('抽完那一種進入 drawing，另一種仍在 ranking；預覽只有統計、沒有 assignment', async () => {
    await enterRanking()
    const res = await draw('normal')
    expect(res.status).toBe(200)

    const body = await json<{
      kind: Kind
      reused: boolean
      preview: { rankHistogram: Record<string, number>; worstRank: number; cycleSizes: number[] }
    }>(res)
    expect(body.kind).toBe('normal')
    expect(body.reused).toBe(false)
    expect(body.preview.cycleSizes.reduce((a, b) => a + b, 0)).toBe(N)
    expect(body.preview.cycleSizes.every((s) => s >= 2)).toBe(true)
    expect(JSON.stringify(body)).not.toContain('assignment')

    const status = await json<StatusResponse>(await api('/api/status'))
    expect(status.phases).toEqual({ normal: 'drawing', flea: 'ranking' })
  })

  it('重複呼叫是冪等的，不會重算出不同結果', async () => {
    await enterRanking()
    const first = await json(await draw('flea'))
    const second = await json(await draw('flea'))
    const third = await json(await draw('flea'))

    expect(second).toMatchObject({ reused: true, preview: first['preview'] })
    expect(third).toEqual(second)
  })

  it('抽完的那一種不能再改志願序，另一種還可以', async () => {
    const gifts = await enterRanking()
    await draw('normal')
    expect((await postPrefs(someone, 'normal', [gifts.normal[0]!.giftId])).status).toBe(403)
    expect((await postPrefs(someone, 'flea', [gifts.flea[0]!.giftId])).status).toBe(200)

    // 兩種一起送時，只要有一種已截止就整筆拒絕、另一種也不寫入
    const res = await postJson('/api/prefs', {
      personId: other,
      rankings: { normal: [], flea: [] },
    })
    expect(res.status).toBe(403)
    const status = await json<StatusResponse>(await api('/api/status'))
    expect(status.prefs.find((p) => p.personId === other)!.flea.done).toBe(false)
  })
})

describe('POST /api/admin/reveal', () => {
  it('還沒抽就公布回 409', async () => {
    await enterRanking()
    expect((await reveal('normal')).status).toBe(409)
  })

  it('重複公布是冪等的', async () => {
    await enterRanking()
    await draw('normal')
    expect((await reveal('normal')).status).toBe(200)
    expect((await reveal('normal')).status).toBe(200)
  })

  it('不限順序：可以先公布跳蚤版', async () => {
    await enterRanking()
    await draw('flea')
    expect((await reveal('flea')).status).toBe(200)
    const status = await json<StatusResponse>(await api('/api/status'))
    expect(status.phases).toEqual({ normal: 'ranking', flea: 'revealed' })
  })
})

describe('GET /api/result', () => {
  it('公布前一律 403', async () => {
    expect((await api('/api/result?kind=normal')).status).toBe(403)
    await enterRanking()
    expect((await api('/api/result?kind=normal')).status).toBe(403)
    await draw('normal')
    expect((await api('/api/result?kind=normal')).status).toBe(403)
  })

  it('沒給 kind 回 400', async () => {
    expect((await api('/api/result')).status).toBe(400)
  })

  it.each(['normal', 'flea'] as const)('公布後每個人都有禮物，且不是自己帶的（%s）', async (kind) => {
    const result = await runToReveal(kind)

    expect(result.kind).toBe(kind)
    expect(result.assignment).toHaveLength(N)
    expect(new Set(result.assignment.map((a) => a.receiverId)).size).toBe(N)
    expect(new Set(result.assignment.map((a) => a.giftId)).size).toBe(N)
    for (const a of result.assignment) {
      expect(a.giverId).not.toBe(a.receiverId)
      expect(a.giftDescr).not.toBe('')
      expect(a.rank).toBeGreaterThanOrEqual(1)
    }
    // 拿到的都是同一種禮物
    const descrs = new Set((await listGifts(kind)).map((g) => g.descr))
    for (const a of result.assignment) expect(descrs.has(a.giftDescr)).toBe(true)
  })

  it('傳遞環覆蓋所有人，每圈至少 2 人，箭頭方向正確', async () => {
    const result = await runToReveal()
    const receiverOfGift = new Map(result.assignment.map((a) => [a.giftId, a.receiverId]))

    const covered = result.cycles.flat().map((p) => p.personId)
    expect(covered).toHaveLength(N)
    expect(new Set(covered).size).toBe(N)

    for (const cycle of result.cycles) {
      expect(cycle.length).toBeGreaterThanOrEqual(2)
      for (let i = 0; i < cycle.length; i++) {
        const from = cycle[i]!
        const to = cycle[(i + 1) % cycle.length]!
        // cycle[i] 帶來的禮物，給了 cycle[i+1]
        expect(receiverOfGift.get(from.giftId)).toBe(to.personId)
      }
    }
  })

  it('公開該場的 seed 與全部志願序，sha256(seed) 對得上一開始的 commit', async () => {
    const result = await runToReveal('flea')
    const v = result.verification
    const commits = (await json<BootstrapResponse>(await api('/api/bootstrap'))).seedCommits

    expect(v.seedCommit).toBe(commits.flea)
    expect(v.seedCommit).toBe(await sha256Hex(v.seed))
    expect(Object.keys(v.rankings).sort()).toEqual(ROSTER.map((p) => p.id).sort())
    expect(Object.keys(v.ownerOf).sort()).toEqual([...v.gifts].sort())
  })

  it('任何人都能用公開資料重算出同一組結果', async () => {
    const result = await runToReveal()
    const v = result.verification

    const check = verifyResult(
      {
        persons: v.persons,
        gifts: v.gifts,
        ownerOf: v.ownerOf,
        groupOf: v.groupOf,
        rankings: v.rankings,
        rankDepth: v.rankDepth,
        seed: v.seed,
      },
      { assignment: Object.fromEntries(result.assignment.map((a) => [a.receiverId, a.giftId])) },
    )
    expect(check).toEqual({ ok: true, mismatches: [] })
  })

  it('rankHistogram 的人數總和等於人數', async () => {
    const result = await runToReveal()
    const sum = Object.values(result.rankHistogram).reduce((a, b) => a + b, 0)
    expect(sum).toBe(N)
    expect(result.worstRank).toBeLessThanOrEqual(RANK_DEPTH + 1)
  })

  it('公布後 /api/gifts 才附上 ownerName，且只有公布的那一種', async () => {
    await runToReveal('normal')
    const normal = await json<Array<Record<string, unknown>>>(await api('/api/gifts?kind=normal'))
    for (const g of normal) {
      expect(Object.keys(g).sort()).toEqual(['descr', 'giftId', 'ownerName'])
    }
    expect(normal.map((g) => g['ownerName'])).toContain(ROSTER[0]!.name)

    const flea = await json<Array<Record<string, unknown>>>(await api('/api/gifts?kind=flea'))
    for (const g of flea) expect(Object.keys(g).sort()).toEqual(['descr', 'giftId'])
  })

  // N = 2 時 contested 在數學上不可能發生：扣掉自己帶的那份，每人只剩一個選項
  it.skipIf(N < 3)('搶同一份禮物的人會被記進 contested', async () => {
    const result = await runToReveal()
    // rankEveryone 讓所有人都把 gifts[0] 排第一志願
    expect(result.contested.length).toBeGreaterThanOrEqual(1)
    const top = result.contested[0]!
    expect(top.contenders.length).toBeGreaterThanOrEqual(2)
    expect(top.contenders.map((p) => p.personId)).toContain(top.winner.personId)
  })
})

describe('雜項', () => {
  it('未知的 /api 路徑回 404 JSON', async () => {
    const res = await api('/api/nope')
    expect(res.status).toBe(404)
    expect(await json<{ error: string }>(res)).toHaveProperty('error')
  })

  it('壞掉的 JSON body 回 400', async () => {
    const res = await api('/api/gift', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{ not json',
    })
    expect(res.status).toBe(400)
  })

  it('沒設 ADMIN_SECRET 時管理端點回 500（fail closed）', async () => {
    const res = await app0('/api/admin/commit-seed')
    expect(res.status).toBe(500)
  })
})

/** 把剩下的禮物補齊並推進到 ranking，給只提交了部分描述的測試用（不覆蓋已交的） */
async function submitRestThenRanking(): Promise<void> {
  const status = await json<StatusResponse>(await api('/api/status'))
  for (const [i, p] of ROSTER.entries()) {
    const row = status.gifts.find((g) => g.personId === p.id)!
    for (const kind of ['normal', 'flea'] as const) {
      if (!row[kind].done) await postGift(p.id, kind, descrFor(i, kind))
    }
  }
  await commitSeed()
  const res = await postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)
  expect(res.status, await res.text()).toBe(200)
}

/** 用一份沒有 ADMIN_SECRET 的 env 發請求 */
async function app0(path: string): Promise<Response> {
  const { app } = await import('../../src/worker/index.js')
  return app.request(path, { method: 'POST' }, { ...env, ADMIN_SECRET: '' })
}
