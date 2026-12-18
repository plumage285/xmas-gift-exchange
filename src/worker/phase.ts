/** 階段機（docs/SPEC.md §2）。單向不可回退，一律由伺服器端判定 */

export const PHASES = ['collecting', 'ranking', 'drawing', 'revealed'] as const

export type Phase = (typeof PHASES)[number]

export function isPhase(v: unknown): v is Phase {
  return typeof v === 'string' && (PHASES as readonly string[]).includes(v)
}

export function phaseIndex(p: Phase): number {
  return PHASES.indexOf(p)
}

/** 階段只能往前走一格 */
export function isNextPhase(from: Phase, to: Phase): boolean {
  return phaseIndex(to) === phaseIndex(from) + 1
}
