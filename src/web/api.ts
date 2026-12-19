import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  KIND_LABEL,
  KINDS,
  type BootstrapResponse,
  type Kind,
  type Phase,
  type Phases,
  type PublicResult,
  type StatusResponse,
} from '../shared/api.js'

/** 伺服器回的錯誤一律是 `{ error }` + status；其餘欄位（如 `missing`）保留在 body */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: Record<string, unknown>,
  ) {
    super(message)
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body !== undefined) headers.set('Content-Type', 'application/json')

  let res: Response
  try {
    res = await fetch(path, { ...init, headers })
  } catch {
    throw new ApiError(0, '連不上伺服器，檢查一下網路', {})
  }

  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    const message = typeof body['error'] === 'string' ? body['error'] : `請求失敗（${res.status}）`
    throw new ApiError(res.status, message, body)
  }
  return body as T
}

export const postJson = <T>(path: string, data: unknown, headers?: HeadersInit): Promise<T> =>
  api<T>(path, { method: 'POST', body: JSON.stringify(data), ...(headers ? { headers } : {}) })

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : '發生未知錯誤'
}

// ---------- queries ----------

/** 進站打一次：名單、RANK_DEPTH、seedCommit。名單改動需重新部署，不必輪詢 */
export function useBootstrap() {
  return useQuery({
    queryKey: ['bootstrap'],
    queryFn: () => api<BootstrapResponse>('/api/bootstrap'),
    staleTime: Infinity,
  })
}

export const STATUS_POLL_MS = 3000

/**
 * 全站輪詢（§4）：階段切換偵測、「還沒填：誰」、身分選單的已填標記都吃這一支。
 * 只含 done / updatedAt，不含任何描述或志願序內容。
 */
export function useStatus() {
  return useQuery({
    queryKey: ['status'],
    queryFn: () => api<StatusResponse>('/api/status'),
    refetchInterval: STATUS_POLL_MS,
    refetchIntervalInBackground: false,
  })
}

export type GiftItem = { giftId: string; descr: string; ownerName?: string }

/**
 * 匿名禮物清單。伺服器每次請求都重新打亂順序，所以**不輪詢**：
 * 每 3 秒洗牌一次，使用者正在挑的清單會跳來跳去。ranking 階段描述已凍結，
 * 只有管理員調整參加名單、或退回填描述（rounds +1，禮物編號全換）時內容才會變，
 * 所以把這兩個放進 key，變了才重抓。
 */
export function useGifts(kind: Kind, enabled: boolean) {
  const status = useStatus().data
  const joined = status?.gifts
    .filter((p) => p[kind].participating)
    .map((p) => p.personId)
    .join(',')
  return useQuery({
    queryKey: ['gifts', kind, status?.rounds[kind], joined],
    queryFn: () => api<GiftItem[]>(`/api/gifts?kind=${kind}`),
    enabled,
    staleTime: Infinity,
    // 重抓期間先顯示舊清單，不要閃回載入中
    placeholderData: keepPreviousData,
  })
}

export function useResult(kind: Kind, enabled: boolean) {
  return useQuery({
    queryKey: ['result', kind],
    queryFn: () => api<PublicResult>(`/api/result?kind=${kind}`),
    enabled,
    staleTime: Infinity,
  })
}

// ---------- 階段與路由 ----------

export const PHASE_ORDER: readonly Phase[] = ['collecting', 'ranking', 'drawing', 'revealed']

export const phaseIndex = (p: Phase): number => PHASE_ORDER.indexOf(p)

/** 前台四頁的先後順序，PhaseNudge 用它判斷「該冒出往後走的按鈕了」 */
export const PAGE_ORDER = ['/gift', '/rank', '/wait', '/result'] as const
export type PageRoute = (typeof PAGE_ORDER)[number]

/** 某個階段屬於哪些種類 */
export const kindsIn = (phases: Phases, phase: Phase): Kind[] =>
  KINDS.filter((k) => phases[k] === phase)

/**
 * 兩種禮物各有階段，「現在該在哪一頁」取最需要使用者動作的那個：
 * 還在填描述 > 已有結果可看 > 還能排志願序 > 等待。
 * 例如正常版已公布、跳蚤版還在排序時導向 /result，跳蚤版分頁裡再提供排序入口。
 */
export function routeFor(phases: Phases): PageRoute {
  if (kindsIn(phases, 'collecting').length > 0) return '/gift'
  if (kindsIn(phases, 'revealed').length > 0) return '/result'
  if (kindsIn(phases, 'ranking').length > 0) return '/rank'
  return '/wait'
}

/** 「正常版、跳蚤版」這種列舉用的標籤 */
export const kindLabels = (kinds: readonly Kind[]): string =>
  kinds.map((k) => KIND_LABEL[k]).join('、')
