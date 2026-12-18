import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { errorMessage, postJson, useBootstrap, useGifts, useStatus } from '../api.js'
import { rankDraftKey, readLocal, useIdentity, writeLocal } from '../identity.js'
import { PhaseNudge } from '../PhaseNudge.js'
import { Art, Card, Divider, ErrorText, Loading, Pending } from '../ui.js'

/** `/rank`：排志願序（docs/SPEC.md §6.2） */
export function RankPage() {
  const { personId } = useIdentity()
  if (personId === null) return null
  // 切換身分時整頁重建，草稿各自從自己的 rankDraft:<personId> 讀
  return <RankForm key={personId} personId={personId} />
}

function readDraft(personId: string): string[] {
  try {
    const parsed: unknown = JSON.parse(readLocal(rankDraftKey(personId)) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function RankForm({ personId }: { personId: string }) {
  const status = useStatus()
  const bootstrap = useBootstrap()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const phase = status.data?.phase
  // collecting 階段 /api/gifts 回 403，不要去打
  const gifts = useGifts(phase !== undefined && phase !== 'collecting')
  const rankDepth = bootstrap.data?.rankDepth ?? 8

  const [draft, setDraft] = useState<string[]>(() => readDraft(personId))

  // 草稿即時存本機：切換身分或關掉頁面都不會掉（§3）
  useEffect(() => {
    writeLocal(rankDraftKey(personId), JSON.stringify(draft))
  }, [personId, draft])

  const descrOf = useMemo(
    () => new Map((gifts.data ?? []).map((g) => [g.giftId, g.descr])),
    [gifts.data],
  )
  // 草稿裡若有已不存在的禮物（例如管理員讓人退出）就略過，送出的也是過濾後的版本
  const ranking = gifts.data ? draft.filter((id) => descrOf.has(id)).slice(0, rankDepth) : draft
  const pool = (gifts.data ?? []).filter((g) => !ranking.includes(g.giftId))
  const full = ranking.length >= rankDepth

  const update = (next: string[]) => setDraft(next)
  const add = (id: string) => !full && update([...ranking, id])
  const remove = (i: number) => update(ranking.filter((_, j) => j !== i))
  const move = (i: number, delta: -1 | 1) => {
    const j = i + delta
    if (j < 0 || j >= ranking.length) return
    const next = [...ranking]
    ;[next[i], next[j]] = [next[j] as string, next[i] as string]
    update(next)
  }

  const submit = useMutation({
    mutationFn: (list: string[]) => postJson('/api/prefs', { personId, ranking: list }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['status'] })
      navigate('/wait')
    },
  })

  const myDone = status.data?.prefs.find((p) => p.personId === personId)?.done ?? false
  const closed = phase !== undefined && phase !== 'ranking'

  if (phase === 'collecting') {
    return (
      <Card className="mt-4">
        <p>還在收禮物描述，等管理員開放排序後才能挑。</p>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 pt-2">
        <h1 className="text-2xl font-bold">挑想要的禮物</h1>
        <Art name="ornament" className="h-12" />
      </div>

      {gifts.isPending && <Loading />}
      <ErrorText>{gifts.isError && errorMessage(gifts.error)}</ErrorText>

      {gifts.data && (
        <Card>
          <h2 className="text-lg font-bold">
            我的志願序 ({ranking.length}/{rankDepth})
          </h2>
          {ranking.length === 0 ? (
            <p className="mt-2 text-sm text-muted">還沒挑。從下面的禮物池按 ＋ 加進來。</p>
          ) : (
            <ol className="mt-2 divide-y divide-ink/15">
              {ranking.map((id, i) => (
                <li key={id} className="animate-pop-in flex items-center gap-1 py-1">
                  <span className="w-7 shrink-0 text-center font-bold">{i + 1}.</span>
                  <span className="min-w-0 flex-1 break-words">{descrOf.get(id)}</span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`往上移：${descrOf.get(id)}`}
                    disabled={closed || i === 0}
                    onClick={() => move(i, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`往下移：${descrOf.get(id)}`}
                    disabled={closed || i === ranking.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="icon-btn text-accent"
                    aria-label={`移除：${descrOf.get(id)}`}
                    disabled={closed}
                    onClick={() => remove(i)}
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ol>
          )}

          <Divider />

          <h2 className="text-lg font-bold">禮物池</h2>
          {pool.length === 0 ? (
            <p className="mt-2 text-sm text-muted">全部都挑進去了。</p>
          ) : (
            <ul className="mt-2 divide-y divide-ink/15">
              {pool.map((g) => (
                <li key={g.giftId} className="flex items-center gap-2 py-1">
                  <span className="min-w-0 flex-1 break-words">{g.descr}</span>
                  <button
                    type="button"
                    className="icon-btn border-2 border-ink bg-card"
                    aria-label={`加入志願序：${g.descr}`}
                    disabled={closed || full}
                    onClick={() => add(g.giftId)}
                  >
                    ＋
                  </button>
                </li>
              ))}
            </ul>
          )}
          {full && pool.length > 0 && (
            <p className="mt-2 text-sm text-muted">最多排 {rankDepth} 個，要換就先 ✕ 掉一個。</p>
          )}

          <div className="mt-4 space-y-1 rounded-xl bg-ink/5 px-3 py-2 text-sm">
            <p>沒想法可以留空或只排幾個，留空不會吃虧（由系統隨機分配）。</p>
            <p>清單中若有你自己的禮物，排了也不會分配給你。</p>
          </div>

          <button
            type="button"
            className="btn btn-primary mt-4 w-full"
            disabled={closed || submit.isPending}
            onClick={() => submit.mutate(ranking)}
          >
            {submit.isPending
              ? '送出中…'
              : ranking.length === 0
                ? '完成（這次不排，交給系統）'
                : '完成排序'}
          </button>
          <p className="mt-2 text-center text-xs text-muted">
            {myDone ? '已經送出過了，再按一次會覆蓋。' : '就算留空也要按一次，才算排好。'}
            公布前都能回來改。
          </p>
          <ErrorText>{submit.isError && errorMessage(submit.error)}</ErrorText>
          {closed && <ErrorText>排序已經截止，不能再修改了</ErrorText>}
        </Card>
      )}

      {status.data && (
        <Card>
          <Pending
            progress={status.data.prefs}
            label="已交志願序"
            missingLabel="還沒排"
            allDone="大家都排好了，等管理員抽選"
          />
        </Card>
      )}

      <PhaseNudge upTo="ranking" />
    </div>
  )
}
