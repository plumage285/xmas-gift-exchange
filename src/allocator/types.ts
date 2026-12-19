import type { SamplingMode } from './uniform.js'

export type PersonId = string
export type GiftId = string

/**
 * 分配邏輯只有一種，寫死為 'lexmin'。保留這個欄位是為了讓存進 D1 的
 * result JSON 在未來格式演進時能被辨識 —— 它不是可切換的設定。
 *
 * 刻意不提供演算法切換：那會讓管理員能「三種都跑過、挑最順眼的公布」，
 * 直接架空 §8 的 commit-reveal 保證。見 docs/SPEC.md §5.4。
 */
export type Algorithm = 'lexmin'

export type AllocatorInput = {
  /** 參加者 id，順序不影響結果（內部會依 seed 重新打亂） */
  persons: readonly PersonId[]
  /** 禮物 id，與 persons 等長 */
  gifts: readonly GiftId[]
  /** giftId -> 帶來這份禮物的人。必須是 gifts 到 persons 的雙射 */
  ownerOf: Readonly<Record<GiftId, PersonId>>
  /**
   * personId -> 組別 key。同組的身分是同一個人，互相不能拿到對方的禮物。
   * 沒列出的人自成一組，所以省略時就只禁止拿自己帶的那份。
   */
  groupOf?: Readonly<Record<PersonId, string>>
  /**
   * personId -> 志願序（index 0 為第一志願）。
   * 允許缺漏、空陣列、含自己的禮物、含重複、含不存在的 giftId —— 一律會被 sanitize。
   */
  rankings: Readonly<Record<PersonId, readonly GiftId[]>>
  /** 志願序深度上限，超出的部分截斷 */
  rankDepth: number
  /** 隨機種子。相同 seed + 相同輸入 => 完全相同的輸出 */
  seed: string
}

export type Contested = {
  giftId: GiftId
  /** 把這份禮物排在第一志願的所有人 */
  contenders: PersonId[]
  /** 最後拿到這份禮物的人 */
  winner: PersonId
}

export type AllocationResult = {
  algorithm: Algorithm
  seed: string
  /** 抽選當下採用的同一人分組（原樣存下來，名單日後改了仍能重算驗證） */
  groupOf: Record<PersonId, string>
  /**
   * 這組解是怎麼從「所有同樣好的解」裡選出來的。
   * 正常情況恆為 'uniform'；'deterministic' 表示 tight 子圖規模超過上限而退回
   * 單一解（見 uniform.ts 的 SamplingMode）。
   */
  sampling: SamplingMode
  /** 同樣好的分配共有幾組。sampling === 'deterministic' 時為 0（沒算） */
  optimalCount: number
  /** personId -> 他拿到的 giftId。保證是無固定點的排列 */
  assignment: Record<PersonId, GiftId>
  /** personId -> 他拿到的禮物是第幾志願（沒排到則為 rankDepth + 1） */
  rankOf: Record<PersonId, number>
  /** '1'..'<rankDepth>' | 'unranked' -> 人數 */
  rankHistogram: Record<string, number>
  /** 最倒楣的人拿到第幾志願。沒排到算作 rankDepth + 1 */
  worstRank: number
  /**
   * 禮物傳遞環。`cycles[k] = [a, b, c]` 表示 a 的禮物給 b、b 的禮物給 c、c 的禮物給 a。
   * 因為禁止自配，所有環長度必定 >= 2。
   */
  cycles: PersonId[][]
  contested: Contested[]
}

/** 代表「沒排到」的 rank 值，等於 rankDepth + 1 */
export const UNRANKED_KEY = 'unranked'
