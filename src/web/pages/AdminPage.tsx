import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent, type ReactNode } from 'react'
import {
  KIND_LABEL,
  KINDS,
  type DrawPreview,
  type DrawResponse,
  type Kind,
  type StatusResponse,
  type SubmissionProgress,
} from '../../shared/api.js'
import {
  api,
  ApiError,
  errorMessage,
  kindLabels,
  kindsIn,
  postJson,
  useBootstrap,
  useStatus,
} from '../api.js'
import { Card, ErrorText, formatTime, KindPending, Loading } from '../ui.js'

/**
 * `/admin`：管理控台（docs/SPEC.md §6.4）。
 *
 * 整場活動的唯一遙控器 —— 開放排序（兩種一起）、各種的抽選與公布全在這裡按，
 * 每顆都要二次確認。
 * secret 存 sessionStorage 而不是 localStorage：關掉分頁就忘記，
 * 管理員把手機借人時比較不會外洩。
 */
const SECRET_KEY = 'adminSecret'

function readSecret(): string | null {
  try {
    return sessionStorage.getItem(SECRET_KEY)
  } catch {
    return null
  }
}

function writeSecret(secret: string | null): void {
  try {
    if (secret === null) sessionStorage.removeItem(SECRET_KEY)
    else sessionStorage.setItem(SECRET_KEY, secret)
  } catch {
    // 存不進去就每次重新輸入
  }
}

export function AdminPage() {
  const [secret, setSecret] = useState<string | null>(readSecret)

  const logout = () => {
    writeSecret(null)
    setSecret(null)
  }

  return (
    <main className="mx-auto max-w-xl space-y-4 px-4 py-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">🎛️ 管理控台</h1>
        {secret !== null && (
          <button type="button" className="text-sm underline" onClick={logout}>
            登出
          </button>
        )}
      </div>
      {secret === null ? (
        <Login
          onLogin={(s) => {
            writeSecret(s)
            setSecret(s)
          }}
        />
      ) : (
        <Console secret={secret} onUnauthorized={logout} />
      )}
    </main>
  )
}

function Login({ onLogin }: { onLogin: (secret: string) => void }) {
  const [value, setValue] = useState('')
  // 用一支唯讀的管理端點驗證 secret，錯的話伺服器回 401
  const check = useMutation({
    mutationFn: (s: string) => api('/api/admin/prefs', { headers: { 'X-Admin-Secret': s } }),
    onSuccess: (_data, s) => onLogin(s),
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (value !== '') check.mutate(value)
  }

  return (
    <Card>
      <form onSubmit={onSubmit}>
        <label htmlFor="secret" className="font-medium">
          管理密碼
        </label>
        <input
          id="secret"
          type="password"
          className="field mt-2"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="current-password"
        />
        <button
          type="submit"
          className="btn btn-primary mt-4 w-full"
          disabled={value === '' || check.isPending}
        >
          {check.isPending ? '確認中…' : '登入'}
        </button>
        <ErrorText>{check.isError && errorMessage(check.error)}</ErrorText>
      </form>
    </Card>
  )
}

function Console({ secret, onUnauthorized }: { secret: string; onUnauthorized: () => void }) {
  const status = useStatus()
  const bootstrap = useBootstrap()
  const queryClient = useQueryClient()

  const adminPost = async <T,>(path: string, body: unknown = {}): Promise<T> => {
    try {
      return await postJson<T>(path, body, { 'X-Admin-Secret': secret })
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onUnauthorized()
      throw err
    }
  }

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['status'] }),
      queryClient.invalidateQueries({ queryKey: ['bootstrap'] }),
    ])
  }

  const commitSeed = useMutation({
    mutationFn: () => adminPost('/api/admin/commit-seed'),
    onSettled: refresh,
  })
  const openRanking = useMutation({
    mutationFn: () => adminPost('/api/admin/phase', { to: 'ranking' }),
    onSettled: refresh,
  })
  const reopen = useMutation({
    mutationFn: () => adminPost('/api/admin/reopen'),
    onSuccess: () => openRanking.reset(),
    onSettled: refresh,
  })

  const data = status.data
  if (!data) return <Loading />

  const { phases } = data
  const collecting = kindsIn(phases, 'collecting')
  const ranking = kindsIn(phases, 'ranking')
  // 只看還在填描述的種類：另一種可能早就抽完了，那邊缺什麼都不該擋住這一種
  const allGifts = data.gifts.every((p) =>
    collecting.every((k) => p[k].done || !p[k].participating),
  )
  const seedCommits = bootstrap.data?.seedCommits

  // /phase 回 409 時附上各種類缺誰
  const missing =
    openRanking.error instanceof ApiError &&
    typeof openRanking.error.body['missing'] === 'object' &&
    openRanking.error.body['missing'] !== null
      ? (openRanking.error.body['missing'] as Partial<Record<Kind, string[]>>)
      : null

  return (
    <>
      <Card>
        <h2 className="text-lg font-bold">目前階段</h2>
        <div className="mt-2 flex flex-wrap gap-2">
          {KINDS.map((k) => (
            <PhaseBadge key={k} kind={k} phase={phases[k]} />
          ))}
        </div>
        <ProgressTable status={data} />
      </Card>

      <ParticipationCard status={data} adminPost={adminPost} refresh={refresh} />

      <Card className="space-y-3">
        <h2 className="text-lg font-bold">① 開放排序（兩種一起）</h2>
        <KindPending
          progress={data.gifts}
          kinds={collecting}
          label="禮物描述"
          verb="填"
          allDone="✅ 可以開放排序"
        />
        <ConfirmButton
          label="開放排序"
          confirmText={`${kindLabels(collecting)}的描述會凍結，不能再改。確定開放排序？`}
          lit={allGifts}
          disabled={collecting.length === 0 || !allGifts}
          pending={openRanking.isPending}
          onConfirm={() => openRanking.mutate()}
        />
        {collecting.length === 0 && <Done>已開放</Done>}
        {ranking.length > 0 && (
          <>
            <ConfirmButton
              label={`退回填禮物描述（${kindLabels(ranking)}）`}
              confirmText={`${kindLabels(ranking)}所有人的志願序都會刪除，重新開放後要再排一次。描述會保留，大家可以再修改。確定退回？`}
              lit={false}
              disabled={false}
              pending={reopen.isPending}
              onConfirm={() => reopen.mutate()}
            />
            <p className="text-sm text-muted">還沒抽選才能退回，抽選後就不行了。</p>
          </>
        )}
        <ErrorText>{reopen.isError && errorMessage(reopen.error)}</ErrorText>
        <ErrorText>
          {openRanking.isError &&
            (missing
              ? KINDS.filter((k) => (missing[k] ?? []).length > 0)
                  .map((k) => `${KIND_LABEL[k]}還有人沒填：${missing[k]!.join('、')}`)
                  .join('；')
              : errorMessage(openRanking.error))}
        </ErrorText>
      </Card>

      {KINDS.map((k, i) => (
        <KindControls
          key={k}
          index={i}
          kind={k}
          status={data}
          rankDepth={bootstrap.data?.rankDepth ?? 8}
          adminPost={adminPost}
          refresh={refresh}
        />
      ))}

      <Card className="space-y-3">
        <h2 className="text-lg font-bold">選用：提早公開種子 hash</h2>
        <p className="text-sm text-muted">
          想讓大家早點截圖存證才需要按。不按的話，開放排序時會自動產生，安全性一樣。
          兩種禮物各用一組種子。
        </p>
        {seedCommits && KINDS.every((k) => seedCommits[k] !== null) ? (
          <div className="space-y-2">
            {KINDS.map((k) => (
              <div key={k}>
                <p className="text-sm font-medium">{KIND_LABEL[k]} sha256(seed)</p>
                <p className="mt-1 break-all rounded-xl bg-ink/5 px-3 py-2 font-mono text-sm">
                  {seedCommits[k]}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <ConfirmButton
            label="產生種子並公開 hash"
            confirmText="只能產生一次。確定？"
            lit={false}
            disabled={collecting.length === 0}
            pending={commitSeed.isPending}
            onConfirm={() => commitSeed.mutate()}
          />
        )}
        <ErrorText>{commitSeed.isError && errorMessage(commitSeed.error)}</ErrorText>
      </Card>
    </>
  )
}

/**
 * 逐人勾選參加哪一種（docs/SPEC.md §1.4）。沒勾的那一種，開放排序時不檢查他的描述，
 * 禮物清單與抽選也不算他。可以改回來，所以不用二次確認；抽選後鎖定。
 */
function ParticipationCard({
  status,
  adminPost,
  refresh,
}: {
  status: StatusResponse
  adminPost: <T>(path: string, body?: unknown) => Promise<T>
  refresh: () => Promise<void>
}) {
  const set = useMutation({
    mutationFn: (v: { personId: string; kind: Kind; participating: boolean }) =>
      adminPost('/api/admin/participation', v),
    // 等新狀態回來才解除鎖定，勾選框不會先跳回舊值
    onSettled: refresh,
  })
  const locked = (k: Kind) => status.phases[k] === 'drawing' || status.phases[k] === 'revealed'

  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-bold">參加名單</h2>
      <p className="text-sm text-muted">
        取消勾選就不參加那一種：不用填描述，也不會被抽到。抽選前都能改，已填的內容會保留，
        勾回來就恢復。排序中取消的話，他的禮物會從清單隱藏，別人排了的會自動往前遞補。
      </p>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-muted">
            <th className="py-1 font-medium">名字</th>
            {KINDS.map((k) => (
              <th key={k} className="py-1 text-center font-medium">
                {KIND_LABEL[k]}（{status.gifts.filter((p) => p[k].participating).length} 人）
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-ink/15">
          {status.gifts.map((p) => (
            <tr key={p.personId}>
              <td className="font-medium">{p.name}</td>
              {KINDS.map((k) => (
                <td key={k} className="text-center">
                  <label className="inline-flex min-h-11 min-w-11 items-center justify-center">
                    <input
                      type="checkbox"
                      className="size-5 accent-accent"
                      aria-label={`${p.name}參加${KIND_LABEL[k]}`}
                      checked={p[k].participating}
                      disabled={locked(k) || set.isPending}
                      onChange={(e) =>
                        set.mutate({
                          personId: p.personId,
                          kind: k,
                          participating: e.target.checked,
                        })
                      }
                    />
                  </label>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ErrorText>{set.isError && errorMessage(set.error)}</ErrorText>
    </Card>
  )
}

/**
 * 單一種禮物的抽選與公布。兩種分開抽、分開公布，不限順序 ——
 * 例如可以先抽先公布正常版，跳蚤版的志願序還繼續開著。
 */
function KindControls({
  index,
  kind,
  status,
  rankDepth,
  adminPost,
  refresh,
}: {
  index: number
  kind: Kind
  status: StatusResponse
  rankDepth: number
  adminPost: <T>(path: string, body?: unknown) => Promise<T>
  refresh: () => Promise<void>
}) {
  const [preview, setPreview] = useState<DrawPreview | null>(null)
  const draw = useMutation({
    mutationFn: () => adminPost<DrawResponse>('/api/admin/draw', { kind }),
    onSuccess: (data) => setPreview(data.preview),
    onSettled: refresh,
  })
  const reveal = useMutation({
    mutationFn: () => adminPost('/api/admin/reveal', { kind }),
    onSettled: refresh,
  })

  const phase = status.phases[kind]
  const label = KIND_LABEL[kind]
  const prefsMissing = status.prefs.filter((p) => p[kind].participating && !p[kind].done).length
  const allPrefs = prefsMissing === 0
  const step = index === 0 ? '②' : '③'

  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">
          {step} {label}：抽選與公布
        </h2>
        <PhaseBadge kind={kind} phase={phase} />
      </div>

      {phase === 'collecting' && <p className="text-sm text-muted">要先開放排序</p>}

      {phase === 'ranking' && (
        <>
          <KindPending
            progress={status.prefs}
            kinds={[kind]}
            label="志願序"
            verb="排"
            allDone="✅ 全員都排好了"
          />
          <ConfirmButton
            label={`執行${label}抽選`}
            confirmText={
              allPrefs
                ? `${label}的志願序會鎖住並開始計算。確定抽選？`
                : `還有 ${prefsMissing} 人沒交${label}志願序，他們會被當成留空。確定抽選？`
            }
            lit={allPrefs}
            disabled={false}
            pending={draw.isPending}
            onConfirm={() => draw.mutate()}
          />
        </>
      )}

      {phase === 'drawing' && preview === null && (
        // 抽選是冪等的：重按只會拿回既有結果的預覽，不會重算
        <button
          type="button"
          className="btn btn-secondary w-full"
          disabled={draw.isPending}
          onClick={() => draw.mutate()}
        >
          {draw.isPending ? '讀取中…' : '讀取抽選預覽'}
        </button>
      )}
      {preview && phase !== 'revealed' && <PreviewView preview={preview} rankDepth={rankDepth} />}

      {phase === 'drawing' && (
        <ConfirmButton
          label={`公布${label}結果`}
          confirmText={`大家的手機會冒出「${label}結果出爐了」，公布後${label}完全鎖死。確定公布？`}
          lit
          disabled={false}
          pending={reveal.isPending}
          onConfirm={() => reveal.mutate()}
        />
      )}
      {phase === 'revealed' && <Done>{label}已公布 🎉</Done>}

      <ErrorText>{draw.isError && errorMessage(draw.error)}</ErrorText>
      <ErrorText>{reveal.isError && errorMessage(reveal.error)}</ErrorText>
    </Card>
  )
}

const PHASE_LABEL = {
  collecting: '填禮物描述',
  ranking: '排志願序',
  drawing: '已抽選，待公布',
  revealed: '已公布',
} as const

function PhaseBadge({ kind, phase }: { kind: Kind; phase: keyof typeof PHASE_LABEL }) {
  return (
    <span className="rounded-full border-2 border-ink bg-badge px-3 py-1 text-sm font-bold text-[#2c5236]">
      {KIND_LABEL[kind]}：{PHASE_LABEL[phase]}
    </span>
  )
}

function Done({ children }: { children: ReactNode }) {
  return <p className="text-sm font-medium">✅ {children}</p>
}

/** 每人兩種禮物的描述／志願序狀態 + 最後提交時間。時間是看出「有人被冒名覆蓋」的唯一線索（§3） */
function ProgressTable({ status }: { status: StatusResponse }) {
  const prefOf = new Map(status.prefs.map((p) => [p.personId, p]))
  const cell = (row: SubmissionProgress | undefined) => (
    <div className="space-y-0.5">
      {KINDS.map((k) => (
        <div key={k} className={row?.[k].done ? '' : 'text-muted'}>
          {KIND_LABEL[k].slice(0, 2)}{' '}
          {row?.[k].participating === false
            ? '不參加'
            : row?.[k].done
              ? `✓ ${formatTime(row[k].updatedAt)}`
              : '—'}
        </div>
      ))}
    </div>
  )
  return (
    <table className="mt-3 w-full text-sm">
      <thead>
        <tr className="text-left text-muted">
          <th className="py-1 font-medium">名字</th>
          <th className="py-1 font-medium">禮物描述</th>
          <th className="py-1 font-medium">志願序</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-ink/15">
        {status.gifts.map((g) => (
          <tr key={g.personId} className="align-top">
            <td className="py-2 font-medium">{g.name}</td>
            <td className="py-2">{cell(g)}</td>
            <td className="py-2">{cell(prefOf.get(g.personId))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** 抽選預覽：只有統計，不含誰拿誰 */
function PreviewView({ preview, rankDepth }: { preview: DrawPreview; rankDepth: number }) {
  const { rankHistogram, worstRank, sampling, optimalCount, cycleSizes } = preview
  const ranks = Object.keys(rankHistogram)
    .filter((k) => k !== 'unranked' && (rankHistogram[k] ?? 0) > 0)
    .sort((a, b) => Number(a) - Number(b))
  const unranked = rankHistogram['unranked'] ?? 0

  return (
    <div className="animate-pop-in space-y-1 rounded-xl bg-ink/5 px-3 py-2 text-sm">
      <p className="font-bold">抽選預覽（不含誰拿誰）</p>
      <p>
        {ranks.map((r) => `第${r}志願 ${rankHistogram[r]} 人`).join('／')}
        {ranks.length > 0 && '／'}沒排到 {unranked} 人
      </p>
      <p>最倒楣的人拿到：{worstRank > rankDepth ? '沒排到的禮物' : `第 ${worstRank} 志願`}</p>
      <p>傳遞鏈：{cycleSizes.map((n) => `${n} 人`).join('、')}</p>
      <p>
        抽選方式：
        {sampling === 'uniform'
          ? `從 ${optimalCount.toLocaleString()} 組同樣好的分配中均勻抽一組`
          : '規模過大，採用單一最佳解（仍是最佳解）'}
      </p>
    </div>
  )
}

/** 二次確認：第一次按只展開確認列，第二次才真的送出 */
function ConfirmButton({
  label,
  confirmText,
  lit,
  disabled,
  pending,
  onConfirm,
}: {
  label: string
  confirmText: string
  /** 前置條件都齊了就點亮成主要按鈕 */
  lit: boolean
  disabled: boolean
  pending: boolean
  onConfirm: () => void
}) {
  const [asking, setAsking] = useState(false)

  if (asking && !disabled) {
    return (
      <div className="animate-pop-in rounded-xl border-2 border-accent p-3">
        <p className="font-medium">{confirmText}</p>
        <div className="mt-3 flex gap-2">
          <button type="button" className="btn btn-secondary flex-1" onClick={() => setAsking(false)}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary flex-1"
            disabled={pending}
            onClick={() => {
              onConfirm()
              setAsking(false)
            }}
          >
            確定
          </button>
        </div>
      </div>
    )
  }

  return (
    <button
      type="button"
      className={`btn w-full ${lit ? 'btn-primary' : 'btn-secondary'}`}
      disabled={disabled || pending}
      onClick={() => setAsking(true)}
    >
      {pending ? '處理中…' : label}
    </button>
  )
}
