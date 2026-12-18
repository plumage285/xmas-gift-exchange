import { useQuery } from '@tanstack/react-query'
import type {
  BootstrapResponse,
  Phase,
  PublicResult,
  StatusResponse,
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
 * 每 3 秒洗牌一次，使用者正在挑的清單會跳來跳去。ranking 階段描述已凍結，抓一次就夠。
 */
export function useGifts(enabled: boolean) {
  return useQuery({
    queryKey: ['gifts'],
    queryFn: () => api<GiftItem[]>('/api/gifts'),
    enabled,
    staleTime: Infinity,
  })
}

export function useResult(enabled: boolean) {
  return useQuery({
    queryKey: ['result'],
    queryFn: () => api<PublicResult>('/api/result'),
    enabled,
    staleTime: Infinity,
  })
}

// ---------- 階段與路由 ----------

export const PHASE_ORDER: readonly Phase[] = ['collecting', 'ranking', 'drawing', 'revealed']

export const phaseIndex = (p: Phase): number => PHASE_ORDER.indexOf(p)

/** 每個階段的「主頁」 */
export function routeForPhase(phase: Phase): string {
  switch (phase) {
    case 'collecting':
      return '/gift'
    case 'ranking':
      return '/rank'
    case 'drawing':
      return '/wait'
    case 'revealed':
      return '/result'
  }
}
