import { env } from 'cloudflare:workers'
import { ROSTER } from '../../src/config/roster.js'
import type { Kind } from '../../src/shared/api.js'
import { app } from '../../src/worker/index.js'

export const ADMIN_HEADERS = { 'X-Admin-Secret': 'test-secret' }

export async function api(path: string, init?: RequestInit): Promise<Response> {
  return app.request(path, init, env)
}

export function postJson(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return api(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

export async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T
}

/** 給每個人每種禮物一句可辨識的描述，方便在測試中反查「這句是誰寫的」 */
export const descrFor = (index: number, kind: Kind = 'normal'): string =>
  `${kind === 'normal' ? '正常' : '跳蚤'}測試禮物描述編號 ${index}`

/** 某人送出某一種禮物的描述 */
export function postGift(personId: string, kind: Kind, descr: string): Promise<Response> {
  return postJson('/api/gift', { personId, descrs: { [kind]: descr } })
}

/** 某人送出某一種禮物的志願序 */
export function postPrefs(personId: string, kind: Kind, ranking: unknown): Promise<Response> {
  return postJson('/api/prefs', { personId, rankings: { [kind]: ranking } })
}

export async function submitAllGifts(): Promise<void> {
  for (const [i, p] of ROSTER.entries()) {
    const res = await postJson('/api/gift', {
      personId: p.id,
      descrs: { normal: descrFor(i, 'normal'), flea: descrFor(i, 'flea') },
    })
    if (!res.ok) throw new Error(`提交禮物失敗 ${p.id}: ${await res.text()}`)
  }
}

export async function commitSeed(): Promise<Record<Kind, string>> {
  const res = await postJson('/api/admin/commit-seed', {}, ADMIN_HEADERS)
  if (!res.ok) throw new Error(`commit-seed 失敗: ${await res.text()}`)
  return (await json<{ seedCommits: Record<Kind, string> }>(res)).seedCommits
}

export type GiftItem = { giftId: string; descr: string }

export async function listGifts(kind: Kind): Promise<GiftItem[]> {
  const res = await api(`/api/gifts?kind=${kind}`)
  if (!res.ok) throw new Error(`讀取禮物清單失敗 ${kind}: ${await res.text()}`)
  return json<GiftItem[]>(res)
}

/** collecting -> ranking（兩種一起），並回傳兩種各自打亂後的匿名禮物清單 */
export async function enterRanking(): Promise<Record<Kind, GiftItem[]>> {
  await submitAllGifts()
  await commitSeed()
  const res = await postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)
  if (!res.ok) throw new Error(`推進到 ranking 失敗: ${await res.text()}`)
  return { normal: await listGifts('normal'), flea: await listGifts('flea') }
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
