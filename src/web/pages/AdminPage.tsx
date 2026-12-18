import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent, type ReactNode } from 'react'
import type { DrawPreview, DrawResponse, StatusResponse } from '../../shared/api.js'
import {
  api,
  ApiError,
  errorMessage,
  postJson,
  useBootstrap,
  useStatus,
} from '../api.js'
import { Card, ErrorText, formatTime, Loading } from '../ui.js'

/**
 * `/admin`：管理控台（docs/SPEC.md §6.4）。
 *
 * 整場活動的唯一遙控器 —— 三個階段轉換全在這裡按，每顆都要二次確認。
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
  const [preview, setPreview] = useState<DrawPreview | null>(null)

  const adminPost = async <T,>(path: string, body: unknown = {}): Promise<T> => {
    try {
      return await postJson<T>(path, body, { 'X-Admin-Secret': secret })
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onUnauthorized()
      throw err
    }
  }

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['status'] })
    void queryClient.invalidateQueries({ queryKey: ['bootstrap'] })
  }

  const commitSeed = useMutation({
    mutationFn: () => adminPost<{ seedCommit: string }>('/api/admin/commit-seed'),
    onSettled: refresh,
  })
  const openRanking = useMutation({
    mutationFn: () => adminPost('/api/admin/phase', { to: 'ranking' }),
    onSettled: refresh,
  })
  const draw = useMutation({
    mutationFn: () => adminPost<DrawResponse>('/api/admin/draw'),
    onSuccess: (data) => setPreview(data.preview),
    onSettled: refresh,
  })
  const reveal = useMutation({
    mutationFn: () => adminPost('/api/admin/reveal'),
    onSettled: refresh,
  })

  const data = status.data
  if (!data) return <Loading />

  const { phase } = data
  const giftsDone = data.gifts.filter((p) => p.done).length
  const prefsDone = data.prefs.filter((p) => p.done).length
  const allGifts = giftsDone === data.total
  const allPrefs = prefsDone === data.total
  const seedCommit = bootstrap.data?.seedCommit ?? null

  // /phase 回 409 時附上缺誰
  const missing =
    openRanking.error instanceof ApiError && Array.isArray(openRanking.error.body['missing'])
      ? (openRanking.error.body['missing'] as string[])
      : null

  return (
    <>
      <Card>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">目前階段</h2>
          <PhaseBadge phase={phase} />
        </div>
        <ProgressTable status={data} />
      </Card>

      <Card className="space-y-3">
        <h2 className="text-lg font-bold">① 開放排序</h2>
        <p className="text-sm">
          按下去才凍結所有描述。描述 {giftsDone}/{data.total}
          {allGifts ? ' ✅ 可以開放排序' : '，還有人沒填'}
        </p>
        <ConfirmButton
          label="開放排序"
          confirmText="描述會全部凍結，不能再改。確定開放排序？"
          lit={allGifts}
          disabled={phase !== 'collecting' || !allGifts}
          pending={openRanking.isPending}
          onConfirm={() => openRanking.mutate()}
        />
        {phase !== 'collecting' && <Done>已開放</Done>}
        <ErrorText>
          {openRanking.isError &&
            (missing ? `還有人沒填：${missing.join('、')}` : errorMessage(openRanking.error))}
        </ErrorText>
      </Card>

      <Card className="space-y-3">
        <h2 className="text-lg font-bold">② 執行抽選</h2>
        <p className="text-sm">
          志願序 {prefsDone}/{data.total}
          {allPrefs ? ' ✅ 全員都排好了' : '，沒按「完成」的人會被當成留空'}
        </p>
        {phase === 'ranking' && (
          <ConfirmButton
            label="執行抽選"
            confirmText={
              allPrefs
                ? '志願序會鎖住並開始計算。確定抽選？'
                : `還有 ${data.total - prefsDone} 人沒交志願序，他們會被當成留空。確定抽選？`
            }
            lit={allPrefs}
            disabled={false}
            pending={draw.isPending}
            onConfirm={() => draw.mutate()}
          />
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
        {phase === 'collecting' && <p className="text-sm text-muted">要先開放排序</p>}
        {phase === 'revealed' && <Done>已抽選</Done>}
        {preview && <PreviewView preview={preview} rankDepth={bootstrap.data?.rankDepth ?? 8} />}
        <ErrorText>{draw.isError && errorMessage(draw.error)}</ErrorText>
      </Card>

      <Card className="space-y-3">
        <h2 className="text-lg font-bold">③ 公布</h2>
        <ConfirmButton
          label="公布結果"
          confirmText="大家的手機會冒出「結果出爐了」，公布後完全鎖死。確定公布？"
          lit={phase === 'drawing'}
          disabled={phase !== 'drawing'}
          pending={reveal.isPending}
          onConfirm={() => reveal.mutate()}
        />
        {phase !== 'drawing' && phase !== 'revealed' && (
          <p className="text-sm text-muted">要先執行抽選</p>
        )}
        {phase === 'revealed' && <Done>已公布 🎉</Done>}
        <ErrorText>{reveal.isError && errorMessage(reveal.error)}</ErrorText>
      </Card>

      <Card className="space-y-3">
        <h2 className="text-lg font-bold">選用：提早公開種子 hash</h2>
        <p className="text-sm text-muted">
          想讓大家早點截圖存證才需要按。不按的話，開放排序時會自動產生，安全性一樣。
        </p>
        {seedCommit ? (
          <div>
            <p className="text-sm font-medium">sha256(seed)</p>
            <p className="mt-1 break-all rounded-xl bg-ink/5 px-3 py-2 font-mono text-sm">
              {seedCommit}
            </p>
          </div>
        ) : (
          <ConfirmButton
            label="產生種子並公開 hash"
            confirmText="只能產生一次。確定？"
            lit={false}
            disabled={phase !== 'collecting'}
            pending={commitSeed.isPending}
            onConfirm={() => commitSeed.mutate()}
          />
        )}
        <ErrorText>{commitSeed.isError && errorMessage(commitSeed.error)}</ErrorText>
      </Card>
    </>
  )
}

const PHASE_LABEL = {
  collecting: '填禮物描述',
  ranking: '排志願序',
  drawing: '已抽選，待公布',
  revealed: '已公布',
} as const

function PhaseBadge({ phase }: { phase: keyof typeof PHASE_LABEL }) {
  return (
    <span className="rounded-full border-2 border-ink bg-badge px-3 py-1 text-sm font-bold text-[#2c5236]">
      {PHASE_LABEL[phase]}
    </span>
  )
}

function Done({ children }: { children: ReactNode }) {
  return <p className="text-sm font-medium">✅ {children}</p>
}

/** 每人的禮物／志願序狀態 + 最後提交時間。時間是看出「有人被冒名覆蓋」的唯一線索（§3） */
function ProgressTable({ status }: { status: StatusResponse }) {
  const prefOf = new Map(status.prefs.map((p) => [p.personId, p]))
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
        {status.gifts.map((g) => {
          const p = prefOf.get(g.personId)
          return (
            <tr key={g.personId}>
              <td className="py-2 font-medium">{g.name}</td>
              <td className="py-2">{g.done ? `✓ ${formatTime(g.updatedAt)}` : '—'}</td>
              <td className="py-2">{p?.done ? `✓ ${formatTime(p.updatedAt)}` : '—'}</td>
            </tr>
          )
        })}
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
