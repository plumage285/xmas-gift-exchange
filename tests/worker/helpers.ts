import { env } from 'cloudflare:workers'
import { ROSTER } from '../../src/config/roster.js'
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

/** 給每個人一句可辨識的描述，方便在測試中反查「這句是誰寫的」 */
export const descrFor = (index: number): string => `測試禮物描述編號 ${index}`

export async function submitAllGifts(): Promise<void> {
  for (const [i, p] of ROSTER.entries()) {
    const res = await postJson('/api/gift', { personId: p.id, descr: descrFor(i) })
    if (!res.ok) throw new Error(`提交禮物失敗 ${p.id}: ${await res.text()}`)
  }
}

export async function commitSeed(): Promise<string> {
  const res = await postJson('/api/admin/commit-seed', {}, ADMIN_HEADERS)
  if (!res.ok) throw new Error(`commit-seed 失敗: ${await res.text()}`)
  return (await json<{ seedCommit: string }>(res)).seedCommit
}

/** collecting -> ranking，並回傳打亂後的匿名禮物清單 */
export async function enterRanking(): Promise<Array<{ giftId: string; descr: string }>> {
  await submitAllGifts()
  await commitSeed()
  const res = await postJson('/api/admin/phase', { to: 'ranking' }, ADMIN_HEADERS)
  if (!res.ok) throw new Error(`推進到 ranking 失敗: ${await res.text()}`)
  return json<Array<{ giftId: string; descr: string }>>(await api('/api/gifts'))
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
