import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { verifyResult } from '../../src/allocator/index.js'
import { RANK_DEPTH, ROSTER } from '../../src/config/roster.js'
import type { PublicResult, StatusResponse } from '../../src/shared/api.js'
import {
  ADMIN_HEADERS,
  api,
  commitSeed,
  descrFor,
  enterRanking,
  json,
  postJson,
  sha256Hex,
  submitAllGifts,
} from './helpers.js'

const N = ROSTER.length
const someone = ROSTER[0]!.id
const other = ROSTER[1]!.id

/** 跑完整個流程，回傳公布後的結果 */
async function runToReveal(): Promise<PublicResult> {
  const gifts = await enterRanking()
  // 讓每個人都排一點志願序，且刻意讓前幾個人搶同一份（第一志願重複）
  for (const [i, p] of ROSTER.entries()) {
    const ranking = [gifts[0]!.giftId, gifts[(i + 1) % N]!.giftId].filter(
      (id, idx, arr) => arr.indexOf(id) === idx,
    )
    const res = await postJson('/api/prefs', { personId: p.id, ranking })
    expect(res.status, await res.text()).toBe(200)
  }
  expect((await postJson('/api/admin/draw', {}, ADMIN_HEADERS)).status).toBe(200)
  expect((await postJson('/api/admin/reveal', {}, ADMIN_HEADERS)).status).toBe(200)
  return json<PublicResult>(await api('/api/result'))
}

describe('GET /api/bootstrap', () => {
  it('回傳階段、名單、志願序深度', async () => {
    const body = await json<{
      phase: string
      roster: Array<{ personId: string; name: string }>
      rankDepth: number
      seedCommit: string | null
    }>(await api('/api/bootstrap'))

    expect(body.phase).toBe('collecting')
    expect(body.rankDepth).toBe(RANK_DEPTH)
    expect(body.seedCommit).toBeNull()
    expect(body.roster.map((p) => p.personId)).toEqual(ROSTER.map((p) => p.id))
  })

  it('commit-seed 之後公開 seedCommit', async () => {
    const commit = await commitSeed()
    const body = await json<{ seedCommit: string | null }>(await api('/api/bootstrap'))
    expect(body.seedCommit).toBe(commit)
    expect(commit).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('POST /api/gift', () => {
  it('接受合法描述並 trim', async () => {
    expect((await postJson('/api/gift', { personId: someone, descr: '  咖啡愛好者  ' })).status).toBe(200)
    await submitRestThenRanking()
    const gifts = await json<Array<{ descr: string }>>(await api('/api/gifts'))
    expect(gifts.map((g) => g.descr)).toContain('咖啡愛好者')
  })

  it('拒絕名單外的人', async () => {
    const res = await postJson('/api/gift', { personId: 'p99', descr: '來路不明' })
    expect(res.status).toBe(400)
  })

  it.each([
    ['空白', '   '],
    ['超過 60 字', 'ㄅ'.repeat(61)],
    ['含換行', '第一行\n第二行'],
    ['含 tab', '前面\t後面'],
    ['不是字串', 123],
  ])('拒絕描述：%s', async (_label, descr) => {
    const res = await postJson('/api/gift', { personId: someone, descr })
    expect(res.status).toBe(400)
  })

  it('60 字剛好可以，emoji 算一個字', async () => {
    expect((await postJson('/api/gift', { personId: someone, descr: 'ㄅ'.repeat(60) })).status).toBe(200)
    expect((await postJson('/api/gift', { personId: someone, descr: '🎁'.repeat(60) })).status).toBe(200)
  })

  it('重複提交是覆寫，不是新增', async () => {
    await postJson('/api/gift', { personId: someone, descr: '舊的描述' })
    await postJson('/api/gift', { personId: someone, descr: '新的描述' })
    await submitRestThenRanking()

    const gifts = await json<Array<{ descr: string }>>(await api('/api/gifts'))
    expect(gifts).toHaveLength(N)
    expect(gifts.map((g) => g.descr)).toContain('新的描述')
    expect(gifts.map((g) => g.descr)).not.toContain('舊的描述')
  })

  it('覆寫描述不會換掉 giftId（否則別人排好的志願序會指向不存在的禮物）', async () => {
    await enterRanking()
    const before = await json<Array<{ giftId: string; descr: string }>>(await api('/api/gifts'))
    const target = before.find((g) => g.descr === descrFor(0))!

    // 回到 collecting 不可能，直接驗證 DB 層的 upsert 行為
    await env.DB.prepare(
      `INSERT INTO gifts (gift_id, owner_id, descr, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(owner_id) DO UPDATE SET descr = excluded.descr, updated_at = excluded.updated_at`,
    )
      .bind('ffffffffffff', someone, '換過的描述', 1)
      .run()

    const after = await json<Array<{ giftId: string; descr: string }>>(await api('/api/gifts'))
    expect(after.find((g) => g.descr === '換過的描述')?.giftId).toBe(target.giftId)
    expect(after.map((g) => g.giftId)).not.toContain('ffffffffffff')
  })

  it('collecting 以外的階段回 403', async () => {
    await enterRanking()
    const res = await postJson('/api/gift', { personId: someone, descr: '太晚了' })
    expect(res.status).toBe(403)
  })
})

describe('匿名性（最高優先）', () => {
  it('collecting 階段不開放讀禮物清單（避免用 status 的提交時間對出是誰）', async () => {
    await postJson('/api/gift', { personId: someone, descr: descrFor(0) })
    const res = await api('/api/gifts')
    expect(res.status).toBe(403)
  })

  it('GET /api/gifts 只有 giftId 與 descr，不含任何主人線索', async () => {
    await enterRanking()
    const res = await api('/api/gifts')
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
  })

  it('giftId 是隨機的，與 owner_id 無關、也不是遞增序號', async () => {
    const gifts = await enterRanking()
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
      const gifts = await json<Array<{ giftId: string }>>(await api('/api/gifts'))
      seen.add(gifts.map((g) => g.giftId).join(','))
    }
    expect(seen.size).toBeGreaterThan(1)
  })

  it('公布前沒有任何公開端點吐得出志願序', async () => {
    const gifts = await enterRanking()
    await postJson('/api/prefs', { personId: someone, ranking: [gifts[0]!.giftId] })

    // /api/gifts 本來就該列出所有 giftId（那是禮物池），其餘端點都不該出現 giftId
    for (const path of ['/api/bootstrap', '/api/status', '/api/result']) {
      const res = await api(path)
      if (res.status !== 200) continue
      const raw = await res.text()
      for (const g of gifts) expect(raw).not.toContain(g.giftId)
    }
    expect((await api('/api/admin/prefs')).status).toBe(401)
  })
})

describe('POST /api/prefs', () => {
  it('ranking 以外的階段回 403', async () => {
    const res = await postJson('/api/prefs', { personId: someone, ranking: [] })
    expect(res.status).toBe(403)
  })

  it('允許空陣列', async () => {
    await enterRanking()
    const res = await postJson('/api/prefs', { personId: someone, ranking: [] })
    expect(res.status).toBe(200)
    expect(await json<{ count: number }>(res)).toMatchObject({ count: 0 })
  })

  it('允許排到自己帶的禮物（分配時才忽略）', async () => {
    const gifts = await enterRanking()
    const own = gifts.find((g) => g.descr === descrFor(0))!
    const res = await postJson('/api/prefs', { personId: someone, ranking: [own.giftId] })
    expect(res.status).toBe(200)
  })

  it.each([
    ['不是陣列', () => 'not-an-array' as unknown],
    ['元素不是字串', () => [1, 2]],
  ])('拒絕：%s', async (_label, make) => {
    await enterRanking()
    const res = await postJson('/api/prefs', { personId: someone, ranking: make() })
    expect(res.status).toBe(400)
  })

  it('拒絕重複的禮物', async () => {
    const gifts = await enterRanking()
    const id = gifts[0]!.giftId
    const res = await postJson('/api/prefs', { personId: someone, ranking: [id, id] })
    expect(res.status).toBe(400)
  })

  it('拒絕不存在的 giftId', async () => {
    await enterRanking()
    const res = await postJson('/api/prefs', { personId: someone, ranking: ['deadbeefcafe'] })
    expect(res.status).toBe(400)
  })

  it(`拒絕超過 RANK_DEPTH=${RANK_DEPTH} 個`, async () => {
    await enterRanking()
    const tooMany = Array.from({ length: RANK_DEPTH + 1 }, (_, i) => `fake${i}`)
    const res = await postJson('/api/prefs', { personId: someone, ranking: tooMany })
    expect(res.status).toBe(400)
  })

  it('重複提交是覆寫', async () => {
    const gifts = await enterRanking()
    await postJson('/api/prefs', { personId: someone, ranking: [gifts[0]!.giftId] })
    await postJson('/api/prefs', { personId: someone, ranking: [] })

    const body = await json<{ prefs: Array<{ personId: string; ranking: string[] }> }>(
      await api('/api/admin/prefs', { headers: ADMIN_HEADERS }),
    )
    expect(body.prefs.filter((p) => p.personId === someone)).toEqual([
      expect.objectContaining({ personId: someone, ranking: [] }),
    ])
  })
})

describe('GET /api/status', () => {
  it('以名單展開每個人的 done / updatedAt，不含任何描述或志願序內容', async () => {
    await postJson('/api/gift', { personId: someone, descr: descrFor(0) })
    const res = await api('/api/status')
    const body = await json<StatusResponse>(res)

    expect(body.phase).toBe('collecting')
    expect(body.total).toBe(N)
    expect(body.gifts).toHaveLength(N)
    expect(body.prefs).toHaveLength(N)
    for (const row of [...body.gifts, ...body.prefs]) {
      expect(Object.keys(row).sort()).toEqual(['done', 'name', 'personId', 'updatedAt'])
    }

    const mine = body.gifts.find((g) => g.personId === someone)
    expect(mine).toMatchObject({ done: true, updatedAt: expect.any(Number) })
    expect(body.gifts.filter((g) => !g.done)).toHaveLength(N - 1)
    expect(body.gifts.find((g) => g.personId === other)).toMatchObject({
      done: false,
      updatedAt: null,
    })
    expect(body.prefs.every((p) => !p.done)).toBe(true)

    // 匿名性：描述內容絕不出現在輪詢端點
    expect(JSON.stringify(body)).not.toContain(descrFor(0))
  })
})

describe('管理端點授權', () => {
  it.each([
    ['POST', '/api/admin/commit-seed'],
    ['POST', '/api/admin/phase'],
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
    expect(await json<{ seedCommit: string }>(res)).toMatchObject({ seedCommit: first })
  })

  it('collecting 以外的階段回 409', async () => {
    await enterRanking()
    const res = await postJson('/api/admin/commit-seed', {}, ADMIN_HEADERS)
    expect(res.status).toBe(409)
  })
})

describe('POST /api/admin/phase', () => {
  it('沒先 commit-seed 也能進 ranking：seed 與 commit 一併建立且 sha256(seed) === commit', async () => {
    await submitAllGifts()
    const res = await postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)
    expect(res.status).toBe(200)
    const { seedCommit } = await json<{ phase: string; seedCommit: string }>(res)

    const seed = await env.DB.prepare(`SELECT v FROM state WHERE k = 'seed'`).first<{ v: string }>()
    expect(seed).not.toBeNull()
    expect(await sha256Hex(seed!.v)).toBe(seedCommit)
    expect((await json<{ seedCommit: string }>(await api('/api/bootstrap'))).seedCommit).toBe(
      seedCommit,
    )
  })

  it('已先 commit-seed 時，推進不會換掉既有的 seed', async () => {
    await submitAllGifts()
    const committed = await commitSeed()
    const res = await postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)
    expect(res.status).toBe(200)
    expect((await json<{ seedCommit: string }>(res)).seedCommit).toBe(committed)
  })

  it('有人沒填禮物描述就回 409 並列出是誰', async () => {
    await postJson('/api/gift', { personId: someone, descr: descrFor(0) })
    await commitSeed()
    const res = await postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)
    expect(res.status).toBe(409)
    const body = await json<{ missing: string[] }>(res)
    expect(body.missing).toContain(ROSTER[1]!.name)
    expect(body.missing).not.toContain(ROSTER[0]!.name)
  })

  it('不能跳階段', async () => {
    await submitAllGifts()
    await commitSeed()
    expect((await postJson('/api/admin/phase', { to: 'drawing' }, ADMIN_HEADERS)).status).toBe(409)
    expect((await postJson('/api/admin/phase', { to: 'revealed' }, ADMIN_HEADERS)).status).toBe(409)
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
})

describe('POST /api/admin/draw', () => {
  it('ranking 之前不能抽', async () => {
    await submitAllGifts()
    await commitSeed()
    const res = await postJson('/api/admin/draw', {}, ADMIN_HEADERS)
    expect(res.status).toBe(409)
  })

  it('抽完進入 drawing，預覽只有統計、沒有 assignment', async () => {
    await enterRanking()
    const res = await postJson('/api/admin/draw', {}, ADMIN_HEADERS)
    expect(res.status).toBe(200)

    const body = await json<{
      reused: boolean
      preview: { rankHistogram: Record<string, number>; worstRank: number; cycleSizes: number[] }
    }>(res)
    expect(body.reused).toBe(false)
    expect(body.preview.cycleSizes.reduce((a, b) => a + b, 0)).toBe(N)
    expect(body.preview.cycleSizes.every((s) => s >= 2)).toBe(true)
    expect(JSON.stringify(body)).not.toContain('assignment')

    const status = await json<{ phase: string }>(await api('/api/status'))
    expect(status.phase).toBe('drawing')
  })

  it('重複呼叫是冪等的，不會重算出不同結果', async () => {
    await enterRanking()
    const first = await json(await postJson('/api/admin/draw', {}, ADMIN_HEADERS))
    const second = await json(await postJson('/api/admin/draw', {}, ADMIN_HEADERS))
    const third = await json(await postJson('/api/admin/draw', {}, ADMIN_HEADERS))

    expect(second).toMatchObject({ reused: true, preview: first['preview'] })
    expect(third).toEqual(second)
  })

  it('drawing 之後不能再改志願序', async () => {
    const gifts = await enterRanking()
    await postJson('/api/admin/draw', {}, ADMIN_HEADERS)
    const res = await postJson('/api/prefs', { personId: someone, ranking: [gifts[0]!.giftId] })
    expect(res.status).toBe(403)
  })
})

describe('POST /api/admin/reveal', () => {
  it('還沒抽就公布回 409', async () => {
    await enterRanking()
    const res = await postJson('/api/admin/reveal', {}, ADMIN_HEADERS)
    expect(res.status).toBe(409)
  })

  it('重複公布是冪等的', async () => {
    await enterRanking()
    await postJson('/api/admin/draw', {}, ADMIN_HEADERS)
    expect((await postJson('/api/admin/reveal', {}, ADMIN_HEADERS)).status).toBe(200)
    expect((await postJson('/api/admin/reveal', {}, ADMIN_HEADERS)).status).toBe(200)
  })
})

describe('GET /api/result', () => {
  it('公布前一律 403', async () => {
    expect((await api('/api/result')).status).toBe(403)
    await enterRanking()
    expect((await api('/api/result')).status).toBe(403)
    await postJson('/api/admin/draw', {}, ADMIN_HEADERS)
    expect((await api('/api/result')).status).toBe(403)
  })

  it('公布後每個人都有禮物，且不是自己帶的', async () => {
    const result = await runToReveal()

    expect(result.assignment).toHaveLength(N)
    expect(new Set(result.assignment.map((a) => a.receiverId)).size).toBe(N)
    expect(new Set(result.assignment.map((a) => a.giftId)).size).toBe(N)
    for (const a of result.assignment) {
      expect(a.giverId).not.toBe(a.receiverId)
      expect(a.giftDescr).not.toBe('')
      expect(a.rank).toBeGreaterThanOrEqual(1)
    }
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

  it('公開 seed 與全部志願序，sha256(seed) 對得上一開始的 commit', async () => {
    const result = await runToReveal()
    const v = result.verification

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

  it('公布後 /api/gifts 才附上 ownerName', async () => {
    await runToReveal()
    const gifts = await json<Array<Record<string, unknown>>>(await api('/api/gifts'))
    for (const g of gifts) {
      expect(Object.keys(g).sort()).toEqual(['descr', 'giftId', 'ownerName'])
    }
    expect(gifts.map((g) => g['ownerName'])).toContain(ROSTER[0]!.name)
  })

  // N = 2 時 contested 在數學上不可能發生：扣掉自己帶的那份，每人只剩一個選項
  it.skipIf(N < 3)('搶同一份禮物的人會被記進 contested', async () => {
    const result = await runToReveal()
    // runToReveal 讓所有人都把 gifts[0] 排第一志願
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

/** 把剩下的人補齊並推進到 ranking，給只提交了第一個人的測試用 */
async function submitRestThenRanking(): Promise<void> {
  for (const [i, p] of ROSTER.entries()) {
    if (i === 0) continue
    await postJson('/api/gift', { personId: p.id, descr: descrFor(i) })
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

void other
