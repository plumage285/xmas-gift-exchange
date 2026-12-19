import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { KIND_LABEL, KINDS, type Kind } from '../../shared/api.js'
import {
  errorMessage,
  kindLabels,
  kindsIn,
  postJson,
  useBootstrap,
  useGifts,
  useStatus,
  type GiftItem,
} from '../api.js'
import { rankDraftKey, readLocal, useIdentity, writeLocal } from '../identity.js'
import { PhaseNudge } from '../PhaseNudge.js'
import { Art, Card, Divider, ErrorText, KindPending, KindTabs, Loading } from '../ui.js'

/** `/rank`：排兩種禮物的志願序（docs/SPEC.md §6.2） */
export function RankPage() {
  const { personId } = useIdentity()
  if (personId === null) return null
  // 切換身分時整頁重建，草稿各自從自己的 rankDraft:<personId>:<kind> 讀
  return <RankForm key={personId} personId={personId} />
}

function readDraft(personId: string, kind: Kind): string[] {
  try {
    const parsed: unknown = JSON.parse(readLocal(rankDraftKey(personId, kind)) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

type Drafts = Record<Kind, string[]>

function RankForm({ personId }: { personId: string }) {
  const status = useStatus()
  const bootstrap = useBootstrap()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const phases = status.data?.phases
  // 某一種還在 collecting 時 /api/gifts 回 403，不要去打
  const gifts: Record<Kind, ReturnType<typeof useGifts>> = {
    normal: useGifts('normal', phases !== undefined && phases.normal !== 'collecting'),
    flea: useGifts('flea', phases !== undefined && phases.flea !== 'collecting'),
  }
  const rankDepth = bootstrap.data?.rankDepth ?? 8
  const me = status.data?.prefs.find((p) => p.personId === personId)
  /** 管理員可設定某人不參加某一種（§1.4）；那一種的分頁不能點，也不會送出 */
  const joins = (k: Kind) => me?.[k].participating ?? true
  const rankingKinds = phases ? kindsIn(phases, 'ranking') : []
  const openKinds = rankingKinds.filter(joins)

  const [drafts, setDrafts] = useState<Drafts>(() => ({
    normal: readDraft(personId, 'normal'),
    flea: readDraft(personId, 'flea'),
  }))
  const [picked, setPicked] = useState<Kind | null>(null)
  // 沒手動選過分頁時，預設開第一個還能排的，不要停在已截止的那一種
  const tab = picked !== null && joins(picked) ? picked : (openKinds[0] ?? KINDS.find(joins) ?? 'normal')
  // 看過的分頁。送出時若有還能排、卻從沒打開過的那種，先提醒一下（可能只是忘了）
  const [viewed, setViewed] = useState<ReadonlySet<Kind>>(() => new Set<Kind>(['normal']))
  const [confirming, setConfirming] = useState<Kind[] | null>(null)

  // 草稿即時存本機：切換分頁、切換身分或關掉頁面都不會掉（§3）
  useEffect(() => {
    for (const k of KINDS) writeLocal(rankDraftKey(personId, k), JSON.stringify(drafts[k]))
  }, [personId, drafts])

  const switchTab = (k: Kind) => {
    setPicked(k)
    setViewed((v) => new Set([...v, k]))
    setConfirming(null)
  }

  /** 草稿裡若有已不存在的禮物就略過；送出的也是過濾後的版本 */
  const rankingOf = (k: Kind): string[] => {
    const list = gifts[k].data
    if (!list) return drafts[k]
    const ids = new Set(list.map((g) => g.giftId))
    return drafts[k].filter((id) => ids.has(id)).slice(0, rankDepth)
  }

  const myDone = (k: Kind) => me?.[k].done ?? false

  const submit = useMutation({
    mutationFn: (rankings: Partial<Drafts>) => postJson('/api/prefs', { personId, rankings }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['status'] })
      navigate('/wait')
    },
  })

  /** 一顆按鈕送出所有還能排的種類；留空也送（空陣列 = 交給系統，§4） */
  const send = () => {
    setConfirming(null)
    submit.mutate(Object.fromEntries(openKinds.map((k) => [k, rankingOf(k)])))
  }

  const onDone = () => {
    const unseen = openKinds.filter(
      (k) => k !== tab && !viewed.has(k) && rankingOf(k).length === 0 && !myDone(k),
    )
    if (unseen.length > 0) setConfirming(unseen)
    else send()
  }

  if (phases && rankingKinds.length === 0 && kindsIn(phases, 'collecting').length > 0) {
    return (
      <>
        <Card className="mt-4">
          <p>還在收禮物描述，等管理員開放排序後才能挑。</p>
          <p className="mt-1 text-sm text-muted">如果之前排過，重新開放後要再排一次。</p>
        </Card>
        <PhaseNudge page="/rank" />
      </>
    )
  }

  if (me && !KINDS.some(joins)) {
    return (
      <Card className="mt-4">
        <p>這個身分沒有參加禮物交換，不用排志願序。</p>
      </Card>
    )
  }

  const badges: Partial<Record<Kind, string>> = {}
  for (const k of KINDS) {
    if (!joins(k)) badges[k] = '不參加'
    else if (phases && phases[k] !== 'ranking') badges[k] = '已截止'
    else if (myDone(k)) badges[k] = '✓'
    else if (rankingOf(k).length > 0) badges[k] = `(${rankingOf(k).length})`
  }

  const allEmpty = openKinds.every((k) => rankingOf(k).length === 0)
  const firstConfirm = confirming?.[0]

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 pt-2">
        <h1 className="text-2xl font-bold">挑想要的禮物</h1>
        <Art name="ornament" className="h-12" />
      </div>

      {openKinds.length > 0 && (
        <p className="rounded-2xl border-2 border-ink bg-badge/40 px-4 py-3 text-sm font-medium">
          📌 排好之後，要記得按最下面的「完成排序」，才算交出喔！
        </p>
      )}

      <KindTabs
        value={tab}
        onChange={switchTab}
        badges={badges}
        disabled={{ normal: !joins('normal'), flea: !joins('flea') }}
      />

      <Card>
        {phases && phases[tab] !== 'ranking' ? (
          <ClosedNotice kind={tab} revealed={phases[tab] === 'revealed'} />
        ) : gifts[tab].isPending ? (
          <Loading />
        ) : gifts[tab].isError ? (
          <ErrorText>{errorMessage(gifts[tab].error)}</ErrorText>
        ) : (
          <RankEditor
            kind={tab}
            gifts={gifts[tab].data ?? []}
            ranking={rankingOf(tab)}
            rankDepth={rankDepth}
            onChange={(next) => setDrafts((d) => ({ ...d, [tab]: next }))}
          />
        )}

        {openKinds.length > 0 && (
          <>
            <Divider />
            <div className="space-y-1 rounded-xl bg-ink/5 px-3 py-2 text-sm">
              <p>沒想法可以留空或只排幾個，留空不會吃虧（由系統隨機分配）。</p>
              <p>清單中若有你自己的禮物，排了也不會分配給你。</p>
            </div>

            {firstConfirm ? (
              <div className="animate-pop-in mt-4 rounded-xl border-2 border-accent p-3">
                <p className="font-medium">
                  {kindLabels(confirming ?? [])}還沒看過，要直接交給系統分配嗎？
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    className="btn btn-secondary flex-1"
                    onClick={() => switchTab(firstConfirm)}
                  >
                    去看{KIND_LABEL[firstConfirm]}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary flex-1"
                    disabled={submit.isPending}
                    onClick={send}
                  >
                    直接送出
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-primary mt-4 w-full"
                disabled={submit.isPending}
                onClick={onDone}
              >
                {submit.isPending
                  ? '送出中…'
                  : allEmpty
                    ? '完成（這次不排，交給系統）'
                    : '完成排序'}
              </button>
            )}
            <p className="mt-2 text-center text-xs text-muted">
              會一起送出{kindLabels(openKinds)}的志願序。就算留空也要按一次才算排好；
              {openKinds.some(myDone) ? '已經送出過的，再按一次會覆蓋；' : ''}
              抽選前都能回來改。
            </p>
            <ErrorText>{submit.isError && errorMessage(submit.error)}</ErrorText>
          </>
        )}
      </Card>

      {status.data && rankingKinds.length > 0 && (
        <Card>
          <KindPending
            progress={status.data.prefs}
            kinds={rankingKinds}
            label="已交志願序"
            verb="排"
            allDone="大家都排好了，等管理員抽選"
          />
        </Card>
      )}

      <PhaseNudge page="/rank" />
    </div>
  )
}

function ClosedNotice({ kind, revealed }: { kind: Kind; revealed: boolean }) {
  return (
    <div className="py-4 text-center">
      <p className="font-medium">{KIND_LABEL[kind]}的志願序已經截止</p>
      {revealed ? (
        <Link to="/result" className="mt-2 inline-block font-bold underline">
          結果已公布，去看看 →
        </Link>
      ) : (
        <p className="mt-1 text-sm text-muted">正在抽選，等管理員公布</p>
      )}
    </div>
  )
}

/** 單一種禮物的志願序編輯：上半部 ↑↓✕，下半部禮物池 ＋（不用拖拉，§6.2） */
function RankEditor({
  kind,
  gifts,
  ranking,
  rankDepth,
  onChange,
}: {
  kind: Kind
  gifts: GiftItem[]
  ranking: string[]
  rankDepth: number
  onChange: (next: string[]) => void
}) {
  const descrOf = new Map(gifts.map((g) => [g.giftId, g.descr]))
  const pool = gifts.filter((g) => !ranking.includes(g.giftId))
  const full = ranking.length >= rankDepth

  const add = (id: string) => !full && onChange([...ranking, id])
  const remove = (i: number) => onChange(ranking.filter((_, j) => j !== i))
  const move = (i: number, delta: -1 | 1) => {
    const j = i + delta
    if (j < 0 || j >= ranking.length) return
    const next = [...ranking]
    ;[next[i], next[j]] = [next[j] as string, next[i] as string]
    onChange(next)
  }

  return (
    <>
      <h2 className="text-lg font-bold">
        我的{KIND_LABEL[kind]}志願序 ({ranking.length}/{rankDepth})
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
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`往下移：${descrOf.get(id)}`}
                disabled={i === ranking.length - 1}
                onClick={() => move(i, 1)}
              >
                ↓
              </button>
              <button
                type="button"
                className="icon-btn text-accent"
                aria-label={`移除：${descrOf.get(id)}`}
                onClick={() => remove(i)}
              >
                ✕
              </button>
            </li>
          ))}
        </ol>
      )}

      <Divider />

      <h2 className="text-lg font-bold">{KIND_LABEL[kind]}禮物池</h2>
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
                disabled={full}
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
    </>
  )
}
