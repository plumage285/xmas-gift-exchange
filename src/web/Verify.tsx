import { useState } from 'react'
import type { PublicResult } from '../shared/api.js'
import { Card, ErrorText } from './ui.js'

type Outcome = {
  commitOk: boolean | null // null = 沒有公開過 commit，無從比對
  recomputeOk: boolean
  mismatches: string[]
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * 驗算按鈕（docs/SPEC.md §7、§8）。整條鏈路在瀏覽器內獨立重現：
 * 1. sha256(公開的 seed) === 一開始公布的 commit → seed 沒被換過
 * 2. 用同一支純函式 allocate() 重算 → 分配與公布的完全一致
 */
async function runVerification(result: PublicResult): Promise<Outcome> {
  const v = result.verification
  const commitOk = v.seedCommit === null ? null : (await sha256Hex(v.seed)) === v.seedCommit

  // 演算法只有驗算時才用得到，動態載入不拖慢公布頁
  const { verifyResult } = await import('../allocator/index.js')
  const claimed: Record<string, string> = {}
  for (const a of result.assignment) claimed[a.receiverId] = a.giftId

  const { ok, mismatches } = verifyResult(
    {
      persons: v.persons,
      gifts: v.gifts,
      ownerOf: v.ownerOf,
      rankings: v.rankings,
      rankDepth: v.rankDepth,
      seed: v.seed,
    },
    { assignment: claimed },
  )
  return { commitOk, recomputeOk: ok, mismatches }
}

export function Verify({ result }: { result: PublicResult }) {
  const [open, setOpen] = useState(false)
  const [running, setRunning] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [error, setError] = useState<string | null>(null)

  const v = result.verification
  const nameOf = new Map(result.assignment.map((a) => [a.receiverId, a.receiver]))
  const descrOf = new Map(result.assignment.map((a) => [a.giftId, a.giftDescr]))

  const verify = async () => {
    setRunning(true)
    setError(null)
    try {
      setOutcome(await runVerification(result))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setRunning(false)
    }
  }

  return (
    <Card>
      <h3 className="font-bold">驗算</h3>
      <p className="mt-1 text-sm text-muted">
        不用相信管理員：用公開的種子與全部志願序，在你的手機上重算一次。
      </p>

      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          className="btn btn-primary flex-1"
          onClick={() => void verify()}
          disabled={running}
        >
          {running ? '計算中…' : '在這支手機上重算'}
        </button>
        <button
          type="button"
          className="btn btn-secondary flex-1"
          onClick={() => setOpen((x) => !x)}
          aria-expanded={open}
        >
          {open ? '收起資料' : '看種子與志願序'}
        </button>
      </div>

      {outcome && (
        <ul className="animate-pop-in mt-3 space-y-1 rounded-xl bg-ink/5 px-3 py-2 text-sm">
          <li>
            {outcome.commitOk === null
              ? '⚠️ 沒有事先公布的 commit，無法比對種子'
              : outcome.commitOk
                ? '✅ 種子與事先公布的 hash 相符，沒有被換過'
                : '❌ 種子與事先公布的 hash 不符！'}
          </li>
          <li>
            {outcome.recomputeOk
              ? `✅ 重算結果與公布的分配完全一致（${result.assignment.length} 人）`
              : `❌ 重算結果不一致：${outcome.mismatches.map((p) => nameOf.get(p) ?? p).join('、')}`}
          </li>
        </ul>
      )}
      <ErrorText>{error && `驗算失敗：${error}`}</ErrorText>

      {open && (
        <div className="animate-pop-in mt-3 space-y-3 text-sm">
          <div>
            <p className="font-medium">種子 seed</p>
            <p className="break-all font-mono">{v.seed}</p>
          </div>
          <div>
            <p className="font-medium">事先公布的 sha256(seed)</p>
            <p className="break-all font-mono">{v.seedCommit ?? '（無）'}</p>
          </div>
          <div>
            <p className="font-medium">全部志願序</p>
            <ul className="mt-1 space-y-2">
              {v.persons.map((p) => {
                const ranking = v.rankings[p]
                return (
                  <li key={p}>
                    <b>{nameOf.get(p) ?? p}</b>
                    {ranking === undefined ? (
                      <span className="text-muted">：沒交</span>
                    ) : ranking.length === 0 ? (
                      <span className="text-muted">：留空，交給系統</span>
                    ) : (
                      <ol className="ml-5 list-decimal">
                        {ranking.map((g) => (
                          <li key={g}>{descrOf.get(g) ?? g}</li>
                        ))}
                      </ol>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      )}
    </Card>
  )
}
