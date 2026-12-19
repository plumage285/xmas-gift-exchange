/**
 * 前後端共用的 API 型別與少數常數。不放任何實作、不 import 執行期相依 ——
 * 前端 import 進來不會把 Hono 或 D1 的相依拖進 bundle。
 */

import type { SamplingMode } from '../allocator/uniform.js'

export type Phase = 'collecting' | 'ranking' | 'drawing' | 'revealed'

/**
 * 每人帶兩份禮物，分成兩場各自獨立的交換（docs/SPEC.md §1.3）。
 * 兩場各有自己的階段、種子與結果；只有「開放排序」是兩場一起推進。
 */
export const KINDS = ['normal', 'flea'] as const
export type Kind = (typeof KINDS)[number]
export const KIND_LABEL: Record<Kind, string> = { normal: '正常版', flea: '跳蚤版' }

export function isKind(v: unknown): v is Kind {
  return typeof v === 'string' && (KINDS as readonly string[]).includes(v)
}

export type Phases = Record<Kind, Phase>

/** 禮物描述長度（以 code point 計，一個 emoji 算一個字）。前後端共用同一組上下限 */
export const DESCR_MIN = 1
export const DESCR_MAX = 60

export type KindProgress = {
  /** 管理員可設定某人不參加某一種；不參加的人不列入任何進度與抽選（§1.4） */
  participating: boolean
  done: boolean
  /** 沒提交過為 null */
  updatedAt: number | null
}

/** `GET /api/status` 裡每個人兩種禮物的提交狀態。**刻意不含內容**（docs/SPEC.md §3） */
export type SubmissionProgress = { personId: string; name: string } & Record<Kind, KindProgress>

/** `GET /api/status`：全站每 3 秒輪詢的端點 */
export type StatusResponse = {
  /** 每種被退回填描述的次數。變了代表禮物編號全換過，禮物清單要重抓 */
  rounds: Record<Kind, number>
  phases: Phases
  total: number
  gifts: SubmissionProgress[]
  prefs: SubmissionProgress[]
}

/** `GET /api/bootstrap`：進站時打一次 */
export type BootstrapResponse = {
  phases: Phases
  roster: Array<{ personId: string; name: string }>
  rankDepth: number
  seedCommits: Record<Kind, string | null>
}

export type Who = { personId: string; name: string }

/**
 * 公布頁用的結果（docs/SPEC.md §4、§7）。
 * 只在該種禮物的階段到 `revealed` 之後才會離開伺服器。
 */
export type PublicResult = {
  kind: Kind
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
    /** 同一人的身分分組（personId -> 本尊 id），沒有就是空物件 */
    groupOf: Record<string, string>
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

export type DrawResponse = { kind: Kind; reused: boolean; preview: DrawPreview }
