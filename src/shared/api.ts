/**
 * 前後端共用的 API 型別與少數常數。不放任何實作、不 import 執行期相依 ——
 * 前端 import 進來不會把 Hono 或 D1 的相依拖進 bundle。
 */

import type { SamplingMode } from '../allocator/uniform.js'

export type Phase = 'collecting' | 'ranking' | 'drawing' | 'revealed'

/** 禮物描述長度（以 code point 計，一個 emoji 算一個字）。前後端共用同一組上下限 */
export const DESCR_MIN = 1
export const DESCR_MAX = 60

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

export type Who = { personId: string; name: string }

/**
 * 公布頁用的結果（docs/SPEC.md §4、§7）。
 * 只在 `phase === 'revealed'` 之後才會離開伺服器。
 */
export type PublicResult = {
  assignment: Array<{
    receiverId: string
    receiver: string
    giftId: string
    giftDescr: string
    giverId: string
    giver: string
    rank: number
  }>
  /** cycles[k][i] 帶來的禮物，給了 cycles[k][(i+1) % len] */
  cycles: Array<Array<Who & { giftId: string; giftDescr: string }>>
  rankHistogram: Record<string, number>
  worstRank: number
  rankDepth: number
  /** 'uniform' = 在所有同樣好的分配中均勻抽選；'deterministic' = 規模過大而退回單一解 */
  sampling: SamplingMode
  /**
   * 同樣好的分配共有幾組。公布頁要不要顯示隨意 —— 刻意不提供「某人拿到某禮物的
   * 機率」，那個數字現場解釋成本太高（§7）。
   */
  optimalCount: number
  contested: Array<{ giftId: string; giftDescr: string; contenders: Who[]; winner: Who }>
  /** 讓任何人能在瀏覽器裡用同一支純函式重算比對（docs/SPEC.md §8） */
  verification: {
    seed: string
    seedCommit: string | null
    rankDepth: number
    persons: string[]
    gifts: string[]
    ownerOf: Record<string, string>
    rankings: Record<string, string[]>
  }
}

/**
 * `POST /api/admin/draw` 的預覽：只有統計。
 * **刻意不含 assignment** —— 管理員也不該在公布前知道誰拿誰（docs/SPEC.md §4）。
 */
export type DrawPreview = {
  rankHistogram: Record<string, number>
  worstRank: number
  /** 讓管理員看得見「有沒有因為規模過大而退回單一解」 */
  sampling: SamplingMode
  optimalCount: number
  cycleSizes: number[]
}

export type DrawResponse = { reused: boolean; preview: DrawPreview }
