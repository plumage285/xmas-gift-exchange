import { decomposeCycles } from './cycles.js'
import { lexmin, type LexminResult } from './lexmin.js'
import { buildProblem, FORBIDDEN, type Problem } from './problem.js'
import {
  UNRANKED_KEY,
  type AllocationResult,
  type AllocatorInput,
  type Contested,
  type GiftId,
  type PersonId,
} from './types.js'

export type { AllocationResult, AllocatorInput, Contested, GiftId, PersonId } from './types.js'
export { findOversizedGroup } from './groups.js'
export { UNRANKED_KEY } from './types.js'
export { MAX_SAMPLING_COMPONENT, type SamplingMode } from './uniform.js'

/**
 * 交換禮物分配的唯一進入點。
 *
 * 純函式：相同 `input`（含 `seed`）必定得到完全相同的輸出。無 I/O、
 * 不讀取 `Date.now()` 或 `Math.random()`。任何人都能用相同輸入重算驗證
 * 公布的結果（docs/SPEC.md §8）。
 */
export function allocate(input: AllocatorInput): AllocationResult {
  const problem = buildProblem(input)
  const solved = lexmin(problem)
  assertValidAssignment(problem, solved.assignment)
  return summarize(input, problem, solved)
}

/**
 * 重算並比對既有結果，供公布頁的「驗算」按鈕使用。
 * 只比對 `assignment` —— 其餘欄位都是它的衍生物。
 */
export function verifyResult(
  input: AllocatorInput,
  claimed: Pick<AllocationResult, 'assignment'>,
): { ok: boolean; mismatches: PersonId[] } {
  const recomputed = allocate(input)
  const mismatches: PersonId[] = []
  const keys = new Set([...Object.keys(recomputed.assignment), ...Object.keys(claimed.assignment)])
  for (const p of keys) {
    if (recomputed.assignment[p] !== claimed.assignment[p]) mismatches.push(p)
  }
  return { ok: mismatches.length === 0, mismatches }
}

/** 輸出前的自我檢查：必須是完美匹配，且沒人拿到自己（或同一人另一個身分）的禮物 */
function assertValidAssignment(problem: Problem, assignment: Readonly<Int32Array>): void {
  const { n, rank, persons } = problem
  if (assignment.length !== n) {
    throw new Error(`分配結果長度 ${assignment.length} 與人數 ${n} 不符`)
  }
  const used = new Uint8Array(n)
  for (let p = 0; p < n; p++) {
    const g = assignment[p] as number
    if (g < 0 || g >= n) throw new Error(`${persons[p]} 沒有分配到禮物`)
    if (used[g]) throw new Error(`禮物 ${problem.gifts[g]} 被分配給多於一人`)
    used[g] = 1
    if (rank[p * n + g] === FORBIDDEN) {
      throw new Error(`${persons[p]} 被分配到自己（或同一人）帶的禮物`)
    }
  }
}

function summarize(
  input: AllocatorInput,
  problem: Problem,
  solved: LexminResult,
): AllocationResult {
  const assigned = solved.assignment
  const { n, persons, gifts, rank, ownGiftIdx, unranked, rankDepth } = problem

  // 誰拿到哪份禮物 / 第幾志願
  const assignment: Record<PersonId, GiftId> = {}
  const rankOf: Record<PersonId, number> = {}
  const rankHistogram: Record<string, number> = { [UNRANKED_KEY]: 0 }
  for (let r = 1; r <= rankDepth; r++) rankHistogram[String(r)] = 0

  let worstRank = 1
  /** giftIdx -> 拿到它的 personIdx */
  const receiverOf = new Int32Array(n).fill(-1)

  for (let p = 0; p < n; p++) {
    const g = assigned[p] as number
    const personId = persons[p] as PersonId
    assignment[personId] = gifts[g] as GiftId
    receiverOf[g] = p

    const r = rank[p * n + g] as number
    rankOf[personId] = r
    const key = r >= unranked ? UNRANKED_KEY : String(r)
    rankHistogram[key] = (rankHistogram[key] ?? 0) + 1
    if (r > worstRank) worstRank = r
  }

  // 傳遞環：giveTo[p] = 拿到 p 帶來那份禮物的人
  const giveTo = new Int32Array(n)
  for (let p = 0; p < n; p++) {
    giveTo[p] = receiverOf[ownGiftIdx[p] as number] as number
  }
  const inputOrder = new Map<PersonId, number>()
  input.persons.forEach((p, i) => inputOrder.set(p, i))
  const cycles = normalizeCycles(
    decomposeCycles(giveTo).map((cycle) => cycle.map((p) => persons[p] as PersonId)),
    inputOrder,
  )

  return {
    algorithm: 'lexmin',
    seed: input.seed,
    groupOf: { ...input.groupOf },
    sampling: solved.sampling,
    optimalCount: solved.optimalCount,
    assignment,
    rankOf,
    rankHistogram,
    worstRank,
    cycles,
    contested: findContested(input, problem, receiverOf),
  }
}

/**
 * 環是旋轉不變的，起點取決於內部洗牌後的索引。為了讓輸出穩定（公布頁的
 * 「第 1 圈／第 2 圈」不會每次重算就換位），統一旋轉到「原始名單中最前面的人」
 * 當起點，並以環長度由大到小排序。
 */
function normalizeCycles(cycles: PersonId[][], inputOrder: Map<PersonId, number>): PersonId[][] {
  const ord = (p: PersonId): number => inputOrder.get(p) ?? Number.MAX_SAFE_INTEGER
  const rotated = cycles.map((cycle) => {
    let pivot = 0
    for (let i = 1; i < cycle.length; i++) {
      if (ord(cycle[i] as PersonId) < ord(cycle[pivot] as PersonId)) pivot = i
    }
    return [...cycle.slice(pivot), ...cycle.slice(0, pivot)]
  })
  return rotated.sort(
    (a, b) => b.length - a.length || ord(a[0] as PersonId) - ord(b[0] as PersonId),
  )
}

/** 找出「被兩人以上排在第一志願」的禮物，供公布頁講故事用 */
function findContested(
  input: AllocatorInput,
  problem: Problem,
  receiverOf: Readonly<Int32Array>,
): Contested[] {
  const { n, persons, gifts, prefs } = problem

  // 依原始輸入順序排序，讓輸出不受內部洗牌影響
  const inputOrder = new Map<PersonId, number>()
  input.persons.forEach((p, i) => inputOrder.set(p, i))

  const firstChoiceOf: number[][] = Array.from({ length: n }, () => [])
  for (let p = 0; p < n; p++) {
    const top = (prefs[p] as number[])[0]
    if (top !== undefined) (firstChoiceOf[top] as number[]).push(p)
  }

  const out: Contested[] = []
  for (let g = 0; g < n; g++) {
    const contenders = firstChoiceOf[g] as number[]
    if (contenders.length < 2) continue
    out.push({
      giftId: gifts[g] as GiftId,
      contenders: contenders
        .map((p) => persons[p] as PersonId)
        .sort((a, b) => (inputOrder.get(a) ?? 0) - (inputOrder.get(b) ?? 0)),
      winner: persons[receiverOf[g] as number] as PersonId,
    })
  }

  return out.sort(
    (a, b) =>
      b.contenders.length - a.contenders.length || (a.giftId < b.giftId ? -1 : a.giftId > b.giftId ? 1 : 0),
  )
}
