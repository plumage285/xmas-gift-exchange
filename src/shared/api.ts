/**
 * 前後端共用的 API 型別。只放型別，不放實作 ——
 * 前端 `import type` 進來不會把 Hono 或 D1 的相依拖進 bundle。
 */

export type Phase = 'collecting' | 'ranking' | 'drawing' | 'revealed'

/** `GET /api/status` 裡每個人的提交狀態。**刻意不含內容**（docs/SPEC.md §3） */
export type SubmissionProgress = {
  personId: string
  name: string
  done: boolean
  /** 沒提交過為 null */
  updatedAt: number | null
}

/** `GET /api/status`：全站每 3 秒輪詢的端點 */
export type StatusResponse = {
  phase: Phase
  total: number
  gifts: SubmissionProgress[]
  prefs: SubmissionProgress[]
}

/** `GET /api/bootstrap`：進站時打一次 */
export type BootstrapResponse = {
  phase: Phase
  roster: Array<{ personId: string; name: string }>
  rankDepth: number
  seedCommit: string | null
}
